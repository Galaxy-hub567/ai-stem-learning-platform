from collections.abc import Iterator
import base64
from pathlib import Path
import tempfile
import threading
from typing import Optional

from app.llm.chatgpt_oauth import run_chatgpt_oauth_responses, stream_chatgpt_oauth_events
from app.llm.codex_bridge import run_codex_cli_chat, stream_codex_cli_events
from app.llm.providers import ResolvedLLMConfig, create_openai_client
from app.llm.validator import (
    GeneratedQuestion,
    ShortAnswerGradeResult,
    extract_and_parse_json,
    validate_generated_questions,
    validate_short_grade,
)


def _call_chat_json(cfg: ResolvedLLMConfig, messages: list[dict]) -> str:
    if cfg.provider == "chatgpt_oauth":
        sys_msg = "\n\n".join(str(m.get("content", "")) for m in messages if m.get("role") == "system")
        rest = [m for m in messages if m.get("role") != "system"]
        return run_chatgpt_oauth_responses(
            user_id=cfg.user_id,
            model_name=cfg.model_name,
            system_prompt=sys_msg,
            messages=rest,
            reasoning_effort=cfg.reasoning_effort,
        )
    if cfg.provider == "codex_cli":
        sys_msg = "\n\n".join(str(m.get("content", "")) for m in messages if m.get("role") == "system")
        rest = [m for m in messages if m.get("role") != "system"]
        return run_codex_cli_chat(cfg.model_name, sys_msg, rest, reasoning_effort=cfg.reasoning_effort)

    client = create_openai_client(cfg)
    kwargs = {
        "model": cfg.model_name,
        "messages": messages,
        "temperature": cfg.temperature,
        "max_tokens": 4096,
    }
    try:
        resp = client.chat.completions.create(**kwargs, response_format={"type": "json_object"})
    except Exception as exc:
        msg = str(exc).lower()
        if "max_tokens" in msg and "max_completion_tokens" in msg:
            kwargs.pop("max_tokens", None)
            kwargs["max_completion_tokens"] = 4096
            resp = client.chat.completions.create(**kwargs, response_format={"type": "json_object"})
        elif "response_format" in msg or "json_object" in msg:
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
            # Reset to clean system + user prompt with concise repair rule so a truncated/malformed
            # prior JSON draft does not poison the retry context.
            messages = [
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": (
                        f"{user_prompt}\n\n"
                        f"【格式修复要求】上一次输出未通过 JSON 校验（{exc}）。请重新生成并只输出完整合法的 JSON 对象：\n"
                        "- 字符串值内部禁止出现未转义英文双引号 \"（中文引号请一律用「」或“”）和裸换行；\n"
                        "- 所有 LaTeX 反斜杠必须双写（如 \\\\frac、\\\\Delta）；\n"
                        "- 每道选择题包含恰好 4 个不重复选项且 answer 为 A/B/C/D，解析精炼完整，确保 JSON 正常闭合。"
                    ),
                },
            ]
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


def stream_events_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    user_prompt: str,
    image_data_url: Optional[str] = None,
    cancel_event: Optional[threading.Event] = None,
) -> Iterator[tuple[str, str]]:
    """
    Unified streaming event generator yielding ("thinking" | "text", delta) across all channels:
      - codex_cli (with `-i` multimodal image + reasoning summary)
      - chatgpt_oauth (OpenAI Responses API streaming)
      - OpenAI / DeepSeek (`reasoning_content`) / Gemini / Qwen / Ollama / Custom API
    """
    if cfg.provider == "chatgpt_oauth":
        yield from stream_chatgpt_oauth_events(
            user_id=cfg.user_id,
            model_name=cfg.model_name,
            system_prompt=system_prompt,
            messages=[{"role": "user", "content": user_prompt}],
            reasoning_effort=cfg.reasoning_effort,
            image_data_url=image_data_url,
            cancel_event=cancel_event,
        )
        return

    if cfg.provider == "codex_cli":
        if image_data_url and "," in image_data_url:
            header, b64_data = image_data_url.split(",", 1)
            ext = ".png"
            if "jpeg" in header or "jpg" in header:
                ext = ".jpg"
            elif "webp" in header:
                ext = ".webp"
            with tempfile.TemporaryDirectory(prefix="zhixu_vis_stream_") as tmpdir:
                img_path = str(Path(tmpdir) / f"paste{ext}")
                Path(img_path).write_bytes(base64.b64decode(b64_data))
                yield from stream_codex_cli_events(
                    cfg.model_name,
                    system_prompt,
                    [{"role": "user", "content": user_prompt}],
                    image_path=img_path,
                    reasoning_effort=cfg.reasoning_effort,
                    cancel_event=cancel_event,
                )
            return
        yield from stream_codex_cli_events(
            cfg.model_name,
            system_prompt,
            [{"role": "user", "content": user_prompt}],
            reasoning_effort=cfg.reasoning_effort,
            cancel_event=cancel_event,
        )
        return

    client = create_openai_client(cfg)
    if image_data_url:
        user_content: object = [
            {"type": "text", "text": user_prompt},
            {"type": "image_url", "image_url": {"url": image_data_url}},
        ]
    else:
        user_content = user_prompt
    stream = client.chat.completions.create(
        model=cfg.model_name,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},  # type: ignore[arg-type]
        ],
        temperature=cfg.temperature,
        stream=True,
    )
    for chunk in stream:
        if not chunk.choices:
            continue
        delta = chunk.choices[0].delta
        rc = getattr(delta, "reasoning_content", None) or getattr(delta, "reasoning", None)
        if isinstance(rc, str) and rc:
            yield ("thinking", rc)
        txt = getattr(delta, "content", None)
        if isinstance(txt, str) and txt:
            yield ("text", txt)


def generate_markdown_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    user_prompt: str,
    image_data_url: Optional[str] = None,
) -> str:
    """Call LLM for free-form Markdown study guide, Skill synthesis, or multimodal vision reply."""
    if cfg.provider == "chatgpt_oauth":
        return run_chatgpt_oauth_responses(
            user_id=cfg.user_id,
            model_name=cfg.model_name,
            system_prompt=system_prompt,
            messages=[{"role": "user", "content": user_prompt}],
            reasoning_effort=cfg.reasoning_effort,
            image_data_url=image_data_url,
        )
    if cfg.provider == "codex_cli":
        if image_data_url and "," in image_data_url:
            header, b64_data = image_data_url.split(",", 1)
            ext = ".png"
            if "jpeg" in header or "jpg" in header:
                ext = ".jpg"
            elif "webp" in header:
                ext = ".webp"
            with tempfile.TemporaryDirectory(prefix="zhixu_vis_") as tmpdir:
                img_path = str(Path(tmpdir) / f"paste{ext}")
                Path(img_path).write_bytes(base64.b64decode(b64_data))
                return run_codex_cli_chat(
                    cfg.model_name,
                    system_prompt,
                    [{"role": "user", "content": user_prompt}],
                    image_path=img_path,
                    reasoning_effort=cfg.reasoning_effort,
                )
        return run_codex_cli_chat(
            cfg.model_name,
            system_prompt,
            [{"role": "user", "content": user_prompt}],
            reasoning_effort=cfg.reasoning_effort,
        )
    client = create_openai_client(cfg)
    if image_data_url:
        user_content: object = [
            {"type": "text", "text": user_prompt},
            {"type": "image_url", "image_url": {"url": image_data_url}},
        ]
    else:
        user_content = user_prompt
    resp = client.chat.completions.create(
        model=cfg.model_name,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},  # type: ignore[arg-type]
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
    if cfg.provider == "chatgpt_oauth":
        return run_chatgpt_oauth_responses(
            user_id=cfg.user_id,
            model_name=cfg.model_name,
            system_prompt=system_prompt,
            messages=history,
            reasoning_effort=cfg.reasoning_effort,
        )
    if cfg.provider == "codex_cli":
        return run_codex_cli_chat(cfg.model_name, system_prompt, history, reasoning_effort=cfg.reasoning_effort)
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


def solve_image_with_llm(
    cfg: ResolvedLLMConfig,
    *,
    subject: str,
    province_name: str,
    image_data_url: Optional[str] = None,
    problem_text: str = "",
    hint: str = "",
) -> dict:
    """Call OpenAI-compatible Vision/Text LLM or local Codex CLI to parse and solve a STEM problem as structured JSON."""
    sub_cn = {"math": "高中数学", "physics": "高中物理", "chemistry": "高中化学"}.get(subject, "高中数理化")
    sys_prompt = (
        f"你是资深{sub_cn}高考名师（熟悉{province_name}考情）。请识别并分步解答学生上传或输入的题目。"
        "严格输出合法 JSON 对象，字段如下："
        '{"recognized_stem":"完整题干（含 $...$ LaTeX公式）",'
        '"steps":["第一步：...","第二步：...","第三步：..."],'
        '"final_answer":"最终规范结论（含公式）",'
        '"knowledge_points":["考点1","考点2"],'
        '"pitfalls":["易错点1","易错点2"]}'
        "注意 JSON 字符串内所有 LaTeX 反斜杠必须双写（如 \\\\frac）。只输出 JSON，不要输出多余文字。"
    )
    prompt_parts = [f"学科：{sub_cn}，目标考区：{province_name}。"]
    if problem_text.strip():
        prompt_parts.append(f"题目文本：\n{problem_text.strip()}")
    if hint.strip():
        prompt_parts.append(f"学生补充说明：{hint.strip()}")
    if image_data_url:
        prompt_parts.append("请准确识别下方图片中的题目、符号、公式或电路/受力图并分步解答。")

    if cfg.provider == "chatgpt_oauth":
        raw = run_chatgpt_oauth_responses(
            user_id=cfg.user_id,
            model_name=cfg.model_name,
            system_prompt=sys_prompt,
            messages=[{"role": "user", "content": "\n".join(prompt_parts)}],
            reasoning_effort=cfg.reasoning_effort,
            image_data_url=image_data_url,
        )
        parsed = extract_and_parse_json(raw)
        if not isinstance(parsed, dict):
            raise ValueError("识题结果格式异常")
        return parsed

    if cfg.provider == "codex_cli":
        prompt_text = "\n".join(prompt_parts)
        if image_data_url and "," in image_data_url:
            header, b64_data = image_data_url.split(",", 1)
            ext = ".png"
            if "jpeg" in header or "jpg" in header:
                ext = ".jpg"
            elif "webp" in header:
                ext = ".webp"
            with tempfile.TemporaryDirectory(prefix="zhixu_snap_") as tmpdir:
                img_path = str(Path(tmpdir) / f"problem{ext}")
                Path(img_path).write_bytes(base64.b64decode(b64_data))
                raw = run_codex_cli_chat(
                    cfg.model_name,
                    sys_prompt,
                    [{"role": "user", "content": prompt_text}],
                    image_path=img_path,
                )
        else:
            raw = run_codex_cli_chat(
                cfg.model_name,
                sys_prompt,
                [{"role": "user", "content": prompt_text}],
            )
        parsed = extract_and_parse_json(raw)
        if not isinstance(parsed, dict):
            raise ValueError("识题结果格式异常")
        return parsed

    client = create_openai_client(cfg)
    user_content: list[dict] = [{"type": "text", "text": "\n".join(prompt_parts)}]
    if image_data_url:
        user_content.append({"type": "image_url", "image_url": {"url": image_data_url}})

    resp = client.chat.completions.create(
        model=cfg.model_name,
        messages=[
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_content},  # type: ignore[arg-type]
        ],
        temperature=0.2,
    )
    raw = (resp.choices[0].message.content or "").strip() if resp.choices else ""
    if not raw:
        raise ValueError("模型未返回识题结果")
    parsed = extract_and_parse_json(raw)
    if not isinstance(parsed, dict):
        raise ValueError("识题结果格式异常")
    return parsed
