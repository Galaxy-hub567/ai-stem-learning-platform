"""Regression coverage for manual grading and class-scoped learning records."""
import pytest
from sqlmodel import Session, SQLModel, create_engine

from app.models import Answer, Classroom, ClassroomMember, Question, Quiz, Submission, User, WrongQuestion
from app.routers.classrooms import get_classroom_detail, get_classroom_heatmap
from app.routers.submissions import override_answer_score
from app.schemas import AnswerOverrideRequest


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([
            User(id="stu", username="stu", display_name="学习样例", role="student"),
            User(id="tea", username="tea", display_name="教师样例", role="teacher"),
            Quiz(id=1, teacher_id="tea", title="数学", subject="math"),
            Quiz(id=2, teacher_id="tea", title="化学", subject="chemistry"),
            Question(id=1, quiz_id=1, q_type="short", stem="一", answer="甲", knowledge_point="函数单调性"),
            Question(id=2, quiz_id=2, q_type="short", stem="二", answer="乙", knowledge_point="化学平衡"),
            Question(id=3, quiz_id=1, q_type="short", stem="三", answer="丙"),
            Submission(id=1, quiz_id=1, student_id="stu", status="grading_failed", max_score=10),
            Submission(id=2, quiz_id=2, student_id="stu", status="graded", total_score=5, max_score=10),
        ])
        session.commit()
        yield session
    engine.dispose()


def test_failed_submission_reopens_until_last_answer_is_reviewed(db):
    for i in (1, 3):
        db.add(Answer(id=i, question_id=i, submission_id=1, ai_feedback="等待后台 AI 按步骤采分点批改..."))
    db.commit()
    teacher = db.get(User, "tea")
    for i, status, total in [(1, "grading_failed", 3), (3, "graded", 6)]:
        result = override_answer_score(i, AnswerOverrideRequest(override_score=3, teacher_comment="说明依据"), teacher, db)
        assert result["submission_status"] == status
        assert result["new_total_score"] == total
        assert db.get(Answer, i).ai_feedback == "【教师复核】说明依据"


@pytest.mark.parametrize("subject,expected,avg", [
    ("math", {"函数单调性"}, None),
    ("chemistry", {"化学平衡"}, 50.0),
    ("all", {"函数单调性", "化学平衡"}, 50.0),
])
def test_class_subject_scopes_signals_and_excludes_provisional_grades(db, subject, expected, avg):
    db.add(Classroom(id=1, name="样例班", invite_code="ABC123", teacher_id="tea", subject=subject))
    db.add(ClassroomMember(classroom_id=1, student_id="stu"))
    for i in (1, 2):
        db.add(WrongQuestion(student_id="stu", question_id=i))
    db.commit()
    user = db.get(User, "stu")
    detail = get_classroom_detail(1, user, db)
    assert {w["knowledge_point"] for w in detail["class_weak_points"]} == expected
    assert all(w["subject"] in {"math", "chemistry"} for w in detail["class_weak_points"])
    assert detail["avg_accuracy_pct"] == detail["members"][0]["avg_accuracy_pct"] == avg
    heatmap = get_classroom_heatmap(1, user, db)
    assert {c["label"] for c in heatmap["concepts"]} == expected
