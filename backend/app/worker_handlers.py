from datetime import datetime, timedelta, timezone
import json
import logging
import os
from pathlib import Path
import threading
from typing import Optional
import uuid
from sqlalchemy import and_, case, or_, update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.config import settings
from app.llm.prompts import (
    build_quiz_generation_prompts,
    build_remediation_prompts,
    build_short_grading_prompts,
    build_study_guide_prompts,
)
from app.llm.providers import format_user_llm_error, get_effective_llm_config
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
    User,
    utc_now,
)
from app.services.assessment_stats import wrong_entries
from app.services.grading import (
    compute_submission_status, question_at_submission, recalculate_submission_total, record_wrong_or_master,
)

SYSTEM_OWNER_ID = "system_ai"
SYSTEM_OWNER_USERNAME = "__orrery_system__"
TASK_LEASE_SECONDS = 180
TASK_HEARTBEAT_INTERVAL_SECONDS = 30.0


def mark_worker_healthy() -> None:
    """Only the standalone worker container sets this per-instance readiness file."""
    marker = os.environ.get("WORKER_HEARTBEAT_FILE")
    if marker:
        try:
            Path(marker).touch()
        except OSError:
            logging.exception("Worker heartbeat file unavailable")


class _TaskInactive(Exception):
    """The handler lost its lease or another transaction already finalized the task."""


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def ensure_system_owner(session: Session) -> str:
    """
    Idempotently create and return the dedicated non-login system owner ('system_ai')
    for system-generated quizzes (remediation & adaptive top-up), keeping ownership
    strictly separate from ordinary teacher accounts (including seeded 'teacher_1').
    """
    if session.get(User, SYSTEM_OWNER_ID):
        return SYSTEM_OWNER_ID

    prov_code = "ALL"
    if not session.get(ProvinceProfile, prov_code):
        fallback_prov = session.exec(select(ProvinceProfile)).first()
        if fallback_prov:
            prov_code = fallback_prov.code
        else:
            try:
                with session.begin_nested():
                    session.add(
                        ProvinceProfile(
                            code="ALL",
                            name="全国通用（新课标）",
                            exam_region="全国通用",
                            exam_mode="新高考通用",
                            textbook_version="人教版新课标",
                        )
                    )
                    session.flush()
            except IntegrityError:
                pass

    candidate_usernames = (
        SYSTEM_OWNER_USERNAME,
        f"{SYSTEM_OWNER_USERNAME}_{uuid.uuid4().hex[:8]}",
    )
    for uname in candidate_usernames:
        if session.get(User, SYSTEM_OWNER_ID):
            return SYSTEM_OWNER_ID
        owner = User(
            id=SYSTEM_OWNER_ID,
            username=uname,
            display_name="Orrery AI 教研助手",
            role="teacher",
            province_code=prov_code,
            grade="高三",
            password_hash="",
        )
        try:
            with session.begin_nested():
                session.add(owner)
                session.flush()
            break
        except IntegrityError:
            if session.get(User, SYSTEM_OWNER_ID):
                return SYSTEM_OWNER_ID
            continue

    if not session.get(User, SYSTEM_OWNER_ID):
        raise RuntimeError("无法初始化系统教研所有者账号（system_ai）")
    return SYSTEM_OWNER_ID


def finalize_interrupted_grading(session: Session, task: AsyncTask) -> None:
    """Reconcile a failed or cancelled grading task in the same transaction as its terminal update."""
    if task.task_type != "grade_short":
        return
    try:
        payload = json.loads(task.payload_json or "{}")
        submission_id = payload.get("submission_id")
    except (TypeError, ValueError, AttributeError):
        return
    if type(submission_id) is not int:
        return
    has_ungraded = (
        select(Answer.id)
        .where(
            Answer.submission_id == submission_id,
            Answer.is_correct.is_(None),  # type: ignore[union-attr]
            Answer.teacher_override_score.is_(None),  # type: ignore[union-attr]
        )
        .exists()
    )
    # A concurrent teacher review may already have completed this submission.
    session.exec(
        update(Submission)
        .where(
            Submission.id == submission_id,
            Submission.student_id == task.user_id,
            Submission.status == "pending_short_grading",
        )
        .values(status=case((has_ungraded, "grading_failed"), else_="graded"))
    )


def _expired_lease(current: datetime, legacy_lease_seconds: int = TASK_LEASE_SECONDS):
    """Recovery, heartbeat and completion must agree on the expiry boundary."""
    legacy_cutoff = current - timedelta(seconds=max(1, int(legacy_lease_seconds)))
    return or_(
        and_(
            AsyncTask.lease_expires_at.is_not(None),  # type: ignore[union-attr]
            AsyncTask.lease_expires_at <= current,  # type: ignore[operator]
        ),
        and_(
            AsyncTask.lease_expires_at.is_(None),  # type: ignore[union-attr]
            AsyncTask.started_at.is_not(None),  # type: ignore[union-attr]
            AsyncTask.started_at <= legacy_cutoff,  # type: ignore[operator]
        ),
        and_(
            AsyncTask.lease_expires_at.is_(None),  # type: ignore[union-attr]
            AsyncTask.started_at.is_(None),  # type: ignore[union-attr]
            AsyncTask.created_at <= legacy_cutoff,  # type: ignore[operator]
        ),
    )


def _active_task(task_id: str, now: datetime):
    return and_(AsyncTask.id == task_id, AsyncTask.status == "running", ~_expired_lease(now))


def recover_interrupted_tasks(
    session: Session,
    *,
    now: Optional[datetime] = None,
    legacy_lease_seconds: int = TASK_LEASE_SECONDS,
) -> int:
    """
    Recover ONLY running tasks whose lease has expired so starting a second worker
    never interrupts an active sibling worker's in-flight task.
    Uses atomic conditional UPDATE per expired task so concurrent recoveries are safe.
    """
    current = _as_utc(now) if now is not None else utc_now()
    expired_pred = _expired_lease(current, legacy_lease_seconds)
    candidates = session.exec(
        select(AsyncTask).where(AsyncTask.status == "running", expired_pred)
    ).all()
    recovered = 0
    for task in candidates:
        res = session.exec(
            update(AsyncTask)
            .where(AsyncTask.id == task.id, AsyncTask.status == "running", expired_pred)
            .values(
                status="failed",
                error_msg="Worker 进程超时或意外中断，任务未完成，请重新提交",
                finished_at=current,
                lease_expires_at=None,
            )
        )
        if res.rowcount != 1:
            continue
        recovered += 1
        finalize_interrupted_grading(session, task)
    if recovered:
        session.commit()
    return recovered


def renew_task_lease(bind, task_id: str, lease_seconds: int = TASK_LEASE_SECONDS) -> bool:
    """Extend lease_expires_at for an actively running task via an atomic conditional UPDATE."""
    with Session(bind) as hb_session:
        now = utc_now()
        next_expiry = now + timedelta(seconds=max(1, int(lease_seconds)))
        res = hb_session.exec(
            update(AsyncTask)
            .where(_active_task(task_id, now))
            .values(lease_expires_at=next_expiry)
        )
        hb_session.commit()
        return res.rowcount == 1


def _start_task_heartbeat(
    bind,
    task_id: str,
    *,
    lease_seconds: int = TASK_LEASE_SECONDS,
    interval_seconds: float = TASK_HEARTBEAT_INTERVAL_SECONDS,
) -> tuple[threading.Event, Optional[threading.Thread]]:
    stop_event = threading.Event()
    if bind is None or interval_seconds <= 0:
        return stop_event, None

    def _beat() -> None:
        while not stop_event.wait(interval_seconds):
            try:
                if not renew_task_lease(bind, task_id, lease_seconds=lease_seconds):
                    break
                mark_worker_healthy()
            except Exception:
                # Transient DB errors during heartbeat shouldn't crash worker execution;
                # next beat will retry before lease expiry.
                continue

    thread = threading.Thread(
        target=_beat,
        name=f"orrery-lease-hb-{task_id[:8]}",
        daemon=True,
    )
    thread.start()
    return stop_event, thread


def claim_next_queued_task(
    session: Session,
    *,
    lease_seconds: int = TASK_LEASE_SECONDS,
) -> Optional[AsyncTask]:
    """Atomically claim the oldest queued task and assign a finite execution lease."""
    candidate = session.exec(
        select(AsyncTask)
        .where(AsyncTask.status == "queued")
        .order_by(AsyncTask.created_at.asc())
        .limit(1)
    ).first()
    if not candidate:
        return None

    now = utc_now()
    lease_until = now + timedelta(seconds=max(1, int(lease_seconds)))
    res = session.exec(
        update(AsyncTask)
        .where(AsyncTask.id == candidate.id, AsyncTask.status == "queued")
        .values(status="running", started_at=now, lease_expires_at=lease_until)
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

    mcq_count = int(payload.get("mcq_count", 3))
    short_count = int(payload.get("short_count", 1))
    sys_p, user_p = build_quiz_generation_prompts(
        subject=subject,
        material_text=material_text,
        province=province,
        mcq_count=mcq_count,
        short_count=short_count,
        difficulty=int(payload.get("difficulty", 2)),
        knowledge_focus=payload.get("knowledge_focus", ""),
        prompt_version=payload.get("prompt_version", "v2"),
    )

    generated = generate_questions_with_llm(
        cfg,
        sys_p,
        user_p,
        expected_mcq=mcq_count,
        expected_short=short_count,
        verify_mcqs=(0 < mcq_count <= 10),
    )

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
    session.flush()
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

    by_id = {r.wrong.id: r for r in wrong_entries(session, task.user_id, wrong_ids=wrong_ids)}
    sources = payload.get("source_answer_ids")
    for wid in wrong_ids:
        row = by_id.get(wid)
        if sources is not None and (not row or sources.get(str(wid)) != (row.answer.id if row.answer else None)):
            raise ValueError("排队期间错题记录有变，请重新选择错题生成巩固卷")
        if not row:
            continue
        wq, q, qz = row.wrong, row.question, row.quiz
        if subject and subject != row.subject:
            raise ValueError("请选择同一学科的错题生成巩固卷")
        subject = row.subject
        if qz.subject == subject and qz.resource_id and not material_excerpt:
            res_row = session.get(Resource, qz.resource_id)
            if res_row and res_row.extracted_text:
                material_excerpt = res_row.extracted_text[:2500]
        wrong_items.append(
            {
                "wrong_id": wq.id,
                "stem": q.stem,
                "options": json.loads(q.options_json or "[]"),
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
    generated = generate_questions_with_llm(
        cfg,
        sys_p,
        user_p,
        expected_mcq=len(wrong_items),
        expected_short=0,
        verify_mcqs=(0 < len(wrong_items) <= 8),
        require_mcq_only=True,
    )
    if any(gq.q_type != "mcq" or len(gq.options) != 4 for gq in generated):
        raise ValueError("错题变式巩固仅支持标准 4 选 1 单选题，请重新生成")

    # Create a ready-to-take published remediation quiz
    owner_id = ensure_system_owner(session)
    quiz = Quiz(
        teacher_id=owner_id,
        title=f"错题变式巩固专项（{len(generated)}题）",
        subject=subject,
        province_code=province_code,
        source_origin="AI 错题变式巩固",
        status="published",
    )
    session.add(quiz)
    session.flush()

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
    session.flush()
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

    rows = session.exec(
        select(Answer, Question)
        .join(Question, Answer.question_id == Question.id)
        .where(Answer.submission_id == submission_id)
    ).all()
    answers = []
    for answer, current in rows:
        original = question_at_submission(answer, current)
        if original.q_type == "short":
            answers.append((answer, original))

    def check_active(*, lock: bool = False) -> None:
        stmt = select(AsyncTask.id).where(_active_task(task.id, utc_now()))
        if lock:
            stmt = stmt.with_for_update()
        if session.exec(stmt).first() is None:
            raise _TaskInactive

    # Writing one answer before the next model call would block SQLite cancellation
    # and heartbeat writes for the entire duration of that call.
    grades = {}
    for ans, q in answers:
        if ans.teacher_override_score is not None:
            continue

        check_active()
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
        grades[ans.id] = grade_short_answer_with_llm(cfg, sys_p, user_p, max_score=q.max_score)

    # Lock the task before the submission, in the same order as cancellation and recovery.
    check_active(lock=True)
    graded_items = []
    for ans, q in answers:
        if ans.teacher_override_score is not None:
            graded_items.append(
                {
                    "answer_id": ans.id,
                    "score": ans.teacher_override_score,
                    "max_score": ans.max_score,
                    "preserved_teacher_override": True,
                }
            )
            continue
        res = grades[ans.id]

        # Atomically apply AI grading ONLY if no teacher override was committed concurrently
        is_correct_val = bool(res.total_score >= q.max_score * 0.6)
        step_lines = [
            f"- {s.step}：{s.awarded}/{s.max_points}分（{s.comment}）"
            for s in res.step_breakdown
        ]
        ai_feedback_text = (("\n".join(step_lines) + "\n") if step_lines else "") + f"总评：{res.feedback}"
        upd = session.exec(
            update(Answer)
            .where(
                Answer.id == ans.id,
                Answer.teacher_override_score.is_(None),  # type: ignore[union-attr]
            )
            .values(
                score=res.total_score,
                is_correct=is_correct_val,
                ai_feedback=ai_feedback_text,
            )
        )
        session.refresh(ans)
        if upd.rowcount != 1:
            graded_items.append(
                {
                    "answer_id": ans.id,
                    "score": ans.teacher_override_score if ans.teacher_override_score is not None else ans.score,
                    "max_score": ans.max_score,
                    "preserved_teacher_override": True,
                }
            )
            continue

        record_wrong_or_master(session, student_id=sub.student_id, question=q, is_correct=is_correct_val)
        graded_items.append({"answer_id": ans.id, "score": ans.score, "max_score": ans.max_score})

    session.flush()
    sub.status = compute_submission_status(session, sub)
    recalculate_submission_total(session, sub)
    session.flush()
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
    if cfg.source == "unconfigured" and settings.allow_demo_auth:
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
    generated = generate_questions_with_llm(
        cfg,
        sys_p,
        user_p,
        expected_mcq=count,
        expected_short=0,
        require_mcq_only=True,
    )
    if any(gq.q_type != "mcq" or len(gq.options) != 4 for gq in generated):
        raise ValueError("自适应题池补充仅支持标准 4 选 1 单选题，请重新生成")

    owner_id = ensure_system_owner(session)
    quiz = Quiz(
        teacher_id=owner_id,
        resource_id=res_row.id if res_row else None,
        title=f"{province_code}·自适应补充题池（Level {target_difficulty}）",
        subject=subject,
        province_code=province_code,
        source_origin="AI 自适应题池",
        status="published",
    )
    session.add(quiz)
    session.flush()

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
    session.flush()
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
    session.flush()
    return {
        "resource_id": res.id,
        "title": res.title,
        "text_length": len(guide_md),
        "provider": cfg.provider,
        "model_name": cfg.model_name,
    }


def execute_task(
    session: Session,
    task: AsyncTask,
    *,
    lease_seconds: int = TASK_LEASE_SECONDS,
    heartbeat_interval: float = TASK_HEARTBEAT_INTERVAL_SECONDS,
) -> AsyncTask:
    bind = session.get_bind()
    stop_event, hb_thread = _start_task_heartbeat(
        bind,
        task.id,
        lease_seconds=lease_seconds,
        interval_seconds=heartbeat_interval,
    )
    try:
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

            # Atomically fence & commit handler outputs + succeeded status ONLY if this task is still running with a valid lease
            now = utc_now()
            upd = session.exec(
                update(AsyncTask)
                .where(_active_task(task.id, now))
                .values(
                    status="succeeded",
                    result_json=json.dumps(result, ensure_ascii=False),
                    error_msg=None,
                    finished_at=now,
                    lease_expires_at=None,
                )
            )
            if upd.rowcount != 1:
                raise _TaskInactive
            session.commit()
            fresh = session.get(AsyncTask, task.id)
            return fresh or task
        except _TaskInactive:
            session.rollback()
            return session.get(AsyncTask, task.id) or task
        except Exception as exc:
            session.rollback()
            now = utc_now()
            upd = session.exec(
                update(AsyncTask)
                .where(_active_task(task.id, now))
                .values(
                    status="failed",
                    error_msg=format_user_llm_error(exc, "后台任务执行失败，请稍后重试或检查模型配置")[:1000],
                    finished_at=now,
                    lease_expires_at=None,
                )
            )
            if upd.rowcount == 1:
                finalize_interrupted_grading(session, task)
            session.commit()
            fresh = session.get(AsyncTask, task.id)
            return fresh or task
    finally:
        stop_event.set()
        if hb_thread is not None and hb_thread.is_alive():
            hb_thread.join(timeout=1.0)


def process_next_task(session: Session) -> Optional[AsyncTask]:
    task = claim_next_queued_task(session)
    mark_worker_healthy()
    if not task:
        return None
    return execute_task(session, task)
