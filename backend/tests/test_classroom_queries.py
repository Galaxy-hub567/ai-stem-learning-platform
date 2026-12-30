"""Run pytest -s backend/tests/test_classroom_queries.py to see business SQL counts.

Measured on the same synthetic SQLite fixture, excluding authentication. Each
class has members. Class 1 has N students, two tasks and N observations for task 1.

                          N = 1, 10, 30
                         8d57177     batched
    teacher list          3 21 61      1 1 1
    student list          4 22 62      1 1 1
    teacher heatmap      10 19 39      8 8 8
    teacher detail        7 34 94      6 6 6

The four calls agree on all common fields after ordering classes and tasks by
id. The average is 75%, with N matrix rows and task open counts of N and 0.
"""
import json
from contextlib import contextmanager

import pytest
from sqlalchemy import event
from sqlmodel import SQLModel, Session, create_engine

from app.models import (
    Answer, Classroom, ClassroomAssignment, ClassroomMember, LearningEvidence, LearningSession,
    LearningTurn, Question, Quiz, SharedArtifact,
    Submission, User, WrongQuestion,
)
from app.routers.classrooms import get_classroom_detail, get_classroom_heatmap, list_classrooms


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


@contextmanager
def count_sql(db):
    statements = []

    def record(conn, cursor, statement, *args):
        statements.append(statement)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", record)


def _seed(db, size):
    db.add_all([
        User(id="t", username="t", display_name="教师", role="teacher"),
        Quiz(id=1, teacher_id="t", title="数学卷", subject="math"),
        Quiz(id=2, teacher_id="t", title="物理卷", subject="physics"),
        Question(id=1, quiz_id=1, stem="甲", answer="A", knowledge_point="导数"),
        Question(id=2, quiz_id=2, stem="乙", answer="B", knowledge_point="力"),
    ])
    for i in range(1, size + 1):
        sid = f"s{i}"
        db.add(User(id=sid, username=sid, display_name=f"成员{i}", role="student"))
        db.add(Classroom(id=i, name=f"班级{i}", invite_code=f"C{i:05}", teacher_id="t", subject="math"))
        db.add(ClassroomMember(classroom_id=1, student_id=sid))
        if i > 1:
            db.add(ClassroomMember(classroom_id=i, student_id="s1"))
        for quiz_id, score, maximum, status in (
            (1, 1, 2, "graded"), (1, 8, 8, "graded"), (1, 0, 5, "grading_failed"),
            (1, 0, 5, "grading"), (1, 0, 0, "graded"), (2, 0, 2, "graded"),
        ):
            db.add(Submission(quiz_id=quiz_id, student_id=sid, total_score=score, max_score=maximum, status=status))
        for qid in (1, 2):
            db.add(WrongQuestion(student_id=sid, question_id=qid))
    for aid, slug in enumerate(("lab-1", "lab-2"), 1):
        db.add(SharedArtifact(slug=slug, owner_id="t", title=slug, teacher_verified=True))
        db.add(ClassroomAssignment(id=aid, classroom_id=1, teacher_id="t", share_slug=slug, title=slug, subject="math"))
    plan = json.dumps({"share_source": {"slug": "lab-1", "classroom_id": 1, "assignment_id": 1}})
    for i in range(1, size + 1):
        db.add(LearningSession(id=i, user_id=f"s{i}", title="导数实验", subject="math", plan_json=plan))
        db.add(LearningTurn(session_id=i, mode="share_fork", role="assistant"))
        db.add(LearningEvidence(session_id=i, user_id=f"s{i}", node_id="lab", stage="observe",
                                learner_response="已提交观察", is_verified=True))
    db.commit()
    db.expunge_all()


@pytest.mark.parametrize("size", [1, 10, 30])
def test_batch_queries(db, size):
    _seed(db, size)
    teacher = db.get(User, "t")  # Authentication is outside the measured endpoints.
    with count_sql(db) as listing:
        rooms = list_classrooms(teacher, db)
    assert len(rooms) == size
    assert all(r.teacher_name == "教师" and r.avg_accuracy_pct == 75.0 for r in rooms)
    assert all(r.member_count == (size if r.id == 1 else 1) for r in rooms)
    with count_sql(db) as heatmap:
        data = get_classroom_heatmap(1, teacher, db)
    assert len(data["matrix"]) == data["summary"]["student_count"] == size
    assert [(c["key"], c["total_wrongs"]) for c in data["concepts"]] == [("导数", size), ("导数实验", 0)]
    assert data["concepts"][1]["learning_students"] == size
    assert len(data["assignments"]) == 2
    assert all(a["teacher_verified"] and a["total_students"] == size for a in data["assignments"])
    assert {a["id"]: (a["forked_students"], a["observed_students"]) for a in data["assignments"]} == {
        1: (size, size), 2: (0, 0),
    }
    with count_sql(db) as detail:
        room = get_classroom_detail(1, teacher, db)
    assert len(room["members"]) == size
    assert all((m["submission_count"], m["avg_accuracy_pct"], m["unmastered_wrongs"]) == (5, 75.0, 1)
               for m in room["members"])
    assert room["class_weak_points"] == [{"knowledge_point": "导数", "subject": "math", "student_wrong_count": size}]
    student = db.get(User, "s1")
    with count_sql(db) as joined:
        assert list_classrooms(student, db) == rooms
    print(f"N={size} teacher_list={len(listing)} student_list={len(joined)} heatmap={len(heatmap)} "
          f"detail={len(detail)} avg={rooms[0].avg_accuracy_pct} rows={len(data['matrix'])} "
          f"wrongs={data['concepts'][0]['total_wrongs']} tasks={len(data['assignments'])} "
          f"observed={sum(a['observed_students'] for a in data['assignments'])}")
    assert len(listing) == len(joined) == 1
    assert len(heatmap) <= 8 and len(detail) <= 6


def test_repeated_tasks_do_not_issue_per_artifact_queries(db):
    _seed(db, 10)
    for i in range(3, 31):
        db.add(ClassroomAssignment(id=i, classroom_id=1, teacher_id="t", share_slug="lab-1",
                                   title=f"第{i}次任务", subject="math"))
    db.commit()
    teacher = db.get(User, "t")
    with count_sql(db) as statements:
        tasks = get_classroom_heatmap(1, teacher, db)["assignments"]
    assert len(statements) <= 8 and len(tasks) == 30
    assert all(t["forked_students"] == (10 if t["id"] == 1 else 0) for t in tasks)
    assert all(t["ever_forked_students"] == 10 for t in tasks if t["share_slug"] == "lab-1")


def test_class_mistakes_keep_separate_student_revisions_in_one_batch(db):
    _seed(db, 2)
    for i, topic in enumerate(("极限", "切线"), 1):
        submission = Submission(quiz_id=1, student_id=f"s{i}", quiz_subject="math", max_score=5)
        db.add(submission)
        db.flush()
        original = Question(id=1, quiz_id=1, stem="原题", answer="A", knowledge_point=topic)
        db.add(Answer(submission_id=submission.id, question_id=1, is_correct=False,
                      question_snapshot_json=original.model_dump_json()))
    db.get(Quiz, 1).subject = "physics"
    db.commit()
    teacher = db.get(User, "t")
    with count_sql(db) as statements:
        detail = get_classroom_detail(1, teacher, db)
        heatmap = get_classroom_heatmap(1, teacher, db)
    assert len(statements) <= 14
    assert {row["knowledge_point"]: row["student_wrong_count"] for row in detail["class_weak_points"]} == {
        "极限": 1, "切线": 1,
    }
    assert {row["key"] for row in heatmap["concepts"] if row["total_wrongs"]} == {"极限", "切线"}


def test_snapshot_subject_and_legacy_fallback_across_class_scopes(db):
    _seed(db, 1)
    db.add_all([
        User(id="other", username="other", display_name="别班教师", role="teacher"),
        Classroom(id=2, name="物理", invite_code="PHY123", teacher_id="other", subject="physics"),
        Classroom(id=3, name="综合", invite_code="ALL123", teacher_id="t", subject="all"),
        Classroom(id=4, name="空班", invite_code="NEW123", teacher_id="t", subject="all"),
        ClassroomMember(classroom_id=2, student_id="s1"),
        ClassroomMember(classroom_id=3, student_id="s1"),
        Submission(quiz_id=1, quiz_subject="math", student_id="s1", total_score=2, max_score=10),
        Submission(quiz_id=1, quiz_subject="math", student_id="s1", total_score=0, max_score=10),
        Submission(quiz_id=1, quiz_subject="math", student_id="s1", total_score=10, max_score=10, status="pending"),
        Submission(quiz_id=1, quiz_subject="", student_id="s1", total_score=1, max_score=2),
    ])
    db.commit()
    # The teacher edits the live quiz. Only old submissions without snapshots move.
    db.get(Quiz, 1).subject = "physics"
    db.commit()
    teacher = db.get(User, "t")
    student = db.get(User, "s1")
    rooms = {r.id: r for r in list_classrooms(teacher, db)}
    assert set(rooms) == {1, 3, 4}
    assert rooms[4].avg_accuracy_pct is None and rooms[4].member_count == 0
    joined = {r.id: r for r in list_classrooms(student, db)}
    assert set(joined) == {1, 2, 3} and joined[2].teacher_name == "别班教师"
    # Snapshot math (20, 0), legacy physics (50, 100, 0, 50).
    for cid, count, avg in [(1, 3, 10.0), (2, 7, 50.0), (3, 10, 36.7)]:
        detail = get_classroom_detail(cid, student, db)
        member, = detail["members"]
        assert joined[cid].avg_accuracy_pct == detail["avg_accuracy_pct"] == member["avg_accuracy_pct"] == avg
        assert member["submission_count"] == count
