from typing import Optional

from app.llm.providers import ResolvedLLMConfig, create_openai_client
from app.llm.validator import (
    GeneratedQuestion,
    ShortAnswerGradeResult,
    validate_generated_questions,
    validate_short_grade,
)


def _call_chat_json(cfg: ResolvedLLMConfig, messages: list[dict]) -> str:
    client = create_openai_client(cfg)
    kwargs = {
        "model": cfg.model_name,
        "messages": messages,
        "temperature": cfg.temperature,
    }
    try:
        resp = client.chat.completions.create(**kwargs, response_format={"type": "json_object"})
    except Exception as exc:
        # Some OpenAI-compatible endpoints / Ollama models reject response_format
        if "response_format" in str(exc).lower() or "json_object" in str(exc).lower():
            resp = client.chat.completions.create(**kwargs)
        else:
            raise
    if not resp.choices or not resp.choices[0].message.content:
        raise ValueError("大模型返回内容为空")
    return resp.choices[0].message.content


def generate_questions_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    user_prompt: str,
    max_retries: int = 2,
) -> list[GeneratedQuestion]:
    """Call LLM and validate structured STEM questions with automatic format-repair retries."""
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    last_error: Optional[Exception] = None
    for attempt in range(max_retries + 1):
        raw = _call_chat_json(cfg, messages)
        try:
            return validate_generated_questions(raw)
        except Exception as exc:
            last_error = exc
            if attempt >= max_retries:
                break
            messages.append({"role": "assistant", "content": raw})
            messages.append(
                {
                    "role": "user",
                    "content": (
                        f"你刚才返回的 JSON 未通过结构校验，错误为：{exc}。\n"
                        "请修复格式问题并只重新输出合法的完整 JSON（选择题必须含 4 个不重复选项且 answer 为 A/B/C/D，"
                        "LaTeX 反斜杠双写）。"
                    ),
                }
            )
    raise ValueError(f"模型输出多次未通过格式校验：{last_error}")


def grade_short_answer_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    user_prompt: str,
    max_score: float,
    max_retries: int = 1,
) -> ShortAnswerGradeResult:
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    last_error: Optional[Exception] = None
    for attempt in range(max_retries + 1):
        raw = _call_chat_json(cfg, messages)
        try:
            return validate_short_grade(raw, max_score=max_score)
        except Exception as exc:
            last_error = exc
            if attempt >= max_retries:
                break
            messages.append({"role": "assistant", "content": raw})
            messages.append(
                {
                    "role": "user",
                    "content": f"JSON 校验失败：{exc}，请仅重新输出合法 JSON 评分对象。",
                }
            )
    raise ValueError(f"简答题批改输出格式校验失败：{last_error}")


def generate_markdown_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    user_prompt: str,
) -> str:
    """Call LLM for free-form Markdown study guide or AI tutor reply."""
    client = create_openai_client(cfg)
    resp = client.chat.completions.create(
        model=cfg.model_name,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        temperature=cfg.temperature,
    )
    if not resp.choices or not resp.choices[0].message.content:
        raise ValueError("大模型返回内容为空")
    return resp.choices[0].message.content.strip()


def chat_tutor_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    history: list[dict],
) -> str:
    client = create_openai_client(cfg)
    messages = [{"role": "system", "content": system_prompt}, *history]
    resp = client.chat.completions.create(
        model=cfg.model_name,
        messages=messages,
        temperature=cfg.temperature,
    )
    if not resp.choices or not resp.choices[0].message.content:
        raise ValueError("AI 导师返回内容为空")
    return resp.choices[0].message.content.strip()
