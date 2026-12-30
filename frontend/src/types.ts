// Generated from openapi.json by npm.cmd run types.
export interface AccountPatchRequest {
  allow_background: boolean
}

export interface AdaptiveAnswerRequest {
  subject: "math" | "physics" | "chemistry"
  province_code?: string | null
  question_id: number
  student_answer: string
  current_difficulty: number
  answered_question_ids?: Array<number>
  trajectory?: Array<number>
}

export interface AdaptiveStartRequest {
  subject: "math" | "physics" | "chemistry"
  province_code?: string | null
  initial_difficulty?: number
}

export interface AdaptiveTopupRequest {
  subject: "math" | "physics" | "chemistry"
  province_code?: string | null
  target_difficulty?: number
  count?: number
  knowledge_focus?: string
}

export interface AnswerOverrideRequest {
  override_score: number
  teacher_comment?: string | null
}

export interface AnswerPayload {
  turn_id: number
  choice_id?: string | null
  text?: string | null
  thinking?: string | null
}

export interface AnswerSubmitItem {
  question_id: number
  student_answer?: string
}

export interface AsyncTaskOut {
  task_id: string
  user_id: string
  task_type: string
  status: string
  result?: Record<string, unknown> | null
  error_msg?: string | null
  created_at: string
  started_at?: string | null
  finished_at?: string | null
}

export interface AuthLoginRequest {
  username: string
  password: string
}

export interface AuthRegisterRequest {
  username: string
  password: string
  display_name: string
  role?: "student" | "teacher"
  province_code?: string
  grade?: "高一" | "高二" | "高三"
}

export interface AuthTokenResponse {
  access_token: string
  token_type?: string
  user: UserOut
}

export interface Body_extract_file_to_graph_api_harness_extract_file_post {
  file: File
  subject?: string
  title?: string
}

export interface Body_upload_file_resource_api_resources_upload_post {
  file: File
  title: string
  resource_type?: string
  subject: string
  province_code?: string
  knowledge_tags?: string
  description?: string
}

export interface Body_upload_textbook_api_textbooks_upload_post {
  file: File
  title: string
  subject?: string
  province_code?: string
  grade_hint?: string
}

export interface ClassroomCreateRequest {
  name: string
  subject?: "all" | "math" | "physics" | "chemistry"
  province_code?: string
  grade?: "高一" | "高二" | "高三"
  description?: string
}

export interface ClassroomJoinRequest {
  invite_code: string
}

export interface ClassroomOut {
  id: number
  name: string
  invite_code: string
  teacher_id: string
  teacher_name: string
  subject: string
  province_code: string
  grade: string
  description: string
  member_count: number
  avg_accuracy_pct?: number | null
  created_at: string
}

export interface CopilotChatRequest {
  message: string
  page_context?: string
  subject?: "math" | "physics" | "chemistry" | null
}

export interface CopilotMessageOut {
  id: number
  role: string
  content: string
  page_context: string
  mode: string
  created_at: string
}

export interface ExtractTextRequest {
  title: string
  subject?: "math" | "physics" | "chemistry"
  content: string
}

export interface HTTPValidationError {
  detail?: Array<ValidationError>
}

export interface LLMConfigOut {
  source: "user_byok" | "server_env" | "unconfigured"
  provider: string
  base_url: string
  model_name: string
  has_api_key: boolean
  masked_api_key: string
  temperature: number
  reasoning_effort?: string
  updated_at?: string | null
}

export interface LLMConfigUpsert {
  provider: "chatgpt_oauth" | "codex_cli" | "openai" | "deepseek" | "qwen" | "zhipu" | "gemini" | "ollama" | "custom"
  base_url?: string | null
  model_name: string
  api_key?: string | null
  temperature?: number
  reasoning_effort?: "low" | "medium" | "high"
}

export interface LLMProviderPreset {
  id: "chatgpt_oauth" | "codex_cli" | "openai" | "deepseek" | "qwen" | "zhipu" | "gemini" | "ollama" | "custom"
  name: string
  category: string
  default_base_url: string
  recommended_models: Array<string>
  requires_api_key: boolean
  notes: string
}

export interface LLMSwitchRequest {
  provider: "chatgpt_oauth" | "codex_cli" | "openai" | "deepseek" | "qwen" | "zhipu" | "gemini" | "ollama" | "custom"
  model_name: string
  reasoning_effort?: "low" | "medium" | "high"
}

export interface LLMTestRequest {
  provider?: "chatgpt_oauth" | "codex_cli" | "openai" | "deepseek" | "qwen" | "zhipu" | "gemini" | "ollama" | "custom" | null
  base_url?: string | null
  model_name?: string | null
  api_key?: string | null
}

export interface LLMTestResponse {
  ok: boolean
  provider: string
  model_name: string
  latency_ms: number
  message: string
  sample_reply?: string | null
}

export interface ManualCallbackRequest {
  session_id: string
  callback_url: string
}

export interface NoteAIAssistRequest {
  title?: string
  subject?: "math" | "physics" | "chemistry"
  content_md: string
  action?: "summarize" | "expand_formulas" | "make_flashcards"
}

export interface NoteAIAssistResponse {
  result_md: string
  mode: "live_llm" | "chatgpt_oauth" | "codex_cli" | "demo_engine"
}

export interface ProviderCredentialUpsert {
  base_url?: string | null
  api_key?: string | null
  custom_models?: Array<string>
  activate?: boolean
  model_name?: string | null
}

export interface ProvinceOut {
  code: string
  name: string
  exam_region?: string
  exam_mode: string
  textbook_version: string
  math_style: string
  physics_style: string
  chemistry_style: string
  high_freq_topics: Record<string, Array<string>>
}

export interface QuestionCreate {
  q_type?: "mcq" | "short"
  stem: string
  options?: Array<string>
  answer: string
  rubric?: Array<RubricStepSchema>
  explanation?: string
  knowledge_point?: string
  difficulty?: number
  max_score?: number
}

export interface QuestionStudentOut {
  id: number
  quiz_id: number
  q_type: string
  stem: string
  options: Array<string>
  knowledge_point: string
  difficulty: number
  max_score: number
}

export interface QuestionTeacherOut {
  id: number
  quiz_id: number
  q_type: string
  stem: string
  options: Array<string>
  knowledge_point: string
  difficulty: number
  max_score: number
  answer: string
  rubric: Array<Record<string, unknown>>
  explanation: string
  source_wrong_id?: number | null
}

export interface QuestionUpdate {
  q_type?: "mcq" | "short" | null
  stem?: string | null
  options?: Array<string> | null
  answer?: string | null
  rubric?: Array<RubricStepSchema> | null
  explanation?: string | null
  knowledge_point?: string | null
  difficulty?: number | null
  max_score?: number | null
}

export interface QuizCreate {
  title: string
  subject: "math" | "physics" | "chemistry"
  province_code?: string
  resource_id?: number | null
  status?: "draft" | "published"
  questions?: Array<QuestionCreate>
}

export interface QuizDetailOut {
  id: number
  teacher_id: string
  resource_id: number | null
  chapter_id?: number | null
  title: string
  subject: string
  province_code: string
  grade_hint?: string
  source_origin?: string
  status: string
  question_count: number
  submission_count?: number
  created_at: string
  updated_at: string
  quiz_version: string
  questions: Array<QuestionTeacherOut | QuestionStudentOut>
}

export interface QuizGenerateRequest {
  title?: string | null
  subject: "math" | "physics" | "chemistry"
  province_code?: string
  resource_id?: number | null
  topic_text?: string
  mcq_count?: number
  short_count?: number
  difficulty?: number
  knowledge_focus?: string
  prompt_version?: "v1" | "v2"
}

export interface QuizImportBulkRequest {
  title: string
  subject: "math" | "physics" | "chemistry"
  province_code?: string
  chapter_id?: number | null
  grade_hint?: string
  source_origin?: string
  format?: "csv" | "markdown"
  content: string
  publish_immediately?: boolean
}

export interface QuizImportJsonRequest {
  title: string
  subject: "math" | "physics" | "chemistry"
  province_code?: string
  resource_id?: number | null
  raw_json_text: string
}

export interface QuizSubmitRequest {
  attempt_id?: string | null
  quiz_version?: string | null
  answers: Array<AnswerSubmitItem>
  mode?: "exam" | "adaptive" | "remediation"
}

export interface QuizSummaryOut {
  id: number
  teacher_id: string
  resource_id: number | null
  chapter_id?: number | null
  title: string
  subject: string
  province_code: string
  grade_hint?: string
  source_origin?: string
  status: string
  question_count: number
  submission_count?: number
  created_at: string
  updated_at: string
}

export interface QuizUpdate {
  title?: string | null
  subject?: "math" | "physics" | "chemistry" | null
  province_code?: string | null
  status?: "draft" | "published" | null
}

export interface RemediationRequest {
  wrong_question_ids: Array<number>
  province_code?: string | null
}

export interface ResourceAIGuideRequest {
  subject: "math" | "physics" | "chemistry"
  province_code?: string
  chapter_id?: number | null
  title?: string | null
  extra_notes?: string
}

export interface ResourceDetailOut {
  id: number
  teacher_id: string
  title: string
  resource_type: string
  subject: string
  province_code: string
  chapter_id?: number | null
  source_origin?: string
  knowledge_tags: Array<string>
  description: string
  original_filename: string | null
  source_url: string | null
  text_length: number
  text_preview: string
  created_at: string
  extracted_text: string | null
}

export interface ResourceFetchUrlRequest {
  url: string
  title?: string | null
  resource_type?: "lecture" | "exam_paper" | "homework" | "blog"
  subject: "math" | "physics" | "chemistry"
  province_code?: string
  chapter_id?: number | null
  knowledge_tags?: Array<string>
  description?: string
}

export interface ResourceLinkCreate {
  title: string
  resource_type: "blog" | "video"
  subject: "math" | "physics" | "chemistry"
  province_code?: string
  chapter_id?: number | null
  source_origin?: string
  knowledge_tags?: Array<string>
  description?: string
  source_url: string
}

export interface ResourceSummaryOut {
  id: number
  teacher_id: string
  title: string
  resource_type: string
  subject: string
  province_code: string
  chapter_id?: number | null
  source_origin?: string
  knowledge_tags: Array<string>
  description: string
  original_filename: string | null
  source_url: string | null
  text_length: number
  text_preview: string
  created_at: string
}

export interface ResourceTextCreate {
  title: string
  resource_type?: "lecture" | "exam_paper" | "homework"
  subject: "math" | "physics" | "chemistry"
  province_code?: string
  chapter_id?: number | null
  source_origin?: string
  knowledge_tags?: Array<string>
  description?: string
  content_text: string
}

export interface ResourceUpdate {
  title?: string | null
  subject?: "math" | "physics" | "chemistry" | null
  province_code?: string | null
  knowledge_tags?: Array<string> | null
  description?: string | null
  source_url?: string | null
}

export interface RubricStepSchema {
  step: string
  points: number
}

export interface SessionCreateRequest {
  topic: string
  subject?: "math" | "physics" | "chemistry"
  mode?: "teach" | "practice"
  textbook_id?: number | null
  chapter_index?: number | null
  skip_probe?: boolean
}

export interface SessionRespondRequest {
  message?: string
  answer?: AnswerPayload | null
  request_demo?: boolean
}

export interface SolveImageRequest {
  image_data_url?: string | null
  problem_text?: string
  subject?: "math" | "physics" | "chemistry"
  hint?: string
}

export interface SolveImageResponse {
  recognized_stem: string
  steps: Array<string>
  final_answer: string
  knowledge_points: Array<string>
  pitfalls: Array<string>
  recommended_chapter_id?: number | null
  recommended_chapter_title?: string
  mode: "live_llm" | "chatgpt_oauth" | "codex_cli" | "demo_engine"
}

export interface StartOAuthRequest {
  allow_background?: boolean
  account_id?: number | null
}

export interface StudyNoteCreate {
  title: string
  subject?: "math" | "physics" | "chemistry"
  chapter_id?: number | null
  content_md?: string
  tags?: Array<string>
  pinned?: boolean
}

export interface StudyNoteOut {
  id: number
  user_id: string
  title: string
  subject: string
  chapter_id?: number | null
  content_md: string
  tags: Array<string>
  pinned: boolean
  created_at: string
  updated_at: string
}

export interface StudyNoteUpdate {
  title?: string | null
  subject?: "math" | "physics" | "chemistry" | null
  chapter_id?: number | null
  content_md?: string | null
  tags?: Array<string> | null
  pinned?: boolean | null
}

export interface TextbookExplainRequest {
  chapter_index: number
  question?: string
  style?: "intuitive" | "exam_sprint" | "derivation"
}

export interface TextbookImportLectureRequest {
  chapter_index: number
  question?: string
  answer_md: string
  source_label?: string
}

export interface TextbookImportTextRequest {
  title: string
  subject?: "math" | "physics" | "chemistry"
  province_code?: string
  grade_hint?: string
  content_text: string
}

export interface TextbookLectureMessageOut {
  id: number
  textbook_id: number
  chapter_index: number
  role: string
  content: string
  mode: string
  created_at: string
}

export interface TutorAskRequest {
  question_id: number
  message: string
  student_wrong_answer?: string
}

export interface TutorMessageOut {
  id: number
  question_id: number
  role: string
  content: string
  created_at: string
}

export interface UserOut {
  id: string
  username: string
  display_name: string
  role: string
  province_code: string
  grade: string
}

export interface UserProfileUpdate {
  province_code?: string | null
  grade?: "高一" | "高二" | "高三" | null
}

export interface ValidationError {
  loc: Array<string | number>
  msg: string
  type: string
  input?: unknown
  ctx?: Record<string, unknown>
}

export interface VisualGenerateRequest {
  problem_text: string
  subject?: "math" | "physics" | "chemistry"
  chapter_title?: string
  explanation_md?: string
  scene_hint?: string
}

export interface VisualGenerateResponse {
  title: string
  subject: string
  scene_type: string
  summary: string
  stages: Array<Record<string, unknown>>
  html: string
  mode: string
}

export interface WrongMasteredToggle {
  mastered: boolean
}
