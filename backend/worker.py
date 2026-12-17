"""
Independent asynchronous background Worker for LLM tasks (quiz generation,
wrong-question remediation, and short-answer rubric grading).

Run in a separate terminal:
    cd backend
    .\\.venv\\Scripts\\Activate.ps1
    python worker.py
"""
import signal
import sys
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlmodel import Session

from app.database import create_db_and_tables, engine
from app.worker_handlers import process_next_task, recover_interrupted_tasks

_SHOULD_STOP = False


def _handle_signal(_signum, _frame):
    global _SHOULD_STOP
    _SHOULD_STOP = True
    print("\n[worker] Received shutdown signal, finishing current iteration...", flush=True)


def _db_dialect_label() -> str:
    name = (engine.dialect.name or "").lower()
    if name == "postgresql":
        return "PostgreSQL"
    if name == "sqlite":
        return "SQLite"
    return name or "database"


def main(poll_interval: float = 1.5) -> None:
    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    create_db_and_tables()
    with Session(engine) as session:
        recovered = recover_interrupted_tasks(session)
        if recovered:
            print(f"[worker] Startup recovery: marked {recovered} interrupted running task(s) as failed.", flush=True)

    dialect_label = _db_dialect_label()
    print(f"[worker] Ready and polling {dialect_label} queue every {poll_interval}s (Ctrl+C to stop)...", flush=True)
    consecutive_errors = 0
    recovery_interval = 30.0
    last_recovery_at = time.monotonic()
    while not _SHOULD_STOP:
        try:
            with Session(engine) as session:
                now_mono = time.monotonic()
                if now_mono - last_recovery_at >= recovery_interval:
                    recovered_periodic = recover_interrupted_tasks(session)
                    last_recovery_at = now_mono
                    if recovered_periodic:
                        print(
                            f"[worker] Periodic lease recovery: marked {recovered_periodic} expired running task(s) as failed.",
                            flush=True,
                        )
                task = process_next_task(session)
                consecutive_errors = 0
                if task:
                    print(
                        f"[worker] task={task.id} type={task.task_type} user={task.user_id} -> {task.status}"
                        + (f" ({task.error_msg})" if task.error_msg else ""),
                        flush=True,
                    )
                    continue
        except Exception as exc:
            consecutive_errors += 1
            backoff = min(30.0, max(poll_interval, poll_interval * (2 ** min(consecutive_errors - 1, 4))))
            print(
                f"[worker] Transient polling error ({type(exc).__name__}: {exc}); retrying in {backoff:.1f}s...",
                flush=True,
            )
            time.sleep(backoff)
            continue
        time.sleep(poll_interval)

    print("[worker] Stopped cleanly.", flush=True)


if __name__ == "__main__":
    main()
