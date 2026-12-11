import json
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlmodel import Session, select

from app.database import get_session
from app.deps import require_student
from app.models import AsyncTask, Question, Quiz, User, WrongQuestion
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
    stmt = (
        select(WrongQuestion, Question, Quiz)
        .join(Question, WrongQuestion.question_id == Question.id)
        .join(Quiz, Question.quiz_id == Quiz.id)
        .where(WrongQuestion.student_id == student.id)
        .order_by(WrongQuestion.mastered.asc(), WrongQuestion.wrong_count.desc(), WrongQuestion.last_wrong_at.desc())
    )
    if subject:
        stmt = stmt.where(Quiz.subject == subject.strip().lower())
    if mastered is not None:
        stmt = stmt.where(WrongQuestion.mastered == mastered)

    rows = session.exec(stmt).all()
    if knowledge_point and knowledge_point.strip():
        kw = knowledge_point.strip().lower()
        rows = [(w, q, qz) for (w, q, qz) in rows if kw in q.knowledge_point.lower()]

    items = []
    weak_kps: list[str] = []
    for w, q, qz in rows:
        if not w.mastered and q.knowledge_point not in weak_kps:
            weak_kps.append(q.knowledge_point)
        items.append(
            {
                "wrong_id": w.id,
                "question_id": q.id,
                "quiz_id": qz.id,
                "quiz_title": qz.title,
                "subject": qz.subject,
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
    valid_ids = []
    for wid in body.wrong_question_ids:
        wq = session.get(WrongQuestion, wid)
        if wq and wq.student_id == student.id:
            valid_ids.append(wid)
    if not valid_ids:
        raise HTTPException(status_code=400, detail="未找到属于当前学生的有效错题 ID")

    task_id = uuid.uuid4().hex
    payload = {
        "wrong_question_ids": valid_ids,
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
