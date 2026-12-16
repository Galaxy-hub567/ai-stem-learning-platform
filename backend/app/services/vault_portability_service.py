"""The v1 vault format is an explicit allowlist, independent of the application DB."""
from base64 import b64decode, b64encode
from contextlib import ExitStack, closing
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from typing import Annotated, Any, Literal, get_args, get_origin
from uuid import UUID

from fastapi import HTTPException
from fsrs import Rating, State
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlmodel import Session, select

from app.config import settings
from app.models import (
    ExtractedConceptEdge as Edge, ExtractedConceptNode as Node, Flashcard, FlashcardReviewLog,
    LearnerProfile, PersonalMemory, PersonalVaultChunk as Chunk, PersonalVaultItem as Item, ProvinceProfile,
    StudyNote, User, VaultChange, new_id, utc_now,
)
from app.personal_schemas import (
    LearnerProfileUpdate, MemoryKind, MemoryStatus, PersonalMemorySourceRef,
    VaultExportOut, VaultImportCommitOut, VaultImportPreviewOut,
)
from app.services import personal_vault_service as vault
from app.services.fsrs_service import compute_retrievability, utc
from app.services.personal_service import profile_for, user_timezone
from app.services.vault_index import user_dir

Format = Literal["db", "json"]
_Timestamp = Annotated[datetime, AfterValidator(utc)]
_SCHEMA = "orrery_vault_v1"
_CONSENT_FLAGS = {"vault_context_enabled", "memory_suggestions_enabled", "offline_mirror_enabled"}
_ITEM_FLAGS = {"allow_ai", "offline_allowed"}
_ITEM_TABLES = ("study_notes", "personal_memories", "flashcards", "concept_nodes", "vault_items")
_CREDENTIAL_KEYS = {
    "password", "passwordhash", "apikey", "llmapikey", "openaiapikey", "authorization",
    "accesstoken", "refreshtoken", "idtoken", "oauthtoken", "clientsecret",
}


class _Row(BaseModel):
    model_config = ConfigDict(from_attributes=True, allow_inf_nan=False)


class _Meta(_Row):
    schema_version: Literal["orrery_vault_v1"]
    exported_at: _Timestamp
    format: Format
    counts: dict[str, int]


class _WithPermissions(_Row):
    # Legacy v1 rows carry no consent for any flag they omit, including at commit.
    allow_ai: bool = False
    offline_allowed: bool = False


class _Memory(_WithPermissions):
    id: str
    kind: MemoryKind
    content: str = Field(min_length=1, max_length=600)
    subject: str | None
    concept_key: str | None
    status: MemoryStatus
    origin: Literal["ai", "user", "system"]
    source_refs: list[PersonalMemorySourceRef]
    confirmed_at: _Timestamp | None
    created_at: _Timestamp
    updated_at: _Timestamp


class _Note(_WithPermissions):
    id: int
    title: str = Field(max_length=200)
    subject: str = Field(max_length=32)
    content_md: str
    tags: str = Field(max_length=500)
    pinned: bool
    created_at: _Timestamp
    updated_at: _Timestamp


class _Card(_WithPermissions):
    id: int
    subject: str = Field(max_length=32)
    front_md: str = Field(max_length=800)
    back_md: str = Field(max_length=2000)
    hint_md: str = Field(max_length=400)
    source_node_slug: str = Field(max_length=96)
    scheduler_version: str = Field(max_length=24)
    fsrs_state: int = Field(ge=0, le=3)
    fsrs_step: int | None = Field(ge=0, le=2147483647)
    fsrs_stability: float | None = Field(gt=0)
    fsrs_difficulty: float | None = Field(ge=1, le=10)
    fsrs_lapses: int = Field(ge=0, le=2147483647)
    ease_factor: float
    interval_days: int = Field(ge=0, le=2147483647)
    repetitions: int = Field(ge=0, le=2147483647)
    due_at: _Timestamp
    last_reviewed_at: _Timestamp | None
    created_at: _Timestamp

    @model_validator(mode="after")
    def check_schedule(self):
        if self.fsrs_state and self.last_reviewed_at and self.fsrs_stability:
            if self.fsrs_difficulty is None or (self.fsrs_state != State.Review and self.fsrs_step is None):
                raise ValueError("Incomplete FSRS state")
        return self


class _Review(_Row):
    id: str
    card_id: int
    rating: int = Field(ge=1, le=4)
    state_before: int = Field(ge=0, le=3)
    state_after: int = Field(ge=0, le=3)
    stability_before: float | None
    stability_after: float | None
    difficulty_before: float | None
    difficulty_after: float | None
    scheduled_days: float = Field(ge=0)
    elapsed_days: int = Field(ge=0, le=2147483647)
    reviewed_at: _Timestamp

    @classmethod
    def from_log(cls, log):
        before, after = json.loads(log.before_state_json), json.loads(log.after_state_json)
        return cls(
            id=log.id, card_id=log.card_id, rating=log.rating, reviewed_at=log.reviewed_at,
            state_before=before["state"], state_after=after["state"],
            stability_before=before["stability"], stability_after=after["stability"],
            difficulty_before=before["difficulty"], difficulty_after=after["difficulty"],
            # Fractional days preserve short learning and relearning steps.
            scheduled_days=(utc(log.next_due_at) - utc(log.reviewed_at)) / timedelta(days=1),
            elapsed_days=log.elapsed_days,
        )


class _Item(_WithPermissions):
    id: str
    kind: Literal["document", "experiment", "textbook_excerpt"]
    source_type: Literal["upload", "excerpt"]
    title: str
    subject: str | None
    mime_type: str | None
    content_sha256: str | None
    index_status: str
    metadata: dict[str, Any]
    created_at: _Timestamp
    updated_at: _Timestamp


def max_upload_bytes() -> int | None:
    if settings.max_upload_mb <= 0:
        return None
    return settings.max_upload_mb * 1024 * 1024


def max_import_bytes() -> int | None:
    if settings.max_upload_mb <= 0:
        return None
    # Backups also contain overlapping chunks, SQLite pages or base64 data.
    return max(settings.max_upload_mb * 4, 64) * 1024 * 1024


class _Original(_Row):
    item_id: str
    filename: str
    mime_type: str | None
    sha256: str
    data_b64: str

    def decode(self):
        return b64decode(self.data_b64, validate=True)


class _Chunk(_Row):
    item_id: str
    ordinal: int = Field(ge=0, le=2147483647)
    text: str
    page_start: int | None = Field(ge=0, le=2147483647)
    page_end: int | None = Field(ge=0, le=2147483647)
    section_title: str | None
    locator: dict[str, Any]


class _Node(_WithPermissions):
    id: int
    subject: str = Field(max_length=32)
    slug: str = Field(min_length=1, max_length=96)
    title: str = Field(max_length=120)
    statement: str = Field(max_length=600)
    mastery: str = Field(max_length=24)
    created_at: _Timestamp


class _Edge(_Row):
    from_slug: str = Field(max_length=96)
    to_slug: str = Field(max_length=96)
    chain_id: str = Field(max_length=64)


class _Bundle(BaseModel):
    orrery_meta: _Meta
    learner_profile: LearnerProfileUpdate
    personal_memories: list[_Memory]
    study_notes: list[_Note]
    flashcards: list[_Card]
    flashcard_review_logs: list[_Review]
    vault_items: list[_Item]
    vault_chunks: list[_Chunk]
    vault_originals: list[_Original] = Field(default_factory=list)
    concept_nodes: list[_Node]
    concept_edges: list[_Edge]

    def summary(self):
        return dict(notes=len(self.study_notes), flashcards=len(self.flashcards),
                    memories=len(self.personal_memories), vault_items=len(self.vault_items),
                    concept_nodes=len(self.concept_nodes), review_logs=len(self.flashcard_review_logs))

    @model_validator(mode="after")
    def check_links(self):
        cards = {card.id for card in self.flashcards}
        items = {item.id for item in self.vault_items}
        if len(cards) != len(self.flashcards) or len(items) != len(self.vault_items):
            raise ValueError("Ambiguous source IDs")
        for log in self.flashcard_review_logs:
            if log.card_id not in cards:
                raise ValueError("Unknown flashcard")
            if log.scheduled_days > (datetime.max.replace(tzinfo=timezone.utc) - log.reviewed_at) / timedelta(days=1):
                raise ValueError("Invalid review interval")
        positions = set()
        for chunk in self.vault_chunks:
            key = (chunk.item_id, chunk.ordinal)
            if chunk.item_id not in items or key in positions:
                raise ValueError("Invalid chunk reference")
            positions.add(key)
        uploads = {i.id: i for i in self.vault_items if i.source_type == "upload"}
        limit = max_upload_bytes()
        for original in self.vault_originals:
            item = uploads.pop(original.item_id, None)
            name = original.filename
            if (not item or Path(name).suffix.lower() not in vault.UPLOAD_EXTENSIONS
                    or any(char in name for char in "/\\:\x00\r\n")):
                raise ValueError("Invalid or duplicate original attachment")
            if limit is not None and len(original.data_b64) > 4 * ((limit + 2) // 3):
                raise ValueError("Original attachment too large")
            raw = original.decode()
            if (not raw or (limit is not None and len(raw) > limit) or sha256(raw).hexdigest() != original.sha256
                    or (item.content_sha256 and item.content_sha256 != original.sha256)):
                raise ValueError("Invalid original content")
        return self


def _originals(uid, items):
    folder = user_dir(uid) / "originals"
    limit = max_upload_bytes()
    remaining = max_import_bytes()
    for item in items:
        if item.source_type != "upload" or not item.storage_key:
            continue
        path = folder / item.storage_key
        if path.name != item.storage_key or path.suffix.lower() not in vault.UPLOAD_EXTENSIONS:
            continue
        try:
            if path.is_symlink() or not path.is_file() or (limit is not None and path.stat().st_size > limit):
                continue
            with path.open("rb") as file:
                raw = file.read() if limit is None else file.read(limit + 1)
        except OSError:
            continue  # Preview reports every missing upload, including unavailable files.
        digest = sha256(raw).hexdigest()
        if not raw or (limit is not None and len(raw) > limit) or (item.content_sha256 and digest != item.content_sha256):
            continue
        name = json.loads(item.metadata_json).get("filename")
        if (not isinstance(name, str) or Path(name).suffix.lower() != path.suffix.lower()
                or any(char in name for char in "/\\:\x00\r\n")):
            name = "原件" + path.suffix
        if remaining is not None:
            remaining -= len(raw)
            if remaining < 0:
                raise HTTPException(413, "备份超过导入大小限制，无法完整导出。")
        yield _Original(item_id=item.id, filename=name, mime_type=item.mime_type,
                        sha256=digest, data_b64=b64encode(raw).decode("ascii"))


def _strip_credentials(obj):
    # User-editable metadata and experiment snapshots may contain nested provider settings.
    return {key: value for key, value in obj.items()
            if key.casefold().replace("_", "").replace("-", "") not in _CREDENTIAL_KEYS}


def _snapshot(db, user, fmt):
    uid = user.id
    vault.reconcile(db, uid)
    profile = profile_for(db, user)
    standalone = vault.items_for(uid).where(Item.source_type.in_(("upload", "excerpt")))
    chunks = select(Chunk).join(Item, Item.id == Chunk.item_id).where(
        Chunk.user_id == uid, Item.user_id == uid, Item.deleted_at.is_(None),
        Item.source_type.in_(("upload", "excerpt")), Chunk.item_revision == Item.revision,
    ).order_by(Chunk.item_id, Chunk.ordinal)
    logs = select(FlashcardReviewLog).join(Flashcard).where(
        FlashcardReviewLog.user_id == uid, Flashcard.user_id == uid,
    ).order_by(FlashcardReviewLog.reviewed_at)

    def owned(model):
        return db.exec(select(model).where(model.user_id == uid).order_by(model.id)).all()

    # Include hidden projections: their retained opt-outs still apply to the source.
    permissions = {(source, key): (ai, offline) for source, key, ai, offline in db.exec(
        select(Item.source_type, Item.source_key, Item.allow_ai, Item.offline_allowed).where(
            Item.user_id == uid, Item.source_type.in_(("study_note", "personal_memory", "flashcard", "concept_node")),
        )
    )}

    def export_row(schema, obj, key=None):
        values = {name: getattr(obj, name) for name in schema.model_fields if name != key and name not in _ITEM_FLAGS}
        if key:
            values[key] = json.loads(getattr(obj, key + "_json"), object_hook=_strip_credentials)
        if schema is _Item:
            values["allow_ai"], values["offline_allowed"] = obj.allow_ai, obj.offline_allowed
        elif issubclass(schema, _WithPermissions):
            source = vault.PROJECTIONS[type(obj)][1]
            # Paused and candidate memories have no active projection.
            fallback = (obj.allow_ai, obj.offline_allowed) if isinstance(obj, PersonalMemory) else (False, False)
            values["allow_ai"], values["offline_allowed"] = permissions.get((source, str(obj.id)), fallback)
        return values

    standalone_items = db.exec(standalone).all()
    bundle = _Bundle(
        orrery_meta=_Meta(schema_version=_SCHEMA, exported_at=utc_now(), format=fmt, counts={}),
        learner_profile=export_row(LearnerProfileUpdate, profile, "subject_preferences"),
        personal_memories=[export_row(_Memory, row, "source_refs") for row in owned(PersonalMemory)],
        study_notes=[export_row(_Note, row) for row in owned(StudyNote)],
        flashcards=[export_row(_Card, row) for row in owned(Flashcard)],
        flashcard_review_logs=[_Review.from_log(row) for row in db.exec(logs)],
        vault_items=[export_row(_Item, row, "metadata") for row in standalone_items],
        vault_chunks=[export_row(_Chunk, row, "locator") for row in db.exec(chunks)],
        vault_originals=list(_originals(uid, standalone_items)),
        concept_nodes=[export_row(_Node, row) for row in owned(Node)], concept_edges=owned(Edge),
    )
    bundle.orrery_meta.counts = bundle.summary()
    return bundle


# SQL identifiers come exclusively from the v1 models. Nested JSON values are
# stored as UTF-8 text, with one ordinary relational row per object.
_JSON_COLUMNS = {"counts", "subject_preferences", "source_refs", "metadata", "locator"}


def _tables():
    for name, field in _Bundle.model_fields.items():
        if name == "vault_originals":
            continue  # SQLite stores raw BLOBs instead of JSON's base64 text.
        many = get_origin(field.annotation) is list
        schema = get_args(field.annotation)[0] if many else field.annotation
        yield name, schema.model_fields, many


def _sql_type(field):
    if field.annotation in (int, bool, int | None, bool | None):
        return "INTEGER"
    if field.annotation in (float, float | None):
        return "REAL"
    return "TEXT"


def _check_integrity(conn):
    if conn.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise ValueError("SQLite integrity check failed")


def _write_sqlite(path, bundle):
    data = bundle.model_dump(mode="json", exclude={"vault_originals"})
    with closing(sqlite3.connect(path)) as conn, conn:
        conn.execute("PRAGMA user_version = 1")
        conn.execute("PRAGMA foreign_keys = ON")
        for name, columns, many in _tables():
            definitions = [f"{key} {_sql_type(field)}" + (" PRIMARY KEY" if key == "id" else "")
                           for key, field in columns.items()]
            if name == "vault_chunks":
                definitions.extend(["PRIMARY KEY (item_id, ordinal)", "FOREIGN KEY (item_id) REFERENCES vault_items(id)"])
            if name == "flashcard_review_logs":
                definitions.append("FOREIGN KEY (card_id) REFERENCES flashcards(id)")
            conn.execute(f"CREATE TABLE {name} ({', '.join(definitions)})")
            rows = data[name] if many else [data[name]]
            conn.executemany(f"INSERT INTO {name} VALUES ({','.join('?' for _ in columns)})", (
                [json.dumps(row[k], ensure_ascii=False) if k in _JSON_COLUMNS else row[k] for k in columns]
                for row in rows
            ))
        conn.execute("CREATE TABLE vault_originals (item_id TEXT PRIMARY KEY REFERENCES vault_items(id), "
                     "filename TEXT, mime_type TEXT, sha256 TEXT, data BLOB)")
        for original in bundle.vault_originals:
            conn.execute("INSERT INTO vault_originals VALUES (?,?,?,?,?)", (
                original.item_id, original.filename, original.mime_type, original.sha256, original.decode(),
            ))
        conn.commit()
        _check_integrity(conn)


def _read_sqlite(path):
    data = {}
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)) as conn:
        conn.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
        conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, path.stat().st_size)
        conn.execute("PRAGMA trusted_schema = OFF")
        conn.execute("PRAGMA query_only = ON")
        tables = {row[1] for row in conn.execute("PRAGMA table_list") if row[0] == "main" and row[2] == "table"}
        if "orrery_meta" not in tables:
            raise ValueError("Not an Orrery database")
        _check_integrity(conn)
        for name, columns, many in _tables():
            if name not in tables:
                raise ValueError("Missing backup table")
            # Reject views, virtual tables and generated columns. Never run SQL from sqlite_schema.
            stored = {r[1] for r in conn.execute(f"PRAGMA table_xinfo({name})") if r[6] == 0}
            if name in _ITEM_TABLES:
                columns = {k: v for k, v in columns.items() if k in stored or k not in _ITEM_FLAGS}
            if not stored.issuperset(columns):
                raise ValueError("Missing backup columns")
            rows = []
            for values in conn.execute(f"SELECT {','.join(columns)} FROM {name}"):
                row = dict(zip(columns, values))
                for key, field in columns.items():
                    if key in _JSON_COLUMNS:
                        row[key] = json.loads(row[key])
                    elif key in _ITEM_FLAGS and row[key] is None:
                        # SQLite also represents an omitted value in an existing column as NULL.
                        del row[key]
                    elif field.annotation in (bool, bool | None) and row[key] in (0, 1):
                        row[key] = bool(row[key])
                rows.append(row)
                if not many and len(rows) > 1:
                    raise ValueError("Unexpected duplicate row")
            if not many and not rows:
                raise ValueError("Missing backup row")
            data[name] = rows if many else rows[0]
            if name == "orrery_meta" and data[name]["schema_version"] != _SCHEMA:
                raise ValueError("Unsupported schema version")
        if "vault_originals" in tables:
            stored = {r[1] for r in conn.execute("PRAGMA table_xinfo(vault_originals)") if r[6] == 0}
            if not {"item_id", "filename", "mime_type", "sha256", "data"} <= stored:
                raise ValueError("Missing original attachment columns")
            data["vault_originals"] = []
            upload_limit = max_upload_bytes()
            for item_id, filename, mime, digest, raw in conn.execute(
                "SELECT item_id, filename, mime_type, sha256, data FROM vault_originals"
            ):
                if not isinstance(raw, bytes) or (upload_limit is not None and len(raw) > upload_limit):
                    raise ValueError("Invalid original attachment BLOB")
                data["vault_originals"].append(dict(item_id=item_id, filename=filename, mime_type=mime,
                                                    sha256=digest, data_b64=b64encode(raw).decode("ascii")))
    return data


def _uuid(value):
    try:
        return str(UUID(value))
    except ValueError:
        raise HTTPException(404, "未找到备份文件") from None


def _filename(path, export_id):
    stamp = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)
    return f"orrery-vault-{stamp:%Y%m%d}-{export_id[:8]}.orrery{path.suffix}"


def export_vault(db: Session, user: User, fmt: Format):
    bundle = _snapshot(db, user, fmt)
    export_id = new_id()
    folder = user_dir(user.id) / "exports"
    folder.mkdir(exist_ok=True)
    path = folder / f"{export_id}.orrery.{fmt}"
    try:
        if fmt == "db":
            _write_sqlite(path, bundle)
        else:
            path.write_text(bundle.model_dump_json(), encoding="utf-8")
        # Never issue a download that cannot be restored or silently drop files to fit.
        import_limit = max_import_bytes()
        if import_limit is not None and path.stat().st_size > import_limit:
            raise HTTPException(413, "备份超过导入大小限制，无法完整导出。")
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return VaultExportOut(
        export_id=export_id, format=fmt, filename=_filename(path, export_id),
        size_bytes=path.stat().st_size, download_url=f"/api/vault/exports/{export_id}/download",
        created_at=bundle.orrery_meta.exported_at, counts=bundle.orrery_meta.counts,
    )


def download(uid, export_id):
    export_id = _uuid(export_id)
    folder = user_dir(uid) / "exports"
    for fmt, media in (("db", "application/x-sqlite3"), ("json", "application/json")):
        path = folder / f"{export_id}.orrery.{fmt}"
        if path.is_file() and not path.is_symlink():
            return path, _filename(path, export_id), media
    raise HTTPException(404, "未找到备份文件")


def _valid_profile(db, raw, warnings):
    """An unavailable timezone or province should not prevent restoring study materials."""
    if not isinstance(raw, dict):
        raise ValueError("Invalid profile")
    valid = {}
    for key in LearnerProfileUpdate.model_fields:
        if key not in raw:
            continue
        value = raw[key]
        try:
            LearnerProfileUpdate.model_validate_json(json.dumps({key: value}), strict=True)
            if value is None and key not in {"daily_minutes", "target_province_code", "target_exam_date"}:
                raise ValueError("Null preference")
            if key == "target_province_code" and value is not None:
                value = value.upper()
                if not db.get(ProvinceProfile, value):
                    raise ValueError("Unknown province")
            if key == "timezone_name":
                user_timezone(value)
        except (ValueError, HTTPException, OSError):
            warnings.append(f"已忽略无效的学习画像字段 {key}")
        else:
            valid[key] = value
    return valid


def _plan_merge(db, uid, bundle):
    """Recompute under the user lock at commit. A preview never reserves a key."""
    conflicts = []

    def unique(entity, rows, seen, key, title):
        result = []
        for row in rows:
            identity = key(row)
            if identity is not None and identity in seen:
                conflicts.append(dict(entity=entity, title=title(row)[:200], resolution="skip_duplicate"))
            else:
                seen.add(identity)
                result.append(row)
        return result

    notes = set(db.exec(select(StudyNote.title, StudyNote.content_md).where(StudyNote.user_id == uid)))
    cards = set(db.exec(select(Flashcard.front_md, Flashcard.back_md).where(Flashcard.user_id == uid)))
    memories = set(db.exec(select(PersonalMemory.kind, PersonalMemory.content).where(PersonalMemory.user_id == uid)))
    hashes = set(db.exec(select(Item.source_type, Item.content_sha256).where(
        Item.user_id == uid, Item.deleted_at.is_(None), Item.source_type.in_(("upload", "excerpt")),
    )))
    slugs = set(db.exec(select(Node.slug).where(Node.user_id == uid)))
    edges = set(db.exec(select(Edge.from_slug, Edge.to_slug).where(Edge.user_id == uid)))

    plan = bundle.model_copy()
    plan.study_notes = unique("note", bundle.study_notes, notes, lambda n: (n.title, n.content_md), lambda n: n.title)
    plan.flashcards = unique("flashcard", bundle.flashcards, cards, lambda c: (c.front_md, c.back_md), lambda c: c.front_md)
    plan.personal_memories = unique("memory", bundle.personal_memories, memories,
                                    lambda m: (m.kind, m.content), lambda m: m.content)
    plan.vault_items = unique("vault_item", bundle.vault_items, hashes,
                              lambda i: (i.source_type, i.content_sha256) if i.content_sha256 else None,
                              lambda i: i.title)
    plan.concept_nodes = unique("concept_node", bundle.concept_nodes, slugs, lambda n: n.slug, lambda n: n.title)
    plan.concept_edges = []
    for edge in bundle.concept_edges:
        pair = (edge.from_slug, edge.to_slug)
        if pair not in edges and edge.from_slug in slugs and edge.to_slug in slugs:
            plan.concept_edges.append(edge)
            edges.add(pair)

    # Never merge chunks or reviews into skipped parents. Verified originals can
    # still repair a missing upload by digest, independently of the backup ID.
    card_ids = {c.id for c in plan.flashcards}
    item_ids = {i.id for i in plan.vault_items}
    plan.flashcard_review_logs = [r for r in bundle.flashcard_review_logs if r.card_id in card_ids]
    plan.vault_chunks = [c for c in bundle.vault_chunks if c.item_id in item_ids]
    return plan, conflicts


def preview(db: Session, uid: str, filename: str, raw: bytes):
    filename = Path(filename.replace("\\", "/")).name
    fmt = {".db": "db", ".sqlite": "db", ".json": "json"}.get(Path(filename).suffix.lower())
    if not fmt:
        raise HTTPException(415, "仅支持 SQLite 或 JSON 备份文件")
    folder = user_dir(uid) / "imports"
    folder.mkdir(exist_ok=True)
    import_id = new_id()
    result = dict(import_id=import_id, format=fmt, filename=filename)
    warnings = []
    try:
        if fmt == "db":
            with TemporaryDirectory(dir=folder) as tmp:
                path = Path(tmp) / "backup.db"
                path.write_bytes(raw)
                data = _read_sqlite(path)
        else:
            data = json.loads(raw.decode("utf-8-sig"))
        if (not isinstance(data, dict) or not isinstance(data.get("orrery_meta"), dict)
                or data["orrery_meta"].get("schema_version") != _SCHEMA):
            raise ValueError("Unsupported schema version")
        data["learner_profile"] = _valid_profile(db, data.get("learner_profile"), warnings)
        bundle = _Bundle.model_validate_json(json.dumps(data, ensure_ascii=False, allow_nan=False), strict=True)
        if any(not _ITEM_FLAGS <= row.model_fields_set for table in _ITEM_TABLES for row in getattr(bundle, table)):
            warnings.append("检测到备份中部分条目缺少逐项授权标记。缺少 AI 授权的条目默认设为「仅自留」，"
                            "缺少离线授权的条目不写入离线镜像。恢复后可按需手动开启。")
        originals = {o.item_id for o in bundle.vault_originals}
        if any(i.source_type == "upload" and i.id not in originals for i in bundle.vault_items):
            warnings.append("部分上传资料未包含原始附件，恢复后仅保留文本切片。")
        bundle.orrery_meta.counts = bundle.summary()
        staged = bundle.model_dump_json(exclude_unset=True)
    except (ValueError, TypeError, sqlite3.Error, OverflowError, RecursionError):
        return VaultImportPreviewOut(**result, valid=False, summary={}, conflicts=[],
                                     warnings=["备份文件损坏、结构不完整或版本不受支持，请选择有效的 Orrery v1 备份。"])

    _, conflicts = _plan_merge(db, uid, bundle)
    (folder / f"{import_id}.staged.json").write_text(staged, encoding="utf-8")
    return VaultImportPreviewOut(**result, valid=True, summary=bundle.summary(), conflicts=conflicts, warnings=warnings)


def _merge_profile(db, user, patch):
    if not patch.model_fields_set:
        return
    profile = db.get(LearnerProfile, user.id)
    changed = profile is None
    if profile is None:
        profile = LearnerProfile(user_id=user.id)
    for key, value in patch.model_dump(exclude_unset=True).items():
        if key in _CONSENT_FLAGS:
            value = bool(getattr(profile, key) and value)
        elif key == "subject_preferences":
            key, value = "subject_preferences_json", json.dumps(value, ensure_ascii=False)
        if getattr(profile, key) != value:
            setattr(profile, key, value)
            changed = True
    if changed:
        profile.revision += 1
        profile.updated_at = utc_now()
        db.add(profile)
        db.add(VaultChange(user_id=user.id, operation="profile", revision=profile.revision))


def _restore_reviews(db, uid, cards, reviews):
    # The live store keeps FSRS snapshots. Only use destination IDs in those snapshots.
    previous = {}
    for row in sorted(reviews, key=lambda r: r.reviewed_at):
        card = cards[row.card_id]
        due = row.reviewed_at + timedelta(days=row.scheduled_days)
        before = previous.get(card.id, dict(card_id=card.id, step=0, due=utc(card.created_at).isoformat(),
                                             last_review=None))
        before.update(state=row.state_before, stability=row.stability_before, difficulty=row.difficulty_before)
        # Review snapshots omit the step in v1. Hard keeps the current step,
        # Good advances it, and Again starts learning/relearning at zero.
        if row.state_after == State.Review:
            step = None
        elif row.rating == Rating.Hard:
            step = before["step"]
        elif row.rating == Rating.Good:
            step = (before["step"] or 0) + 1
        else:
            step = 0
        after = dict(card_id=card.id, state=row.state_after, stability=row.stability_after,
                     difficulty=row.difficulty_after, step=step, last_review=row.reviewed_at.isoformat(),
                     due=due.isoformat())
        db.add(FlashcardReviewLog(
            user_id=uid, card_id=card.id, client_review_id=new_id(), rating=row.rating,
            reviewed_at=row.reviewed_at, elapsed_days=row.elapsed_days, next_due_at=due,
            retrievability_before=compute_retrievability(row.stability_before, row.elapsed_days),
            before_state_json=json.dumps(before), after_state_json=json.dumps(after),
        ))
        previous[card.id] = after


def _restore_originals(db, uid, originals, items, cleanup):
    if not originals:
        return
    folder = user_dir(uid) / "originals"
    folder.mkdir(exist_ok=True)

    def attach(item, original, key):
        path = folder / (key + Path(original.filename).suffix.lower())
        raw = original.decode()
        with path.open("xb") as file:
            cleanup.callback(path.unlink, missing_ok=True)
            file.write(raw)
        item.storage_key = path.name
        item.content_sha256 = original.sha256
        item.mime_type = original.mime_type or item.mime_type
        metadata = json.loads(item.metadata_json)
        metadata.update(filename=original.filename, size_bytes=len(raw))
        item.metadata_json = json.dumps(metadata, ensure_ascii=False)

    duplicates = {}
    for original in originals:
        if original.item_id in items:
            item = items[original.item_id]
            attach(item, original, item.source_key)
        else:
            duplicates[original.sha256] = original

    if duplicates:
        matches = vault.items_for(uid).where(Item.source_type == "upload", Item.content_sha256.in_(duplicates.keys()))
        for item in db.exec(matches):
            if item.storage_key and (folder / item.storage_key).is_file():
                continue
            # Preserve local content, permissions and chunk revisions. A fresh key
            # also avoids overwriting an orphan file if the old key was cleared.
            attach(item, duplicates[item.content_sha256], new_id())
            item.updated_at = utc_now()
            vault.change(db, item)


def _insert(db, user, plan, cleanup):
    uid = user.id
    _merge_profile(db, user, plan.learner_profile)
    projected = []

    def add_projected(model, row):
        obj = model(user_id=uid, **row.model_dump(exclude={"id"} | _ITEM_FLAGS))
        db.add(obj)
        projected.append((obj, row))
        return obj

    for row in plan.study_notes:
        add_projected(StudyNote, row)
    for row in plan.personal_memories:
        refs = [r.model_dump() for r in row.source_refs]
        db.add(PersonalMemory(user_id=uid, source_refs_json=json.dumps(refs, ensure_ascii=False),
                              **row.model_dump(exclude={"id", "source_refs"})))
        db.add(VaultChange(user_id=uid, operation="memory"))
    for row in plan.concept_nodes:
        add_projected(Node, row)
    for row in plan.concept_edges:
        db.add(Edge(user_id=uid, **row.model_dump()))

    cards = {c.id: add_projected(Flashcard, c) for c in plan.flashcards}
    items = {}
    for row in plan.vault_items:
        item = Item(user_id=uid, source_key=new_id(), metadata_json=json.dumps(row.metadata, ensure_ascii=False),
                    **row.model_dump(exclude={"id", "metadata"}))
        items[row.id] = item
        db.add(item)
        vault.change(db, item)
    _restore_originals(db, uid, plan.vault_originals, items, cleanup)
    db.flush()
    _restore_reviews(db, uid, cards, plan.flashcard_review_logs)
    for row in plan.vault_chunks:
        item = items[row.item_id]
        db.add(Chunk(user_id=uid, item_id=item.id, item_revision=item.revision,
                     text_sha256=sha256(row.text.encode()).hexdigest(), locator_json=json.dumps(row.locator),
                     **row.model_dump(exclude={"item_id", "locator"})))
    db.flush()
    # Only newly inserted destination keys may inherit the backup's permissions.
    return {(vault.PROJECTIONS[type(obj)][1], str(obj.id)): (row.allow_ai, row.offline_allowed)
            for obj, row in projected}


def commit_import(db: Session, user: User, import_id: str):
    import_id = _uuid(import_id)
    uid = user.id
    path = user_dir(uid) / "imports" / f"{import_id}.staged.json"
    vault.lock_user(db, uid)
    if not path.is_file() or path.is_symlink():
        raise HTTPException(404, "未找到待导入的备份")
    try:
        bundle = _Bundle.model_validate_json(path.read_bytes(), strict=True)
    except ValidationError:
        raise HTTPException(400, "备份校验失败，请重新预检") from None
    plan, _ = _plan_merge(db, uid, bundle)
    imported = plan.summary()
    skipped = {key: total - imported[key] for key, total in bundle.summary().items()}

    # Claim the staged file before releasing the DB lock. A failed transaction can be retried.
    claimed = path.with_suffix(".committing")
    path.rename(claimed)
    with ExitStack() as cleanup:
        cleanup.callback(claimed.rename, path)
        cleanup.callback(db.rollback)
        db.info["vault_import"] = True
        try:
            permissions = _insert(db, user, plan, cleanup)
        finally:
            db.info.pop("vault_import", None)
        # Flush projections in the same transaction. Standalone changes were flushed
        # with tracking suspended, so explicitly schedule the post-commit index refresh.
        vault.sync_sources(db, uid, permissions=permissions)
        db.info.setdefault("vault_dirty", set()).add(uid)
        db.commit()
        cleanup.pop_all()
    claimed.unlink()
    return VaultImportCommitOut(import_id=import_id, imported=imported, skipped=skipped,
                                message="个人知识库已合并，重复记录已跳过。")
