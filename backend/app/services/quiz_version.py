"""Serialize quiz changes with grading and identify the revision shown to a student."""

from datetime import timedelta
from hashlib import sha256

from sqlmodel import Session

from app.models import Quiz, utc_now


def quiz_version(quiz: Quiz) -> str:
    # Only public revision metadata goes into the token. Hashing even a single
    # hidden A/B/C/D answer with the visible question would allow guessing it.
    revision = f"quiz-v1:{quiz.id}:{quiz.created_at.isoformat()}:{quiz.updated_at.isoformat()}:{quiz.status}"
    return sha256(revision.encode()).hexdigest()


def advance_quiz_version(quiz: Quiz) -> None:
    """Call under the quiz lock on every edit, including withdrawal and republication."""
    now = utc_now()
    if quiz.updated_at.tzinfo is None:
        now = now.replace(tzinfo=None)
    # Back-to-back edits may share a clock tick, or a writer's clock may lag.
    quiz.updated_at = max(now, quiz.updated_at + timedelta(microseconds=1))


def lock_quiz(session: Session, quiz_id: int, *, submitting: bool = False) -> Quiz | None:
    """Acquire before reading questions and keep until the edit or submission commits."""
    if session.get_bind().dialect.name == "sqlite":
        # SQLite ignores FOR UPDATE. Reserve its writer slot *before* reading
        # the version, even when authentication has already used the session.
        conn = session.connection()
        if not conn.connection.driver_connection.in_transaction:
            conn.exec_driver_sql("BEGIN IMMEDIATE")
    # PostgreSQL allows students to submit concurrently with FOR SHARE.
    # Teacher mutations take FOR UPDATE on the same parent row first.
    return session.get(
        Quiz, quiz_id, populate_existing=True,
        with_for_update={"read": True} if submitting else True,
    )
