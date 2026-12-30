"""Shared grading and snapshot rules for reports and learning recommendations."""
from collections.abc import Iterator
from dataclasses import dataclass

from sqlalchemy import and_, case, func, or_
from sqlalchemy.orm import load_only
from sqlmodel import Session, select

from app.models import Answer, Question, Quiz, Submission, User, WrongQuestion
from app.services.grading import question_at_submission


def has_final_score(submission: Submission) -> bool:
    return submission.status == "graded" and submission.max_score > 0


def submission_pct(submission: Submission) -> float | None:
    if not has_final_score(submission):
        return None
    return round(submission.total_score / submission.max_score * 100, 1)


def historical_subject():
    return func.coalesce(func.nullif(Submission.quiz_subject, ""), Quiz.subject)


@dataclass(frozen=True)
class AnswerSample:
    question_id: int
    subject: str
    chapter_id: int | None
    knowledge_point: str
    q_type: str
    score: float | None
    max_score: float
    correct: bool | None
    question_fallback: bool


def answer_samples(session: Session, user: User, subject: str | None = None) -> Iterator[AnswerSample]:
    # A missing chapter is meaningful on a snapshotted quiz. Only legacy rows
    # without a subject inherit the current chapter.
    chapter = case(
        (func.nullif(Submission.quiz_subject, "").is_(None), Quiz.chapter_id),
        else_=Submission.quiz_chapter_id,
    )
    stmt = (
        select(Answer, Question, historical_subject(), chapter)
        .select_from(Answer)
        .join(Submission, Submission.id == Answer.submission_id)
        .join(Quiz, Quiz.id == Submission.quiz_id)
        .join(Question, Question.id == Answer.question_id)
        .options(
            load_only(Question.knowledge_point, Question.q_type),
            load_only(Answer.question_id, Answer.score, Answer.max_score, Answer.teacher_override_score,
                      Answer.is_correct, Answer.question_snapshot_json),
        )
    )
    if user.role == "teacher":
        stmt = stmt.where(Quiz.teacher_id == user.id)
    else:
        stmt = stmt.where(Submission.student_id == user.id).order_by(
            Submission.submitted_at, Submission.id, Answer.id
        )
    if subject:
        stmt = stmt.where(historical_subject() == subject)
    for answer, current, sub, chapter_id in session.exec(stmt.execution_options(yield_per=500)):
        question = question_at_submission(answer, current)
        # The placeholder score for an unmarked short answer is also 0.
        score = answer.teacher_override_score
        correct = answer.is_correct
        if score is not None:
            correct = score >= answer.max_score * 0.6
        elif correct is not None:
            score = answer.score
        yield AnswerSample(
            answer.question_id, sub, chapter_id, question.knowledge_point.strip() or "综合",
            question.q_type, score, answer.max_score, correct, answer.question_snapshot_json is None,
        )


def student_results(session: Session, user: User, subject: str | None) -> list[AnswerSample]:
    if user.role != "student":
        return []
    return [s for s in answer_samples(session, user, subject) if s.score is not None and s.max_score > 0]


def mastery(
    results: list[AnswerSample], subject: str, key_points: list[str], chapter_id: int | None = None,
) -> tuple[int, float | None]:
    """Last marked attempt per question *within* the original chapter or topic."""
    latest = {
        s.question_id: s for s in results
        if s.subject == subject and (
            (chapter_id is not None and s.chapter_id == chapter_id)
            or any(kp and kp in s.knowledge_point.lower() for kp in key_points)
        )
    }
    possible = sum(s.max_score for s in latest.values())
    if not possible:
        return 0, None
    earned = sum(s.score for s in latest.values() if s.score is not None)
    return len(latest), round(earned / possible * 100, 1)


def wrong_history(
    session: Session, student_id: str, *, subject: str | None = None,
    unmastered_only: bool = False, limit: int | None = None,
) -> list[tuple[WrongQuestion, Question, str]]:
    """Resolve each book entry to the student's latest graded mistake.

    WrongQuestion is keyed by question, not answer. Adaptive practice can
    create a book entry without a submission, so keep a current-question fallback.
    """
    mistakes = (
        select(
            Answer.id.label("answer_id"),
            Answer.question_id,
            func.row_number().over(
                partition_by=Answer.question_id,
                order_by=(Submission.submitted_at.desc(), Submission.id.desc(), Answer.id.desc()),
            ).label("position"),
        )
        .join(Submission, Submission.id == Answer.submission_id)
        .where(
            Submission.student_id == student_id,
            or_(
                Answer.teacher_override_score < Answer.max_score * 0.6,
                and_(Answer.teacher_override_score.is_(None), Answer.is_correct.is_(False)),
            ),
        )
        .subquery()
    )
    stmt = (
        select(WrongQuestion, Question, Answer, historical_subject())
        .select_from(WrongQuestion)
        .join(Question, Question.id == WrongQuestion.question_id)
        .join(Quiz, Quiz.id == Question.quiz_id)
        .outerjoin(mistakes, and_(mistakes.c.question_id == Question.id, mistakes.c.position == 1))
        .outerjoin(Answer, Answer.id == mistakes.c.answer_id)
        .outerjoin(Submission, Submission.id == Answer.submission_id)
        .where(WrongQuestion.student_id == student_id)
        .order_by(WrongQuestion.wrong_count.desc(), WrongQuestion.last_wrong_at.desc(), WrongQuestion.id)
    )
    if subject:
        stmt = stmt.where(historical_subject() == subject)
    if unmastered_only:
        stmt = stmt.where(WrongQuestion.mastered.is_(False))
    if limit is not None:
        stmt = stmt.limit(limit)
    return [
        (wrong, question_at_submission(answer, current) if answer else current, sub)
        for wrong, current, answer, sub in session.exec(stmt)
    ]
