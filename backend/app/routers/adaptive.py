import json
import uuid
from fastapi import APIRouter, Depends, HTTPException, status
from sqlmodel import Session

from app.database import get_session
from app.deps import require_student
from app.models import AsyncTask, ProvinceProfile, Question, Quiz, User
from app.schemas import AdaptiveAnswerRequest, AdaptiveStartRequest, AdaptiveTopupRequest, QuestionStudentOut
from app.services.adaptive import compute_next_difficulty, pick_adaptive_question
from app.services.grading import grade_mcq_answer, record_wrong_or_master

router = APIRouter(prefix="/api/adaptive", tags=["Adaptive Quiz"])


def _q_student(q: Question) -> dict:
    try:
        opts = json.loads(q.options_json or "[]")
    except json.JSONDecodeError:
        opts = []
    return QuestionStudentOut(
        id=q.id,  # type: ignore[arg-type]
        quiz_id=q.quiz_id,
        q_type=q.q_type,
        stem=q.stem,
        options=opts,
        knowledge_point=q.knowledge_point,
        difficulty=q.difficulty,
        max_score=q.max_score,
    ).model_dump()


@router.post("/start", summary="启动自适应刷题（按省份与学科抽取初始难度题目）")
def start_adaptive(
    body: AdaptiveStartRequest,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    prov = (body.province_code or student.province_code).upper()
    q = pick_adaptive_question(
        session,
        subject=body.subject,
        province_code=prov,
        target_difficulty=body.initial_difficulty,
        exclude_question_ids=[],
    )
    if not q:
        sub_cn = {"math": "数学", "physics": "物理", "chemistry": "化学"}.get(body.subject, body.subject)
        raise HTTPException(
            status_code=404,
            detail=f"当前学科（{sub_cn}）暂无已发布的选择题，可先点击「AI 补充同难度新题」即时生成",
        )
    return {
        "subject": body.subject,
        "province_code": prov,
        "current_difficulty": q.difficulty,
        "trajectory": [q.difficulty],
        "answered_question_ids": [],
        "question": _q_student(q),
    }


@router.post("/answer", summary="提交当前自适应题答案，自动判分并按正误动态升降下一题难度（1~3级）")
def answer_adaptive_and_next(
    body: AdaptiveAnswerRequest,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    q = session.get(Question, body.question_id)
    if not q or q.q_type != "mcq":
        raise HTTPException(status_code=404, detail="题目不存在或非选择题")
    qz = session.get(Quiz, q.quiz_id)
    if not qz:
        raise HTTPException(status_code=404, detail="所属试卷不存在")
    if qz.status != "published":
        raise HTTPException(status_code=403, detail="该题目所属试卷尚未发布，无法作答")

    is_correct, score, feedback = grade_mcq_answer(q, body.student_answer)
    record_wrong_or_master(session, student_id=student.id, question=q, is_correct=is_correct)
    session.commit()

    next_diff = compute_next_difficulty(body.current_difficulty, is_correct)
    answered_ids = list(dict.fromkeys([*body.answered_question_ids, body.question_id]))
    trajectory = [*body.trajectory] if body.trajectory else [body.current_difficulty]

    prov = (body.province_code or student.province_code).upper()
    next_q = pick_adaptive_question(
        session,
        subject=body.subject,
        province_code=prov,
        target_difficulty=next_diff,
        exclude_question_ids=answered_ids,
    )

    if next_q:
        trajectory.append(next_q.difficulty)

    return {
        "graded": {
            "question_id": q.id,
            "is_correct": is_correct,
            "score": score,
            "correct_answer": q.answer,
            "explanation": q.explanation,
            "feedback": feedback,
            "knowledge_point": q.knowledge_point,
        },
        "target_next_difficulty": next_diff,
        "trajectory": trajectory,
        "answered_question_ids": answered_ids,
        "pool_exhausted": next_q is None,
        "next_question": _q_student(next_q) if next_q else None,
    }


@router.post(
    "/topup",
    status_code=status.HTTP_202_ACCEPTED,
    summary="自适应题库不足时异步调用大模型补充指定难度新题（HTTP 202 + task_id）",
)
def trigger_adaptive_topup(
    body: AdaptiveTopupRequest,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    prov = (body.province_code or student.province_code).upper()
    if not session.get(ProvinceProfile, prov):
        raise HTTPException(status_code=400, detail=f"无效省份代码：{prov}")

    task_id = uuid.uuid4().hex
    payload = {
        "subject": body.subject,
        "province_code": prov,
        "target_difficulty": body.target_difficulty,
        "count": body.count,
        "knowledge_focus": body.knowledge_focus.strip(),
    }
    session.add(
        AsyncTask(
            id=task_id,
            user_id=student.id,
            task_type="adaptive_topup",
            status="queued",
            payload_json=json.dumps(payload, ensure_ascii=False),
        )
    )
    session.commit()
    return {
        "task_id": task_id,
        "status": "queued",
        "message": f"已提交 Level {body.target_difficulty} 自适应补题任务，请轮询 /api/tasks/{{task_id}}",
    }
