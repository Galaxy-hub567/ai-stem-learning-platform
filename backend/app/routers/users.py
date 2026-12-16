from fastapi import Request, APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from app.config import settings
from app.database import get_session
from app.deps import get_current_user
from app.models import ProvinceProfile, User
from app.schemas import UserOut, UserProfileUpdate

router = APIRouter(prefix="/api/users", tags=["Users"])


def _to_user_out(u: User) -> UserOut:
    return UserOut(
        id=u.id,
        username=u.username,
        display_name=u.display_name,
        role=u.role,
        province_code=u.province_code,
        grade=u.grade,
    )


@router.get("", response_model=list[UserOut], summary="获取预置测试用户列表（用于多用户隔离演示）")
def list_users(request: Request, session: Session = Depends(get_session)):
    if not settings.allow_demo_auth:
        user = get_current_user(request.headers.get("Authorization"), None, session)
        if user.role != "teacher":
            return [_to_user_out(user)]
    users = session.exec(select(User).order_by(User.role.desc(), User.id)).all()
    return [_to_user_out(u) for u in users]


@router.get("/me", response_model=UserOut, summary="获取当前登录测试用户信息")
def get_me(user: User = Depends(get_current_user)):
    return _to_user_out(user)


@router.patch("/me/profile", response_model=UserOut, summary="更新当前用户的目标省份或年级")
def update_my_profile(
    body: UserProfileUpdate,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    if body.province_code is not None:
        code = body.province_code.upper()
        if not session.get(ProvinceProfile, code):
            raise HTTPException(status_code=400, detail=f"无效的省份代码：{body.province_code}")
        user.province_code = code
    if body.grade is not None:
        user.grade = body.grade
    session.add(user)
    session.commit()
    session.refresh(user)
    return _to_user_out(user)
