"""A missing snapshot and a quiz with no chapter have different meanings."""
from sqlalchemy import inspect
from sqlmodel import Session, create_engine

from app.database import create_db_and_tables
from app.models import Submission


def test_api_and_worker_upgrade_opening_leases_together(tmp_path):
    """Both services can start on the same pre-lease SQLite installation."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from sqlalchemy import event

    from app.database import _build_engine
    from app.models import LearningSession, OpeningLease, ProvinceProfile, User

    url = f"sqlite:///{(tmp_path / 'existing.db').as_posix()}"
    api, worker = _build_engine(url), _build_engine(url)
    try:
        create_db_and_tables(api)
        with Session(api) as db:
            db.add(ProvinceProfile(code="GD", name="广东", exam_mode="模拟", textbook_version="模拟"))
            db.flush()
            db.add(User(id="learner", username="learner", display_name="测试", role="student"))
            db.flush()
            db.add(LearningSession(id=1, user_id="learner", title="已有课堂", subject="math"))
            db.commit()
        OpeningLease.__table__.drop(api)
        first_create, second_started = Event(), Event()

        @event.listens_for(api, "before_cursor_execute")
        def hold_create(conn, cursor, sql, params, context, many):
            if "CREATE TABLE opening_leases" in sql:
                first_create.set()
                assert second_started.wait(10)

        @event.listens_for(worker, "before_cursor_execute")
        def overlap(conn, cursor, sql, params, context, many):
            if "CREATE TABLE opening_leases" in sql or sql == "BEGIN IMMEDIATE":
                second_started.set()

        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(create_db_and_tables, api)
            assert first_create.wait(10)
            second = pool.submit(create_db_and_tables, worker)
            first.result(timeout=15)
            second.result(timeout=15)
        with Session(worker) as db:
            assert db.get(LearningSession, 1).title == "已有课堂"
            assert db.get(OpeningLease, 1) is None
    finally:
        worker.dispose()
        api.dispose()


def test_context_upgrade_preserves_legacy_scores_and_unassigned_chapters():
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE submissions (id INTEGER PRIMARY KEY, student_id VARCHAR(64), "
            "quiz_id INTEGER, total_score FLOAT, attempt_id VARCHAR(80))"
        )
        connection.exec_driver_sql(
            "INSERT INTO submissions VALUES (1, 's', 17, 4.5, 'first')"
        )
    create_db_and_tables(engine)
    columns = {c["name"]: c for c in inspect(engine).get_columns("submissions")}
    assert columns["quiz_subject"]["nullable"] and columns["quiz_chapter_id"]["nullable"]
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "INSERT INTO submissions (id, student_id, quiz_id, total_score, attempt_id, quiz_subject) "
            "VALUES (2, 's', 17, 5, 'second', 'physics')"
        )
    create_db_and_tables(engine)
    with engine.connect() as connection:
        assert connection.exec_driver_sql(
            "SELECT attempt_id, total_score, quiz_subject, quiz_chapter_id FROM submissions ORDER BY id"
        ).all() == [("first", 4.5, None, None), ("second", 5, "physics", None)]
    engine.dispose()


def test_fresh_database_round_trips_context():
    engine = create_engine("sqlite://")
    create_db_and_tables(engine)
    with Session(engine) as db:
        row = Submission(quiz_id=17, student_id="s", quiz_subject="math", quiz_chapter_id=42)
        db.add(row)
        db.commit()
        db.refresh(row)
        assert (row.quiz_subject, row.quiz_chapter_id) == ("math", 42)
    engine.dispose()
