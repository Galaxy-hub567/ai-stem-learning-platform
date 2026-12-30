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


_ADDITIVE_MIGRATIONS = [
    ("submissions", "attempt_id", "VARCHAR(80)"),
    ("submissions", "grading_task_id", "VARCHAR(32)"),
    ("submissions", "quiz_subject", "VARCHAR(32)"),
    ("submissions", "quiz_chapter_id", "INTEGER"),
    ("answers", "question_snapshot_json", "TEXT"),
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
    ("async_tasks", "lease_expires_at", "TIMESTAMP"),
]

_PG_DDL_ADVISORY_LOCK_KEY = 79192026


def _ensure_additive_columns_on_conn(conn) -> None:
    """Idempotent upgrades on an open transactional connection."""
    dialect = conn.dialect.name
    inspector = inspect(conn)
    legacy_flags = set()
    if inspector.has_table("personal_memories") and inspector.has_table("personal_vault_items"):
        legacy_flags = {"allow_ai", "offline_allowed"} - {
            column["name"] for column in inspector.get_columns("personal_memories")
        }
    for table_name, col_name, col_def in _ADDITIVE_MIGRATIONS:
        if dialect == "postgresql":
            pg_def = col_def
            if pg_def.startswith("BOOLEAN"):
                pg_def = pg_def.replace("DEFAULT 1", "DEFAULT TRUE").replace("DEFAULT 0", "DEFAULT FALSE")
            conn.execute(text(f"ALTER TABLE IF EXISTS {table_name} ADD COLUMN IF NOT EXISTS {col_name} {pg_def}"))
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


def _ensure_unique_indexes_on_conn(conn) -> None:
    """Idempotently add critical unique indexes; never abort startup on pre-existing duplicates."""
    inspector = inspect(conn)
    # NULL keys are valid for all legacy attempts, including repeated submissions.
    if inspector.has_table("submissions"):
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_submissions_attempt "
            "ON submissions (student_id, quiz_id, attempt_id)"
        ))
    specs = (
        ("users", "uq_users_username", ("username",), False),
        ("classroom_members", "uq_classroom_members_classroom_student", ("classroom_id", "student_id"), True),
        ("wrong_questions", "uq_wrong_questions_student_question", ("student_id", "question_id"), False),
    )
    for table_name, index_name, cols, safe_dedupe in specs:
        if not inspector.has_table(table_name):
            continue
        col_list = ", ".join(cols)
        has_dups = conn.execute(
            text(
                f"SELECT 1 FROM {table_name} "
                f"GROUP BY {col_list} HAVING COUNT(*) > 1 LIMIT 1"
            )
        ).first()
        if has_dups:
            if safe_dedupe:
                conn.execute(
                    text(
                        f"DELETE FROM {table_name} "
                        f"WHERE id NOT IN ("
                        f"  SELECT MIN(id) FROM {table_name} GROUP BY {col_list}"
                        f")"
                    )
                )
            else:
                continue
        conn.execute(
            text(f"CREATE UNIQUE INDEX IF NOT EXISTS {index_name} ON {table_name} ({col_list})")
        )


def _ensure_additive_columns(target_engine) -> None:
    """Idempotent upgrades. Existing due_at and review history stay untouched."""
    with target_engine.begin() as conn:
        if conn.dialect.name == "sqlite":
            conn.exec_driver_sql("BEGIN IMMEDIATE")
        _ensure_additive_columns_on_conn(conn)


def create_db_and_tables(target_engine=None) -> None:
    import app.models  # noqa: F401 - register all SQLModel tables
    eng = target_engine or engine
    if eng.dialect.name == "postgresql":
        with eng.begin() as conn:
            conn.execute(text(f"SELECT pg_advisory_xact_lock({_PG_DDL_ADVISORY_LOCK_KEY})"))
            SQLModel.metadata.create_all(bind=conn)
            _ensure_additive_columns_on_conn(conn)
            _ensure_unique_indexes_on_conn(conn)
        return
    SQLModel.metadata.create_all(eng)
    _ensure_additive_columns(eng)
    with eng.begin() as conn:
        if conn.dialect.name == "sqlite":
            conn.exec_driver_sql("BEGIN IMMEDIATE")
        _ensure_unique_indexes_on_conn(conn)


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
