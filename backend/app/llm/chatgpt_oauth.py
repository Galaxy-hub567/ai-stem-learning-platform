"""
Official OpenAI Dynamic Agent Client OAuth 2.0 PKCE Authorization & Direct Streaming Client
(aligned with LearnHarness `electron/chatgpt.cjs` + `src/agent/chatgpt-stream.ts`).

Protocol:
  - Issuer:    https://auth.openai.com
  - Resource:  https://api.openai.com/v1
  - Authorize: https://auth.openai.com/api/accounts/authorize
  - Token:     https://auth.openai.com/api/accounts/oauth/token
  - Scopes:    openid profile email offline_access resource.invoke chatgpt.tokens.use.direct
  - Loopback:  ephemeral free port on 127.0.0.1:<port>/auth/callback (zero port collisions)
  - Inference: direct HTTPS streaming to https://api.openai.com/v1/responses (store=False, stream=True)
  - Models:    direct discovery from https://api.openai.com/v1/models
"""
from __future__ import annotations

import base64
from collections.abc import Callable, Iterator
import contextlib
from datetime import datetime, timedelta, timezone
import hashlib
import html
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import threading
import time
from typing import Optional
from urllib.parse import parse_qs, urlencode, urlparse
import uuid

import httpx
from sqlmodel import Session, select

from app.config import PROJECT_ROOT, settings
from app.database import engine
from app.models import ChatGPTAccount, UserLLMConfig, utc_now

ISSUER = "https://auth.openai.com"
RESOURCE = "https://api.openai.com/v1"
OAUTH_AUTHORIZE_URL = f"{ISSUER}/api/accounts/authorize"
OAUTH_TOKEN_URL = f"{ISSUER}/api/accounts/oauth/token"
OAUTH_SCOPES = [
    "openid",
    "profile",
    "email",
    "offline_access",
    "resource.invoke",
    "chatgpt.tokens.use.direct",
]

CHATGPT_RESPONSES_URL = f"{RESOURCE}/responses"
CHATGPT_MODELS_URL = f"{RESOURCE}/models"

DEFAULT_SUBSCRIPTION_MODELS = [
    {"id": "gpt-6.3-astra", "label": "GPT-6.3 Astra", "tier": "ChatGPT 订阅"},
    {"id": "gpt-6.2-sol", "label": "GPT-6.2 Sol", "tier": "ChatGPT 订阅"},
    {"id": "gpt-6.2-astra", "label": "GPT-6.2 Astra", "tier": "ChatGPT 订阅"},
    {"id": "gpt-6.1-sol", "label": "GPT-6.1 Sol", "tier": "ChatGPT 订阅"},
    {"id": "gpt-5.4", "label": "GPT-5.4", "tier": "ChatGPT 订阅"},
    {"id": "gpt-5", "label": "GPT-5", "tier": "ChatGPT 订阅"},
    {"id": "o4-mini", "label": "o4-mini", "tier": "ChatGPT 订阅"},
]

_FLOW_TTL_SECONDS = 600
_VALID_FLOW_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")

# Process-local registry ONLY for loopback callback HTTP servers + TTL timers owned by this worker.
# All OAuth flow state lives on disk under `settings.upload_path.parent / ".oauth_flows"` so
# multi-worker deployments (`uvicorn --workers 2`) share pending flows & status seamlessly.
_LOCAL_SERVERS_LOCK = threading.Lock()
_LOCAL_SERVERS: dict[str, tuple[ThreadingHTTPServer, threading.Timer]] = {}

# Per-account refresh locks to serialize rotating OAuth refresh_token calls
_REFRESH_LOCKS_GUARD = threading.Lock()
_REFRESH_LOCKS: dict[str, threading.Lock] = {}

_HOST_ID_FILE = PROJECT_ROOT / ".zhixu_oauth_host_id"


def _oauth_flows_dir() -> Path:
    d = settings.upload_path.parent / ".oauth_flows"
    d.mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass
    return d


def _is_valid_flow_token(token: str) -> bool:
    return isinstance(token, str) and bool(_VALID_FLOW_TOKEN_RE.fullmatch(token))


def _safe_flow_path(filename: str) -> Optional[Path]:
    flow_dir = _oauth_flows_dir()
    candidate = (flow_dir / filename).resolve()
    try:
        if candidate.parent != flow_dir.resolve():
            return None
    except OSError:
        return None
    return candidate


def _state_flow_path(state: str) -> Optional[Path]:
    if not _is_valid_flow_token(state):
        return None
    return _safe_flow_path(f"{state}.json")


def _session_status_path(session_id: str) -> Optional[Path]:
    if not _is_valid_flow_token(session_id):
        return None
    return _safe_flow_path(f"session_{session_id}.json")


def _atomic_write_json(path: Path, data: dict) -> None:
    tmp_path = path.parent / f".tmp.{path.name}.{uuid.uuid4().hex}"
    payload = json.dumps(data, ensure_ascii=False)
    tmp_path.write_text(payload, encoding="utf-8")
    if os.name != "nt":
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
    os.replace(tmp_path, path)


def _write_pending_flow(state: str, flow: dict) -> None:
    path = _state_flow_path(state)
    if path is None:
        raise ValueError("非法的 OAuth state 标识")
    _atomic_write_json(path, flow)


def _write_session_status(session_id: str, status_data: dict) -> None:
    path = _session_status_path(session_id)
    if path is None:
        return
    _atomic_write_json(path, status_data)


def _read_session_status(session_id: str) -> Optional[dict]:
    path = _session_status_path(session_id)
    if path is None or not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    if time.time() - float(data.get("created_ts", 0)) > _FLOW_TTL_SECONDS:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass
        return None
    return data


def _consume_pending_flow(state: str) -> Optional[dict]:
    """Atomically claim and unlink `{state}.json` so a state token can only be consumed once across workers."""
    src = _state_flow_path(state)
    if src is None:
        return None
    claim = src.parent / f".claim.{state}.{uuid.uuid4().hex}"
    try:
        os.replace(src, claim)
    except OSError:
        return None
    try:
        data = json.loads(claim.read_text(encoding="utf-8"))
    except Exception:
        return None
    finally:
        try:
            claim.unlink(missing_ok=True)
        except OSError:
            pass
    if not isinstance(data, dict):
        return None
    if time.time() - float(data.get("created_ts", 0)) > _FLOW_TTL_SECONDS:
        return None
    return data


def _prune_expired_flow_files() -> None:
    flow_dir = _oauth_flows_dir()
    now = time.time()
    try:
        entries = list(flow_dir.iterdir())
    except OSError:
        return
    for p in entries:
        if not p.is_file():
            continue
        name = p.name
        if name.endswith(".lock"):
            continue
        if name.startswith((".tmp.", ".claim.")):
            try:
                if now - p.stat().st_mtime > _FLOW_TTL_SECONDS:
                    p.unlink(missing_ok=True)
            except OSError:
                pass
            continue
        if not name.endswith(".json"):
            continue
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            created = float(data.get("created_ts", 0)) if isinstance(data, dict) else 0.0
            if now - created > _FLOW_TTL_SECONDS:
                p.unlink(missing_ok=True)
        except Exception:
            try:
                if now - p.stat().st_mtime > _FLOW_TTL_SECONDS:
                    p.unlink(missing_ok=True)
            except OSError:
                pass


def _get_account_refresh_lock(acct_key: str) -> threading.Lock:
    with _REFRESH_LOCKS_GUARD:
        lock = _REFRESH_LOCKS.get(acct_key)
        if lock is None:
            lock = threading.Lock()
            _REFRESH_LOCKS[acct_key] = lock
        return lock


@contextlib.contextmanager
def _account_refresh_file_lock(acct_key: str, timeout_s: float = 30.0) -> Iterator[None]:
    safe_key = re.sub(r"[^A-Za-z0-9_-]", "_", acct_key)[:80] or "default"
    lock_path = _oauth_flows_dir() / f".refresh_{safe_key}.lock"
    fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR)
    locked = False
    try:
        deadline = time.monotonic() + timeout_s
        if os.name == "nt":
            import msvcrt

            while True:
                try:
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                    locked = True
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise RuntimeError("等待 ChatGPT 令牌刷新锁超时，请稍后重试。")
                    time.sleep(0.05)
        else:
            import fcntl

            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    locked = True
                    break
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        raise RuntimeError("等待 ChatGPT 令牌刷新锁超时，请稍后重试。")
                    time.sleep(0.05)
        yield
    finally:
        if locked:
            try:
                if os.name == "nt":
                    import msvcrt

                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl

                    fcntl.flock(fd, fcntl.LOCK_UN)
            except OSError:
                pass
        try:
            os.close(fd)
        except OSError:
            pass


def _get_host_id() -> str:
    try:
        if _HOST_ID_FILE.exists():
            val = _HOST_ID_FILE.read_text(encoding="utf-8").strip()
            if val.startswith("urn:uuid:"):
                return val
    except OSError:
        pass
    new_id = f"urn:uuid:{uuid.uuid4()}"
    try:
        _HOST_ID_FILE.write_text(new_id, encoding="utf-8")
    except OSError:
        pass
    return new_id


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
    subject = str(claims.get("sub") or auth_block.get("chatgpt_account_id") or "").strip()
    plan = str(auth_block.get("chatgpt_plan_type") or "plus").strip().lower()
    if not email:
        email = str(claims.get("name") or subject or "ChatGPT account")
    return email, subject, plan


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _utc_now_aware() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_expires(expires_in: int | float | None) -> datetime:
    secs = int(expires_in or 3600)
    return _utc_now_aware() + timedelta(seconds=max(60, secs))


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


def fetch_chatgpt_models_for_token(access_token: str, _account_id: str = "") -> list[dict]:
    """Discover real account-entitled models directly from `https://api.openai.com/v1/models`."""
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    try:
        resp = httpx.get(CHATGPT_MODELS_URL, headers=headers, timeout=15)
        if resp.status_code == 200:
            body = resp.json()
            out: list[dict] = []
            seen: set[str] = set()
            # LearnHarness format: body.models[] with visibility === "list", slug, display_name
            if isinstance(body, dict) and isinstance(body.get("models"), list):
                for item in body["models"]:
                    if not isinstance(item, dict):
                        continue
                    if item.get("visibility") not in {None, "list"}:
                        continue
                    slug = str(item.get("slug") or item.get("id") or "").strip()
                    if not slug or slug in seen or "reserve" in slug.lower():
                        continue
                    seen.add(slug)
                    disp = str(item.get("display_name") or slug).strip()
                    out.append({"id": slug, "label": disp, "tier": "ChatGPT 订阅"})
            # Standard OpenAI list format fallback: body.data[]
            elif isinstance(body, dict) and isinstance(body.get("data"), list):
                for item in body["data"]:
                    if not isinstance(item, dict):
                        continue
                    slug = str(item.get("id") or "").strip()
                    if not slug or slug in seen:
                        continue
                    seen.add(slug)
                    out.append({"id": slug, "label": slug, "tier": "ChatGPT 订阅"})
            if out:
                return out[:24]
    except Exception:
        pass
    return list(DEFAULT_SUBSCRIPTION_MODELS)


def account_to_public(acct: ChatGPTAccount) -> dict:
    return {
        "id": acct.id,
        "email": acct.email,
        "chatgpt_account_id": acct.chatgpt_account_id,
        "oauth_client_id": acct.oauth_client_id,
        "plan_type": acct.plan_type,
        "allow_background": acct.allow_background,
        "is_active": acct.is_active,
        "models": _safe_models_list(acct.models_json),
        "expires_at": acct.expires_at.isoformat(),
        "updated_at": acct.updated_at.isoformat(),
    }


def _save_tokens_to_db(
    *,
    user_id: str,
    oauth_client_id: str,
    token_data: dict,
    allow_background: bool,
    expected_nonce: Optional[str] = None,
) -> dict:
    access_token = str(token_data.get("access_token") or "").strip()
    refresh_token = str(token_data.get("refresh_token") or "").strip()
    id_token = str(token_data.get("id_token") or "").strip()
    scope_str = str(token_data.get("scope") or " ".join(OAUTH_SCOPES)).strip()
    if not access_token or access_token.startswith("sk-"):
        raise ValueError("OpenAI 未返回有效的 ChatGPT OAuth access_token")

    if expected_nonce and id_token:
        claims = _decode_jwt_payload(id_token)
        if claims.get("nonce") and claims.get("nonce") != expected_nonce:
            raise ValueError("OpenAI ID Token nonce 校验失败，请重新发起授权。")

    email, subject, plan = _extract_account_claims(id_token, access_token)
    expires_at = _normalize_expires(token_data.get("expires_in"))
    models = fetch_chatgpt_models_for_token(access_token, subject)

    with Session(engine) as session:
        others = session.exec(
            select(ChatGPTAccount).where(ChatGPTAccount.user_id == user_id)
        ).all()
        existing = next(
            (
                a
                for a in others
                if (oauth_client_id and a.oauth_client_id == oauth_client_id)
                or (subject and a.chatgpt_account_id == subject)
                or (email and a.email == email)
            ),
            None,
        )
        for o in others:
            o.is_active = False
            session.add(o)

        if existing:
            existing.email = email
            existing.chatgpt_account_id = subject
            existing.oauth_client_id = oauth_client_id or existing.oauth_client_id
            existing.plan_type = plan
            existing.access_token = access_token
            if refresh_token:
                existing.refresh_token = refresh_token
            if id_token:
                existing.id_token = id_token
            existing.scopes = scope_str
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
                chatgpt_account_id=subject,
                oauth_client_id=oauth_client_id,
                plan_type=plan,
                access_token=access_token,
                refresh_token=refresh_token,
                id_token=id_token,
                scopes=scope_str,
                expires_at=expires_at,
                allow_background=allow_background,
                is_active=True,
                models_json=json.dumps(models, ensure_ascii=False),
            )
            session.add(acct)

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


def _exchange_code(client_id: str, code: str, code_verifier: str, redirect_uri: str) -> dict:
    resp = httpx.post(
        OAUTH_TOKEN_URL,
        data={
            "grant_type": "authorization_code",
            "client_id": client_id,
            "code": code,
            "code_verifier": code_verifier,
            "redirect_uri": redirect_uri,
            "resource": RESOURCE,
        },
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        timeout=20,
    )
    if resp.status_code >= 400:
        detail = resp.text[:260]
        raise RuntimeError(f"OpenAI OAuth 换取令牌失败（HTTP {resp.status_code}）：{detail}")
    return resp.json()


def _shutdown_local_server(state: str) -> None:
    with _LOCAL_SERVERS_LOCK:
        entry = _LOCAL_SERVERS.pop(state, None)
    if entry is None:
        return
    srv, timer = entry
    try:
        timer.cancel()
    except Exception:
        pass

    def _close() -> None:
        try:
            srv.shutdown()
        except Exception:
            pass
        try:
            srv.server_close()
        except Exception:
            pass

    threading.Thread(target=_close, daemon=True).start()


def _expire_local_flow(state: str, session_id: str) -> None:
    _shutdown_local_server(state)
    # Clean up expired flow file on TTL expiration if still untouched
    flow_path = _state_flow_path(state)
    if flow_path is not None and flow_path.exists():
        try:
            data = json.loads(flow_path.read_text(encoding="utf-8"))
            if time.time() - float(data.get("created_ts", 0)) >= _FLOW_TTL_SECONDS:
                flow_path.unlink(missing_ok=True)
        except Exception:
            pass
    sess_path = _session_status_path(session_id)
    if sess_path is not None and sess_path.exists():
        try:
            data = json.loads(sess_path.read_text(encoding="utf-8"))
            if data.get("status") == "pending" and time.time() - float(data.get("created_ts", 0)) >= _FLOW_TTL_SECONDS:
                sess_path.unlink(missing_ok=True)
        except Exception:
            pass


def _complete_flow_with_code(state: str, code: str, returned_client_id: str = "") -> dict:
    flow = _consume_pending_flow(state)
    if not flow:
        _shutdown_local_server(state)
        raise ValueError("授权会话不存在或已过期，请回到 Orrery 重新点击「Continue with ChatGPT」。")

    session_id = str(flow.get("session_id") or "")
    created_ts = float(flow.get("created_ts") or time.time())
    client_id = (returned_client_id or flow.get("selected_client_id") or "").strip()
    if not client_id or client_id == "dynamic_agent_client":
        err_msg = "OpenAI 回调中未返回有效的动态 client_id，请重试授权。"
        if session_id:
            _write_session_status(
                session_id,
                {
                    "session_id": session_id,
                    "user_id": flow["user_id"],
                    "state": state,
                    "selected_client_id": flow.get("selected_client_id", ""),
                    "status": "failed",
                    "account": None,
                    "error": err_msg,
                    "created_ts": created_ts,
                },
            )
        _shutdown_local_server(state)
        raise ValueError(err_msg)

    try:
        token_data = _exchange_code(client_id, code, flow["code_verifier"], flow["redirect_uri"])
        acct_pub = _save_tokens_to_db(
            user_id=flow["user_id"],
            oauth_client_id=client_id,
            token_data=token_data,
            allow_background=bool(flow.get("allow_background", False)),
            expected_nonce=flow.get("nonce"),
        )
        if session_id:
            _write_session_status(
                session_id,
                {
                    "session_id": session_id,
                    "user_id": flow["user_id"],
                    "state": state,
                    "selected_client_id": client_id,
                    "status": "succeeded",
                    "account": acct_pub,
                    "error": "",
                    "created_ts": created_ts,
                },
            )
        _shutdown_local_server(state)
        return acct_pub
    except Exception as exc:
        if session_id:
            _write_session_status(
                session_id,
                {
                    "session_id": session_id,
                    "user_id": flow["user_id"],
                    "state": state,
                    "selected_client_id": flow.get("selected_client_id", ""),
                    "status": "failed",
                    "account": None,
                    "error": str(exc),
                    "created_ts": created_ts,
                },
            )
        _shutdown_local_server(state)
        raise


def _make_callback_handler(expected_state: str):
    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            parsed = urlparse(self.path)
            if parsed.path != "/auth/callback":
                self.send_response(404)
                self.end_headers()
                return

            qs = parse_qs(parsed.query)
            err = (qs.get("error_description") or qs.get("error") or [""])[0]
            code = (qs.get("code") or [""])[0]
            state = (qs.get("state") or [""])[0]
            client_id = (qs.get("client_id") or [""])[0]

            if state != expected_state:
                self._send_html(400, "授权校验失败", "回调 state 与本次会话不匹配，请返回重新发起授权。", ok=False)
                return

            if err:
                flow = _consume_pending_flow(state)
                if flow and flow.get("session_id"):
                    _write_session_status(
                        str(flow["session_id"]),
                        {
                            "session_id": str(flow["session_id"]),
                            "user_id": flow.get("user_id", ""),
                            "state": state,
                            "selected_client_id": flow.get("selected_client_id", ""),
                            "status": "failed",
                            "account": None,
                            "error": f"OpenAI 授权取消或失败：{err}",
                            "created_ts": float(flow.get("created_ts") or time.time()),
                        },
                    )
                _shutdown_local_server(state)
                self._send_html(400, "授权未完成", f"OpenAI 返回错误：{err}", ok=False)
                return

            if not code:
                self._send_html(400, "缺少授权码", "回调 URL 缺少 code 参数。", ok=False)
                return

            try:
                acct = _complete_flow_with_code(state, code, client_id)
                safe_email = html.escape(str(acct.get("email") or ""), quote=True)
                safe_plan = html.escape(str(acct.get("plan_type") or "").upper(), quote=True)
                self._send_html(
                    200,
                    "ChatGPT 授权成功",
                    f"已连接账号 <b>{safe_email}</b>（{safe_plan}），可以直接关闭此标签页返回 Orrery。",
                    ok=True,
                    message_is_html=True,
                )
            except Exception as exc:
                self._send_html(500, "授权交换失败", str(exc), ok=False)

        def _send_html(
            self,
            status_code: int,
            title: str,
            message: str,
            ok: bool,
            *,
            message_is_html: bool = False,
        ):
            accent = "#10b981" if ok else "#fb7185"
            safe_title = html.escape(str(title), quote=True)
            safe_message = message if message_is_html else html.escape(str(message), quote=True)
            body = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>{safe_title} · Orrery</title>
<style>
body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#070b14;color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif}}
.card{{max-width:460px;padding:30px 28px;border-radius:16px;background:#0e1629;border:1px solid rgba(148,163,184,0.2);text-align:center;box-shadow:0 24px 60px rgba(0,0,0,0.45)}}
h1{{margin:0 0 12px;font-size:21px;color:{accent}}}
p{{margin:0 0 18px;font-size:14px;line-height:1.7;color:#cbd5e1}}
button{{padding:9px 18px;border-radius:9px;border:0;background:#2563d3;color:#fff;font-size:13.5px;font-weight:600;cursor:pointer}}
</style></head>
<body><div class="card"><h1>{safe_title}</h1><p>{safe_message}</p>
<button onclick="window.close()">关闭此窗口</button>
<script>{'setTimeout(() => window.close(), 1800);' if ok else ''}</script>
</div></body></html>""".encode("utf-8")
            self.send_response(status_code)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return _Handler


def start_chatgpt_oauth_flow(
    user_id: str,
    allow_background: bool = False,
    account_id: Optional[int] = None,
) -> dict:
    code_verifier = _b64url(secrets.token_bytes(32))
    code_challenge = _b64url(hashlib.sha256(code_verifier.encode("ascii")).digest())
    state = _b64url(secrets.token_bytes(32))
    nonce = _b64url(secrets.token_bytes(32))
    session_id = secrets.token_urlsafe(16)

    # Check if re-authorizing an existing saved dynamic client registration
    selected_acct: Optional[ChatGPTAccount] = None
    if account_id is not None:
        with Session(engine) as session:
            cand = session.get(ChatGPTAccount, account_id)
            if cand and cand.user_id == user_id and cand.oauth_client_id:
                selected_acct = cand

    # Bind an ephemeral free port on 127.0.0.1 (matches electron/chatgpt.cjs line 296)
    srv: Optional[ThreadingHTTPServer] = None
    loopback_ready = False
    redirect_uri = "http://127.0.0.1:1455/auth/callback"
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", 0), _make_callback_handler(state))
        srv.daemon_threads = True
        port = srv.server_address[1]
        redirect_uri = f"http://127.0.0.1:{port}/auth/callback"
        threading.Thread(target=srv.serve_forever, daemon=True, name=f"zhixu-oauth-{port}").start()
        loopback_ready = True
    except OSError:
        loopback_ready = False

    params: dict[str, str] = {
        "client_id": selected_acct.oauth_client_id if selected_acct else "dynamic_agent_client",
        "ext_agent_host_id": _get_host_id(),
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "scope": " ".join(OAUTH_SCOPES),
        "resource": RESOURCE,
        "state": state,
        "nonce": nonce,
        "code_challenge_method": "S256",
        "code_challenge": code_challenge,
    }
    if not selected_acct:
        params["agent_name_hint"] = "ZhiXu AI"
    else:
        if selected_acct.id_token:
            params["id_token_hint"] = selected_acct.id_token
        if selected_acct.email:
            params["login_hint"] = selected_acct.email

    auth_url = f"{OAUTH_AUTHORIZE_URL}?{urlencode(params)}"

    _prune_expired_flow_files()
    now_ts = time.time()
    selected_client_id = selected_acct.oauth_client_id if selected_acct else ""

    _write_pending_flow(
        state,
        {
            "session_id": session_id,
            "user_id": user_id,
            "state": state,
            "nonce": nonce,
            "code_verifier": code_verifier,
            "redirect_uri": redirect_uri,
            "selected_client_id": selected_client_id,
            "allow_background": allow_background,
            "created_ts": now_ts,
        },
    )
    _write_session_status(
        session_id,
        {
            "session_id": session_id,
            "user_id": user_id,
            "state": state,
            "selected_client_id": selected_client_id,
            "status": "pending",
            "account": None,
            "error": "",
            "created_ts": now_ts,
        },
    )

    if srv is not None:
        timer = threading.Timer(_FLOW_TTL_SECONDS, _expire_local_flow, args=(state, session_id))
        timer.daemon = True
        with _LOCAL_SERVERS_LOCK:
            _LOCAL_SERVERS[state] = (srv, timer)
        timer.start()

    return {
        "session_id": session_id,
        "auth_url": auth_url,
        "redirect_uri": redirect_uri,
        "loopback_ready": loopback_ready,
    }


def get_chatgpt_oauth_status(session_id: str, user_id: str) -> dict:
    flow = _read_session_status(session_id)
    if not flow or flow.get("user_id") != user_id:
        return {"status": "expired", "account": None, "error": "授权会话已过期，请重新点击 Continue with ChatGPT"}
    return {
        "status": flow.get("status", "expired"),
        "account": flow.get("account"),
        "error": flow.get("error", ""),
    }


def complete_manual_oauth_callback(user_id: str, session_id: str, callback_input: str) -> dict:
    flow = _read_session_status(session_id)
    if not flow or flow.get("user_id") != user_id or flow.get("status") != "pending":
        raise ValueError("授权会话无效或已过期，请重新发起授权。")

    expected_state = str(flow.get("state") or "")
    text = callback_input.strip()
    if "code=" in text:
        qs = parse_qs(urlparse(text).query)
        code = (qs.get("code") or [""])[0]
        state = (qs.get("state") or [expected_state])[0]
        client_id = (qs.get("client_id") or [""])[0]
    else:
        code = text
        state = expected_state
        client_id = str(flow.get("selected_client_id") or "")

    if not code:
        raise ValueError("未在输入中找到授权 code，请完整粘贴浏览器跳转后的地址栏链接。")
    if state != expected_state:
        raise ValueError("state 校验不匹配，请使用本次授权跳转后的链接。")
    return _complete_flow_with_code(state, code, client_id)


def revoke_chatgpt_account_remote(acct: ChatGPTAccount) -> bool:
    """Best-effort OIDC refresh_token revocation (mirrors electron/chatgpt.cjs)."""
    if not acct.refresh_token or not acct.oauth_client_id:
        return False
    try:
        cfg = httpx.get(f"{ISSUER}/.well-known/openid-configuration", timeout=8).json()
        rev_url = str(cfg.get("revocation_endpoint") or "")
        if not rev_url.startswith(ISSUER + "/"):
            return False
        resp = httpx.post(
            rev_url,
            data={
                "token": acct.refresh_token,
                "token_type_hint": "refresh_token",
                "client_id": acct.oauth_client_id,
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            timeout=8,
        )
        return resp.status_code == 200
    except Exception:
        return False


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
    if _ensure_utc(acct.expires_at) > _utc_now_aware() + timedelta(seconds=60):
        return acct

    acct_key = str(acct.id) if acct.id is not None else f"{acct.user_id}:{acct.oauth_client_id or acct.email}"
    thread_lock = _get_account_refresh_lock(acct_key)
    with thread_lock, _account_refresh_file_lock(acct_key):
        # Reload latest committed state from a fresh DB snapshot so a concurrent request
        # waiting on the lock reuses the rotated token instead of double-refreshing.
        bind = session.get_bind()
        if acct.id is not None and bind is not None:
            with Session(bind) as fresh_db:
                fresh_acct = fresh_db.get(ChatGPTAccount, acct.id)
                if fresh_acct is not None:
                    if _ensure_utc(fresh_acct.expires_at) > _utc_now_aware() + timedelta(seconds=60):
                        if not session.dirty and not session.new and not session.deleted:
                            session.rollback()
                            reloaded = session.get(ChatGPTAccount, acct.id)
                            if reloaded is not None:
                                return reloaded
                        acct.access_token = fresh_acct.access_token
                        acct.refresh_token = fresh_acct.refresh_token
                        acct.id_token = fresh_acct.id_token
                        acct.expires_at = fresh_acct.expires_at
                        acct.updated_at = fresh_acct.updated_at
                        return acct
                    acct.refresh_token = fresh_acct.refresh_token
                    acct.oauth_client_id = fresh_acct.oauth_client_id

        if not acct.refresh_token or not acct.oauth_client_id:
            raise RuntimeError("ChatGPT 授权令牌已过期，请在模型设置中重新点击 Continue with ChatGPT 授权。")

        resp = httpx.post(
            OAUTH_TOKEN_URL,
            data={
                "grant_type": "refresh_token",
                "client_id": acct.oauth_client_id,
                "refresh_token": acct.refresh_token,
                "resource": RESOURCE,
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
        if data.get("id_token"):
            acct.id_token = str(data["id_token"])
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
            items.append({"role": "developer", "content": str(msg.get("content", ""))})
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


def stream_chatgpt_oauth_events(
    *,
    user_id: str,
    model_name: str,
    system_prompt: str,
    messages: list[dict],
    reasoning_effort: str = "low",
    image_data_url: Optional[str] = None,
    timeout: int = 180,
    cancel_event: Optional[threading.Event] = None,
    on_register_closer: Optional[Callable[[Callable[[], None]], None]] = None,
) -> Iterator[tuple[str, str]]:
    """Direct token-by-token HTTPS streaming to `https://api.openai.com/v1/responses` (thinking + text)."""
    if cancel_event is not None and cancel_event.is_set():
        return
    with Session(engine) as session:
        acct = get_active_chatgpt_account(session, user_id)
        if not acct:
            raise ValueError("尚未授权 ChatGPT 账号，请点击「模型设置 → Continue with ChatGPT」完成浏览器授权。")
        acct = ensure_fresh_chatgpt_token(session, acct)
        token = acct.access_token

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    }

    effort = reasoning_effort if reasoning_effort in {"low", "medium", "high"} else "low"
    payload = {
        "model": model_name or "gpt-6.3-astra",
        "instructions": system_prompt.strip() or "你是 Orrery 高中数理化 AI 学习助手，严格遵循用户问什么答什么的原则，使用清晰中文和规范 LaTeX 作答。",
        "input": _to_responses_input(messages, image_data_url=image_data_url),
        "store": False,
        "stream": True,
        "reasoning": {"effort": effort, "summary": "concise"},
    }

    emitted = False
    completed = False
    client = httpx.Client(timeout=httpx.Timeout(timeout, connect=20.0))
    if callable(on_register_closer):
        on_register_closer(client.close)
    try:
        if cancel_event is not None and cancel_event.is_set():
            return
        with client.stream("POST", CHATGPT_RESPONSES_URL, headers=headers, json=payload) as resp:
            if callable(on_register_closer):
                on_register_closer(resp.close)
            if cancel_event is not None and cancel_event.is_set():
                return
            if resp.status_code == 401:
                raise RuntimeError("ChatGPT 授权已失效（401），请在「模型设置」重新点击 Continue with ChatGPT 授权。")
            if resp.status_code == 429:
                raise RuntimeError("当前 ChatGPT 订阅已触及官方用量上限（429），请稍后再试或切换其他账号/API。")
            if resp.status_code >= 400:
                err_txt = resp.read().decode("utf-8", errors="replace")[:320]
                raise RuntimeError(f"ChatGPT 订阅接口调用失败（HTTP {resp.status_code}）：{err_txt}")

            for raw_line in resp.iter_lines():
                if cancel_event is not None and cancel_event.is_set():
                    return
                line = raw_line.strip()
                if not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if not data_str:
                    continue
                if data_str == "[DONE]":
                    if emitted:
                        completed = True
                    continue
                try:
                    evt = json.loads(data_str)
                except json.JSONDecodeError:
                    continue
                etype = evt.get("type", "")
                if etype in {"response.reasoning_summary_text.delta", "response.reasoning.delta"}:
                    delta = evt.get("delta")
                    if isinstance(delta, str) and delta:
                        yield ("thinking", delta)
                elif etype == "response.output_text.delta":
                    delta = evt.get("delta")
                    if isinstance(delta, str) and delta:
                        emitted = True
                        yield ("text", delta)
                elif etype == "response.completed":
                    completed = True
                elif etype == "response.incomplete":
                    details = (evt.get("response") or {}).get("incomplete_details") or {}
                    reason = details.get("reason") if isinstance(details, dict) else details
                    suffix = f"：{reason}" if reason else ""
                    raise RuntimeError(f"ChatGPT 响应未完整结束（incomplete{suffix}），请重试或缩短输入。")
                elif etype == "response.failed":
                    err_obj = (evt.get("response") or {}).get("error") or {}
                    raise RuntimeError(f"ChatGPT 响应失败：{err_obj.get('message') or err_obj or '未知错误'}")
                elif etype == "error":
                    raise RuntimeError(f"ChatGPT 流式错误：{evt.get('message') or evt}")
    except Exception:
        if cancel_event is not None and cancel_event.is_set():
            return
        raise
    finally:
        try:
            client.close()
        except Exception:
            pass

    if cancel_event is not None and cancel_event.is_set():
        return
    if not emitted:
        raise ValueError("ChatGPT 未返回有效文本内容，请确认当前模型名受您的订阅计划支持。")
    if not completed:
        raise RuntimeError("ChatGPT 流式响应在完成前意外中断（未收到完成信号），请重试。")


def stream_chatgpt_oauth_responses(
    *,
    user_id: str,
    model_name: str,
    system_prompt: str,
    messages: list[dict],
    reasoning_effort: str = "low",
    image_data_url: Optional[str] = None,
    timeout: int = 180,
) -> Iterator[str]:
    for kind, delta in stream_chatgpt_oauth_events(
        user_id=user_id,
        model_name=model_name,
        system_prompt=system_prompt,
        messages=messages,
        reasoning_effort=reasoning_effort,
        image_data_url=image_data_url,
        timeout=timeout,
    ):
        if kind == "text":
            yield delta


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
        return True, elapsed, "ChatGPT OAuth（api.openai.com/v1）直连正常", reply[:60]
    except Exception as exc:
        elapsed = int((time.perf_counter() - t0) * 1000)
        return False, elapsed, str(exc), None
