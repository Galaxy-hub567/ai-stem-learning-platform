"""Run from the repo root with python -I backend/evals/benchmark_quiz_list.py.

Compares the legacy N+1 query pattern against the optimized list_quizzes handler
on the same isolated temporary SQLite database (fresh sessions, excluding auth
and HTTP), then runs a small-scale concurrent HTTP read/write workload on 18523.
"""
import asyncio
import os
import sqlite3
import sys
import tracemalloc
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch

import httpx
import uvicorn
from fastapi import FastAPI
from pydantic_settings import DotEnvSettingsSource
from sqlalchemy import event
from sqlmodel import Session, SQLModel, select

BACKEND = Path(__file__).resolve().parents[1]
QUESTIONS, SUBMISSIONS = 20, 30
REPEATS, ROUNDS = 15, 12
HOST, PORT = "127.0.0.1", 18523


def percentile(values, ratio):
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((len(ordered) - 1) * ratio))))
    return ordered[idx]


def seed(engine, ids):
    from app.models import ProvinceProfile, Question, Quiz, Submission, User

    with Session(engine) as session:
        if 1 in ids:
            session.add(ProvinceProfile(code="ALL", name="All", exam_mode="test", textbook_version="test"))
            session.flush()
            for uid, role in (
                ("teacher", "teacher"),
                ("teacher2", "teacher"),
                ("student1", "student"),
                ("student2", "student"),
            ):
                session.add(User(id=uid, username=uid, display_name=uid, role=role, province_code="ALL"))
            session.flush()
            session.add(Quiz(id=999, teacher_id="teacher2", title="Teacher2 Quiz", subject="physics", status="draft"))
        for qid in ids:
            session.add(Quiz(id=qid, teacher_id="teacher", title=f"Quiz {qid}", subject="math", status="published"))
        session.flush()
        for qid in ids:
            for i in range(QUESTIONS):
                session.add(Question(quiz_id=qid, stem=f"Item {i}", answer="A"))
            for i in range(SUBMISSIONS):
                session.add(Submission(quiz_id=qid, student_id=f"student{1 + i % 2}", attempt_id=str(i)))
        session.commit()


def legacy_list_quizzes(user, session):
    """Exact pre-optimization N+1 query pattern from baseline e1b2104 for comparison."""
    from app.models import Question, Quiz, Submission
    from app.routers.quizzes import _summary_with_counts

    stmt = select(Quiz).order_by(Quiz.updated_at.desc(), Quiz.id.desc())
    if user.role == "student":
        stmt = stmt.where(Quiz.status == "published")
    else:
        stmt = stmt.where(Quiz.teacher_id == user.id)
    rows = session.exec(stmt).all()
    out = []
    for r in rows:
        q_count = len(session.exec(select(Question.id).where(Question.quiz_id == r.id)).all())
        sub_count = len(session.exec(select(Submission.id).where(Submission.quiz_id == r.id)).all())
        out.append(_summary_with_counts(r, q_count, sub_count))
    return out


def profile_handler(engine, fn, size):
    def read():
        with Session(engine) as session:
            return fn(session)

    def record(conn, cursor, statement, parameters, context, executemany):
        statements.append((statement, parameters))

    read()  # Warm statement cache before counting or timing.
    statements = []
    event.listen(engine, "before_cursor_execute", record)
    try:
        rows = read()
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert len(rows) == size
    assert all((q.question_count, q.submission_count) == (QUESTIONS, SUBMISSIONS) for q in rows)

    tracemalloc.start()
    try:
        read()
        _, peak_bytes = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()

    times = []
    for _ in range(REPEATS):
        start = perf_counter()
        read()
        times.append(1000 * (perf_counter() - start))
    return rows, statements, times, peak_bytes / 1024.0


def measure(engine, size):
    from app.models import User
    from app.routers.quizzes import list_quizzes

    with Session(engine) as session:
        teacher = session.get(User, "teacher")

    legacy_rows, legacy_stmts, legacy_times, legacy_kib = profile_handler(
        engine, lambda s: legacy_list_quizzes(teacher, s), size
    )
    opt_rows, opt_stmts, opt_times, opt_kib = profile_handler(
        engine, lambda s: list_quizzes(None, None, None, teacher, s), size
    )
    assert [r.model_dump() for r in legacy_rows] == [r.model_dump() for r in opt_rows]

    print(
        f"quizzes={size} baseline_sql={len(legacy_stmts)} baseline_median_ms={median(legacy_times):.3f} "
        f"baseline_p95_ms={percentile(legacy_times, 0.95):.3f} baseline_peak_kib={legacy_kib:.1f}"
    )
    print(
        f"quizzes={size} optimized_sql={len(opt_stmts)} optimized_median_ms={median(opt_times):.3f} "
        f"optimized_p95_ms={percentile(opt_times, 0.95):.3f} optimized_peak_kib={opt_kib:.1f} n={REPEATS}"
    )
    if len(opt_stmts) == 1 and size == 100:
        sql, params = opt_stmts[0]
        with engine.connect() as conn:
            for row in conn.exec_driver_sql("EXPLAIN QUERY PLAN " + sql, params):
                print("PLAN:", row[-1])


async def mixed_workload(app):
    config = uvicorn.Config(app, host=HOST, port=PORT, log_level="warning", ws="none")
    server = uvicorn.Server(config)
    task = asyncio.create_task(server.serve())
    try:
        while not server.started:
            if task.done():
                await task
                raise RuntimeError("Benchmark server exited before startup")
            await asyncio.sleep(0.01)
        async with httpx.AsyncClient(base_url=f"http://{HOST}:{PORT}", trust_env=False, timeout=15) as client:
            path = "/api/quizzes"
            users = ("student1", "student2", "teacher", "teacher2")
            read_ms = []
            write_ms = []
            start = perf_counter()

            async def timed_get(uid):
                t0 = perf_counter()
                resp = await client.get(path, headers={"X-User-Id": uid})
                read_ms.append(1000 * (perf_counter() - t0))
                return uid, resp

            async def timed_write(round_idx):
                t0 = perf_counter()
                resp = await client.post(
                    f"{path}/1/questions",
                    headers={"X-User-Id": "teacher"},
                    json={"stem": f"Extra item {round_idx}", "answer": "A"},
                )
                resp.raise_for_status()
                if round_idx % 3 == 0:
                    w = await client.post(f"{path}/2/withdraw", headers={"X-User-Id": "teacher"})
                    w.raise_for_status()
                    p = await client.put(
                        f"{path}/2", headers={"X-User-Id": "teacher"}, json={"status": "published"}
                    )
                    p.raise_for_status()
                write_ms.append(1000 * (perf_counter() - t0))
                return resp

            for i in range(ROUNDS):
                # Every read must see a consistent committed snapshot around this round's writes.
                *reads, write = await asyncio.gather(
                    *(timed_get(uid) for uid in users),
                    timed_write(i),
                )
                assert write.json()["quiz_id"] == 1
                for uid, response in reads:
                    rows = response.raise_for_status().json()
                    if uid == "teacher2":
                        assert [q["id"] for q in rows] == [999]
                        assert (rows[0]["question_count"], rows[0]["submission_count"]) == (0, 0)
                        continue
                    ids = {q["id"] for q in rows}
                    if uid == "teacher":
                        assert ids == set(range(1, 101)) and len(rows) == 100
                    else:
                        # Quiz 2 may be transiently withdrawn during round_idx % 3 == 0.
                        assert ids in (set(range(1, 101)), set(range(1, 101)) - {2})
                    for q in rows:
                        expected = (QUESTIONS + i, QUESTIONS + i + 1) if q["id"] == 1 else (QUESTIONS,)
                        assert q["question_count"] in expected and q["submission_count"] == SUBMISSIONS
            elapsed = perf_counter() - start
            final = await client.get(path, headers={"X-User-Id": "student1"})
            final_rows = final.raise_for_status().json()
            assert len(final_rows) == 100
            target = next(q for q in final_rows if q["id"] == 1)
            assert target["question_count"] == QUESTIONS + ROUNDS
            print(
                f"HTTP port={PORT} readers={len(users)} writer=1 reads={len(read_ms)} writes={len(write_ms)} "
                f"errors=0 read_median_ms={median(read_ms):.2f} read_p95_ms={percentile(read_ms, 0.95):.2f} "
                f"write_median_ms={median(write_ms):.2f} write_p95_ms={percentile(write_ms, 0.95):.2f} "
                f"elapsed_s={elapsed:.3f} final_questions={target['question_count']}"
            )
    finally:
        server.should_exit = True
        await task


def main():
    sys.path.insert(0, str(BACKEND))
    with TemporaryDirectory(prefix="quiz-list-") as tmp:
        db = Path(tmp) / "benchmark.db"
        os.environ.update(
            DATABASE_URL=f"sqlite:///{db.as_posix()}",
            ORRERY_DATA_DIR=tmp,
            APP_MODE="local",
            ALLOW_DEMO_AUTH="true",
            LLM_API_KEY="",
        )
        with patch.object(DotEnvSettingsSource, "_read_env_files", return_value={}):
            from app.database import engine
            from app.routers import quizzes

        if Path(quizzes.__file__).resolve() != BACKEND / "app/routers/quizzes.py" or engine.url.database != db.as_posix():
            raise RuntimeError("Expected the local worktree and temporary database")
        try:
            SQLModel.metadata.create_all(engine)
            with engine.connect() as conn:
                journal = conn.exec_driver_sql("PRAGMA journal_mode").scalar_one()
            print(
                f"{quizzes.__file__}\nSQLite {sqlite3.sqlite_version} journal={journal} "
                f"questions/quiz={QUESTIONS} submissions/quiz={SUBMISSIONS}"
            )
            seed(engine, range(1, 2))
            measure(engine, 1)
            seed(engine, range(2, 101))
            measure(engine, 100)
            app = FastAPI()
            app.include_router(quizzes.router)
            asyncio.run(mixed_workload(app))
        finally:
            engine.dispose()


if __name__ == "__main__":
    main()
