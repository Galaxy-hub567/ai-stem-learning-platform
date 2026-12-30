"""Coordinate initial generation across API workers without a long transaction."""
from collections.abc import Callable
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import threading
from uuid import uuid4

from sqlalchemy import delete
from sqlmodel import Session, select

from app.config import settings
from app.models import LearningSession, OpeningLease, utc_now


# Allow the longest built-in streaming timeout (300s) plus time for preparation.
# A crashed or stalled worker cannot hold an opening indefinitely.
LEASE_DURATION = timedelta(seconds=max(300, settings.llm_timeout) + 30)


def begin_session_write(db: Session) -> None:
    """Reserve SQLite's writer slot before reading. PostgreSQL locks the parent row."""
    if db.get_bind().dialect.name == "sqlite":
        conn = db.connection()
        if not conn.connection.driver_connection.in_transaction:
            conn.exec_driver_sql("BEGIN IMMEDIATE")


def _acquire(db: Session, session_id: int, user_id: str, version: datetime,
             stop: threading.Event, on_wait: Callable[[], None]) -> str | None:
    token = uuid4().hex
    db.rollback()
    while not stop.is_set():
        with db.begin():
            begin_session_write(db)
            lesson = db.get(LearningSession, session_id, populate_existing=True, with_for_update=True)
            if not lesson or lesson.user_id != user_id or lesson.updated_at != version:
                # Even a published error is a new version. Only a fresh request retries it.
                return None
            lease = db.get(OpeningLease, session_id, populate_existing=True)
            now = utc_now()
            if lease is None:
                db.add(OpeningLease(session_id=session_id, version=version, token=token,
                                    expires_at=now + LEASE_DURATION))
                return token
            if lease.version != version or lease.expires_at.replace(tzinfo=timezone.utc) <= now:
                lease.version, lease.token, lease.expires_at = version, token, now + LEASE_DURATION
                return token
            owner = lease.token

        # Poll only the owner's row. No connection or transaction spans the wait.
        on_wait()
        delay = 0.1
        while not stop.wait(delay):
            expires = db.exec(select(OpeningLease.expires_at).where(
                OpeningLease.session_id == session_id, OpeningLease.token == owner,
            )).first()
            db.rollback()
            if expires is None or expires.replace(tzinfo=timezone.utc) <= utc_now():
                break
            delay = min(0.8, delay * 2)
    return None


@contextmanager
def opening_attempt(db: Session, session_id: int, user_id: str, version: datetime,
                    cancel_event: threading.Event | None, on_wait: Callable[[], None]):
    token = _acquire(db, session_id, user_id, version, cancel_event or threading.Event(), on_wait)
    try:
        yield token
    finally:
        if token:
            # Never release a replacement owner's claim after a timeout.
            db.rollback()
            with db.begin():
                db.execute(delete(OpeningLease).where(
                    OpeningLease.session_id == session_id, OpeningLease.token == token,
                ))
