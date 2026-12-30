"""A missing snapshot and a quiz with no chapter have different meanings."""
from sqlalchemy import inspect
from sqlmodel import Session, create_engine

from app.database import create_db_and_tables
from app.models import Submission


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
