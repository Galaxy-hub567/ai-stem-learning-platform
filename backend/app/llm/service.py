from collections.abc import Iterator
import base64
from pathlib import Path
import tempfile
import threading
from typing import Any, Optional

from openai import APIError

from app.llm.chatgpt_oauth import run_chatgpt_oauth_responses, stream_chatgpt_oauth_events
from app.llm.codex_bridge import run_codex_cli_chat, stream_codex_cli_events
from app.llm.providers import (
    ResolvedLLMConfig,
    create_chat_completion_compat,
    create_openai_client,
    format_user_llm_error,
)
from app.llm.validator import (
    GeneratedQuestion,
    ShortAnswerGradeResult,
    extract_and_parse_json,
    validate_generated_questions,
    validate_short_grade,
)


def _as_nonempty_str_list(val: Any) -> list[str]:
    if isinstance(val, str):
        s = val.strip()
        return [s] if s else []
    if isinstance(val, list):
        out: list[str] = []
        for item in val:
            if item is None:
                continue
            s = str(item).strip()
            if s:
                out.append(s)
        return out
    return []


def _validate_solve_image_payload(parsed: Any) -> dict[str, Any]:
    if not isinstance(parsed, dict):
        raise ValueError("识题结果格式异常，请重试或切换其他模型")
    recognized_stem = str(parsed.get("recognized_stem") or "").strip()
    steps = _as_nonempty_str_list(parsed.get("steps"))
    final_answer = str(parsed.get("final_answer") or "").strip()
    knowledge_points = _as_nonempty_str_list(parsed.get("knowledge_points"))
    pitfalls = _as_nonempty_str_list(parsed.get("pitfalls"))
    if not steps or not final_answer:
        raise ValueError("识题结果不完整，缺少解题步骤或最终结论，请重试或切换其他模型")
    return {
        "recognized_stem": recognized_stem,
        "steps": steps,
        "final_answer": final_answer,
        "knowledge_points": knowledge_points,
        "pitfalls": pitfalls,
    }


def _call_chat_json(cfg: ResolvedLLMConfig, messages: list[dict]) -> str:
    if cfg.provider == "chatgpt_oauth":
        sys_msg = "\n\n".join(str(m.get("content", "")) for m in messages if m.get("role") == "system")
        rest = [m for m in messages if m.get("role") != "system"]
        out = (
            run_chatgpt_oauth_responses(
                user_id=cfg.user_id,
                model_name=cfg.model_name,
                system_prompt=sys_msg,
                messages=rest,
                reasoning_effort=cfg.reasoning_effort,
            )
            or ""
        ).strip()
        if not out:
            raise ValueError("大模型返回内容为空")
        return out
    if cfg.provider == "codex_cli":
        sys_msg = "\n\n".join(str(m.get("content", "")) for m in messages if m.get("role") == "system")
        rest = [m for m in messages if m.get("role") != "system"]
        out = (
            run_codex_cli_chat(cfg.model_name, sys_msg, rest, reasoning_effort=cfg.reasoning_effort) or ""
        ).strip()
        if not out:
            raise ValueError("大模型返回内容为空")
        return out

    client = create_openai_client(cfg)
    resp = create_chat_completion_compat(
        client,
        {
            "model": cfg.model_name,
            "messages": messages,
            "temperature": cfg.temperature,
            "max_tokens": 4096,
            "response_format": {"type": "json_object"},
        },
    )
    content = (resp.choices[0].message.content or "").strip() if resp.choices else ""
    if not content:
        raise ValueError("大模型返回内容为空")
    return content


class _MCQVerificationUnavailable(ValueError):
    """A failed verification request cannot be repaired by regenerating the quiz."""


def verify_mcq_with_llm(cfg: ResolvedLLMConfig, q: GeneratedQuestion) -> tuple[bool, str]:
    """Independently re-solve a generated MCQ at temperature 0 to catch flawed stems or wrong answer keys."""
    if q.q_type != "mcq":
        return True, q.answer
    if len(q.options) != 4:
        return False, "INVALID"
    letters = "ABCD"
    opts_text = "\n".join(f"{letters[i]}. {opt}" for i, opt in enumerate(q.options))
    verify_cfg = ResolvedLLMConfig(
        source=cfg.source,
        provider=cfg.provider,
        base_url=cfg.base_url,
        model_name=cfg.model_name,
        api_key=cfg.api_key,
        temperature=0.0,
        reasoning_effort="low",
        user_id=cfg.user_id,
    )
    raw = _call_chat_json(
        verify_cfg,
        [
            {
                "role": "system",
                "content": (
                    "你是高中数理化审题老师。请独立审题并计算，只输出严格 JSON："
                    '{"letter":"A|B|C|D|NONE","note":"一句话理由"}。'
                    '如果题目条件不足、答案不唯一、或四个选项均不正确，letter 必须输出 "NONE"。'
                ),
            },
            {"role": "user", "content": f"{q.stem}\n\n{opts_text}"},
        ],
    )
    try:
        parsed = extract_and_parse_json(raw)
    except ValueError:
        return False, "INVALID"
    got = str(parsed.get("letter") or "").strip().upper() if isinstance(parsed, dict) else ""
    if got not in {"A", "B", "C", "D", "NONE"}:
        return False, "INVALID"
    return got == q.answer.strip().upper(), got


def _review_mcq_batch(
    cfg: ResolvedLLMConfig,
    batch: list[GeneratedQuestion],
    seen_stems: set[str],
    remaining: int | None,
) -> tuple[list[GeneratedQuestion], str]:
    """Keep only confirmed MCQs. Avoid charging for repeats or unneeded items."""
    accepted: list[GeneratedQuestion] = []
    confirmed: set[str] = set()
    error = ""
    for q in batch:
        if q.q_type != "mcq":
            accepted.append(q)
            continue
        key = q.stem.strip()
        if key in seen_stems or key in confirmed or (remaining is not None and len(confirmed) >= remaining):
            continue
        try:
            ok, got = verify_mcq_with_llm(cfg, q)
        except Exception as exc:
            detail = "模型未返回可用的复核结果，请稍后重试或切换模型。"
            if isinstance(exc, TimeoutError):
                detail = "模型响应超时，请稍后重试或切换模型。"
            elif isinstance(exc, APIError):
                detail = format_user_llm_error(exc)
            raise _MCQVerificationUnavailable(f"选择题独立复核未完成。{detail}") from exc
        if ok:
            accepted.append(q)
            confirmed.add(key)
        elif got == "INVALID":
            error = "选择题独立复核结果格式无效，请重试或切换模型。"
        elif not error:
            error = "选择题未通过独立复核，答案不一致或没有唯一正确选项，请重新生成。"
    return accepted, error


def generate_questions_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    user_prompt: str,
    max_retries: int = 2,
    *,
    expected_mcq: Optional[int] = None,
    expected_short: Optional[int] = None,
    require_mcq_only: bool = False,
    verify_mcqs: bool = False,
    shuffle_mcq: bool = True,
) -> list[GeneratedQuestion]:
    """Call LLM and validate structured STEM questions with count/type checks, banned-phrase filtering, and optional independent MCQ re-solve."""
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    last_error: Optional[Exception] = None
    want_mcq = expected_mcq if expected_mcq is not None else None
    want_short = 0 if require_mcq_only else (expected_short if expected_short is not None else None)
    acc_mcq: list[GeneratedQuestion] = []
    acc_short: list[GeneratedQuestion] = []
    seen_stems: set[str] = set()

    for attempt in range(max_retries + 1):
        raw = _call_chat_json(cfg, messages)
        review_error = ""
        try:
            batch = validate_generated_questions(raw, reject_banned=True, shuffle_mcq=shuffle_mcq)
            if require_mcq_only:
                non_mcq = [q for q in batch if q.q_type != "mcq"]
                valid_mcqs = [q for q in batch if q.q_type == "mcq"]
                if non_mcq and not valid_mcqs:
                    raise ValueError("本次任务仅支持标准 4 选 1 选择题，不能返回简答题")
                batch = valid_mcqs

            if verify_mcqs and batch:
                remaining = want_mcq - len(acc_mcq) if want_mcq is not None else None
                batch, review_error = _review_mcq_batch(cfg, batch, seen_stems, remaining)
                if not batch and review_error:
                    raise ValueError(review_error)

            if want_mcq is None and want_short is None:
                if not batch:
                    raise ValueError("模型未返回有效题目")
                return batch

            for q in batch:
                key = q.stem.strip()
                if key in seen_stems:
                    continue
                if q.q_type == "mcq" and (want_mcq is None or len(acc_mcq) < want_mcq):
                    seen_stems.add(key)
                    acc_mcq.append(q)
                elif q.q_type == "short" and not require_mcq_only and (want_short is None or len(acc_short) < want_short):
                    seen_stems.add(key)
                    acc_short.append(q)

            need_mcq = max(0, (want_mcq or 0) - len(acc_mcq))
            need_short = 0 if require_mcq_only else max(0, (want_short or 0) - len(acc_short))
            if need_mcq == 0 and need_short == 0:
                return acc_mcq + acc_short

            if not need_mcq:
                review_error = ""
            raise ValueError(f"{review_error}题量不足：仍缺少选择题 {need_mcq} 道、简答题 {need_short} 道")
        except _MCQVerificationUnavailable:
            raise
        except Exception as exc:
            last_error = exc
            if attempt >= max_retries:
                break
            need_mcq = max(0, (want_mcq or 0) - len(acc_mcq)) if want_mcq is not None else None
            need_short = (
                0
                if require_mcq_only
                else (max(0, (want_short or 0) - len(acc_short)) if want_short is not None else None)
            )
            count_hint = ""
            if need_mcq is not None or need_short is not None:
                count_hint = (
                    f"- 本次请补齐剩余题目：单选题 {need_mcq or 0} 道"
                    + ("" if require_mcq_only else f"、简答题 {need_short or 0} 道")
                    + "，请勿与已生成题干重复；\n"
                )
            type_hint = "- 本次仅允许输出 q_type 为 mcq 的 4 选 1 单选题，严禁输出 short 简答题；\n" if require_mcq_only else ""
            review_hint = "- 请重新验算，逐项排除干扰项，保证唯一正确选项与答案、解析一致。\n" if review_error else ""
            # Reset to clean system + user prompt with concise repair rule so a truncated/malformed
            # prior JSON draft does not poison the retry context.
            messages = [
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": (
                        f"{user_prompt}\n\n"
                        "【格式修复要求】上一次输出未通过校验或题量不完整。请重新生成并只输出完整合法的 JSON 对象：\n"
                        f"{count_hint}"
                        f"{type_hint}"
                        f"{review_hint}"
                        "- 字符串值内部禁止出现未转义英文双引号 \"（中文引号请一律用「」或“”）和裸换行；\n"
                        "- 所有 LaTeX 反斜杠必须双写（如 \\\\frac、\\\\Delta）；\n"
                        "- 每道选择题包含恰好 4 个不重复选项且 answer 为 A/B/C/D，解析精炼完整，确保 JSON 正常闭合。"
                    ),
                },
            ]
    msg = (
        format_user_llm_error(last_error, "模型输出多次未通过格式校验或题量不足，请重试或适当减少单次题量")
        if last_error
        else "模型输出多次未通过格式校验，请重试或切换其他模型"
    )
    raise ValueError(msg)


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
            messages = [
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": f"{user_prompt}\n\n【格式修复要求】上一次评分输出 JSON 校验未通过，请仅重新输出完整合法的 JSON 评分对象。",
                },
            ]
    msg = (
        format_user_llm_error(last_error, "简答题批改输出未通过格式校验，请稍后重试或转由教师复核")
        if last_error
        else "简答题批改输出未通过格式校验，请稍后重试"
    )
    raise ValueError(msg)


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
    if cancel_event is not None and cancel_event.is_set():
        return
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
    stream = create_chat_completion_compat(
        client,
        {
            "model": cfg.model_name,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            "temperature": cfg.temperature,
            "stream": True,
        },
    )
    try:
        for chunk in stream:
            if cancel_event is not None and cancel_event.is_set():
                return
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta
            rc = getattr(delta, "reasoning_content", None) or getattr(delta, "reasoning", None)
            if isinstance(rc, str) and rc:
                yield ("thinking", rc)
            txt = getattr(delta, "content", None)
            if isinstance(txt, str) and txt:
                yield ("text", txt)
    finally:
        # Closing the generator alone can leave the SDK's HTTP response open.
        close = getattr(stream, "close", None)
        if close is not None:
            close()


def generate_markdown_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    user_prompt: str,
    image_data_url: Optional[str] = None,
) -> str:
    """Call LLM for free-form Markdown study guide, Skill synthesis, or multimodal vision reply."""
    if cfg.provider == "chatgpt_oauth":
        out = (
            run_chatgpt_oauth_responses(
                user_id=cfg.user_id,
                model_name=cfg.model_name,
                system_prompt=system_prompt,
                messages=[{"role": "user", "content": user_prompt}],
                reasoning_effort=cfg.reasoning_effort,
                image_data_url=image_data_url,
            )
            or ""
        ).strip()
        if not out:
            raise ValueError("大模型返回内容为空")
        return out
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
                out = (
                    run_codex_cli_chat(
                        cfg.model_name,
                        system_prompt,
                        [{"role": "user", "content": user_prompt}],
                        image_path=img_path,
                        reasoning_effort=cfg.reasoning_effort,
                    )
                    or ""
                ).strip()
                if not out:
                    raise ValueError("大模型返回内容为空")
                return out
        out = (
            run_codex_cli_chat(
                cfg.model_name,
                system_prompt,
                [{"role": "user", "content": user_prompt}],
                reasoning_effort=cfg.reasoning_effort,
            )
            or ""
        ).strip()
        if not out:
            raise ValueError("大模型返回内容为空")
        return out
    client = create_openai_client(cfg)
    if image_data_url:
        user_content: object = [
            {"type": "text", "text": user_prompt},
            {"type": "image_url", "image_url": {"url": image_data_url}},
        ]
    else:
        user_content = user_prompt
    resp = create_chat_completion_compat(
        client,
        {
            "model": cfg.model_name,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            "temperature": cfg.temperature,
        },
    )
    content = (resp.choices[0].message.content or "").strip() if resp.choices else ""
    if not content:
        raise ValueError("大模型返回内容为空")
    return content


def chat_tutor_with_llm(
    cfg: ResolvedLLMConfig,
    system_prompt: str,
    history: list[dict],
) -> str:
    if cfg.provider == "chatgpt_oauth":
        out = (
            run_chatgpt_oauth_responses(
                user_id=cfg.user_id,
                model_name=cfg.model_name,
                system_prompt=system_prompt,
                messages=history,
                reasoning_effort=cfg.reasoning_effort,
            )
            or ""
        ).strip()
        if not out:
            raise ValueError("AI 导师返回内容为空")
        return out
    if cfg.provider == "codex_cli":
        out = (
            run_codex_cli_chat(cfg.model_name, system_prompt, history, reasoning_effort=cfg.reasoning_effort) or ""
        ).strip()
        if not out:
            raise ValueError("AI 导师返回内容为空")
        return out
    client = create_openai_client(cfg)
    messages = [{"role": "system", "content": system_prompt}, *history]
    resp = create_chat_completion_compat(
        client,
        {
            "model": cfg.model_name,
            "messages": messages,
            "temperature": cfg.temperature,
        },
    )
    content = (resp.choices[0].message.content or "").strip() if resp.choices else ""
    if not content:
        raise ValueError("AI 导师返回内容为空")
    return content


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
        return _validate_solve_image_payload(parsed)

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
        return _validate_solve_image_payload(parsed)

    client = create_openai_client(cfg)
    user_content: list[dict] = [{"type": "text", "text": "\n".join(prompt_parts)}]
    if image_data_url:
        user_content.append({"type": "image_url", "image_url": {"url": image_data_url}})

    resp = create_chat_completion_compat(
        client,
        {
            "model": cfg.model_name,
            "messages": [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": user_content},
            ],
            "temperature": 0.2,
        },
    )
    raw = (resp.choices[0].message.content or "").strip() if resp.choices else ""
    if not raw:
        raise ValueError("模型未返回识题结果")
    parsed = extract_and_parse_json(raw)
    return _validate_solve_image_payload(parsed)
