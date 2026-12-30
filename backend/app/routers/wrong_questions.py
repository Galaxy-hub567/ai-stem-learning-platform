import json
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlmodel import Session, select

from app.database import get_session
from app.deps import require_student
from app.models import AsyncTask, LearningEvent, User, WrongQuestion, utc_now
from app.services.assessment_stats import wrong_entries
from app.personal_schemas import WrongAttemptRequest, WrongAttemptOut
from app.services.personal_service import memory_out, propose
from app.services.personal_vault_service import lock_user
from app.schemas import RemediationRequest, WrongMasteredToggle
from app.services.stats_report import match_recommended_resources

router = APIRouter(prefix="/api/wrong-questions", tags=["Wrong Questions & Remediation"])


def _safe_json_list(raw: str) -> list:
    try:
        v = json.loads(raw or "[]")
        return v if isinstance(v, list) else []
    except json.JSONDecodeError:
        return []


@router.get("/my", summary="查询学生个人错题本 + 自动推荐同知识点博客/视频资料")
def list_my_wrong_questions(
    subject: Optional[str] = Query(default=None),
    knowledge_point: Optional[str] = Query(default=None),
    mastered: Optional[bool] = Query(default=None),
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    subject = subject.strip().lower() if subject else None
    rows = wrong_entries(
        session, student.id, subject=subject, mastered=mastered, pending_first=True,
    )
    kw = (knowledge_point or "").strip().lower()

    items = []
    weak_kps: list[str] = []
    for row in rows:
        w, q, qz = row.wrong, row.question, row.quiz
        if kw and kw not in q.knowledge_point.lower():
            continue
        if not w.mastered and q.knowledge_point not in weak_kps:
            weak_kps.append(q.knowledge_point)
        items.append(
            {
                "wrong_id": w.id,
                "question_id": q.id,
                "quiz_id": qz.id,
                "quiz_title": qz.title,
                "subject": row.subject,
                "source_answer_id": row.answer.id if row.answer else None,
                "original_answer": row.answer.student_answer if row.answer else None,
                "province_code": qz.province_code,
                "q_type": q.q_type,
                "stem": q.stem,
                "options": _safe_json_list(q.options_json),
                "answer": q.answer,
                "explanation": q.explanation,
                "knowledge_point": q.knowledge_point,
                "difficulty": q.difficulty,
                "wrong_count": w.wrong_count,
                "mastered": w.mastered,
                "last_wrong_at": w.last_wrong_at,
            }
        )

    recommended = match_recommended_resources(
        session,
        weak_knowledge_points=weak_kps,
        province_code=student.province_code,
        subject=subject,
    )
    return {
        "total": len(items),
        "items": items,
        "recommended_resources": recommended,
    }


@router.patch("/{wrong_id}/mastered", summary="手动标记错题已掌握/未掌握")
def toggle_wrong_mastered(
    wrong_id: int,
    body: WrongMasteredToggle,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    wq = session.get(WrongQuestion, wrong_id)
    if not wq or wq.student_id != student.id:
        raise HTTPException(status_code=404, detail="错题记录不存在")
    wq.mastered = body.mastered
    session.add(wq)
    session.commit()
    return {"wrong_id": wq.id, "mastered": wq.mastered}


@router.post(
    "/remediate",
    status_code=status.HTTP_202_ACCEPTED,
    summary="根据错题异步生成同知识点变式新题（HTTP 202 + task_id）",
)
def remediate_wrong_questions(
    body: RemediationRequest,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    rows = wrong_entries(session, student.id, wrong_ids=body.wrong_question_ids)
    sources = {str(row.wrong.id): row.answer.id if row.answer else None for row in rows}
    valid_ids = [wid for wid in dict.fromkeys(body.wrong_question_ids) if str(wid) in sources]
    if not valid_ids:
        raise HTTPException(status_code=400, detail="未找到属于当前学生的有效错题 ID")
    if len({row.subject for row in rows}) > 1:
        raise HTTPException(status_code=400, detail="请选择同一学科的错题生成巩固卷")

    task_id = uuid.uuid4().hex
    payload = {
        "wrong_question_ids": valid_ids,
        "source_answer_ids": sources,
        "province_code": (body.province_code or student.province_code).upper(),
    }
    session.add(
        AsyncTask(
            id=task_id,
            user_id=student.id,
            task_type="remediate_wrong",
            status="queued",
            payload_json=json.dumps(payload, ensure_ascii=False),
        )
    )
    session.commit()
    return {
        "task_id": task_id,
        "status": "queued",
        "message": "错题变式巩固任务已提交后台队列，请轮询 /api/tasks/{task_id}",
    }


@router.post("/{wrong_id}/attempts", response_model=WrongAttemptOut)
def attempt(wrong_id: int, body: WrongAttemptRequest, student: User = Depends(require_student),
            session: Session = Depends(get_session)):
    uid = student.id
    lock_user(session, uid)
    rows = wrong_entries(session, uid, wrong_ids=[wrong_id])
    if not rows:
        raise HTTPException(404, "错题记录不存在")
    row = rows[0]
    wrong, q = row.wrong, row.question
    if not body.selected_answer.strip() and not body.revealed_before_submit:
        raise HTTPException(422, "请先提交答案")
    source_key = f"{wrong_id}:{body.client_request_id or uuid.uuid4().hex}"
    stmt = select(LearningEvent).where(
        LearningEvent.user_id == uid, LearningEvent.wrong_id == wrong_id,
        LearningEvent.event_type == "wrong_attempt",
    )
    event = session.exec(stmt.where(LearningEvent.source_key == source_key)).first()
    candidate = None
    if not event:
        if "source_answer_id" in body.model_fields_set and body.source_answer_id != (
            row.answer.id if row.answer else None
        ):
            raise HTTPException(409, "这道题有了新的错答记录，已暂停本次计分。请重新核对题目。")
        verified = q.q_type == "mcq" and bool(q.answer.strip())
        mark = body.is_correct
        if verified:
            def normalize(value):
                return value.strip().upper().strip("（(）).．、:：")
            mark = normalize(body.selected_answer) == normalize(q.answer)
        event = LearningEvent(
            user_id=uid, event_type="wrong_attempt", source_type="wrong_redo", source_key=source_key,
            subject=row.subject, concept_key=q.knowledge_point, wrong_id=wrong_id, question_id=q.id,
            is_correct=None if body.revealed_before_submit else mark, duration_seconds=body.elapsed_seconds,
            verification_kind="revealed" if body.revealed_before_submit else ("objective" if verified else "self_report"),
            payload_json=body.model_dump_json(),
        )
        session.add(event)
        if event.is_correct is False:
            wrong.mastered = False
            wrong.wrong_count += 1
            wrong.last_wrong_at = utc_now()
            candidate = propose(
                session, uid, key=f"wrong:{row.subject}:{q.knowledge_point}", subject=row.subject,
                concept=q.knowledge_point, kind="misconception",
                content=f"重做「{q.knowledge_point}」时再次出错。下次先检查题设条件，再独立作答。",
                refs=[dict(kind="wrong", id=str(wrong_id), label=q.knowledge_point),
                      dict(kind="event", id=event.id, label="独立重做记录")],
            )
        session.commit()
    valid = session.exec(stmt.where(LearningEvent.is_correct.is_not(None)).order_by(
        LearningEvent.occurred_at.desc(),
    )).all()
    recent = valid[:10]
    return dict(event_id=event.id, wrong_id=wrong_id, is_correct=event.is_correct is True,
                valid_attempt_count=len(valid), recent_correct_count=sum(e.is_correct for e in recent),
                recent_wrong_count=sum(not e.is_correct for e in recent), mastered=wrong.mastered,
                suggest_mastered=not wrong.mastered and len(recent) >= 2 and all(e.is_correct for e in recent[:2]),
                memory_candidate=memory_out(candidate) if candidate else None)
