from datetime import datetime, timezone
from typing import Optional
from sqlmodel import Field, SQLModel


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class ProvinceProfile(SQLModel, table=True):
    __tablename__ = "province_profiles"

    code: str = Field(primary_key=True, max_length=16)  # GD, JS, SD, ZJ, BJ, SH, ALL
    name: str = Field(max_length=64)
    exam_mode: str = Field(max_length=64)               # e.g. 新高考 I 卷（3+1+2）
    textbook_version: str = Field(max_length=128)       # e.g. 人教 A 版 / 人教版
    math_style: str = Field(default="")
    physics_style: str = Field(default="")
    chemistry_style: str = Field(default="")
    high_freq_topics_json: str = Field(default="{}")    # JSON dict: {math: [...], physics: [...], chemistry: [...]}


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: str = Field(primary_key=True, max_length=64)    # e.g. teacher_1, student_a
    username: str = Field(index=True, max_length=64)
    display_name: str = Field(max_length=64)
    role: str = Field(index=True, max_length=16)        # teacher | student
    province_code: str = Field(default="GD", foreign_key="province_profiles.code", max_length=16)
    grade: str = Field(default="高三", max_length=16)
    created_at: datetime = Field(default_factory=utc_now)


class UserLLMConfig(SQLModel, table=True):
    """Per-user BYOK LLM configuration (supports OpenAI/GPT, domestic models, Gemini, Ollama)."""
    __tablename__ = "user_llm_configs"

    user_id: str = Field(primary_key=True, foreign_key="users.id", max_length=64)
    provider: str = Field(max_length=32)                # openai | deepseek | qwen | zhipu | gemini | ollama | custom
    base_url: str = Field(max_length=255)
    model_name: str = Field(max_length=128)
    api_key: str = Field(default="", max_length=512)
    temperature: float = Field(default=0.3)
    updated_at: datetime = Field(default_factory=utc_now)


class Resource(SQLModel, table=True):
    """Unified learning resource table: lectures, past exams, homework files, blogs, videos."""
    __tablename__ = "resources"

    id: Optional[int] = Field(default=None, primary_key=True)
    teacher_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    title: str = Field(index=True, max_length=200)
    resource_type: str = Field(index=True, max_length=32)   # lecture | exam_paper | homework | blog | video
    subject: str = Field(index=True, max_length=32)         # math | physics | chemistry
    province_code: str = Field(default="ALL", index=True, foreign_key="province_profiles.code", max_length=16)
    knowledge_tags: str = Field(default="", max_length=500) # comma-separated tags
    description: str = Field(default="")
    file_path: Optional[str] = Field(default=None, max_length=500)      # relative path under uploads/
    original_filename: Optional[str] = Field(default=None, max_length=255)
    extracted_text: Optional[str] = Field(default=None)
    source_url: Optional[str] = Field(default=None, max_length=500)     # for blog / video links
    created_at: datetime = Field(default_factory=utc_now)


class Quiz(SQLModel, table=True):
    __tablename__ = "quizzes"

    id: Optional[int] = Field(default=None, primary_key=True)
    teacher_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    resource_id: Optional[int] = Field(default=None, foreign_key="resources.id")
    title: str = Field(max_length=200)
    subject: str = Field(index=True, max_length=32)         # math | physics | chemistry
    province_code: str = Field(default="ALL", index=True, foreign_key="province_profiles.code", max_length=16)
    status: str = Field(default="draft", index=True, max_length=16)  # draft | published
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Question(SQLModel, table=True):
    __tablename__ = "questions"

    id: Optional[int] = Field(default=None, primary_key=True)
    quiz_id: int = Field(index=True, foreign_key="quizzes.id")
    q_type: str = Field(default="mcq", max_length=16)       # mcq | short
    stem: str
    options_json: str = Field(default="[]")                 # JSON list of 4 options for mcq
    answer: str                                             # "A"/"B"/"C"/"D" or reference answer text
    rubric_json: str = Field(default="[]")                  # JSON list of grading steps for short answer
    explanation: str = Field(default="")
    knowledge_point: str = Field(default="综合", index=True, max_length=128)
    difficulty: int = Field(default=2, index=True)          # 1=基础, 2=中档, 3=压轴
    max_score: float = Field(default=5.0)
    source_wrong_id: Optional[int] = Field(default=None)
    created_at: datetime = Field(default_factory=utc_now)


class Submission(SQLModel, table=True):
    __tablename__ = "submissions"

    id: Optional[int] = Field(default=None, primary_key=True)
    quiz_id: int = Field(index=True, foreign_key="quizzes.id")
    student_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    mode: str = Field(default="exam", max_length=24)        # exam | adaptive | remediation
    total_score: float = Field(default=0.0)
    max_score: float = Field(default=0.0)
    status: str = Field(default="graded", max_length=32)    # graded | pending_short_grading
    started_at: datetime = Field(default_factory=utc_now)
    submitted_at: datetime = Field(default_factory=utc_now)


class Answer(SQLModel, table=True):
    __tablename__ = "answers"

    id: Optional[int] = Field(default=None, primary_key=True)
    submission_id: int = Field(index=True, foreign_key="submissions.id")
    question_id: int = Field(index=True, foreign_key="questions.id")
    student_answer: str = Field(default="")
    is_correct: Optional[bool] = Field(default=None)
    score: float = Field(default=0.0)
    max_score: float = Field(default=5.0)
    ai_feedback: str = Field(default="")
    teacher_override_score: Optional[float] = Field(default=None)
    created_at: datetime = Field(default_factory=utc_now)


class WrongQuestion(SQLModel, table=True):
    __tablename__ = "wrong_questions"

    id: Optional[int] = Field(default=None, primary_key=True)
    student_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    question_id: int = Field(index=True, foreign_key="questions.id")
    wrong_count: int = Field(default=1)
    mastered: bool = Field(default=False, index=True)
    last_wrong_at: datetime = Field(default_factory=utc_now)


class AsyncTask(SQLModel, table=True):
    __tablename__ = "async_tasks"

    id: str = Field(primary_key=True, max_length=64)        # UUID string
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    task_type: str = Field(index=True, max_length=32)       # generate_quiz | remediate_wrong | grade_short
    status: str = Field(default="queued", index=True, max_length=16)  # queued | running | succeeded | failed
    payload_json: str = Field(default="{}")
    result_json: Optional[str] = Field(default=None)
    error_msg: Optional[str] = Field(default=None)
    created_at: datetime = Field(default_factory=utc_now)
    started_at: Optional[datetime] = Field(default=None)
    finished_at: Optional[datetime] = Field(default=None)
