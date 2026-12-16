"""Consent, bounded retrieval and verifiable turn references."""
from dataclasses import dataclass, field
from itertools import islice
import json
import sqlite3

from sqlmodel import select

from app.models import (
    LearnerProfile, LearningSession, PersonalMemory, PersonalVaultChunk as Chunk,
    PersonalVaultItem as Item, TurnCitation,
)
from app.services.personal_vault_service import deep_link, pinned_chunk, reconcile, search
from app.services.vault_index import normalize, tokens

STYLE = {
    "balanced": "结合直觉、推导和练习",
    "intuition_first": "先用图形、现象或反例建立直觉，再推导",
    "proof_first": "先列出定义和成立条件，严谨证明并检查边界",
    "exam_sprint": "优先拆解题型，安排限时练习并提醒易错点",
}


@dataclass
class PersonalContext:
    prompt: str = ""
    sources: dict = field(default_factory=dict)
    province_code: str | None = None
    pinned_chunk_id: str | None = None


def _add_memories(db, user_id, subject, ctx, lines, pinned_item_id):
    stmt = select(PersonalMemory, Item).join(Item, Item.source_key == PersonalMemory.id).where(
        PersonalMemory.user_id == user_id, PersonalMemory.status == "active",
        PersonalMemory.allow_ai.is_(True),
        Item.user_id == user_id, Item.source_type == "personal_memory", Item.allow_ai.is_(True),
        Item.deleted_at.is_(None),
        (PersonalMemory.subject == subject) | PersonalMemory.subject.is_(None),
    )
    if pinned_item_id:
        stmt = stmt.where(Item.id != pinned_item_id)
    memories = db.exec(stmt.order_by(PersonalMemory.updated_at.desc()).limit(4))
    remaining = 600
    for index, (memory, item) in enumerate(memories, 1):
        if remaining <= 0:
            break
        key = f"M{index}"
        quote = memory.content[:remaining]
        remaining -= len(quote)
        lines.append(f"[{key}] " + json.dumps(quote, ensure_ascii=False))
        ctx.sources[key] = dict(item_id=item.id, memory_id=memory.id, kind="memory",
                                source_revision=item.revision, quote_start=0, quote_end=len(quote))


def build_personal_context(db, *, user_id, session_id, subject, query, enabled=None,
                           pinned_vault_item_id=None, pinned_vault_chunk_id=None):
    ctx = PersonalContext()
    lesson = db.get(LearningSession, session_id)
    if not lesson or lesson.user_id != user_id:
        return ctx
    if enabled is False or (enabled is None and lesson.use_personal_vault is False):
        return ctx
    if pinned_vault_item_id is None and pinned_vault_chunk_id is None:
        pinned_vault_item_id = lesson.pinned_vault_item_id
        pinned_vault_chunk_id = lesson.pinned_vault_chunk_id
    # A turn can authorize its attachment, never account-wide retrieval.
    profile = db.get(LearnerProfile, user_id, populate_existing=True)
    if not (profile and profile.vault_context_enabled) and not (pinned_vault_item_id or pinned_vault_chunk_id):
        return ctx
    reconcile(db, user_id)
    pin = pinned_chunk(db, user_id, pinned_vault_item_id, pinned_vault_chunk_id)
    general = bool(profile and profile.vault_context_enabled)
    if not general and not pin:
        return ctx

    lines = []
    pinned_item_id = pin[1].id if pin else None
    if general:
        ctx.province_code = profile.target_province_code
        lines.extend(["【学习偏好】" + STYLE[profile.teaching_style], "【已确认的个人学习记忆】"])
        _add_memories(db, user_id, subject, ctx, lines, pinned_item_id)
    lines.append("【与当前问题相关的个人材料】")

    def add_material(key, chunk, item, start, length):
        quote = chunk.text[start:start + length]
        lines.append(f"[{key}] " + json.dumps({"标题": item.title[:120], "原文": quote}, ensure_ascii=False))
        ctx.sources[key] = dict(item_id=item.id, chunk_id=chunk.id, kind=item.kind,
                                source_revision=item.revision, quote_start=start, quote_end=start + len(quote))

    # An explicit attachment authorizes only this chunk, even with general retrieval off.
    if pin:
        chunk, item = pin
        ctx.pinned_chunk_id = chunk.id
        add_material("V1", chunk, item, 0, 900)
    if general:
        try:
            hits = search(db, user_id, query, subject=subject, related=True, exclude_session=session_id)
            other_hits = (hit for hit in hits if hit[1].id != pinned_item_id)
            first = 2 if pin else 1
            for index, (chunk, item, _) in enumerate(islice(other_hits, 5 - first), first):
                text = normalize(chunk.text)
                at = min((text.find(t) for t in tokens(query) if len(t) >= 2 and t in text), default=0)
                add_material(f"V{index}", chunk, item, max(0, at - 100), 600)
        except (sqlite3.Error, OSError):
            pass  # The authorized attachment is independent of the disposable search cache.
    ctx.prompt = "\n".join(lines)
    return ctx


def persist_citations(db, uid, turn, context):
    # A retrieval hit alone is not a citation. Only an emitted, supplied marker
    # can refer to a source. Re-read permissions after the model call.
    if not context.sources:
        return
    profile = db.get(LearnerProfile, uid, populate_existing=True)
    for key, ref in context.sources.items():
        attached = (key == "V1" and context.pinned_chunk_id is not None
                    and ref.get("chunk_id") == context.pinned_chunk_id)
        if not attached and not (profile and profile.vault_context_enabled):
            continue
        if f"[{key}]" not in turn.content_md:
            continue
        if attached:
            # The passage may have been replaced or withdrawn during generation.
            pin = pinned_chunk(db, uid, ref["item_id"], context.pinned_chunk_id)
            if not pin:
                continue
            item = pin[1]
        else:
            item = db.get(Item, ref["item_id"], populate_existing=True)
            if not item or item.user_id != uid or item.deleted_at or not item.allow_ai:
                continue
        if item.revision != ref["source_revision"]:
            continue
        if ref.get("memory_id"):
            memory = db.get(PersonalMemory, ref["memory_id"], populate_existing=True)
            if not memory or memory.user_id != uid or memory.status != "active":
                continue
        db.add(TurnCitation(user_id=uid, turn_id=turn.id, marker=key, **ref))


def citations_for(db, uid, turn_ids):
    result = {}
    # Consent can change in a different request while a lesson still holds cached rows.
    rows = db.exec(select(TurnCitation, Item).join(Item, Item.id == TurnCitation.item_id).where(
        TurnCitation.user_id == uid, TurnCitation.turn_id.in_(turn_ids),
        Item.user_id == uid, Item.deleted_at.is_(None), Item.allow_ai.is_(True),
    ).order_by(TurnCitation.marker).execution_options(populate_existing=True))
    for ref, item in rows:
        chunk = db.get(Chunk, ref.chunk_id, populate_existing=True) if ref.chunk_id else None
        if chunk and (chunk.user_id != uid or chunk.item_id != item.id):
            continue
        if ref.memory_id:
            memory = db.get(PersonalMemory, ref.memory_id, populate_existing=True)
            if not memory or memory.user_id != uid or memory.status != "active":
                continue
            text, label = memory.content, "已确认的学习记忆"
        elif chunk:
            text = chunk.text
            label = chunk.section_title or f"片段 {chunk.ordinal}"
            if chunk.page_start is not None:
                pages = str(chunk.page_start)
                if chunk.page_end is not None and chunk.page_end != chunk.page_start:
                    pages += f"–{chunk.page_end}"
                label = f"第 {pages} 页"
        else:
            text, label = "", "原文已更新"
        if item.revision != ref.source_revision:
            text, label = "", "原文已更新"
        result.setdefault(ref.turn_id, []).append(dict(
            id=ref.id, turn_id=ref.turn_id, item_id=item.id, chunk_id=chunk.id if chunk else None,
            memory_id=ref.memory_id, kind=item.kind, title=item.title, locator_label=label,
            quote=text[ref.quote_start:ref.quote_end][:260], subject=item.subject,
            deep_link=deep_link(item, chunk.id if chunk else None),
        ))
    return result
