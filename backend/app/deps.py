from fastapi import Depends, Header, HTTPException, status
from sqlmodel import Session

from app.database import get_session
from app.models import User


def get_current_user(
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
    session: Session = Depends(get_session),
) -> User:
    """Resolve active test user strictly from X-User-Id header (never global state)."""
    if not x_user_id or not x_user_id.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="缺少请求头 X-User-Id，请先选择测试用户（如 teacher_1 / student_a）",
        )
    user = session.get(User, x_user_id.strip())
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"用户不存在：{x_user_id}",
        )
    return user


def require_teacher(user: User = Depends(get_current_user)) -> User:
    if user.role != "teacher":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="仅教师/管理员角色可执行此操作",
        )
    return user


def require_student(user: User = Depends(get_current_user)) -> User:
    if user.role != "student":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="仅学生角色可执行此操作",
        )
    return user
