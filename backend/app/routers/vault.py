"""Authenticated personal storage, index, mirror and portable backups."""
from collections import Counter
from hashlib import sha256
import json
import mimetypes
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.llm.providers import get_effective_llm_config
from app.models import PersonalVaultChunk as Chunk, PersonalVaultItem as Item, User, VaultChange, new_id, utc_now
from app.personal_schemas import (
    PersonalVaultItemOut, PersonalVaultItemDetailOut, PersonalVaultChunkOut, VaultChangesResponseOut,
    VaultStatsOut, VaultSearchResponseOut, VaultExportOut, VaultImportPreviewOut, VaultImportCommitOut,
)
from app.services import file_parser, personal_vault_service as vault, vault_portability_service as portability
from app.services.fsrs_service import utc
from app.services.personal_service import memories_for, memory_out, profile_out
from app.services.vault_index import latest_change, user_dir

router = APIRouter(prefix="/api/vault", tags=["Personal vault"])


class Excerpt(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    text: str = Field("", max_length=500000)
    content: str = Field("", max_length=500000)
    subject: str | None = None
    kind: Literal["document", "experiment", "textbook_excerpt"] = "textbook_excerpt"
    metadata: dict[str, Any] = Field(default_factory=dict)
    snapshot: dict[str, Any] | None = None
    allow_ai: bool = True
    offline_allowed: bool = True


class ItemPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=300)
    subject: str | None = None
    metadata: dict[str, Any] | None = None
    allow_ai: bool | None = None
    offline_allowed: bool | None = None


class ExportRequest(BaseModel):
    format: portability.Format = "db"


class ImportRequest(BaseModel):
    strategy: Literal["merge"] = "merge"


@router.post("/exports", response_model=VaultExportOut)
def export_backup(body: ExportRequest | None = None, format: portability.Format = Query("db"),
                  user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    return portability.export_vault(db, user, body.format if body else format)


@router.get("/exports/{export_id}/download")
def download_backup(export_id: str, user: User = Depends(get_current_user)):
    path, filename, media = portability.download(user.id, export_id)
    return FileResponse(path, filename=filename, media_type=media, headers={"Cache-Control": "private, no-store"})


@router.post("/imports/preview", response_model=VaultImportPreviewOut)
def preview_import(file: UploadFile, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    limit = portability.max_import_bytes()
    raw = file.file.read() if limit is None else file.file.read(limit + 1)
    if not raw or (limit is not None and len(raw) > limit):
        raise HTTPException(413 if raw else 400, "上传文件为空或超过大小限制")
    return portability.preview(db, user.id, file.filename or "", raw)


@router.post("/imports/{import_id}/commit", response_model=VaultImportCommitOut)
def commit_import(import_id: str, body: ImportRequest | None = None,
                  user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    return portability.commit_import(db, user, import_id)


def _sync(user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    vault.reconcile(db, user.id)
    return user


@router.post("/upload", response_model=PersonalVaultItemOut, status_code=201)
def upload(file: UploadFile, title: str = Form(""), subject: str | None = Form(None),
           allow_ai: bool = Form(True), offline_allowed: bool = Form(True),
           user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    name = Path((file.filename or "").replace("\\", "/")).name
    ext = Path(name).suffix.lower()
    if ext not in vault.UPLOAD_EXTENSIONS:
        raise HTTPException(415, "仅支持 PDF、DOCX、MD、TXT 或常见图片")
    limit = portability.max_upload_bytes()
    folder = user_dir(user.id) / "originals"
    folder.mkdir(exist_ok=True)
    key = new_id()
    dest = folder / (key + ext)
    hasher = sha256()
    size_bytes = 0
    try:
        with dest.open("wb") as out:
            while True:
                chunk = file.file.read(4 * 1024 * 1024)
                if not chunk:
                    break
                size_bytes += len(chunk)
                if limit is not None and size_bytes > limit:
                    raise HTTPException(413, "上传文件为空或超过大小限制")
                hasher.update(chunk)
                out.write(chunk)
        if size_bytes == 0:
            raise HTTPException(400, "上传文件为空或超过大小限制")
        digest = hasher.hexdigest()
        prior = db.exec(vault.items_for(user.id).where(Item.source_type == "upload", Item.content_sha256 == digest)).first()
        if prior:
            dest.unlink(missing_ok=True)
            return vault.item_out(db, prior)
        if ext in vault.IMAGE_EXTENSIONS:
            text = ""
            if size_bytes <= 10 * 1024 * 1024:
                try:
                    from PIL import Image
                    with Image.open(dest) as im:
                        im.verify()
                    cfg = get_effective_llm_config(db, user.id)
                    text = file_parser.extract_file_text_sync(dest, ext, original_name=name, cfg=cfg)
                except Exception:
                    text = ""
        elif ext in {".pdf", ".docx", ".pptx"}:
            cfg = get_effective_llm_config(db, user.id)
            text = file_parser.extract_file_text_sync(dest, ext, original_name=name, cfg=cfg)
        else:
            text = file_parser._decode_text_bytes(dest.read_bytes()).strip()
        item = Item(user_id=user.id, kind="document", source_type="upload", source_key=key,
                    title=title.strip() or name, subject=subject, mime_type=mimetypes.guess_type(name)[0] or file.content_type,
                    storage_key=dest.name, content_sha256=digest, index_status="indexed" if text else "pending_ocr",
                    allow_ai=allow_ai, offline_allowed=offline_allowed,
                    metadata_json=json.dumps({"filename": name, "size_bytes": size_bytes}, ensure_ascii=False))
        vault.replace_chunks(db, item, text or item.title)
        db.commit()
    except Exception:
        db.rollback()
        dest.unlink(missing_ok=True)
        raise
    return vault.item_out(db, item)


@router.post("/excerpts", response_model=PersonalVaultItemOut, status_code=201)
def excerpts(body: Excerpt, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    text = (body.text or body.content).strip()
    metadata = body.metadata.copy()
    if body.snapshot is not None:
        metadata["snapshot"] = body.snapshot
        text += "\n" + json.dumps(body.snapshot, ensure_ascii=False)
    if not text or not body.title.strip():
        raise HTTPException(422, "请填写摘录标题和正文")
    item = Item(user_id=user.id, kind="experiment" if body.snapshot is not None else body.kind,
                source_type="excerpt", source_key=new_id(), title=body.title.strip(),
                subject=body.subject, mime_type="text/markdown", metadata_json=json.dumps(metadata, ensure_ascii=False),
                content_sha256=sha256(text.encode()).hexdigest(), allow_ai=body.allow_ai, offline_allowed=body.offline_allowed)
    vault.replace_chunks(db, item, text)
    db.commit()
    return vault.item_out(db, item)


@router.get("/items", response_model=list[PersonalVaultItemOut])
def items(kind: str | None = None, subject: str | None = None, limit: int = Query(200, ge=1, le=1000),
          offset: int = Query(0, ge=0), user: User = Depends(_sync), db: Session = Depends(get_session)):
    stmt = vault.items_for(user.id)
    if kind and kind != "all":
        stmt = stmt.where(Item.kind == kind)
    if subject:
        stmt = stmt.where(Item.subject == subject)
    rows = db.exec(stmt.order_by(Item.updated_at.desc(), Item.id).limit(limit).offset(offset)).all()
    return vault.item_list(db, user.id, rows)


@router.get("/items/{item_id}", response_model=PersonalVaultItemDetailOut)
def detail(item_id: str, user: User = Depends(_sync), db: Session = Depends(get_session)):
    return vault.item_out(db, vault.get_item(db, user.id, item_id), detail=True)


@router.get("/items/{item_id}/original")
def original(item_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_session)):
    item = vault.get_item(db, user.id, item_id)
    if not item.storage_key:
        raise HTTPException(404, "无原件")
    path = user_dir(user.id) / "originals" / item.storage_key
    if not path.is_file():
        raise HTTPException(404, "未找到原件")
    return FileResponse(path, filename=json.loads(item.metadata_json).get("filename") or item.title,
                        media_type="application/octet-stream", headers={"Cache-Control": "private, no-store"})


@router.get("/chunks/{chunk_id}", response_model=PersonalVaultChunkOut)
def chunk_detail(chunk_id: str, user: User = Depends(_sync), db: Session = Depends(get_session)):
    chunk = db.get(Chunk, chunk_id)
    if not chunk or chunk.user_id != user.id:
        raise HTTPException(404, "切片不存在")
    return vault.chunk_out(chunk, vault.get_item(db, user.id, chunk.item_id))


@router.get("/search", response_model=VaultSearchResponseOut)
def search(q: str = Query(min_length=1, max_length=300), kind: str | None = None, subject: str | None = None,
           limit: int = Query(40, ge=1, le=200), offset: int = Query(0, ge=0),
           user: User = Depends(_sync), db: Session = Depends(get_session)):
    matches = vault.search(db, user.id, q.strip(), kind=None if kind == "all" else kind, subject=subject)
    hits, total = [], 0
    for chunk, item, score in matches:
        if offset <= total < offset + limit:
            hits.append(vault.hit_out(chunk, item, score, q.strip()))
        total += 1
    return dict(query=q, total=total, hits=hits)


@router.patch("/items/{item_id}", response_model=PersonalVaultItemOut)
def update(item_id: str, body: ItemPatch, user: User = Depends(_sync), db: Session = Depends(get_session)):
    item = vault.get_item(db, user.id, item_id)
    chunks = vault.chunks_for(db, item)
    for key, value in body.model_dump(exclude_unset=True).items():
        if value is None and key != "subject":
            raise HTTPException(422, f"{key} 不能为空")
        if key == "metadata":
            item.metadata_json = json.dumps({**json.loads(item.metadata_json), **value}, ensure_ascii=False)
        else:
            setattr(item, key, value)
    if body.model_fields_set & {"allow_ai", "offline_allowed"}:
        vault.mirror_memory_permissions(db, item)
    item.revision += 1
    item.updated_at = utc_now()
    for chunk in chunks:
        chunk.item_revision = item.revision
    vault.change(db, item)
    db.commit()
    return vault.item_out(db, item)


@router.delete("/items/{item_id}")
def delete(item_id: str, user: User = Depends(_sync), db: Session = Depends(get_session)):
    item = vault.get_item(db, user.id, item_id)
    key = item.storage_key
    vault.remove_item(db, item, hide=item.source_type not in {"upload", "excerpt"})
    db.commit()
    if key:
        (user_dir(user.id) / "originals" / key).unlink(missing_ok=True)
    return {"deleted": True, "id": item_id}


@router.get("/stats", response_model=VaultStatsOut)
def stats(user: User = Depends(_sync), db: Session = Depends(get_session)):
    counts = Counter(i.kind for i in db.exec(vault.items_for(user.id)))
    memories = Counter(m.status for m in memories_for(db, user.id))
    chunks = db.exec(select(func.count(Chunk.id)).where(Chunk.user_id == user.id)).one()
    last = latest_change(db, user.id)
    return dict(total_items=sum(counts.values()), by_kind=counts, total_chunks=chunks,
                active_memories=memories["active"], candidate_memories=memories["candidate"],
                latest_change_seq=last.seq if last else 0, last_synced_at=utc(last.created_at) if last else None)


@router.get("/changes", response_model=VaultChangesResponseOut)
def changes(since_seq: int = Query(0, ge=0), user: User = Depends(_sync), db: Session = Depends(get_session)):
    uid = user.id
    last = latest_change(db, uid)
    end = last.seq if last else 0
    ids = set(db.exec(select(VaultChange.item_id).where(
        VaultChange.user_id == uid, VaultChange.seq > since_seq, VaultChange.seq <= end,
        VaultChange.item_id.is_not(None),
    )))
    rows = db.exec(vault.items_for(uid).where(Item.id.in_(ids), Item.offline_allowed.is_(True))).all()
    excluded = set(db.exec(select(Item.source_key).where(Item.user_id == uid, Item.kind == "memory",
                                                         Item.offline_allowed.is_(False))))
    return dict(since_seq=since_seq, latest_seq=end, upserted=vault.item_list(db, uid, rows),
                deleted_ids=sorted(ids - {i.id for i in rows}), profile=profile_out(db, user),
                memories=[memory_out(m) for m in memories_for(db, uid) if m.offline_allowed and m.id not in excluded])
