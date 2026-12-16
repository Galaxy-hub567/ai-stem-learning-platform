"""Deterministic adapter for the pinned py-fsrs 5.1.3 state machine."""
import json
import math
from datetime import datetime, timezone

from fsrs import Card, Rating, Scheduler, State
from sqlmodel import Session

from app.models import Flashcard, FlashcardReviewLog, LearningEvent

SCHEDULER = Scheduler(enable_fuzzing=False)


def utc(value: datetime) -> datetime:
    # SQLite and PostgreSQL TIMESTAMP WITHOUT TIME ZONE return naive UTC.
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


def compute_retrievability(stability: float | None, elapsed_days: float) -> float | None:
    if stability is None or not math.isfinite(stability) or stability <= 0:
        return None
    return (1 + (19 / 81) * max(elapsed_days, 0) / stability) ** -0.5


def build_retention_sparkline(stability: float | None, elapsed_days: float = 0, days: int = 7) -> list[float]:
    if compute_retrievability(stability, elapsed_days) is None:
        return []
    return [compute_retrievability(stability, elapsed_days + i) for i in range(days)]


def elapsed(card: Flashcard, now: datetime) -> int:
    return max(0, (utc(now) - utc(card.last_reviewed_at)).days) if card.last_reviewed_at else 0


def retrievability(card: Flashcard, now: datetime) -> float | None:
    if not card.last_reviewed_at:
        return None
    return compute_retrievability(card.fsrs_stability, elapsed(card, now))


def _card(card: Flashcard) -> Card:
    if not card.fsrs_state or not card.fsrs_stability or not card.last_reviewed_at:
        return Card(card_id=card.id or 0, due=utc(card.due_at))
    return Card(card_id=card.id, state=State(card.fsrs_state), step=card.fsrs_step,
                stability=card.fsrs_stability, difficulty=card.fsrs_difficulty,
                last_review=utc(card.last_reviewed_at), due=utc(card.due_at))


def next_intervals(card: Flashcard, now: datetime) -> dict[str, str]:
    current = _card(card)
    now = utc(now)
    labels = {}
    for rating in Rating:
        updated, _ = SCHEDULER.review_card(current, rating, review_datetime=now)
        delta = updated.due - now
        labels[str(rating.value)] = f"{delta.days} 天" if delta.days else f"{int(delta.total_seconds() // 60)} 分钟"
    return labels


def review(db: Session, card: Flashcard, rating: int, now: datetime, request_id: str):
    now = utc(now)
    current = _card(card)
    updated, _ = SCHEDULER.review_card(current, Rating(rating), review_datetime=now)
    log = FlashcardReviewLog(
        user_id=card.user_id, card_id=card.id, client_review_id=request_id, rating=rating,
        reviewed_at=now, elapsed_days=elapsed(card, now), retrievability_before=retrievability(card, now),
        before_state_json=json.dumps(current.to_dict()), after_state_json=json.dumps(updated.to_dict()),
        next_due_at=updated.due,
    )
    db.add(log)
    db.add(LearningEvent(
        user_id=card.user_id, event_type="flashcard_review", source_type="flashcard",
        source_key=log.id, card_id=card.id, subject=card.subject, concept_key=card.source_node_slug or None,
        occurred_at=now, verification_kind="self_rating", payload_json=json.dumps({"rating": rating}),
    ))
    card.scheduler_version = "fsrs5"
    card.fsrs_state = updated.state.value
    card.fsrs_step = updated.step
    card.fsrs_stability = updated.stability
    card.fsrs_difficulty = updated.difficulty
    if current.state == State.Review and rating == Rating.Again:
        card.fsrs_lapses += 1
    card.repetitions = 0 if rating == Rating.Again else card.repetitions + 1
    card.last_reviewed_at = now
    card.due_at = updated.due
    card.interval_days = (updated.due - now).days
    db.add(card)
