"""
Evidence-Driven Spaced Repetition Flashcards API (`/api/flashcards`) — Orrery v4 P2 Retention Loop.

Clean-room SM-2 algorithm (`rating`: 1=Again, 2=Hard, 3=Good, 4=Easy):
  - `POST /api/flashcards/sync`: converts earned personal Knowledge Graph nodes (`ExtractedConceptNode`)
    and POE-T `LearningEvidence` into active-recall flashcards (idempotent via `source_node_slug`).
  - `GET  /api/flashcards/due`: lists cards due now + all cards summary & daily stats.
  - `POST /api/flashcards`: create a custom flashcard.
  - `POST /api/flashcards/{card_id}/review`: applies SM-2 scheduling and updates linked Knowledge Graph mastery.
  - `DELETE /api/flashcards/{card_id}`: remove a card.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.models import ExtractedConceptNode, Flashcard, LearningEvidence, LearningSession, User, utc_now

router = APIRouter(prefix="/api/flashcards", tags=["Orrery Evidence Spaced-Repetition Flashcards"])


class FlashcardCreateRequest(BaseModel):
    subject: Literal["math", "physics", "chemistry"] = "math"
    front_md: str = Field(min_length=2, max_length=800)
    back_md: str = Field(min_length=2, max_length=2000)
    hint_md: str = Field(default="", max_length=400)
    source_node_slug: str = Field(default="", max_length=96)
    source_session_id: Optional[int] = None


class FlashcardReviewRequest(BaseModel):
    rating: Literal[1, 2, 3, 4]  # 1=重来(Again), 2=困难(Hard), 3=良好(Good), 4=轻松(Easy)


def apply_sm2_schedule(
    *,
    ease_factor: float,
    interval_days: int,
    repetitions: int,
    rating: int,
    now: Optional[datetime] = None,
) -> tuple[float, int, int, datetime]:
    """
    Pure SM-2 spaced repetition calculation.
    Maps rating 1..4 -> quality q in {1, 3, 4, 5}.
    Returns `(next_ease, next_interval_days, next_repetitions, next_due_at)`.
    """
    ts = now or utc_now()
    q_map = {1: 1, 2: 3, 3: 4, 4: 5}
    q = q_map.get(rating, 4)

    ef = ease_factor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    ef = round(max(1.3, min(3.0, ef)), 3)

    if rating == 1:
        # Lapse: review again in 10 minutes
        return ef, 0, 0, ts + timedelta(minutes=10)

    next_reps = repetitions + 1
    if next_reps == 1:
        next_interval = 1 if rating <= 3 else 3
    elif next_reps == 2:
        next_interval = 3 if rating == 2 else (6 if rating == 3 else 8)
    else:
        mult = 0.8 if rating == 2 else (1.0 if rating == 3 else 1.3)
        next_interval = max(1, int(round(max(1, interval_days) * ef * mult)))

    return ef, next_interval, next_reps, ts + timedelta(days=next_interval)


def _serialize_card(c: Flashcard, now: datetime) -> dict:
    return {
        "id": c.id,
        "subject": c.subject,
        "front_md": c.front_md,
        "back_md": c.back_md,
        "hint_md": c.hint_md,
        "source_node_slug": c.source_node_slug,
        "source_session_id": c.source_session_id,
        "ease_factor": c.ease_factor,
        "interval_days": c.interval_days,
        "repetitions": c.repetitions,
        "due_at": c.due_at.isoformat(),
        "is_due": c.due_at <= now,
        "last_reviewed_at": c.last_reviewed_at.isoformat() if c.last_reviewed_at else None,
        "created_at": c.created_at.isoformat(),
    }


@router.post("/sync", summary="从个人知识星图节点与 POE-T 证据自动同步间隔复习卡片")
def sync_flashcards_from_graph(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    nodes = db.exec(
        select(ExtractedConceptNode)
        .where(ExtractedConceptNode.user_id == user.id)
        .order_by(ExtractedConceptNode.created_at.desc())
    ).all()
    existing_slugs = {
        c.source_node_slug
        for c in db.exec(select(Flashcard).where(Flashcard.user_id == user.id)).all()
        if c.source_node_slug
    }

    added = 0
    now = utc_now()
    for n in nodes:
        if n.slug in existing_slugs:
            continue
        session_id: Optional[int] = None
        if n.source_ref.startswith("session:"):
            try:
                session_id = int(n.source_ref.split("session:", 1)[1].split("#", 1)[0])
            except ValueError:
                session_id = None

        front = f"请用自己的话复述核心原理：**{n.title}**，并说明其适用边界或关键临界条件。"
        back = n.statement.strip() or f"核心命题：**{n.title}**（归属专题：{n.cluster_label or n.subject}）。"
        hint = f"专题：{n.cluster_label or n.subject} · 当前掌握状态：{n.mastery}"

        db.add(
            Flashcard(
                user_id=user.id,
                subject=n.subject if n.subject in {"math", "physics", "chemistry"} else "physics",
                front_md=front[:800],
                back_md=back[:2000],
                hint_md=hint[:400],
                source_node_slug=n.slug,
                source_session_id=session_id,
                due_at=now,
            )
        )
        existing_slugs.add(n.slug)
        added += 1

    # Also synthesize cards from verified POE-T transfer/explain evidence not yet covered
    ev_rows = db.exec(
        select(LearningEvidence)
        .where(LearningEvidence.user_id == user.id, LearningEvidence.stage.in_(["explain", "transfer"]))
        .order_by(LearningEvidence.created_at.desc())
    ).all()
    for ev in ev_rows[:25]:
        ev_slug = f"poet-{ev.session_id}-{ev.node_id}-{ev.stage}"[:96]
        if ev_slug in existing_slugs or not ev.prompt_text.strip():
            continue
        ls = db.get(LearningSession, ev.session_id)
        subj = ls.subject if ls and ls.subject in {"math", "physics", "chemistry"} else "physics"
        db.add(
            Flashcard(
                user_id=user.id,
                subject=subj,
                front_md=ev.prompt_text[:800],
                back_md=(
                    f"你在课堂「{ls.title if ls else ev.session_id}」中的回答记录：\n\n"
                    f"> {ev.learner_response[:1200]}\n\n"
                    f"验证状态：{'✓ 已通过迁移检验' if ev.is_verified else '待再次口述巩固'}"
                )[:2000],
                hint_md=f"POE-T 证据阶段：{ev.stage}",
                source_node_slug=ev_slug,
                source_session_id=ev.session_id,
                due_at=now,
            )
        )
        existing_slugs.add(ev_slug)
        added += 1

    if added:
        db.commit()

    total = len(db.exec(select(Flashcard).where(Flashcard.user_id == user.id)).all())
    return {"added": added, "total": total}


@router.get("/due", summary="获取今日待复习卡片队列与掌握统计")
def list_due_flashcards(
    subject: Optional[str] = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    now = utc_now()
    q = select(Flashcard).where(Flashcard.user_id == user.id)
    if subject in {"math", "physics", "chemistry"}:
        q = q.where(Flashcard.subject == subject)
    all_cards = db.exec(q.order_by(Flashcard.due_at.asc(), Flashcard.id.asc())).all()

    due_cards = [c for c in all_cards if c.due_at <= now]
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    reviewed_today = sum(1 for c in all_cards if c.last_reviewed_at and c.last_reviewed_at >= today_start)
    mastered = sum(1 for c in all_cards if c.repetitions >= 2 and c.interval_days >= 3)

    return {
        "due": [_serialize_card(c, now) for c in due_cards],
        "all_cards": [_serialize_card(c, now) for c in all_cards[:100]],
        "stats": {
            "due_count": len(due_cards),
            "total_count": len(all_cards),
            "reviewed_today": reviewed_today,
            "mastered_count": mastered,
        },
    }


@router.post("", status_code=status.HTTP_201_CREATED, summary="手动创建一张复习卡片")
def create_flashcard(
    body: FlashcardCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    now = utc_now()
    card = Flashcard(
        user_id=user.id,
        subject=body.subject,
        front_md=body.front_md.strip(),
        back_md=body.back_md.strip(),
        hint_md=body.hint_md.strip(),
        source_node_slug=body.source_node_slug.strip(),
        source_session_id=body.source_session_id,
        due_at=now,
    )
    db.add(card)
    db.commit()
    db.refresh(card)
    return _serialize_card(card, now)


@router.post("/{card_id}/review", summary="提交 SM-2 记忆反馈并更新下次复习时间与星图状态")
def review_flashcard(
    card_id: int,
    body: FlashcardReviewRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    card = db.get(Flashcard, card_id)
    if not card or card.user_id != user.id:
        raise HTTPException(status_code=404, detail="复习卡片不存在")

    now = utc_now()
    ef, iv, reps, next_due = apply_sm2_schedule(
        ease_factor=card.ease_factor,
        interval_days=card.interval_days,
        repetitions=card.repetitions,
        rating=body.rating,
        now=now,
    )
    card.ease_factor = ef
    card.interval_days = iv
    card.repetitions = reps
    card.due_at = next_due
    card.last_reviewed_at = now
    db.add(card)

    # Sync mastery reinforcement back to personal Knowledge Graph node if linked
    if card.source_node_slug:
        node = db.exec(
            select(ExtractedConceptNode).where(
                ExtractedConceptNode.user_id == user.id,
                ExtractedConceptNode.slug == card.source_node_slug,
            )
        ).first()
        if node:
            if body.rating == 1:
                node.mastery = "learning"
            elif reps >= 2 and body.rating >= 3:
                node.mastery = "mastered"
            db.add(node)

    db.commit()
    db.refresh(card)
    return _serialize_card(card, now)


@router.delete("/{card_id}", summary="删除复习卡片")
def delete_flashcard(
    card_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_session),
):
    card = db.get(Flashcard, card_id)
    if not card or card.user_id != user.id:
        raise HTTPException(status_code=404, detail="复习卡片不存在")
    db.delete(card)
    db.commit()
    return {"deleted": True, "id": card_id}
