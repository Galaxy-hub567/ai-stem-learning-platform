import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from pydantic import BaseModel, Field

from app.config import settings
from app.database import get_session
from app.deps import get_current_user
from app.models import ProvinceProfile, User
from app.schemas import AuthLoginRequest, AuthRegisterRequest, AuthTokenResponse, UserOut
from app.security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def _user_out(u: User) -> UserOut:
    return UserOut(
        id=u.id,
        username=u.username,
        display_name=u.display_name,
        role=u.role,
        province_code=u.province_code,
        grade=u.grade,
    )


RESERVED_USERNAMES = frozenset({"__orrery_system__", "system_ai"})


@router.post("/register", response_model=AuthTokenResponse, status_code=status.HTTP_201_CREATED, summary="注册新账号（学生或教师角色）")
def register_user(
    body: AuthRegisterRequest,
    session: Session = Depends(get_session),
):
    uname = body.username.strip().lower()
    if uname in RESERVED_USERNAMES:
        raise HTTPException(status_code=409, detail="该系统保留用户名不可注册，请更换其他登录账号")
    exists = session.exec(select(User).where(User.username == uname)).first()
    if exists:
        raise HTTPException(status_code=409, detail="该用户名已被注册，请更换用户名或直接登录")

    prov_code = body.province_code.strip().upper() or "GD"
    if not session.get(ProvinceProfile, prov_code):
        raise HTTPException(status_code=400, detail=f"不支持的省份考区代码：{prov_code}")

    uid = f"{body.role}_{uuid.uuid4().hex[:10]}"
    user = User(
        id=uid,
        username=uname,
        display_name=body.display_name.strip(),
        role=body.role,
        province_code=prov_code,
        grade=body.grade,
        password_hash=hash_password(body.password),
    )
    session.add(user)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="该用户名已被注册，请更换用户名或直接登录",
        ) from exc
    session.refresh(user)
    token = create_access_token(user.id, user.role)
    return AuthTokenResponse(access_token=token, user=_user_out(user))


@router.post("/login", response_model=AuthTokenResponse, summary="用户名密码登录")
def login_user(
    body: AuthLoginRequest,
    session: Session = Depends(get_session),
):
    ident = body.username.strip().lower()
    user = session.exec(select(User).where(User.username == ident)).first()
    if not user:
        # Also allow login via demo user id (e.g. student_a / teacher_1)
        user = session.get(User, body.username.strip())
    if not user or not verify_password(body.password, user.password_hash):
        detail = "用户名或密码错误"
        if settings.allow_demo_auth:
            detail += "（演示账号默认密码为 123456）"
        raise HTTPException(status_code=401, detail=detail)
    token = create_access_token(user.id, user.role)
    return AuthTokenResponse(access_token=token, user=_user_out(user))


@router.get("/me", response_model=UserOut, summary="获取当前已认证用户信息")
def auth_me(user: User = Depends(get_current_user)):
    return _user_out(user)


@router.post("/logout")
def logout():
    return {"ok": True}


class GuestLoginRequest(BaseModel):
    province_code: str = Field(default="GD", max_length=12)
    grade: str = Field(default="高三", max_length=16)


@router.post("/guest", response_model=AuthTokenResponse, status_code=status.HTTP_201_CREATED, summary="免注册快速体验（创建临时学生体验账号并签发令牌）")
def guest_login(
    body: GuestLoginRequest | None = None,
    session: Session = Depends(get_session),
):
    if not settings.guest_login_enabled:
        raise HTTPException(status_code=403, detail="当前服务未开放访客体验，请注册或登录。")
    req = body or GuestLoginRequest()
    prov_code = (req.province_code or "GD").strip().upper()
    if not session.get(ProvinceProfile, prov_code):
        prov_code = "GD" if session.get(ProvinceProfile, "GD") else "ALL"
    grade = req.grade if req.grade in {"高一", "高二", "高三"} else "高三"
    suffix = uuid.uuid4().hex[:8]
    uid = f"guest_{suffix}"
    user = User(
        id=uid,
        username=f"guest_{suffix}",
        display_name="体验同学",
        role="student",
        province_code=prov_code,
        grade=grade,
        password_hash=hash_password(uuid.uuid4().hex),
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    token = create_access_token(user.id, user.role)
    return AuthTokenResponse(access_token=token, user=_user_out(user))


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=6, max_length=128)


@router.post("/change-password")
def change_password(
    body: ChangePasswordRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="当前密码错误")
    user.password_hash = hash_password(body.new_password)
    session.commit()
    return {"ok": True}
