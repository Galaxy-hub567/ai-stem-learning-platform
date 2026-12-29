from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.models import Answer, Question, Submission, WrongQuestion, utc_now


def question_at_submission(answer: Answer, current: Question) -> Question:
    """Older answers use the current question until its first post-upgrade edit."""
    if answer.question_snapshot_json is None:
        return current
    return Question.model_validate_json(answer.question_snapshot_json)


def record_wrong_or_master(
    session: Session,
    *,
    student_id: str,
    question: Question,
    is_correct: bool,
) -> None:
    """Update student's personal wrong-question book (strictly isolated by student_id)."""
    qid = question.id
    if qid is None:
        return

    existing = session.exec(
        select(WrongQuestion).where(
            WrongQuestion.student_id == student_id,
            WrongQuestion.question_id == qid,
        )
    ).first()

    if not is_correct:
        if existing:
            existing.wrong_count += 1
            existing.mastered = False
            existing.last_wrong_at = utc_now()
            session.add(existing)
        else:
            try:
                with session.begin_nested():
                    session.add(
                        WrongQuestion(
                            student_id=student_id,
                            question_id=qid,
                            wrong_count=1,
                            mastered=False,
                            last_wrong_at=utc_now(),
                        )
                    )
                    session.flush()
            except IntegrityError:
                existing = session.exec(
                    select(WrongQuestion).where(
                        WrongQuestion.student_id == student_id,
                        WrongQuestion.question_id == qid,
                    )
                ).first()
                if existing:
                    existing.wrong_count += 1
                    existing.mastered = False
                    existing.last_wrong_at = utc_now()
                    session.add(existing)
    else:
        if existing and not existing.mastered:
            existing.mastered = True
            session.add(existing)
        # If this is a remediation variant question, answering it right clears the source wrong question!
        if question.source_wrong_id:
            src_wrong = session.get(WrongQuestion, question.source_wrong_id)
            if src_wrong and src_wrong.student_id == student_id:
                src_wrong.mastered = True
                session.add(src_wrong)


def grade_mcq_answer(question: Question, student_answer: str) -> tuple[bool, float, str]:
    cleaned = (student_answer or "").strip().upper()
    expected = (question.answer or "").strip().upper()
    is_correct = cleaned == expected and bool(expected)
    score = float(question.max_score) if is_correct else 0.0
    feedback = "回答正确" if is_correct else f"回答错误，正确答案为 {expected}"
    return is_correct, score, feedback


def compute_submission_status(session: Session, submission: Submission) -> str:
    """Compute submission status from remaining ungraded answers."""
    has_ungraded = session.exec(
        select(Answer.id)
        .where(
            Answer.submission_id == submission.id,
            Answer.is_correct.is_(None),  # type: ignore[union-attr]
            Answer.teacher_override_score.is_(None),  # type: ignore[union-attr]
        )
        .limit(1)
    ).first()
    if has_ungraded is None:
        return "graded"
    if submission.status == "grading_failed":
        return "grading_failed"
    return "pending_short_grading"


def recalculate_submission_total(session: Session, submission: Submission) -> Submission:
    answers = session.exec(
        select(Answer).where(Answer.submission_id == submission.id)
    ).all()
    total = 0.0
    max_total = 0.0
    for ans in answers:
        effective = ans.teacher_override_score if ans.teacher_override_score is not None else ans.score
        total += float(effective)
        max_total += float(ans.max_score)
    submission.total_score = round(total, 1)
    submission.max_score = round(max_total, 1)
    session.add(submission)
    return submission
