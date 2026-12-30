import json
import uuid
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_
from sqlmodel import Session, select, update

from app.database import get_session
from app.deps import get_current_user, require_teacher
from app.llm.prompts import build_quiz_generation_prompts
from app.llm.providers import format_user_llm_error
from app.llm.validator import validate_generated_questions
from app.services.grading import compute_submission_status, recalculate_submission_total
from app.models import (
    Answer,
    AsyncTask,
    CurriculumChapter,
    ProvinceProfile,
    Question,
    Quiz,
    Resource,
    Submission,
    TutorMessage,
    User,
    WrongQuestion,
)
from app.schemas import (
    QuestionCreate,
    QuestionStudentOut,
    QuestionTeacherOut,
    QuestionUpdate,
    QuizCreate,
    QuizDetailOut,
    QuizGenerateRequest,
    QuizImportBulkRequest,
    QuizImportJsonRequest,
    QuizSummaryOut,
    QuizUpdate,
)
from app.services.importers import CSV_TEMPLATE, MARKDOWN_TEMPLATE, parse_bulk_csv, parse_bulk_markdown
from app.services.quiz_version import advance_quiz_version, lock_quiz, quiz_version

router = APIRouter(prefix="/api/quizzes", tags=["Quizzes"])


def _safe_json_list(raw: str) -> list:
    try:
        val = json.loads(raw or "[]")
        return val if isinstance(val, list) else []
    except json.JSONDecodeError:
        return []


def _q_to_student(q: Question) -> QuestionStudentOut:
    return QuestionStudentOut(
        id=q.id,  # type: ignore[arg-type]
        quiz_id=q.quiz_id,
        q_type=q.q_type,
        stem=q.stem,
        options=_safe_json_list(q.options_json),
        knowledge_point=q.knowledge_point,
        difficulty=q.difficulty,
        max_score=q.max_score,
    )


def _q_to_teacher(q: Question) -> QuestionTeacherOut:
    base = _q_to_student(q)
    return QuestionTeacherOut(
        **base.model_dump(),
        answer=q.answer,
        rubric=_safe_json_list(q.rubric_json),
        explanation=q.explanation,
        source_wrong_id=q.source_wrong_id,
    )


def _quiz_to_summary(session: Session, qz: Quiz) -> QuizSummaryOut:
    q_count = session.exec(select(func.count()).where(Question.quiz_id == qz.id)).one()
    sub_count = session.exec(select(func.count()).where(Submission.quiz_id == qz.id)).one()
    return _summary_with_counts(qz, q_count, sub_count)


def _summary_with_counts(qz: Quiz, q_count: int, sub_count: int) -> QuizSummaryOut:
    return QuizSummaryOut(
        id=qz.id,  # type: ignore[arg-type]
        teacher_id=qz.teacher_id,
        resource_id=qz.resource_id,
        chapter_id=qz.chapter_id,
        title=qz.title,
        subject=qz.subject,
        province_code=qz.province_code,
        grade_hint=qz.grade_hint,
        source_origin=qz.source_origin,
        status=qz.status,
        question_count=q_count,
        submission_count=sub_count,
        created_at=qz.created_at,
        updated_at=qz.updated_at,
    )


def _assert_province(session: Session, code: str) -> str:
    upper = code.strip().upper()
    if not session.get(ProvinceProfile, upper):
        raise HTTPException(status_code=400, detail=f"无效省份代码：{code}")
    return upper


def _assert_resource(session: Session, resource_id: Optional[int]) -> None:
    if resource_id is not None and not session.get(Resource, resource_id):
        raise HTTPException(status_code=404, detail=f"关联的教学资料不存在：{resource_id}")


def _assert_chapter(session: Session, chapter_id: Optional[int]) -> None:
    if chapter_id is not None and not session.get(CurriculumChapter, chapter_id):
        raise HTTPException(status_code=404, detail=f"关联的教材章节不存在：{chapter_id}")


@router.post(
    "/generate",
    status_code=status.HTTP_202_ACCEPTED,
    summary="教师发起 AI 异步出题任务（立即返回 HTTP 202 + task_id）",
)
def generate_quiz_async(
    body: QuizGenerateRequest,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    if body.mcq_count + body.short_count < 1:
        raise HTTPException(status_code=400, detail="选择题和简答题总题数至少为 1 题")
    prov = _assert_province(session, body.province_code)

    if body.resource_id is not None:
        res_row = session.get(Resource, body.resource_id)
        if not res_row or not res_row.extracted_text:
            raise HTTPException(status_code=400, detail="所选学习资源不存在或不含可用文本（外链资源不可直接出题）")
    elif len(body.topic_text.strip()) < 15:
        raise HTTPException(status_code=400, detail="请指定已有学习资料，或输入至少 15 字的课程主题/文本内容")

    task_id = uuid.uuid4().hex
    payload = body.model_dump()
    payload["province_code"] = prov
    task = AsyncTask(
        id=task_id,
        user_id=teacher.id,
        task_type="generate_quiz",
        status="queued",
        payload_json=json.dumps(payload, ensure_ascii=False),
    )
    session.add(task)
    session.commit()
    return {
        "task_id": task_id,
        "status": "queued",
        "message": "出题任务已加入后台队列，请轮询 /api/tasks/{task_id} 获取进度",
    }


@router.post(
    "/build-prompt",
    summary="生成标准出题 Prompt（供网页版 ChatGPT Plus / Gemini 会员复制使用）",
)
def build_external_prompt(
    body: QuizGenerateRequest,
    _teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov_code = _assert_province(session, body.province_code)
    province = session.get(ProvinceProfile, prov_code)
    material_text = body.topic_text
    if body.resource_id is not None:
        res_row = session.get(Resource, body.resource_id)
        if not res_row or not res_row.extracted_text:
            raise HTTPException(status_code=400, detail="所选学习资源不存在或无文本")
        material_text = res_row.extracted_text
    if len(material_text.strip()) < 15:
        raise HTTPException(status_code=400, detail="请提供学习资料或至少 15 字的主题文本")

    sys_p, user_p = build_quiz_generation_prompts(
        subject=body.subject,
        material_text=material_text,
        province=province,
        mcq_count=body.mcq_count,
        short_count=body.short_count,
        difficulty=body.difficulty,
        knowledge_focus=body.knowledge_focus,
        prompt_version=body.prompt_version,
    )
    combined = f"{sys_p}\n\n{user_p}"
    return {
        "system_prompt": sys_p,
        "user_prompt": user_p,
        "combined_prompt": combined,
        "hint": "复制 combined_prompt 到网页版模型生成后，将输出的 JSON 粘贴到 /api/quizzes/import-json 即可自动校验入库。",
    }


@router.post(
    "/import-json",
    status_code=status.HTTP_201_CREATED,
    summary="校验并导入外部大模型生成的题目 JSON（自动清洗数理化 LaTeX 反斜杠）",
)
def import_quiz_json(
    body: QuizImportJsonRequest,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov = _assert_province(session, body.province_code)
    _assert_resource(session, body.resource_id)
    try:
        generated = validate_generated_questions(body.raw_json_text)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=format_user_llm_error(exc, "题目 JSON 校验未通过，请确认格式符合模板要求且所有括号引号完整"),
        ) from exc

    quiz = Quiz(
        teacher_id=teacher.id,
        resource_id=body.resource_id,
        title=body.title.strip(),
        subject=body.subject,
        province_code=prov,
        status="draft",
    )
    session.add(quiz)
    session.flush()

    for gq in generated:
        session.add(
            Question(
                quiz_id=quiz.id,  # type: ignore[arg-type]
                q_type=gq.q_type,
                stem=gq.stem,
                options_json=json.dumps(gq.options, ensure_ascii=False),
                answer=gq.answer,
                rubric_json=json.dumps([r.model_dump() for r in gq.rubric], ensure_ascii=False),
                explanation=gq.explanation,
                knowledge_point=gq.knowledge_point,
                difficulty=gq.difficulty,
                max_score=gq.max_score,
            )
        )
    session.commit()
    session.refresh(quiz)
    return _quiz_to_summary(session, quiz)


@router.get("/import-template", summary="下载成套试卷批量导入标准模板（CSV 或 Markdown）")
def download_import_template(
    fmt: Literal["csv", "markdown"] = Query(default="markdown", alias="format"),
):
    if fmt == "csv":
        return Response(
            content=CSV_TEMPLATE.encode("utf-8-sig"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": "attachment; filename=quiz_bulk_template.csv"},
        )
    return Response(
        content=MARKDOWN_TEMPLATE.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=quiz_bulk_template.md"},
    )


@router.post(
    "/import-bulk",
    response_model=QuizSummaryOut,
    status_code=status.HTTP_201_CREATED,
    summary="批量解析导入成套试卷（支持 CSV 题库表与 Markdown 整卷格式）",
)
def import_quiz_bulk(
    body: QuizImportBulkRequest,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov = _assert_province(session, body.province_code)
    _assert_chapter(session, body.chapter_id)
    parsed_questions = (
        parse_bulk_csv(body.content) if body.format == "csv" else parse_bulk_markdown(body.content)
    )
    quiz = Quiz(
        teacher_id=teacher.id,
        chapter_id=body.chapter_id,
        title=body.title.strip(),
        subject=body.subject,
        province_code=prov,
        grade_hint=body.grade_hint,
        source_origin=body.source_origin.strip() or f"批量导入（{body.format.upper()}）",
        status="published" if body.publish_immediately else "draft",
    )
    session.add(quiz)
    session.flush()

    for gq in parsed_questions:
        session.add(
            Question(
                quiz_id=quiz.id,  # type: ignore[arg-type]
                q_type=gq.q_type,
                stem=gq.stem,
                options_json=json.dumps(gq.options, ensure_ascii=False),
                answer=gq.answer,
                rubric_json=json.dumps([r.model_dump() for r in gq.rubric], ensure_ascii=False),
                explanation=gq.explanation,
                knowledge_point=gq.knowledge_point,
                difficulty=gq.difficulty,
                max_score=gq.max_score,
            )
        )
    session.commit()
    session.refresh(quiz)
    return _quiz_to_summary(session, quiz)


@router.post("", response_model=QuizSummaryOut, status_code=status.HTTP_201_CREATED, summary="教师手工创建试卷")
def create_quiz(
    body: QuizCreate,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov = _assert_province(session, body.province_code)
    _assert_resource(session, body.resource_id)
    qz = Quiz(
        teacher_id=teacher.id,
        resource_id=body.resource_id,
        title=body.title.strip(),
        subject=body.subject,
        province_code=prov,
        status=body.status,
    )
    session.add(qz)
    session.flush()

    for q in body.questions:
        session.add(
            Question(
                quiz_id=qz.id,  # type: ignore[arg-type]
                q_type=q.q_type,
                stem=q.stem.strip(),
                options_json=json.dumps(q.options, ensure_ascii=False),
                answer=q.answer.strip(),
                rubric_json=json.dumps([r.model_dump() for r in q.rubric], ensure_ascii=False),
                explanation=q.explanation.strip(),
                knowledge_point=q.knowledge_point.strip(),
                difficulty=q.difficulty,
                max_score=q.max_score,
            )
        )
    session.commit()
    session.refresh(qz)
    return _quiz_to_summary(session, qz)


@router.get("", response_model=list[QuizSummaryOut], summary="获取试卷列表（学生仅见已发布试卷）")
def list_quizzes(
    subject: Optional[str] = Query(default=None),
    province_code: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    stmt = _quiz_list_query(user, subject, province_code, status_filter)
    return [_summary_with_counts(quiz, questions, submissions) for quiz, questions, submissions in session.exec(stmt)]


def _quiz_list_query(user: User, subject: str | None, province_code: str | None, status_filter: str | None):
    # Independent indexed counts keep both totals correct even when both child tables have many rows.
    question_count = select(func.count()).where(Question.quiz_id == Quiz.id).correlate(Quiz).scalar_subquery()
    submission_count = select(func.count()).where(Submission.quiz_id == Quiz.id).correlate(Quiz).scalar_subquery()
    stmt = select(Quiz, question_count, submission_count).order_by(Quiz.updated_at.desc(), Quiz.id.desc())
    if user.role == "student":
        stmt = stmt.where(Quiz.status == "published")
    else:
        stmt = stmt.where(Quiz.teacher_id == user.id)
        if status_filter:
            stmt = stmt.where(Quiz.status == status_filter)

    if subject:
        stmt = stmt.where(Quiz.subject == subject.strip().lower())
    if province_code:
        upper = province_code.strip().upper()
        if upper != "ALL":
            stmt = stmt.where(Quiz.province_code.in_([upper, "ALL"]))

    return stmt


@router.get("/teacher/page", summary="试卷工坊按关键词检索并分页")
def teacher_quiz_page(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    q: str = Query("", max_length=200),
    subject: str | None = None,
    province_code: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    stmt = _quiz_list_query(teacher, subject, province_code, status_filter)
    term = q.strip()
    if term:
        # Treat "%" and "_" in imported titles as literal characters.
        province = select(ProvinceProfile.code).where(ProvinceProfile.name.icontains(term, autoescape=True))
        stmt = stmt.where(or_(
            Quiz.title.icontains(term, autoescape=True),
            Quiz.grade_hint.icontains(term, autoescape=True),
            Quiz.source_origin.icontains(term, autoescape=True),
            Quiz.province_code.in_(province),
            Quiz.province_code == "ALL" if term in "全国通用" else False,
        ))
    # Count only matching quizzes, never the rows of the two child tables.
    ids = stmt.with_only_columns(Quiz.id).order_by(None).subquery()
    total = session.exec(select(func.count()).select_from(ids)).one()
    page = min(page, max(1, (total + page_size - 1) // page_size))
    rows = session.exec(stmt.offset((page - 1) * page_size).limit(page_size))
    return {
        "items": [_summary_with_counts(quiz, questions, submissions) for quiz, questions, submissions in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/{quiz_id}", response_model=QuizDetailOut, summary="获取试卷及题目详情（学生视图自动隐藏答案与解析）")
def get_quiz_detail(
    quiz_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    # One statement keeps the version and visible questions on the same
    # snapshot even if an edit commits while this response is being built.
    rows = session.exec(
        select(Quiz, Question)
        .outerjoin(Question, Question.quiz_id == Quiz.id)
        .where(Quiz.id == quiz_id)
        .order_by(Question.id)
        .execution_options(populate_existing=True)
    ).all()
    if not rows:
        raise HTTPException(status_code=404, detail="试卷不存在")
    qz = rows[0][0]
    if qz.status != "published":
        if user.role != "teacher" or qz.teacher_id != user.id:
            raise HTTPException(status_code=403, detail="该试卷尚未发布，无权查看")

    qs = [q for _, q in rows if q is not None]
    sub_count = session.exec(select(func.count()).where(Submission.quiz_id == quiz_id)).one()
    summary = _summary_with_counts(qz, len(qs), sub_count).model_dump()
    summary["quiz_version"] = quiz_version(qz)
    if user.role == "teacher":
        summary["questions"] = [_q_to_teacher(q).model_dump() for q in qs]
    else:
        summary["questions"] = [_q_to_student(q).model_dump() for q in qs]
    return summary


@router.put("/{quiz_id}", response_model=QuizSummaryOut, summary="教师修改试卷信息或发布试卷")
def update_quiz(
    quiz_id: int,
    body: QuizUpdate,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    qz = lock_quiz(session, quiz_id)
    if not qz:
        raise HTTPException(status_code=404, detail="试卷不存在")
    if qz.teacher_id != teacher.id:
        raise HTTPException(status_code=403, detail="仅试卷创建者可修改")

    if body.title is not None:
        qz.title = body.title.strip()
    if body.subject is not None:
        qz.subject = body.subject
    if body.province_code is not None:
        qz.province_code = _assert_province(session, body.province_code)
    if body.status is not None:
        if body.status == "published":
            has_q = session.exec(select(Question.id).where(Question.quiz_id == quiz_id)).first()
            if not has_q:
                raise HTTPException(status_code=400, detail="空试卷无法发布，请至少保留 1 道题目")
        qz.status = body.status

    advance_quiz_version(qz)
    session.add(qz)
    session.commit()
    session.refresh(qz)
    return _quiz_to_summary(session, qz)


@router.post("/{quiz_id}/withdraw", response_model=QuizSummaryOut, summary="教师撤回已发布试卷（保留已交答卷，学生端立即可见消失）")
def withdraw_quiz(
    quiz_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    qz = lock_quiz(session, quiz_id)
    if not qz:
        raise HTTPException(status_code=404, detail="试卷不存在")
    if qz.teacher_id != teacher.id:
        raise HTTPException(status_code=403, detail="仅试卷创建者可撤回")
    if qz.status != "published":
        return _quiz_to_summary(session, qz)
    qz.status = "draft"
    advance_quiz_version(qz)
    session.add(qz)
    session.commit()
    session.refresh(qz)
    return _quiz_to_summary(session, qz)


@router.delete("/{quiz_id}", summary="教师删除试卷")
def delete_quiz(
    quiz_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    qz = lock_quiz(session, quiz_id)
    if not qz:
        raise HTTPException(status_code=404, detail="试卷不存在")
    if qz.teacher_id != teacher.id:
        raise HTTPException(status_code=403, detail="仅试卷创建者可删除")

    # Cascade cleanup manually in strict child-before-parent order for SQLite/PostgreSQL FK cleanliness
    sub_ids = session.exec(select(Submission.id).where(Submission.quiz_id == quiz_id)).all()
    q_ids = session.exec(select(Question.id).where(Question.quiz_id == quiz_id)).all()

    if sub_ids:
        for ans in session.exec(select(Answer).where(Answer.submission_id.in_(sub_ids))).all():
            session.delete(ans)
        session.flush()
        for sub in session.exec(select(Submission).where(Submission.id.in_(sub_ids))).all():
            session.delete(sub)
        session.flush()

    if q_ids:
        for ans in session.exec(select(Answer).where(Answer.question_id.in_(q_ids))).all():
            session.delete(ans)
        for tm in session.exec(select(TutorMessage).where(TutorMessage.question_id.in_(q_ids))).all():
            session.delete(tm)
        for wq in session.exec(select(WrongQuestion).where(WrongQuestion.question_id.in_(q_ids))).all():
            session.delete(wq)
        session.flush()
        for q in session.exec(select(Question).where(Question.id.in_(q_ids))).all():
            session.delete(q)
        session.flush()

    session.delete(qz)
    session.commit()
    return {"deleted": True, "quiz_id": quiz_id}


@router.post("/{quiz_id}/questions", response_model=QuestionTeacherOut, status_code=201, summary="向试卷手工添加题目")
def add_question(
    quiz_id: int,
    body: QuestionCreate,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    qz = lock_quiz(session, quiz_id)
    if not qz or qz.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="试卷不存在或无权编辑")
    q = Question(
        quiz_id=quiz_id,
        q_type=body.q_type,
        stem=body.stem.strip(),
        options_json=json.dumps(body.options, ensure_ascii=False),
        answer=body.answer.strip(),
        rubric_json=json.dumps([r.model_dump() for r in body.rubric], ensure_ascii=False),
        explanation=body.explanation.strip(),
        knowledge_point=body.knowledge_point.strip(),
        difficulty=body.difficulty,
        max_score=body.max_score,
    )
    advance_quiz_version(qz)
    session.add(q)
    session.add(qz)
    session.commit()
    session.refresh(q)
    return _q_to_teacher(q)


@router.put("/{quiz_id}/questions/{question_id}", response_model=QuestionTeacherOut, summary="教师编辑单道题目")
def edit_question(
    quiz_id: int,
    question_id: int,
    body: QuestionUpdate,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    qz = lock_quiz(session, quiz_id)
    if not qz or qz.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="试卷不存在或无权编辑")
    q = session.get(Question, question_id, populate_existing=True)
    if not q or q.quiz_id != quiz_id:
        raise HTTPException(status_code=404, detail="题目不存在")

    # Freeze pre-upgrade answers before replacing any part of their grading criteria.
    session.exec(
        update(Answer)
        .where(Answer.question_id == question_id, Answer.question_snapshot_json.is_(None))
        .values(question_snapshot_json=q.model_dump_json())
    )
    if body.q_type is not None:
        q.q_type = body.q_type
    if body.stem is not None:
        q.stem = body.stem.strip()
    if body.options is not None:
        q.options_json = json.dumps(body.options, ensure_ascii=False)
    if body.answer is not None:
        q.answer = body.answer.strip()
    if body.rubric is not None:
        q.rubric_json = json.dumps([r.model_dump() for r in body.rubric], ensure_ascii=False)
    if body.explanation is not None:
        q.explanation = body.explanation.strip()
    if body.knowledge_point is not None:
        q.knowledge_point = body.knowledge_point.strip()
    if body.difficulty is not None:
        q.difficulty = body.difficulty
    if body.max_score is not None:
        q.max_score = body.max_score

    advance_quiz_version(qz)
    session.add(q)
    session.add(qz)
    session.commit()
    session.refresh(q)
    return _q_to_teacher(q)


@router.delete("/{quiz_id}/questions/{question_id}", summary="教师删除单道题目")
def delete_question(
    quiz_id: int,
    question_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    qz = lock_quiz(session, quiz_id)
    if not qz or qz.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="试卷不存在或无权编辑")
    q = session.get(Question, question_id, populate_existing=True)
    if not q or q.quiz_id != quiz_id:
        raise HTTPException(status_code=404, detail="题目不存在")

    for tm in session.exec(select(TutorMessage).where(TutorMessage.question_id == question_id)).all():
        session.delete(tm)
    for wq in session.exec(select(WrongQuestion).where(WrongQuestion.question_id == question_id)).all():
        session.delete(wq)
    affected_sub_ids: set[int] = set()
    for ans in session.exec(select(Answer).where(Answer.question_id == question_id)).all():
        affected_sub_ids.add(ans.submission_id)
        session.delete(ans)
    session.flush()
    for sid in affected_sub_ids:
        sub = session.get(Submission, sid)
        if sub:
            recalculate_submission_total(session, sub)
            sub.status = compute_submission_status(session, sub)
            session.add(sub)
    session.delete(q)
    session.flush()

    remaining = session.exec(select(Question.id).where(Question.quiz_id == quiz_id).limit(1)).first()
    if remaining is None and qz.status == "published":
        qz.status = "draft"
    advance_quiz_version(qz)
    session.add(qz)
    session.commit()
    return {"deleted": True, "question_id": question_id, "quiz_status": qz.status}
