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


_INVALID_JSON_ESCAPE_RE = re.compile(r'(?<!\\)\\(?!["\\/bfnrtu])')
_LATEX_CMD_COLLISION_RE = re.compile(
    r'(?<!\\)\\(?=(?:frac|forall|flat|theta|times|tan|text|tau|tilde|to\b|triangle|'
    r'beta|begin|bar|binom|boxed|big|bot|rho|right|Rightarrow|rightarrow|rangle|'
    r'nabla|neq|nu|natural|not\b))'
)


def extract_and_parse_json(raw_text: str) -> dict:
    """
    Extract JSON from raw LLM output (handling markdown code fences and unescaped LaTeX
    backslashes like \\frac, \\theta, \\Delta, \\sqrt that break or corrupt JSON in STEM quizzes).
    """
    text = (raw_text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, flags=re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()

    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        text = text[first_brace : last_brace + 1]

    # Protect LaTeX commands starting with f/t/b/r/n from silent control-char corruption
    cleaned = _LATEX_CMD_COLLISION_RE.sub(r"\\\\", text)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        sanitized = _INVALID_JSON_ESCAPE_RE.sub(r"\\\\", cleaned)
        return json.loads(sanitized)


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
