import json
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from app.database import get_session
from app.deps import require_student
from app.llm.prompts import build_tutor_system_prompt
from app.llm.providers import get_effective_llm_config
from app.llm.service import chat_tutor_with_llm
from app.models import ProvinceProfile, Question, Quiz, TutorMessage, User
from app.schemas import TutorAskRequest, TutorMessageOut

router = APIRouter(prefix="/api/tutor", tags=["AI Tutor"])


def _safe_opts(raw: str) -> list[str]:
    try:
        v = json.loads(raw or "[]")
        return v if isinstance(v, list) else []
    except json.JSONDecodeError:
        return []


def _to_out(m: TutorMessage) -> TutorMessageOut:
    return TutorMessageOut(
        id=m.id,  # type: ignore[arg-type]
        question_id=m.question_id,
        role=m.role,
        content=m.content,
        created_at=m.created_at,
    )


@router.get("/history/{question_id}", response_model=list[TutorMessageOut], summary="获取当前学生在某道题下的 AI 导师追问历史")
def get_tutor_history(
    question_id: int,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(TutorMessage)
        .where(TutorMessage.student_id == student.id, TutorMessage.question_id == question_id)
        .order_by(TutorMessage.created_at.asc(), TutorMessage.id.asc())
    ).all()
    return [_to_out(r) for r in rows]


@router.post("/ask", response_model=TutorMessageOut, summary="针对单道数理化题目向 AI 导师发起追问（支持多轮对话与公式解答）")
def ask_ai_tutor(
    body: TutorAskRequest,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    q = session.get(Question, body.question_id)
    if not q:
        raise HTTPException(status_code=404, detail="题目不存在")
    qz = session.get(Quiz, q.quiz_id)
    if not qz or qz.status != "published":
        raise HTTPException(status_code=403, detail="仅支持针对已发布试卷的题目发起 AI 导师追问")
    subject = qz.subject
    prov = session.get(ProvinceProfile, student.province_code)

    cfg = get_effective_llm_config(session, student.id)
    if cfg.source == "unconfigured" and qz:
        cfg = get_effective_llm_config(session, qz.teacher_id)
    if cfg.source == "unconfigured":
        raise HTTPException(
            status_code=400,
            detail="尚未配置大模型 API Key，请先点击左侧“模型设置”接入您的 API（DeepSeek/通义千问/智谱/GPT/Gemini/Ollama）",
        )

    prior = session.exec(
        select(TutorMessage)
        .where(TutorMessage.student_id == student.id, TutorMessage.question_id == body.question_id)
        .order_by(TutorMessage.created_at.asc(), TutorMessage.id.asc())
    ).all()
    history = [{"role": m.role, "content": m.content} for m in prior[-8:]]
    history.append({"role": "user", "content": body.message.strip()})

    sys_prompt = build_tutor_system_prompt(
        subject=subject,
        province=prov,
        stem=q.stem,
        options=_safe_opts(q.options_json),
        correct_answer=q.answer,
        explanation=q.explanation,
        knowledge_point=q.knowledge_point,
        student_wrong_answer=body.student_wrong_answer,
    )

    try:
        reply_text = chat_tutor_with_llm(cfg, sys_prompt, history)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI 导师调用失败：{exc}") from exc

    user_msg = TutorMessage(
        student_id=student.id,
        question_id=body.question_id,
        role="user",
        content=body.message.strip(),
    )
    ai_msg = TutorMessage(
        student_id=student.id,
        question_id=body.question_id,
        role="assistant",
        content=reply_text,
    )
    session.add(user_msg)
    session.add(ai_msg)
    session.commit()
    session.refresh(ai_msg)
    return _to_out(ai_msg)


@router.delete("/history/{question_id}", summary="清空学生在某道题下的 AI 导师追问记录")
def clear_tutor_history(
    question_id: int,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(TutorMessage).where(
            TutorMessage.student_id == student.id,
            TutorMessage.question_id == question_id,
        )
    ).all()
    for r in rows:
        session.delete(r)
    session.commit()
    return {"cleared": len(rows)}
