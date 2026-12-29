export type QuizSubject = 'math' | 'physics' | 'chemistry'
export type QuizPromptVersion = 'v1' | 'v2'
export type RecoveryTaskStatus = 'failed' | 'cancelled'

export interface QuizRecoveryDraft {
  title: string
  subject: QuizSubject
  province_code: string
  resource_id: number | null
  resource_title: string
  topic_text: string
  knowledge_focus: string
  mcq_count: number
  short_count: number
  difficulty: number
  prompt_version: QuizPromptVersion
}

export interface QuizRecoveryRecord {
  version: 1
  server_key: string
  user_id: string
  task_id: string
  saved_at: number
  draft: QuizRecoveryDraft
}

export interface RecoveryScope {
  serverKey: string
  userId: string
  taskId: string
}

export interface StorageLike {
  readonly length: number
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key(index: number): string | null
}

export const RECOVERY_KEY_PREFIX = 'orrery.quiz_gen_recovery.v1::'
export const RECOVERY_TTL_MS = 2 * 60 * 60 * 1000 // 2 hours tab-local expiry

const VALID_SUBJECTS = new Set<string>(['math', 'physics', 'chemistry'])
const memoryStore = new Map<string, QuizRecoveryRecord>()

function defaultSessionStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis && globalThis.sessionStorage) {
      return globalThis.sessionStorage
    }
  } catch {
    /* sessionStorage may be blocked in restricted contexts */
  }
  return null
}

function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return ''
  return value.length > maxLen ? value.slice(0, maxLen) : value
}

/**
 * Strictly whitelists and validates only quiz-generation form fields.
 * Prevents credentials, auth headers, or arbitrary extra fields from ever being persisted.
 */
export function normalizeRecoveryDraft(raw: unknown): QuizRecoveryDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const input = raw as Record<string, unknown>

  const subject = typeof input.subject === 'string' && VALID_SUBJECTS.has(input.subject)
    ? (input.subject as QuizSubject)
    : null
  if (!subject) return null

  const provinceCode = clampString(input.province_code, 32).trim() || 'ALL'

  const rawResourceId = input.resource_id
  let resourceId: number | null = null
  if (typeof rawResourceId === 'number' && Number.isInteger(rawResourceId) && rawResourceId > 0) {
    resourceId = rawResourceId
  } else if (rawResourceId !== null && rawResourceId !== undefined && rawResourceId !== '') {
    return null
  }

  const mcqCount = Number(input.mcq_count)
  const shortCount = Number(input.short_count)
  if (
    !Number.isInteger(mcqCount) ||
    !Number.isInteger(shortCount) ||
    mcqCount < 0 ||
    mcqCount > 20 ||
    shortCount < 0 ||
    shortCount > 10 ||
    mcqCount + shortCount < 1
  ) {
    return null
  }

  const difficulty = Number(input.difficulty)
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 3) {
    return null
  }

  const promptVersion: QuizPromptVersion = input.prompt_version === 'v1' ? 'v1' : 'v2'
  const topicText = resourceId !== null ? '' : clampString(input.topic_text, 20000)

  return {
    title: clampString(input.title, 200),
    subject,
    province_code: provinceCode,
    resource_id: resourceId,
    resource_title: resourceId !== null ? clampString(input.resource_title, 200).trim() : '',
    topic_text: topicText,
    knowledge_focus: clampString(input.knowledge_focus, 200),
    mcq_count: mcqCount,
    short_count: shortCount,
    difficulty,
    prompt_version: promptVersion,
  }
}

export function recoveryStorageKey(scope: RecoveryScope): string {
  const serverKey = (scope.serverKey || 'same-origin').trim() || 'same-origin'
  return RECOVERY_KEY_PREFIX + JSON.stringify([serverKey, scope.userId, scope.taskId])
}

function isValidScope(scope: RecoveryScope): boolean {
  return Boolean(scope.userId && scope.userId.trim() && scope.taskId && scope.taskId.trim())
}

function parseRecord(raw: string | null): QuizRecoveryRecord | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== 1 ||
      typeof parsed.server_key !== 'string' ||
      typeof parsed.user_id !== 'string' ||
      typeof parsed.task_id !== 'string' ||
      typeof parsed.saved_at !== 'number' ||
      !Number.isFinite(parsed.saved_at)
    ) {
      return null
    }
    const draft = normalizeRecoveryDraft(parsed.draft)
    if (!draft) return null
    return {
      version: 1,
      server_key: parsed.server_key,
      user_id: parsed.user_id,
      task_id: parsed.task_id,
      saved_at: parsed.saved_at,
      draft,
    }
  } catch {
    return null
  }
}

function isExpired(record: QuizRecoveryRecord, now: number): boolean {
  return now - record.saved_at > RECOVERY_TTL_MS || record.saved_at - now > 60_000
}

function listRecoveryStorageKeys(storage: StorageLike | null): string[] {
  if (!storage) return []
  const keys: string[] = []
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k && k.startsWith(RECOVERY_KEY_PREFIX)) keys.push(k)
    }
  } catch {
    /* ignore storage enumeration failures */
  }
  return keys
}

export function pruneOtherUsersQuizRecoveries(
  serverKey: string,
  activeUserId: string,
  options?: { storage?: StorageLike | null; now?: number },
): void {
  const normalizedServer = (serverKey || 'same-origin').trim() || 'same-origin'
  const now = options?.now ?? Date.now()
  const storage = options && 'storage' in options ? options.storage ?? null : defaultSessionStorage()

  for (const [key, record] of memoryStore.entries()) {
    if (
      !activeUserId ||
      record.server_key !== normalizedServer ||
      record.user_id !== activeUserId ||
      isExpired(record, now)
    ) {
      memoryStore.delete(key)
    }
  }

  for (const key of listRecoveryStorageKeys(storage)) {
    try {
      const record = parseRecord(storage?.getItem(key) ?? null)
      if (
        !record ||
        !activeUserId ||
        record.server_key !== normalizedServer ||
        record.user_id !== activeUserId ||
        isExpired(record, now)
      ) {
        storage?.removeItem(key)
      }
    } catch {
      try {
        storage?.removeItem(key)
      } catch {
        /* ignore */
      }
    }
  }
}

export function saveQuizRecovery(
  scope: RecoveryScope,
  draftInput: QuizRecoveryDraft,
  options?: { storage?: StorageLike | null; now?: number },
): boolean {
  if (!isValidScope(scope)) return false
  const draft = normalizeRecoveryDraft(draftInput)
  if (!draft) return false

  const normalizedServer = (scope.serverKey || 'same-origin').trim() || 'same-origin'
  const now = options?.now ?? Date.now()
  const storage = options && 'storage' in options ? options.storage ?? null : defaultSessionStorage()

  pruneOtherUsersQuizRecoveries(normalizedServer, scope.userId, { storage, now })

  const key = recoveryStorageKey({
    serverKey: normalizedServer,
    userId: scope.userId,
    taskId: scope.taskId,
  })
  const record: QuizRecoveryRecord = {
    version: 1,
    server_key: normalizedServer,
    user_id: scope.userId,
    task_id: scope.taskId,
    saved_at: now,
    draft,
  }

  memoryStore.set(key, record)
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(record))
    } catch {
      // Fall back to tab-local in-memory store if sessionStorage quota is exceeded.
    }
  }
  return true
}

export function loadQuizRecovery(
  scope: RecoveryScope,
  options?: { storage?: StorageLike | null; now?: number },
): QuizRecoveryRecord | null {
  if (!isValidScope(scope)) return null
  const normalizedServer = (scope.serverKey || 'same-origin').trim() || 'same-origin'
  const now = options?.now ?? Date.now()
  const storage = options && 'storage' in options ? options.storage ?? null : defaultSessionStorage()
  const key = recoveryStorageKey({
    serverKey: normalizedServer,
    userId: scope.userId,
    taskId: scope.taskId,
  })

  const matchesScope = (rec: QuizRecoveryRecord | null): rec is QuizRecoveryRecord =>
    Boolean(
      rec &&
        rec.server_key === normalizedServer &&
        rec.user_id === scope.userId &&
        rec.task_id === scope.taskId &&
        !isExpired(rec, now),
    )

  const mem = memoryStore.get(key) ?? null
  if (mem) {
    if (matchesScope(mem)) return mem
    memoryStore.delete(key)
  }

  if (storage) {
    try {
      const parsed = parseRecord(storage.getItem(key))
      if (matchesScope(parsed)) {
        memoryStore.set(key, parsed)
        return parsed
      }
      if (storage.getItem(key) !== null) {
        storage.removeItem(key)
      }
    } catch {
      /* ignore storage read errors */
    }
  }

  return null
}

export function clearQuizRecovery(
  scope: RecoveryScope,
  options?: { storage?: StorageLike | null },
): void {
  if (!isValidScope(scope)) return
  const normalizedServer = (scope.serverKey || 'same-origin').trim() || 'same-origin'
  const storage = options && 'storage' in options ? options.storage ?? null : defaultSessionStorage()
  const key = recoveryStorageKey({
    serverKey: normalizedServer,
    userId: scope.userId,
    taskId: scope.taskId,
  })
  memoryStore.delete(key)
  if (storage) {
    try {
      storage.removeItem(key)
    } catch {
      /* ignore */
    }
  }
}

export function clearAllMemoryQuizRecoveriesForTests(): void {
  memoryStore.clear()
}

export function isRecoverableTaskFailure(
  task: { status?: string | null; user_id?: string | null } | null | undefined,
  activeUserId: string,
): RecoveryTaskStatus | null {
  if (!task || !activeUserId) return null
  if (task.user_id && task.user_id !== activeUserId) return null
  if (task.status === 'failed' || task.status === 'cancelled') return task.status
  return null
}

export function describeRecoveryMaterial(draft: QuizRecoveryDraft): {
  kind: 'resource' | 'topic'
  summary: string
  preview?: string
} {
  if (draft.resource_id !== null) {
    const label = draft.resource_title || `教学资料 #${draft.resource_id}`
    return {
      kind: 'resource',
      summary: `已选资料：${label}`,
    }
  }
  const compact = draft.topic_text.replace(/\s+/g, ' ').trim()
  const preview = compact.length > 56 ? compact.slice(0, 56) + '…' : compact
  return {
    kind: 'topic',
    summary: `自定义材料（${draft.topic_text.trim().length} 字）`,
    preview: preview || undefined,
  }
}

export interface StudioParamsBase {
  province: string
  status: string
  taskId: string | null
}

export function buildStudioSearchParams(
  base: StudioParamsBase,
  overrides: Record<string, string | undefined>,
): Record<string, string> {
  const merged: Record<string, string> = {}
  const baseProvince = overrides.province !== undefined ? overrides.province : base.province
  const baseStatus = overrides.status !== undefined ? overrides.status : base.status
  const baseTask = 'task' in overrides ? overrides.task : base.taskId ?? undefined
  const baseQuiz = overrides.quiz
  const baseCreate = overrides.create

  if (baseProvince && baseProvince !== 'ALL') merged.province = baseProvince
  if (baseStatus) merged.status = baseStatus
  if (baseTask) merged.task = baseTask
  if (baseQuiz) merged.quiz = baseQuiz
  if (baseCreate) merged.create = baseCreate
  return merged
}
