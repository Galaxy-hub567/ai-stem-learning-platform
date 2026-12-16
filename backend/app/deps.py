from fastapi import Depends, Header, HTTPException, status
from sqlmodel import Session

from app.config import settings
from app.database import get_session
from app.models import User
from app.security import decode_access_token


def get_current_user(
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
    session: Session = Depends(get_session),
) -> User:
    """
    Resolve active user from either:
    1) `Authorization: Bearer <token>` (real registered / logged-in account)
    2) `X-User-Id` header (demo quick-switch & automated concurrency tests)
    Never relies on global mutable state.
    """
    login_required = "正式环境请先登录账号"
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
        payload = decode_access_token(token)
        if not payload:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="登录凭证无效或已过期，请重新登录" if settings.allow_demo_auth else login_required,
            )
        user = session.get(User, str(payload["sub"]))
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="账号不存在或已被删除，请重新登录" if settings.allow_demo_auth else login_required,
            )
        return user

    if not settings.allow_demo_auth:
        raise HTTPException(status_code=401, detail=login_required)
    if not x_user_id or not x_user_id.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="请先登录账号，或通过请求头 X-User-Id 指定演示用户",
        )
    user = session.get(User, x_user_id.strip())
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"用户不存在：{x_user_id}",
        )
    # Registered accounts must authenticate. Only the public seed accounts
    # (and passwordless local fixtures) support the demo identity switch.
    if user.password_hash and user.id not in {"teacher_1", "student_a", "student_b", "student_c"}:
        raise HTTPException(status_code=401, detail="请用账号登录")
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
