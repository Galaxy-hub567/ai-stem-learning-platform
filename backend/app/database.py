from collections.abc import Generator
from pathlib import Path
from sqlalchemy.engine import make_url
from sqlalchemy import event, inspect, text
from sqlmodel import Session, SQLModel, create_engine

from app.config import settings


def _normalize_db_url(db_url: str) -> str:
    url = (db_url or "").strip()
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


def _build_engine(db_url: str):
    normalized = _normalize_db_url(db_url)
    if normalized.startswith("sqlite"):
        database = make_url(normalized).database
        if database and database != ":memory:" and not database.startswith("file:"):
            Path(database).parent.mkdir(parents=True, exist_ok=True)
        eng = create_engine(
            normalized,
            echo=False,
            connect_args={"check_same_thread": False, "timeout": 15},
        )
    else:
        eng = create_engine(
            normalized,
            echo=False,
            pool_pre_ping=True,
            pool_size=10,
            max_overflow=20,
        )

    if normalized.startswith("sqlite"):
        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA busy_timeout=5000;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.close()

    return eng


engine = _build_engine(settings.database_url)


def _ensure_additive_columns(target_engine) -> None:
    """Idempotent upgrades. Existing due_at and review history stay untouched."""
    migrations = [
        ("province_profiles", "exam_region", "VARCHAR(32) DEFAULT '新课标 I 卷'"),
        ("resources", "chapter_id", "INTEGER"),
        ("resources", "source_origin", "VARCHAR(128) DEFAULT '教师校本上传'"),
        ("quizzes", "chapter_id", "INTEGER"),
        ("quizzes", "grade_hint", "VARCHAR(16) DEFAULT '高三'"),
        ("quizzes", "source_origin", "VARCHAR(128) DEFAULT '教师自建试卷'"),
        ("users", "password_hash", "VARCHAR(255) DEFAULT ''"),
        ("user_llm_configs", "reasoning_effort", "VARCHAR(16) DEFAULT 'medium'"),
        ("chatgpt_accounts", "oauth_client_id", "VARCHAR(255) DEFAULT ''"),
        ("chatgpt_accounts", "id_token", "TEXT DEFAULT ''"),
        ("chatgpt_accounts", "scopes", "TEXT DEFAULT ''"),
        ("learning_turns", "usage_json", "TEXT DEFAULT ''"),
        ("shared_artifacts", "is_public_gallery", "BOOLEAN DEFAULT 1"),
        ("shared_artifacts", "is_featured", "BOOLEAN DEFAULT 0"),
        ("shared_artifacts", "teacher_verified", "BOOLEAN DEFAULT 0"),
        ("shared_artifacts", "endorsed_by", "VARCHAR(80) DEFAULT ''"),
        ("shared_artifacts", "tags_json", "TEXT DEFAULT '[]'"),
        ("flashcards", "fsrs_stability", "FLOAT"),
        ("flashcards", "fsrs_difficulty", "FLOAT"),
        ("flashcards", "fsrs_state", "INTEGER NOT NULL DEFAULT 0"),
        ("flashcards", "fsrs_step", "INTEGER"),
        ("flashcards", "fsrs_lapses", "INTEGER NOT NULL DEFAULT 0"),
        ("flashcards", "scheduler_version", "VARCHAR(24) NOT NULL DEFAULT 'sm2'"),
        ("learning_sessions", "use_personal_vault", "BOOLEAN"),
        ("learning_sessions", "pinned_vault_item_id", "VARCHAR"),
        ("learning_sessions", "pinned_vault_chunk_id", "VARCHAR"),
        ("personal_memories", "allow_ai", "BOOLEAN NOT NULL DEFAULT 1"),
        ("personal_memories", "offline_allowed", "BOOLEAN NOT NULL DEFAULT 1"),
    ]
    with target_engine.begin() as conn:
        dialect = conn.dialect.name
        if dialect == "sqlite":
            conn.exec_driver_sql("BEGIN IMMEDIATE")
        inspector = inspect(conn)
        legacy_flags = set()
        if inspector.has_table("personal_memories") and inspector.has_table("personal_vault_items"):
            legacy_flags = {"allow_ai", "offline_allowed"} - {
                column["name"] for column in inspector.get_columns("personal_memories")
            }
        for table_name, col_name, col_def in migrations:
            if dialect == "postgresql":
                if col_def.startswith("BOOLEAN"):
                    col_def = col_def.replace("DEFAULT 1", "DEFAULT TRUE").replace("DEFAULT 0", "DEFAULT FALSE")
                conn.execute(text(f"ALTER TABLE IF EXISTS {table_name} ADD COLUMN IF NOT EXISTS {col_name} {col_def}"))
                continue
            if dialect != "sqlite":
                continue
            rows = conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
            if not rows:
                continue
            existing = {r[1] for r in rows}
            if col_name not in existing:
                conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))

        # Before this upgrade only the projection recorded a memory's opt-outs.
        for flag in legacy_flags:
            conn.execute(text(f"""
                UPDATE personal_memories SET {flag} = FALSE
                WHERE EXISTS (
                    SELECT 1 FROM personal_vault_items AS item
                    WHERE item.user_id = personal_memories.user_id
                      AND item.source_type = 'personal_memory'
                      AND item.source_key = personal_memories.id AND item.{flag} = FALSE
                )
            """))


def create_db_and_tables(target_engine=None) -> None:
    import app.models  # noqa: F401 - register all SQLModel tables
    eng = target_engine or engine
    SQLModel.metadata.create_all(eng)
    _ensure_additive_columns(eng)


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
