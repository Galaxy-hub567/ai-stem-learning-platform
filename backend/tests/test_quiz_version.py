"""Exercise the versioned quiz contract on independent SQLite connections."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Event

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event, func
from sqlmodel import SQLModel, Session, select

from app.config import settings
from app.database import _build_engine, get_session
from app.models import (
    Answer, AsyncTask, CurriculumChapter, ProvinceProfile, Question, Quiz, Submission, User, WrongQuestion,
)
from app.routers import quizzes, submissions, wrong_questions
from app.services import quiz_version

TEACHER = {"X-User-Id": "teacher"}
STUDENT = {"X-User-Id": "student"}
OTHER = {"X-User-Id": "other"}
QUIZ = "/api/quizzes/7"
MCQ = QUIZ + "/questions/11"
SUBMIT = QUIZ + "/submit"


@pytest.fixture
def quiz_api(tmp_path, monkeypatch):
    engine = _build_engine(f"sqlite:///{(tmp_path / 'quiz.db').as_posix()}")
    monkeypatch.setattr(settings, "allow_demo_auth", True)

    def sessions():
        with Session(engine) as db:
            yield db

    app = FastAPI()
    app.include_router(quizzes.router)
    app.include_router(submissions.router)
    app.include_router(wrong_questions.router)
    app.dependency_overrides[get_session] = sessions
    try:
        SQLModel.metadata.create_all(engine)
        with Session(engine) as db:
            db.add(ProvinceProfile(code="ALL", name="全国", exam_mode="test", textbook_version="test"))
            db.add(CurriculumChapter(id=42, subject="math", book_name="数学", title="代数"))
            db.flush()
            for uid in ("teacher", "student", "other"):
                db.add(User(id=uid, username=uid, display_name=uid, province_code="ALL",
                            role="teacher" if uid == "teacher" else "student"))
            db.flush()
            db.add(Quiz(id=7, teacher_id="teacher", title="测验", subject="math",
                        chapter_id=42, status="published"))
            db.flush()
            db.add(Question(id=11, quiz_id=7, stem="1 + 1 = ?", options_json='["2","3","4","5"]',
                            answer="A", explanation="隐藏解析"))
            db.add(Question(id=12, quiz_id=7, q_type="short", stem="求 x 的值", answer="隐藏答案",
                            rubric_json='[{"step":"隐藏采分点","points":5}]'))
            db.commit()
        with TestClient(app) as client:
            yield client, engine
    finally:
        engine.dispose()


def open_quiz(client):
    return client.get(QUIZ, headers=STUDENT).raise_for_status().json()


def payload(version):
    return {
        "attempt_id": "first",
        "quiz_version": version,
        "answers": [{"question_id": 11, "student_answer": " a "}, {"question_id": 12, "student_answer": "2"}],
    }


def counts(engine):
    with Session(engine) as db:
        return tuple(db.exec(select(func.count()).select_from(model)).one()
                     for model in (Submission, Answer, AsyncTask, WrongQuestion))


def assert_stale(response):
    assert response.status_code == 412, response.text
    detail = response.json()["detail"]
    assert isinstance(detail, str) and "试卷" in detail and "已交卷" not in detail


def test_version_is_stable_across_users_and_submissions_without_exposing_grading_data(quiz_api):
    client, _ = quiz_api
    detail = open_quiz(client)
    version = detail["quiz_version"]
    assert isinstance(version, str) and version
    for q in detail["questions"]:
        assert not {"answer", "rubric", "explanation"} & q.keys()
    assert "隐藏" not in str(detail)
    teacher_view = client.get(QUIZ, headers=TEACHER).json()
    assert teacher_view["quiz_version"] == version and teacher_view["questions"][0]["answer"] == "A"
    assert client.post(SUBMIT, headers=OTHER, json=payload(version)).status_code == 201
    refreshed = open_quiz(client)
    assert refreshed["submission_count"] == 1 and refreshed["quiz_version"] == version


def test_open_never_pairs_old_version_with_new_questions(quiz_api):
    client, engine = quiz_api
    before = open_quiz(client)
    selected, edited = Event(), Event()

    @event.listens_for(engine, "after_cursor_execute")
    def pause_read(conn, cursor, statement, params, context, many):
        if "FROM quizzes" in statement and not selected.is_set():
            selected.set()
            assert edited.wait(5)

    with ThreadPoolExecutor(max_workers=1) as pool:
        reading = pool.submit(open_quiz, client)
        try:
            assert selected.wait(5)
            client.put(MCQ, headers=TEACHER, json={"stem": "新版题干"}).raise_for_status()
        finally:
            edited.set()
        assert reading.result() == before
    after = open_quiz(client)
    assert after["questions"][0]["stem"] == "新版题干"
    assert after["quiz_version"] != before["quiz_version"]


@pytest.mark.parametrize(("method", "path", "change"), [
    ("PUT", MCQ, {"stem": "1 + 2 = ?"}),
    ("PUT", MCQ, {"options": ["3", "2", "4", "5"]}),
    ("PUT", MCQ, {"answer": "B"}),
    ("PUT", MCQ, {"max_score": 10}),
    ("PUT", QUIZ + "/questions/12", {"rubric": [{"step": "新版采分点", "points": 5}]}),
    ("POST", QUIZ + "/questions", {"stem": "2 + 2 = ?", "answer": "C"}),
    ("DELETE", MCQ, None),
], ids=["stem", "options", "answer", "points", "rubric", "add", "delete"])
def test_edit_rejects_old_version_before_grading_or_question_id_validation(quiz_api, method, path, change):
    client, engine = quiz_api
    body = payload(open_quiz(client)["quiz_version"])
    client.request(method, path, headers=TEACHER, json=change).raise_for_status()
    updated = open_quiz(client)
    assert updated["quiz_version"] != body["quiz_version"]
    assert_stale(client.post(SUBMIT, headers=STUDENT, json=body))
    assert counts(engine) == (0, 0, 0, 0)

    # A rejected attempt id remains available after the student reviews the new quiz.
    body["quiz_version"] = updated["quiz_version"]
    body["answers"] = [{"question_id": q["id"], "student_answer": "B"} for q in updated["questions"]]
    accepted = client.post(SUBMIT, headers=STUDENT, json=body)
    assert accepted.status_code == 201
    if change == {"answer": "B"}:
        assert accepted.json()["total_score"] == 5


def test_withdraw_and_republish_even_when_clock_runs_backwards(quiz_api, monkeypatch):
    client, engine = quiz_api
    before = open_quiz(client)
    body = payload(before["quiz_version"])
    monkeypatch.setattr(quiz_version, "utc_now", lambda: datetime(2000, 1, 1, tzinfo=timezone.utc))
    client.post(QUIZ + "/withdraw", headers=TEACHER).raise_for_status()
    assert_stale(client.post(SUBMIT, headers=STUDENT, json=body))
    assert client.post(SUBMIT, headers=STUDENT, json={"answers": body["answers"]}).status_code == 404
    client.put(QUIZ, headers=TEACHER, json={"status": "published"}).raise_for_status()
    after = open_quiz(client)
    assert after["questions"] == before["questions"]
    assert after["quiz_version"] != before["quiz_version"]
    assert_stale(client.post(SUBMIT, headers=STUDENT, json=body))
    assert counts(engine) == (0, 0, 0, 0)


def test_lost_receipt_replays_before_version_and_visibility_checks(quiz_api):
    client, engine = quiz_api
    body = payload(open_quiz(client)["quiz_version"])
    first = client.post(SUBMIT, headers=STUDENT, json=body)
    assert first.status_code == 201
    receipt = first.json()
    assert receipt["grading_task_id"] and receipt["total_score"] == 5
    client.put(MCQ, headers=TEACHER, json={"answer": "B", "stem": "新版题干"}).raise_for_status()
    client.post(QUIZ + "/withdraw", headers=TEACHER).raise_for_status()
    retry = client.post(SUBMIT, headers=STUDENT, json=body)
    assert retry.status_code == 201 and retry.json() == receipt
    assert client.post(SUBMIT, headers=STUDENT, json=dict(body, mode="adaptive")).status_code == 409
    changed = dict(body, answers=[{"question_id": 11, "student_answer": "B"}])
    assert client.post(SUBMIT, headers=STUDENT, json=changed).status_code == 409
    assert_stale(client.post(SUBMIT, headers=STUDENT, json=dict(body, attempt_id="retake")))
    assert_stale(client.post(SUBMIT, headers=OTHER, json=body))
    assert counts(engine) == (1, 2, 1, 0)


def test_legacy_omission_keeps_current_grading_but_blank_or_stale_version_cannot_bypass(quiz_api):
    client, engine = quiz_api
    body = payload(open_quiz(client)["quiz_version"])
    del body["attempt_id"]
    client.put(MCQ, headers=TEACHER, json={"answer": "B"}).raise_for_status()
    assert_stale(client.post(SUBMIT, headers=STUDENT, json=body))
    assert_stale(client.post(SUBMIT, headers=STUDENT, json=dict(body, quiz_version="")))
    del body["quiz_version"]
    result = client.post(SUBMIT, headers=STUDENT, json=body)
    assert result.status_code == 201 and result.json()["total_score"] == 0
    assert counts(engine) == (1, 2, 1, 1)


def test_subject_and_chapter_are_frozen_at_submit_with_fallback_for_legacy_rows(quiz_api):
    client, engine = quiz_api
    body = payload(open_quiz(client)["quiz_version"])
    receipt = client.post(SUBMIT, headers=STUDENT, json=body).raise_for_status().json()
    sid = receipt["submission_id"]
    client.put(QUIZ, headers=TEACHER, json={"subject": "physics"}).raise_for_status()

    def check_history(subject):
        assert client.get("/api/submissions/my", headers=STUDENT).json()[0]["subject"] == subject
        for headers in (STUDENT, TEACHER):
            assert client.get(f"/api/submissions/{sid}", headers=headers).json()["subject"] == subject

    check_history("math")
    with Session(engine) as db:
        sub = db.get(Submission, sid)
        assert (sub.quiz_subject, sub.quiz_chapter_id) == ("math", 42)
        sub.quiz_subject = sub.quiz_chapter_id = None
        db.commit()
    check_history("physics")


def test_wrong_book_uses_same_revision_as_stats_redo_and_practice(quiz_api, monkeypatch):
    import json

    from app import worker_handlers
    from app.services.assessment_stats import student_results
    from app.services.stats_report import build_student_stats

    client, engine = quiz_api
    client.put(MCQ, headers=TEACHER, json={"knowledge_point": "加法"}).raise_for_status()
    body = payload(open_quiz(client)["quiz_version"])
    body["answers"][0]["student_answer"] = "C"
    client.post(SUBMIT, headers=STUDENT, json=body).raise_for_status()
    client.put(MCQ, headers=TEACHER, json={
        "stem": "另一道题", "answer": "B", "knowledge_point": "速度",
        "options": ["新甲", "新乙", "新丙", "新丁"],
    }).raise_for_status()
    client.put(QUIZ, headers=TEACHER, json={"subject": "physics"}).raise_for_status()

    def book(headers=STUDENT, query=""):
        return client.get("/api/wrong-questions/my" + query, headers=headers).raise_for_status().json()["items"]

    assert not book(OTHER) and not book(query="?subject=physics")
    item, = book(query="?subject=math&knowledge_point=加法&mastered=false")
    assert (item["stem"], item["answer"], item["original_answer"]) == ("1 + 1 = ?", "A", "C")
    assert item["options"] == ["2", "3", "4", "5"]
    url = f"/api/wrong-questions/{item['wrong_id']}/attempts"
    redo = {"selected_answer": "A", "is_correct": False, "client_request_id": "redo1",
            "source_answer_id": item["source_answer_id"]}
    assert client.post(url, headers=OTHER, json=redo).status_code == 404
    receipt = client.post(url, headers=STUDENT, json=redo).raise_for_status().json()
    assert receipt["is_correct"]
    job = client.post("/api/wrong-questions/remediate", headers=STUDENT, json={
        "wrong_question_ids": [item["wrong_id"], item["wrong_id"]],
    }).raise_for_status().json()

    with Session(engine) as db:
        student = db.get(User, "student")
        sample, = student_results(db, student, "math")
        assert (sample.chapter_id, sample.knowledge_point, sample.score) == (42, "加法", 0)
        assert not student_results(db, student, "physics")
        assert build_student_stats(db, student)["knowledge_radar"][0]["knowledge_point"] == "加法"

        class PromptCaptured(Exception):
            pass

        def capture(cfg, system, prompt, **kwargs):
            assert "高中数学" in system and "加法" in prompt and "1 + 1 = ?" in prompt
            assert "原选项" in prompt and "新乙" not in prompt and "另一道题" not in prompt
            raise PromptCaptured

        monkeypatch.setattr(worker_handlers, "get_effective_llm_config", lambda *args: None)
        monkeypatch.setattr(worker_handlers, "generate_questions_with_llm", capture)
        task = db.get(AsyncTask, job["task_id"])
        queued = json.loads(task.payload_json)
        assert queued["wrong_question_ids"] == [item["wrong_id"]]
        with pytest.raises(PromptCaptured):
            worker_handlers._handle_remediate_wrong(db, task, queued)

    # A later mistake on the edited question must invalidate stale tabs, but not prior receipts.
    body.update(attempt_id="second", quiz_version=open_quiz(client)["quiz_version"])
    client.post(SUBMIT, headers=STUDENT, json=body).raise_for_status()
    latest, = book()
    assert latest["subject"] == "physics" and latest["answer"] == "B"
    assert latest["source_answer_id"] != item["source_answer_id"]
    assert client.post(url, headers=STUDENT, json=redo).json()["event_id"] == receipt["event_id"]
    assert client.post(url, headers=STUDENT, json={**redo, "client_request_id": "stale"}).status_code == 409
    assert book()[0]["wrong_count"] == latest["wrong_count"]
    with Session(engine) as db, pytest.raises(ValueError, match="排队期间"):
        worker_handlers._handle_remediate_wrong(db, db.get(AsyncTask, job["task_id"]), queued)


@pytest.mark.parametrize("edit_first", [True, False], ids=["edit-first", "submit-first"])
def test_edit_and_submit_serialize_before_the_first_write(quiz_api, edit_first):
    client, engine = quiz_api
    body = payload(open_quiz(client)["quiz_version"])
    first_ready, second_waiting = Event(), Event()
    # Pause a real connection just before its write. Make the other API
    # request reach SQLite's writer lock before letting the first one proceed.
    pause_before = "UPDATE questions SET" if edit_first else "INSERT INTO submissions"

    @event.listens_for(engine, "before_cursor_execute")
    def overlap(conn, cursor, statement, params, context, many):
        if statement.startswith(pause_before):
            assert conn.connection.driver_connection.in_transaction
            first_ready.set()
            assert second_waiting.wait(5)
        elif first_ready.is_set() and statement == "BEGIN IMMEDIATE":
            second_waiting.set()

    def edit():
        return client.put(MCQ, headers=TEACHER, json={"answer": "B"})

    def submit():
        return client.post(SUBMIT, headers=STUDENT, json=body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(edit if edit_first else submit)
        assert first_ready.wait(5)
        second = pool.submit(submit if edit_first else edit)
        edited, submitted = (first.result(), second.result()) if edit_first else (second.result(), first.result())
    assert edited.status_code == 200
    if edit_first:
        assert_stale(submitted)
        assert counts(engine) == (0, 0, 0, 0)
    else:
        assert submitted.status_code == 201 and submitted.json()["total_score"] == 5
        assert submitted.json()["answers"][0]["correct_answer"] == "A"
        assert client.post(SUBMIT, headers=STUDENT, json=body).json() == submitted.json()
        assert counts(engine) == (1, 2, 1, 0)
