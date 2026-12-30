"""Pydantic wire contract corresponding to personal/types.ts."""
from datetime import date, datetime
from typing import Any, Literal
from pydantic import BaseModel, Field

TeachingStyle = Literal["balanced", "intuition_first", "proof_first", "exam_sprint"]
MemoryKind = Literal["misconception", "preference", "strategy", "goal", "strength"]
MemoryStatus = Literal["candidate", "active", "paused", "archived", "rejected"]
VaultItemKind = Literal["document", "note", "wrong", "card", "concept", "experiment", "lesson", "memory", "textbook_excerpt"]


class ImportConflict(BaseModel):
    entity: str
    title: str
    resolution: str


class LearnerProfileOut(BaseModel):
    user_id: str
    teaching_style: TeachingStyle
    target_province_code: str | None
    effective_province_code: str
    effective_province_name: str
    grade: str
    daily_minutes: int | None
    target_exam_date: date | None
    timezone_name: str
    subject_preferences: dict[str, str]
    vault_context_enabled: bool
    memory_suggestions_enabled: bool
    offline_mirror_enabled: bool
    revision: int
    updated_at: datetime


class LearnerProfileUpdate(BaseModel):
    teaching_style: TeachingStyle | None = None
    target_province_code: str | None = None
    daily_minutes: int | None = Field(None, ge=1, le=1440)
    target_exam_date: date | None = None
    timezone_name: str | None = None
    subject_preferences: dict[str, str] | None = None
    vault_context_enabled: bool | None = None
    memory_suggestions_enabled: bool | None = None
    offline_mirror_enabled: bool | None = None


class PersonalMemorySourceRef(BaseModel):
    kind: str
    id: str
    label: str


class PersonalMemoryOut(BaseModel):
    id: str
    kind: MemoryKind
    content: str
    subject: str | None
    concept_key: str | None
    status: MemoryStatus
    origin: Literal['ai', 'user', 'system']
    source_refs: list[PersonalMemorySourceRef]
    revision: int
    created_at: datetime
    updated_at: datetime
    confirmed_at: datetime | None


class PersonalMemoryListOut(BaseModel):
    active: list[PersonalMemoryOut]
    candidates: list[PersonalMemoryOut]
    paused: list[PersonalMemoryOut]


class PersonalVaultItemOut(BaseModel):
    id: str
    kind: VaultItemKind
    source_type: str
    source_key: str
    title: str
    subject: str | None
    mime_type: str | None
    chunk_count: int
    snippet: str
    index_status: str
    allow_ai: bool
    offline_allowed: bool
    citation_count: int
    metadata: dict[str, Any]
    revision: int
    created_at: datetime
    updated_at: datetime


class PersonalVaultChunkOut(BaseModel):
    id: str
    item_id: str
    item_title: str
    item_kind: VaultItemKind
    subject: str | None
    ordinal: int
    text: str
    page_start: int | None
    page_end: int | None
    section_title: str | None
    locator: dict[str, Any]


class PersonalVaultItemDetailOut(PersonalVaultItemOut):
    chunks: list[PersonalVaultChunkOut]


class VaultSearchHitOut(BaseModel):
    chunk_id: str
    item_id: str
    kind: VaultItemKind
    source_type: str
    source_key: str
    title: str
    subject: str | None
    snippet: str
    section_title: str | None
    page_start: int | None
    page_end: int | None = None
    score: float
    allow_ai: bool
    deep_link: str


class VaultSearchResponseOut(BaseModel):
    query: str
    total: int
    hits: list[VaultSearchHitOut]


class VaultStatsOut(BaseModel):
    total_items: int
    by_kind: dict[str, int]
    total_chunks: int
    active_memories: int
    candidate_memories: int
    latest_change_seq: int
    last_synced_at: datetime | None


class VaultChangesResponseOut(BaseModel):
    since_seq: int
    latest_seq: int
    upserted: list[PersonalVaultItemOut]
    deleted_ids: list[str]
    memories: list[PersonalMemoryOut]
    profile: LearnerProfileOut


class VaultExportOut(BaseModel):
    export_id: str
    format: Literal['db', 'json']
    filename: str
    size_bytes: int
    download_url: str
    created_at: datetime
    counts: dict[str, int]


class VaultImportPreviewOut(BaseModel):
    import_id: str
    format: Literal['db', 'json']
    filename: str
    valid: bool
    summary: dict[str, int]
    conflicts: list[ImportConflict]
    warnings: list[str]


class VaultImportCommitOut(BaseModel):
    import_id: str
    imported: dict[str, int]
    skipped: dict[str, int]
    message: str


class TurnCitationOut(BaseModel):
    id: str
    turn_id: int
    chunk_id: str | None
    item_id: str | None
    memory_id: str | None
    kind: VaultItemKind
    title: str
    locator_label: str
    quote: str
    subject: str | None
    deep_link: str


class StudyPlanEvidence(BaseModel):
    kind: Literal['fsrs', 'wrong', 'province', 'concept', 'vault']
    label: str
    detail: str
    retrievability: float | None = None
    wrong_count: int | None = None
    days_elapsed: int | None = None


class StudyPlanItemOut(BaseModel):
    id: str
    kind: Literal['fsrs_review', 'wrong_redo', 'concept_study', 'vault_continue', 'experiment_revisit']
    subject: Literal['math', 'physics', 'chemistry']
    title: str
    subtitle: str
    estimated_minutes: int
    priority_score: float
    status: Literal['pending', 'started', 'completed', 'deferred', 'dismissed']
    retrievability: float | None
    sparkline: list[float]
    evidence: list[StudyPlanEvidence]
    target_route: str
    action_label: str
    source_ref: dict[str, Any]


class StudyPlanTodayOut(BaseModel):
    study_date: date
    province_name: str
    grade: str
    teaching_style: TeachingStyle
    daily_minutes_budget: int
    estimated_total_minutes: int
    has_real_history: bool
    items: list[StudyPlanItemOut]
    summary_note: str


class StudyPathStageOut(BaseModel):
    subject: Literal['math', 'physics', 'chemistry']
    subject_label: str
    topic: str
    province_weight: str
    mastery_state: Literal['new', 'learning', 'mastered']
    wrong_unmastered: int
    due_cards: int
    avg_retrievability: float | None
    recommended_action: str
    target_route: str


class StudyPlanPathOut(BaseModel):
    province_name: str
    exam_region: str
    stages: list[StudyPathStageOut]


class WrongAttemptRequest(BaseModel):
    source_answer_id: int | None = Field(None, gt=0)
    selected_answer: str = Field(min_length=1, max_length=4000)
    is_correct: bool
    elapsed_seconds: int | None = Field(None, ge=0, le=86400)
    revealed_before_submit: bool | None = None
    client_request_id: str | None = Field(None, min_length=1, max_length=128)


class WrongAttemptOut(BaseModel):
    event_id: str
    wrong_id: int
    is_correct: bool
    valid_attempt_count: int
    recent_correct_count: int
    recent_wrong_count: int
    mastered: bool
    suggest_mastered: bool
    memory_candidate: PersonalMemoryOut | None = None
