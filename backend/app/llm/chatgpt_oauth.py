"""
Direct Browser OAuth 2.0 PKCE Authorization & Streaming Client for ChatGPT Subscriptions.

Allows any user to click "Continue with ChatGPT", authenticate directly in their browser
on `auth.openai.com`, receive tokens via standard RFC 8252 loopback (`localhost:1455/auth/callback`)
or manual callback paste, manage multiple accounts/workspaces, auto-refresh tokens, and
stream responses directly from OpenAI's Responses endpoint — with ZERO CLI dependency.
"""
from __future__ import annotations

import base64
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import secrets
import threading
import time
from typing import Optional
from urllib.parse import parse_qs, urlencode, urlparse

import httpx
from sqlmodel import Session, select

from app.database import engine
from app.models import ChatGPTAccount, UserLLMConfig, utc_now

OAUTH_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann"
OAUTH_AUTHORIZE_URL = "https://auth.openai.com/oauth/authorize"
OAUTH_TOKEN_URL = "https://auth.openai.com/oauth/token"
OAUTH_REDIRECT_URI = "http://localhost:1455/auth/callback"
OAUTH_SCOPES = "openid profile email offline_access"

CHATGPT_RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses"
CHATGPT_MODELS_URL = "https://chatgpt.com/backend-api/codex/models"

DEFAULT_SUBSCRIPTION_MODELS = [
    {"id": "gpt-6.3-astra", "label": "GPT-6.3 Astra", "tier": "ChatGPT 订阅"},
    {"id": "gpt-6.2-sol", "label": "GPT-6.2 Sol", "tier": "ChatGPT 订阅"},
    {"id": "gpt-6.2-astra", "label": "GPT-6.2 Astra", "tier": "ChatGPT 订阅"},
    {"id": "gpt-6.1-sol", "label": "GPT-6.1 Sol", "tier": "ChatGPT 订阅"},
    {"id": "gpt-5.4", "label": "GPT-5.4", "tier": "ChatGPT 订阅"},
    {"id": "gpt-5", "label": "GPT-5", "tier": "ChatGPT 订阅"},
    {"id": "o4-mini", "label": "o4-mini", "tier": "ChatGPT 订阅"},
]

_FLOW_LOCK = threading.Lock()
_PENDING_FLOWS: dict[str, dict] = {}
_FLOW_BY_STATE: dict[str, str] = {}
_CALLBACK_SERVER: Optional[ThreadingHTTPServer] = None


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _decode_jwt_payload(token: str) -> dict:
    if not token or "." not in token:
        return {}
    parts = token.split(".")
    if len(parts) < 2:
        return {}
    seg = parts[1]
    pad = "=" * ((4 - len(seg) % 4) % 4)
    try:
        return json.loads(base64.urlsafe_b64decode(seg + pad).decode("utf-8", errors="replace"))
    except Exception:
        return {}


def _extract_account_claims(id_token: str, access_token: str) -> tuple[str, str, str]:
    claims = _decode_jwt_payload(id_token) or _decode_jwt_payload(access_token)
    email = str(claims.get("email") or "").strip()
    auth_block = claims.get("https://api.openai.com/auth") or {}
    if not isinstance(auth_block, dict):
        auth_block = {}
    acct_id = str(auth_block.get("chatgpt_account_id") or claims.get("sub") or "").strip()
    plan = str(auth_block.get("chatgpt_plan_type") or "plus").strip().lower()
    if not email:
        email = str(claims.get("name") or acct_id or "chatgpt-user")
    return email, acct_id, plan


def _utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _normalize_expires(expires_in: int | float | None) -> datetime:
    secs = int(expires_in or 3600)
    return _utc_now_naive() + timedelta(seconds=max(60, secs))


def _safe_models_list(raw: str) -> list[dict]:
    try:
        arr = json.loads(raw or "[]")
        if isinstance(arr, list) and arr:
            out = []
            for item in arr:
                if isinstance(item, dict) and item.get("id"):
                    out.append(item)
                elif isinstance(item, str) and item.strip():
                    out.append({"id": item.strip(), "label": item.strip(), "tier": "ChatGPT 订阅"})
            if out:
                return out
    except json.JSONDecodeError:
        pass
    return list(DEFAULT_SUBSCRIPTION_MODELS)


def fetch_chatgpt_models_for_token(access_token: str, account_id: str = "") -> list[dict]:
    headers = {
        "Authorization": f"Bearer {access_token}",
        "originator": "codex_cli_rs",
        "Accept": "application/json",
    }
    if account_id:
        headers["ChatGPT-Account-ID"] = account_id
    try:
        resp = httpx.get(
            f"{CHATGPT_MODELS_URL}?client_version=0.175.0",
            headers=headers,
            timeout=12,
        )
        if resp.status_code == 200:
            data = resp.json()
            raw_models = data.get("models", []) if isinstance(data, dict) else (data if isinstance(data, list) else [])
            out: list[dict] = []
            seen: set[str] = set()
            for item in raw_models:
                if not isinstance(item, dict):
                    continue
                slug = str(item.get("slug") or item.get("id") or "").strip()
                if not slug or slug in seen or "reserve" in slug.lower():
                    continue
                seen.add(slug)
                disp = str(item.get("display_name") or slug).strip()
                out.append({"id": slug, "label": disp, "tier": "ChatGPT 订阅"})
                if len(out) >= 16:
                    break
            if out:
                return out
    except Exception:
        pass
    return list(DEFAULT_SUBSCRIPTION_MODELS)


def _save_tokens_to_db(
    *,
    user_id: str,
    token_data: dict,
    allow_background: bool,
) -> dict:
    access_token = str(token_data.get("access_token") or "").strip()
    refresh_token = str(token_data.get("refresh_token") or "").strip()
    id_token = str(token_data.get("id_token") or "").strip()
    if not access_token:
        raise ValueError("OpenAI 未返回有效的 access_token")

    email, acct_id, plan = _extract_account_claims(id_token, access_token)
    expires_at = _normalize_expires(token_data.get("expires_in"))
    models = fetch_chatgpt_models_for_token(access_token, acct_id)

    with Session(engine) as session:
        # Deactivate other accounts for this user
        others = session.exec(
            select(ChatGPTAccount).where(ChatGPTAccount.user_id == user_id)
        ).all()
        existing = next(
            (
                a
                for a in others
                if (acct_id and a.chatgpt_account_id == acct_id) or (email and a.email == email)
            ),
            None,
        )
        for o in others:
            o.is_active = False
            session.add(o)

        if existing:
            existing.email = email
            existing.chatgpt_account_id = acct_id
            existing.plan_type = plan
            existing.access_token = access_token
            if refresh_token:
                existing.refresh_token = refresh_token
            existing.expires_at = expires_at
            existing.allow_background = allow_background
            existing.is_active = True
            existing.models_json = json.dumps(models, ensure_ascii=False)
            existing.updated_at = utc_now()
            acct = existing
        else:
            acct = ChatGPTAccount(
                user_id=user_id,
                email=email,
                chatgpt_account_id=acct_id,
                plan_type=plan,
                access_token=access_token,
                refresh_token=refresh_token,
                expires_at=expires_at,
                allow_background=allow_background,
                is_active=True,
                models_json=json.dumps(models, ensure_ascii=False),
            )
            session.add(acct)

        # Also activate chatgpt_oauth as the user's active model immediately
        default_model = models[0]["id"] if models else "gpt-6.3-astra"
        cfg = session.get(UserLLMConfig, user_id)
        if cfg:
            cfg.provider = "chatgpt_oauth"
            cfg.base_url = CHATGPT_RESPONSES_URL
            cfg.model_name = default_model
            cfg.api_key = "oauth-chatgpt"
            cfg.updated_at = utc_now()
            session.add(cfg)
        else:
            session.add(
                UserLLMConfig(
                    user_id=user_id,
                    provider="chatgpt_oauth",
                    base_url=CHATGPT_RESPONSES_URL,
                    model_name=default_model,
                    api_key="oauth-chatgpt",
                    temperature=0.3,
                    reasoning_effort="medium",
                )
            )

        session.commit()
        session.refresh(acct)
        return account_to_public(acct)


def account_to_public(acct: ChatGPTAccount) -> dict:
    return {
        "id": acct.id,
        "email": acct.email,
        "chatgpt_account_id": acct.chatgpt_account_id,
        "plan_type": acct.plan_type,
        "allow_background": acct.allow_background,
        "is_active": acct.is_active,
        "models": _safe_models_list(acct.models_json),
        "expires_at": acct.expires_at.isoformat(),
        "updated_at": acct.updated_at.isoformat(),
    }


def _exchange_code(code: str, code_verifier: str) -> dict:
    resp = httpx.post(
        OAUTH_TOKEN_URL,
        data={
            "grant_type": "authorization_code",
            "client_id": OAUTH_CLIENT_ID,
            "code": code,
            "code_verifier": code_verifier,
            "redirect_uri": OAUTH_REDIRECT_URI,
        },
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        timeout=25,
    )
    if resp.status_code >= 400:
        detail = resp.text[:260]
        raise RuntimeError(f"OpenAI OAuth 换取令牌失败（HTTP {resp.status_code}）：{detail}")
    return resp.json()


def _complete_flow_with_code(state: str, code: str) -> dict:
    with _FLOW_LOCK:
        sid = _FLOW_BY_STATE.get(state)
        flow = _PENDING_FLOWS.get(sid) if sid else None
    if not flow:
        raise ValueError("授权会话不存在或已过期，请回到知序学堂重新点击「Continue with ChatGPT」。")

    try:
        token_data = _exchange_code(code, flow["code_verifier"])
        acct_pub = _save_tokens_to_db(
            user_id=flow["user_id"],
            token_data=token_data,
            allow_background=bool(flow.get("allow_background", False)),
        )
        with _FLOW_LOCK:
            flow["status"] = "succeeded"
            flow["account"] = acct_pub
            flow["error"] = ""
        return acct_pub
    except Exception as exc:
        with _FLOW_LOCK:
            flow["status"] = "failed"
            flow["error"] = str(exc)
        raise


class _OAuthCallbackHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return  # Keep uvicorn logs clean

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path not in {"/auth/callback", "/callback"}:
            self.send_response(404)
            self.end_headers()
            return

        qs = parse_qs(parsed.query)
        err = (qs.get("error_description") or qs.get("error") or [""])[0]
        code = (qs.get("code") or [""])[0]
        state = (qs.get("state") or [""])[0]

        if err:
            with _FLOW_LOCK:
                sid = _FLOW_BY_STATE.get(state)
                if sid and sid in _PENDING_FLOWS:
                    _PENDING_FLOWS[sid]["status"] = "failed"
                    _PENDING_FLOWS[sid]["error"] = f"OpenAI 授权取消或失败：{err}"
            self._send_html(400, "授权未完成", f"OpenAI 返回错误：{err}", ok=False)
            return

        if not code or not state:
            self._send_html(400, "缺少授权参数", "回调 URL 中未包含 code 或 state，请返回重新发起授权。", ok=False)
            return

        try:
            acct = _complete_flow_with_code(state, code)
            self._send_html(
                200,
                "ChatGPT 授权成功",
                f"已连接账号 <b>{acct['email']}</b>（{acct['plan_type'].upper()}），可以关闭此窗口返回知序学堂。",
                ok=True,
            )
        except Exception as exc:
            self._send_html(500, "授权交换失败", str(exc), ok=False)

    def _send_html(self, status_code: int, title: str, message: str, ok: bool):
        accent = "#10b981" if ok else "#fb7185"
        body = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>{title} · 知序学堂</title>
<style>
body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#070b14;color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif}}
.card{{max-width:460px;padding:30px 28px;border-radius:16px;background:#0e1629;border:1px solid rgba(148,163,184,0.2);text-align:center;box-shadow:0 24px 60px rgba(0,0,0,0.45)}}
h1{{margin:0 0 12px;font-size:21px;color:{accent}}}
p{{margin:0 0 18px;font-size:14px;line-height:1.7;color:#cbd5e1}}
button{{padding:9px 18px;border-radius:9px;border:0;background:#2563d3;color:#fff;font-size:13.5px;font-weight:600;cursor:pointer}}
</style></head>
<body><div class="card"><h1>{title}</h1><p>{message}</p>
<button onclick="window.close()">关闭此窗口</button>
<script>{'setTimeout(() => window.close(), 1800);' if ok else ''}</script>
</div></body></html>""".encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def _ensure_loopback_server() -> bool:
    global _CALLBACK_SERVER
    with _FLOW_LOCK:
        if _CALLBACK_SERVER is not None:
            return True
        try:
            srv = ThreadingHTTPServer(("127.0.0.1", 1455), _OAuthCallbackHandler)
            srv.daemon_threads = True
            t = threading.Thread(target=srv.serve_forever, daemon=True, name="zhixu-chatgpt-oauth-1455")
            t.start()
            _CALLBACK_SERVER = srv
            return True
        except OSError:
            return False


def start_chatgpt_oauth_flow(user_id: str, allow_background: bool = False) -> dict:
    loopback_ready = _ensure_loopback_server()
    code_verifier = _b64url(secrets.token_bytes(48))
    code_challenge = _b64url(hashlib.sha256(code_verifier.encode("ascii")).digest())
    state = secrets.token_urlsafe(24)
    session_id = secrets.token_urlsafe(16)

    params = {
        "response_type": "code",
        "client_id": OAUTH_CLIENT_ID,
        "redirect_uri": OAUTH_REDIRECT_URI,
        "scope": OAUTH_SCOPES,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "id_token_add_organizations": "true",
        "codex_cli_simplified_flow": "true",
        "state": state,
    }
    auth_url = f"{OAUTH_AUTHORIZE_URL}?{urlencode(params)}"

    with _FLOW_LOCK:
        # Prune stale sessions (> 15 min)
        cutoff = time.time() - 900
        for old_sid in [k for k, v in _PENDING_FLOWS.items() if v.get("created_ts", 0) < cutoff]:
            old_st = _PENDING_FLOWS[old_sid].get("state")
            _PENDING_FLOWS.pop(old_sid, None)
            if old_st:
                _FLOW_BY_STATE.pop(old_st, None)

        _PENDING_FLOWS[session_id] = {
            "session_id": session_id,
            "user_id": user_id,
            "state": state,
            "code_verifier": code_verifier,
            "allow_background": allow_background,
            "status": "pending",
            "account": None,
            "error": "",
            "created_ts": time.time(),
        }
        _FLOW_BY_STATE[state] = session_id

    return {
        "session_id": session_id,
        "auth_url": auth_url,
        "redirect_uri": OAUTH_REDIRECT_URI,
        "loopback_ready": loopback_ready,
    }


def get_chatgpt_oauth_status(session_id: str, user_id: str) -> dict:
    with _FLOW_LOCK:
        flow = _PENDING_FLOWS.get(session_id)
        if not flow or flow.get("user_id") != user_id:
            return {"status": "expired", "account": None, "error": "授权会话已过期，请重新点击 Continue with ChatGPT"}
        return {
            "status": flow["status"],
            "account": flow["account"],
            "error": flow["error"],
        }


def complete_manual_oauth_callback(user_id: str, session_id: str, callback_input: str) -> dict:
    with _FLOW_LOCK:
        flow = _PENDING_FLOWS.get(session_id)
    if not flow or flow.get("user_id") != user_id:
        raise ValueError("授权会话无效或已过期，请重新发起授权。")

    text = callback_input.strip()
    if "code=" in text:
        qs = parse_qs(urlparse(text).query)
        code = (qs.get("code") or [""])[0]
        state = (qs.get("state") or [flow["state"]])[0]
    else:
        code = text
        state = flow["state"]

    if not code:
        raise ValueError("未在输入中找到授权 code，请完整粘贴浏览器跳转后的地址栏链接。")
    if state != flow["state"]:
        raise ValueError("state 校验不匹配，请使用本次授权跳转后的链接。")
    return _complete_flow_with_code(state, code)


def get_active_chatgpt_account(session: Session, user_id: str) -> Optional[ChatGPTAccount]:
    acct = session.exec(
        select(ChatGPTAccount)
        .where(ChatGPTAccount.user_id == user_id, ChatGPTAccount.is_active == True)  # noqa: E712
        .order_by(ChatGPTAccount.updated_at.desc())
    ).first()
    if acct:
        return acct
    return session.exec(
        select(ChatGPTAccount)
        .where(ChatGPTAccount.user_id == user_id)
        .order_by(ChatGPTAccount.updated_at.desc())
    ).first()


def ensure_fresh_chatgpt_token(session: Session, acct: ChatGPTAccount) -> ChatGPTAccount:
    if acct.expires_at > _utc_now_naive() + timedelta(seconds=120):
        return acct
    if not acct.refresh_token:
        raise RuntimeError("ChatGPT 授权令牌已过期且缺少 refresh_token，请在模型设置中重新点击 Continue with ChatGPT 授权。")

    resp = httpx.post(
        OAUTH_TOKEN_URL,
        data={
            "grant_type": "refresh_token",
            "client_id": OAUTH_CLIENT_ID,
            "refresh_token": acct.refresh_token,
        },
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        timeout=20,
    )
    if resp.status_code >= 400:
        raise RuntimeError(
            f"ChatGPT 授权刷新失败（HTTP {resp.status_code}），请在模型设置中重新点击 Continue with ChatGPT 授权。"
        )
    data = resp.json()
    acct.access_token = str(data.get("access_token") or acct.access_token)
    if data.get("refresh_token"):
        acct.refresh_token = str(data["refresh_token"])
    acct.expires_at = _normalize_expires(data.get("expires_in"))
    acct.updated_at = utc_now()
    session.add(acct)
    session.commit()
    session.refresh(acct)
    return acct


def _to_responses_input(messages: list[dict], image_data_url: Optional[str] = None) -> list[dict]:
    items: list[dict] = []
    for idx, msg in enumerate(messages):
        role = msg.get("role", "user")
        if role == "system":
            continue
        raw_content = msg.get("content", "")
        parts: list[dict] = []
        if isinstance(raw_content, list):
            for c in raw_content:
                if isinstance(c, dict) and c.get("type") == "text":
                    parts.append({"type": "input_text" if role == "user" else "output_text", "text": str(c.get("text", ""))})
                elif isinstance(c, dict) and c.get("type") == "image_url":
                    url = (c.get("image_url") or {}).get("url")
                    if url:
                        parts.append({"type": "input_image", "image_url": url})
        else:
            parts.append({"type": "input_text" if role == "user" else "output_text", "text": str(raw_content)})
        if image_data_url and idx == len(messages) - 1 and role == "user":
            parts.append({"type": "input_image", "image_url": image_data_url})
        items.append({"role": "assistant" if role == "assistant" else "user", "content": parts})
    return items or [{"role": "user", "content": [{"type": "input_text", "text": "你好"}]}]


def stream_chatgpt_oauth_responses(
    *,
    user_id: str,
    model_name: str,
    system_prompt: str,
    messages: list[dict],
    reasoning_effort: str = "medium",
    image_data_url: Optional[str] = None,
    timeout: int = 180,
) -> Iterator[str]:
    """Direct token-by-token HTTPS streaming using the user's browser-authorized ChatGPT OAuth token."""
    with Session(engine) as session:
        acct = get_active_chatgpt_account(session, user_id)
        if not acct:
            raise ValueError("尚未授权 ChatGPT 账号，请点击「模型设置 → Continue with ChatGPT」完成浏览器授权。")
        acct = ensure_fresh_chatgpt_token(session, acct)
        token = acct.access_token
        acct_id = acct.chatgpt_account_id

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
        "originator": "codex_cli_rs",
    }
    if acct_id:
        headers["ChatGPT-Account-ID"] = acct_id

    effort = reasoning_effort if reasoning_effort in {"low", "medium", "high"} else "medium"
    payload = {
        "model": model_name or "gpt-6.3-astra",
        "instructions": system_prompt.strip() or "你是知序学堂高中数理化名师，请用清晰、严谨且带规范 LaTeX 公式的中文作答。",
        "input": _to_responses_input(messages, image_data_url=image_data_url),
        "store": False,
        "stream": True,
        "reasoning": {"effort": effort},
    }

    emitted = False
    with httpx.Client(timeout=httpx.Timeout(timeout, connect=20.0)) as client:
        with client.stream("POST", CHATGPT_RESPONSES_URL, headers=headers, json=payload) as resp:
            if resp.status_code == 401:
                raise RuntimeError("ChatGPT 授权已失效（401），请在「模型设置」重新点击 Continue with ChatGPT 授权。")
            if resp.status_code == 429:
                raise RuntimeError("当前 ChatGPT 订阅已触及官方用量上限（429），请稍后再试或切换其他账号/API。")
            if resp.status_code >= 400:
                err_txt = resp.read().decode("utf-8", errors="replace")[:320]
                raise RuntimeError(f"ChatGPT 订阅接口调用失败（HTTP {resp.status_code}）：{err_txt}")

            for raw_line in resp.iter_lines():
                line = raw_line.strip()
                if not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if not data_str or data_str == "[DONE]":
                    continue
                try:
                    evt = json.loads(data_str)
                except json.JSONDecodeError:
                    continue
                etype = evt.get("type", "")
                if etype == "response.output_text.delta":
                    delta = evt.get("delta")
                    if isinstance(delta, str) and delta:
                        emitted = True
                        yield delta
                elif etype == "response.failed":
                    err_obj = (evt.get("response") or {}).get("error") or {}
                    raise RuntimeError(f"ChatGPT 响应失败：{err_obj.get('message') or err_obj or '未知错误'}")
                elif etype == "error":
                    raise RuntimeError(f"ChatGPT 流式错误：{evt.get('message') or evt}")

    if not emitted:
        raise ValueError("ChatGPT 未返回有效文本内容，请确认当前模型名受您的订阅计划支持。")


def run_chatgpt_oauth_responses(
    *,
    user_id: str,
    model_name: str,
    system_prompt: str,
    messages: list[dict],
    reasoning_effort: str = "medium",
    image_data_url: Optional[str] = None,
    timeout: int = 180,
) -> str:
    chunks = list(
        stream_chatgpt_oauth_responses(
            user_id=user_id,
            model_name=model_name,
            system_prompt=system_prompt,
            messages=messages,
            reasoning_effort=reasoning_effort,
            image_data_url=image_data_url,
            timeout=timeout,
        )
    )
    return "".join(chunks).strip()


def test_chatgpt_oauth_connection(user_id: str, model_name: str) -> tuple[bool, int, str, Optional[str]]:
    t0 = time.perf_counter()
    try:
        reply = run_chatgpt_oauth_responses(
            user_id=user_id,
            model_name=model_name or "gpt-6.3-astra",
            system_prompt="连通性测试",
            messages=[{"role": "user", "content": "请只回复 OK"}],
            reasoning_effort="low",
            timeout=35,
        )
        elapsed = int((time.perf_counter() - t0) * 1000)
        return True, elapsed, "ChatGPT OAuth 订阅直连正常", reply[:60]
    except Exception as exc:
        elapsed = int((time.perf_counter() - t0) * 1000)
        return False, elapsed, str(exc), None
