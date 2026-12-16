"""Per-account, disposable FTS5 cache. No raw SQL from the search box."""
from contextlib import closing
from hashlib import sha256
from html import escape
from pathlib import Path
import re
import sqlite3
import unicodedata

from sqlmodel import Session, select

from app.config import settings
from app.models import PersonalVaultChunk as Chunk, PersonalVaultItem as Item, VaultChange


def user_dir(uid: str) -> Path:
    # Windows filenames are case insensitive. Never accept an arbitrary path component.
    safe = uid if re.fullmatch(r"(?:student|teacher)_[a-z0-9]+", uid) else "uid-" + sha256(uid.encode()).hexdigest()
    folder = Path(settings.vault_dir) / safe
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def normalize(text: str) -> str:
    return unicodedata.normalize("NFKC", text).casefold()


def tokens(text: str, *, index=False):
    words = re.findall(r"[\u3400-\u9fff]+|[a-z0-9]+|[α-ω]+", normalize(text))
    for word in words:
        if "\u3400" <= word[0] <= "\u9fff" and len(word) > 1:
            if index:
                yield word
                yield from word
            for i in range(len(word) - 1):
                yield word[i:i + 2]
        else:
            yield word


def latest_change(db, uid):
    return db.exec(select(VaultChange).where(VaultChange.user_id == uid)
                   .order_by(VaultChange.seq.desc()).limit(1)).first()


def sync_index(db: Session, uid: str, *, rebuild=False, path=None) -> None:
    """Replay the committed change cursor, fetching only the latest authoritative revisions."""
    dest = path or user_dir(uid) / "index.sqlite"
    with closing(sqlite3.connect(dest, timeout=10)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("CREATE VIRTUAL TABLE IF NOT EXISTS vault_fts USING fts5("
                     "title, body, chunk_id UNINDEXED, item_id UNINDEXED, revision UNINDEXED)")
        cursor = conn.execute("PRAGMA user_version").fetchone()[0]
        last = latest_change(db, uid)
        end = last.seq if last else 0
        if rebuild or not cursor or cursor > end:
            conn.execute("DELETE FROM vault_fts")
            changed = None
        elif cursor == end:
            return
        else:
            changed = set(db.exec(select(VaultChange.item_id).where(
                VaultChange.user_id == uid, VaultChange.seq > cursor, VaultChange.seq <= end,
                VaultChange.item_id.is_not(None),
            )))
            conn.executemany("DELETE FROM vault_fts WHERE item_id=?", [(key,) for key in changed])
        stmt = select(Chunk, Item).join(Item, Chunk.item_id == Item.id).where(
            Chunk.user_id == uid, Item.user_id == uid, Item.deleted_at.is_(None),
            Chunk.item_revision == Item.revision,
        )
        if changed is not None:
            stmt = stmt.where(Item.id.in_(changed))
        conn.executemany("INSERT INTO vault_fts VALUES(?,?,?,?,?)", (
            (" ".join(tokens(item.title, index=True)), " ".join(tokens(chunk.text, index=True)),
             chunk.id, item.id, item.revision) for chunk, item in db.exec(stmt)
        ))
        conn.execute(f"PRAGMA user_version={int(end)}")


def ranked(db, uid, query, *, related=False):
    terms = list(dict.fromkeys(tokens(query)))
    if related:
        terms = [t for t in terms if len(t) > 1 and t not in {"什么", "怎么", "如何", "这个", "请问", "为什"}]
    if not terms:
        return []
    op = " OR " if related else " AND "
    expression = op.join(f'"{term}"' for term in terms[:80])
    sync_index(db, uid)
    with closing(sqlite3.connect(user_dir(uid) / "index.sqlite")) as conn:
        return conn.execute(
            "SELECT chunk_id,revision,bm25(vault_fts,4,1) AS rank_score "
            "FROM vault_fts WHERE vault_fts MATCH ? ORDER BY rank_score,chunk_id",
            (expression,),
        ).fetchall()


def snippet(title, body, query):
    needles = normalize(query).split()
    text = body if any(t in normalize(body) for t in needles) else title
    clean = normalize(text)
    at = min((clean.find(t) for t in needles if t in clean), default=0)
    start, end = max(0, at - 45), at + 125
    section = text[start:end]
    # Escape the document itself before emitting the only allowed markup.
    pattern = "|".join(map(re.escape, sorted(needles, key=len, reverse=True)))
    parts = re.split(f"({pattern})", section, flags=re.I)
    result = "".join(f"<mark>{escape(p)}</mark>" if i % 2 else escape(p) for i, p in enumerate(parts))
    if "<mark>" not in result and needles:
        result = re.sub(pattern, lambda m: f"<mark>{m.group()}</mark>", escape(normalize(section)), flags=re.I)
    return ("…" if start else "") + result + ("…" if end < len(text) else "")
