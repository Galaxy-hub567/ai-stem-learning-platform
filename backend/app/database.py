from collections.abc import Generator
from sqlalchemy import event, text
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
    """Safely add new columns to existing SQLite tables without wiping user data."""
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
    ]
    with target_engine.begin() as conn:
        for table_name, col_name, col_def in migrations:
            rows = conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
            if not rows:
                continue
            existing = {r[1] for r in rows}
            if col_name not in existing:
                conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))


def create_db_and_tables(target_engine=None) -> None:
    import app.models  # noqa: F401 - register all SQLModel tables
    eng = target_engine or engine
    SQLModel.metadata.create_all(eng)
    if str(eng.url).startswith("sqlite"):
        _ensure_additive_columns(eng)


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
