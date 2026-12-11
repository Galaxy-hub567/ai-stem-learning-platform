from typing import Optional
from sqlmodel import Session, select

from app.models import Question, Quiz


def compute_next_difficulty(current_difficulty: int, is_correct: bool) -> int:
    if is_correct:
        return min(3, current_difficulty + 1)
    return max(1, current_difficulty - 1)


def pick_adaptive_question(
    session: Session,
    *,
    subject: str,
    province_code: str,
    target_difficulty: int,
    exclude_question_ids: list[int],
) -> Optional[Question]:
    """
    Pick an unanswered MCQ question from published quizzes:
    1) Exact subject + target_difficulty + matching province (or ALL)
    2) Exact subject + target_difficulty (any province)
    3) Exact subject + adjacent difficulty
    """
    excluded = set(exclude_question_ids)
    stmt = (
        select(Question, Quiz)
        .join(Quiz, Question.quiz_id == Quiz.id)
        .where(
            Quiz.status == "published",
            Quiz.subject == subject,
            Question.q_type == "mcq",
        )
        .order_by(Question.id)
    )
    pairs = session.exec(stmt).all()
    candidates = [(q, qz) for (q, qz) in pairs if q.id not in excluded]
    if not candidates:
        return None

    prov = province_code.upper()

    def _score_candidate(item: tuple[Question, Quiz]) -> tuple[int, int, int]:
        q, qz = item
        diff_dist = abs(q.difficulty - target_difficulty)
        prov_rank = 0 if qz.province_code == prov else (1 if qz.province_code == "ALL" else 2)
        return (diff_dist, prov_rank, q.id or 0)

    candidates.sort(key=_score_candidate)
    return candidates[0][0]
