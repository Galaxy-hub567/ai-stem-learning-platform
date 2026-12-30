"""Exercise the quiz router with real authentication and an isolated SQLite database."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlmodel import Session, SQLModel

from app.config import settings
from app.database import _build_engine, get_session
from app.models import Answer, CurriculumChapter, ProvinceProfile, Question, Quiz, Resource, Submission, User
from app.routers.quizzes import router
from app.services.stats_report import build_teacher_stats


@pytest.fixture
def quiz_api(tmp_path, monkeypatch):
    engine = _build_engine(f"sqlite:///{(tmp_path / 'quizzes.db').as_posix()}")
    monkeypatch.setattr(settings, "allow_demo_auth", True)

    def sessions():
        with Session(engine) as session:
            yield session

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_session] = sessions
    try:
        SQLModel.metadata.create_all(engine)
        with Session(engine) as db:
            for code in ("GD", "ALL", "ZJ"):
                db.add(ProvinceProfile(code=code, name=code, exam_mode="test", textbook_version="test"))
            db.flush()
            for uid, role in (("t1", "teacher"), ("t2", "teacher"), ("s1", "student"), ("s2", "student")):
                db.add(User(id=uid, username=uid, display_name=uid, role=role))
            db.commit()
        with TestClient(app) as client:
            yield client, engine
    finally:
        engine.dispose()


@pytest.fixture
def catalog(quiz_api):
    client, engine = quiz_api
    with Session(engine) as db:
        db.add(CurriculumChapter(id=11, subject="math", book_name="Book", title="Chapter"))
        db.add(Resource(id=12, teacher_id="t1", title="Resource", resource_type="lecture", subject="math"))
        db.flush()
        for qid, owner, status, subject, province in (
            (1, "t1", "published", "math", "GD"),
            (2, "t1", "draft", "chemistry", "ALL"),
            (3, "t2", "published", "math", "ALL"),
            (4, "t2", "draft", "physics", "ZJ"),
            (5, "t1", "published", "physics", "ZJ"),
            (6, "t2", "published", "math", "ZJ"),
        ):
            db.add(Quiz(
                id=qid, teacher_id=owner, status=status, title=f"卷 {qid}", subject=subject,
                province_code=province, grade_hint="高二", source_origin="校本",
                chapter_id=11 if qid == 1 else None, resource_id=12 if qid == 1 else None,
                created_at=datetime(2025, 1, 1, tzinfo=timezone.utc),
                updated_at=datetime(2025, 1, 3 if qid <= 2 else 2, tzinfo=timezone.utc),
            ))
        db.flush()
        # Quiz 1: 5 questions x 7 submissions (product=35) verifies no Cartesian count inflation.
        for qid in (1, 1, 1, 1, 1, 3, 5, 6):
            db.add(Question(quiz_id=qid, stem="Test question", answer="A"))
        for qid, sid in (
            (1, "s1"), (1, "s2"), (1, "s1"), (1, "s2"), (1, "s1"), (1, "s2"), (1, "s1"),
            (4, "s2"), (6, "s1"),
        ):
            db.add(Submission(quiz_id=qid, student_id=sid))
        db.commit()
    return client


def listed(client, uid, **filters):
    response = client.get("/api/quizzes", headers={"X-User-Id": uid}, params=filters)
    assert response.status_code == 200, response.text
    return response.json()


def test_studio_pagination_uses_owner_and_stable_ties(catalog):
    path = "/api/quizzes/teacher/page"
    teacher = {"X-User-Id": "t1"}
    assert catalog.get(path, headers={"X-User-Id": "s1"}).status_code == 403
    for invalid in ({"page": 0}, {"page_size": 101}, {"q": "x" * 201}):
        assert catalog.get(path, headers=teacher, params=invalid).status_code == 422
    pages = [
        catalog.get(path, headers=teacher, params={"page": page, "page_size": 1}).json()
        for page in [1, 2, 3, 99]
    ]
    assert [p["page"] for p in pages] == [1, 2, 3, 3]
    assert all(p["total"] == 3 and len(p["items"]) == 1 for p in pages)
    assert [p["items"][0] for p in pages[:3]] == listed(catalog, "t1")


def test_studio_search_matches_all_pages_and_escapes_wildcards(quiz_api, catalog):
    _, engine = quiz_api
    with Session(engine) as db:
        db.get(ProvinceProfile, "ZJ").name = "浙江"
        db.get(Quiz, 5).title = "STEM_50%"
        db.commit()

    def ids(q, **params):
        response = catalog.get("/api/quizzes/teacher/page", headers={"X-User-Id": "t1"},
                               params={"q": q, **params})
        assert response.status_code == 200
        return [row["id"] for row in response.json()["items"]]

    for term in ("浙江", " % ", "_", "stem"):
        assert ids(term) == [5]
    assert ids("高二", province_code="GD") == [2, 1]
    assert ids("校本", subject="math", status="published") == [1]
    assert ids("全国通用") == [2]
    assert ids("卷 3") == []


def test_teacher_drills_keep_same_named_topics_separate_by_subject_and_owner(quiz_api, catalog):
    _, engine = quiz_api
    with Session(engine) as db:
        for quiz_id, score in [(1, 5), (5, 0), (3, 0)]:
            question = Question(quiz_id=quiz_id, stem="Test", answer="A", knowledge_point="向量")
            submission = Submission(quiz_id=quiz_id, student_id="s1")
            db.add_all([question, submission])
            db.flush()
            db.add(Answer(submission_id=submission.id, question_id=question.id,
                          score=score, max_score=5, is_correct=score == 5))
        db.commit()
        rows = build_teacher_stats(db, db.get(User, "t1"))["high_error_knowledge_points"]
        assert rows == [
            {"subject": "physics", "knowledge_point": "向量", "wrong": 1, "total": 1, "error_rate": 100.0},
            {"subject": "math", "knowledge_point": "向量", "wrong": 0, "total": 1, "error_rate": 0.0},
        ]


def test_visibility_filters_and_tied_timestamps(catalog):
    def ids(uid, **filters):
        return [q["id"] for q in listed(catalog, uid, **filters)]

    assert catalog.get("/api/quizzes").status_code == 401
    assert ids("t1") == [2, 1, 5]
    assert ids("t2") == [6, 4, 3]
    assert ids("t1", status="published", province_code=" gd ") == [1]
    assert ids("t1", status="published", subject=" MATH ", province_code="gd") == [1]
    assert ids("t1", status="published", subject="chemistry", province_code="gd") == []
    assert ids("t2", status="draft") == [4]
    assert ids("t2", status="published", province_code="zj", subject="math") == [6, 3]
    assert ids("t1", status="draft", subject="physics") == []
    assert ids("s1") == [1, 6, 5, 3]
    assert ids("s1", status="draft") == [1, 6, 5, 3]  # Student status is always published.
    assert ids("s2", subject=" MaTh ", province_code=" gd ") == [1, 3]
    assert ids("s2", province_code="zj") == [6, 5, 3]
    assert ids("s2", province_code=" all ") == [1, 6, 5, 3]


def test_summary_fields_and_independent_counts(catalog):
    first = listed(catalog, "s1")[0]
    detail = catalog.get("/api/quizzes/1", headers={"X-User-Id": "s1"}).raise_for_status().json()
    assert detail["question_count"] == 5 and detail["submission_count"] == 7
    # Older SQLModel versions round-trip SQLite datetimes without the UTC suffix.
    assert first.pop("created_at").removesuffix("Z") == "2025-01-01T00:00:00"
    assert first.pop("updated_at").removesuffix("Z") == "2025-01-03T00:00:00"
    assert first == {
        "id": 1, "teacher_id": "t1", "title": "卷 1", "subject": "math", "status": "published",
        "resource_id": 12, "chapter_id": 11, "province_code": "GD", "grade_hint": "高二",
        "source_origin": "校本", "question_count": 5, "submission_count": 7,
    }
    rows = listed(catalog, "t1") + listed(catalog, "t2")
    assert {q["id"]: (q["question_count"], q["submission_count"]) for q in rows} == {
        1: (5, 7), 2: (0, 0), 3: (1, 0), 4: (0, 1), 5: (1, 0), 6: (1, 1),
    }


def test_withdraw_hides_quiz_and_keeps_submissions(catalog):
    path = "/api/quizzes/1/withdraw"
    for uid in ("s1", "t2"):
        assert catalog.post(path, headers={"X-User-Id": uid}).status_code == 403
    assert listed(catalog, "s1")[0]["id"] == 1
    for _ in range(2):
        withdrawn = catalog.post(path, headers={"X-User-Id": "t1"}).raise_for_status().json()
        assert withdrawn["status"] == "draft"
        assert withdrawn["question_count"] == 5 and withdrawn["submission_count"] == 7
        assert listed(catalog, "t1", status="draft")[0] == withdrawn
        assert listed(catalog, "t1")[0]["id"] == 1
        assert [q["id"] for q in listed(catalog, "s1")] == [6, 5, 3]
        assert 1 not in [q["id"] for q in listed(catalog, "t2")]


def test_sql_count_is_constant_for_one_and_one_hundred_quizzes(quiz_api):
    client, engine = quiz_api
    teacher_counts = {}
    student_counts = {}
    expected = {}

    for start, size in ((1, 1), (2, 100)):
        with Session(engine) as db:
            for qid in range(start, size + 1):
                q_n = qid % 4
                s_n = qid % 3
                expected[qid] = (q_n, s_n)
                db.add(Quiz(id=qid, teacher_id="t1", title=f"Quiz {qid}", subject="math", status="published"))
            db.flush()
            for qid in range(start, size + 1):
                q_n, s_n = expected[qid]
                for i in range(q_n):
                    db.add(Question(quiz_id=qid, stem=f"Question {qid}-{i}", answer="A"))
                for i in range(s_n):
                    db.add(Submission(quiz_id=qid, student_id="s1" if i % 2 == 0 else "s2"))
            db.commit()

        for uid, bucket in (("t1", teacher_counts), ("s1", student_counts)):
            bucket[size] = 0

            def record(conn, cursor, statement, parameters, context, executemany, target=bucket):
                target[size] += 1

            event.listen(engine, "before_cursor_execute", record)
            try:
                rows = listed(client, uid)
            finally:
                event.remove(engine, "before_cursor_execute", record)
            assert len(rows) == size
            assert {r["id"]: (r["question_count"], r["submission_count"]) for r in rows} == expected

    # One user lookup and one list query including both counts for both teachers and students.
    assert teacher_counts == {1: 2, 100: 2}
    assert student_counts == {1: 2, 100: 2}


def test_concurrent_reads_and_writes_stay_consistent(catalog):
    rounds = 10

    def read_loop(uid, filters):
        seen = []
        for _ in range(rounds):
            rows = listed(catalog, uid, **filters)
            seen.append(rows)
        return seen

    def write_loop():
        created_ids = []
        for i in range(rounds):
            resp = catalog.post(
                "/api/quizzes/1/questions",
                headers={"X-User-Id": "t1"},
                json={"stem": f"Concurrent question {i}", "answer": "A"},
            )
            assert resp.status_code == 201, resp.text
            if i % 2 == 0:
                w = catalog.post("/api/quizzes/5/withdraw", headers={"X-User-Id": "t1"})
                assert w.status_code == 200, w.text
                p = catalog.put("/api/quizzes/5", headers={"X-User-Id": "t1"}, json={"status": "published"})
                assert p.status_code == 200, p.text
            if i == rounds // 2:
                c = catalog.post(
                    "/api/quizzes",
                    headers={"X-User-Id": "t2"},
                    json={
                        "title": "并发新建卷",
                        "subject": "math",
                        "province_code": "GD",
                        "status": "published",
                        "questions": [{"stem": "New quiz question 1", "answer": "B"}],
                    },
                )
                assert c.status_code == 201, c.text
                created_ids.append(c.json()["id"])
        return created_ids

    with ThreadPoolExecutor(max_workers=5) as pool:
        f_write = pool.submit(write_loop)
        f_t1 = pool.submit(read_loop, "t1", {})
        f_t2 = pool.submit(read_loop, "t2", {"subject": "math"})
        f_s1 = pool.submit(read_loop, "s1", {})
        f_s2 = pool.submit(read_loop, "s2", {"province_code": "gd"})

        created_ids = f_write.result()
        t1_snapshots = f_t1.result()
        t2_snapshots = f_t2.result()
        s1_snapshots = f_s1.result()
        s2_snapshots = f_s2.result()

    assert len(created_ids) == 1
    new_id = created_ids[0]

    for rows in t1_snapshots:
        by_id = {q["id"]: q for q in rows}
        assert set(by_id) == {1, 2, 5}
        assert 5 <= by_id[1]["question_count"] <= 5 + rounds
        assert by_id[1]["submission_count"] == 7
        assert (by_id[2]["question_count"], by_id[2]["submission_count"]) == (0, 0)

    for rows in t2_snapshots:
        assert all(q["teacher_id"] == "t2" and q["subject"] == "math" for q in rows)
        assert {3, 6}.issubset({q["id"] for q in rows})

    for rows in s1_snapshots:
        assert all(q["status"] == "published" for q in rows)
        by_id = {q["id"]: q for q in rows}
        assert {1, 3, 6}.issubset(by_id)
        assert 2 not in by_id and 4 not in by_id
        assert 5 <= by_id[1]["question_count"] <= 5 + rounds
        assert by_id[1]["submission_count"] == 7

    for rows in s2_snapshots:
        assert all(q["status"] == "published" and q["province_code"] in {"GD", "ALL"} for q in rows)

    final_s1 = {q["id"]: q for q in listed(catalog, "s1")}
    assert final_s1[1]["question_count"] == 5 + rounds
    assert final_s1[1]["submission_count"] == 7
    assert final_s1[5]["status"] == "published"
    assert final_s1[new_id]["question_count"] == 1 and final_s1[new_id]["submission_count"] == 0
