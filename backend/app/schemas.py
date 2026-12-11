from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


SubjectType = Literal["math", "physics", "chemistry"]
ResourceType = Literal["lecture", "exam_paper", "homework", "blog", "video"]
ProviderType = Literal["openai", "deepseek", "qwen", "zhipu", "gemini", "ollama", "custom"]


# ---------- Users & Provinces ----------
class ProvinceOut(BaseModel):
    code: str
    name: str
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


class LLMConfigOut(BaseModel):
    source: Literal["user_byok", "server_env", "unconfigured"]
    provider: str
    base_url: str
    model_name: str
    has_api_key: bool
    masked_api_key: str
    temperature: float
    updated_at: Optional[datetime] = None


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
    knowledge_tags: list[str] = Field(default_factory=list)
    description: str = Field(default="", max_length=1000)
    content_text: str = Field(min_length=20, max_length=100000)


class ResourceLinkCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    resource_type: Literal["blog", "video"]
    subject: SubjectType
    province_code: str = Field(default="ALL", max_length=16)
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
    knowledge_tags: list[str]
    description: str
    original_filename: Optional[str]
    source_url: Optional[str]
    text_length: int
    text_preview: str
    created_at: datetime


class ResourceDetailOut(ResourceSummaryOut):
    extracted_text: Optional[str]
