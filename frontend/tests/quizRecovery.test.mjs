import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildStudioSearchParams,
  clearAllMemoryQuizRecoveriesForTests,
  clearQuizRecovery,
  describeRecoveryMaterial,
  isRecoverableTaskFailure,
  loadQuizRecovery,
  normalizeRecoveryDraft,
  pruneOtherUsersQuizRecoveries,
  RECOVERY_KEY_PREFIX,
  RECOVERY_TTL_MS,
  saveQuizRecovery,
} from '../src/teacher/quizRecovery.ts'

function createMemoryStorage({ throwOnSet = false } = {}) {
  const map = new Map()
  return {
    get length() {
      return map.size
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      if (throwOnSet) throw new Error('QuotaExceededError')
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null
    },
    keys() {
      return Array.from(map.keys())
    },
  }
}

const sampleDraft = {
  title: '高二导数单调性专项测验',
  subject: 'math',
  province_code: 'ZJ',
  resource_id: null,
  resource_title: '',
  topic_text: '围绕利用导数判断含参函数单调区间与极值点偏移问题命制同步小测。',
  knowledge_focus: '导数单调性、含参分类讨论',
  mcq_count: 4,
  short_count: 2,
  difficulty: 3,
  prompt_version: 'v2',
}

test('Saves and restores complete AI quiz fields including title, material, subject, province, difficulty and counts', () => {
  clearAllMemoryQuizRecoveriesForTests()
  const session = createMemoryStorage()
  const scope = { serverKey: 'same-origin', userId: 'teacher-1', taskId: 'task-a' }

  const saved = saveQuizRecovery(scope, sampleDraft, { storage: session, now: 1_000_000 })
  assert.equal(saved, true)

  // Clear in-memory mirror to prove tab-local reload recovery works from injected sessionStorage
  clearAllMemoryQuizRecoveriesForTests()
  const loaded = loadQuizRecovery(scope, { storage: session, now: 1_005_000 })
  assert.ok(loaded)
  assert.deepEqual(loaded.draft, sampleDraft)
})

test('Isolates recovery snapshots by user, task and server and prunes previous user data on switch', () => {
  clearAllMemoryQuizRecoveriesForTests()
  const session = createMemoryStorage()
  const scopeA1 = { serverKey: 'same-origin', userId: 'teacher-a', taskId: 'task-1' }
  const scopeA2 = { serverKey: 'same-origin', userId: 'teacher-a', taskId: 'task-2' }
  const scopeB1 = { serverKey: 'same-origin', userId: 'teacher-b', taskId: 'task-1' }
  const scopeOtherServer = { serverKey: 'https://other.example', userId: 'teacher-a', taskId: 'task-1' }

  saveQuizRecovery(scopeA1, sampleDraft, { storage: session, now: 10_000 })
  saveQuizRecovery(
    scopeA2,
    {
      ...sampleDraft,
      title: '电磁感应微专题',
      subject: 'physics',
      province_code: 'ALL',
      resource_id: 12,
      resource_title: '楞次定律与法拉第电磁感应讲义',
      topic_text: '',
      mcq_count: 5,
      short_count: 1,
      difficulty: 2,
    },
    { storage: session, now: 10_000 },
  )

  // Different user or server cannot read teacher-a's snapshot
  assert.equal(loadQuizRecovery(scopeB1, { storage: session, now: 11_000 }), null)
  assert.equal(loadQuizRecovery(scopeOtherServer, { storage: session, now: 11_000 }), null)

  // Different tasks for the same user stay isolated
  assert.equal(loadQuizRecovery(scopeA1, { storage: session, now: 11_000 })?.draft.subject, 'math')
  assert.equal(loadQuizRecovery(scopeA2, { storage: session, now: 11_000 })?.draft.subject, 'physics')
  assert.equal(loadQuizRecovery(scopeA2, { storage: session, now: 11_000 })?.draft.resource_id, 12)

  // Switching to teacher-b purges teacher-a's materials from both memory and sessionStorage
  pruneOtherUsersQuizRecoveries('same-origin', 'teacher-b', { storage: session, now: 12_000 })
  assert.equal(session.keys().length, 0)
  assert.equal(loadQuizRecovery(scopeA1, { storage: session, now: 12_000 }), null)
  assert.equal(loadQuizRecovery(scopeA2, { storage: session, now: 12_000 }), null)
})

test('Never writes to localStorage and strips credential-like fields before serialization', () => {
  clearAllMemoryQuizRecoveriesForTests()
  const session = createMemoryStorage()
  const localWrites = []
  const originalLocal = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      setItem(...args) {
        localWrites.push(args)
      },
      getItem() {
        return null
      },
      removeItem() {},
    },
  })

  try {
    const scope = { serverKey: 'same-origin', userId: 'teacher-1', taskId: 'task-sec' }
    const dirtyInput = {
      ...sampleDraft,
      api_key: 'sk-should-never-persist',
      authorization: 'Bearer secret-token',
      token: 'jwt-secret',
      password: 'plain-password',
    }
    const ok = saveQuizRecovery(scope, dirtyInput, { storage: session, now: 20_000 })
    assert.equal(ok, true)
    assert.equal(localWrites.length, 0)

    const rawValues = session.keys().map((k) => session.getItem(k) || '')
    assert.equal(rawValues.length, 1)
    assert.ok(session.keys()[0].startsWith(RECOVERY_KEY_PREFIX))
    assert.doesNotMatch(rawValues[0], /sk-should-never-persist|secret-token|jwt-secret|plain-password/)
  } finally {
    if (originalLocal === undefined) {
      delete globalThis.localStorage
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: originalLocal,
      })
    }
  }
})

test('Cleans up snapshot on success, explicit abandon, and TTL expiry; falls back to memory on quota errors', () => {
  clearAllMemoryQuizRecoveriesForTests()
  const session = createMemoryStorage()
  const scope = { serverKey: 'same-origin', userId: 'teacher-1', taskId: 'task-clean' }

  saveQuizRecovery(scope, sampleDraft, { storage: session, now: 100_000 })
  clearQuizRecovery(scope, { storage: session })
  assert.equal(session.keys().length, 0)
  assert.equal(loadQuizRecovery(scope, { storage: session, now: 100_500 }), null)

  // TTL expiry cleans stale records automatically
  saveQuizRecovery(scope, sampleDraft, { storage: session, now: 100_000 })
  assert.equal(
    loadQuizRecovery(scope, { storage: session, now: 100_000 + RECOVERY_TTL_MS + 1 }),
    null,
  )
  assert.equal(session.keys().length, 0)

  // Fallback to in-memory store when sessionStorage throws QuotaExceededError
  const failingSession = createMemoryStorage({ throwOnSet: true })
  const saved = saveQuizRecovery(scope, sampleDraft, { storage: failingSession, now: 200_000 })
  assert.equal(saved, true)
  assert.equal(loadQuizRecovery(scope, { storage: failingSession, now: 200_100 })?.draft.title, sampleDraft.title)
  clearQuizRecovery(scope, { storage: failingSession })
  assert.equal(loadQuizRecovery(scope, { storage: failingSession, now: 200_200 }), null)
})

test('Rejects invalid drafts and non-terminal or cross-user task statuses', () => {
  assert.equal(normalizeRecoveryDraft({ ...sampleDraft, mcq_count: 0, short_count: 0 }), null)
  assert.equal(normalizeRecoveryDraft({ ...sampleDraft, difficulty: 5 }), null)
  assert.equal(normalizeRecoveryDraft({ ...sampleDraft, subject: 'history' }), null)

  assert.equal(isRecoverableTaskFailure({ status: 'failed', user_id: 'u1' }, 'u1'), 'failed')
  assert.equal(isRecoverableTaskFailure({ status: 'cancelled', user_id: 'u1' }, 'u1'), 'cancelled')
  assert.equal(isRecoverableTaskFailure({ status: 'succeeded', user_id: 'u1' }, 'u1'), null)
  assert.equal(isRecoverableTaskFailure({ status: 'running', user_id: 'u1' }, 'u1'), null)
  assert.equal(isRecoverableTaskFailure({ status: 'failed', user_id: 'u2' }, 'u1'), null)

  const topicSummary = describeRecoveryMaterial(sampleDraft)
  assert.equal(topicSummary.kind, 'topic')
  assert.match(topicSummary.summary, /自定义材料/)

  const resourceSummary = describeRecoveryMaterial({
    ...sampleDraft,
    resource_id: 9,
    resource_title: '圆锥曲线压轴讲义',
    topic_text: '',
  })
  assert.equal(resourceSummary.kind, 'resource')
  assert.equal(resourceSummary.summary, '已选资料：圆锥曲线压轴讲义')
})

test('Preserves Studio back-navigation route cleanup when task succeeds or returns to Studio list', () => {
  const base = { province: 'ZJ', status: 'draft', taskId: 'task-99' }

  // On task success: clear task param and navigate to created quiz draft
  assert.deepEqual(
    buildStudioSearchParams(base, { quiz: '42', task: undefined }),
    { province: 'ZJ', status: 'draft', quiz: '42' },
  )

  // Returning to Studio list from QuizEditor: clears quiz, create, and task
  assert.deepEqual(
    buildStudioSearchParams(base, { quiz: undefined, create: undefined, task: undefined }),
    { province: 'ZJ', status: 'draft' },
  )

  // Closing recovered CreateQuiz modal without submitting: preserves failed task panel
  assert.deepEqual(
    buildStudioSearchParams(base, { create: undefined }),
    { province: 'ZJ', status: 'draft', task: 'task-99' },
  )
})
