from dataclasses import dataclass
import json
import logging
import re
import time
from typing import Any, Optional

from openai import APIConnectionError, APITimeoutError, AuthenticationError, BadRequestError, OpenAI, RateLimitError
from pydantic import ValidationError
from sqlmodel import Session

from app.config import settings
from app.llm.chatgpt_oauth import CHATGPT_RESPONSES_URL, test_chatgpt_oauth_connection
from app.llm.codex_bridge import test_codex_cli_connection
from app.models import UserLLMConfig
from app.schemas import LLMProviderPreset

logger = logging.getLogger(__name__)

_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_TECH_ERR_MARKERS = (
    "unterminated string",
    "expecting ",
    "extra data",
    "invalid \\escape",
    "invalid control character",
    "line ",
    "column ",
    "char ",
    "traceback",
    "error code:",
    "validation error",
    "pydantic",
    "status_code",
    "http://",
    "https://",
    "connection error",
    "read timed out",
    "ssl:",
    "nonetype",
    "keyerror",
    "attributeerror",
    "typeerror",
)


def format_user_llm_error(exc: Exception, fallback: str = "模型调用失败，请稍后重试或切换其他模型") -> str:
    """Log raw technical details server-side and return a clean Chinese user-facing message."""
    logger.warning("LLM/service error (%s): %s", type(exc).__name__, exc)
    if isinstance(exc, AuthenticationError):
        return "模型鉴权失败（401）：API Key 无效、已过期或账号未授权，请检查模型设置。"
    if isinstance(exc, RateLimitError):
        return "模型触发限流或余额不足（429），请稍后重试或切换其他模型。"
    if isinstance(exc, APITimeoutError):
        return "模型响应超时，请稍后重试或切换响应更快的模型。"
    if isinstance(exc, APIConnectionError):
        return "无法连接到模型接口，请检查网络连通性或 Base URL 设置。"
    if isinstance(exc, BadRequestError):
        return "模型接口拒绝了本次请求参数，请确认所选模型支持当前功能（如识图或结构化输出）。"
    if isinstance(exc, KeyError):
        return "任务或请求缺少必要字段，请重新提交。"
    if isinstance(exc, (json.JSONDecodeError, ValidationError)):
        return "模型返回的数据格式不完整或未通过校验，请重试或切换其他模型。"

    raw = str(exc or "").strip()
    low = raw.lower()
    if "401" in low or "unauthorized" in low or "invalid api key" in low or "authentication" in low:
        return "模型鉴权失败（401）：API Key 无效或已过期，请检查模型设置。"
    if "429" in low or "rate limit" in low or "insufficient" in low or "quota" in low:
        return "模型触发限流或额度不足（429），请稍后重试或切换其他模型。"
    if "timed out" in low or "timeout" in low:
        return "模型响应超时，请稍后重试或切换其他模型。"
    if isinstance(exc, ValueError) and raw and _CJK_RE.search(raw):
        if not any(m in low for m in _TECH_ERR_MARKERS):
            return raw[:260]
    return fallback


def create_chat_completion_compat(client: OpenAI, kwargs: dict[str, Any]) -> Any:
    """
    Bounded compatibility wrapper for OpenAI-compatible chat.completions.create():
    independently adapts unsupported `max_tokens`, `max_completion_tokens`,
    `response_format`, and `temperature` rejections across providers/reasoning models.
    """
    call_kwargs = dict(kwargs)
    applied: set[str] = set()
    for _ in range(5):
        try:
            return client.chat.completions.create(**call_kwargs)
        except Exception as exc:
            msg = str(exc).lower()
            adjusted = False
            if (
                "max_tokens" in call_kwargs
                and "max_tokens" in msg
                and ("max_completion_tokens" in msg or "unsupported" in msg or "not supported" in msg or "unknown" in msg)
                and "rename_max_tokens" not in applied
            ):
                val = call_kwargs.pop("max_tokens")
                call_kwargs["max_completion_tokens"] = val
                applied.add("rename_max_tokens")
                adjusted = True
            elif (
                "max_completion_tokens" in call_kwargs
                and "max_completion_tokens" in msg
                and ("unsupported" in msg or "not supported" in msg or "unknown" in msg or "extra" in msg)
                and "drop_max_completion_tokens" not in applied
            ):
                call_kwargs.pop("max_completion_tokens", None)
                applied.add("drop_max_completion_tokens")
                adjusted = True
            elif (
                "response_format" in call_kwargs
                and ("response_format" in msg or "json_object" in msg)
                and "drop_response_format" not in applied
            ):
                call_kwargs.pop("response_format", None)
                applied.add("drop_response_format")
                adjusted = True
            elif (
                "temperature" in call_kwargs
                and "temperature" in msg
                and "drop_temperature" not in applied
            ):
                call_kwargs.pop("temperature", None)
                applied.add("drop_temperature")
                adjusted = True

            if not adjusted:
                raise
    return client.chat.completions.create(**call_kwargs)


PROVIDER_PRESETS: dict[str, LLMProviderPreset] = {
    "chatgpt_oauth": LLMProviderPreset(
        id="chatgpt_oauth",
        name="ChatGPT（浏览器 OAuth 账号直连授权）",
        category="订阅授权",
        default_base_url=CHATGPT_RESPONSES_URL,
        recommended_models=["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-5.4", "gpt-5", "o4-mini"],
        requires_api_key=False,
        notes="点击 Continue with ChatGPT 在浏览器直接登录 OpenAI 官方账号完成 OAuth 2.0 PKCE 授权，无需安装任何 CLI 或额外 API Key，原生流式输出",
    ),
    "codex_cli": LLMProviderPreset(
        id="codex_cli",
        name="ChatGPT Plus/Pro 订阅（本机官方 Codex CLI 直连）",
        category="GPT 订阅直连",
        default_base_url="local://codex-cli",
        recommended_models=["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-5.4", "o4-mini"],
        requires_api_key=False,
        notes="直接调用本机已登录的官方 OpenAI Codex CLI，使用您的 ChatGPT 订阅额度，无需单独购买 API Key（仅适用于本机/桌面版运行；云端公网服务器请使用下方 API 通道）",
    ),
    "deepseek": LLMProviderPreset(
        id="deepseek",
        name="DeepSeek（国产大模型）",
        category="国产大模型",
        default_base_url="https://api.deepseek.com/v1",
        recommended_models=["deepseek-chat", "deepseek-reasoner"],
        requires_api_key=True,
        notes="国内直连稳定，数理化推理能力强，成本极低（约 1~2 元可完成全项目）",
    ),
    "qwen": LLMProviderPreset(
        id="qwen",
        name="通义千问 / 阿里云百炼（国产大模型）",
        category="国产大模型",
        default_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        recommended_models=["qwen-plus", "qwen-max", "qwen-turbo"],
        requires_api_key=True,
        notes="国内直连，新用户通常有免费百万 Token 额度，支持资源包订阅",
    ),
    "zhipu": LLMProviderPreset(
        id="zhipu",
        name="智谱 BigModel（国产大模型）",
        category="国产大模型",
        default_base_url="https://open.bigmodel.cn/api/paas/v4",
        recommended_models=["glm-4-flash", "glm-4-plus"],
        requires_api_key=True,
        notes="国内直连，glm-4-flash 提供免费调用额度，适合开发调试",
    ),
    "openai": LLMProviderPreset(
        id="openai",
        name="OpenAI (GPT 系列 API)",
        category="海外主流模型",
        default_base_url="https://api.openai.com/v1",
        recommended_models=["gpt-5", "gpt-5-mini", "gpt-5-nano", "o4-mini", "o3", "gpt-4.1-mini", "gpt-4o"],
        requires_api_key=True,
        notes="支持 GPT-5 / o3 / o4-mini / GPT-4o 全系列，也可改 Base URL 接任意兼容中转站",
    ),
    "gemini": LLMProviderPreset(
        id="gemini",
        name="Google Gemini (AI Studio)",
        category="海外主流模型",
        default_base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        recommended_models=["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite"],
        requires_api_key=True,
        notes="通过 Gemini OpenAI 兼容端点接入，Google AI Studio 提供免费开发层额度",
    ),
    "ollama": LLMProviderPreset(
        id="ollama",
        name="本地 Ollama（离线免费）",
        category="本地部署",
        default_base_url="http://127.0.0.1:11434/v1",
        recommended_models=["qwen2.5:7b", "deepseek-r1:7b", "llama3.1:8b"],
        requires_api_key=False,
        notes="本地运行无需费用与外网，适合离线演示（需提前启动 Ollama 服务）",
    ),
    "custom": LLMProviderPreset(
        id="custom",
        name="自定义 OpenAI 兼容接口（聚合平台/包月订阅 API）",
        category="自定义/聚合",
        default_base_url="",
        recommended_models=[],
        requires_api_key=True,
        notes="支持 OpenRouter、硅基流动、GitHub Models、中转或自建 vLLM 等任意 OpenAI 兼容端点",
    ),
}


@dataclass
class ResolvedLLMConfig:
    source: str          # user_byok | server_env | unconfigured
    provider: str
    base_url: str
    model_name: str
    api_key: str
    temperature: float
    reasoning_effort: str = "medium"
    user_id: str = ""


def mask_api_key(key: str) -> str:
    cleaned = (key or "").strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "*" * len(cleaned)
    return f"{cleaned[:4]}****{cleaned[-4:]}"


def resolve_base_url(provider: str, custom_base_url: Optional[str]) -> str:
    if custom_base_url and custom_base_url.strip():
        return custom_base_url.strip()
    preset = PROVIDER_PRESETS.get(provider)
    if preset and preset.default_base_url:
        return preset.default_base_url
    return ""


def get_effective_llm_config(session: Session, user_id: str) -> ResolvedLLMConfig:
    """Priority: user's saved BYOK config -> server .env fallback -> unconfigured."""
    user_cfg = session.get(UserLLMConfig, user_id)
    if user_cfg:
        return ResolvedLLMConfig(
            source="user_byok",
            provider=user_cfg.provider,
            base_url=user_cfg.base_url,
            model_name=user_cfg.model_name,
            api_key=user_cfg.api_key,
            temperature=user_cfg.temperature,
            reasoning_effort=getattr(user_cfg, "reasoning_effort", "medium") or "medium",
            user_id=user_id,
        )

    env_key = (settings.llm_api_key or "").strip()
    if env_key and env_key != "your_api_key_here":
        return ResolvedLLMConfig(
            source="server_env",
            provider=settings.llm_provider,
            base_url=resolve_base_url(settings.llm_provider, settings.llm_base_url),
            model_name=settings.llm_model,
            api_key=env_key,
            temperature=0.3,
        )

    if settings.llm_provider in {"ollama", "codex_cli"}:
        return ResolvedLLMConfig(
            source="server_env",
            provider=settings.llm_provider,
            base_url=resolve_base_url(settings.llm_provider, settings.llm_base_url),
            model_name=settings.llm_model,
            api_key=settings.llm_provider,
            temperature=0.3,
        )

    return ResolvedLLMConfig(
        source="unconfigured",
        provider=settings.llm_provider,
        base_url=resolve_base_url(settings.llm_provider, settings.llm_base_url),
        model_name=settings.llm_model,
        api_key="",
        temperature=0.3,
    )


def create_openai_client(cfg: ResolvedLLMConfig, timeout: Optional[int] = None) -> OpenAI:
    if not cfg.base_url:
        raise ValueError("未配置有效的模型 Base URL")
    preset = PROVIDER_PRESETS.get(cfg.provider)
    needs_key = preset.requires_api_key if preset else True
    if needs_key and not cfg.api_key:
        raise ValueError("未配置 API Key，请先在模型设置页接入您的 API 或配置后端 .env")
    return OpenAI(
        api_key=cfg.api_key or "ollama",
        base_url=cfg.base_url,
        timeout=float(timeout or settings.llm_timeout),
        max_retries=0,
    )


def test_llm_connection(cfg: ResolvedLLMConfig) -> tuple[bool, int, str, Optional[str]]:
    """Send a minimal probe completion to verify provider, endpoint, key, and model."""
    if cfg.provider == "chatgpt_oauth":
        return test_chatgpt_oauth_connection(cfg.user_id, cfg.model_name)
    if cfg.provider == "codex_cli":
        return test_codex_cli_connection(cfg.model_name)
    t0 = time.perf_counter()
    try:
        client = create_openai_client(cfg, timeout=20)
        resp = create_chat_completion_compat(
            client,
            {
                "model": cfg.model_name,
                "messages": [{"role": "user", "content": "请只回复 OK"}],
                "max_tokens": 16,
                "temperature": 0.0,
            },
        )
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        if not resp.choices:
            return False, elapsed_ms, "模型接口返回空响应（choices 为空），请检查模型名称或端点兼容性", None
        msg_obj = resp.choices[0].message
        reply = (getattr(msg_obj, "content", None) or "").strip()
        reasoning = (
            getattr(msg_obj, "reasoning_content", None)
            or getattr(msg_obj, "reasoning", None)
            or ""
        ).strip()
        if not reply and not reasoning:
            return False, elapsed_ms, "模型接口返回空白内容，请检查所选模型或配额状态", None
        return True, elapsed_ms, "模型接口连通正常", reply or "OK"
    except ValueError as exc:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return False, elapsed_ms, format_user_llm_error(exc, "模型配置有误，请检查设置"), None
    except AuthenticationError:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return False, elapsed_ms, "鉴权失败（401）：API Key 无效或已过期", None
    except RateLimitError:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return False, elapsed_ms, "触发限流或余额不足（429）：请检查额度或稍后重试", None
    except APITimeoutError:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return False, elapsed_ms, "请求超时（20s）：请检查网络连通性或 Base URL", None
    except APIConnectionError as exc:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        logger.warning("LLM connection probe error (%s): %s", cfg.base_url, exc)
        return False, elapsed_ms, f"无法连接到模型端点（{cfg.base_url}），请检查网络或代理设置", None
    except Exception as exc:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return False, elapsed_ms, format_user_llm_error(exc, "模型连通性检测失败，请检查模型名与接口配置"), None
