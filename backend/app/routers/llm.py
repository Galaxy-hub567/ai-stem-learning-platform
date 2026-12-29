import json
from urllib.parse import urlparse
import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from app.database import get_session
from app.deps import get_current_user
from app.llm.chatgpt_oauth import (
    CHATGPT_RESPONSES_URL,
    DEFAULT_SUBSCRIPTION_MODELS,
    account_to_public,
    get_active_chatgpt_account,
)
from app.llm.codex_bridge import find_codex_binary, list_codex_subscription_models
from app.llm.providers import (
    PROVIDER_PRESETS,
    ResolvedLLMConfig,
    get_effective_llm_config,
    mask_api_key,
    resolve_base_url,
    test_llm_connection,
)
from app.models import ChatGPTAccount, User, UserLLMConfig, UserProviderCredential, utc_now
from app.schemas import (
    LLMConfigOut,
    LLMConfigUpsert,
    LLMProviderPreset,
    LLMSwitchRequest,
    LLMTestRequest,
    LLMTestResponse,
    ProviderCredentialUpsert,
    ProviderType,
)

router = APIRouter(prefix="/api/llm", tags=["LLM BYOK & Relay Hub"])

MODEL_META: dict[str, tuple[str, str, str]] = {
    # model_id: (display_name, price_hint, context_window)
    "gpt-6.3-astra": ("GPT-6.3 Astra", "订阅包含", "400k"),
    "gpt-6.2-sol": ("GPT-6.2 Sol", "订阅包含", "400k"),
    "gpt-6.2-astra": ("GPT-6.2 Astra", "订阅包含", "400k"),
    "gpt-6.1-sol": ("GPT-6.1 Sol", "订阅包含", "400k"),
    "gpt-6.1-terra": ("GPT-6.1 Terra", "订阅包含", "400k"),
    "gpt-5.4": ("GPT-5.4", "订阅包含", "400k"),
    "gpt-5": ("GPT-5", "$1.25/$10.00", "400k"),
    "gpt-5-mini": ("GPT-5 Mini", "$0.25/$2.00", "400k"),
    "gpt-5-nano": ("GPT-5 Nano", "$0.05/$0.40", "400k"),
    "gpt-5-pro": ("GPT-5 Pro", "$15.00/$120.00", "400k"),
    "gpt-4.1-mini": ("GPT-4.1 Mini", "$0.40/$1.60", "1M"),
    "gpt-4o": ("GPT-4o", "$2.50/$10.00", "128k"),
    "gpt-4o-mini": ("GPT-4o Mini", "$0.15/$0.60", "128k"),
    "o3": ("o3", "$2.00/$8.00", "200k"),
    "o3-mini": ("o3-mini", "$1.10/$4.40", "200k"),
    "o4-mini": ("o4-mini", "$1.10/$4.40", "200k"),
    "o1": ("o1", "$15.00/$60.00", "200k"),
    "gemini-2.5-pro": ("Gemini 2.5 Pro", "$1.25/$10.00", "1M"),
    "gemini-2.5-flash": ("Gemini 2.5 Flash", "$0.30/$2.50", "1M"),
    "gemini-2.5-flash-lite": ("Gemini 2.5 Flash-Lite", "$0.10/$0.40", "1M"),
    "deepseek-chat": ("DeepSeek V3", "¥2/¥8", "128k"),
    "deepseek-reasoner": ("DeepSeek R1", "¥4/¥16", "128k"),
    "qwen-max": ("Qwen Max", "¥2.4/¥9.6", "128k"),
    "qwen-plus": ("Qwen Plus", "¥0.8/¥2.0", "1M"),
    "qwen-turbo": ("Qwen Turbo", "¥0.3/¥0.6", "1M"),
    "glm-4-plus": ("GLM-4 Plus", "¥5/¥5", "128k"),
    "glm-4-flash": ("GLM-4 Flash", "免费额度", "128k"),
}


def _is_ollama_reachable(base_url: str) -> bool:
    """Fast non-blocking check whether a local/configured Ollama endpoint is actually listening."""
    if not base_url:
        return False
    try:
        parsed = urlparse(base_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            return False
        probe_url = f"{parsed.scheme}://{parsed.netloc}/api/tags"
        with httpx.Client(timeout=0.35, trust_env=False) as client:
            resp = client.get(probe_url)
            return resp.status_code < 500
    except Exception:
        return False


def _meta_for(model_id: str, channel: str) -> tuple[str, str, str]:
    if model_id in MODEL_META:
        return MODEL_META[model_id]
    if channel == "subscription":
        return (model_id, "订阅包含", "400k")
    if channel == "local":
        return (model_id, "本地免费", "32k")
    return (model_id, "按量/中转", "128k")


def _safe_models(raw: str) -> list[str]:
    try:
        arr = json.loads(raw or "[]")
        return [str(x).strip() for x in arr if str(x).strip()] if isinstance(arr, list) else []
    except json.JSONDecodeError:
        return []


def _upsert_credential(
    session: Session,
    user_id: str,
    provider: str,
    base_url: str,
    api_key: str,
    custom_models: list[str] | None = None,
) -> UserProviderCredential:
    cred = session.exec(
        select(UserProviderCredential).where(
            UserProviderCredential.user_id == user_id,
            UserProviderCredential.provider == provider,
        )
    ).first()
    if cred:
        cred.base_url = base_url
        if api_key:
            cred.api_key = api_key
        if custom_models is not None:
            cred.models_json = json.dumps(custom_models, ensure_ascii=False)
        cred.enabled = True
        cred.updated_at = utc_now()
    else:
        cred = UserProviderCredential(
            user_id=user_id,
            provider=provider,
            base_url=base_url,
            api_key=api_key,
            models_json=json.dumps(custom_models or [], ensure_ascii=False),
            enabled=True,
        )
    session.add(cred)
    return cred


def _config_to_out(eff: ResolvedLLMConfig, updated_at=None) -> LLMConfigOut:
    return LLMConfigOut(
        source=eff.source,  # type: ignore[arg-type]
        provider=eff.provider,
        base_url=eff.base_url,
        model_name=eff.model_name,
        has_api_key=bool(eff.api_key),
        masked_api_key=mask_api_key(eff.api_key),
        temperature=eff.temperature,
        reasoning_effort=eff.reasoning_effort,
        updated_at=updated_at,
    )


@router.get("/providers", response_model=list[LLMProviderPreset], summary="获取支持的大模型厂商预设列表")
def list_llm_providers():
    presets = []
    codex_models = [m["id"] for m in list_codex_subscription_models()]
    for pid, preset in PROVIDER_PRESETS.items():
        if pid == "codex_cli":
            presets.append(preset.model_copy(update={"recommended_models": codex_models}))
        else:
            presets.append(preset)
    return presets


@router.get("/catalog", summary="中转站式统一模型目录（汇总已接入的订阅通道、API 密钥与可切换具体模型）")
def get_llm_catalog(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    eff = get_effective_llm_config(session, user.id)
    saved = session.get(UserLLMConfig, user.id)
    creds = session.exec(
        select(UserProviderCredential).where(UserProviderCredential.user_id == user.id)
    ).all()
    cred_map = {c.provider: c for c in creds}

    # Browser-authorized ChatGPT OAuth accounts (primary subscription mechanism — NO CLI detection needed)
    oauth_rows = session.exec(
        select(ChatGPTAccount)
        .where(ChatGPTAccount.user_id == user.id)
        .order_by(ChatGPTAccount.is_active.desc(), ChatGPTAccount.updated_at.desc())
    ).all()
    oauth_accounts = [account_to_public(r) for r in oauth_rows]
    active_oauth = next((a for a in oauth_accounts if a["is_active"]), oauth_accounts[0] if oauth_accounts else None)
    oauth_models = active_oauth["models"] if active_oauth else list(DEFAULT_SUBSCRIPTION_MODELS)

    api_providers = []
    flat_models = []

    # 1. Subscription channel: Direct Browser OAuth ChatGPT
    for m in oauth_models:
        disp, price, ctx_win = _meta_for(m["id"], "subscription")
        flat_models.append(
            {
                "id": f"chatgpt_oauth::{m['id']}",
                "provider": "chatgpt_oauth",
                "provider_name": active_oauth["email"] if active_oauth else "chatgpt",
                "channel": "subscription",
                "model_id": m["id"],
                "label": disp,
                "price": price,
                "context": ctx_win,
                "available": bool(active_oauth),
                "active": eff.source != "unconfigured" and eff.provider == "chatgpt_oauth" and eff.model_name == m["id"],
            }
        )

    # 1b. Optional Local Codex Subscription (if official Codex CLI is already signed in on this machine)
    codex_bin = find_codex_binary()
    if codex_bin:
        for m in list_codex_subscription_models()[:6]:
            disp, price, ctx_win = _meta_for(m["id"], "subscription")
            flat_models.append(
                {
                    "id": f"codex_cli::{m['id']}",
                    "provider": "codex_cli",
                    "provider_name": "ChatGPT 订阅（本机已登录）",
                    "channel": "subscription",
                    "model_id": m["id"],
                    "label": disp,
                    "price": "本机订阅",
                    "context": ctx_win,
                    "available": True,
                    "active": eff.source != "unconfigured" and eff.provider == "codex_cli" and eff.model_name == m["id"],
                }
            )

    # 2. API & Local providers
    for pid, preset in PROVIDER_PRESETS.items():
        if pid in {"chatgpt_oauth", "codex_cli"}:
            continue
        cred = cred_map.get(pid)
        active_matches = saved and saved.provider == pid
        has_key = bool(
            (cred and cred.api_key)
            or (active_matches and saved and saved.api_key)
            or not preset.requires_api_key
        )
        effective_key = (
            (cred.api_key if cred and cred.api_key else "")
            or (saved.api_key if active_matches and saved else "")
        )
        effective_base = (
            (cred.base_url if cred and cred.base_url else "")
            or (saved.base_url if active_matches and saved else "")
            or preset.default_base_url
        )
        custom_ms = _safe_models(cred.models_json) if cred else []
        merged_models: list[str] = []
        for m in [*custom_ms, *( [saved.model_name] if active_matches and saved else [] ), *preset.recommended_models]:
            if m and m not in merged_models:
                merged_models.append(m)

        channel = "local" if pid == "ollama" else "api"
        if pid == "ollama":
            ollama_ok = _is_ollama_reachable(effective_base)
            is_configured = bool(ollama_ok and effective_base)
        else:
            is_configured = has_key and bool(effective_base)
        api_providers.append(
            {
                "id": pid,
                "name": preset.name,
                "category": preset.category,
                "channel": channel,
                "requires_api_key": preset.requires_api_key,
                "configured": is_configured,
                "base_url": effective_base,
                "masked_api_key": mask_api_key(effective_key) if preset.requires_api_key else "",
                "models": merged_models,
                "notes": (
                    preset.notes
                    if pid != "ollama" or is_configured
                    else "仅在当前电脑本机已启动 Ollama 服务（11434 端口）时可用；云端在线版无法访问您的本机 Ollama。"
                ),
            }
        )
        # Hide unreachable Ollama local models from the quick switcher unless currently selected
        if pid == "ollama" and not is_configured and eff.provider != "ollama":
            continue
        for mid in merged_models:
            disp, price, ctx_win = _meta_for(mid, channel)
            flat_models.append(
                {
                    "id": f"{pid}::{mid}",
                    "provider": pid,
                    "provider_name": pid,
                    "channel": channel,
                    "model_id": mid,
                    "label": disp,
                    "price": price,
                    "context": ctx_win,
                    "available": is_configured,
                    "active": eff.source != "unconfigured" and eff.provider == pid and eff.model_name == mid,
                }
            )

    return {
        "active": _config_to_out(eff, saved.updated_at if saved else None).model_dump(),
        "subscriptions": [
            {
                "id": "chatgpt_oauth",
                "name": "ChatGPT",
                "connected": bool(active_oauth),
                "transport": "OAuth 2.0 浏览器直接授权",
                "active_account": active_oauth,
                "accounts": oauth_accounts,
                "models": oauth_models,
                "notes": (
                    f"已授权账号 {active_oauth['email']}（{active_oauth['plan_type'].upper()}），直接通过 OAuth 令牌流式调用 OpenAI，无需 CLI"
                    if active_oauth
                    else "点击「Continue with ChatGPT」在浏览器直接登录您的 OpenAI 账号完成授权，无需安装 CLI 或额外 API Key。"
                ),
            }
        ],
        "api_providers": api_providers,
        "models": flat_models,
    }


@router.put("/credentials/{provider}", summary="在多源模型中转库中保存或更新某个厂商的密钥与自定义模型")
def save_provider_credential(
    provider: ProviderType,
    body: ProviderCredentialUpsert,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    preset = PROVIDER_PRESETS[provider]
    base_url = "local://codex-cli" if provider == "codex_cli" else resolve_base_url(provider, body.base_url)
    if not base_url:
        raise HTTPException(status_code=400, detail="请填写合法的 Base URL")
    if provider != "codex_cli" and not (base_url.startswith("http://") or base_url.startswith("https://")):
        raise HTTPException(status_code=400, detail="Base URL 必须以 http:// 或 https:// 开头")

    existing = session.exec(
        select(UserProviderCredential).where(
            UserProviderCredential.user_id == user.id,
            UserProviderCredential.provider == provider,
        )
    ).first()
    final_key = (body.api_key or "").strip()
    if not final_key:
        if existing and existing.api_key:
            final_key = existing.api_key
        elif not preset.requires_api_key:
            final_key = "codex-cli" if provider == "codex_cli" else "ollama"
        else:
            raise HTTPException(status_code=400, detail=f"{preset.name} 需要提供 API Key")

    clean_models = [m.strip() for m in body.custom_models if m.strip()]
    cred = _upsert_credential(session, user.id, provider, base_url, final_key, clean_models)

    if body.activate:
        chosen_model = (
            (body.model_name or "").strip()
            or (clean_models[0] if clean_models else "")
            or (list_codex_subscription_models()[0]["id"] if provider == "codex_cli" else (preset.recommended_models[0] if preset.recommended_models else ""))
        )
        if chosen_model:
            cfg_row = session.get(UserLLMConfig, user.id)
            if cfg_row:
                cfg_row.provider = provider
                cfg_row.base_url = base_url
                cfg_row.model_name = chosen_model
                cfg_row.api_key = final_key
                cfg_row.updated_at = utc_now()
            else:
                cfg_row = UserLLMConfig(
                    user_id=user.id,
                    provider=provider,
                    base_url=base_url,
                    model_name=chosen_model,
                    api_key=final_key,
                    temperature=0.3,
                    reasoning_effort="medium",
                )
            session.add(cfg_row)

    session.commit()
    session.refresh(cred)
    return {
        "provider": cred.provider,
        "base_url": cred.base_url,
        "masked_api_key": mask_api_key(cred.api_key) if preset.requires_api_key else "",
        "models": _safe_models(cred.models_json),
        "configured": True,
    }


@router.post("/credentials/{provider}/fetch-models", summary="从中转站或官方 OpenAI 兼容端点实时拉取可用模型列表")
def fetch_remote_models(
    provider: ProviderType,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    if provider == "codex_cli":
        ms = [m["id"] for m in list_codex_subscription_models()]
        return {"provider": provider, "models": ms, "count": len(ms)}

    cred = session.exec(
        select(UserProviderCredential).where(
            UserProviderCredential.user_id == user.id,
            UserProviderCredential.provider == provider,
        )
    ).first()
    active = session.get(UserLLMConfig, user.id)
    preset = PROVIDER_PRESETS[provider]
    base = (
        (cred.base_url if cred and cred.base_url else "")
        or (active.base_url if active and active.provider == provider else "")
        or preset.default_base_url
    ).rstrip("/")
    key = (
        (cred.api_key if cred and cred.api_key else "")
        or (active.api_key if active and active.provider == provider else "")
    )
    if not base:
        raise HTTPException(status_code=400, detail="请先配置该提供商的 Base URL")
    if preset.requires_api_key and not key:
        raise HTTPException(status_code=400, detail="请先保存该提供商的 API Key 再拉取模型目录")

    try:
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        resp = httpx.get(f"{base}/models", headers=headers, timeout=15)
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"拉取模型目录失败（HTTP {resp.status_code}）")
        data = resp.json()
        raw_items = data.get("data", []) if isinstance(data, dict) else []
        ids = [str(item.get("id", "")).strip() for item in raw_items if isinstance(item, dict) and item.get("id")]
        ids = list(dict.fromkeys(ids))[:60]
        if cred and ids:
            cred.models_json = json.dumps(ids, ensure_ascii=False)
            cred.updated_at = utc_now()
            session.add(cred)
            session.commit()
        return {"provider": provider, "models": ids, "count": len(ids)}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"连接 {base}/models 失败：{exc}") from exc


@router.delete("/credentials/{provider}", summary="移除多源模型中转库中指定厂商的已存密钥")
def delete_provider_credential(
    provider: ProviderType,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    cred = session.exec(
        select(UserProviderCredential).where(
            UserProviderCredential.user_id == user.id,
            UserProviderCredential.provider == provider,
        )
    ).first()
    if cred:
        session.delete(cred)
    active = session.get(UserLLMConfig, user.id)
    if active and active.provider == provider:
        session.delete(active)
    session.commit()
    return {"deleted": True, "provider": provider}


@router.post("/switch", response_model=LLMConfigOut, summary="对话框内一键切换当前活跃模型与推理深度（订阅 / API 自由切换）")
def switch_active_model(
    body: LLMSwitchRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    preset = PROVIDER_PRESETS[body.provider]
    cred = session.exec(
        select(UserProviderCredential).where(
            UserProviderCredential.user_id == user.id,
            UserProviderCredential.provider == body.provider,
        )
    ).first()
    existing = session.get(UserLLMConfig, user.id)

    if body.provider == "chatgpt_oauth":
        acct = get_active_chatgpt_account(session, user.id)
        if not acct:
            raise HTTPException(
                status_code=400,
                detail="尚未授权 ChatGPT 账号，请点击「Continue with ChatGPT」完成浏览器授权。",
            )
        base_url = CHATGPT_RESPONSES_URL
        final_key = "oauth-chatgpt"
    elif body.provider == "codex_cli":
        base_url = "local://codex-cli"
        final_key = "codex-cli"
    else:
        base_url = (
            (cred.base_url if cred and cred.base_url else "")
            or (existing.base_url if existing and existing.provider == body.provider else "")
            or preset.default_base_url
        )
        final_key = (
            (cred.api_key if cred and cred.api_key else "")
            or (existing.api_key if existing and existing.provider == body.provider else "")
            or ("" if preset.requires_api_key else "ollama")
        )
        if preset.requires_api_key and not final_key:
            raise HTTPException(
                status_code=400,
                detail=f"尚未接入 {preset.name} 的 API Key，请先在模型设置中填入密钥。",
            )
        if not base_url:
            raise HTTPException(status_code=400, detail=f"请先配置 {preset.name} 的 Base URL。")

    if existing:
        existing.provider = body.provider
        existing.base_url = base_url
        existing.model_name = body.model_name.strip()
        existing.api_key = final_key
        existing.reasoning_effort = body.reasoning_effort
        existing.updated_at = utc_now()
        record = existing
    else:
        record = UserLLMConfig(
            user_id=user.id,
            provider=body.provider,
            base_url=base_url,
            model_name=body.model_name.strip(),
            api_key=final_key,
            temperature=0.3,
            reasoning_effort=body.reasoning_effort,
        )
    session.add(record)
    session.commit()
    session.refresh(record)
    return _config_to_out(
        ResolvedLLMConfig(
            source="user_byok",
            provider=record.provider,
            base_url=record.base_url,
            model_name=record.model_name,
            api_key=record.api_key,
            temperature=record.temperature,
            reasoning_effort=record.reasoning_effort,
        ),
        record.updated_at,
    )


@router.get("/config", response_model=LLMConfigOut, summary="查询当前用户生效的大模型配置（密钥脱敏）")
def get_llm_config(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    eff = get_effective_llm_config(session, user.id)
    saved = session.get(UserLLMConfig, user.id)
    return _config_to_out(eff, saved.updated_at if saved else None)


@router.put("/config", response_model=LLMConfigOut, summary="保存/更新当前用户自定义模型接入配置（BYOK）")
def upsert_llm_config(
    body: LLMConfigUpsert,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    base_url = resolve_base_url(body.provider, body.base_url)
    if not base_url:
        raise HTTPException(status_code=400, detail="custom 提供商必须填写合法的 base_url")
    if body.provider == "codex_cli":
        base_url = "local://codex-cli"
    elif not (base_url.startswith("http://") or base_url.startswith("https://")):
        raise HTTPException(status_code=400, detail="base_url 必须以 http:// 或 https:// 开头")

    existing = session.get(UserLLMConfig, user.id)
    cred = session.exec(
        select(UserProviderCredential).where(
            UserProviderCredential.user_id == user.id,
            UserProviderCredential.provider == body.provider,
        )
    ).first()
    preset = PROVIDER_PRESETS[body.provider]

    if body.api_key is not None and body.api_key.strip():
        final_key = body.api_key.strip()
    elif cred and cred.api_key:
        final_key = cred.api_key
    elif existing and existing.provider == body.provider:
        final_key = existing.api_key
    elif not preset.requires_api_key:
        final_key = "codex-cli" if body.provider == "codex_cli" else "ollama"
    else:
        raise HTTPException(status_code=400, detail=f"{preset.name} 需要提供 API Key")

    if existing:
        existing.provider = body.provider
        existing.base_url = base_url
        existing.model_name = body.model_name.strip()
        existing.api_key = final_key
        existing.temperature = body.temperature
        existing.reasoning_effort = body.reasoning_effort
        existing.updated_at = utc_now()
        record = existing
    else:
        record = UserLLMConfig(
            user_id=user.id,
            provider=body.provider,
            base_url=base_url,
            model_name=body.model_name.strip(),
            api_key=final_key,
            temperature=body.temperature,
            reasoning_effort=body.reasoning_effort,
        )

    _upsert_credential(session, user.id, body.provider, base_url, final_key)
    session.add(record)
    session.commit()
    session.refresh(record)

    return _config_to_out(
        ResolvedLLMConfig(
            source="user_byok",
            provider=record.provider,
            base_url=record.base_url,
            model_name=record.model_name,
            api_key=record.api_key,
            temperature=record.temperature,
            reasoning_effort=record.reasoning_effort,
        ),
        record.updated_at,
    )


@router.delete("/config", summary="清除当前用户自定义模型配置，恢复使用服务端 .env 默认配置")
def delete_llm_config(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    existing = session.get(UserLLMConfig, user.id)
    if existing:
        session.delete(existing)
        session.commit()
    return {"deleted": True, "message": "已清除自定义模型配置"}


def _url_origin(url: str) -> tuple[str, str, int | None] | None:
    raw = (url or "").strip()
    if not raw:
        return None
    try:
        parsed = urlparse(raw)
        scheme = (parsed.scheme or "").lower()
        host = (parsed.hostname or "").lower()
        if not scheme or not host:
            return None
        if parsed.username is not None or parsed.password is not None:
            return None
        port = parsed.port
        if port is None:
            port = 443 if scheme == "https" else (80 if scheme == "http" else None)
        return (scheme, host, port)
    except ValueError:
        return None


@router.post("/test", response_model=LLMTestResponse, summary="测试当前配置或表单中模型 API 的连通性")
def test_llm(
    body: LLMTestRequest | None = None,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    eff = get_effective_llm_config(session, user.id)
    if body and (body.provider or body.model_name or body.base_url or body.api_key):
        provider = body.provider or eff.provider
        cred = session.exec(
            select(UserProviderCredential).where(
                UserProviderCredential.user_id == user.id,
                UserProviderCredential.provider == provider,
            )
        ).first()
        body_key = (body.api_key or "").strip()
        cred_key = cred.api_key if cred and cred.api_key else ""
        using_server_env_key = (
            not body_key
            and not cred_key
            and eff.source == "server_env"
            and provider == eff.provider
            and bool(eff.api_key)
        )
        resolved_key = (
            body_key
            if body_key
            else (cred_key if cred_key else (eff.api_key if provider == eff.provider else ""))
        )
        resolved_base_url = resolve_base_url(
            provider,
            body.base_url
            or (cred.base_url if cred and cred.base_url else (eff.base_url if provider == eff.provider else None)),
        )
        if using_server_env_key:
            trusted_base_url = eff.base_url or resolve_base_url(provider, None)
            if resolved_base_url != trusted_base_url:
                trusted_origin = _url_origin(trusted_base_url)
                target_origin = _url_origin(resolved_base_url)
                if not trusted_origin or not target_origin or target_origin != trusted_origin:
                    raise HTTPException(
                        status_code=400,
                        detail="使用自定义接口地址时请填写你自己的 API Key，不允许向自定义地址转发服务端默认密钥",
                    )
        cfg = ResolvedLLMConfig(
            source="server_env" if using_server_env_key else "user_byok",
            provider=provider,
            base_url=resolved_base_url,
            model_name=(body.model_name or eff.model_name).strip(),
            api_key=resolved_key,
            temperature=eff.temperature,
            reasoning_effort=eff.reasoning_effort,
            user_id=user.id,
        )
    else:
        cfg = eff

    ok, latency_ms, message, sample_reply = test_llm_connection(cfg)
    return LLMTestResponse(
        ok=ok,
        provider=cfg.provider,
        model_name=cfg.model_name,
        latency_ms=latency_ms,
        message=message,
        sample_reply=sample_reply,
    )
