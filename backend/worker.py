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


def main(poll_interval: float = 1.5) -> None:
    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    create_db_and_tables()
    with Session(engine) as session:
        recovered = recover_interrupted_tasks(session)
        if recovered:
            print(f"[worker] Startup recovery: marked {recovered} interrupted running task(s) as failed.", flush=True)

    print(f"[worker] Ready and polling SQLite queue every {poll_interval}s (Ctrl+C to stop)...", flush=True)
    while not _SHOULD_STOP:
        with Session(engine) as session:
            task = process_next_task(session)
            if task:
                print(
                    f"[worker] task={task.id} type={task.task_type} user={task.user_id} -> {task.status}"
                    + (f" ({task.error_msg})" if task.error_msg else ""),
                    flush=True,
                )
                continue
        time.sleep(poll_interval)

    print("[worker] Stopped cleanly.", flush=True)


if __name__ == "__main__":
    main()
