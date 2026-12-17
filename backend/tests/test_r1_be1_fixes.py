"""
Round 1 Engineer BE-1 regression tests covering all 4 bug groups:
  1. Clean-DB worker FK safety (`ensure_system_owner` when SEED_DEMO_DATA=false)
  2. Multi-tenant authorization / IDOR fixes across quizzes, submissions, tasks,
     users, textbooks, adaptive, and tutor
  3. PostgreSQL 16 concurrency & constraints (`pg_advisory_xact_lock`, unique indexes),
     IntegrityError handling, FK-safe deletes, length guards, and nullable PUT fields
  4. SSRF / malformed-port / IPv4-mapped IPv6 / 5 MiB stream cap in importers,
     worker dialect & backoff reliability, and async short-answer grading state machine
"""
from __future__ import annotations

from contextlib import contextmanager
import json
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import inspect as sa_inspect, text as sa_text
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

import app.database as database_mod
from app.config import settings
from app.database import _build_engine, create_db_and_tables, engine
from app.llm.validator import GeneratedQuestion
from app.main import app
from app.models import (
    Answer,
    AsyncTask,
    Classroom,
    ClassroomMember,
    CurriculumChapter,
    ProvinceProfile,
    Question,
    Quiz,
    Resource,
    Submission,
    Textbook,
    TutorMessage,
    User,
    UserLLMConfig,
    WrongQuestion,
)
import app.routers.auth as auth_router
import app.routers.classrooms as classrooms_router
import app.routers.tutor as tutor_router
import app.services.importers as importers_mod
import app.worker_handlers as worker_handlers
import init_db
import worker as worker_mod
from app.security import create_access_token, verify_password

client = TestClient(app)


def _make_user(role: str, *, province: str = "GD") -> tuple[User, dict[str, str]]:
    uid = f"r1_{role}_{uuid4().hex[:8]}"
    with Session(engine) as db:
        u = User(
            id=uid,
            username=f"u_{uid}",
            display_name=f"测试{role}_{uid[-4:]}",
            role=role,
            province_code=province,
            grade="高三",
            password_hash="",
        )
        db.add(u)
        db.commit()
        db.refresh(u)
    token = create_access_token(u.id, u.role)
    return u, {"Authorization": f"Bearer {token}"}


# ── 1. Clean-DB Worker FK Crash (`worker_handlers.py`) ──


def test_ensure_system_owner_and_worker_handlers_on_clean_db(tmp_path, monkeypatch):
    clean_eng = _build_engine(f"sqlite:///{(tmp_path / 'clean_worker.db').as_posix()}")
    try:
        monkeypatch.setattr(database_mod, "engine", clean_eng)
        monkeypatch.setattr(init_db, "engine", clean_eng)
        monkeypatch.setattr(settings, "seed_demo_data", False)
        monkeypatch.setattr(settings, "allow_demo_auth", False)

        init_db.seed_all(clean_eng)

        with Session(clean_eng) as db:
            # Clean start has NO teacher_1
            assert db.get(User, "teacher_1") is None
            assert db.get(User, "system_ai") is None

            # Create one real teacher + student + published quiz + wrong question
            t = User(
                id="real_t1",
                username="real_t1",
                display_name="真实老师",
                role="teacher",
                province_code="GD",
                password_hash="",
            )
            s = User(
                id="real_s1",
                username="real_s1",
                display_name="真实学生",
                role="student",
                province_code="GD",
                password_hash="",
            )
            db.add(t)
            db.add(s)
            db.flush()

            qz = Quiz(
                teacher_id=t.id,
                title="导数原卷",
                subject="math",
                province_code="GD",
                status="published",
            )
            db.add(qz)
            db.flush()
            q = Question(
                quiz_id=qz.id,  # type: ignore[arg-type]
                q_type="mcq",
                stem="已知 f(x)=x^2，求 f'(1)",
                options_json=json.dumps(["1", "2", "3", "4"]),
                answer="B",
                knowledge_point="导数",
                difficulty=1,
            )
            db.add(q)
            db.flush()
            wq = WrongQuestion(student_id=s.id, question_id=q.id, wrong_count=1, mastered=False)  # type: ignore[arg-type]
            db.add(wq)
            db.commit()
            db.refresh(wq)

            fake_gen = [
                GeneratedQuestion(
                    q_type="mcq",
                    stem="变式题：已知 f(x)=2x^2，求 f'(1)",
                    options=["2", "4", "6", "8"],
                    answer="B",
                    rubric=[],
                    explanation="f'(x)=4x，代入 x=1 得 4。",
                    knowledge_point="导数",
                    difficulty=2,
                    max_score=5.0,
                )
            ]
            monkeypatch.setattr(worker_handlers, "generate_questions_with_llm", lambda *_a, **_k: fake_gen)

            # 1) remediate_wrong on clean DB without teacher_1 -> creates & uses system_ai cleanly
            rem_task = AsyncTask(
                id=uuid4().hex,
                user_id=s.id,
                task_type="remediate_wrong",
                status="running",
                payload_json=json.dumps({"wrong_question_ids": [wq.id], "province_code": "GD"}),
            )
            db.add(rem_task)
            db.commit()
            done_rem = worker_handlers.execute_task(db, rem_task)
            assert done_rem.status == "succeeded", done_rem.error_msg
            rem_res = json.loads(done_rem.result_json or "{}")
            rem_quiz = db.get(Quiz, rem_res["quiz_id"])
            assert rem_quiz is not None and rem_quiz.teacher_id == "system_ai"

            sys_owner = db.get(User, "system_ai")
            assert sys_owner is not None
            assert sys_owner.username == "__orrery_system__"
            assert sys_owner.display_name == "Orrery AI 教研助手"
            assert sys_owner.role == "teacher"
            assert sys_owner.password_hash == ""
            assert verify_password("", sys_owner.password_hash) is False
            assert verify_password("123456", sys_owner.password_hash) is False

            # 2) adaptive_topup reuses existing system_ai idempotently
            top_task = AsyncTask(
                id=uuid4().hex,
                user_id=s.id,
                task_type="adaptive_topup",
                status="running",
                payload_json=json.dumps(
                    {"subject": "math", "province_code": "GD", "target_difficulty": 2, "count": 1}
                ),
            )
            db.add(top_task)
            db.commit()
            done_top = worker_handlers.execute_task(db, top_task)
            assert done_top.status == "succeeded", done_top.error_msg
            top_res = json.loads(done_top.result_json or "{}")
            top_quiz = db.get(Quiz, top_res["quiz_id"])
            assert top_quiz is not None and top_quiz.teacher_id == "system_ai"

            # Still only 1 system_ai owner row
            assert worker_handlers.ensure_system_owner(db) == "system_ai"
    finally:
        clean_eng.dispose()


# ── 2. Multi-Tenant Authorization / IDOR Fixes ──


def test_quiz_draft_idor_blocked_for_other_teachers_and_students():
    _ta, h_ta = _make_user("teacher")
    _tb, h_tb = _make_user("teacher")
    _s, h_s = _make_user("student")

    r_create = client.post(
        "/api/quizzes",
        headers=h_ta,
        json={
            "title": "草稿密卷",
            "subject": "physics",
            "province_code": "GD",
            "status": "draft",
            "questions": [
                {
                    "q_type": "mcq",
                    "stem": "牛顿第二定律表达式为？",
                    "options": ["F=ma", "F=mv", "F=mg", "F=kx"],
                    "answer": "A",
                    "knowledge_point": "牛顿第二定律",
                }
            ],
        },
    )
    assert r_create.status_code == 201
    qid = r_create.json()["id"]

    assert client.get(f"/api/quizzes/{qid}", headers=h_ta).status_code == 200
    assert client.get(f"/api/quizzes/{qid}", headers=h_tb).status_code == 403
    assert client.get(f"/api/quizzes/{qid}", headers=h_s).status_code == 403

    # Publish -> accessible to all (student still does not see answers)
    assert client.put(f"/api/quizzes/{qid}", headers=h_ta, json={"status": "published"}).status_code == 200
    assert client.get(f"/api/quizzes/{qid}", headers=h_tb).status_code == 200
    r_stu = client.get(f"/api/quizzes/{qid}", headers=h_s)
    assert r_stu.status_code == 200
    assert "answer" not in r_stu.json()["questions"][0]


def test_submission_and_override_idor_strict_teacher_isolation():
    ta, h_ta = _make_user("teacher")
    tb, h_tb = _make_user("teacher")
    tc, h_tc = _make_user("teacher")
    stu, h_stu = _make_user("student")

    # Teacher A publishes quiz with short question
    r_qz = client.post(
        "/api/quizzes",
        headers=h_ta,
        json={
            "title": "教师A物理测验",
            "subject": "physics",
            "province_code": "GD",
            "status": "published",
            "questions": [
                {
                    "q_type": "short",
                    "stem": "简述动量守恒条件",
                    "answer": "系统所受合外力为零",
                    "max_score": 10.0,
                    "knowledge_point": "动量守恒",
                }
            ],
        },
    )
    assert r_qz.status_code == 201
    quiz_id = r_qz.json()["id"]
    q_id = client.get(f"/api/quizzes/{quiz_id}", headers=h_ta).json()["questions"][0]["id"]

    r_sub = client.post(
        f"/api/quizzes/{quiz_id}/submit",
        headers=h_stu,
        json={"answers": [{"question_id": q_id, "student_answer": "合外力为零"}]},
    )
    assert r_sub.status_code == 201
    sub_id = r_sub.json()["submission_id"]
    ans_id = r_sub.json()["answers"][0]["answer_id"]

    # Teacher B enrolls student in Teacher B's classroom, yet STILL cannot view/override Teacher A's quiz submission
    r_cls_b = client.post("/api/classrooms", headers=h_tb, json={"name": "教师B班级", "subject": "physics"})
    assert r_cls_b.status_code == 201
    assert client.post("/api/classrooms/join", headers=h_stu, json={"invite_code": r_cls_b.json()["invite_code"]}).status_code == 200

    assert client.get(f"/api/submissions/{sub_id}", headers=h_ta).status_code == 200
    assert client.get(f"/api/submissions/{sub_id}", headers=h_tb).status_code == 403
    assert client.put(
        f"/api/answers/{ans_id}/override",
        headers=h_tb,
        json={"override_score": 8.0, "teacher_comment": "越权修改"},
    ).status_code == 403

    # System-owned (system_ai) quiz submission: Teacher B (owns student's classroom) allowed; unrelated Teacher C denied!
    with Session(engine) as db:
        if not db.get(User, "system_ai"):
            db.add(
                User(
                    id="system_ai",
                    username="__orrery_system__",
                    display_name="Orrery AI 教研助手",
                    role="teacher",
                    province_code="ALL",
                    password_hash="",
                )
            )
            db.flush()
        sys_qz = Quiz(
            teacher_id="system_ai",
            title="AI 错题变式",
            subject="physics",
            province_code="GD",
            status="published",
        )
        db.add(sys_qz)
        db.flush()
        sys_q = Question(
            quiz_id=sys_qz.id,  # type: ignore[arg-type]
            q_type="mcq",
            stem="动能定理表达式",
            options_json=json.dumps(["W=ΔEk", "F=ma", "p=mv", "E=mc^2"]),
            answer="A",
            knowledge_point="动能定理",
        )
        db.add(sys_q)
        db.commit()
        db.refresh(sys_qz)
        db.refresh(sys_q)
        sys_qz_id, sys_q_id = sys_qz.id, sys_q.id

    r_sys_sub = client.post(
        f"/api/quizzes/{sys_qz_id}/submit",
        headers=h_stu,
        json={"answers": [{"question_id": sys_q_id, "student_answer": "A"}]},
    )
    assert r_sys_sub.status_code == 201
    sys_sub_id = r_sys_sub.json()["submission_id"]
    assert client.get(f"/api/submissions/{sys_sub_id}", headers=h_tb).status_code == 200
    assert client.get(f"/api/submissions/{sys_sub_id}", headers=h_tc).status_code == 403


def test_tasks_idor_blocked_even_for_teachers():
    u_owner, h_owner = _make_user("student")
    _t_other, h_t_other = _make_user("teacher")
    tid = uuid4().hex
    with Session(engine) as db:
        db.add(AsyncTask(id=tid, user_id=u_owner.id, task_type="adaptive_topup", status="queued"))
        db.commit()

    assert client.get(f"/api/tasks/{tid}", headers=h_owner).status_code == 200
    assert client.get(f"/api/tasks/{tid}", headers=h_t_other).status_code == 403


def test_users_list_production_scoping_for_teachers(monkeypatch):
    monkeypatch.setattr(settings, "allow_demo_auth", False)
    ta, h_ta = _make_user("teacher")
    tb, _h_tb = _make_user("teacher")
    s_in, h_s_in = _make_user("student")
    s_out, _h_s_out = _make_user("student")

    r_cls = client.post("/api/classrooms", headers=h_ta, json={"name": "隔离班", "subject": "math"})
    assert r_cls.status_code == 201
    assert client.post("/api/classrooms/join", headers=h_s_in, json={"invite_code": r_cls.json()["invite_code"]}).status_code == 200

    r_ta = client.get("/api/users", headers=h_ta)
    assert r_ta.status_code == 200
    ids_ta = {u["id"] for u in r_ta.json()}
    assert ids_ta == {ta.id, s_in.id}
    assert tb.id not in ids_ta
    assert s_out.id not in ids_ta

    r_stu = client.get("/api/users", headers=h_s_in)
    assert r_stu.status_code == 200
    assert [u["id"] for u in r_stu.json()] == [s_in.id]


def test_textbook_analyze_non_owner_does_not_overwrite_shared_row():
    owner, h_owner = _make_user("teacher", province="GD")
    reader, h_reader = _make_user("student", province="BJ")

    r_tb = client.post(
        "/api/textbooks/import-text",
        headers=h_owner,
        json={
            "title": "共享高三物理教材",
            "subject": "physics",
            "province_code": "ALL",
            "content_text": "第一章 牛顿运动定律\n" + ("合外力等于质量与加速度乘积 $F=ma$。" * 10),
        },
    )
    assert r_tb.status_code == 201
    tb_id = r_tb.json()["id"]

    # Non-owner analyzes -> returns computed analysis, does NOT write shared analysis_json
    r_an_reader = client.post(f"/api/textbooks/{tb_id}/analyze", headers=h_reader)
    assert r_an_reader.status_code == 200
    assert "overview" in r_an_reader.json()
    with Session(engine) as db:
        tb_row = db.get(Textbook, tb_id)
        assert tb_row is not None and tb_row.analysis_json == ""

    # Owner analyzes -> persists analysis_json
    r_an_owner = client.post(f"/api/textbooks/{tb_id}/analyze", headers=h_owner)
    assert r_an_owner.status_code == 200
    with Session(engine) as db:
        tb_row = db.get(Textbook, tb_id)
        assert tb_row is not None and tb_row.analysis_json != ""
        saved_before = tb_row.analysis_json

    # Non-owner re-analyzes -> shared DB row stays untouched
    assert client.post(f"/api/textbooks/{tb_id}/analyze", headers=h_reader).status_code == 200
    with Session(engine) as db:
        tb_row = db.get(Textbook, tb_id)
        assert tb_row is not None and tb_row.analysis_json == saved_before


def test_adaptive_answer_rejects_draft_quiz_question():
    _ta, h_ta = _make_user("teacher")
    stu, h_stu = _make_user("student")

    r_qz = client.post(
        "/api/quizzes",
        headers=h_ta,
        json={
            "title": "未发布草稿题",
            "subject": "math",
            "province_code": "GD",
            "status": "draft",
            "questions": [
                {
                    "q_type": "mcq",
                    "stem": "保密题目：求 1+1",
                    "options": ["1", "2", "3", "4"],
                    "answer": "B",
                    "explanation": "保密解析",
                    "knowledge_point": "函数",
                }
            ],
        },
    )
    assert r_qz.status_code == 201
    q_id = client.get(f"/api/quizzes/{r_qz.json()['id']}", headers=h_ta).json()["questions"][0]["id"]

    r_ans = client.post(
        "/api/adaptive/answer",
        headers=h_stu,
        json={
            "subject": "math",
            "question_id": q_id,
            "student_answer": "A",
            "current_difficulty": 2,
        },
    )
    assert r_ans.status_code in (403, 404)
    assert "保密解析" not in r_ans.text
    with Session(engine) as db:
        assert db.exec(select(WrongQuestion).where(WrongQuestion.student_id == stu.id, WrongQuestion.question_id == q_id)).first() is None


def test_tutor_does_not_fallback_to_teacher_byok_config(monkeypatch):
    ta, h_ta = _make_user("teacher")
    _stu, h_stu = _make_user("student")

    with Session(engine) as db:
        db.add(
            UserLLMConfig(
                user_id=ta.id,
                provider="openai",
                base_url="https://api.example.invalid/v1",
                model_name="gpt-4o-mini",
                api_key="sk-teacher-private-secret",
            )
        )
        db.commit()

    r_qz = client.post(
        "/api/quizzes",
        headers=h_ta,
        json={
            "title": "公开练习",
            "subject": "math",
            "province_code": "GD",
            "status": "published",
            "questions": [
                {
                    "q_type": "mcq",
                    "stem": "已知 f(x)=x^2，f'(2)=?",
                    "options": ["2", "4", "6", "8"],
                    "answer": "B",
                    "explanation": "f'(x)=2x",
                    "knowledge_point": "导数",
                }
            ],
        },
    )
    assert r_qz.status_code == 201
    q_id = client.get(f"/api/quizzes/{r_qz.json()['id']}", headers=h_ta).json()["questions"][0]["id"]

    called = {"n": 0}

    def _forbid_llm(*_a, **_k):
        called["n"] += 1
        raise AssertionError("Must NOT call live LLM using teacher's personal BYOK key!")

    monkeypatch.setattr(tutor_router, "chat_tutor_with_llm", _forbid_llm)
    r_ask = client.post(
        "/api/tutor/ask",
        headers=h_stu,
        json={"question_id": q_id, "message": "为什么答案是 B？"},
    )
    assert r_ask.status_code == 200
    assert called["n"] == 0
    assert "内置演示引擎" in r_ask.json()["content"]


# ── 3. PostgreSQL Concurrency, Constraints, FK Deletes & Length Guards ──


def test_pg_advisory_xact_lock_and_unique_indexes_in_create_db_and_tables(tmp_path, monkeypatch):
    # A) Verify PostgreSQL path executes pg_advisory_xact_lock(79192026) before create_all
    events: list[str] = []

    class _FakeConn:
        dialect = SimpleNamespace(name="postgresql")

        def execute(self, stmt, *_a, **_k):
            events.append(str(stmt))
            return SimpleNamespace(first=lambda: None, fetchall=lambda: [])

    class _FakePgEngine:
        dialect = SimpleNamespace(name="postgresql")

        @contextmanager
        def begin(self):
            yield _FakeConn()

    monkeypatch.setattr(database_mod.SQLModel.metadata, "create_all", lambda bind=None, **_k: events.append("CREATE_ALL"))
    monkeypatch.setattr(database_mod, "_ensure_additive_columns_on_conn", lambda _c: events.append("ADDITIVE"))
    monkeypatch.setattr(database_mod, "_ensure_unique_indexes_on_conn", lambda _c: events.append("UNIQUE_INDEXES"))

    create_db_and_tables(_FakePgEngine())
    assert events[0] == "SELECT pg_advisory_xact_lock(79192026)"
    assert events[1:] == ["CREATE_ALL", "ADDITIVE", "UNIQUE_INDEXES"]


def test_unique_indexes_enforced_and_legacy_duplicates_handled_safely(tmp_path):
    # Fresh DB gets all 3 unique indexes
    fresh_eng = _build_engine(f"sqlite:///{(tmp_path / 'fresh_uq.db').as_posix()}")
    try:
        create_db_and_tables(fresh_eng)
        with fresh_eng.connect() as conn:
            insp = sa_inspect(conn)
            user_idx = {i["name"]: i for i in insp.get_indexes("users")}
            cm_idx = {i["name"]: i for i in insp.get_indexes("classroom_members")}
            wq_idx = {i["name"]: i for i in insp.get_indexes("wrong_questions")}
            assert user_idx["uq_users_username"]["unique"]
            assert cm_idx["uq_classroom_members_classroom_student"]["unique"]
            assert wq_idx["uq_wrong_questions_student_question"]["unique"]
    finally:
        fresh_eng.dispose()

    # Legacy DB with pre-existing duplicate users & classroom_members does NOT crash startup
    legacy_eng = _build_engine(f"sqlite:///{(tmp_path / 'legacy_dup.db').as_posix()}")
    try:
        database_mod.SQLModel.metadata.create_all(legacy_eng)
        with legacy_eng.begin() as conn:
            conn.execute(
                sa_text(
                    "INSERT INTO province_profiles (code, name, exam_region, exam_mode, textbook_version, math_style, physics_style, chemistry_style, high_freq_topics_json) "
                    "VALUES ('GD', '广东', '新课标 I 卷', '3+1+2', '人教', '', '', '', '{}')"
                )
            )
            conn.execute(
                sa_text(
                    "INSERT INTO users (id, username, display_name, role, province_code, grade, password_hash, created_at) "
                    "VALUES ('u1', 'dup_name', 'A', 'teacher', 'GD', '高三', '', '2026-01-01 00:00:00'), "
                    "       ('u2', 'dup_name', 'B', 'student', 'GD', '高三', '', '2026-01-01 00:00:00')"
                )
            )
            conn.execute(
                sa_text(
                    "INSERT INTO classrooms (id, name, invite_code, teacher_id, subject, province_code, grade, description, created_at) "
                    "VALUES (1, '班1', 'ZX9999', 'u1', 'math', 'GD', '高三', '', '2026-01-01 00:00:00')"
                )
            )
            conn.execute(
                sa_text(
                    "INSERT INTO classroom_members (classroom_id, student_id, joined_at) "
                    "VALUES (1, 'u2', '2026-01-01 00:00:00'), (1, 'u2', '2026-01-01 00:00:01')"
                )
            )
        # Must NOT fail; deduplicates classroom_members & skips users unique index safely
        create_db_and_tables(legacy_eng)
        with legacy_eng.connect() as conn:
            cm_cnt = conn.execute(sa_text("SELECT COUNT(*) FROM classroom_members")).scalar_one()
            u_cnt = conn.execute(sa_text("SELECT COUNT(*) FROM users")).scalar_one()
            assert cm_cnt == 1
            assert u_cnt == 2
    finally:
        legacy_eng.dispose()


def test_auth_register_integrity_error_returns_409(monkeypatch):
    orig_commit = Session.commit

    def _boom_commit(self):
        raise IntegrityError("INSERT INTO users ...", {}, Exception("UNIQUE constraint failed: users.username"))

    monkeypatch.setattr(Session, "commit", _boom_commit)
    try:
        resp = client.post(
            "/api/auth/register",
            json={
                "username": f"race_{uuid4().hex[:8]}",
                "password": "password123",
                "display_name": "并发注册用户",
                "role": "student",
                "province_code": "GD",
            },
        )
    finally:
        monkeypatch.setattr(Session, "commit", orig_commit)

    assert resp.status_code == 409
    assert resp.json()["detail"] == "该用户名已被注册，请更换用户名或直接登录"


def test_classroom_join_concurrent_integrity_error_returns_membership(monkeypatch):
    _t, h_t = _make_user("teacher")
    s, h_s = _make_user("student")

    r_cls = client.post("/api/classrooms", headers=h_t, json={"name": "并发入班", "subject": "math"})
    assert r_cls.status_code == 201
    cls_id = r_cls.json()["id"]
    code = r_cls.json()["invite_code"]

    orig_commit = Session.commit
    tripped = {"done": False}

    def _race_commit(self):
        if not tripped["done"]:
            tripped["done"] = True
            # Simulate concurrent transaction committing membership first
            with Session(engine) as other:
                other.add(ClassroomMember(classroom_id=cls_id, student_id=s.id))
                orig_commit(other)
            raise IntegrityError("INSERT INTO classroom_members ...", {}, Exception("UNIQUE constraint failed"))
        return orig_commit(self)

    monkeypatch.setattr(Session, "commit", _race_commit)
    try:
        r_join = client.post("/api/classrooms/join", headers=h_s, json={"invite_code": code})
    finally:
        monkeypatch.setattr(Session, "commit", orig_commit)

    assert r_join.status_code == 200
    assert r_join.json()["id"] == cls_id
    assert r_join.json()["member_count"] == 1


def test_resource_fk_delete_chapter_404_and_tags_length_422():
    _t, h_t = _make_user("teacher")

    # 1) Invalid chapter_id -> 404
    r_bad_ch = client.post(
        "/api/resources/text",
        headers=h_t,
        json={
            "title": "无效章节资料",
            "subject": "math",
            "chapter_id": 999999,
            "content_text": "这是一段超过二十个字的数学导数教学资料正文内容测试。",
        },
    )
    assert r_bad_ch.status_code == 404

    r_bad_link_ch = client.post(
        "/api/resources/link",
        headers=h_t,
        json={
            "title": "无效章节外链",
            "resource_type": "blog",
            "subject": "math",
            "chapter_id": 999999,
            "source_url": "https://example.com/math",
        },
    )
    assert r_bad_link_ch.status_code == 404

    # 2) Joined knowledge_tags > 500 -> 422
    r_long_tags = client.post(
        "/api/resources/text",
        headers=h_t,
        json={
            "title": "超长标签资料",
            "subject": "math",
            "knowledge_tags": [f"知识点_{i}_" + "x" * 20 for i in range(30)],
            "content_text": "这是一段超过二十个字的数学导数教学资料正文内容测试。",
        },
    )
    assert r_long_tags.status_code == 422

    # 3) Upload resource, link Quiz to it, delete resource -> clears Quiz.resource_id & unlinks file cleanly
    r_up = client.post(
        "/api/resources/upload",
        headers=h_t,
        data={"title": "可删除讲义", "resource_type": "lecture", "subject": "physics", "province_code": "GD"},
        files={"file": ("lecture.txt", "牛顿第二定律 F=ma 与动量定理综合讲义正文内容测试。".encode("utf-8"), "text/plain")},
    )
    assert r_up.status_code == 201
    res_id = r_up.json()["id"]
    with Session(engine) as db:
        res_row = db.get(Resource, res_id)
        assert res_row is not None and res_row.file_path
        disk_path = settings.upload_path / Path(res_row.file_path).name
        assert disk_path.is_file()

    r_qz = client.post(
        "/api/quizzes",
        headers=h_t,
        json={"title": "引用资料试卷", "subject": "physics", "province_code": "GD", "resource_id": res_id},
    )
    assert r_qz.status_code == 201
    qz_id = r_qz.json()["id"]

    r_del = client.delete(f"/api/resources/{res_id}", headers=h_t)
    assert r_del.status_code == 200
    assert not disk_path.exists()
    with Session(engine) as db:
        qz_after = db.get(Quiz, qz_id)
        assert qz_after is not None and qz_after.resource_id is None


def test_quiz_fk_validation_tutor_delete_and_last_question_reverts_to_draft():
    _t, h_t = _make_user("teacher")
    _s, h_s = _make_user("student")

    # Nonexistent resource_id / chapter_id -> 404 (never FK 500)
    assert client.post(
        "/api/quizzes",
        headers=h_t,
        json={"title": "坏资源卷", "subject": "math", "resource_id": 999999},
    ).status_code == 404
    assert client.post(
        "/api/quizzes/import-bulk",
        headers=h_t,
        json={
            "title": "坏章节批量卷",
            "subject": "math",
            "chapter_id": 999999,
            "format": "markdown",
            "content": "1. 已知 f(x)=x^2，求 f'(1)\nA. 1\nB. 2\nC. 3\nD. 4\n【答案】B\n",
        },
    ).status_code == 404

    # Create published quiz with 1 question, create TutorMessage + Submission + WrongQuestion on it
    r_qz = client.post(
        "/api/quizzes",
        headers=h_t,
        json={
            "title": "含导师对话的试卷",
            "subject": "math",
            "province_code": "GD",
            "status": "published",
            "questions": [
                {
                    "q_type": "mcq",
                    "stem": "已知 f(x)=ln x，求 f'(1)",
                    "options": ["0", "1", "2", "e"],
                    "answer": "B",
                    "knowledge_point": "导数",
                }
            ],
        },
    )
    assert r_qz.status_code == 201
    qz_id = r_qz.json()["id"]
    q_id = client.get(f"/api/quizzes/{qz_id}", headers=h_t).json()["questions"][0]["id"]

    # Student submits wrong answer + asks AI tutor -> creates Answer, WrongQuestion, TutorMessage
    assert client.post(
        f"/api/quizzes/{qz_id}/submit",
        headers=h_s,
        json={"answers": [{"question_id": q_id, "student_answer": "A"}]},
    ).status_code == 201
    assert client.post(
        "/api/tutor/ask",
        headers=h_s,
        json={"question_id": q_id, "message": "请问怎么求导？"},
    ).status_code == 200

    # Delete the ONLY question -> must clean up TutorMessage without FK 500 AND revert quiz status to draft!
    r_del_q = client.delete(f"/api/quizzes/{qz_id}/questions/{q_id}", headers=h_t)
    assert r_del_q.status_code == 200
    with Session(engine) as db:
        qz_row = db.get(Quiz, qz_id)
        assert qz_row is not None and qz_row.status == "draft"
        assert db.exec(select(TutorMessage).where(TutorMessage.question_id == q_id)).all() == []

    # Add another question, ask tutor again, then DELETE the entire quiz -> must clean up TutorMessage without FK 500!
    r_add_q = client.post(
        f"/api/quizzes/{qz_id}/questions",
        headers=h_t,
        json={
            "q_type": "mcq",
            "stem": "第二题：求 cos'(0)",
            "options": ["0", "1", "-1", "2"],
            "answer": "A",
            "knowledge_point": "三角函数导数",
        },
    )
    assert r_add_q.status_code == 201
    q2_id = r_add_q.json()["id"]
    assert client.put(f"/api/quizzes/{qz_id}", headers=h_t, json={"status": "published"}).status_code == 200
    assert client.post("/api/tutor/ask", headers=h_s, json={"question_id": q2_id, "message": "求解释"}).status_code == 200

    r_del_qz = client.delete(f"/api/quizzes/{qz_id}", headers=h_t)
    assert r_del_qz.status_code == 200
    with Session(engine) as db:
        assert db.get(Quiz, qz_id) is None
        assert db.exec(select(TutorMessage).where(TutorMessage.question_id == q2_id)).all() == []


def test_textbook_grade_hint_max_length_and_safe_file_unlink(tmp_path):
    owner, h_owner = _make_user("teacher")

    # grade_hint > 32 chars -> 422
    r_long = client.post(
        "/api/textbooks/upload",
        headers=h_owner,
        data={"title": "超长年级测试课本", "subject": "math", "grade_hint": "高" * 33},
        files={"file": ("book.txt", ("第一章 导数\n" + "内容测试" * 20).encode("utf-8"), "text/plain")},
    )
    assert r_long.status_code == 422

    # Valid upload -> file created on disk; DELETE unlinks file
    r_ok = client.post(
        "/api/textbooks/upload",
        headers=h_owner,
        data={"title": "可删物理课本", "subject": "physics", "grade_hint": "高一至高三"},
        files={"file": ("phys.txt", ("第一章 力学\n" + "牛顿运动定律核心推导" * 15).encode("utf-8"), "text/plain")},
    )
    assert r_ok.status_code == 201
    tb_id = r_ok.json()["id"]
    with Session(engine) as db:
        tb_row = db.get(Textbook, tb_id)
        assert tb_row is not None and tb_row.file_path
        disk_file = settings.upload_path / Path(tb_row.file_path).name
        assert disk_file.is_file()

    assert client.delete(f"/api/textbooks/{tb_id}", headers=h_owner).status_code == 200
    assert not disk_file.exists()

    # Path traversal outside settings.upload_path must NEVER be unlinked
    outside = tmp_path / "keep_me.txt"
    outside.write_text("do not delete", encoding="utf-8")
    with Session(engine) as db:
        evil_tb = Textbook(
            owner_id=owner.id,
            is_public=False,
            title="路径穿越测试",
            subject="math",
            file_path=str(outside),
            raw_text="内容",
        )
        db.add(evil_tb)
        db.commit()
        db.refresh(evil_tb)
        evil_id = evil_tb.id

    assert client.delete(f"/api/textbooks/{evil_id}", headers=h_owner).status_code == 200
    assert outside.is_file()


def test_notes_put_chapter_id_null_clears_chapter():
    _u, h_u = _make_user("student")
    with Session(engine) as db:
        ch = db.exec(select(CurriculumChapter)).first()
        assert ch is not None and ch.id is not None
        ch_id = ch.id

    r_create = client.post(
        "/api/notes",
        headers=h_u,
        json={"title": "带章节笔记", "subject": "math", "chapter_id": ch_id, "content_md": "初始内容"},
    )
    assert r_create.status_code == 201
    nid = r_create.json()["id"]
    assert r_create.json()["chapter_id"] == ch_id

    # Omitting chapter_id preserves existing chapter_id
    r_keep = client.put(f"/api/notes/{nid}", headers=h_u, json={"title": "改名但保留章节"})
    assert r_keep.status_code == 200
    assert r_keep.json()["chapter_id"] == ch_id

    # Explicitly passing chapter_id: null clears it to None
    r_clear = client.put(f"/api/notes/{nid}", headers=h_u, json={"chapter_id": None})
    assert r_clear.status_code == 200
    assert r_clear.json()["chapter_id"] is None


# ── 4. SSRF, OOM & Worker Reliability ──


def test_importers_malformed_port_ipv4_mapped_ssrf_and_5mib_stream_cap(monkeypatch):
    # 1) Malformed ports -> HTTP 400 (never ValueError 500)
    for bad_url in ("http://example.com:99999/article", "http://example.com:abc/article", "http://[::1"):
        with pytest.raises(HTTPException) as exc_info:
            importers_mod._validate_public_url(bad_url)
        assert exc_info.value.status_code == 400

    # 2) IPv4-mapped IPv6 addresses (loopback & link-local IMDS) -> HTTP 400
    for mapped_ip in ("::ffff:127.0.0.1", "::ffff:169.254.169.254", "::ffff:10.0.0.5"):
        monkeypatch.setattr(
            importers_mod.socket,
            "getaddrinfo",
            lambda _h, _p, ip=mapped_ip: [(importers_mod.socket.AF_INET6, 1, 6, "", (ip, 80, 0, 0))],
        )
        with pytest.raises(HTTPException) as exc_info:
            importers_mod._validate_public_url("http://mapped.example.com/test")
        assert exc_info.value.status_code == 400

    # 3) Streaming cap enforces strict 5 MiB limit even when MAX_UPLOAD_MB=0 & no Content-Length
    monkeypatch.setattr(settings, "max_upload_mb", 0)
    monkeypatch.setattr(
        importers_mod.socket,
        "getaddrinfo",
        lambda _h, _p: [(importers_mod.socket.AF_INET, 1, 6, "", ("93.184.216.34", 80))],
    )

    chunks_read = {"count": 0}

    class _HugeStreamResp:
        is_redirect = False
        headers = {"content-type": "text/html; charset=utf-8"}
        encoding = "utf-8"

        def raise_for_status(self):
            return None

        def iter_bytes(self, chunk_size=65536):
            # Would yield 20 MiB if unbounded; must abort right past 5 MiB!
            for _ in range(20):
                chunks_read["count"] += 1
                yield b"a" * (1024 * 1024)

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

    class _FakeHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def stream(self, method, url, headers=None, extensions=None):
            assert method == "GET"
            return _HugeStreamResp()

    monkeypatch.setattr(importers_mod.httpx, "Client", _FakeHttpxClient)
    with pytest.raises(HTTPException) as exc_info:
        importers_mod.fetch_url_article("https://example.com/huge")
    assert exc_info.value.status_code == 413
    assert chunks_read["count"] == 6  # Read 5 MiB + 1 chunk over cap, aborted immediately (never read all 20 MiB)


def test_worker_dialect_label_and_transient_error_backoff(monkeypatch, capsys):
    # Dialect label reflects PostgreSQL vs SQLite dynamically
    monkeypatch.setattr(worker_mod, "engine", SimpleNamespace(dialect=SimpleNamespace(name="postgresql")))
    assert worker_mod._db_dialect_label() == "PostgreSQL"
    monkeypatch.setattr(worker_mod, "engine", SimpleNamespace(dialect=SimpleNamespace(name="sqlite")))
    assert worker_mod._db_dialect_label() == "SQLite"

    # Transient exception in poll loop does NOT crash worker.main() and backs off cleanly
    monkeypatch.setattr(worker_mod, "engine", engine)
    monkeypatch.setattr(worker_mod, "create_db_and_tables", lambda: None)
    monkeypatch.setattr(worker_mod, "recover_interrupted_tasks", lambda _s: 0)
    monkeypatch.setattr(worker_mod.signal, "signal", lambda *_a, **_k: None)

    calls = {"n": 0}
    sleeps: list[float] = []

    def _flaky_process(_session):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("transient connection reset")
        worker_mod._SHOULD_STOP = True
        return None

    monkeypatch.setattr(worker_mod, "process_next_task", _flaky_process)
    monkeypatch.setattr(worker_mod.time, "sleep", lambda sec: sleeps.append(sec))
    worker_mod._SHOULD_STOP = False
    try:
        worker_mod.main(poll_interval=0.2)
    finally:
        worker_mod._SHOULD_STOP = False

    assert calls["n"] == 2
    assert len(sleeps) >= 1 and sleeps[0] >= 0.2
    out = capsys.readouterr().out
    assert "polling SQLite queue" in out
    assert "Transient polling error" in out


def test_short_answer_grading_preserves_override_computes_status_marks_failed_and_no_dup_wrong_count(monkeypatch):
    ta, h_ta = _make_user("teacher")
    stu, h_stu = _make_user("student")

    r_qz = client.post(
        "/api/quizzes",
        headers=h_ta,
        json={
            "title": "双简答题卷",
            "subject": "physics",
            "province_code": "GD",
            "status": "published",
            "questions": [
                {
                    "q_type": "short",
                    "stem": "简答题1：牛顿第二定律",
                    "answer": "F=ma",
                    "max_score": 10.0,
                    "knowledge_point": "牛顿第二定律",
                },
                {
                    "q_type": "short",
                    "stem": "简答题2：动能定理",
                    "answer": "W=ΔEk",
                    "max_score": 10.0,
                    "knowledge_point": "动能定理",
                },
            ],
        },
    )
    assert r_qz.status_code == 201
    qz_id = r_qz.json()["id"]
    qs = client.get(f"/api/quizzes/{qz_id}", headers=h_ta).json()["questions"]
    q1_id, q2_id = qs[0]["id"], qs[1]["id"]

    # Student submits -> status pending_short_grading + queued AsyncTask
    r_sub = client.post(
        f"/api/quizzes/{qz_id}/submit",
        headers=h_stu,
        json={
            "answers": [
                {"question_id": q1_id, "student_answer": "不太确定"},
                {"question_id": q2_id, "student_answer": "合外力做功等于动能变化"},
            ]
        },
    )
    assert r_sub.status_code == 201
    sub_data = r_sub.json()
    sub_id = sub_data["submission_id"]
    task_id = sub_data["grading_task_id"]
    a1_id = next(a["answer_id"] for a in sub_data["answers"] if a["question_id"] == q1_id)
    a2_id = next(a["answer_id"] for a in sub_data["answers"] if a["question_id"] == q2_id)
    assert sub_data["status"] == "pending_short_grading"

    # Teacher overrides ONLY Q1 to 2.0/10 (wrong) -> Q2 still ungraded, so status stays pending_short_grading!
    r_ov1 = client.put(
        f"/api/answers/{a1_id}/override",
        headers=h_ta,
        json={"override_score": 2.0, "teacher_comment": "步骤不全"},
    )
    assert r_ov1.status_code == 200
    assert r_ov1.json()["submission_status"] == "pending_short_grading"
    with Session(engine) as db:
        wq1 = db.exec(select(WrongQuestion).where(WrongQuestion.student_id == stu.id, WrongQuestion.question_id == q1_id)).one()
        assert wq1.wrong_count == 1

    # Teacher tweaks Q1 override to 3.0/10 (still wrong, correctness UNCHANGED!) -> wrong_count MUST stay 1!
    r_ov2 = client.put(
        f"/api/answers/{a1_id}/override",
        headers=h_ta,
        json={"override_score": 3.0, "teacher_comment": "补给1分"},
    )
    assert r_ov2.status_code == 200
    with Session(engine) as db:
        wq1 = db.exec(select(WrongQuestion).where(WrongQuestion.student_id == stu.id, WrongQuestion.question_id == q1_id)).one()
        assert wq1.wrong_count == 1

    # Now async grade_short worker runs -> must PRESERVE Q1 override (3.0 & teacher comment) and grade Q2 -> status becomes graded!
    graded_stems: list[str] = []

    def _fake_short_grade(_cfg, _sys, user_p, max_score=10.0):
        graded_stems.append(user_p)
        return SimpleNamespace(total_score=9.0, step_breakdown=[], feedback="AI 批改优秀")

    monkeypatch.setattr(worker_handlers, "grade_short_answer_with_llm", _fake_short_grade)
    with Session(engine) as db:
        task = db.get(AsyncTask, task_id)
        assert task is not None
        task.status = "running"
        db.add(task)
        db.commit()
        done = worker_handlers.execute_task(db, task)
        assert done.status == "succeeded"

        a1 = db.get(Answer, a1_id)
        a2 = db.get(Answer, a2_id)
        sub = db.get(Submission, sub_id)
        assert a1 is not None and a2 is not None and sub is not None
        assert a1.teacher_override_score == 3.0
        assert a1.is_correct is False
        assert "【教师复核】补给1分" in a1.ai_feedback
        assert a2.score == 9.0
        assert a2.is_correct is True
        assert sub.status == "graded"
        assert sub.total_score == 12.0
    assert len(graded_stems) == 1  # Q1 skipped LLM completely because teacher already overrode it!

    # Now submit a 2nd attempt where async LLM grading fails -> submission status becomes "grading_failed"!
    r_sub2 = client.post(
        f"/api/quizzes/{qz_id}/submit",
        headers=h_stu,
        json={
            "answers": [
                {"question_id": q1_id, "student_answer": "F=ma"},
                {"question_id": q2_id, "student_answer": "W=ΔEk"},
            ]
        },
    )
    assert r_sub2.status_code == 201
    sub2_id = r_sub2.json()["submission_id"]
    task2_id = r_sub2.json()["grading_task_id"]

    monkeypatch.setattr(
        worker_handlers,
        "grade_short_answer_with_llm",
        lambda *_a, **_k: (_ for _ in ()).throw(RuntimeError("upstream 502")),
    )
    with Session(engine) as db:
        t2 = db.get(AsyncTask, task2_id)
        assert t2 is not None
        t2.status = "running"
        db.add(t2)
        db.commit()
        failed = worker_handlers.execute_task(db, t2)
        assert failed.status == "failed"
        sub2 = db.get(Submission, sub2_id)
        assert sub2 is not None
        assert sub2.status == "grading_failed"


# ── 5. Round 2 GPT-6.3 Audit Fixes ──


def test_r2_reserved_system_username_and_collision_safe_ensure_system_owner(tmp_path):
    # 1) Public registration rejects reserved system usernames
    for reserved in ("__orrery_system__", "system_ai", "__ORRERY_SYSTEM__"):
        resp = client.post(
            "/api/auth/register",
            json={
                "username": reserved,
                "display_name": "伪装账号",
                "password": "Password123",
                "role": "teacher",
                "province_code": "GD",
            },
        )
        assert resp.status_code == 409

    # 2) Even if a legacy DB already contains a different user with username='__orrery_system__',
    # ensure_system_owner() STILL creates & verifies user id='system_ai' without FK failures!
    eng = _build_engine(f"sqlite:///{(tmp_path / 'collision.db').as_posix()}")
    try:
        create_db_and_tables(eng)
        with Session(eng) as db:
            db.add(
                ProvinceProfile(
                    code="GD",
                    name="广东省",
                    exam_region="新课标 I 卷",
                    exam_mode="3+1+2",
                    textbook_version="人教版",
                )
            )
            db.flush()
            db.add(
                User(
                    id="legacy_squatter",
                    username="__orrery_system__",
                    display_name="遗留重名账号",
                    role="student",
                    province_code="GD",
                    password_hash="",
                )
            )
            db.commit()

            owner_id = worker_handlers.ensure_system_owner(db)
            assert owner_id == "system_ai"
            sys_row = db.get(User, "system_ai")
            assert sys_row is not None
            assert sys_row.username != "__orrery_system__"
            # Inserting a quiz owned by owner_id succeeds cleanly under PRAGMA foreign_keys=ON
            qz = Quiz(
                teacher_id=owner_id,
                title="碰撞测试系统卷",
                subject="math",
                province_code="GD",
                source_origin="AI 错题变式巩固",
                status="published",
            )
            db.add(qz)
            db.commit()
            assert qz.id is not None
    finally:
        eng.dispose()


def test_r2_teacher1_manual_quiz_not_exposed_to_other_classroom_teachers():
    tb, h_tb = _make_user("teacher")
    stu, h_stu = _make_user("student")

    # Enroll student in Teacher B's classroom
    r_cls = client.post("/api/classrooms", headers=h_tb, json={"name": "B老师班", "subject": "math"})
    assert r_cls.status_code == 201
    assert client.post("/api/classrooms/join", headers=h_stu, json={"invite_code": r_cls.json()["invite_code"]}).status_code == 200

    # Ensure teacher_1 exists and authors an ordinary manual quiz
    with Session(engine) as db:
        if not db.get(User, "teacher_1"):
            db.add(
                User(
                    id="teacher_1",
                    username="teacher_1_demo",
                    display_name="演示教师1",
                    role="teacher",
                    province_code="GD",
                    password_hash="",
                )
            )
            db.flush()
        manual_qz = Quiz(
            teacher_id="teacher_1",
            title="teacher_1 普通自建试卷",
            subject="math",
            province_code="GD",
            source_origin="教师自建试卷",
            status="published",
        )
        db.add(manual_qz)
        db.flush()
        manual_q = Question(
            quiz_id=manual_qz.id,  # type: ignore[arg-type]
            q_type="short",
            stem="求 f(x)=x^3 导数",
            answer="3x^2",
            max_score=10.0,
            knowledge_point="导数",
        )
        db.add(manual_q)
        db.commit()
        db.refresh(manual_qz)
        db.refresh(manual_q)
        qz_id, q_id = manual_qz.id, manual_q.id

    r_sub = client.post(
        f"/api/quizzes/{qz_id}/submit",
        headers=h_stu,
        json={"answers": [{"question_id": q_id, "student_answer": "3x^2"}]},
    )
    assert r_sub.status_code == 201
    sub_id = r_sub.json()["submission_id"]
    ans_id = r_sub.json()["answers"][0]["answer_id"]

    # Teacher B shares the student in a classroom, yet MUST NOT access or override teacher_1's manual quiz!
    assert client.get(f"/api/submissions/{sub_id}", headers=h_tb).status_code == 403
    assert client.put(
        f"/api/answers/{ans_id}/override",
        headers=h_tb,
        json={"override_score": 1.0, "teacher_comment": "越权复核"},
    ).status_code == 403


def test_r2_ssrf_pins_validated_ip_and_sni_against_dns_rebinding(monkeypatch):
    # DNS returns public IP first, then private 127.0.0.1 if resolved a second time!
    resolutions = {"count": 0}

    def _rebinding_getaddrinfo(_host, _port):
        resolutions["count"] += 1
        if resolutions["count"] == 1:
            return [(importers_mod.socket.AF_INET, 1, 6, "", ("93.184.216.34", 443))]
        return [(importers_mod.socket.AF_INET, 1, 6, "", ("127.0.0.1", 443))]

    monkeypatch.setattr(importers_mod.socket, "getaddrinfo", _rebinding_getaddrinfo)

    captured: list[dict] = []

    class _OkResp:
        is_redirect = False
        headers = {"content-type": "text/html; charset=utf-8"}
        encoding = "utf-8"

        def raise_for_status(self):
            return None

        def iter_bytes(self, chunk_size=65536):
            yield "<html><head><title>Pinned OK</title></head><body><p>物理动量守恒核心讲义内容：当系统所受合外力为零时，系统总动量保持不变，可用于弹性碰撞与完全非弹性碰撞分析。</p></body></html>".encode("utf-8")

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

    class _CapturingClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def stream(self, method, url, headers=None, extensions=None):
            captured.append({"method": method, "url": url, "headers": headers or {}, "extensions": extensions or {}})
            return _OkResp()

    monkeypatch.setattr(importers_mod.httpx, "Client", _CapturingClient)
    title, text = importers_mod.fetch_url_article("https://rebind.example.com/physics?a=1")
    assert title == "Pinned OK"
    assert "物理动量守恒" in text
    assert resolutions["count"] == 1  # Resolved once only
    assert len(captured) == 1
    assert captured[0]["url"] == "https://93.184.216.34/physics?a=1"
    assert captured[0]["headers"]["Host"] == "rebind.example.com"
    assert captured[0]["extensions"]["sni_hostname"] == "rebind.example.com"


def test_r2_lease_based_task_recovery_preserves_active_worker_and_reaps_expired(tmp_path):
    from datetime import timedelta
    from app.models import utc_now

    eng = _build_engine(f"sqlite:///{(tmp_path / 'lease_worker.db').as_posix()}")
    try:
        create_db_and_tables(eng)
        with Session(eng) as db:
            db.add(
                ProvinceProfile(
                    code="GD",
                    name="广东省",
                    exam_region="新课标 I 卷",
                    exam_mode="3+1+2",
                    textbook_version="人教版",
                )
            )
            db.flush()
            db.add(
                User(
                    id="u_lease",
                    username="u_lease",
                    display_name="租约测试",
                    role="student",
                    province_code="GD",
                    password_hash="",
                )
            )
            db.flush()

            now = utc_now()
            # Active task with future lease (must NOT be killed by a second worker starting up!)
            active_task = AsyncTask(
                id="active_lease_task",
                user_id="u_lease",
                task_type="adaptive_topup",
                status="running",
                started_at=now,
                lease_expires_at=now + timedelta(seconds=120),
            )
            # Expired task (MUST be recovered as failed)
            expired_task = AsyncTask(
                id="expired_lease_task",
                user_id="u_lease",
                task_type="adaptive_topup",
                status="running",
                started_at=now - timedelta(seconds=300),
                lease_expires_at=now - timedelta(seconds=5),
            )
            db.add(active_task)
            db.add(expired_task)
            db.commit()

            count = worker_handlers.recover_interrupted_tasks(db, now=now)
            assert count == 1

            refreshed_active = db.get(AsyncTask, "active_lease_task")
            refreshed_expired = db.get(AsyncTask, "expired_lease_task")
            assert refreshed_active is not None and refreshed_active.status == "running"
            assert refreshed_expired is not None and refreshed_expired.status == "failed"
            assert refreshed_expired.lease_expires_at is None

            # Fencing check: if a worker finishes a task AFTER its lease expired and another worker
            # already marked it failed, execute_task MUST NOT overwrite status='failed' or commit stale quizzes!
            fenced_task = AsyncTask(
                id="fenced_task",
                user_id="u_lease",
                task_type="adaptive_topup",
                status="running",
                started_at=now - timedelta(seconds=300),
                lease_expires_at=now - timedelta(seconds=5),
                payload_json=json.dumps({"subject": "math", "province_code": "GD", "target_difficulty": 2, "count": 1}),
            )
            db.add(fenced_task)
            db.commit()

            # Simulate sibling worker recovering fenced_task while worker 1 is mid-LLM call
            orig_gen = worker_handlers.generate_questions_with_llm

            def _gen_while_recovered(*_a, **_k):
                with Session(eng) as sibling_db:
                    assert worker_handlers.recover_interrupted_tasks(sibling_db, now=now) == 1
                return [
                    GeneratedQuestion(
                        q_type="mcq",
                        stem="过期租约不应落库的题目",
                        options=["A", "B", "C", "D"],
                        answer="A",
                        rubric=[],
                        explanation="test",
                        knowledge_point="函数",
                        difficulty=2,
                        max_score=5.0,
                    )
                ]

            worker_handlers.generate_questions_with_llm = _gen_while_recovered  # type: ignore[assignment]
            try:
                res_task = worker_handlers.execute_task(db, fenced_task, heartbeat_interval=0)
            finally:
                worker_handlers.generate_questions_with_llm = orig_gen  # type: ignore[assignment]

            assert res_task.status == "failed"
            # Verify the stale quiz was rolled back and never committed!
            assert db.exec(select(Quiz)).all() == []
    finally:
        eng.dispose()


def test_r2_web_research_normalizes_cached_unpadded_bilibili_durations():
    from app.models import WebSearchCache
    import app.services.web_research as wr

    q_hash = f"r2_dur_cache_{uuid4().hex[:12]}"
    with Session(engine) as db:
        db.add(
            WebSearchCache(
                query_hash=q_hash,
                subject="physics",
                query_text="高中物理",
                provider="bilibili_wbi",
                results_json=json.dumps(
                    [
                        {
                            "title": "旧缓存视频",
                            "url": "https://www.bilibili.com/video/BV1xx411c7mD",
                            "source": "哔哩哔哩",
                            "kind": "video",
                            "author": "UP主",
                            "duration": "166:0",
                            "snippet": "测试",
                        },
                        {
                            "title": "旧缓存视频2",
                            "url": "https://www.bilibili.com/video/BV1xx411c7mE",
                            "source": "哔哩哔哩",
                            "kind": "video",
                            "author": "UP主2",
                            "duration": "77:5",
                            "snippet": "测试2",
                        },
                    ],
                    ensure_ascii=False,
                ),
            )
        )
        db.commit()

        rows = wr._read_cache(db, q_hash)
        assert rows is not None
        assert [r["duration"] for r in rows] == ["166:00", "77:05"]
        # Cleanup test cache row
        row = db.exec(select(WebSearchCache).where(WebSearchCache.query_hash == q_hash)).first()
        if row:
            db.delete(row)
            db.commit()


def test_stem_json_repair_handles_quotes_newlines_latex_and_truncation():
    from app.llm.validator import validate_generated_questions

    # 1) Unescaped Chinese/ASCII double quotes + raw newline + single-backslash LaTeX commands
    messy = """```json
{
  "questions": [
    {
      "q_type": "mcq",
      "stem": "关于物理中"惯性"与\\frac{1}{2}mv^2的说法，
正确的是（已知\\Delta x = \\theta \\cdot r）",
      "options": ["质量越大惯性越大", "速度越大惯性越大", "受力越大惯性越大", "惯性与质量无关"],
      "answer": "A",
      "rubric": [],
      "explanation": "惯性只与质量有关，且动能 $E_k=\\frac{1}{2}mv^2$。",
      "knowledge_point": "牛顿第一定律",
      "difficulty": 2,
      "max_score": 5,
    },
  ]
}
```"""
    qs = validate_generated_questions(messy)
    assert len(qs) == 1
    assert qs[0].answer == "A"
    assert "\\frac{1}{2}" in qs[0].stem
    assert "\\Delta" in qs[0].stem

    # 2) Truncated mid-string on question #2 (exact `Unterminated string` failure mode) -> salvages question #1 cleanly!
    truncated = """{
  "questions": [
    {
      "q_type": "mcq",
      "stem": "若 $f(x)=x^2$，则 $f'(2)$ 等于",
      "options": ["2", "4", "6", "8"],
      "answer": "B",
      "rubric": [],
      "explanation": "导数 $f'(x)=2x$，代入 $x=2$ 得 $4$。",
      "knowledge_point": "导数",
      "difficulty": 1,
      "max_score": 5
    },
    {
      "q_type": "mcq",
      "stem": "一个带电粒子在匀强磁场中做匀速圆周运动，半径 $R=\\frac{mv}{qB}"""
    salvaged = validate_generated_questions(truncated)
    assert len(salvaged) == 1
    assert salvaged[0].answer == "B"


def test_seed_public_catalog_without_demo_users(tmp_path, monkeypatch):
    eng = _build_engine(f"sqlite:///{(tmp_path / 'public_catalog.db').as_posix()}")
    try:
        monkeypatch.setattr(database_mod, "engine", eng)
        monkeypatch.setattr(init_db, "engine", eng)
        monkeypatch.setattr(settings, "seed_demo_data", False)
        monkeypatch.setattr(settings, "allow_demo_auth", False)
        monkeypatch.setattr(settings, "seed_public_catalog", True)

        init_db.seed_all(eng)
        with Session(eng) as db:
            users = db.exec(select(User)).all()
            assert [u.id for u in users] == ["system_ai"]
            assert db.get(User, "teacher_1") is None
            assert db.get(User, "student_a") is None
            assert len(db.exec(select(Classroom)).all()) == 0
            quizzes = db.exec(select(Quiz)).all()
            questions = db.exec(select(Question)).all()
            textbooks = db.exec(select(Textbook)).all()
            assert len(quizzes) >= 30
            assert len(questions) >= 120
            assert len(textbooks) >= 3
            assert all(qz.teacher_id == "system_ai" and qz.status == "published" for qz in quizzes)
    finally:
        eng.dispose()
