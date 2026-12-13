import json
from collections import defaultdict
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.models import Question, Quiz, Resource, User
from app.schemas import QuestionStudentOut, QuestionTeacherOut

router = APIRouter(prefix="/api", tags=["Knowledge Bank"])


def _safe_json_list(raw: str) -> list:
    try:
        v = json.loads(raw or "[]")
        return v if isinstance(v, list) else []
    except json.JSONDecodeError:
        return []


def _split_tags(raw: str) -> list[str]:
    return [t.strip() for t in (raw or "").replace("，", ",").split(",") if t.strip()]


@router.get("/knowledge-points", summary="按学科/省份汇总题库与资源中的所有知识点及题量")
def list_knowledge_points(
    subject: Optional[str] = Query(default=None, description="math | physics | chemistry"),
    province_code: Optional[str] = Query(default=None, description="省份代码，匹配该省 + ALL"),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    q_stmt = select(Question, Quiz).join(Quiz, Question.quiz_id == Quiz.id)
    if user.role == "student":
        q_stmt = q_stmt.where(Quiz.status == "published")
    if subject:
        q_stmt = q_stmt.where(Quiz.subject == subject.strip().lower())
    if province_code:
        upper = province_code.strip().upper()
        if upper != "ALL":
            q_stmt = q_stmt.where(Quiz.province_code.in_([upper, "ALL"]))

    pairs = session.exec(q_stmt).all()

    r_stmt = select(Resource)
    if subject:
        r_stmt = r_stmt.where(Resource.subject == subject.strip().lower())
    if province_code:
        upper = province_code.strip().upper()
        if upper != "ALL":
            r_stmt = r_stmt.where(Resource.province_code.in_([upper, "ALL"]))
    resources = session.exec(r_stmt).all()

    grouped: dict[tuple[str, str], dict] = defaultdict(
        lambda: {"question_count": 0, "difficulties": set(), "resource_count": 0}
    )

    for q, qz in pairs:
        kp = (q.knowledge_point or "综合").strip()
        bucket = grouped[(qz.subject, kp)]
        bucket["question_count"] += 1
        bucket["difficulties"].add(q.difficulty)

    for r in resources:
        for tag in _split_tags(r.knowledge_tags):
            bucket = grouped[(r.subject, tag)]
            bucket["resource_count"] += 1

    items = []
    for (sub, kp), info in sorted(grouped.items(), key=lambda x: (x[0][0], -x[1]["question_count"], x[0][1])):
        items.append(
            {
                "subject": sub,
                "knowledge_point": kp,
                "question_count": info["question_count"],
                "difficulties": sorted(info["difficulties"]),
                "resource_count": info["resource_count"],
            }
        )
    return items


@router.get("/questions", summary="按知识点/学科/省份/难度筛选题库（学生视图自动隐藏答案与解析）")
def search_questions(
    subject: Optional[str] = Query(default=None),
    province_code: Optional[str] = Query(default=None),
    knowledge_point: Optional[str] = Query(default=None),
    difficulty: Optional[int] = Query(default=None, ge=1, le=3),
    q_type: Optional[str] = Query(default=None, description="mcq | short"),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    stmt = select(Question, Quiz).join(Quiz, Question.quiz_id == Quiz.id).order_by(Question.id.desc())
    if user.role == "student":
        stmt = stmt.where(Quiz.status == "published")
    if subject:
        stmt = stmt.where(Quiz.subject == subject.strip().lower())
    if province_code:
        upper = province_code.strip().upper()
        if upper != "ALL":
            stmt = stmt.where(Quiz.province_code.in_([upper, "ALL"]))
    if difficulty is not None:
        stmt = stmt.where(Question.difficulty == difficulty)
    if q_type:
        stmt = stmt.where(Question.q_type == q_type.strip().lower())

    pairs = session.exec(stmt).all()
    if knowledge_point and knowledge_point.strip():
        kw = knowledge_point.strip().lower()
        pairs = [(q, qz) for (q, qz) in pairs if kw in (q.knowledge_point or "").lower()]

    results = []
    for q, qz in pairs:
        base = QuestionStudentOut(
            id=q.id,  # type: ignore[arg-type]
            quiz_id=q.quiz_id,
            q_type=q.q_type,
            stem=q.stem,
            options=_safe_json_list(q.options_json),
            knowledge_point=q.knowledge_point,
            difficulty=q.difficulty,
            max_score=q.max_score,
        )
        if user.role == "teacher":
            item = QuestionTeacherOut(
                **base.model_dump(),
                answer=q.answer,
                rubric=_safe_json_list(q.rubric_json),
                explanation=q.explanation,
                source_wrong_id=q.source_wrong_id,
            ).model_dump()
        else:
            item = base.model_dump()
        item["subject"] = qz.subject
        item["province_code"] = qz.province_code
        item["quiz_title"] = qz.title
        results.append(item)
    return results
