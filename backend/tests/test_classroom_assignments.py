"""Task attribution, evidence and read/write boundaries on a synthetic SQLite DB."""
import json
from datetime import timedelta

import pytest
from fastapi import HTTPException
from sqlmodel import SQLModel, Session, create_engine, select

from app.models import (
    Classroom, ClassroomAssignment, ClassroomMember, LearningEvidence, LearningSession,
    LearningTurn, SharedArtifact, User, utc_now,
)
from app.routers.classrooms import (
    AssignmentCreateRequest, create_classroom_assignment, delete_classroom_assignment,
    get_classroom_heatmap, remove_classroom_member,
)
from app.routers.shares import ShareForkRequest, fork_share_to_session


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        for sid in ("teacher", "alice", "bob", "outside"):
            session.add(User(id=sid, username=sid, display_name=sid,
                             role="teacher" if sid == "teacher" else "student"))
        for cid in (1, 2):
            session.add(Classroom(id=cid, name=f"班级{cid}", invite_code=f"ROOM0{cid}", teacher_id="teacher"))
            session.add(ClassroomMember(classroom_id=cid, student_id="alice"))
        session.add(ClassroomMember(classroom_id=1, student_id="bob"))
        for slug in ("lab-a", "lab-b"):
            session.add(SharedArtifact(slug=slug, owner_id="teacher", title="同名实验"))
        session.commit()
        yield session
    engine.dispose()


def _assign(db, cid=1):
    return create_classroom_assignment(
        cid, AssignmentCreateRequest(share_slug="lab-a", title="同一实验新任务"), db.get(User, "teacher"), db,
    )


def _fork(db, task=None, *, user="alice", slug="lab-a", **overrides):
    body = {"assignment_id": task["id"]} if task else {}
    result = fork_share_to_session(
        slug, ShareForkRequest(**{**body, **overrides}), db.get(User, user), db,
    )
    return result["session_id"]


def _tasks(db, user="teacher", cid=1):
    heatmap = get_classroom_heatmap(cid, db.get(User, user), db)
    return {a["id"]: a for a in heatmap["assignments"]}


def _evidence(db, session_id, stage, verified=False, user="alice", **extra):
    db.add(LearningEvidence(session_id=session_id, stage=stage, node_id="n1", user_id=user,
                            learner_response="我自己的实验读数", is_verified=verified, **extra))


def test_repeated_assignments_and_unattributed_history(db):
    old = _fork(db)
    _evidence(db, old, "transfer", True)
    first, second, another_class = _assign(db), _assign(db), _assign(db, 2)
    # A public fork after publication still has no task attribution.
    _fork(db, user="bob")
    assert all(t["forked_students"] == 0 and t["ever_forked_students"] == 2
               for t in _tasks(db).values())
    assert all(t["ever_forked"] and t["my_progress"] is None for t in _tasks(db, "alice").values())
    lesson = _fork(db, first, title_override="我的私人疑问")
    plan = json.loads(db.get(LearningSession, lesson).plan_json)
    assert plan["share_source"]["assignment_id"] == first["id"]
    assert plan["share_source"]["classroom_id"] == 1
    tasks = _tasks(db)
    assert tasks[first["id"]]["forked_students"] == 1
    assert tasks[first["id"]]["interacted_students"] == tasks[first["id"]]["transfer_passed_students"] == 0
    assert tasks[second["id"]]["forked_students"] == 0
    assert _tasks(db, cid=2)[another_class["id"]]["forked_students"] == 0
    assert _tasks(db, "alice")[first["id"]]["my_progress"]["session_id"] == lesson
    assert _tasks(db, "alice")[second["id"]]["my_progress"] is None
    assert _tasks(db, "bob")[first["id"]]["my_progress"] is None
    assert "session_id" not in json.dumps(tasks)

    # A reply or a forged peer signal is not evidence of operating the lab.
    db.add(LearningTurn(session_id=lesson, role="user", content_md="请解释", mode="user"))
    _evidence(db, lesson, "transfer", True, user="bob")
    _evidence(db, lesson, "observe", True, created_at=utc_now() - timedelta(days=1))
    db.commit()
    assert _tasks(db)[first["id"]]["interacted_students"] == 0
    _evidence(db, lesson, "predict")
    _evidence(db, lesson, "transfer")
    db.commit()
    item = _tasks(db)[first["id"]]
    assert item["interacted_students"] == 1
    assert item["observed_students"] == item["transfer_passed_students"] == 0
    _evidence(db, lesson, "observe", True)
    _evidence(db, lesson, "observe", True)
    _evidence(db, lesson, "transfer", True)
    db.commit()
    newest = _fork(db, first)
    _evidence(db, newest, "observe", True)
    db.commit()
    item = _tasks(db)[first["id"]]
    assert item["forked_students"] == item["observed_students"] == item["transfer_passed_students"] == 1
    assert _tasks(db, "alice")[first["id"]]["my_progress"] == {
        "session_id": newest, "interacted": True, "observed": True, "transfer_passed": True,
    }
    assert _tasks(db)[second["id"]]["transfer_passed_students"] == 0
    for viewer in ("bob", "teacher"):
        payload = get_classroom_heatmap(1, db.get(User, viewer), db)
        assert "我自己的实验读数" not in json.dumps(payload, ensure_ascii=False)
        if viewer == "bob":
            assert "我的私人疑问" not in json.dumps(payload, ensure_ascii=False)
            assert "session_id" not in json.dumps(payload)


def test_fork_validates_membership_slug_role_class_and_publication_time(db):
    task = _assign(db)
    for kwargs in ({"user": "outside"}, {"user": "teacher"}, {"slug": "lab-b"}, {"classroom_id": 2},
                   {"assignment_id": 999}, {"assignment_created_at": "stale"}):
        with pytest.raises(HTTPException) as exc:
            _fork(db, task, **kwargs)
        assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        _fork(db, classroom_id=1)
    assert exc.value.status_code == 422
    future = utc_now() + timedelta(days=1)
    db.get(ClassroomAssignment, task["id"]).created_at = future
    db.commit()
    with pytest.raises(HTTPException):
        _fork(db, task)
    db.get(ClassroomAssignment, task["id"]).created_at = utc_now() - timedelta(days=1)
    db.exec(select(ClassroomMember).where(ClassroomMember.student_id == "alice",
                                         ClassroomMember.classroom_id == 1)).one().joined_at = future
    db.commit()
    with pytest.raises(HTTPException):
        _fork(db, task)
    assert not db.exec(select(LearningSession)).all()
    assert all(s.fork_count == 0 for s in db.exec(select(SharedArtifact)))


def test_leave_rejoin_and_reissued_task_cannot_reuse_past_lesson(db):
    task = _assign(db)
    lesson = _fork(db, task)
    _evidence(db, lesson, "transfer", True)
    db.commit()
    assert _tasks(db)[task["id"]]["transfer_passed_students"] == 1
    teacher = db.get(User, "teacher")
    remove_classroom_member(1, "alice", teacher, db)
    assert _tasks(db)[task["id"]]["ever_forked_students"] == 0
    with pytest.raises(HTTPException):
        _fork(db, task)
    db.add(ClassroomMember(classroom_id=1, student_id="alice"))
    db.commit()
    assert _tasks(db)[task["id"]]["forked_students"] == 0
    assert _tasks(db, "alice")[task["id"]]["my_progress"] is None
    _fork(db, task)
    assert _tasks(db)[task["id"]]["forked_students"] == 1
    assert _tasks(db)[task["id"]]["transfer_passed_students"] == 0
    delete_classroom_assignment(1, task["id"], teacher, db)
    with pytest.raises(HTTPException):
        _fork(db, task)
    replacement = _assign(db)
    # SQLite can immediately reuse the same integer key.
    assert _tasks(db)[replacement["id"]]["forked_students"] == 0
    with pytest.raises(HTTPException):
        _fork(db, task, assignment_created_at=task["created_at"])


def test_legacy_and_malformed_sources_are_history_only(db):
    task = _assign(db)
    for raw in ("not json", "[]", '{"share_source":{"slug":"lab-a","assignment_id":true,"classroom_id":1}}',
                '{"share_source":{"slug":"lab-a","assignment_id":1,"classroom_id":2}}'):
        lesson = LearningSession(user_id="alice", title="我的历史副本", plan_json=raw)
        db.add(lesson)
        db.flush()
        db.add(LearningTurn(session_id=lesson.id, role="assistant", mode="share_fork",
                            content_md="分享的实验卡片（v1，`/share/lab-a`）"))
    db.commit()
    item = _tasks(db)[task["id"]]
    assert item["ever_forked_students"] == 1 and item["forked_students"] == 0
