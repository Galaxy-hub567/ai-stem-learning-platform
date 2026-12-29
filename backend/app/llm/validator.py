import json
import random
import re
from typing import Literal
from pydantic import BaseModel, Field, field_validator


BANNED_QUESTION_PHRASES: tuple[str, ...] = (
    "题目有误",
    "题目可能有误",
    "题干有误",
    "选项有误",
    "重新检查",
    "请重新检查",
    "无法确定",
    "存在争议",
    "条件不足",
    "答案不唯一",
    "以上都对",
    "以上都不对",
    "上述均正确",
    "上述均不正确",
    "没有正确选项",
    "无正确选项",
)

_OPT_PREFIX_RE = re.compile(r"^\s*([A-Da-dＡ-Ｄａ-ｄ])\s*([.、．:：)）])\s*")
# A letter can also be a point, unit, or field in a STEM problem. Keep ambiguous
# references in their original order instead of rewriting scientific notation.
_OPTION_REFERENCE_RE = re.compile(
    r"(?<![A-Za-z])[A-DＡ-Ｄ]+(?![A-Za-z])"
    r"|(?:选|选项|答案是|答案为)\s*[a-dａ-ｄ]|[a-dａ-ｄ]\s*项"
    r"|第\s*[一二三四1-4１-４]\s*(?:个\s*)?(?:选项|项)"
)


def find_banned_question_phrase(q: "GeneratedQuestion") -> str | None:
    """Return the first banned self-doubt / invalid phrase found in a generated question, if any."""
    haystack = "\n".join([q.stem, q.explanation, *q.options])
    for phrase in BANNED_QUESTION_PHRASES:
        if phrase in haystack:
            return phrase
    return None


def shuffle_mcq_options(q: "GeneratedQuestion", rng: random.Random | None = None) -> "GeneratedQuestion":
    """Shuffle independent options while keeping position-dependent explanations valid."""
    if q.q_type != "mcq" or len(q.options) != 4:
        return q
    if any(_OPTION_REFERENCE_RE.search(text) for text in (q.stem, q.explanation, *q.options)):
        return q
    letters = "ABCD"
    ans_idx = letters.find(q.answer.strip().upper())
    if ans_idx < 0 or ans_idx >= 4:
        return q
    indexed = list(enumerate(q.options))
    (rng or random).shuffle(indexed)
    new_options = [text for _, text in indexed]
    new_ans_idx = next(i for i, (orig_i, _) in enumerate(indexed) if orig_i == ans_idx)
    return q.model_copy(update={"options": new_options, "answer": letters[new_ans_idx]})


class RubricStep(BaseModel):
    step: str = Field(min_length=2, max_length=300)
    points: float = Field(gt=0)


class GeneratedQuestion(BaseModel):
    q_type: Literal["mcq", "short"] = "mcq"
    stem: str = Field(min_length=6)
    options: list[str] = Field(default_factory=list, validate_default=True)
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
            # A lone colon can be part of a ratio such as a:b. Only interpret it
            # as a label separator when the whole set uses option prefixes.
            prefixes = [_OPT_PREFIX_RE.match(opt) for opt in v]
            labels = "".join(prefix[1] for prefix in prefixes if prefix).upper()
            all_labeled = labels in {"ABCD", "ＡＢＣＤ"}
            cleaned = [
                opt[prefix.end():].strip() if prefix and (all_labeled or prefix[2] not in ":：") else opt.strip()
                for opt, prefix in zip(v, prefixes)
            ]
            if len(cleaned) != 4 or not all(cleaned):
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


_LATEX_COLLISION_WORDS = (
    "frac", "forall", "flat", "theta", "times", "tan", "text", "tau", "tilde", "to", "triangle",
    "beta", "begin", "bar", "binom", "boxed", "big", "bot", "rho", "right", "Rightarrow",
    "rightarrow", "rangle", "nabla", "neq", "nu", "natural", "not",
)
# Match ONLY complete LaTeX control words (next char must NOT be an ASCII letter) so
# valid JSON escapes like `line\number` (\n + umber) are never mistakenly matched as `\nu`.
_LATEX_CMD_COLLISION_RE = re.compile(
    r"(?<!\\)\\(?=(?:" + "|".join(_LATEX_COLLISION_WORDS) + r")(?![A-Za-z]))"
)
_LATEX_PREFIX_BOUNDARY_RE = re.compile(
    r"^(?:" + "|".join(_LATEX_COLLISION_WORDS) + r")(?![A-Za-z])"
)


def _iter_balanced_json_candidates(text: str) -> list[str]:
    """Yield outermost balanced `{...}` or `[...]` slices in order, skipping earlier non-JSON tags like `[OK]`."""
    candidates: list[str] = []
    n = len(text)
    pos = 0
    while pos < n:
        start = -1
        open_ch = ""
        close_ch = ""
        for i in range(pos, n):
            ch = text[i]
            if ch == "{":
                start, open_ch, close_ch = i, "{", "}"
                break
            if ch == "[":
                start, open_ch, close_ch = i, "[", "]"
                break
        if start == -1:
            break

        depth = 0
        in_str = False
        escaped = False
        end_idx = -1
        for i in range(start, n):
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
                        end_idx = i
                        break
        if end_idx != -1:
            candidates.append(text[start : end_idx + 1])
            pos = end_idx + 1
        else:
            candidates.append(text[start:])
            break
    return candidates


def _strip_trailing_commas_outside_strings(text: str) -> str:
    """Remove trailing commas before `}` or `]` strictly outside JSON string literals."""
    out: list[str] = []
    n = len(text)
    i = 0
    in_str = False
    escaped = False
    while i < n:
        ch = text[i]
        if in_str:
            out.append(ch)
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_str = False
            i += 1
            continue
        if ch == '"':
            in_str = True
            out.append(ch)
            i += 1
            continue
        if ch == ",":
            k = i + 1
            while k < n and text[k] in " \t\r\n":
                k += 1
            if k < n and text[k] in "}]":
                i += 1
                continue
        out.append(ch)
        i += 1
    return "".join(out)


def _sanitize_json_strings(text: str, *, repair_dangling_quote_backslash: bool = False) -> str:
    """
    State-machine JSON sanitizer built for STEM LLM responses:
    - Escapes raw newlines/tabs/control chars inside strings
    - Repairs invalid single-backslash LaTeX escapes (\\Delta, \\sqrt, \\frac, etc.) inside strings
    - Escapes unescaped ASCII double quotes inside Chinese/STEM prose inside strings
    - Removes trailing commas ONLY outside strings
    - Optionally repairs dangling trailing backslash escaping a closing quote on a secondary pass
    """
    out: list[str] = []
    n = len(text)
    i = 0
    in_str = False
    valid_escapes = set('"\\/bfnrtu')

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
            # Check for complete LaTeX command collisions starting with f/t/b/r/n (e.g. \frac, \theta, \beta, \rho, \neq)
            rest = text[i + 1 : i + 18]
            if _LATEX_PREFIX_BOUNDARY_RE.match(rest):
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
                if nxt == '"' and repair_dangling_quote_backslash:
                    # Secondary recovery pass: if a stray trailing backslash escaped the closing quote
                    k = i + 2
                    while k < n and text[k] in " \t\r\n":
                        k += 1
                    if k < n and text[k] in ",}]":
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

    return _strip_trailing_commas_outside_strings("".join(out))


def _recover_truncated_questions_payload(text: str) -> dict | None:
    """
    If an LLM response containing `{"questions": [...]}` was truncated mid-question,
    salvage every complete, valid question object emitted before the cutoff
    (supporting both quiz `stem` items and OCR `question_md` items).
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
        obj = None
        for attempt_txt in (
            _LATEX_CMD_COLLISION_RE.sub(r"\\\\", chunk),
            _sanitize_json_strings(chunk, repair_dangling_quote_backslash=False),
            _sanitize_json_strings(chunk, repair_dangling_quote_backslash=True),
            chunk,
        ):
            try:
                parsed_chunk = json.loads(attempt_txt)
                if isinstance(parsed_chunk, dict) and (parsed_chunk.get("stem") or parsed_chunk.get("question_md")):
                    obj = parsed_chunk
                    break
            except json.JSONDecodeError:
                continue
        if obj is not None:
            recovered.append(obj)
        pos = end_idx + 1
    return {"questions": recovered} if recovered else None


def _try_parse_candidate(candidate: str) -> tuple[object | None, json.JSONDecodeError | None]:
    """Attempt multi-stage STEM-safe JSON parsing on one candidate slice."""
    first_err: json.JSONDecodeError | None = None
    attempts = (
        _LATEX_CMD_COLLISION_RE.sub(r"\\\\", candidate),
        _sanitize_json_strings(candidate, repair_dangling_quote_backslash=False),
        _sanitize_json_strings(candidate, repair_dangling_quote_backslash=True),
        candidate,
    )
    for variant in attempts:
        try:
            parsed = json.loads(variant)
            if isinstance(parsed, (dict, list)):
                return parsed, None
        except json.JSONDecodeError as exc:
            if first_err is None:
                first_err = exc
    return None, first_err


def extract_and_parse_json(raw_text: str) -> dict:
    """
    Extract JSON from raw LLM output with robust multi-stage repair for STEM LaTeX
    backslashes, raw newlines, unescaped inner quotes, trailing commas, and truncated arrays.
    """
    text = (raw_text or "").strip()
    candidates: list[str] = []
    seen: set[str] = set()

    def _add(cand: str) -> None:
        c = cand.strip()
        if c and c not in seen:
            seen.add(c)
            candidates.append(c)

    # 1. Complete response first (preserves triple-backtick code fences inside valid JSON strings!)
    if text.startswith("{") or text.startswith("["):
        _add(text)

    # 2. Fenced code blocks (and unclosed trailing fence if truncated)
    for m in re.finditer(r"```(?:json)?\s*([\s\S]*?)```", text, flags=re.IGNORECASE):
        _add(m.group(1))
    if text.startswith("```"):
        _add(re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE))

    # 3. Every balanced `{...}` / `[...]` slice in text (skips non-JSON prefixes like `[OK]`)
    for slice_cand in _iter_balanced_json_candidates(text):
        _add(slice_cand)

    if not candidates:
        _add(text)

    first_err: json.JSONDecodeError | None = None
    for cand in candidates:
        parsed, err = _try_parse_candidate(cand)
        if parsed is not None:
            return parsed  # type: ignore[return-value]
        if first_err is None and err is not None:
            first_err = err

    # 4. Last resort: salvage complete question/OCR items from truncated payloads
    for cand in candidates:
        for variant in (
            _sanitize_json_strings(cand, repair_dangling_quote_backslash=False),
            cand,
        ):
            salvaged = _recover_truncated_questions_payload(variant)
            if salvaged:
                return salvaged

    if first_err is not None:
        raise first_err
    raise ValueError("未能从模型输出中提取有效 JSON 对象")


def validate_generated_questions(
    raw_text: str,
    *,
    reject_banned: bool = True,
    shuffle_mcq: bool = False,
) -> list[GeneratedQuestion]:
    data = extract_and_parse_json(raw_text)
    if isinstance(data, list):
        data = {"questions": data}
    payload = GeneratedQuizPayload.model_validate(data)
    valid: list[GeneratedQuestion] = []
    banned_hits: list[str] = []
    for q in payload.questions:
        if reject_banned:
            hit = find_banned_question_phrase(q)
            if hit:
                banned_hits.append(hit)
                continue
        valid.append(shuffle_mcq_options(q) if shuffle_mcq else q)
    if not valid and banned_hits:
        raise ValueError(f"生成题目未通过质量校验（包含无效或自我怀疑表述：{banned_hits[0]}）")
    return valid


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
        for item in res.step_breakdown:
            item.awarded = round(min(item.max_points, max(0.0, item.awarded)), 1)
        summed = sum(item.awarded for item in res.step_breakdown)
        res.total_score = round(min(max_score, max(0.0, summed)), 1)
    else:
        res.total_score = round(min(max_score, max(0.0, res.total_score)), 1)
    return res
