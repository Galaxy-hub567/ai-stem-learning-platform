"""Reports see completed papers and independently marked answers, including zeroes."""
import csv
from datetime import datetime, timezone
from io import StringIO

import pytest
from sqlalchemy import event
from sqlmodel import Session, SQLModel, create_engine

from app.models import (
    Answer, CurriculumChapter, ProvinceProfile, Question, Quiz, Resource, Submission, User,
)
from app.routers.curriculum import get_curriculum_overview
from app.routers.discover import _collect_personalized_topics
from app.routers.knowledge import get_knowledge_graph
from app.routers.resources import get_dynamic_resource_feed
from app.routers.submissions import override_answer_score
from app.schemas import AnswerOverrideRequest
from app.services.stats_report import (
    build_student_stats, build_teacher_stats, generate_class_scores_csv, generate_student_report_markdown,
)
from app.services.study_plan_service import path


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([
            User(id="s", username="sample", display_name="样例", role="student"),
            User(id="t", username="teacher", display_name="教师", role="teacher"),
            ProvinceProfile(code="GD", name="广东", exam_mode="模拟", textbook_version="模拟",
                            high_freq_topics_json='{"physics":["摩擦力","动能"]}'),
            Quiz(id=1, teacher_id="t", subject="physics", title="模拟试卷", status="published"),
            CurriculumChapter(id=1, subject="physics", title="力学", book_name="必修", chapter_no=1,
                              key_points_json='["摩擦力","重力"]'),
            CurriculumChapter(id=2, subject="physics", title="能量", book_name="必修", chapter_no=2,
                              key_points_json='["动能"]'),
            CurriculumChapter(id=3, subject="math", title="数学", book_name="必修", chapter_no=1,
                              key_points_json='["函数"]'),
        ])
        for i, kp in enumerate(["摩擦力", "动能"], 1):
            session.add(Question(id=i, quiz_id=1, q_type="short", stem=f"原题{i}", answer="原答案", knowledge_point=kp))
            session.add(Resource(id=i, teacher_id="t", subject="physics", resource_type="lecture",
                                 title=kp, knowledge_tags=kp))
        session.commit()
        yield session
    engine.dispose()


def add_attempt(db, sid=1, *, status="pending_short_grading", student_id="s"):
    # Tied timestamps exercise the submission-id tie break in latest-attempt metrics.
    db.add(Submission(id=sid, quiz_id=1, student_id=student_id, status=status,
                      quiz_subject="physics", submitted_at=datetime(2026, 1, 1, tzinfo=timezone.utc), max_score=10))
    for qid in (1, 2):
        q = db.get(Question, qid)
        db.add(Answer(id=2 * sid - 2 + qid, submission_id=sid, question_id=qid,
                      question_snapshot_json=q.model_dump_json()))
    db.commit()


def mark(db, answer_id, score):
    return override_answer_score(answer_id, AnswerOverrideRequest(override_score=score), db.get(User, "t"), db)


def chapter_rates(db, subject="physics"):
    user = db.get(User, "s")
    cards = get_curriculum_overview(subject, user, db)["chapters"]
    graph = get_knowledge_graph(subject, user, db)["nodes"]
    rates = {c["id"]: (c["answered_count"], c["mastery_pct"]) for c in cards}
    assert rates == {
        n["chapter_id"]: (n["answered_count"], n["mastery_pct"])
        for n in graph if n["node_type"] == "chapter"
    }
    return rates


@pytest.mark.parametrize("status", ["pending_short_grading", "grading_failed"])
@pytest.mark.parametrize("score,expected", [(0, 50), (5, 100)])
def test_partial_then_repeated_manual_review(db, status, score, expected):
    add_attempt(db, status=status)
    student, teacher = db.get(User, "s"), db.get(User, "t")
    empty = build_student_stats(db, student)
    assert empty["knowledge_radar"] == empty["weak_knowledge_points"] == empty["recommended_resources"] == []
    assert build_teacher_stats(db, teacher)["high_error_knowledge_points"] == []
    assert "攻克重点章节" not in get_curriculum_overview(None, student, db)["daily_plan"][1]["title"]
    assert chapter_rates(db) == {1: (0, None), 2: (0, None)}

    mark(db, 1, 5)
    stats, overview = build_student_stats(db, student), build_teacher_stats(db, teacher)
    quiz = overview["quiz_summaries"][0]
    for row in (stats, overview, quiz):
        assert row["total_submissions"] == 1 and row["graded_submissions"] == 0
        assert row["pending_submissions"] == int(status == "pending_short_grading")
        assert row["failed_submissions"] == int(status == "grading_failed")
    assert stats["average_accuracy_pct"] is None and stats["score_trend"] == []
    assert quiz["avg_accuracy_pct"] is quiz["min_accuracy_pct"] is quiz["max_accuracy_pct"] is None
    assert stats["total_questions_answered"] == 2 and stats["graded_questions"] == 1
    assert stats["knowledge_radar"] == [
        dict(subject="physics", knowledge_point="摩擦力", total_questions=1, correct_count=1, mastery_rate=100)
    ]
    assert stats["weak_knowledge_points"] == stats["recommended_resources"] == []
    assert overview["pending_short_review_count"] == 1
    assert overview["high_error_knowledge_points"] == [
        dict(subject="physics", knowledge_point="摩擦力", total=1, wrong=0, error_rate=0)
    ]
    assert chapter_rates(db) == {1: (1, 100), 2: (0, None)}
    nodes = get_knowledge_graph(None, student, db)["nodes"]
    assert next(n for n in nodes if n["name"] == "重力")["mastery_pct"] is None
    report = generate_student_report_markdown(db, student)
    assert "暂无已出分答卷" in report and "None%" not in report and "动能" not in report
    csv_row = list(csv.reader(StringIO(generate_class_scores_csv(db, teacher).decode("utf-8-sig"))))[1]
    assert csv_row[9] == csv_row[11] == "" and csv_row[12] == status

    for _ in range(2):
        assert mark(db, 2, score)["submission_status"] == "graded"
    stats, overview = build_student_stats(db, student), build_teacher_stats(db, teacher)
    assert stats["graded_submissions"] == overview["graded_submissions"] == 1
    assert stats["average_accuracy_pct"] == overview["quiz_summaries"][0]["avg_accuracy_pct"] == expected
    assert [p["accuracy_pct"] for p in stats["score_trend"]] == [expected]
    assert overview["pending_short_review_count"] == 0 and stats["graded_questions"] == 2
    assert sum(p["total"] for p in overview["high_error_knowledge_points"]) == 2
    assert sum(p["wrong"] for p in overview["high_error_knowledge_points"]) == int(score == 0)
    assert chapter_rates(db)[2] == (1, score * 20)
    assert stats["weak_knowledge_points"] == (["动能"] if not score else [])
    assert [r["id"] for r in stats["recommended_resources"]] == ([2] if not score else [])


def test_zero_override_and_ai_mark_survive_a_later_failed_attempt(db):
    add_attempt(db)
    first = db.get(Answer, 1)
    first.teacher_override_score = 0  # legacy manual review without is_correct
    second = db.get(Answer, 2)
    second.is_correct = False  # machine-marked zero, no override
    sub = db.get(Submission, 1)
    sub.status = "graded"
    db.commit()
    add_attempt(db, 2, status="grading_failed")
    student, teacher = db.get(User, "s"), db.get(User, "t")
    stats, overview = build_student_stats(db, student), build_teacher_stats(db, teacher)
    assert stats["average_accuracy_pct"] == 0 and stats["score_trend"][0]["accuracy_pct"] == 0
    assert stats["graded_questions"] == 2 and stats["total_questions_answered"] == 4
    assert overview["pending_short_review_count"] == 2
    assert [row["error_rate"] for row in overview["high_error_knowledge_points"]] == [100, 100]
    assert chapter_rates(db) == {1: (1, 0), 2: (1, 0)}
    mark(db, 3, 5)
    assert chapter_rates(db) == {1: (1, 100), 2: (1, 0)}
    assert build_student_stats(db, student)["average_accuracy_pct"] == 0


def test_only_scorable_completed_papers_contribute_to_trend_and_range(db):
    for sid, (status, score, maximum) in enumerate([
        ("graded", 10, 10), ("pending_short_grading", 3, 10), ("grading_failed", 2, 10),
        ("graded", 0, 10), ("graded", 0, 0),
    ], 1):
        db.add(Submission(id=sid, quiz_id=1, student_id="s", status=status, quiz_subject="physics",
                          submitted_at=datetime(2026, 1, 1, tzinfo=timezone.utc), total_score=score, max_score=maximum))
    db.commit()
    student, teacher = db.get(User, "s"), db.get(User, "t")
    stats = build_student_stats(db, student)
    summary = build_teacher_stats(db, teacher)["quiz_summaries"][0]
    for row in (stats, summary):
        assert row["total_submissions"] == 5 and row["graded_submissions"] == 2
        assert row["pending_submissions"] == row["failed_submissions"] == row["unscored_submissions"] == 1
    assert stats["average_accuracy_pct"] == summary["avg_accuracy_pct"] == 50
    assert [p["submission_id"] for p in stats["score_trend"]] == [1, 4]
    assert (summary["min_accuracy_pct"], summary["max_accuracy_pct"]) == (0, 100)
    rows = list(csv.reader(StringIO(generate_class_scores_csv(db, teacher).decode("utf-8-sig"))))[1:]
    assert {int(row[0]): row[11] for row in rows} == {1: "100.0", 2: "", 3: "", 4: "0.0", 5: ""}


def test_topic_change_on_same_question_keeps_both_scored_versions(db):
    add_attempt(db)
    mark(db, 1, 0)
    question = db.get(Question, 1)
    question.knowledge_point = "动能"
    question.q_type = "mcq"
    db.commit()
    add_attempt(db, 2)
    mark(db, 3, 5)
    stats = build_student_stats(db, db.get(User, "s"))
    teacher = build_teacher_stats(db, db.get(User, "t"))
    assert {r["knowledge_point"]: r["mastery_rate"] for r in stats["knowledge_radar"]} == {"摩擦力": 0, "动能": 100}
    assert {r["knowledge_point"]: r["error_rate"] for r in teacher["high_error_knowledge_points"]} == {"摩擦力": 100, "动能": 0}
    assert chapter_rates(db) == {1: (1, 0), 2: (1, 100)}


def test_snapshot_subject_topic_and_unassigned_chapter_survive_edits(db):
    add_attempt(db)
    mark(db, 1, 0)
    mark(db, 2, 5)
    quiz, question = db.get(Quiz, 1), db.get(Question, 1)
    quiz.subject, quiz.chapter_id, quiz.status = "math", 3, "draft"
    question.knowledge_point, question.stem, question.answer = "函数", "新题", "新答案"
    db.add(Resource(id=3, teacher_id="t", subject="math", resource_type="lecture",
                    title="同名的其他学科资源", knowledge_tags="摩擦力"))
    db.commit()
    student, teacher = db.get(User, "s"), db.get(User, "t")
    physics = build_student_stats(db, student, "physics")
    assert physics["score_trend"][0]["subject"] == "physics"
    assert physics["weak_knowledge_points"] == ["摩擦力"]
    assert [r["id"] for r in build_student_stats(db, student)["recommended_resources"]] == [1]
    assert build_student_stats(db, student, "math")["total_submissions"] == 0
    teacher_stats = build_teacher_stats(db, teacher)
    assert teacher_stats["high_error_knowledge_points"][0]["knowledge_point"] == "摩擦力"
    assert teacher_stats["quiz_summaries"][0]["submission_subjects"] == ["physics"]
    assert chapter_rates(db) == {1: (1, 0), 2: (1, 100)}
    assert chapter_rates(db, "math") == {3: (0, None)}
    report = generate_student_report_markdown(db, student, "physics")
    assert "原题1" in report and "原答案" in report and "新题" not in report
    assert "原题1" not in generate_student_report_markdown(db, student, "math")
    assert get_dynamic_resource_feed("physics", None, student, db)["weak_knowledge_points"] == ["摩擦力"]
    topics = _collect_personalized_topics(db, student, subject_filter="physics")[2]
    assert (topics[0]["topic"], topics[0]["source_kind"]) == ("摩擦力", "wrong_question")
    assert path(db, student)["stages"][0]["wrong_unmastered"] == 1

    # Same question ID, new subject and topic. Only the new answer belongs to math.
    quiz.status = "published"
    db.add(Submission(id=2, quiz_id=1, student_id="s", quiz_subject="math", quiz_chapter_id=3,
                      max_score=5, total_score=5))
    db.add(Answer(submission_id=2, question_id=1, score=5, is_correct=True,
                  question_snapshot_json=question.model_dump_json()))
    db.commit()
    assert chapter_rates(db, "math") == {3: (1, 100)}
    assert chapter_rates(db) == {1: (1, 0), 2: (1, 100)}
    assert {(r["subject"], r["knowledge_point"]) for r in build_student_stats(db, student)["knowledge_radar"]} == {
        ("physics", "摩擦力"), ("physics", "动能"), ("math", "函数"),
    }


def test_legacy_fallback_and_explicitly_unassigned_chapter_are_distinct(db):
    add_attempt(db)
    mark(db, 1, 5)
    db.get(Quiz, 1).chapter_id = 2
    db.commit()
    assert chapter_rates(db) == {1: (1, 100), 2: (0, None)}
    db.get(Submission, 1).quiz_subject = None
    db.get(Answer, 1).question_snapshot_json = None
    db.commit()
    assert chapter_rates(db) == {1: (1, 100), 2: (1, 100)}
    stats = build_student_stats(db, db.get(User, "s"), "physics")
    assert stats["question_fallback_count"] == stats["quiz_fallback_count"] == 1
    assert "取自当前题目" in generate_student_report_markdown(db, db.get(User, "s"))


def test_teacher_queries_are_batched_and_isolated(db):
    add_attempt(db)
    mark(db, 1, 5)
    db.add(Quiz(id=100, teacher_id="other", subject="math", title="其他教师"))
    db.add(Submission(id=100, quiz_id=100, student_id="other", quiz_subject="math", max_score=5))
    db.add(Question(id=100, quiz_id=100, stem="干扰项", answer="A"))
    db.add(Answer(submission_id=100, question_id=100, is_correct=False))
    db.commit()

    def count_queries(n):
        teacher = db.get(User, "t")
        statements = []

        def record(conn, cursor, statement, parameters, context, executemany):
            statements.append(statement)

        event.listen(db.bind, "before_cursor_execute", record)
        try:
            data = build_teacher_stats(db, teacher)
        finally:
            event.remove(db.bind, "before_cursor_execute", record)
        assert data["total_quizzes"] == data["total_submissions"] == n
        assert sum(p["total"] for p in data["high_error_knowledge_points"]) == n
        return len(statements)

    counts = [count_queries(1)]
    for start, end in ((2, 10), (11, 30)):
        for i in range(start, end + 1):
            db.add(Quiz(id=i, teacher_id="t", title="模拟卷", subject="physics"))
            db.add(Submission(id=i, quiz_id=i, student_id="s", max_score=5))
            db.add(Question(id=i + 30, quiz_id=i, stem="题目", answer="A", knowledge_point="动能"))
            db.add(Answer(submission_id=i, question_id=i + 30, is_correct=False))
        db.commit()
        counts.append(count_queries(end))
    assert counts == [3, 3, 3]
