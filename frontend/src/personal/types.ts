/**
 * Orrery v7 — Frozen Shared TypeScript Contract for Personal Knowledge Database,
 * FSRS-5 Spaced Repetition, Personalized Daily Prescription, and AI Long-Term Memory.
 *
 * Locked Decisions: 1A (Full Portable Personal DB + FTS5 + IndexedDB Mirror)
 *                 + 2A (4-Tab Calm Study: 星图 | 复习 | 笔记 | 资料库 + Desk Prescription)
 *                 + 3A (Official fsrs==5.1.3)
 *                 + 4A (Opt-in Auto Vault Retrieval + Confirm-Each-Memory Ledger)
 */

export type TeachingStyle = 'balanced' | 'intuition_first' | 'proof_first' | 'exam_sprint'

export type MemoryKind = 'misconception' | 'preference' | 'strategy' | 'goal' | 'strength'
export type MemoryStatus = 'candidate' | 'active' | 'paused' | 'archived' | 'rejected'

export type VaultItemKind =
  | 'document'
  | 'note'
  | 'wrong'
  | 'card'
  | 'concept'
  | 'experiment'
  | 'lesson'
  | 'memory'
  | 'textbook_excerpt'

export interface LearnerProfileOut {
  user_id: string
  teaching_style: TeachingStyle
  target_province_code: string | null
  effective_province_code: string
  effective_province_name: string
  grade: string
  daily_minutes: number | null
  target_exam_date: string | null
  timezone_name: string
  subject_preferences: Record<string, string>
  vault_context_enabled: boolean
  memory_suggestions_enabled: boolean
  offline_mirror_enabled: boolean
  revision: number
  updated_at: string
}

export interface LearnerProfileUpdate {
  teaching_style?: TeachingStyle
  target_province_code?: string | null
  daily_minutes?: number | null
  target_exam_date?: string | null
  timezone_name?: string
  subject_preferences?: Record<string, string>
  vault_context_enabled?: boolean
  memory_suggestions_enabled?: boolean
  offline_mirror_enabled?: boolean
}

export interface PersonalMemorySourceRef {
  kind: string
  id: string
  label: string
}

export interface PersonalMemoryOut {
  id: string
  kind: MemoryKind
  content: string
  subject: string | null
  concept_key: string | null
  status: MemoryStatus
  origin: 'ai' | 'user' | 'system'
  source_refs: PersonalMemorySourceRef[]
  revision: number
  created_at: string
  updated_at: string
  confirmed_at: string | null
}

export interface PersonalMemoryListOut {
  active: PersonalMemoryOut[]
  candidates: PersonalMemoryOut[]
  paused: PersonalMemoryOut[]
}

export interface PersonalVaultItemOut {
  id: string
  kind: VaultItemKind
  source_type: string
  source_key: string
  title: string
  subject: string | null
  mime_type: string | null
  chunk_count: number
  snippet: string
  index_status: string
  allow_ai: boolean
  offline_allowed: boolean
  citation_count: number
  metadata: Record<string, unknown>
  revision: number
  created_at: string
  updated_at: string
}

export interface PersonalVaultChunkOut {
  id: string
  item_id: string
  item_title: string
  item_kind: VaultItemKind
  subject: string | null
  ordinal: number
  text: string
  page_start: number | null
  page_end: number | null
  section_title: string | null
  locator: Record<string, unknown>
}

export interface PersonalVaultItemDetailOut extends PersonalVaultItemOut {
  chunks: PersonalVaultChunkOut[]
}

export interface VaultSearchHitOut {
  chunk_id: string
  item_id: string
  kind: VaultItemKind
  source_type: string
  source_key: string
  title: string
  subject: string | null
  snippet: string
  section_title: string | null
  page_start: number | null
  page_end?: number | null
  score: number
  allow_ai: boolean
  deep_link: string
}

export interface VaultSearchResponseOut {
  query: string
  total: number
  hits: VaultSearchHitOut[]
}

export interface VaultStatsOut {
  total_items: number
  by_kind: Record<string, number>
  total_chunks: number
  active_memories: number
  candidate_memories: number
  latest_change_seq: number
  last_synced_at: string | null
}

export interface VaultChangesResponseOut {
  since_seq: number
  latest_seq: number
  upserted: PersonalVaultItemOut[]
  deleted_ids: string[]
  memories: PersonalMemoryOut[]
  profile: LearnerProfileOut
}

export interface VaultExportOut {
  export_id: string
  format: 'db' | 'json'
  filename: string
  size_bytes: number
  download_url: string
  created_at: string
  counts: Record<string, number>
}

export interface VaultImportPreviewOut {
  import_id: string
  format: 'db' | 'json'
  filename: string
  valid: boolean
  summary: Record<string, number>
  conflicts: Array<{ entity: string; title: string; resolution: string }>
  warnings: string[]
}

export interface VaultImportCommitOut {
  import_id: string
  imported: Record<string, number>
  skipped: Record<string, number>
  message: string
}

export interface TurnCitationOut {
  id: string
  turn_id: number
  chunk_id: string | null
  item_id: string | null
  memory_id: string | null
  kind: VaultItemKind | 'memory'
  title: string
  locator_label: string
  quote: string
  subject: string | null
  deep_link: string
}

export interface StudyPlanEvidence {
  kind: 'fsrs' | 'wrong' | 'province' | 'concept' | 'vault'
  label: string
  detail: string
  retrievability?: number | null
  wrong_count?: number | null
  days_elapsed?: number | null
}

export interface StudyPlanItemOut {
  id: string
  kind: 'fsrs_review' | 'wrong_redo' | 'concept_study' | 'vault_continue' | 'experiment_revisit'
  subject: 'math' | 'physics' | 'chemistry'
  title: string
  subtitle: string
  estimated_minutes: number
  priority_score: number
  status: 'pending' | 'started' | 'completed' | 'deferred' | 'dismissed'
  retrievability: number | null
  sparkline: number[]
  evidence: StudyPlanEvidence[]
  target_route: string
  action_label: string
  source_ref: Record<string, unknown>
}

export interface StudyPlanTodayOut {
  study_date: string
  province_name: string
  grade: string
  teaching_style: TeachingStyle
  daily_minutes_budget: number
  estimated_total_minutes: number
  has_real_history: boolean
  items: StudyPlanItemOut[]
  summary_note: string
}

export interface StudyPathStageOut {
  subject: 'math' | 'physics' | 'chemistry'
  subject_label: string
  topic: string
  province_weight: string
  mastery_state: 'new' | 'learning' | 'mastered'
  wrong_unmastered: number
  due_cards: number
  avg_retrievability: number | null
  recommended_action: string
  target_route: string
}

export interface StudyPlanPathOut {
  province_name: string
  exam_region: string
  stages: StudyPathStageOut[]
}

export interface WrongAttemptRequest {
  source_answer_id?: number | null
  selected_answer: string
  is_correct: boolean
  elapsed_seconds?: number
  revealed_before_submit?: boolean
  client_request_id?: string
}

export interface WrongAttemptOut {
  event_id: string
  wrong_id: number
  is_correct: boolean
  valid_attempt_count: number
  recent_correct_count: number
  recent_wrong_count: number
  mastered: boolean
  suggest_mastered: boolean
  memory_candidate?: PersonalMemoryOut | null
}
