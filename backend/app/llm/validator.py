import json
import re
from typing import Literal
from pydantic import BaseModel, Field, field_validator


class RubricStep(BaseModel):
    step: str = Field(min_length=2, max_length=300)
    points: float = Field(gt=0)


class GeneratedQuestion(BaseModel):
    q_type: Literal["mcq", "short"] = "mcq"
    stem: str = Field(min_length=6)
    options: list[str] = Field(default_factory=list)
    answer: str = Field(min_length=1)
    rubric: list[RubricStep] = Field(default_factory=list)
    explanation: str = Field(min_length=4)
    knowledge_point: str = Field(default="综合", min_length=1, max_length=128)
    difficulty: int = Field(default=2, ge=1, le=3)
    max_score: float = Field(default=5.0, gt=0)

    @field_validator("options")
    @classmethod
    def check_options(cls, v: list[str], info) -> list[str]:
        q_type = info.data.get("q_type", "mcq")
        if q_type == "mcq":
            cleaned = [opt.strip() for opt in v if opt and opt.strip()]
            if len(cleaned) != 4:
                raise ValueError("选择题必须包含恰好 4 个非空选项")
            if len(set(cleaned)) != 4:
                raise ValueError("选择题存在重复选项")
            return cleaned
        return v

    @field_validator("answer")
    @classmethod
    def check_answer(cls, v: str, info) -> str:
        ans = v.strip()
        q_type = info.data.get("q_type", "mcq")
        if q_type == "mcq":
            upper = ans.upper()
            if upper not in {"A", "B", "C", "D"}:
                raise ValueError(f"选择题答案必须为 A/B/C/D，当前为：{ans}")
            return upper
        return ans


class GeneratedQuizPayload(BaseModel):
    questions: list[GeneratedQuestion] = Field(min_length=1)


_LATEX_CMD_COLLISION_RE = re.compile(
    r'(?<!\\)\\(?=(?:frac|forall|flat|theta|times|tan|text|tau|tilde|to\b|triangle|'
    r'beta|begin|bar|binom|boxed|big|bot|rho|right|Rightarrow|rightarrow|rangle|'
    r'nabla|neq|nu|natural|not\b))'
)
_TRAILING_COMMA_RE = re.compile(r",\s*([}\]])")


def _extract_balanced_json(text: str) -> str:
    """Extract the first balanced outermost `{...}` or `[...]` respecting JSON strings."""
    start = -1
    open_ch = ""
    close_ch = ""
    for i, ch in enumerate(text):
        if ch == "{":
            start, open_ch, close_ch = i, "{", "}"
            break
        if ch == "[":
            start, open_ch, close_ch = i, "[", "]"
            break
    if start == -1:
        return text

    depth = 0
    in_str = False
    escaped = False
    for i in range(start, len(text)):
        ch = text[i]
        if in_str:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_str = False
        else:
            if ch == '"':
                in_str = True
            elif ch == open_ch:
                depth += 1
            elif ch == close_ch:
                depth -= 1
                if depth == 0:
                    return text[start : i + 1]
    return text[start:]


def _sanitize_json_strings(text: str) -> str:
    """
    State-machine JSON sanitizer built for STEM LLM responses:
    - Escapes raw newlines/tabs/control chars inside strings
    - Repairs invalid single-backslash LaTeX escapes (\\Delta, \\sqrt, \\frac, etc.) inside strings
    - Escapes unescaped ASCII double quotes inside Chinese/STEM prose inside strings
    - Removes trailing commas before `}` or `]`
    """
    out: list[str] = []
    n = len(text)
    i = 0
    in_str = False
    valid_escapes = set('"\\/bfnrtu')
    latex_collision_prefixes = (
        "frac", "forall", "flat", "theta", "times", "tan", "text", "tau", "tilde", "triangle",
        "beta", "begin", "bar", "binom", "boxed", "big", "bot", "rho", "right", "Rightarrow",
        "rightarrow", "rangle", "nabla", "neq", "nu", "natural",
    )

    while i < n:
        ch = text[i]
        if not in_str:
            out.append(ch)
            if ch == '"':
                in_str = True
            i += 1
            continue

        # Inside a JSON string literal
        if ch == "\\":
            if i + 1 >= n:
                out.append("\\\\")
                i += 1
                continue
            nxt = text[i + 1]
            # Check for LaTeX command collisions starting with f/t/b/r/n (e.g. \frac, \theta, \beta, \rho, \neq)
            rest = text[i + 1 : i + 16]
            if any(rest.startswith(p) for p in latex_collision_prefixes) or re.match(r"(?:to|not)\b", rest):
                out.append("\\\\")
                i += 1
                continue
            if nxt in valid_escapes:
                if nxt == "u":
                    hex_part = text[i + 2 : i + 6]
                    if len(hex_part) == 4 and all(c in "0123456789abcdefABCDEF" for c in hex_part):
                        out.append(text[i : i + 6])
                        i += 6
                        continue
                    out.append("\\\\")
                    i += 1
                    continue
                if nxt == '"':
                    # Guard against trailing backslash accidentally escaping the closing quote of a value:
                    # Look past whitespace after `\"`; if next token is a structural JSON delimiter,
                    # treat `\` as a literal escaped backslash and `"` as the closing quote!
                    k = i + 2
                    while k < n and text[k] in " \t\r\n":
                        k += 1
                    if k < n and text[k] in ",}]":
                        # Only treat as closing quote if followed by key/value structure (e.g. `, "` or `}` or `]`)
                        m = k + 1
                        while m < n and text[m] in " \t\r\n":
                            m += 1
                        if text[k] in "}]" or (m < n and text[m] in '"[{'):
                            out.append('\\\\"')
                            in_str = False
                            i += 2
                            continue
                out.append("\\" + nxt)
                i += 2
                continue
            # Invalid escape like \Delta, \sqrt, \alpha, \cdot, \, -> double the backslash
            out.append("\\\\")
            i += 1
            continue

        if ch == '"':
            # Decide whether this `"` closes the JSON string or is an unescaped inner quote inside prose
            k = i + 1
            while k < n and text[k] in " \t\r\n":
                k += 1
            if k >= n or text[k] in ",}]:":
                out.append('"')
                in_str = False
            else:
                out.append('\\"')
            i += 1
            continue

        if ch == "\n":
            out.append("\\n")
            i += 1
            continue
        if ch == "\r":
            out.append("\\r")
            i += 1
            continue
        if ch == "\t":
            out.append("\\t")
            i += 1
            continue
        if ord(ch) < 0x20:
            i += 1
            continue

        out.append(ch)
        i += 1

    repaired = "".join(out)
    return _TRAILING_COMMA_RE.sub(r"\1", repaired)


def _recover_truncated_questions_payload(text: str) -> dict | None:
    """
    If an LLM response containing `{"questions": [...]}` was truncated mid-question,
    salvage every complete, valid question object emitted before the cutoff.
    """
    q_match = re.search(r'"questions"\s*:\s*\[', text)
    if not q_match:
        return None
    pos = q_match.end()
    n = len(text)
    recovered: list[dict] = []
    while pos < n:
        while pos < n and text[pos] in " \t\r\n,":
            pos += 1
        if pos >= n or text[pos] != "{":
            break
        depth = 0
        in_str = False
        escaped = False
        end_idx = -1
        for j in range(pos, n):
            c = text[j]
            if in_str:
                if escaped:
                    escaped = False
                elif c == "\\":
                    escaped = True
                elif c == '"':
                    in_str = False
            else:
                if c == '"':
                    in_str = True
                elif c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                    if depth == 0:
                        end_idx = j
                        break
        if end_idx == -1:
            break
        chunk = text[pos : end_idx + 1]
        try:
            obj = json.loads(chunk)
            if isinstance(obj, dict) and obj.get("stem"):
                recovered.append(obj)
        except json.JSONDecodeError:
            try:
                obj = json.loads(_sanitize_json_strings(chunk))
                if isinstance(obj, dict) and obj.get("stem"):
                    recovered.append(obj)
            except json.JSONDecodeError:
                pass
        pos = end_idx + 1
    return {"questions": recovered} if recovered else None


def extract_and_parse_json(raw_text: str) -> dict:
    """
    Extract JSON from raw LLM output with robust multi-stage repair for STEM LaTeX
    backslashes, raw newlines, unescaped inner quotes, trailing commas, and truncated arrays.
    """
    text = (raw_text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, flags=re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    elif text.startswith("```"):
        # Unclosed code fence (truncated response)
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE).strip()

    candidate = _extract_balanced_json(text)

    # 1. Fast path with LaTeX collision protection only
    protected = _LATEX_CMD_COLLISION_RE.sub(r"\\\\", candidate)
    try:
        return json.loads(protected)
    except json.JSONDecodeError as first_err:
        # 2. Full state-machine string repair (fixes unescaped newlines, quotes, LaTeX backslashes, trailing commas)
        sanitized = _sanitize_json_strings(candidate)
        try:
            return json.loads(sanitized)
        except json.JSONDecodeError:
            # 3. Try raw JSON without LaTeX rewrite in case regex altered an already-valid string
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                # 4. Salvage complete question items from truncated JSON payloads
                salvaged = _recover_truncated_questions_payload(sanitized) or _recover_truncated_questions_payload(candidate)
                if salvaged:
                    return salvaged
                raise first_err


def validate_generated_questions(raw_text: str) -> list[GeneratedQuestion]:
    data = extract_and_parse_json(raw_text)
    if isinstance(data, list):
        data = {"questions": data}
    payload = GeneratedQuizPayload.model_validate(data)
    return payload.questions


class StepScoreItem(BaseModel):
    step: str
    awarded: float = Field(ge=0)
    max_points: float = Field(gt=0)
    comment: str = ""


class ShortAnswerGradeResult(BaseModel):
    total_score: float = Field(ge=0)
    step_breakdown: list[StepScoreItem] = Field(default_factory=list)
    feedback: str = Field(min_length=2)


def validate_short_grade(raw_text: str, max_score: float) -> ShortAnswerGradeResult:
    data = extract_and_parse_json(raw_text)
    res = ShortAnswerGradeResult.model_validate(data)
    if res.step_breakdown:
        summed = sum(min(item.awarded, item.max_points) for item in res.step_breakdown)
        res.total_score = round(min(max_score, max(0.0, summed)), 1)
    else:
        res.total_score = round(min(max_score, max(0.0, res.total_score)), 1)
    return res
