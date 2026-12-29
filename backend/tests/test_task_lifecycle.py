"""Queue, API and grading must agree on which work can still be committed."""
from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import worker_handlers as worker
from app.database import _build_engine, get_session
from app.main import app
from app.models import AsyncTask, Question, Quiz, utc_now
from init_db import seed_all

STUDENT = {"X-User-Id": "student_a"}
TEACHER = {"X-User-Id": "teacher_1"}


@pytest.fixture
def task_engine(tmp_path):
    engine = _build_engine(f"sqlite:///{(tmp_path / 'tasks.db').as_posix()}")
    try:
        seed_all(engine)
        yield engine
    finally:
        engine.dispose()


def test_heartbeat_cannot_revive_expired_tasks(task_engine, monkeypatch):
    now = utc_now()
    monkeypatch.setattr(worker, "utc_now", lambda: now)
    with Session(task_engine) as db:
        for task_id, expiry in (("expired", now), ("active", now + timedelta(seconds=1)), ("legacy", None)):
            db.add(AsyncTask(
                id=task_id, task_type="generate_quiz", user_id="teacher_1", status="running",
                started_at=now - timedelta(minutes=5), lease_expires_at=expiry,
            ))
        db.commit()
        assert not worker.renew_task_lease(task_engine, "expired")
        assert not worker.renew_task_lease(task_engine, "legacy")
        assert worker.renew_task_lease(task_engine, "active")
        assert worker.recover_interrupted_tasks(db, now=now + timedelta(seconds=2)) == 2
        assert db.get(AsyncTask, "expired").status == "failed"
        assert db.get(AsyncTask, "legacy").status == "failed"
        assert db.get(AsyncTask, "active").status == "running"


@pytest.fixture
def pending_grading(task_engine, monkeypatch):
    def get_test_session():
        with Session(task_engine) as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_session, get_test_session)
    with TestClient(app) as client, Session(task_engine) as db:
        quiz = Quiz(teacher_id="teacher_1", title="复核", subject="math", status="published")
        db.add(quiz)
        db.flush()
        questions = [
            Question(quiz_id=quiz.id, q_type="short", stem=f"x + {i} = {i + 1}", answer="1")
            for i in range(2)
        ]
        db.add_all(questions)
        db.commit()
        submitted = client.post(
            f"/api/quizzes/{quiz.id}/submit", headers=STUDENT,
            json={"answers": [{"question_id": q.id, "student_answer": "1"} for q in questions]},
        )
        assert submitted.status_code == 201
        yield client, db, submitted.json()


@pytest.mark.parametrize("cancel_on_call", [0, 1, 2], ids=["queued", "first_answer", "second_answer"])
def test_cancel_grading_reconciles_submission_and_fences_late_result(pending_grading, monkeypatch, cancel_on_call):
    client, db, data = pending_grading
    task_id = data["grading_task_id"]
    cancel_url = f"/api/tasks/{task_id}/cancel"
    calls = 0

    def grade(*args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == cancel_on_call:
            # A separate API session must be able to write while the model is running.
            client.post(cancel_url, headers=STUDENT).raise_for_status()
        return SimpleNamespace(total_score=5, step_breakdown=[], feedback="late")

    monkeypatch.setattr(worker, "grade_short_answer_with_llm", grade)
    if cancel_on_call:
        assert worker.process_next_task(db).status == "cancelled"
    else:
        assert client.post(cancel_url, headers=STUDENT).json()["status"] == "cancelled"
        assert worker.process_next_task(db) is None
    assert calls == cancel_on_call
    original = client.get(f"/api/tasks/{task_id}", headers=STUDENT).json()
    assert original["finished_at"] and original["result"] is None
    assert client.post(cancel_url, headers=STUDENT).json() == original
    assert not worker.renew_task_lease(db.get_bind(), task_id)
    assert db.get(AsyncTask, task_id).lease_expires_at is None
    detail = client.get(f"/api/submissions/{data['submission_id']}", headers=STUDENT).json()
    assert detail["status"] == "grading_failed"
    assert detail["total_score"] == 0
    assert all(a["ai_score"] == 0 for a in detail["answers"])


def test_cancel_after_teacher_review_preserves_grade(pending_grading):
    client, _, data = pending_grading
    for answer in data["answers"]:
        client.put(f"/api/answers/{answer['answer_id']}/override", headers=TEACHER, json={"override_score": 4}).raise_for_status()
    cancelled = client.post(f"/api/tasks/{data['grading_task_id']}/cancel", headers=STUDENT)
    assert cancelled.json()["status"] == "cancelled"
    detail = client.get(f"/api/submissions/{data['submission_id']}", headers=STUDENT).json()
    assert detail["status"] == "graded" and detail["total_score"] == 8


def test_teacher_review_during_inference_wins_and_late_cancel_is_ignored(pending_grading, monkeypatch):
    client, db, data = pending_grading
    calls = 0

    def grade(*args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 2:
            answer_id = data["answers"][0]["answer_id"]
            client.put(f"/api/answers/{answer_id}/override", headers=TEACHER, json={"override_score": 4}).raise_for_status()
        return SimpleNamespace(total_score=5, step_breakdown=[], feedback="ok")

    monkeypatch.setattr(worker, "grade_short_answer_with_llm", grade)
    assert worker.process_next_task(db).status == "succeeded"
    late = client.post(f"/api/tasks/{data['grading_task_id']}/cancel", headers=STUDENT).json()
    assert late["status"] == "succeeded" and late["result"]["total_score"] == 9
    detail = client.get(f"/api/submissions/{data['submission_id']}", headers=STUDENT).json()
    assert detail["status"] == "graded" and detail["total_score"] == 9
    assert detail["answers"][0]["teacher_override_score"] == 4
