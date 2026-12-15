import json
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.llm.chatgpt_oauth import (
    account_to_public,
    complete_manual_oauth_callback,
    ensure_fresh_chatgpt_token,
    fetch_chatgpt_models_for_token,
    get_chatgpt_oauth_status,
    revoke_chatgpt_account_remote,
    start_chatgpt_oauth_flow,
)
from app.models import ChatGPTAccount, User, UserLLMConfig, utc_now

router = APIRouter(prefix="/api/oauth/chatgpt", tags=["ChatGPT Browser OAuth Subscription"])


class StartOAuthRequest(BaseModel):
    allow_background: bool = False
    account_id: int | None = None


class ManualCallbackRequest(BaseModel):
    session_id: str = Field(min_length=4, max_length=128)
    callback_url: str = Field(min_length=4, max_length=4000)


class AccountPatchRequest(BaseModel):
    allow_background: bool


@router.get("/accounts", summary="列出当前用户已通过浏览器授权的 ChatGPT 订阅账号")
def list_chatgpt_accounts(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(ChatGPTAccount)
        .where(ChatGPTAccount.user_id == user.id)
        .order_by(ChatGPTAccount.is_active.desc(), ChatGPTAccount.updated_at.desc())
    ).all()
    accounts = [account_to_public(r) for r in rows]
    active = next((a for a in accounts if a["is_active"]), accounts[0] if accounts else None)
    return {
        "connected": len(accounts) > 0,
        "active_account": active,
        "accounts": accounts,
    }


@router.post("/start", summary="发起标准 OpenAI Dynamic Agent Client OAuth 2.0 PKCE 浏览器授权")
def start_oauth(
    body: StartOAuthRequest | None = None,
    user: User = Depends(get_current_user),
):
    return start_chatgpt_oauth_flow(
        user_id=user.id,
        allow_background=bool(body.allow_background) if body else False,
        account_id=body.account_id if body else None,
    )


@router.get("/status/{session_id}", summary="轮询当前 ChatGPT OAuth 浏览器授权会话状态")
def poll_oauth_status(
    session_id: str,
    user: User = Depends(get_current_user),
):
    return get_chatgpt_oauth_status(session_id, user.id)


@router.post("/callback-manual", summary="远程/容器环境下手动粘贴回调链接完成 OAuth 授权")
def manual_oauth_callback(
    body: ManualCallbackRequest,
    user: User = Depends(get_current_user),
):
    try:
        acct = complete_manual_oauth_callback(user.id, body.session_id, body.callback_url)
        return {"ok": True, "account": acct}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/accounts/{account_id}/select", summary="切换当前生效的 ChatGPT 授权账号")
def select_chatgpt_account(
    account_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(ChatGPTAccount).where(ChatGPTAccount.user_id == user.id)
    ).all()
    target = next((r for r in rows if r.id == account_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="ChatGPT 账号不存在")
    for r in rows:
        r.is_active = r.id == account_id
        session.add(r)
    session.commit()
    session.refresh(target)
    return account_to_public(target)


@router.patch("/accounts/{account_id}", summary="更新账号的后台任务授权开关")
def patch_chatgpt_account(
    account_id: int,
    body: AccountPatchRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    acct = session.get(ChatGPTAccount, account_id)
    if not acct or acct.user_id != user.id:
        raise HTTPException(status_code=404, detail="ChatGPT 账号不存在")
    acct.allow_background = body.allow_background
    acct.updated_at = utc_now()
    session.add(acct)
    session.commit()
    session.refresh(acct)
    return account_to_public(acct)


@router.post("/accounts/{account_id}/refresh-models", summary="使用已授权 OAuth 令牌刷新该账号可用 ChatGPT 模型列表")
def refresh_account_models(
    account_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    acct = session.get(ChatGPTAccount, account_id)
    if not acct or acct.user_id != user.id:
        raise HTTPException(status_code=404, detail="ChatGPT 账号不存在")
    try:
        acct = ensure_fresh_chatgpt_token(session, acct)
        models = fetch_chatgpt_models_for_token(acct.access_token, acct.chatgpt_account_id)
        acct.models_json = json.dumps(models, ensure_ascii=False)
        acct.updated_at = utc_now()
        session.add(acct)
        session.commit()
        session.refresh(acct)
        return account_to_public(acct)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.delete("/accounts/{account_id}", summary="断开并删除本地保存的 ChatGPT OAuth 授权账号")
def delete_chatgpt_account(
    account_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    acct = session.get(ChatGPTAccount, account_id)
    if not acct or acct.user_id != user.id:
        raise HTTPException(status_code=404, detail="ChatGPT 账号不存在")
    was_active = acct.is_active
    revoked = revoke_chatgpt_account_remote(acct)
    session.delete(acct)
    session.flush()

    remaining = session.exec(
        select(ChatGPTAccount)
        .where(ChatGPTAccount.user_id == user.id)
        .order_by(ChatGPTAccount.updated_at.desc())
    ).all()
    if was_active and remaining:
        remaining[0].is_active = True
        session.add(remaining[0])
    elif not remaining:
        cfg = session.get(UserLLMConfig, user.id)
        if cfg and cfg.provider == "chatgpt_oauth":
            session.delete(cfg)

    session.commit()
    return {"deleted": True, "id": account_id, "remote_revoked": revoked}
