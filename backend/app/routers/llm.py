from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session

from app.database import get_session
from app.deps import get_current_user
from app.llm.providers import (
    PROVIDER_PRESETS,
    ResolvedLLMConfig,
    get_effective_llm_config,
    mask_api_key,
    resolve_base_url,
    test_llm_connection,
)
from app.models import User, UserLLMConfig, utc_now
from app.schemas import (
    LLMConfigOut,
    LLMConfigUpsert,
    LLMProviderPreset,
    LLMTestRequest,
    LLMTestResponse,
)

router = APIRouter(prefix="/api/llm", tags=["LLM BYOK"])


@router.get("/providers", response_model=list[LLMProviderPreset], summary="获取支持的大模型厂商预设列表")
def list_llm_providers():
    return list(PROVIDER_PRESETS.values())


@router.get("/config", response_model=LLMConfigOut, summary="查询当前用户生效的大模型配置（密钥脱敏）")
def get_llm_config(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    eff = get_effective_llm_config(session, user.id)
    saved = session.get(UserLLMConfig, user.id)
    return LLMConfigOut(
        source=eff.source,  # type: ignore[arg-type]
        provider=eff.provider,
        base_url=eff.base_url,
        model_name=eff.model_name,
        has_api_key=bool(eff.api_key),
        masked_api_key=mask_api_key(eff.api_key),
        temperature=eff.temperature,
        updated_at=saved.updated_at if saved else None,
    )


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
    preset = PROVIDER_PRESETS[body.provider]

    if body.api_key is not None and body.api_key.strip():
        final_key = body.api_key.strip()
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
        )

    session.add(record)
    session.commit()
    session.refresh(record)

    return LLMConfigOut(
        source="user_byok",
        provider=record.provider,
        base_url=record.base_url,
        model_name=record.model_name,
        has_api_key=bool(record.api_key),
        masked_api_key=mask_api_key(record.api_key),
        temperature=record.temperature,
        updated_at=record.updated_at,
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


@router.post("/test", response_model=LLMTestResponse, summary="测试当前配置或表单中模型 API 的连通性")
def test_llm(
    body: LLMTestRequest | None = None,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    eff = get_effective_llm_config(session, user.id)
    if body and (body.provider or body.model_name or body.base_url or body.api_key):
        provider = body.provider or eff.provider
        cfg = ResolvedLLMConfig(
            source="user_byok",
            provider=provider,
            base_url=resolve_base_url(provider, body.base_url or (None if body.provider else eff.base_url)),
            model_name=(body.model_name or eff.model_name).strip(),
            api_key=(body.api_key.strip() if body.api_key and body.api_key.strip() else eff.api_key),
            temperature=eff.temperature,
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
