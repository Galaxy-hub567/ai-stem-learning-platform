import json
from typing import Optional
from sqlalchemy import update
from sqlmodel import Session, select

from app.llm.prompts import (
    build_quiz_generation_prompts,
    build_remediation_prompts,
    build_short_grading_prompts,
    build_study_guide_prompts,
)
from app.llm.providers import get_effective_llm_config
from app.llm.service import generate_markdown_with_llm, generate_questions_with_llm, grade_short_answer_with_llm
from app.models import (
    Answer,
    AsyncTask,
    CurriculumChapter,
    ProvinceProfile,
    Question,
    Quiz,
    Resource,
    Submission,
    WrongQuestion,
    utc_now,
)
from app.services.grading import recalculate_submission_total, record_wrong_or_master


def recover_interrupted_tasks(session: Session) -> int:
    """
    On worker startup, mark any leftover status='running' tasks as failed so clients
    never stay stuck forever after a process crash/restart. Queued tasks remain queued.
    """
    stale = session.exec(select(AsyncTask).where(AsyncTask.status == "running")).all()
    for task in stale:
        task.status = "failed"
        task.error_msg = "Worker 进程意外中断，任务未完成，请重新提交"
        task.finished_at = utc_now()
        session.add(task)
    if stale:
        session.commit()
    return len(stale)


def claim_next_queued_task(session: Session) -> Optional[AsyncTask]:
    """Atomically claim the oldest queued task."""
    candidate = session.exec(
        select(AsyncTask)
        .where(AsyncTask.status == "queued")
        .order_by(AsyncTask.created_at.asc())
        .limit(1)
    ).first()
    if not candidate:
        return None

    res = session.exec(
        update(AsyncTask)
        .where(AsyncTask.id == candidate.id, AsyncTask.status == "queued")
        .values(status="running", started_at=utc_now())
    )
    session.commit()
    if res.rowcount != 1:
        return None
    return session.get(AsyncTask, candidate.id)


def _handle_generate_quiz(session: Session, task: AsyncTask, payload: dict) -> dict:
    cfg = get_effective_llm_config(session, task.user_id)
    subject = payload["subject"]
    province_code = payload.get("province_code", "ALL").upper()
    province = session.get(ProvinceProfile, province_code)

    material_text = payload.get("topic_text", "")
    resource_id = payload.get("resource_id")
    if resource_id:
        res_row = session.get(Resource, resource_id)
        if not res_row or not res_row.extracted_text:
            raise ValueError(f"指定的教学资料不存在或无可用文本：resource_id={resource_id}")
        material_text = res_row.extracted_text

    if len(material_text.strip()) < 15:
        raise ValueError("出题参考文本过短（至少 15 字）")

    sys_p, user_p = build_quiz_generation_prompts(
        subject=subject,
        material_text=material_text,
        province=province,
        mcq_count=int(payload.get("mcq_count", 3)),
        short_count=int(payload.get("short_count", 1)),
        difficulty=int(payload.get("difficulty", 2)),
        knowledge_focus=payload.get("knowledge_focus", ""),
        prompt_version=payload.get("prompt_version", "v2"),
    )

    generated = generate_questions_with_llm(cfg, sys_p, user_p)

    quiz = Quiz(
        teacher_id=task.user_id,
        resource_id=resource_id,
        chapter_id=payload.get("chapter_id"),
        title=payload.get("title") or f"{province_code}·{subject} AI 生成练习卷",
        subject=subject,
        province_code=province_code,
        source_origin="AI 异步按省考情生成",
        status="draft",
    )
    session.add(quiz)
    session.commit()
    session.refresh(quiz)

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
    return {
        "quiz_id": quiz.id,
        "title": quiz.title,
        "question_count": len(generated),
        "provider": cfg.provider,
        "model_name": cfg.model_name,
    }


def _handle_remediate_wrong(session: Session, task: AsyncTask, payload: dict) -> dict:
    cfg = get_effective_llm_config(session, task.user_id)
    wrong_ids: list[int] = payload.get("wrong_question_ids", [])
    if not wrong_ids:
        raise ValueError("未指定需要巩固的错题编号")

    wrong_items = []
    source_wrong_map: list[int] = []
    subject = payload.get("subject")
    province_code = payload.get("province_code", "ALL").upper()
    material_excerpt = ""

    for wid in wrong_ids:
        wq = session.get(WrongQuestion, wid)
        if not wq or wq.student_id != task.user_id:
            continue
        q = session.get(Question, wq.question_id)
        if not q:
            continue
        qz = session.get(Quiz, q.quiz_id)
        if not subject and qz:
            subject = qz.subject
        if qz and qz.resource_id and not material_excerpt:
            res_row = session.get(Resource, qz.resource_id)
            if res_row and res_row.extracted_text:
                material_excerpt = res_row.extracted_text[:2500]
        wrong_items.append(
            {
                "wrong_id": wq.id,
                "stem": q.stem,
                "answer": q.answer,
                "knowledge_point": q.knowledge_point,
                "difficulty": q.difficulty,
            }
        )
        source_wrong_map.append(wq.id)  # type: ignore[arg-type]

    if not wrong_items:
        raise ValueError("未找到属于当前学生的有效错题记录")

    subject = subject or "math"
    province = session.get(ProvinceProfile, province_code)
    sys_p, user_p = build_remediation_prompts(
        subject=subject,
        province=province,
        wrong_items=wrong_items,
        material_excerpt=material_excerpt,
    )
    generated = generate_questions_with_llm(cfg, sys_p, user_p)

    # Create a ready-to-take published remediation quiz
    quiz = Quiz(
        teacher_id="teacher_1",
        title=f"错题变式巩固专项（{len(generated)}题）",
        subject=subject,
        province_code=province_code,
        status="published",
    )
    session.add(quiz)
    session.commit()
    session.refresh(quiz)

    for idx, gq in enumerate(generated):
        src_wid = source_wrong_map[idx] if idx < len(source_wrong_map) else source_wrong_map[0]
        session.add(
            Question(
                quiz_id=quiz.id,  # type: ignore[arg-type]
                q_type="mcq",
                stem=gq.stem,
                options_json=json.dumps(gq.options, ensure_ascii=False),
                answer=gq.answer,
                rubric_json="[]",
                explanation=gq.explanation,
                knowledge_point=gq.knowledge_point,
                difficulty=gq.difficulty,
                max_score=gq.max_score,
                source_wrong_id=src_wid,
            )
        )
    session.commit()
    return {
        "quiz_id": quiz.id,
        "title": quiz.title,
        "question_count": len(generated),
        "source_wrong_ids": source_wrong_map,
    }


def _handle_grade_short(session: Session, task: AsyncTask, payload: dict) -> dict:
    submission_id = payload["submission_id"]
    sub = session.get(Submission, submission_id)
    if not sub:
        raise ValueError(f"提交记录不存在：submission_id={submission_id}")

    qz = session.get(Quiz, sub.quiz_id)
    subject = qz.subject if qz else "math"
    cfg = get_effective_llm_config(session, task.user_id)
    # Fallback to teacher's BYOK config if student has not set their own key
    if cfg.source == "unconfigured" and qz:
        cfg = get_effective_llm_config(session, qz.teacher_id)

    answers = session.exec(
        select(Answer, Question)
        .join(Question, Answer.question_id == Question.id)
        .where(Answer.submission_id == submission_id, Question.q_type == "short")
    ).all()

    graded_items = []
    for ans, q in answers:
        try:
            rubric = json.loads(q.rubric_json or "[]")
        except json.JSONDecodeError:
            rubric = []
        sys_p, user_p = build_short_grading_prompts(
            subject=subject,
            stem=q.stem,
            reference_answer=q.answer,
            rubric=rubric,
            max_score=q.max_score,
            student_answer=ans.student_answer,
        )
        res = grade_short_answer_with_llm(cfg, sys_p, user_p, max_score=q.max_score)
        ans.score = res.total_score
        ans.is_correct = res.total_score >= q.max_score * 0.6
        step_lines = [
            f"- {s.step}：{s.awarded}/{s.max_points}分（{s.comment}）"
            for s in res.step_breakdown
        ]
        ans.ai_feedback = (("\n".join(step_lines) + "\n") if step_lines else "") + f"总评：{res.feedback}"
        session.add(ans)
        record_wrong_or_master(session, student_id=sub.student_id, question=q, is_correct=bool(ans.is_correct))
        graded_items.append({"answer_id": ans.id, "score": ans.score, "max_score": ans.max_score})

    sub.status = "graded"
    recalculate_submission_total(session, sub)
    session.commit()
    return {
        "submission_id": sub.id,
        "total_score": sub.total_score,
        "max_score": sub.max_score,
        "graded_short_answers": graded_items,
    }


def _handle_adaptive_topup(session: Session, task: AsyncTask, payload: dict) -> dict:
    """Generate fresh MCQs at target difficulty and publish directly into the adaptive pool."""
    subject = payload["subject"]
    province_code = payload.get("province_code", "ALL").upper()
    target_difficulty = int(payload.get("target_difficulty", 2))
    count = int(payload.get("count", 3))
    knowledge_focus = payload.get("knowledge_focus", "")

    cfg = get_effective_llm_config(session, task.user_id)
    if cfg.source == "unconfigured":
        cfg = get_effective_llm_config(session, "teacher_1")

    province = session.get(ProvinceProfile, province_code)
    # Pick matching subject text resource as reference material
    res_row = session.exec(
        select(Resource)
        .where(Resource.subject == subject, Resource.extracted_text.is_not(None))  # type: ignore[union-attr]
        .order_by(Resource.id.desc())
    ).first()
    material_text = (
        res_row.extracted_text
        if (res_row and res_row.extracted_text)
        else f"高中{subject}课程核心知识点与{province.name if province else province_code}高考常见题型。"
    )

    sys_p, user_p = build_quiz_generation_prompts(
        subject=subject,
        material_text=material_text,
        province=province,
        mcq_count=count,
        short_count=0,
        difficulty=target_difficulty,
        knowledge_focus=knowledge_focus,
        prompt_version="v2",
    )
    generated = generate_questions_with_llm(cfg, sys_p, user_p)

    quiz = Quiz(
        teacher_id="teacher_1",
        resource_id=res_row.id if res_row else None,
        title=f"{province_code}·自适应补充题池（Level {target_difficulty}）",
        subject=subject,
        province_code=province_code,
        status="published",
    )
    session.add(quiz)
    session.commit()
    session.refresh(quiz)

    created_qids = []
    for gq in generated:
        q = Question(
            quiz_id=quiz.id,  # type: ignore[arg-type]
            q_type="mcq",
            stem=gq.stem,
            options_json=json.dumps(gq.options, ensure_ascii=False),
            answer=gq.answer,
            rubric_json="[]",
            explanation=gq.explanation,
            knowledge_point=gq.knowledge_point,
            difficulty=target_difficulty,
            max_score=gq.max_score,
        )
        session.add(q)
        session.flush()
        created_qids.append(q.id)
    session.commit()
    return {
        "quiz_id": quiz.id,
        "added_count": len(created_qids),
        "question_ids": created_qids,
        "target_difficulty": target_difficulty,
    }


def _handle_generate_guide(session: Session, task: AsyncTask, payload: dict) -> dict:
    """Zero-material AI study guide generator bound to province + curriculum chapter."""
    cfg = get_effective_llm_config(session, task.user_id)
    subject = payload["subject"]
    province_code = payload.get("province_code", "ALL").upper()
    province = session.get(ProvinceProfile, province_code)
    chapter_id = payload.get("chapter_id")
    chapter = session.get(CurriculumChapter, chapter_id) if chapter_id else None

    chapter_title = payload.get("title") or (chapter.title if chapter else f"{subject} 核心专题复习")
    book_name = chapter.book_name if chapter else "高中新课标专题"
    key_points = json.loads(chapter.key_points_json) if chapter else []
    extra_notes = payload.get("extra_notes", "")

    sys_p, user_p = build_study_guide_prompts(
        subject=subject,
        province=province,
        chapter_title=chapter_title,
        book_name=book_name,
        key_points=key_points,
        extra_notes=extra_notes,
    )
    guide_md = generate_markdown_with_llm(cfg, sys_p, user_p)

    prov_name = province.name if province else province_code
    res = Resource(
        teacher_id=task.user_id,
        title=payload.get("title") or f"{prov_name}·{chapter_title}（AI 考纲精讲）",
        resource_type="lecture",
        subject=subject,
        province_code=province_code,
        chapter_id=chapter.id if chapter else None,
        source_origin=f"AI 按省考纲生成（{cfg.model_name}）",
        knowledge_tags=",".join(key_points) if key_points else chapter_title,
        description=f"基于{prov_name}高考考情与{book_name}章节大纲自动生成的专题复习讲义。",
        extracted_text=guide_md,
    )
    session.add(res)
    session.commit()
    session.refresh(res)
    return {
        "resource_id": res.id,
        "title": res.title,
        "text_length": len(guide_md),
        "provider": cfg.provider,
        "model_name": cfg.model_name,
    }


def execute_task(session: Session, task: AsyncTask) -> AsyncTask:
    try:
        payload = json.loads(task.payload_json or "{}")
        if task.task_type == "generate_quiz":
            result = _handle_generate_quiz(session, task, payload)
        elif task.task_type == "remediate_wrong":
            result = _handle_remediate_wrong(session, task, payload)
        elif task.task_type == "grade_short":
            result = _handle_grade_short(session, task, payload)
        elif task.task_type == "adaptive_topup":
            result = _handle_adaptive_topup(session, task, payload)
        elif task.task_type == "generate_guide":
            result = _handle_generate_guide(session, task, payload)
        else:
            raise ValueError(f"未知的异步任务类型：{task.task_type}")

        task.status = "succeeded"
        task.result_json = json.dumps(result, ensure_ascii=False)
        task.error_msg = None
        task.finished_at = utc_now()
    except Exception as exc:
        session.rollback()
        task = session.get(AsyncTask, task.id) or task
        task.status = "failed"
        task.error_msg = str(exc)[:1000]
        task.finished_at = utc_now()

    session.add(task)
    session.commit()
    session.refresh(task)
    return task


def process_next_task(session: Session) -> Optional[AsyncTask]:
    task = claim_next_queued_task(session)
    if not task:
        return None
    return execute_task(session, task)
