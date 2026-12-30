import json
import re
import secrets
from collections import defaultdict
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, case, func, or_
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user, require_student, require_teacher
from app.models import (
    Classroom,
    ClassroomAssignment,
    ClassroomMember,
    ExtractedConceptNode,
    LearningEvidence,
    LearningSession,
    LearningTurn,
    ProvinceProfile,
    Question,
    Quiz,
    SharedArtifact,
    Submission,
    User,
    WrongQuestion,
)
from app.schemas import ClassroomCreateRequest, ClassroomJoinRequest, ClassroomOut

router = APIRouter(prefix="/api/classrooms", tags=["Classrooms & Cohort Management"])


class AssignmentCreateRequest(BaseModel):
    share_slug: str = Field(min_length=4, max_length=24)
    title: Optional[str] = Field(default=None, max_length=200)
    instructions: str = Field(default="", max_length=800)

_INVITE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _gen_invite_code(session: Session) -> str:
    for _ in range(20):
        code = "ZX" + "".join(secrets.choice(_INVITE_CHARS) for _ in range(4))
        exists = session.exec(select(Classroom).where(Classroom.invite_code == code)).first()
        if not exists:
            return code
    return "ZX" + secrets.token_hex(3).upper()


def _submission_subject():
    # A quiz can move to another subject after a student submits it.
    return func.coalesce(func.nullif(Submission.quiz_subject, ""), Quiz.subject)


def _graded_average(*conditions):
    eligible = and_(Submission.status == "graded", Submission.max_score > 0, *conditions)
    return func.avg(case((eligible, (Submission.total_score / Submission.max_score) * 100)))


def _classroom_summaries(session: Session, scope) -> list[ClassroomOut]:
    # Keep subject/grade filters inside AVG so even empty classes and members
    # without a graded attempt survive the outer joins.
    matching = or_(Classroom.subject.in_(["", "all"]), _submission_subject() == Classroom.subject)
    rows = session.exec(
        select(Classroom, User.display_name, func.count(func.distinct(ClassroomMember.student_id)),
               _graded_average(matching))
        .select_from(Classroom)
        .outerjoin(User, User.id == Classroom.teacher_id)
        .outerjoin(ClassroomMember, ClassroomMember.classroom_id == Classroom.id)
        .outerjoin(Submission, Submission.student_id == ClassroomMember.student_id)
        .outerjoin(Quiz, Quiz.id == Submission.quiz_id)
        .where(scope)
        .group_by(Classroom.id, User.display_name)
        .order_by(Classroom.created_at.desc(), Classroom.id.desc())
    )
    return [
        ClassroomOut(
            **cls.model_dump(),
            teacher_name=teacher_name if teacher_name is not None else cls.teacher_id,
            member_count=count,
            avg_accuracy_pct=round(average, 1) if average is not None else None,
        )
        for cls, teacher_name, count, average in rows
    ]


def _classroom_summary(session: Session, cls: Classroom) -> ClassroomOut:
    return _classroom_summaries(session, Classroom.id == cls.id)[0]


@router.get("", response_model=list[ClassroomOut], summary="获取当前用户的班级列表（教师看自建班级，学生看已加入班级）")
def list_classrooms(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    if user.role == "teacher":
        scope = Classroom.teacher_id == user.id
    else:
        scope = Classroom.id.in_(
            select(ClassroomMember.classroom_id).where(ClassroomMember.student_id == user.id)
        )
    return _classroom_summaries(session, scope)


@router.post("", response_model=ClassroomOut, status_code=status.HTTP_201_CREATED, summary="教师创建新班级并生成 6 位邀请码")
def create_classroom(
    body: ClassroomCreateRequest,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    prov = body.province_code.strip().upper() or "ALL"
    if not session.get(ProvinceProfile, prov):
        raise HTTPException(status_code=400, detail=f"无效省份考区代码：{prov}")
    cls = Classroom(
        name=body.name.strip(),
        invite_code=_gen_invite_code(session),
        teacher_id=teacher.id,
        subject=body.subject,
        province_code=prov,
        grade=body.grade,
        description=body.description.strip(),
    )
    session.add(cls)
    session.commit()
    session.refresh(cls)
    return _classroom_summary(session, cls)


@router.post("/join", response_model=ClassroomOut, summary="学生凭 6 位班级邀请码加入班级")
def join_classroom(
    body: ClassroomJoinRequest,
    student: User = Depends(require_student),
    session: Session = Depends(get_session),
):
    code = body.invite_code.strip().upper()
    cls = session.exec(select(Classroom).where(Classroom.invite_code == code)).first()
    if not cls:
        raise HTTPException(status_code=404, detail=f"未找到邀请码为 {code} 的班级，请核对后重试")

    cls_id = cls.id
    existing = session.exec(
        select(ClassroomMember).where(
            ClassroomMember.classroom_id == cls_id,
            ClassroomMember.student_id == student.id,
        )
    ).first()
    if not existing:
        session.add(ClassroomMember(classroom_id=cls_id, student_id=student.id))  # type: ignore[arg-type]
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            cls = session.get(Classroom, cls_id)
            if not cls:
                raise HTTPException(status_code=404, detail="班级不存在")
    return _classroom_summary(session, cls)


def _classroom_for_reader(session: Session, classroom_id: int, user: User) -> tuple[Classroom, list[ClassroomMember]]:
    cls = session.get(Classroom, classroom_id)
    if not cls:
        raise HTTPException(status_code=404, detail="班级不存在")
    members = list(session.exec(
        select(ClassroomMember)
        .where(ClassroomMember.classroom_id == classroom_id)
        .order_by(ClassroomMember.joined_at.asc())
    ).all())
    if user.role == "teacher" and cls.teacher_id == user.id:
        return cls, members
    if user.role == "student" and any(m.student_id == user.id for m in members):
        return cls, members
    raise HTTPException(status_code=403, detail="无权查看该班级")


@router.get("/{classroom_id}", summary="查看班级详情、成员花名册与班级学情画像")
def get_classroom_detail(
    classroom_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    cls, members = _classroom_for_reader(session, classroom_id, user)

    summary = _classroom_summary(session, cls).model_dump()
    roster = []
    kp_wrong_counts: dict[tuple[str, str], int] = defaultdict(int)

    ids = [m.student_id for m in members]
    visible_ids = ids if user.role == "teacher" else [user.id]
    students = {s.id: s for s in session.exec(
        select(User.id, User.username, User.display_name, User.province_code, User.grade)
        .where(User.id.in_(visible_ids))
    )}
    wrong_query = (
        select(WrongQuestion.student_id, Question.knowledge_point, Quiz.subject, func.count())
        .select_from(WrongQuestion)
        .join(Question, WrongQuestion.question_id == Question.id)
        .join(Quiz, Question.quiz_id == Quiz.id)
        .where(WrongQuestion.student_id.in_(ids), WrongQuestion.mastered == False)  # noqa: E712
        .group_by(WrongQuestion.student_id, Question.knowledge_point, Quiz.subject)
    )
    scores_query = (
        select(Submission.student_id, func.count(), _graded_average())
        .where(Submission.student_id.in_(visible_ids))
        .group_by(Submission.student_id)
    )
    if cls.subject and cls.subject != "all":
        wrong_query = wrong_query.where(Quiz.subject == cls.subject)
        scores_query = scores_query.outerjoin(Quiz, Quiz.id == Submission.quiz_id).where(
            _submission_subject() == cls.subject
        )
    wrong_counts: dict[str, int] = defaultdict(int)
    for sid, kp, subject, count in session.exec(wrong_query):
        kp_wrong_counts[(kp, subject)] += 1
        wrong_counts[sid] += count
    scores = {sid: (count, avg) for sid, count, avg in session.exec(scores_query)}
    for m in members:
        stu = students.get(m.student_id)
        if not stu:
            continue
        count, average = scores.get(stu.id, (0, None))
        roster.append(
            {
                "student_id": stu.id,
                "username": stu.username,
                "display_name": stu.display_name,
                "province_code": stu.province_code,
                "grade": stu.grade,
                "submission_count": count,
                "avg_accuracy_pct": round(average, 1) if average is not None else None,
                "unmastered_wrongs": wrong_counts[stu.id],
                "joined_at": m.joined_at,
            }
        )

    weak_kps = [
        {"knowledge_point": kp, "subject": subject, "student_wrong_count": cnt}
        for (kp, subject), cnt in sorted(kp_wrong_counts.items(), key=lambda x: (-x[1], x[0]))[:8]
    ]
    return {
        **summary,
        "members": roster,
        "class_weak_points": weak_kps,
    }


@router.delete("/{classroom_id}/members/{student_id}", summary="教师移出学生或学生退出班级")
def remove_classroom_member(
    classroom_id: int,
    student_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    cls = session.get(Classroom, classroom_id)
    if not cls:
        raise HTTPException(status_code=404, detail="班级不存在")
    if user.role == "teacher" and cls.teacher_id != user.id:
        raise HTTPException(status_code=403, detail="无权管理其他教师的班级")
    if user.role == "student" and user.id != student_id:
        raise HTTPException(status_code=403, detail="学生仅可退出自己所在班级")

    row = session.exec(
        select(ClassroomMember).where(
            ClassroomMember.classroom_id == classroom_id,
            ClassroomMember.student_id == student_id,
        )
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="该学生不在班级中")
    session.delete(row)
    session.commit()
    return {"removed": True, "classroom_id": classroom_id, "student_id": student_id}


def _as_utc(value: datetime) -> datetime:
    # SQLite returns the stored UTC timestamps without tzinfo.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _classroom_assignments(
    session: Session,
    classroom_id: int,
    user: User,
    joined: dict[str, datetime],
    stages: dict[int, set[str]],
) -> list[dict]:
    rows = session.exec(
        select(ClassroomAssignment, SharedArtifact.artifact_kind, SharedArtifact.teacher_verified)
        .outerjoin(SharedArtifact, SharedArtifact.slug == ClassroomAssignment.share_slug)
        .where(ClassroomAssignment.classroom_id == classroom_id)
        .order_by(ClassroomAssignment.created_at.desc(), ClassroomAssignment.id.desc())
    ).all()
    tasks = {task.id: task for task, _, _ in rows}
    if not tasks:
        return []

    # Historical coverage is per artifact. Task evidence is per current member
    # and assignment. Students only need their own sessions, including those
    # outside the recent-session list's limit.
    ever_forked: dict[str, set[str]] = defaultdict(set)
    progress: dict[int, dict[str, dict]] = defaultdict(dict)
    ids = list(joined) if user.role == "teacher" else [user.id]
    forks = session.exec(
        select(LearningSession.id, LearningSession.user_id, LearningSession.created_at,
               LearningSession.plan_json, LearningTurn.content_md)
        .join(LearningTurn, LearningTurn.session_id == LearningSession.id)
        .where(LearningSession.user_id.in_(ids), LearningTurn.mode == "share_fork", LearningTurn.role == "assistant")
        .order_by(LearningSession.updated_at.desc(), LearningSession.id.desc())
    )
    for session_id, sid, created_at, raw_plan, opening in forks:
        try:
            plan = json.loads(raw_plan)
        except (TypeError, ValueError):
            plan = {}
        source = plan.get("share_source") if isinstance(plan, dict) else None
        slug = source.get("slug") if isinstance(source, dict) else None
        if not slug:
            # Pre-v6 opening lines can establish history, never task progress.
            match = re.search(r"分享的实验(?:卡片|手稿)（v[0-9]+，\s*`?/share/([\w-]+)`?）", opening)
            if match:
                ever_forked[match.group(1)].add(sid)
            continue
        if not isinstance(slug, str):
            continue
        ever_forked[slug].add(sid)
        task_id = source.get("assignment_id")
        task = tasks.get(task_id) if type(task_id) is int else None
        if (
            not task or slug != task.share_slug
            or type(source.get("classroom_id")) is not int or source["classroom_id"] != classroom_id
            or sid not in joined
            or _as_utc(created_at) < max(_as_utc(task.created_at), _as_utc(joined[sid]))
        ):
            continue
        # Resume the most recently used valid copy, but deduplicate evidence
        # across all copies of this same task for the same student.
        record = progress[task_id].setdefault(sid, {
            "session_id": session_id, "interacted": False, "observed": False, "transfer_passed": False,
        })
        signals = stages.get(session_id, set())
        record["interacted"] |= bool(signals)
        record["observed"] |= "observe" in signals
        record["transfer_passed"] |= "transfer_passed" in signals

    assignments = []
    for task, kind, verified in rows:
        records = progress[task.id]
        item = {
            "id": task.id, "classroom_id": task.classroom_id,
            "share_slug": task.share_slug, "share_url": f"/share/{task.share_slug}",
            "title": task.title, "subject": task.subject, "artifact_kind": kind or "stem_scene",
            "teacher_verified": bool(verified), "instructions": task.instructions,
            "total_students": len(joined), "created_at": task.created_at.isoformat(),
        }
        if user.role == "teacher":
            item.update(
                ever_forked_students=len(ever_forked[task.share_slug]),
                forked_students=len(records),
                interacted_students=sum(r["interacted"] for r in records.values()),
                observed_students=sum(r["observed"] for r in records.values()),
                transfer_passed_students=sum(r["transfer_passed"] for r in records.values()),
            )
        else:
            item.update(my_progress=records.get(user.id), ever_forked=user.id in ever_forked[task.share_slug])
        assignments.append(item)
    return assignments


@router.get("/{classroom_id}/heatmap", summary="班级多租户共性误区热力图与互动实验作业进度（学生 × 知识点矩阵）")
def get_classroom_heatmap(
    classroom_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    cls, members = _classroom_for_reader(session, classroom_id, user)
    student_ids = [m.student_id for m in members]

    by_id = {s.id: s for s in session.exec(
        select(User.id, User.display_name, User.grade).where(User.id.in_(student_ids))
    )}
    joined = {m.student_id: m.joined_at for m in members if m.student_id in by_id}
    students = [by_id[sid] for sid in joined]
    assignment_stages: dict[int, set[str]] = defaultdict(set)

    # Aggregate misconception & mastery signals per (student, concept)
    concept_meta: dict[str, dict] = {}
    # Session and graph titles can contain names or free-form private questions.
    # Students may see curriculum labels and their own titles, never a peer's raw text.
    visible_labels: set[str] = set()
    stu_wrong_map: dict[tuple[str, str], int] = defaultdict(int)
    stu_mastery_map: dict[tuple[str, str], str] = {}
    stu_transfer_fail: dict[tuple[str, str], int] = defaultdict(int)
    stu_transfer_pass: dict[tuple[str, str], int] = defaultdict(int)

    if student_ids:
        wrong_query = (
            select(WrongQuestion.student_id, WrongQuestion.mastered, Question.knowledge_point, Quiz.subject)
            .select_from(WrongQuestion)
            .join(Question, WrongQuestion.question_id == Question.id)
            .join(Quiz, Question.quiz_id == Quiz.id)
            .where(WrongQuestion.student_id.in_(student_ids))
        )
        if cls.subject and cls.subject != "all":
            wrong_query = wrong_query.where(Quiz.subject == cls.subject)
        for w in session.exec(wrong_query):
            kp = (w.knowledge_point or "").strip()
            if not kp:
                continue
            concept_meta.setdefault(kp, {"key": kp, "label": kp, "subject": w.subject or cls.subject or "physics"})
            visible_labels.add(kp)
            if not w.mastered:
                stu_wrong_map[(w.student_id, kp)] += 1
            elif (w.student_id, kp) not in stu_mastery_map:
                stu_mastery_map[(w.student_id, kp)] = "mastered"

        junk_tokens = (
            "离线测试模式",
            "已收到你的问题",
            "本课核心主干已完成",
            "先通过下面",
            "确认你已握紧",
            "递进节点",
        )

        def _normalize_heatmap_concept(raw: str) -> str:
            kp = (raw or "").replace("**", "").strip()
            for prefix in ("复刻 · ", "复刻·", "动态实验：", "动态实验:"):
                if kp.startswith(prefix):
                    kp = kp[len(prefix):].strip()
            if not kp or len(kp) < 3 or kp in {"你好", "您好", "测试"}:
                return ""
            if kp.startswith(("先通过", "请", "帮我", "给我", "如何", "为什么")):
                return ""
            if any(ch in kp for ch in ("?", "？")) and len(kp) > 14:
                return ""
            if any(j in kp for j in junk_tokens):
                return ""
            return kp[:26]

        graph_query = (
            select(ExtractedConceptNode.user_id, ExtractedConceptNode.title,
                   ExtractedConceptNode.subject, ExtractedConceptNode.mastery)
            .where(ExtractedConceptNode.user_id.in_(student_ids))
        )
        if cls.subject and cls.subject != "all":
            graph_query = graph_query.where(ExtractedConceptNode.subject == cls.subject)
        for gn in session.exec(graph_query):
            kp = _normalize_heatmap_concept(gn.title)
            if not kp:
                continue
            concept_meta.setdefault(kp, {"key": kp, "label": kp, "subject": gn.subject or "physics"})
            if gn.user_id == user.id:
                visible_labels.add(kp)
            prev = stu_mastery_map.get((gn.user_id, kp))
            if gn.mastery == "mastered" or prev != "mastered":
                stu_mastery_map[(gn.user_id, kp)] = gn.mastery

        ev_rows = session.exec(
            select(LearningEvidence.session_id, LearningEvidence.user_id, LearningEvidence.node_id,
                   LearningEvidence.stage, LearningEvidence.is_verified, LearningSession.subject, LearningSession.title)
            .join(LearningSession, LearningEvidence.session_id == LearningSession.id)
            .where(
                LearningEvidence.user_id.in_(student_ids),
                LearningEvidence.user_id == LearningSession.user_id,
                LearningEvidence.created_at >= LearningSession.created_at,
            )
        )
        for ev in ev_rows:
            # An explicitly assigned experiment may be outside the class subject.
            if ev.stage in {"predict", "observe", "explain", "transfer"}:
                assignment_stages[ev.session_id].add(ev.stage)
                if ev.stage == "transfer" and ev.is_verified:
                    assignment_stages[ev.session_id].add("transfer_passed")
            if cls.subject and cls.subject != "all" and ev.subject != cls.subject:
                continue
            kp = _normalize_heatmap_concept(ev.title or ev.node_id or "")
            if not kp:
                continue
            concept_meta.setdefault(kp, {"key": kp, "label": kp, "subject": ev.subject or "physics"})
            if ev.user_id == user.id:
                visible_labels.add(kp)
            if ev.stage == "transfer":
                if ev.is_verified:
                    stu_transfer_pass[(ev.user_id, kp)] += 1
                    stu_mastery_map[(ev.user_id, kp)] = "mastered"
                else:
                    stu_transfer_fail[(ev.user_id, kp)] += 1
            elif (ev.user_id, kp) not in stu_mastery_map:
                stu_mastery_map[(ev.user_id, kp)] = "learning"

    # Rank top 10 concepts by misconception impact & coverage
    ranked_concepts = []
    for kp, meta in concept_meta.items():
        misconception_students = 0
        learning_students = 0
        mastered_students = 0
        total_wrongs = 0
        for stu in students:
            w_cnt = stu_wrong_map.get((stu.id, kp), 0)
            tf_fail = stu_transfer_fail.get((stu.id, kp), 0)
            tf_pass = stu_transfer_pass.get((stu.id, kp), 0)
            m_state = stu_mastery_map.get((stu.id, kp))
            total_wrongs += w_cnt
            if w_cnt > 0 or (tf_fail > 0 and tf_pass == 0):
                misconception_students += 1
            elif m_state == "mastered" or tf_pass > 0:
                mastered_students += 1
            elif m_state == "learning":
                learning_students += 1

        denom = max(1, len(students))
        risk_score = int(round(((misconception_students * 1.0 + learning_students * 0.35) / denom) * 100))
        severity = "high" if risk_score >= 50 or misconception_students >= 2 else ("medium" if risk_score >= 20 else "low")
        ranked_concepts.append(
            {
                "key": kp,
                "label": meta["label"],
                "subject": meta["subject"],
                "misconception_students": misconception_students,
                "learning_students": learning_students,
                "mastered_students": mastered_students,
                "total_wrongs": total_wrongs,
                "risk_score": min(100, risk_score),
                "severity": severity,
            }
        )

    ranked_concepts.sort(key=lambda c: (-c["risk_score"], -c["total_wrongs"], c["label"]))
    top_concepts = ranked_concepts[:10]

    # Keep the cohort totals independent of which personal rows can be returned.
    visible_concepts = [c for c in top_concepts if user.role == "teacher" or c["key"] in visible_labels]

    matrix = []
    total_active_cells = 0
    total_mastered_cells = 0
    for stu in students:
        include_row = user.role == "teacher" or stu.id == user.id
        cells = []
        for c in top_concepts:
            kp = c["key"]
            w_cnt = stu_wrong_map.get((stu.id, kp), 0)
            tf_fail = stu_transfer_fail.get((stu.id, kp), 0)
            tf_pass = stu_transfer_pass.get((stu.id, kp), 0)
            m_state = stu_mastery_map.get((stu.id, kp))
            if w_cnt > 0 or (tf_fail > 0 and tf_pass == 0):
                state = 1
                state_label = f"存在误区（错题 {w_cnt} / 迁移未过 {tf_fail}）"
                total_active_cells += 1
            elif m_state == "mastered" or tf_pass > 0:
                state = 3
                state_label = "迁移验证已掌握"
                total_active_cells += 1
                total_mastered_cells += 1
            elif m_state == "learning":
                state = 2
                state_label = "探究中 · 待过迁移题"
                total_active_cells += 1
            else:
                state = 0
                state_label = "尚未涉足"
            if not include_row or (user.role != "teacher" and kp not in visible_labels):
                continue
            cells.append(
                {
                    "concept_key": kp,
                    "state": state,
                    "state_label": state_label,
                    "wrongs": w_cnt,
                    "transfer_verified": state == 3,
                }
            )
        if not include_row:
            continue
        matrix.append(
            {
                "student_id": stu.id,
                "display_name": stu.display_name,
                "grade": stu.grade,
                "cells": cells,
            }
        )

    assignments_out = _classroom_assignments(session, classroom_id, user, joined, assignment_stages)

    return {
        "classroom_id": classroom_id,
        "classroom_name": cls.name,
        "concepts": visible_concepts,
        "matrix": matrix,
        "assignments": assignments_out,
        "summary": {
            "student_count": len(students),
            "concept_count": len(top_concepts),
            "high_risk_concepts": sum(1 for c in top_concepts if c["severity"] == "high"),
            "avg_mastery_pct": round((total_mastered_cells / max(1, total_active_cells)) * 100, 1)
            if total_active_cells
            else 0.0,
        },
    }


@router.post("/{classroom_id}/assignments", status_code=status.HTTP_201_CREATED, summary="教师一键布置交互实验卡片给全班")
def create_classroom_assignment(
    classroom_id: int,
    body: AssignmentCreateRequest,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    cls = session.get(Classroom, classroom_id)
    if not cls or cls.teacher_id != teacher.id:
        raise HTTPException(status_code=403, detail="班级不存在或无权向该班级布置实验")
    slug = body.share_slug.strip().lower()
    sh = session.exec(select(SharedArtifact).where(SharedArtifact.slug == slug)).first()
    if not sh:
        raise HTTPException(status_code=404, detail=f"未找到分享实验卡片：{slug}")

    row = ClassroomAssignment(
        classroom_id=classroom_id,
        teacher_id=teacher.id,
        share_slug=sh.slug,
        title=(body.title or sh.title).strip()[:200],
        subject=sh.subject,
        instructions=body.instructions.strip()[:800],
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return {
        "id": row.id,
        "classroom_id": row.classroom_id,
        "share_slug": row.share_slug,
        "share_url": f"/share/{row.share_slug}",
        "title": row.title,
        "subject": row.subject,
        "instructions": row.instructions,
        "created_at": row.created_at.isoformat(),
    }


@router.delete("/{classroom_id}/assignments/{assignment_id}", summary="教师撤回班级交互实验任务")
def delete_classroom_assignment(
    classroom_id: int,
    assignment_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    cls = session.get(Classroom, classroom_id)
    if not cls or cls.teacher_id != teacher.id:
        raise HTTPException(status_code=403, detail="无权管理该班级实验任务")
    row = session.get(ClassroomAssignment, assignment_id)
    if not row or row.classroom_id != classroom_id:
        raise HTTPException(status_code=404, detail="实验任务不存在")
    session.delete(row)
    session.commit()
    return {"deleted": True, "id": assignment_id}


@router.delete("/{classroom_id}", summary="教师解散自己创建的班级")
def delete_classroom(
    classroom_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    cls = session.get(Classroom, classroom_id)
    if not cls or cls.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="班级不存在或无权删除")
    for a in session.exec(select(ClassroomAssignment).where(ClassroomAssignment.classroom_id == classroom_id)).all():
        session.delete(a)
    for m in session.exec(select(ClassroomMember).where(ClassroomMember.classroom_id == classroom_id)).all():
        session.delete(m)
    session.flush()
    session.delete(cls)
    session.commit()
    return {"deleted": True, "id": classroom_id}
