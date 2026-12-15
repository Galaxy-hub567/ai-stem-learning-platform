import secrets
import string
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, status
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user, require_student, require_teacher
from app.models import (
    Answer,
    Classroom,
    ClassroomMember,
    ProvinceProfile,
    Question,
    Submission,
    User,
    WrongQuestion,
)
from app.schemas import ClassroomCreateRequest, ClassroomJoinRequest, ClassroomOut

router = APIRouter(prefix="/api/classrooms", tags=["Classrooms & Cohort Management"])

_INVITE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _gen_invite_code(session: Session) -> str:
    for _ in range(20):
        code = "ZX" + "".join(secrets.choice(_INVITE_CHARS) for _ in range(4))
        exists = session.exec(select(Classroom).where(Classroom.invite_code == code)).first()
        if not exists:
            return code
    return "ZX" + secrets.token_hex(3).upper()


def _classroom_summary(session: Session, cls: Classroom) -> ClassroomOut:
    teacher = session.get(User, cls.teacher_id)
    members = session.exec(select(ClassroomMember).where(ClassroomMember.classroom_id == cls.id)).all()
    student_ids = [m.student_id for m in members]
    avg_acc = None
    if student_ids:
        subs = session.exec(select(Submission).where(Submission.student_id.in_(student_ids))).all()
        valid = [s for s in subs if s.max_score > 0]
        if valid:
            avg_acc = round(sum((s.total_score / s.max_score) * 100 for s in valid) / len(valid), 1)
    return ClassroomOut(
        id=cls.id,  # type: ignore[arg-type]
        name=cls.name,
        invite_code=cls.invite_code,
        teacher_id=cls.teacher_id,
        teacher_name=teacher.display_name if teacher else cls.teacher_id,
        subject=cls.subject,
        province_code=cls.province_code,
        grade=cls.grade,
        description=cls.description,
        member_count=len(student_ids),
        avg_accuracy_pct=avg_acc,
        created_at=cls.created_at,
    )


@router.get("", response_model=list[ClassroomOut], summary="获取当前用户的班级列表（教师看自建班级，学生看已加入班级）")
def list_classrooms(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    if user.role == "teacher":
        rows = session.exec(
            select(Classroom).where(Classroom.teacher_id == user.id).order_by(Classroom.created_at.desc())
        ).all()
    else:
        memberships = session.exec(select(ClassroomMember).where(ClassroomMember.student_id == user.id)).all()
        ids = [m.classroom_id for m in memberships]
        rows = (
            session.exec(select(Classroom).where(Classroom.id.in_(ids)).order_by(Classroom.created_at.desc())).all()
            if ids
            else []
        )
    return [_classroom_summary(session, c) for c in rows]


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

    existing = session.exec(
        select(ClassroomMember).where(
            ClassroomMember.classroom_id == cls.id,
            ClassroomMember.student_id == student.id,
        )
    ).first()
    if not existing:
        session.add(ClassroomMember(classroom_id=cls.id, student_id=student.id))  # type: ignore[arg-type]
        session.commit()
    return _classroom_summary(session, cls)


@router.get("/{classroom_id}", summary="查看班级详情、成员花名册与班级学情画像")
def get_classroom_detail(
    classroom_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    cls = session.get(Classroom, classroom_id)
    if not cls:
        raise HTTPException(status_code=404, detail="班级不存在")
    members = session.exec(
        select(ClassroomMember).where(ClassroomMember.classroom_id == classroom_id).order_by(ClassroomMember.joined_at.asc())
    ).all()
    student_ids = [m.student_id for m in members]
    if user.role == "teacher" and cls.teacher_id != user.id:
        raise HTTPException(status_code=403, detail="无权查看其他教师的班级")
    if user.role == "student" and user.id not in student_ids:
        raise HTTPException(status_code=403, detail="您尚未加入该班级")

    summary = _classroom_summary(session, cls).model_dump()
    roster = []
    kp_wrong_counts: dict[str, int] = defaultdict(int)

    for m in members:
        stu = session.get(User, m.student_id)
        if not stu:
            continue
        subs = session.exec(select(Submission).where(Submission.student_id == stu.id)).all()
        valid = [s for s in subs if s.max_score > 0]
        acc = round(sum((s.total_score / s.max_score) * 100 for s in valid) / len(valid), 1) if valid else None
        wrongs = session.exec(
            select(WrongQuestion, Question)
            .join(Question, WrongQuestion.question_id == Question.id)
            .where(WrongQuestion.student_id == stu.id, WrongQuestion.mastered == False)  # noqa: E712
        ).all()
        for _w, q in wrongs:
            kp_wrong_counts[q.knowledge_point] += 1

        roster.append(
            {
                "student_id": stu.id,
                "username": stu.username,
                "display_name": stu.display_name,
                "province_code": stu.province_code,
                "grade": stu.grade,
                "submission_count": len(subs),
                "avg_accuracy_pct": acc,
                "unmastered_wrongs": len(wrongs),
                "joined_at": m.joined_at,
            }
        )

    weak_kps = [
        {"knowledge_point": kp, "student_wrong_count": cnt}
        for kp, cnt in sorted(kp_wrong_counts.items(), key=lambda x: -x[1])[:8]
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


@router.delete("/{classroom_id}", summary="教师解散自己创建的班级")
def delete_classroom(
    classroom_id: int,
    teacher: User = Depends(require_teacher),
    session: Session = Depends(get_session),
):
    cls = session.get(Classroom, classroom_id)
    if not cls or cls.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="班级不存在或无权删除")
    for m in session.exec(select(ClassroomMember).where(ClassroomMember.classroom_id == classroom_id)).all():
        session.delete(m)
    session.flush()
    session.delete(cls)
    session.commit()
    return {"deleted": True, "id": classroom_id}
