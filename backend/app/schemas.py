from datetime import datetime
import re
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


SubjectType = Literal["math", "physics", "chemistry"]
ResourceType = Literal["lecture", "exam_paper", "homework", "blog", "video"]
ProviderType = Literal["chatgpt_oauth", "codex_cli", "openai", "deepseek", "qwen", "zhipu", "gemini", "ollama", "custom"]


# ---------- Users & Provinces ----------
class ProvinceOut(BaseModel):
    code: str
    name: str
    exam_region: str = "新课标 I 卷"
    exam_mode: str
    textbook_version: str
    math_style: str
    physics_style: str
    chemistry_style: str
    high_freq_topics: dict[str, list[str]]


class UserOut(BaseModel):
    id: str
    username: str
    display_name: str
    role: str
    province_code: str
    grade: str


class UserProfileUpdate(BaseModel):
    province_code: Optional[str] = Field(default=None, max_length=16)
    grade: Optional[Literal["高一", "高二", "高三"]] = None


# ---------- Multi-LLM BYOK ----------
class LLMProviderPreset(BaseModel):
    id: ProviderType
    name: str
    category: str
    default_base_url: str
    recommended_models: list[str]
    requires_api_key: bool
    notes: str


class LLMConfigUpsert(BaseModel):
    provider: ProviderType
    base_url: Optional[str] = Field(default=None, max_length=255)
    model_name: str = Field(min_length=1, max_length=128)
    api_key: Optional[str] = Field(default=None, max_length=512)
    temperature: float = Field(default=0.3, ge=0.0, le=1.5)
    reasoning_effort: Literal["low", "medium", "high"] = "medium"


class LLMConfigOut(BaseModel):
    source: Literal["user_byok", "server_env", "unconfigured"]
    provider: str
    base_url: str
    model_name: str
    has_api_key: bool
    masked_api_key: str
    temperature: float
    reasoning_effort: str = "medium"
    updated_at: Optional[datetime] = None


class ProviderCredentialUpsert(BaseModel):
    base_url: Optional[str] = Field(default=None, max_length=255)
    api_key: Optional[str] = Field(default=None, max_length=512)
    custom_models: list[str] = Field(default_factory=list)
    activate: bool = False
    model_name: Optional[str] = Field(default=None, max_length=128)


class LLMSwitchRequest(BaseModel):
    provider: ProviderType
    model_name: str = Field(min_length=1, max_length=128)
    reasoning_effort: Literal["low", "medium", "high"] = "medium"


class LLMTestRequest(BaseModel):
    """Optionally test unsaved form values; if omitted, tests the active saved/env config."""
    provider: Optional[ProviderType] = None
    base_url: Optional[str] = None
    model_name: Optional[str] = None
    api_key: Optional[str] = None


class LLMTestResponse(BaseModel):
    ok: bool
    provider: str
    model_name: str
    latency_ms: int
    message: str
    sample_reply: Optional[str] = None


# ---------- Unified Learning Resources ----------
class ResourceTextCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    resource_type: Literal["lecture", "exam_paper", "homework"] = "lecture"
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
    chapter_id: Optional[int] = None
    source_origin: str = Field(default="教师文本录入", max_length=128)
    knowledge_tags: list[str] = Field(default_factory=list)
    description: str = Field(default="", max_length=1000)
    content_text: str = Field(min_length=20, max_length=100000)


class ResourceLinkCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    resource_type: Literal["blog", "video"]
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
    chapter_id: Optional[int] = None
    source_origin: str = Field(default="公开网络资源", max_length=128)
    knowledge_tags: list[str] = Field(default_factory=list)
    description: str = Field(default="", max_length=1000)
    source_url: str = Field(min_length=8, max_length=500)

    @field_validator("source_url")
    @classmethod
    def validate_http_url(cls, v: str) -> str:
        s = v.strip()
        if not (s.startswith("http://") or s.startswith("https://")):
            raise ValueError("链接必须以 http:// 或 https:// 开头")
        return s


class ResourceFetchUrlRequest(BaseModel):
    url: str = Field(min_length=10, max_length=600)
    title: Optional[str] = Field(default=None, max_length=200)
    resource_type: Literal["lecture", "exam_paper", "homework", "blog"] = "lecture"
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
    chapter_id: Optional[int] = None
    knowledge_tags: list[str] = Field(default_factory=list)
    description: str = Field(default="", max_length=1000)


class ResourceAIGuideRequest(BaseModel):
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
    chapter_id: Optional[int] = None
    title: Optional[str] = Field(default=None, max_length=200)
    extra_notes: str = Field(default="", max_length=1000)


class ResourceUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    subject: Optional[SubjectType] = None
    province_code: Optional[str] = Field(default=None, max_length=16)
    knowledge_tags: Optional[list[str]] = None
    description: Optional[str] = Field(default=None, max_length=1000)
    source_url: Optional[str] = Field(default=None, max_length=500)


class ResourceSummaryOut(BaseModel):
    id: int
    teacher_id: str
    title: str
    resource_type: str
    subject: str
    province_code: str
    chapter_id: Optional[int] = None
    source_origin: str = "教师校本上传"
    knowledge_tags: list[str]
    description: str
    original_filename: Optional[str]
    source_url: Optional[str]
    text_length: int
    text_preview: str
    created_at: datetime


class ResourceDetailOut(ResourceSummaryOut):
    extracted_text: Optional[str]


# ---------- Async Tasks ----------
class AsyncTaskOut(BaseModel):
    task_id: str
    user_id: str
    task_type: str
    status: str
    result: Optional[dict] = None
    error_msg: Optional[str] = None
    created_at: datetime
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None


# ---------- Quizzes & Questions ----------
class RubricStepSchema(BaseModel):
    step: str = Field(min_length=1, max_length=300)
    points: float = Field(gt=0)


class QuestionCreate(BaseModel):
    q_type: Literal["mcq", "short"] = "mcq"
    stem: str = Field(min_length=4)
    options: list[str] = Field(default_factory=list)
    answer: str = Field(min_length=1)
    rubric: list[RubricStepSchema] = Field(default_factory=list)
    explanation: str = Field(default="")
    knowledge_point: str = Field(default="综合", max_length=128)
    difficulty: int = Field(default=2, ge=1, le=3)
    max_score: float = Field(default=5.0, gt=0)


class QuestionUpdate(BaseModel):
    q_type: Optional[Literal["mcq", "short"]] = None
    stem: Optional[str] = Field(default=None, min_length=4)
    options: Optional[list[str]] = None
    answer: Optional[str] = Field(default=None, min_length=1)
    rubric: Optional[list[RubricStepSchema]] = None
    explanation: Optional[str] = None
    knowledge_point: Optional[str] = Field(default=None, max_length=128)
    difficulty: Optional[int] = Field(default=None, ge=1, le=3)
    max_score: Optional[float] = Field(default=None, gt=0)


class QuestionStudentOut(BaseModel):
    """Student-safe view: intentionally omits answer, rubric, and explanation."""
    id: int
    quiz_id: int
    q_type: str
    stem: str
    options: list[str]
    knowledge_point: str
    difficulty: int
    max_score: float


class QuestionTeacherOut(QuestionStudentOut):
    answer: str
    rubric: list[dict]
    explanation: str
    source_wrong_id: Optional[int] = None


class QuizCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
    resource_id: Optional[int] = None
    status: Literal["draft", "published"] = "draft"
    questions: list[QuestionCreate] = Field(default_factory=list)


class QuizUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    subject: Optional[SubjectType] = None
    province_code: Optional[str] = Field(default=None, max_length=16)
    status: Optional[Literal["draft", "published"]] = None


class QuizGenerateRequest(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
    resource_id: Optional[int] = None
    topic_text: str = Field(default="", max_length=20000)
    mcq_count: int = Field(default=3, ge=0, le=20)
    short_count: int = Field(default=1, ge=0, le=10)
    difficulty: int = Field(default=2, ge=1, le=3)
    knowledge_focus: str = Field(default="", max_length=200)
    prompt_version: Literal["v1", "v2"] = "v2"


class QuizImportJsonRequest(BaseModel):
    """For web-subscription users (ChatGPT Plus / Gemini Web): paste generated JSON to import directly."""
    title: str = Field(min_length=1, max_length=200)
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
    resource_id: Optional[int] = None
    raw_json_text: str = Field(min_length=10)


class QuizImportBulkRequest(BaseModel):
    """Bulk import full exam papers from CSV or Markdown format."""
    title: str = Field(min_length=1, max_length=200)
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
    chapter_id: Optional[int] = None
    grade_hint: str = Field(default="高三", max_length=16)
    source_origin: str = Field(default="批量导入题库", max_length=128)
    format: Literal["csv", "markdown"] = "markdown"
    content: str = Field(min_length=10, max_length=200000)
    publish_immediately: bool = False


class QuizSummaryOut(BaseModel):
    id: int
    teacher_id: str
    resource_id: Optional[int]
    chapter_id: Optional[int] = None
    title: str
    subject: str
    province_code: str
    grade_hint: str = "高三"
    source_origin: str = "教师自建试卷"
    status: str
    question_count: int
    submission_count: int = 0
    created_at: datetime
    updated_at: datetime


class QuizDetailOut(QuizSummaryOut):
    quiz_version: str = Field(description="本次打开的试卷版本，交卷时原样回传。")
    questions: list[QuestionTeacherOut | QuestionStudentOut]


# ---------- Submissions & Grading ----------
class AnswerSubmitItem(BaseModel):
    question_id: int
    student_answer: str = ""


class QuizSubmitRequest(BaseModel):
    attempt_id: Optional[str] = Field(
        default=None, min_length=1, max_length=80, pattern=r"^[A-Za-z0-9._:-]+$"
    )
    quiz_version: Optional[str] = Field(
        default=None, max_length=128,
        description="原样回传打开试卷时的 quiz_version。旧客户端省略时按当前试卷判分，无法检测期间的改题。",
    )
    answers: list[AnswerSubmitItem] = Field(min_length=1)
    mode: Literal["exam", "adaptive", "remediation"] = "exam"


class AnswerOverrideRequest(BaseModel):
    override_score: float = Field(ge=0)
    teacher_comment: Optional[str] = Field(default=None, max_length=1000)


# ---------- Wrong Questions & Remediation ----------
class WrongMasteredToggle(BaseModel):
    mastered: bool


class RemediationRequest(BaseModel):
    wrong_question_ids: list[int] = Field(min_length=1, max_length=10)
    province_code: Optional[str] = Field(default=None, max_length=16)


# ---------- Adaptive Mode ----------
class AdaptiveStartRequest(BaseModel):
    subject: SubjectType
    province_code: Optional[str] = Field(default=None, max_length=16)
    initial_difficulty: int = Field(default=2, ge=1, le=3)


class AdaptiveAnswerRequest(BaseModel):
    subject: SubjectType
    province_code: Optional[str] = Field(default=None, max_length=16)
    question_id: int
    student_answer: str
    current_difficulty: int = Field(ge=1, le=3)
    answered_question_ids: list[int] = Field(default_factory=list)
    trajectory: list[int] = Field(default_factory=list)


class AdaptiveTopupRequest(BaseModel):
    subject: SubjectType
    province_code: Optional[str] = Field(default=None, max_length=16)
    target_difficulty: int = Field(default=2, ge=1, le=3)
    count: int = Field(default=3, ge=1, le=5)
    knowledge_focus: str = Field(default="", max_length=200)


# ---------- Single-Question AI Tutor ----------
class TutorAskRequest(BaseModel):
    question_id: int
    message: str = Field(min_length=1, max_length=2000)
    student_wrong_answer: str = Field(default="", max_length=2000)


class TutorMessageOut(BaseModel):
    id: int
    question_id: int
    role: str
    content: str
    created_at: datetime


# ---------- Notion-Style Study Notes ----------
class StudyNoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    subject: SubjectType = "math"
    chapter_id: Optional[int] = None
    content_md: str = Field(default="", max_length=100000)
    tags: list[str] = Field(default_factory=list)
    pinned: bool = False


class StudyNoteUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    subject: Optional[SubjectType] = None
    chapter_id: Optional[int] = None
    content_md: Optional[str] = Field(default=None, max_length=100000)
    tags: Optional[list[str]] = None
    pinned: Optional[bool] = None


class StudyNoteOut(BaseModel):
    id: int
    user_id: str
    title: str
    subject: str
    chapter_id: Optional[int] = None
    content_md: str
    tags: list[str]
    pinned: bool
    created_at: datetime
    updated_at: datetime


class NoteAIAssistRequest(BaseModel):
    title: str = Field(default="", max_length=200)
    subject: SubjectType = "math"
    content_md: str = Field(min_length=5, max_length=50000)
    action: Literal["summarize", "expand_formulas", "make_flashcards"] = "summarize"


class NoteAIAssistResponse(BaseModel):
    result_md: str
    mode: Literal["live_llm", "chatgpt_oauth", "codex_cli", "demo_engine"]


# ---------- Global AI Study Copilot & Snap-Solve ----------
class CopilotChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=3000)
    page_context: str = Field(default="", max_length=128)
    subject: Optional[SubjectType] = None
    provider: Optional[str] = Field(default=None, max_length=32)
    model_name: Optional[str] = Field(default=None, max_length=128)
    reasoning_effort: Optional[str] = Field(default=None, max_length=16)
    use_web_search: bool = False
    route_path: Optional[str] = Field(default=None, max_length=256)
    selected_text: Optional[str] = Field(default=None, max_length=2000)


class CopilotMessageOut(BaseModel):
    id: int
    role: str
    content: str
    page_context: str
    mode: str
    created_at: datetime


class SolveImageRequest(BaseModel):
    image_data_url: Optional[str] = Field(default=None, max_length=8_000_000)
    problem_text: str = Field(default="", max_length=4000)
    subject: SubjectType = "math"
    hint: str = Field(default="", max_length=500)


class SolveImageResponse(BaseModel):
    recognized_stem: str
    steps: list[str]
    final_answer: str
    knowledge_points: list[str]
    pitfalls: list[str]
    recommended_chapter_id: Optional[int] = None
    recommended_chapter_title: str = ""
    mode: Literal["live_llm", "chatgpt_oauth", "codex_cli", "demo_engine"]


# ---------- Auth (Register / Login) ----------
_USERNAME_RE = re.compile(r"^[a-zA-Z0-9_]+$")


class AuthRegisterRequest(BaseModel):
    username: str
    password: str
    display_name: str
    role: Literal["student", "teacher"] = "student"
    province_code: str = Field(default="GD", max_length=16)
    grade: Literal["高一", "高二", "高三"] = "高三"

    @field_validator("username")
    @classmethod
    def _validate_username(cls, v: str) -> str:
        clean = (v or "").strip()
        if len(clean) < 3 or len(clean) > 32:
            raise ValueError("登录账号长度需在 3 至 32 个字符之间")
        if not _USERNAME_RE.fullmatch(clean):
            raise ValueError("登录账号仅支持英文字母、数字和下划线（不能包含中文或空格）")
        return clean

    @field_validator("password")
    @classmethod
    def _validate_password(cls, v: str) -> str:
        if len(v or "") < 6:
            raise ValueError("登录密码至少需要 6 位字符")
        if len(v) > 64:
            raise ValueError("登录密码不能超过 64 位字符")
        return v

    @field_validator("display_name")
    @classmethod
    def _validate_display_name(cls, v: str) -> str:
        clean = (v or "").strip()
        if not clean:
            raise ValueError("请填写你的名字或昵称")
        if len(clean) > 40:
            raise ValueError("名字或昵称不能超过 40 个字符")
        return clean


class AuthLoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


# ---------- Classrooms ----------
class ClassroomCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=128)
    subject: Literal["all", "math", "physics", "chemistry"] = "all"
    province_code: str = Field(default="ALL", max_length=16)
    grade: Literal["高一", "高二", "高三"] = "高三"
    description: str = Field(default="", max_length=500)


class ClassroomJoinRequest(BaseModel):
    invite_code: str = Field(min_length=4, max_length=16)


class ClassroomOut(BaseModel):
    id: int
    name: str
    invite_code: str
    teacher_id: str
    teacher_name: str
    subject: str
    province_code: str
    grade: str
    description: str
    member_count: int
    avg_accuracy_pct: Optional[float] = None
    created_at: datetime


# ---------- Textbooks & Live AI Lecturer ----------
class TextbookImportTextRequest(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    subject: SubjectType = "math"
    province_code: str = Field(default="ALL", max_length=16)
    grade_hint: str = Field(default="高一至高三", max_length=32)
    content_text: str = Field(min_length=50, max_length=300000)


class TextbookExplainRequest(BaseModel):
    chapter_index: int = Field(ge=0)
    question: str = Field(default="", max_length=2000)
    style: Literal["intuitive", "exam_sprint", "derivation"] = "intuitive"


class TextbookLectureMessageOut(BaseModel):
    id: int
    textbook_id: int
    chapter_index: int
    role: str
    content: str
    mode: str
    created_at: datetime


class TextbookImportLectureRequest(BaseModel):
    chapter_index: int = Field(ge=0)
    question: str = Field(default="", max_length=2000)
    answer_md: str = Field(min_length=4, max_length=100000)
    source_label: str = Field(default="ChatGPT 网页订阅精讲", max_length=64)


class VisualGenerateRequest(BaseModel):
    problem_text: str = Field(min_length=4, max_length=12000)
    subject: SubjectType = "physics"
    chapter_title: str = Field(default="", max_length=200)
    explanation_md: str = Field(default="", max_length=12000)
    scene_hint: str = Field(default="", max_length=128)


class VisualGenerateResponse(BaseModel):
    title: str
    subject: str
    scene_type: str
    summary: str
    stages: list[dict]
    html: str
    mode: str
