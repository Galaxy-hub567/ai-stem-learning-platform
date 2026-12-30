from datetime import date, datetime, timezone
from uuid import uuid4
from sqlalchemy import ForeignKeyConstraint, Index, UniqueConstraint
from typing import Optional
from sqlmodel import Field, SQLModel


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class ProvinceProfile(SQLModel, table=True):
    __tablename__ = "province_profiles"

    code: str = Field(primary_key=True, max_length=16)  # ALL + 31 provinces (GD, ZJ, JS, BJ, SH, ...)
    name: str = Field(max_length=64)
    exam_region: str = Field(default="新课标 I 卷", max_length=32)  # 全国通用 | 新课标 I 卷 | 新课标 II 卷 | 自主命题
    exam_mode: str = Field(max_length=64)
    textbook_version: str = Field(max_length=128)
    math_style: str = Field(default="")
    physics_style: str = Field(default="")
    chemistry_style: str = Field(default="")
    high_freq_topics_json: str = Field(default="{}")


class CurriculumChapter(SQLModel, table=True):
    """Official Chinese high-school STEM curriculum chapter tree (Grades 10-12)."""
    __tablename__ = "curriculum_chapters"

    id: Optional[int] = Field(default=None, primary_key=True)
    subject: str = Field(index=True, max_length=32)      # math | physics | chemistry
    book_name: str = Field(index=True, max_length=64)    # 必修第一册 | 选择性必修第一册 ...
    grade_hint: str = Field(default="高一", max_length=16)
    chapter_no: int = Field(default=1)
    title: str = Field(max_length=128)
    key_points_json: str = Field(default="[]")           # JSON list of knowledge point strings
    gaokao_weight: str = Field(default="核心高频", max_length=32)
    exam_tips: str = Field(default="")


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: str = Field(primary_key=True, max_length=64)
    username: str = Field(index=True, max_length=64)
    display_name: str = Field(max_length=64)
    role: str = Field(index=True, max_length=16)        # teacher | student
    province_code: str = Field(default="GD", foreign_key="province_profiles.code", max_length=16)
    grade: str = Field(default="高三", max_length=16)
    password_hash: str = Field(default="", max_length=255)
    created_at: datetime = Field(default_factory=utc_now)


class UserLLMConfig(SQLModel, table=True):
    """Per-user active LLM configuration (Subscription CLI, OpenAI/GPT, domestic models, Gemini, Ollama, custom)."""
    __tablename__ = "user_llm_configs"

    user_id: str = Field(primary_key=True, foreign_key="users.id", max_length=64)
    provider: str = Field(max_length=32)
    base_url: str = Field(max_length=255)
    model_name: str = Field(max_length=128)
    api_key: str = Field(default="", max_length=512)
    temperature: float = Field(default=0.3)
    reasoning_effort: str = Field(default="medium", max_length=16)
    updated_at: datetime = Field(default_factory=utc_now)


class UserProviderCredential(SQLModel, table=True):
    """Multi-provider relay vault: stores per-user credentials for multiple API/subscription providers simultaneously."""
    __tablename__ = "user_provider_credentials"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    provider: str = Field(index=True, max_length=32)
    base_url: str = Field(default="", max_length=255)
    api_key: str = Field(default="", max_length=512)
    models_json: str = Field(default="[]")
    enabled: bool = Field(default=True)
    updated_at: datetime = Field(default_factory=utc_now)


class ChatGPTAccount(SQLModel, table=True):
    """Browser-authorized ChatGPT Dynamic Agent Client OAuth 2.0 PKCE account (no CLI binary required)."""
    __tablename__ = "chatgpt_accounts"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    email: str = Field(default="", max_length=255)
    chatgpt_account_id: str = Field(default="", max_length=128)
    oauth_client_id: str = Field(default="", max_length=255)
    plan_type: str = Field(default="plus", max_length=32)
    access_token: str = Field(default="")
    refresh_token: str = Field(default="")
    id_token: str = Field(default="")
    scopes: str = Field(default="")
    expires_at: datetime = Field(default_factory=utc_now)
    allow_background: bool = Field(default=False)
    is_active: bool = Field(default=True, index=True)
    models_json: str = Field(default="[]")
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Resource(SQLModel, table=True):
    """Unified learning resource table with explicit data source traceability."""
    __tablename__ = "resources"

    id: Optional[int] = Field(default=None, primary_key=True)
    teacher_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    title: str = Field(index=True, max_length=200)
    resource_type: str = Field(index=True, max_length=32)   # lecture | exam_paper | homework | blog | video
    subject: str = Field(index=True, max_length=32)         # math | physics | chemistry
    province_code: str = Field(default="ALL", index=True, foreign_key="province_profiles.code", max_length=16)
    chapter_id: Optional[int] = Field(default=None, index=True, foreign_key="curriculum_chapters.id")
    source_origin: str = Field(default="教师校本上传", max_length=128)
    knowledge_tags: str = Field(default="", max_length=500)
    description: str = Field(default="")
    file_path: Optional[str] = Field(default=None, max_length=500)
    original_filename: Optional[str] = Field(default=None, max_length=255)
    extracted_text: Optional[str] = Field(default=None)
    source_url: Optional[str] = Field(default=None, max_length=500)
    created_at: datetime = Field(default_factory=utc_now)


class Quiz(SQLModel, table=True):
    __tablename__ = "quizzes"

    id: Optional[int] = Field(default=None, primary_key=True)
    teacher_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    resource_id: Optional[int] = Field(default=None, foreign_key="resources.id")
    chapter_id: Optional[int] = Field(default=None, index=True, foreign_key="curriculum_chapters.id")
    title: str = Field(max_length=200)
    subject: str = Field(index=True, max_length=32)
    province_code: str = Field(default="ALL", index=True, foreign_key="province_profiles.code", max_length=16)
    grade_hint: str = Field(default="高三", max_length=16)
    source_origin: str = Field(default="教师自建试卷", max_length=128)
    status: str = Field(default="draft", index=True, max_length=16)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Question(SQLModel, table=True):
    __tablename__ = "questions"

    id: Optional[int] = Field(default=None, primary_key=True)
    quiz_id: int = Field(index=True, foreign_key="quizzes.id")
    q_type: str = Field(default="mcq", max_length=16)
    stem: str
    options_json: str = Field(default="[]")
    answer: str
    rubric_json: str = Field(default="[]")
    explanation: str = Field(default="")
    knowledge_point: str = Field(default="综合", index=True, max_length=128)
    difficulty: int = Field(default=2, index=True)
    max_score: float = Field(default=5.0)
    source_wrong_id: Optional[int] = Field(default=None)
    created_at: datetime = Field(default_factory=utc_now)


class Submission(SQLModel, table=True):
    __tablename__ = "submissions"
    __table_args__ = (
        Index("uq_submissions_attempt", "student_id", "quiz_id", "attempt_id", unique=True),
    )

    id: Optional[int] = Field(default=None, primary_key=True)
    quiz_id: int = Field(index=True, foreign_key="quizzes.id")
    student_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    # Only a missing subject denotes a legacy row. A captured chapter may be
    # intentionally empty, even if the teacher assigns a chapter later.
    quiz_subject: Optional[str] = Field(default=None, max_length=32)
    quiz_chapter_id: Optional[int] = None
    mode: str = Field(default="exam", max_length=24)
    attempt_id: Optional[str] = Field(default=None, max_length=80)
    grading_task_id: Optional[str] = Field(default=None, max_length=32)
    total_score: float = Field(default=0.0)
    max_score: float = Field(default=0.0)
    status: str = Field(default="graded", max_length=32)
    started_at: datetime = Field(default_factory=utc_now)
    submitted_at: datetime = Field(default_factory=utc_now)


class Answer(SQLModel, table=True):
    __tablename__ = "answers"

    id: Optional[int] = Field(default=None, primary_key=True)
    submission_id: int = Field(index=True, foreign_key="submissions.id")
    question_id: int = Field(index=True, foreign_key="questions.id")
    question_snapshot_json: Optional[str] = Field(default=None)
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


class TutorMessage(SQLModel, table=True):
    """Persistent single-question AI tutor conversation history (strictly isolated by student_id)."""
    __tablename__ = "tutor_messages"

    id: Optional[int] = Field(default=None, primary_key=True)
    student_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    question_id: int = Field(index=True, foreign_key="questions.id")
    role: str = Field(max_length=16)  # user | assistant
    content: str
    created_at: datetime = Field(default_factory=utc_now)


class StudyNote(SQLModel, table=True):
    """Notion-style personal study notes persisted per user (strictly isolated by user_id)."""
    __tablename__ = "study_notes"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    title: str = Field(max_length=200)
    subject: str = Field(default="math", index=True, max_length=32)
    chapter_id: Optional[int] = Field(default=None, index=True, foreign_key="curriculum_chapters.id")
    content_md: str = Field(default="")
    tags: str = Field(default="", max_length=500)
    pinned: bool = Field(default=False, index=True)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class CopilotMessage(SQLModel, table=True):
    """Always-on global AI study copilot conversation history (strictly isolated by user_id)."""
    __tablename__ = "copilot_messages"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    role: str = Field(max_length=16)  # user | assistant
    content: str
    page_context: str = Field(default="", max_length=128)
    mode: str = Field(default="live_llm", max_length=32)  # live_llm | demo_engine
    created_at: datetime = Field(default_factory=utc_now)


class Classroom(SQLModel, table=True):
    """Teacher-organized class with invite code for student enrollment and analytics."""
    __tablename__ = "classrooms"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(max_length=128)
    invite_code: str = Field(index=True, unique=True, max_length=16)
    teacher_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    subject: str = Field(default="all", max_length=32)  # all | math | physics | chemistry
    province_code: str = Field(default="ALL", foreign_key="province_profiles.code", max_length=16)
    grade: str = Field(default="高三", max_length=16)
    description: str = Field(default="", max_length=500)
    created_at: datetime = Field(default_factory=utc_now)


class ClassroomMember(SQLModel, table=True):
    __tablename__ = "classroom_members"

    id: Optional[int] = Field(default=None, primary_key=True)
    classroom_id: int = Field(index=True, foreign_key="classrooms.id")
    student_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    joined_at: datetime = Field(default_factory=utc_now)


class ClassroomAssignment(SQLModel, table=True):
    """Teacher-distributed interactive STEM artifact assignment tied to a Classroom."""
    __tablename__ = "classroom_assignments"

    id: Optional[int] = Field(default=None, primary_key=True)
    classroom_id: int = Field(index=True, foreign_key="classrooms.id")
    teacher_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    share_slug: str = Field(index=True, max_length=24)
    title: str = Field(max_length=200)
    subject: str = Field(default="physics", max_length=32)
    instructions: str = Field(default="", max_length=800)
    created_at: datetime = Field(default_factory=utc_now)


class Textbook(SQLModel, table=True):
    """Imported or built-in full high-school STEM textbook for whole-book analysis & live AI lecturing."""
    __tablename__ = "textbooks"

    id: Optional[int] = Field(default=None, primary_key=True)
    owner_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    is_public: bool = Field(default=True, index=True)
    title: str = Field(max_length=200)
    subject: str = Field(index=True, max_length=32)  # math | physics | chemistry
    province_code: str = Field(default="ALL", foreign_key="province_profiles.code", max_length=16)
    grade_hint: str = Field(default="高一至高三", max_length=32)
    source_origin: str = Field(default="用户导入课本", max_length=128)
    original_filename: Optional[str] = Field(default=None, max_length=255)
    file_path: Optional[str] = Field(default=None, max_length=500)
    raw_text: str = Field(default="")
    chapters_json: str = Field(default="[]")       # JSON list of {index, title, summary, content}
    analysis_json: str = Field(default="")         # JSON full-book deep analysis
    created_at: datetime = Field(default_factory=utc_now)


class TextbookLectureMessage(SQLModel, table=True):
    """Per-user real-time AI textbook lecture & Q&A conversation history per chapter."""
    __tablename__ = "textbook_lecture_messages"

    id: Optional[int] = Field(default=None, primary_key=True)
    textbook_id: int = Field(index=True, foreign_key="textbooks.id")
    chapter_index: int = Field(index=True, default=0)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    role: str = Field(max_length=16)  # user | assistant
    content: str
    mode: str = Field(default="live_llm", max_length=32)
    created_at: datetime = Field(default_factory=utc_now)


class LearningSession(SQLModel, table=True):
    """LearnHarness-style progressive teaching session: Prober -> plan_init -> Teacher."""
    __tablename__ = "learning_sessions"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    title: str = Field(max_length=200)
    subject: str = Field(default="physics", index=True, max_length=32)
    mode: str = Field(default="teach", max_length=16)      # teach | practice
    phase: str = Field(default="probing", max_length=24)   # probing | planning | teaching | completed
    textbook_id: Optional[int] = Field(default=None, index=True)
    chapter_index: Optional[int] = Field(default=None)
    plan_json: str = Field(default="{}")                   # {nodes:[{id,title,status}], edges:[{from,to}]}
    current_node_id: str = Field(default="", max_length=64)
    extracted_at: Optional[datetime] = Field(default=None)
    use_personal_vault: Optional[bool] = None
    pinned_vault_item_id: Optional[str] = None
    pinned_vault_chunk_id: Optional[str] = None
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class OpeningLease(SQLModel, table=True):
    """One short-lived generation claim per lesson, independent of learner progress."""
    __tablename__ = "opening_leases"

    session_id: int = Field(primary_key=True, foreign_key="learning_sessions.id", ondelete="CASCADE")
    version: datetime
    token: str = Field(max_length=32)
    expires_at: datetime


class LearningTurn(SQLModel, table=True):
    """One turn inside a LearningSession, carrying prose and optional structured interactive widget."""
    __tablename__ = "learning_turns"

    id: Optional[int] = Field(default=None, primary_key=True)
    session_id: int = Field(index=True, foreign_key="learning_sessions.id")
    role: str = Field(max_length=24)  # user | assistant | demo_artifact
    phase: str = Field(default="probing", max_length=24)
    content_md: str = Field(default="")
    widget_json: str = Field(default="")  # quiz | explain | plan | demo | stem_scene
    usage_json: str = Field(default="")   # per-turn UsageTracker JSON snapshot
    mode: str = Field(default="demo_engine", max_length=32)
    created_at: datetime = Field(default_factory=utc_now)


class LearningEvidence(SQLModel, table=True):
    """POE-T (Predict -> Observe -> Explain -> Transfer) mastery evidence tied to a session node."""
    __tablename__ = "learning_evidence"

    id: Optional[int] = Field(default=None, primary_key=True)
    session_id: int = Field(index=True, foreign_key="learning_sessions.id")
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    node_id: str = Field(index=True, max_length=64)
    stage: str = Field(index=True, max_length=24)  # predict | observe | explain | transfer
    prompt_text: str = Field(default="", max_length=600)
    learner_response: str = Field(default="", max_length=2000)
    is_verified: bool = Field(default=False)
    source_turn_id: Optional[int] = Field(default=None)
    created_at: datetime = Field(default_factory=utc_now)


class SharedArtifact(SQLModel, table=True):
    """Publicly shareable, versioned interactive STEM artifact card (growth & teacher distribution loop)."""
    __tablename__ = "shared_artifacts"

    id: Optional[int] = Field(default=None, primary_key=True)
    slug: str = Field(index=True, unique=True, max_length=24)
    owner_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    author_name: str = Field(default="Orrery 创作者", max_length=80)
    subject: str = Field(default="math", index=True, max_length=32)
    artifact_kind: str = Field(default="stem_scene", max_length=32)  # stem_scene | physics_scene | chemistry_scene | sandbox_demo
    title: str = Field(max_length=200)
    version: int = Field(default=1)
    source_session_id: Optional[int] = Field(default=None, index=True)
    payload_json: str = Field(default="{}")
    verification_json: str = Field(default="{}")
    view_count: int = Field(default=0)
    fork_count: int = Field(default=0)
    is_public_gallery: bool = Field(default=True, index=True)
    is_featured: bool = Field(default=False, index=True)
    teacher_verified: bool = Field(default=False, index=True)
    endorsed_by: str = Field(default="", max_length=80)
    tags_json: str = Field(default="[]")
    created_at: datetime = Field(default_factory=utc_now)


class Flashcard(SQLModel, table=True):
    """Cards without FSRS history are initialized on their next real review."""
    __tablename__ = "flashcards"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    subject: str = Field(default="physics", index=True, max_length=32)
    front_md: str = Field(max_length=800)
    back_md: str = Field(max_length=2000)
    hint_md: str = Field(default="", max_length=400)
    source_node_slug: str = Field(default="", index=True, max_length=96)
    source_session_id: Optional[int] = Field(default=None, index=True)
    ease_factor: float = Field(default=2.5)
    interval_days: int = Field(default=0)
    repetitions: int = Field(default=0)
    fsrs_stability: Optional[float] = None
    fsrs_difficulty: Optional[float] = None
    fsrs_state: int = 0
    fsrs_step: Optional[int] = None
    fsrs_lapses: int = 0
    scheduler_version: str = Field(default="sm2", max_length=24)
    due_at: datetime = Field(default_factory=utc_now, index=True)
    last_reviewed_at: Optional[datetime] = Field(default=None)
    created_at: datetime = Field(default_factory=utc_now)


class ExtractedConceptNode(SQLModel, table=True):
    """Proposition / concept node extracted from teaching sessions or uploaded files."""
    __tablename__ = "extracted_concept_nodes"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    slug: str = Field(index=True, max_length=96)
    title: str = Field(max_length=120)
    statement: str = Field(default="", max_length=600)
    subject: str = Field(default="physics", index=True, max_length=32)
    cluster_label: str = Field(default="", max_length=120)
    source_type: str = Field(default="session", max_length=24)  # session | file
    source_ref: str = Field(default="", max_length=160)
    mastery: str = Field(default="learning", max_length=24)     # new | learning | mastered
    created_at: datetime = Field(default_factory=utc_now)


class ExtractedConceptEdge(SQLModel, table=True):
    """Directed premise -> conclusion reasoning chain edge in the personal knowledge graph."""
    __tablename__ = "extracted_concept_edges"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    from_slug: str = Field(index=True, max_length=96)
    to_slug: str = Field(index=True, max_length=96)
    chain_id: str = Field(default="", max_length=64)
    relation: str = Field(default="implies", max_length=32)
    created_at: datetime = Field(default_factory=utc_now)


class AsyncTask(SQLModel, table=True):
    __tablename__ = "async_tasks"

    id: str = Field(primary_key=True, max_length=64)
    user_id: str = Field(index=True, foreign_key="users.id", max_length=64)
    task_type: str = Field(index=True, max_length=32)  # generate_quiz | remediate_wrong | grade_short | adaptive_topup | generate_guide
    status: str = Field(default="queued", index=True, max_length=16)
    payload_json: str = Field(default="{}")
    result_json: Optional[str] = Field(default=None)
    error_msg: Optional[str] = Field(default=None)
    created_at: datetime = Field(default_factory=utc_now)
    started_at: Optional[datetime] = Field(default=None)
    lease_expires_at: Optional[datetime] = Field(default=None, index=True)
    finished_at: Optional[datetime] = Field(default=None)


def new_id() -> str:
    return str(uuid4())


class LearnerProfile(SQLModel, table=True):
    __tablename__ = "learner_profiles"

    user_id: str = Field(primary_key=True, foreign_key="users.id")
    teaching_style: str = "balanced"
    target_province_code: Optional[str] = Field(default=None, foreign_key="province_profiles.code")
    daily_minutes: Optional[int] = None
    target_exam_date: Optional[date] = None
    timezone_name: str = "Asia/Shanghai"
    subject_preferences_json: str = "{}"
    vault_context_enabled: bool = False
    memory_suggestions_enabled: bool = False
    offline_mirror_enabled: bool = False
    revision: int = 1
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class PersonalMemory(SQLModel, table=True):
    __tablename__ = "personal_memories"
    __table_args__ = (UniqueConstraint("user_id", "dedupe_key"),)

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="users.id", index=True)
    kind: str
    content: str = Field(max_length=600)
    subject: Optional[str] = None
    concept_key: Optional[str] = None
    status: str = Field(default="candidate", index=True)
    origin: str = "ai"
    source_refs_json: str = "[]"
    dedupe_key: Optional[str] = None
    allow_ai: bool = Field(default=True)
    offline_allowed: bool = Field(default=True)
    revision: int = 1
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)
    confirmed_at: Optional[datetime] = None


class PersonalVaultItem(SQLModel, table=True):
    __tablename__ = "personal_vault_items"
    __table_args__ = (
        UniqueConstraint("user_id", "source_type", "source_key"),
        UniqueConstraint("user_id", "id"),
    )

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="users.id", index=True)
    kind: str = Field(index=True)
    source_type: str
    source_key: str
    title: str
    subject: Optional[str] = None
    mime_type: Optional[str] = None
    storage_key: Optional[str] = None
    content_sha256: Optional[str] = None
    metadata_json: str = "{}"
    revision: int = 1
    index_status: str = "indexed"
    allow_ai: bool = True
    offline_allowed: bool = True
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)
    deleted_at: Optional[datetime] = None


class PersonalVaultChunk(SQLModel, table=True):
    __tablename__ = "personal_vault_chunks"
    __table_args__ = (
        ForeignKeyConstraint(["user_id", "item_id"], ["personal_vault_items.user_id", "personal_vault_items.id"], ondelete="CASCADE"),
        UniqueConstraint("item_id", "item_revision", "ordinal"),
    )

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(index=True)
    item_id: str = Field(index=True)
    item_revision: int = 1
    ordinal: int
    text: str
    text_sha256: str
    page_start: Optional[int] = None
    page_end: Optional[int] = None
    section_title: Optional[str] = None
    locator_json: str = "{}"


class LearningEvent(SQLModel, table=True):
    __tablename__ = "learning_events"
    __table_args__ = (UniqueConstraint("user_id", "source_type", "source_key", "event_type"),)

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="users.id", index=True)
    event_type: str
    source_type: str
    source_key: str
    subject: str
    concept_key: Optional[str] = None
    question_id: Optional[int] = None
    wrong_id: Optional[int] = Field(default=None, index=True)
    card_id: Optional[int] = Field(default=None, index=True)
    is_correct: Optional[bool] = None
    verification_kind: str = "self_report"
    duration_seconds: Optional[int] = None
    occurred_at: datetime = Field(default_factory=utc_now)
    payload_json: str = "{}"


class FlashcardReviewLog(SQLModel, table=True):
    __tablename__ = "flashcard_review_logs"
    __table_args__ = (UniqueConstraint("user_id", "card_id", "client_review_id"),)

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="users.id", index=True)
    card_id: int = Field(foreign_key="flashcards.id", index=True, ondelete="CASCADE")
    client_review_id: str
    rating: int
    reviewed_at: datetime
    elapsed_days: int
    scheduler_version: str = "fsrs5"
    parameters_version: str = "5.1.3-default"
    before_state_json: str
    after_state_json: str
    retrievability_before: Optional[float] = None
    next_due_at: datetime


class StudyPlan(SQLModel, table=True):
    __tablename__ = "study_plans"
    __table_args__ = (UniqueConstraint("user_id", "study_date"),)

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="users.id", index=True)
    study_date: date
    daily_minutes: int
    timezone_name: str
    created_at: datetime = Field(default_factory=utc_now)


class StudyPlanItem(SQLModel, table=True):
    __tablename__ = "study_plan_items"
    __table_args__ = (UniqueConstraint("plan_id", "kind", "target_key"),)

    id: str = Field(default_factory=new_id, primary_key=True)
    plan_id: str = Field(foreign_key="study_plans.id", index=True)
    user_id: str = Field(foreign_key="users.id", index=True)
    kind: str
    target_key: str
    subject: str
    status: str = "pending"
    payload_json: str
    session_id: Optional[int] = None


class TurnCitation(SQLModel, table=True):
    __tablename__ = "turn_citations"

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="users.id", index=True)
    turn_id: int = Field(foreign_key="learning_turns.id", ondelete="CASCADE", index=True)
    item_id: Optional[str] = Field(default=None, index=True)
    chunk_id: Optional[str] = None
    memory_id: Optional[str] = None
    kind: str
    source_revision: int
    marker: str
    quote_start: int = 0
    quote_end: int = 0


class VaultChange(SQLModel, table=True):
    __tablename__ = "vault_changes"

    seq: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(foreign_key="users.id", index=True)
    item_id: Optional[str] = None
    operation: str
    revision: int = 1
    created_at: datetime = Field(default_factory=utc_now)


class WebSearchCache(SQLModel, table=True):
    """Public 24h anonymized STEM web/video search cache (never stores user IDs or private info)."""
    __tablename__ = "web_search_cache"

    id: Optional[int] = Field(default=None, primary_key=True)
    query_hash: str = Field(index=True, unique=True, max_length=64)
    subject: str = Field(default="", index=True, max_length=32)
    query_text: str = Field(max_length=300)
    provider: str = Field(default="curated_fallback", max_length=48)
    results_json: str = Field(default="[]")
    created_at: datetime = Field(default_factory=utc_now, index=True)
