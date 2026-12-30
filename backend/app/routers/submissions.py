import json
import uuid
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user, require_student, require_teacher
from app.models import Answer, AsyncTask, Classroom, ClassroomMember, Question, Quiz, Submission, User, utc_now
from app.schemas import AnswerOverrideRequest, QuizSubmitRequest
from app.services.grading import (
    compute_submission_status,
    grade_mcq_answer,
    question_at_submission,
    recalculate_submission_total,
    record_wrong_or_master,
)
from app.services.quiz_version import lock_quiz, quiz_version

router = APIRouter(prefix="/api", tags=["Submissions & Grading"])


SYSTEM_QUIZ_ORIGINS = frozenset({"AI 错题变式巩固", "AI 自适应题池"})


def _teacher_can_access_submission(
    session: Session,
    teacher: User,
    sub: Submission,
    qz: Optional[Quiz],
) -> bool:
    if not qz:
        return False
    if qz.teacher_id == teacher.id:
        return True
    is_system_quiz = (
        qz.teacher_id == "system_ai"
        or (qz.source_origin or "").strip() in SYSTEM_QUIZ_ORIGINS
    )
    if is_system_quiz:
        enrolled = session.exec(
            select(ClassroomMember.id)
            .join(Classroom, ClassroomMember.classroom_id == Classroom.id)
            .where(
                Classroom.teacher_id == teacher.id,
                ClassroomMember.student_id == sub.student_id,
            )
            .limit(1)
        ).first()
        return enrolled is not None
    return False


def _safe_json_list(raw: str) -> list:
    try:
        v = json.loads(raw or "[]")
        return v if isinstance(v, list) else []
    except json.JSONDecodeError:
        return []


def _format_submission_detail(session: Session, sub: Submission) -> dict:
    qz = session.get(Quiz, sub.quiz_id)
    stu = session.get(User, sub.student_id)
    ans_rows = session.exec(
        select(Answer, Question)
        .join(Question, Answer.question_id == Question.id)
        .where(Answer.submission_id == sub.id)
        .order_by(Question.id)
    ).all()

    items = []
    for ans, current in ans_rows:
        q = question_at_submission(ans, current)
        eff_score = ans.teacher_override_score if ans.teacher_override_score is not None else ans.score
        items.append(
            {
                "answer_id": ans.id,
                "question_id": q.id,
                "q_type": q.q_type,
                "stem": q.stem,
                "options": _safe_json_list(q.options_json),
                "knowledge_point": q.knowledge_point,
                "difficulty": q.difficulty,
                "student_answer": ans.student_answer,
                "correct_answer": q.answer,
                "rubric": _safe_json_list(q.rubric_json),
                "explanation": q.explanation,
                "is_correct": ans.is_correct,
                "score": eff_score,
                "ai_score": ans.score,
                "teacher_override_score": ans.teacher_override_score,
                "max_score": ans.max_score,
                "ai_feedback": ans.ai_feedback,
            }
        )

    return {
        "submission_id": sub.id,
        "quiz_id": sub.quiz_id,
        "quiz_title": qz.title if qz else "",
        "subject": sub.quiz_subject or (qz.subject if qz else ""),
        "province_code": qz.province_code if qz else "",
        "student_id": sub.student_id,
        "student_name": stu.display_name if stu else sub.student_id,
        "mode": sub.mode,
        "total_score": sub.total_score,
        "max_score": sub.max_score,
        "accuracy_pct": round((sub.total_score / sub.max_score) * 100, 1) if sub.max_score > 0 else 0.0,
        "status": sub.status,
        "submitted_at": sub.submitted_at,
        "answers": items,
    }


@router.post(
    "/quizzes/{quiz_id}/submit",
    status_code=status.HTTP_201_CREATED,
    summary="学生提交测验并自动判分",
    responses={
        409: {"description": "该作答编号已交卷，本次答案或模式与原提交不同。"},
        412: {"description": "试卷已更新或撤回，本次未交卷。"},
    },
)
def submit_quiz(
    quiz_id: int,
    body: QuizSubmitRequest,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    student_id = student.id
    ans_map = {item.question_id: item.student_answer.strip() for item in body.answers}
    if len(ans_map) != len(body.answers):
        raise HTTPException(status_code=400, detail="同一题目不能重复提交答案")

    def replay_attempt() -> Optional[dict]:
        if body.attempt_id is None:
            return None
        prior = session.exec(select(Submission).where(
            Submission.student_id == student_id,
            Submission.quiz_id == quiz_id,
            Submission.attempt_id == body.attempt_id,
        )).first()
        if prior is None:
            return None
        detail = _format_submission_detail(session, prior)
        saved = {a["question_id"]: a["student_answer"] for a in detail["answers"]}
        submitted = {
            a["question_id"]: (
                ans_map.get(a["question_id"], "").upper()
                if a["q_type"] == "mcq" else ans_map.get(a["question_id"], "")
            )
            for a in detail["answers"]
        }
        if prior.mode != body.mode or ans_map.keys() - saved.keys() or submitted != saved:
            raise HTTPException(status_code=409, detail="这次测验已交卷，修改后的答案未提交。请在历史记录中查看原答卷。")
        detail["grading_task_id"] = prior.grading_task_id
        return detail

    # Take the same lock as every editor before looking for a committed attempt.
    # A retry waiting behind a submit and a withdrawal must still see the receipt.
    qz = lock_quiz(session, quiz_id, submitting=True)
    prior = replay_attempt()
    if prior is not None:
        return prior
    if not qz or qz.status != "published":
        if body.quiz_version is not None:
            raise HTTPException(status_code=412, detail="试卷已撤回或已不可用，无法提交。")
        raise HTTPException(status_code=404, detail="试卷不存在或尚未发布")
    if body.quiz_version is not None and body.quiz_version != quiz_version(qz):
        raise HTTPException(status_code=412, detail="试卷已更新，请重新打开试卷，核对答案后再提交。")

    questions = session.exec(
        select(Question).where(Question.quiz_id == quiz_id).order_by(Question.id)
        .execution_options(populate_existing=True)
    ).all()
    if not questions:
        raise HTTPException(status_code=400, detail="该试卷没有可作答的题目")

    valid_qids = {q.id for q in questions}
    unknown = [qid for qid in ans_map if qid not in valid_qids]
    if unknown:
        raise HTTPException(status_code=400, detail=f"包含不属于该试卷的题目编号：{unknown}")

    has_short = any(q.q_type == "short" for q in questions)
    sub = Submission(
        quiz_id=quiz_id,
        quiz_subject=qz.subject,
        quiz_chapter_id=qz.chapter_id,
        student_id=student.id,
        mode=body.mode,
        attempt_id=body.attempt_id,
        grading_task_id=uuid.uuid4().hex if has_short else None,
        status="pending_short_grading" if has_short else "graded",
        submitted_at=utc_now(),
    )
    session.add(sub)
    try:
        session.flush()
    except IntegrityError:
        # Another request may have committed this attempt since our initial lookup.
        session.rollback()
        prior = replay_attempt()
        if prior is None:
            raise
        return prior

    for q in questions:
        raw_ans = ans_map.get(q.id, "")  # type: ignore[arg-type]
        if q.q_type == "mcq":
            is_correct, score, fb = grade_mcq_answer(q, raw_ans)
            session.add(
                Answer(
                    submission_id=sub.id,  # type: ignore[arg-type]
                    question_id=q.id,  # type: ignore[arg-type]
                    student_answer=raw_ans.strip().upper(),
                    question_snapshot_json=q.model_dump_json(),
                    is_correct=is_correct,
                    score=score,
                    max_score=q.max_score,
                    ai_feedback=fb,
                )
            )
            record_wrong_or_master(session, student_id=student.id, question=q, is_correct=is_correct)
        else:
            session.add(
                Answer(
                    submission_id=sub.id,  # type: ignore[arg-type]
                    question_id=q.id,  # type: ignore[arg-type]
                    student_answer=raw_ans.strip(),
                    question_snapshot_json=q.model_dump_json(),
                    is_correct=None,
                    score=0.0,
                    max_score=q.max_score,
                    ai_feedback="等待后台 AI 按步骤采分点批改...",
                )
            )

    session.flush()
    recalculate_submission_total(session, sub)

    grading_task_id = sub.grading_task_id
    if has_short:
        session.add(
            AsyncTask(
                id=grading_task_id,
                user_id=student.id,
                task_type="grade_short",
                status="queued",
                payload_json=json.dumps({"submission_id": sub.id}, ensure_ascii=False),
            )
        )

    # Build the receipt under the lock so a subsequent edit cannot change it
    # between commit and a second read. Only return after the commit succeeds.
    session.flush()
    session.refresh(sub)
    detail = _format_submission_detail(session, sub)
    detail["grading_task_id"] = grading_task_id
    session.commit()
    return detail


@router.get("/submissions/my", summary="学生查询个人历史测验成绩列表（严格隔离）")
def list_my_submissions(
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(Submission, Quiz)
        .join(Quiz, Submission.quiz_id == Quiz.id)
        .where(Submission.student_id == student.id)
        .order_by(Submission.submitted_at.desc(), Submission.id.desc())
    ).all()
    return [
        {
            "submission_id": sub.id,
            "quiz_id": qz.id,
            "quiz_title": qz.title,
            "subject": sub.quiz_subject or qz.subject,
            "province_code": qz.province_code,
            "mode": sub.mode,
            "total_score": sub.total_score,
            "max_score": sub.max_score,
            "accuracy_pct": round((sub.total_score / sub.max_score) * 100, 1) if sub.max_score > 0 else 0.0,
            "status": sub.status,
            "submitted_at": sub.submitted_at,
        }
        for sub, qz in rows
    ]


@router.get("/submissions/quiz/{quiz_id}", summary="教师查看某套试卷的所有学生提交记录")
def list_quiz_submissions(
    quiz_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    qz = session.get(Quiz, quiz_id)
    if not qz:
        raise HTTPException(status_code=404, detail="试卷不存在或无权查看")
    is_system_quiz = (
        qz.teacher_id == "system_ai"
        or (qz.source_origin or "").strip() in SYSTEM_QUIZ_ORIGINS
    )
    if qz.teacher_id != teacher.id and not (is_system_quiz and qz.status == "published"):
        raise HTTPException(status_code=404, detail="试卷不存在或无权查看")

    stmt = (
        select(Submission, User)
        .join(User, Submission.student_id == User.id)
        .where(Submission.quiz_id == quiz_id)
    )
    if qz.teacher_id != teacher.id:
        enrolled_student_ids = list(
            set(
                session.exec(
                    select(ClassroomMember.student_id)
                    .join(Classroom, ClassroomMember.classroom_id == Classroom.id)
                    .where(Classroom.teacher_id == teacher.id)
                ).all()
            )
        )
        if not enrolled_student_ids:
            return []
        stmt = stmt.where(Submission.student_id.in_(enrolled_student_ids))

    rows = session.exec(stmt.order_by(Submission.submitted_at.desc())).all()
    return [
        {
            "submission_id": sub.id,
            "student_id": stu.id,
            "student_name": stu.display_name,
            "student_province": stu.province_code,
            "total_score": sub.total_score,
            "max_score": sub.max_score,
            "accuracy_pct": round((sub.total_score / sub.max_score) * 100, 1) if sub.max_score > 0 else 0.0,
            "status": sub.status,
            "submitted_at": sub.submitted_at,
        }
        for sub, stu in rows
    ]


@router.get("/submissions/quiz/{quiz_id}/roster", summary="教师查看指定试卷在各班级的已交与未交学生名单")
def get_quiz_submission_roster(
    quiz_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    qz = session.get(Quiz, quiz_id)
    if not qz:
        raise HTTPException(status_code=404, detail="试卷不存在或无权查看")
    is_system_quiz = (
        qz.teacher_id == "system_ai"
        or (qz.source_origin or "").strip() in SYSTEM_QUIZ_ORIGINS
    )
    if qz.teacher_id != teacher.id and not (is_system_quiz and qz.status == "published"):
        raise HTTPException(status_code=404, detail="试卷不存在或无权查看")

    submitted_ids = set(
        session.exec(select(Submission.student_id).where(Submission.quiz_id == quiz_id)).all()
    )
    classrooms = session.exec(
        select(Classroom).where(Classroom.teacher_id == teacher.id).order_by(Classroom.created_at.desc())
    ).all()

    classroom_rosters = []
    all_enrolled: dict[str, dict] = {}
    for cls in classrooms:
        member_rows = session.exec(
            select(User)
            .join(ClassroomMember, ClassroomMember.student_id == User.id)
            .where(ClassroomMember.classroom_id == cls.id)
            .order_by(User.display_name)
        ).all()
        cls_submitted = []
        cls_unsubmitted = []
        for stu in member_rows:
            item = {
                "student_id": stu.id,
                "student_name": stu.display_name,
                "student_province": stu.province_code,
                "grade": stu.grade,
            }
            all_enrolled[stu.id] = item
            if stu.id in submitted_ids:
                cls_submitted.append(item)
            else:
                cls_unsubmitted.append(item)
        classroom_rosters.append(
            {
                "classroom_id": cls.id,
                "classroom_name": cls.name,
                "invite_code": cls.invite_code,
                "total_students": len(member_rows),
                "submitted_count": len(cls_submitted),
                "unsubmitted_count": len(cls_unsubmitted),
                "unsubmitted_students": cls_unsubmitted,
            }
        )

    all_unsubmitted = [v for sid, v in all_enrolled.items() if sid not in submitted_ids]
    all_submitted_count = len(all_enrolled) - len(all_unsubmitted)
    return {
        "quiz_id": quiz_id,
        "total_students": len(all_enrolled),
        "submitted_count": all_submitted_count,
        "unsubmitted_count": len(all_unsubmitted),
        "unsubmitted_students": all_unsubmitted,
        "classrooms": classroom_rosters,
    }


@router.get("/submissions/{submission_id}", summary="查看单次测验详细成绩与逐题解析")
def get_submission_detail(
    submission_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    sub = session.get(Submission, submission_id)
    if not sub:
        raise HTTPException(status_code=404, detail="测验提交记录不存在")
    if user.role == "student":
        if sub.student_id != user.id:
            raise HTTPException(status_code=403, detail="无权查看其他学生的答题记录")
    else:
        qz = session.get(Quiz, sub.quiz_id)
        if not _teacher_can_access_submission(session, user, sub, qz):
            raise HTTPException(status_code=403, detail="无权查看其他教师试卷的学生提交记录")
    return _format_submission_detail(session, sub)


@router.put("/answers/{answer_id}/override", summary="教师人工复核修正简答题分数并重算总分")
def override_answer_score(
    answer_id: int,
    body: AnswerOverrideRequest,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    ans = session.get(Answer, answer_id)
    if not ans:
        raise HTTPException(status_code=404, detail="作答记录不存在")
    sub = session.get(Submission, ans.submission_id)
    if not sub:
        raise HTTPException(status_code=404, detail="所属提交记录不存在")
    qz = session.get(Quiz, sub.quiz_id)
    if not _teacher_can_access_submission(session, teacher, sub, qz):
        raise HTTPException(status_code=403, detail="无权修改其他教师试卷的分数")

    if body.override_score > ans.max_score:
        raise HTTPException(status_code=400, detail=f"复核分数不能超过该题满分 {ans.max_score}")

    prev_is_correct = ans.is_correct
    new_score = round(body.override_score, 1)
    new_is_correct = new_score >= ans.max_score * 0.6
    ans.teacher_override_score = new_score
    ans.is_correct = new_is_correct
    if (ans.ai_feedback or "").startswith("等待后台 AI"):
        ans.ai_feedback = ans.ai_feedback.partition("\n")[2]
    if body.teacher_comment:
        ans.ai_feedback = (ans.ai_feedback + "\n" if ans.ai_feedback else "") + f"【教师复核】{body.teacher_comment.strip()}"
    session.add(ans)

    if prev_is_correct != new_is_correct:
        q = session.get(Question, ans.question_id)
        if q:
            record_wrong_or_master(session, student_id=sub.student_id, question=q, is_correct=bool(new_is_correct))

    session.flush()
    sub.status = compute_submission_status(session, sub)
    recalculate_submission_total(session, sub)
    session.commit()
    return {
        "answer_id": ans.id,
        "teacher_override_score": ans.teacher_override_score,
        "submission_id": sub.id,
        "submission_status": sub.status,
        "new_total_score": sub.total_score,
        "max_score": sub.max_score,
    }
