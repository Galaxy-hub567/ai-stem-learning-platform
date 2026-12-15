from dataclasses import dataclass
import time
from typing import Optional

from openai import APIConnectionError, APITimeoutError, AuthenticationError, OpenAI, RateLimitError
from sqlmodel import Session

from app.config import settings
from app.llm.chatgpt_oauth import CHATGPT_RESPONSES_URL, test_chatgpt_oauth_connection
from app.llm.codex_bridge import test_codex_cli_connection
from app.models import UserLLMConfig
from app.schemas import LLMProviderPreset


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
        resp = client.chat.completions.create(
            model=cfg.model_name,
            messages=[{"role": "user", "content": "请只回复 OK"}],
            max_tokens=16,
            temperature=0.0,
        )
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        reply = (resp.choices[0].message.content or "").strip() if resp.choices else ""
        return True, elapsed_ms, "模型接口连通正常", reply
    except ValueError as exc:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return False, elapsed_ms, str(exc), None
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
        return False, elapsed_ms, f"无法连接到模型端点（{cfg.base_url}）：{exc}", None
    except Exception as exc:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return False, elapsed_ms, f"调用失败：{exc}", None
