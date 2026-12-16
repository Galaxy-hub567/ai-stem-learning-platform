"""Authoritative item projections, chunk provenance and user-scoped retrieval."""
from bisect import bisect_left, bisect_right
from collections import defaultdict
from hashlib import sha256
import json
import logging
import re
import sqlite3
from urllib.parse import quote

from fastapi import HTTPException
from sqlalchemy import event, func
from sqlmodel import Session, select

from app.models import (
    ExtractedConceptNode, Flashcard, LearningSession, LearningTurn, PersonalMemory,
    PersonalVaultChunk as Chunk, PersonalVaultItem as Item, Question, Quiz, StudyNote,
    TurnCitation, VaultChange, WrongQuestion, utc_now,
)
from app.services.file_parser import ALLOWED_EXTENSIONS, chunk_text_with_provenance
from app.services.fsrs_service import utc
from app.services.vault_index import normalize, ranked, snippet, sync_index

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tif", ".tiff"}
UPLOAD_EXTENSIONS = ALLOWED_EXTENSIONS | IMAGE_EXTENSIONS

PROJECTIONS = {
    StudyNote: ("note", "study_note"), WrongQuestion: ("wrong", "wrong_question"),
    Flashcard: ("card", "flashcard"), ExtractedConceptNode: ("concept", "concept_node"),
    LearningSession: ("lesson", "learning_session"), PersonalMemory: ("memory", "personal_memory"),
}


def change(db, item, operation="upsert"):
    db.add(VaultChange(user_id=item.user_id, item_id=item.id, operation=operation, revision=item.revision))


def items_for(uid):
    return select(Item).where(Item.user_id == uid, Item.deleted_at.is_(None))


def get_item(db, uid, item_id):
    item = db.exec(items_for(uid).where(Item.id == item_id)).first()
    if not item:
        raise HTTPException(404, "个人资料不存在")
    return item


def chunks_for(db, item):
    return db.exec(select(Chunk).where(
        Chunk.user_id == item.user_id, Chunk.item_id == item.id, Chunk.item_revision == item.revision,
    ).order_by(Chunk.ordinal)).all()


def pinned_chunk(db, uid, item_id, chunk_id):
    """Resolve the exact, current attachment without relying on search or client text."""
    if item_id is None and chunk_id is None:
        return None
    stmt = select(Chunk, Item).join(Item, Chunk.item_id == Item.id).where(
        Chunk.user_id == uid, Item.user_id == uid, Item.deleted_at.is_(None),
        Item.allow_ai.is_(True), Chunk.item_revision == Item.revision,
        Chunk.id == chunk_id if chunk_id is not None else Chunk.ordinal == 1,
    )
    if item_id is not None:
        stmt = stmt.where(Item.id == item_id)
    return db.exec(stmt.execution_options(populate_existing=True)).first()


def deep_link(item, chunk_id=None):
    key = quote(item.source_key, safe="")
    return {
        "note": f"/me/notes?note={key}", "wrong": f"/me/review?kind=wrong&wrong={key}",
        "card": f"/me/review?kind=cards&card={key}", "lesson": f"/learn/{key}",
        "concept": f"/me?subject={quote(item.subject or '')}&node={key}", "memory": "/me/vault#memories",
    }.get(item.kind, f"/me/vault?item={item.id}" + (f"&chunk={chunk_id}" if chunk_id else ""))


def chunk_out(chunk, item):
    return dict(id=chunk.id, item_id=item.id, item_title=item.title, item_kind=item.kind,
                subject=item.subject, ordinal=chunk.ordinal, text=chunk.text,
                page_start=chunk.page_start, page_end=chunk.page_end,
                section_title=chunk.section_title, locator=json.loads(chunk.locator_json))


def item_list(db, uid, items):
    if not items:
        return []
    ids = [i.id for i in items]
    summaries = {k: (n, s) for k, n, s in db.exec(select(
        Chunk.item_id, func.count(Chunk.id),
        func.max(func.substr(Chunk.text, 1, 200)).filter(Chunk.ordinal == 1),
    ).where(Chunk.user_id == uid, Chunk.item_id.in_(ids)).group_by(Chunk.item_id))}
    counts = dict(db.exec(select(TurnCitation.item_id, func.count(TurnCitation.id)).where(
        TurnCitation.user_id == uid, TurnCitation.item_id.in_(ids),
    ).group_by(TurnCitation.item_id)).all())
    return [dict(
        id=i.id, kind=i.kind, source_type=i.source_type, source_key=i.source_key,
        title=i.title, subject=i.subject, mime_type=i.mime_type,
        chunk_count=summaries.get(i.id, (0, ""))[0], snippet=summaries.get(i.id, (0, ""))[1] or "",
        index_status=i.index_status, allow_ai=i.allow_ai, offline_allowed=i.offline_allowed,
        citation_count=counts.get(i.id, 0), metadata=json.loads(i.metadata_json), revision=i.revision,
        created_at=utc(i.created_at), updated_at=utc(i.updated_at),
    ) for i in items]


def item_out(db, item, *, detail=False):
    data = item_list(db, item.user_id, [item])[0]
    if detail:
        data["chunks"] = [chunk_out(c, item) for c in chunks_for(db, item)]
    return data


def replace_chunks(db, item, text):
    db.add(item)
    db.flush()
    for old in chunks_for_all_revisions(db, item):
        db.delete(old)
    db.flush()
    clean = text.strip()
    pages = [(m.start(), int(m[1])) for m in re.finditer(r"\[第\s*(\d+)\s*页\]", clean)]
    page_offsets = [pos for pos, _ in pages]
    headings = [(m.start(), m[1]) for m in re.finditer(r"^#{1,6}\s+(.+)$", clean, re.M)]
    for part in chunk_text_with_provenance(clean):
        start, end = part["char_start"], part["char_end"]
        # A preface may precede the first page marker in a multi-page chunk.
        first = max(0, bisect_right(page_offsets, start) - 1)
        last = bisect_left(page_offsets, end) - 1
        section = next((s for pos, s in reversed(headings) if pos <= start), None)
        db.add(Chunk(
            user_id=item.user_id, item_id=item.id, item_revision=item.revision,
            ordinal=part["chunk_index"], text=part["text"],
            text_sha256=sha256(part["text"].encode()).hexdigest(),
            page_start=pages[first][1] if last >= 0 else None,
            page_end=pages[last][1] if last >= 0 else None, section_title=section,
            locator_json=json.dumps(dict(char_start=start, char_end=end)),
        ))
    change(db, item)


def chunks_for_all_revisions(db, item):
    return db.exec(select(Chunk).where(Chunk.user_id == item.user_id, Chunk.item_id == item.id)).all()


def mirror_memory_permissions(db, item):
    if item.source_type == "personal_memory":
        memory = db.get(PersonalMemory, item.source_key)
        if not memory or memory.user_id != item.user_id:
            raise HTTPException(404, "记忆不存在")
        memory.allow_ai = item.allow_ai
        memory.offline_allowed = item.offline_allowed


def remove_item(db, item, *, hide=False):
    for chunk in chunks_for_all_revisions(db, item):
        db.delete(chunk)
    change(db, item, "delete")
    if hide:
        # User removed the projection only. Keep a minimal opt-out, without its body.
        item.deleted_at = utc_now()
        item.title = ""
        item.metadata_json = "{}"
        item.allow_ai = item.offline_allowed = False
        mirror_memory_permissions(db, item)
        db.add(item)
    else:
        db.delete(item)


def _format_options(raw_json: str) -> str:
    try:
        opts = json.loads(raw_json)
    except Exception:
        return ""
    if isinstance(opts, list) and opts:
        letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        parts = []
        for idx, opt in enumerate(opts):
            label = letters[idx] if idx < len(letters) else str(idx + 1)
            text = str(opt).strip()
            if text:
                if re.match(r"^[A-Z][.、．]\s*", text):
                    parts.append(text)
                else:
                    parts.append(f"{label}. {text}")
        return "  ".join(parts)
    return ""


def _sources(db, uid, model):
    if model == WrongQuestion:
        rows = db.exec(select(WrongQuestion, Question, Quiz).join(
            Question, Question.id == WrongQuestion.question_id,
        ).join(Quiz, Quiz.id == Question.quiz_id).where(WrongQuestion.student_id == uid))
        for w, q, quiz in rows:
            parts = [q.stem, _format_options(q.options_json), q.explanation]
            yield w, q.knowledge_point, quiz.subject, "\n".join(p for p in parts if p), {
                "wrong_count": w.wrong_count, "mastered": w.mastered, "question_id": q.id,
            }
        return
    turns = defaultdict(list)
    if model == LearningSession:
        # Do not recycle generated answers containing formerly authorized private material.
        for turn in db.exec(select(LearningTurn).join(LearningSession).where(
            LearningSession.user_id == uid, LearningTurn.role == "user",
        ).order_by(LearningTurn.id)):
            turns[turn.session_id].append(turn.content_md)
    for obj in db.exec(select(model).where(model.user_id == uid)):
        if model == StudyNote:
            yield obj, obj.title, obj.subject, obj.content_md + "\n" + obj.tags, {"pinned": obj.pinned}
        elif model == Flashcard:
            first_line = (obj.front_md.splitlines()[0] if obj.front_md else "").strip("*# ").strip()
            card_title = (first_line or obj.front_md)[:120]
            card_body = "\n".join(p for p in [obj.back_md, obj.hint_md, obj.front_md] if p)
            yield obj, card_title, obj.subject, card_body, {
                "due_at": utc(obj.due_at).isoformat(), "repetitions": obj.repetitions,
            }
        elif model == ExtractedConceptNode:
            yield obj, obj.title, obj.subject, obj.statement, {"slug": obj.slug, "mastery": obj.mastery}
        elif model == LearningSession:
            yield obj, obj.title, obj.subject, "\n".join(turns[obj.id]), {"phase": obj.phase}
        elif model == PersonalMemory and obj.status == "active":
            yield obj, obj.concept_key or "学习记忆", obj.subject, obj.content, {"kind": obj.kind}


def sync_sources(db: Session, uid: str, models=None, *, permissions=None):
    """Content hashes make lazy reconciliation safe for pre-v7 data and worker writes."""
    db.flush()
    for model in (models or PROJECTIONS):
        kind, source = PROJECTIONS[model]
        existing = {i.source_key: i for i in db.exec(select(Item).where(
            Item.user_id == uid, Item.source_type == source,
        ))}
        for obj, title, subject, text, metadata in _sources(db, uid, model):
            key = str(obj.id)
            item = existing.pop(key, None)
            signature = json.dumps([title, subject, text, metadata], ensure_ascii=False, sort_keys=True)
            digest = sha256(signature.encode()).hexdigest()
            if item and item.deleted_at:
                continue
            if item and item.content_sha256 == digest and (
                model != PersonalMemory or (item.allow_ai, item.offline_allowed) == (obj.allow_ai, obj.offline_allowed)
            ):
                continue
            stamp = getattr(obj, "updated_at", None) or getattr(obj, "last_wrong_at", None) or obj.created_at
            if not item:
                item = Item(user_id=uid, kind=kind, source_type=source, source_key=key,
                            title=title, created_at=stamp, updated_at=stamp)
            else:
                item.revision += 1
                item.updated_at = utc_now()
            item.title, item.subject = title, subject
            if model == PersonalMemory:
                item.allow_ai, item.offline_allowed = obj.allow_ai, obj.offline_allowed
            elif permissions and (source, key) in permissions:
                item.allow_ai, item.offline_allowed = permissions[source, key]
            item.content_sha256 = digest
            item.metadata_json = json.dumps(metadata, ensure_ascii=False)
            replace_chunks(db, item, text.strip() or title)
        for stale in existing.values():
            remove_item(db, stale)
    db.flush()


# Changes and projections participate in the source transaction, including grading
# worker writes. The disposable FTS cursor advances only after a successful commit.
@event.listens_for(Session, "before_flush")
def _track(db, flush_context, instances):
    if db.info.get("vault_import"):
        return
    for obj in list(db.new) + list(db.dirty) + list(db.deleted):
        if isinstance(obj, VaultChange):
            db.info.setdefault("vault_dirty", set()).add(obj.user_id)
        if type(obj) in (StudyNote, WrongQuestion, Flashcard, PersonalMemory):
            uid = obj.student_id if isinstance(obj, WrongQuestion) else obj.user_id
            db.info.setdefault("vault_sources", defaultdict(set))[uid].add(type(obj))


@event.listens_for(Session, "before_commit")
def _project(db):
    if not db.in_nested_transaction() and not db.info.get("vault_import"):
        db.flush()
        for uid, models in db.info.pop("vault_sources", {}).items():
            sync_sources(db, uid, models)


@event.listens_for(Session, "after_commit")
def _refresh(db):
    if not db.in_nested_transaction():
        for uid in db.info.pop("vault_dirty", set()):
            try:
                with Session(db.get_bind()) as reader:
                    sync_index(reader, uid)
            except (OSError, sqlite3.Error):
                logging.getLogger(__name__).exception("Vault cache unavailable, will retry on search")


@event.listens_for(Session, "after_rollback")
def _clear(db):
    if not db.in_nested_transaction():
        db.info.pop("vault_dirty", None)
        db.info.pop("vault_sources", None)


def search(db, uid, query, *, kind=None, subject=None, related=False, exclude_session=None):
    matches = ranked(db, uid, query, related=related)
    needles = normalize(query).split()
    seen = set()
    for offset in range(0, len(matches), 400):
        batch = matches[offset:offset + 400]
        rows = db.exec(select(Chunk, Item).join(Item, Chunk.item_id == Item.id).where(
            Item.user_id == uid, Chunk.user_id == uid, Item.deleted_at.is_(None),
            Item.revision == Chunk.item_revision, Chunk.id.in_([m[0] for m in batch]),
        ))
        by_id = {c.id: (c, i) for c, i in rows}
        for cid, revision, score in batch:
            if cid not in by_id:
                continue
            chunk, item = by_id[cid]
            if revision != item.revision or (kind and item.kind != kind):
                continue
            if subject and item.subject != subject and not (related and not item.subject):
                continue
            if related:
                if not item.allow_ai or item.kind == "memory" or item.id in seen:
                    continue
                if item.kind == "lesson" and item.source_key == str(exclude_session):
                    continue
            elif not all(t in normalize(item.title + "\n" + chunk.text) for t in needles):
                continue
            seen.add(item.id)
            yield chunk, item, -score


def hit_out(chunk, item, score, query):
    return dict(chunk_id=chunk.id, item_id=item.id, kind=item.kind, source_type=item.source_type,
                source_key=item.source_key, title=item.title, subject=item.subject,
                snippet=snippet(item.title, chunk.text, query), section_title=chunk.section_title,
                page_start=chunk.page_start, page_end=chunk.page_end, score=score, allow_ai=item.allow_ai,
                deep_link=deep_link(item, chunk.id))


def lock_user(db, uid):
    """Serialize per-user read/modify/write operations including first-time backfill."""
    from app.models import User
    if db.get_bind().dialect.name == "sqlite":
        conn = db.connection()
        if not conn.connection.driver_connection.in_transaction:
            conn.exec_driver_sql("BEGIN IMMEDIATE")
    else:
        db.exec(select(User.id).where(User.id == uid).with_for_update()).one()


def reconcile(db, uid):
    lock_user(db, uid)
    sync_sources(db, uid)
    db.commit()
