import {
  api,
  canonicalServerKey,
  getActiveBaseUrl,
  getAuthSessionGeneration,
} from '../api'
import type {
  LearnerProfileOut,
  PersonalMemoryOut,
  PersonalVaultItemOut,
  VaultChangesResponseOut,
  VaultItemKind,
  VaultSearchHitOut,
} from './types'

const DB_NAME = 'orrery_personal_vault_v1'
const DB_VERSION = 1

const STORE_ITEMS = 'items'
const STORE_MEMORIES = 'memories'
const STORE_PROFILES = 'profiles'
const STORE_META = 'meta'
const INDEX_USER = 'by_user'

interface StoredItemRecord {
  pk: string
  user_id: string
  item: PersonalVaultItemOut
}

interface StoredMemoryRecord {
  pk: string
  user_id: string
  memory: PersonalMemoryOut
}

interface StoredProfileRecord {
  user_id: string
  profile: LearnerProfileOut
}

interface StoredMetaRecord {
  user_id: string
  latest_seq: number
  synced_at: string
  clear_gen?: number
}

export interface OfflineSyncResult {
  syncedCount: number
  latestSeq: number
  syncedAt: string
  cancelled?: boolean
}

const userOpQueue = new Map<string, Promise<void>>()
const userClearEpoch = new Map<string, number>()
const activeSyncControllers = new Map<string, AbortController>()

function getUserEpoch(userId: string): number {
  return userClearEpoch.get(userId) ?? 0
}

function enqueueUserOp<T>(userId: string, op: () => Promise<T>): Promise<T> {
  const prev = userOpQueue.get(userId) ?? Promise.resolve()
  const run = prev.catch(() => undefined).then(op)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  userOpQueue.set(userId, tail)
  void tail.finally(() => {
    if (userOpQueue.get(userId) === tail) {
      userOpQueue.delete(userId)
    }
  })
  return run
}

export interface OfflineVaultSnapshot {
  items: PersonalVaultItemOut[]
  memories: PersonalMemoryOut[]
  profile: LearnerProfileOut | null
  syncedAt: string | null
}

function partitionKey(
  userId: string,
  serverKey: string = canonicalServerKey(getActiveBaseUrl()),
): string {
  return `${serverKey}::${userId}`
}

function makePk(scopeKey: string, entityId: string): string {
  return `${scopeKey}::${entityId}`
}

function hasIndexedDB(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined'
}

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDB()) {
      reject(new Error('当前浏览器环境不支持 IndexedDB 离线存储'))
      return
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_ITEMS)) {
        const itemsStore = db.createObjectStore(STORE_ITEMS, { keyPath: 'pk' })
        itemsStore.createIndex(INDEX_USER, 'user_id', { unique: false })
      }
      if (!db.objectStoreNames.contains(STORE_MEMORIES)) {
        const memoriesStore = db.createObjectStore(STORE_MEMORIES, { keyPath: 'pk' })
        memoriesStore.createIndex(INDEX_USER, 'user_id', { unique: false })
      }
      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        db.createObjectStore(STORE_PROFILES, { keyPath: 'user_id' })
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'user_id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('无法打开本地离线镜像数据库'))
  })
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 请求失败'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 事务失败'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 事务已中止'))
  })
}

function deleteByUser(store: IDBObjectStore, userId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const index = store.index(INDEX_USER)
    const cursorReq = index.openKeyCursor(IDBKeyRange.only(userId))
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result
      if (!cursor) {
        resolve()
        return
      }
      store.delete(cursor.primaryKey)
      cursor.continue()
    }
    cursorReq.onerror = () => reject(cursorReq.error ?? new Error('清理用户镜像失败'))
  })
}

export function deriveVaultDeepLink(
  kind: VaultItemKind,
  sourceKey: string,
  itemId: string,
  subject?: string | null,
): string {
  const numericId = /(\d+)$/.exec(sourceKey || '')?.[1]
  switch (kind) {
    case 'note':
      return numericId ? `/me/notes?note=${numericId}` : '/me/notes'
    case 'wrong':
      return '/me/review?kind=wrong'
    case 'card':
      return '/me/review?kind=cards'
    case 'concept':
      return subject ? `/me?subject=${encodeURIComponent(subject)}` : '/me'
    case 'experiment':
      return subject ? `/subjects/${encodeURIComponent(subject)}` : '/explore'
    case 'lesson':
      return numericId ? `/learn/${numericId}` : '/learn'
    case 'textbook_excerpt':
      return '/textbooks'
    case 'memory':
      return '/me/vault#memories'
    case 'document':
    default:
      return `/me/vault?item=${encodeURIComponent(itemId)}`
  }
}

async function clearOfflineMirrorUnlocked(scopeKey: string): Promise<void> {
  if (!scopeKey || !hasIndexedDB()) return
  let db: IDBDatabase | null = null
  try {
    db = await openVaultDB()
    const tx = db.transaction(
      [STORE_ITEMS, STORE_MEMORIES, STORE_PROFILES, STORE_META],
      'readwrite',
    )
    const done = txDone(tx)
    const metaStore = tx.objectStore(STORE_META)
    const existingMeta = await requestToPromise<StoredMetaRecord | undefined>(
      metaStore.get(scopeKey),
    )
    const nextClearGen = (existingMeta?.clear_gen ?? 0) + 1
    await deleteByUser(tx.objectStore(STORE_ITEMS), scopeKey)
    await deleteByUser(tx.objectStore(STORE_MEMORIES), scopeKey)
    tx.objectStore(STORE_PROFILES).delete(scopeKey)
    // Persist incremented clear_gen in IndexedDB so concurrent syncs in other tabs cannot repopulate
    metaStore.put({
      user_id: scopeKey,
      latest_seq: 0,
      synced_at: '',
      clear_gen: nextClearGen,
    } satisfies StoredMetaRecord)
    await done
  } finally {
    db?.close()
  }
}

export async function clearOfflineMirror(userId: string): Promise<void> {
  if (!userId) return
  const scopeKey = partitionKey(userId)
  // Increment per-server/per-user epoch and abort any in-flight sync so it can never repopulate IndexedDB
  userClearEpoch.set(scopeKey, getUserEpoch(scopeKey) + 1)
  const activeCtrl = activeSyncControllers.get(scopeKey)
  if (activeCtrl) {
    activeCtrl.abort()
    activeSyncControllers.delete(scopeKey)
  }
  await enqueueUserOp(scopeKey, () => clearOfflineMirrorUnlocked(scopeKey))
}

export async function syncOfflineMirror(userId: string): Promise<OfflineSyncResult> {
  if (!userId) {
    throw new Error('缺少用户标识，无法同步离线镜像')
  }
  const originServer = canonicalServerKey(getActiveBaseUrl())
  const scopeKey = partitionKey(userId, originServer)
  const myEpoch = getUserEpoch(scopeKey)
  const originGen = getAuthSessionGeneration()

  const isStaleSession = (): boolean =>
    getUserEpoch(scopeKey) !== myEpoch ||
    canonicalServerKey(getActiveBaseUrl()) !== originServer ||
    getAuthSessionGeneration() !== originGen

  return enqueueUserOp(scopeKey, async () => {
    if (isStaleSession()) {
      return { syncedCount: 0, latestSeq: 0, syncedAt: '', cancelled: true }
    }

    const syncedAt = new Date().toISOString()

    let sinceSeq = 0
    let observedClearGen = 0
    if (hasIndexedDB()) {
      let readDb: IDBDatabase | null = null
      try {
        readDb = await openVaultDB()
        const readTx = readDb.transaction([STORE_META], 'readonly')
        const meta = await requestToPromise<StoredMetaRecord | undefined>(
          readTx.objectStore(STORE_META).get(scopeKey),
        )
        sinceSeq = meta?.latest_seq ?? 0
        observedClearGen = meta?.clear_gen ?? 0
      } catch {
        sinceSeq = 0
        observedClearGen = 0
      } finally {
        readDb?.close()
      }
    }

    if (isStaleSession()) {
      return { syncedCount: 0, latestSeq: 0, syncedAt: '', cancelled: true }
    }

    const ctrl = new AbortController()
    activeSyncControllers.set(scopeKey, ctrl)
    let data: VaultChangesResponseOut
    try {
      const res = await api.get<VaultChangesResponseOut>('/api/vault/changes', {
        params: { since_seq: sinceSeq },
        signal: ctrl.signal,
      })
      data = res.data
    } catch (err) {
      if (isStaleSession() || ctrl.signal.aborted) {
        return { syncedCount: 0, latestSeq: 0, syncedAt: '', cancelled: true }
      }
      throw err
    } finally {
      if (activeSyncControllers.get(scopeKey) === ctrl) {
        activeSyncControllers.delete(scopeKey)
      }
    }

    if (isStaleSession()) {
      return { syncedCount: 0, latestSeq: 0, syncedAt: '', cancelled: true }
    }

    // Never commit another account's response under this server+user IndexedDB partition
    if (data.profile && data.profile.user_id && data.profile.user_id !== userId) {
      return { syncedCount: 0, latestSeq: 0, syncedAt: '', cancelled: true }
    }

    if (data.profile && data.profile.offline_mirror_enabled === false) {
      userClearEpoch.set(scopeKey, getUserEpoch(scopeKey) + 1)
      await clearOfflineMirrorUnlocked(scopeKey)
      return {
        syncedCount: 0,
        latestSeq: data.latest_seq ?? sinceSeq,
        syncedAt: '',
        cancelled: true,
      }
    }

    if (!hasIndexedDB()) {
      throw new Error('当前浏览器不支持或禁用了本地 IndexedDB 存储，无法写入离线镜像')
    }

    let db: IDBDatabase | null = null
    try {
      db = await openVaultDB()
      if (isStaleSession()) {
        return { syncedCount: 0, latestSeq: 0, syncedAt: '', cancelled: true }
      }
      const tx = db.transaction(
        [STORE_ITEMS, STORE_MEMORIES, STORE_PROFILES, STORE_META],
        'readwrite',
      )
      const done = txDone(tx)
      const abortStaleTx = async (): Promise<OfflineSyncResult> => {
        try {
          tx.abort()
        } catch {
          /* ignore if already finished */
        }
        await done.catch(() => undefined)
        return { syncedCount: 0, latestSeq: 0, syncedAt: '', cancelled: true }
      }

      const itemsStore = tx.objectStore(STORE_ITEMS)
      const memoriesStore = tx.objectStore(STORE_MEMORIES)
      const profilesStore = tx.objectStore(STORE_PROFILES)
      const metaStore = tx.objectStore(STORE_META)

      // Validate persisted cross-tab clear_gen atomically inside the SAME readwrite transaction
      const currentMeta = await requestToPromise<StoredMetaRecord | undefined>(
        metaStore.get(scopeKey),
      )
      if ((currentMeta?.clear_gen ?? 0) !== observedClearGen || isStaleSession()) {
        return abortStaleTx()
      }

      // Perform async cursor cleanup BEFORE mutating any store, then recheck session validity
      await deleteByUser(memoriesStore, scopeKey)
      if (isStaleSession()) {
        return abortStaleTx()
      }

      const upserted = Array.isArray(data.upserted) ? data.upserted : []
      for (const item of upserted) {
        const pk = makePk(scopeKey, item.id)
        if (item.offline_allowed === false) {
          itemsStore.delete(pk)
        } else {
          const record: StoredItemRecord = { pk, user_id: scopeKey, item }
          itemsStore.put(record)
        }
      }

      const deletedIds = Array.isArray(data.deleted_ids) ? data.deleted_ids : []
      for (const deletedId of deletedIds) {
        itemsStore.delete(makePk(scopeKey, deletedId))
      }

      const memories = Array.isArray(data.memories) ? data.memories : []
      for (const memory of memories) {
        const record: StoredMemoryRecord = {
          pk: makePk(scopeKey, memory.id),
          user_id: scopeKey,
          memory,
        }
        memoriesStore.put(record)
      }

      if (data.profile) {
        const profileRecord: StoredProfileRecord = {
          user_id: scopeKey,
          profile: data.profile,
        }
        profilesStore.put(profileRecord)
      }

      const latestSeq = typeof data.latest_seq === 'number' ? data.latest_seq : sinceSeq
      const metaRecord: StoredMetaRecord = {
        user_id: scopeKey,
        latest_seq: latestSeq,
        synced_at: syncedAt,
        clear_gen: observedClearGen,
      }
      metaStore.put(metaRecord)

      await done
      return {
        syncedCount: upserted.length + memories.length,
        latestSeq,
        syncedAt,
      }
    } finally {
      db?.close()
    }
  })
}

export async function readOfflineVault(userId: string): Promise<OfflineVaultSnapshot> {
  if (!userId || !hasIndexedDB()) {
    return { items: [], memories: [], profile: null, syncedAt: null }
  }
  const scopeKey = partitionKey(userId)

  let db: IDBDatabase | null = null
  try {
    db = await openVaultDB()
    const tx = db.transaction(
      [STORE_ITEMS, STORE_MEMORIES, STORE_PROFILES, STORE_META],
      'readonly',
    )
    const [itemRecords, memoryRecords, profileRecord, metaRecord] = await Promise.all([
      requestToPromise<StoredItemRecord[]>(
        tx.objectStore(STORE_ITEMS).index(INDEX_USER).getAll(IDBKeyRange.only(scopeKey)),
      ),
      requestToPromise<StoredMemoryRecord[]>(
        tx.objectStore(STORE_MEMORIES).index(INDEX_USER).getAll(IDBKeyRange.only(scopeKey)),
      ),
      requestToPromise<StoredProfileRecord | undefined>(
        tx.objectStore(STORE_PROFILES).get(scopeKey),
      ),
      requestToPromise<StoredMetaRecord | undefined>(
        tx.objectStore(STORE_META).get(scopeKey),
      ),
    ])

    const profile = profileRecord?.profile ?? null
    if (profile && profile.offline_mirror_enabled === false) {
      return { items: [], memories: [], profile, syncedAt: null }
    }

    const items = itemRecords
      .map((r) => r.item)
      .filter((item) => item.offline_allowed !== false)
      .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))

    const memories = memoryRecords
      .map((r) => r.memory)
      .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))

    return {
      items,
      memories,
      profile,
      syncedAt: metaRecord?.synced_at ? metaRecord.synced_at : null,
    }
  } catch {
    return { items: [], memories: [], profile: null, syncedAt: null }
  } finally {
    db?.close()
  }
}

function buildExcerptSnippet(source: string, term: string): string {
  const clean = source.replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  const idx = clean.toLowerCase().indexOf(term.toLowerCase())
  if (idx < 0) return clean.slice(0, 160)
  const start = Math.max(0, idx - 36)
  const end = Math.min(clean.length, idx + term.length + 96)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < clean.length ? '…' : ''
  return `${prefix}${clean.slice(start, end)}${suffix}`
}

export async function searchOfflineVault(
  userId: string,
  query: string,
): Promise<VaultSearchHitOut[]> {
  const trimmed = query.trim()
  if (!userId || !trimmed) return []

  const snapshot = await readOfflineVault(userId)
  const qLower = trimmed.toLowerCase()
  const terms = qLower.split(/\s+/).filter(Boolean)
  const hits: VaultSearchHitOut[] = []

  for (const item of snapshot.items) {
    const titleLower = (item.title || '').toLowerCase()
    const snippetLower = (item.snippet || '').toLowerCase()
    const subjectLower = (item.subject || '').toLowerCase()
    const haystack = `${titleLower}\n${snippetLower}\n${subjectLower}`

    const matchedAll = terms.every((t) => haystack.includes(t))
    if (!matchedAll) continue

    let score = 1
    if (titleLower.includes(qLower)) score += 6
    else if (terms.some((t) => titleLower.includes(t))) score += 3
    if (snippetLower.includes(qLower)) score += 2.5

    hits.push({
      chunk_id: `offline:${item.id}`,
      item_id: item.id,
      kind: item.kind,
      source_type: item.source_type,
      source_key: item.source_key,
      title: item.title,
      subject: item.subject,
      snippet: buildExcerptSnippet(item.snippet || item.title, terms[0] ?? qLower),
      section_title: '本地离线镜像',
      page_start: null,
      score,
      allow_ai: item.allow_ai,
      deep_link: deriveVaultDeepLink(item.kind, item.source_key, item.id, item.subject),
    })
  }

  for (const mem of snapshot.memories) {
    if (mem.status === 'rejected' || mem.status === 'archived') continue
    const contentLower = (mem.content || '').toLowerCase()
    const conceptLower = (mem.concept_key || '').toLowerCase()
    const subjectLower = (mem.subject || '').toLowerCase()
    const haystack = `${contentLower}\n${conceptLower}\n${subjectLower}`

    if (!terms.every((t) => haystack.includes(t))) continue

    const score = contentLower.includes(qLower) ? 4.5 : 2.2
    hits.push({
      chunk_id: `offline-mem:${mem.id}`,
      item_id: `memory:${mem.id}`,
      kind: 'memory',
      source_type: 'personal_memory',
      source_key: mem.id,
      title: mem.concept_key ? `AI 记忆 · ${mem.concept_key}` : 'AI 长期学习记忆',
      subject: mem.subject,
      snippet: buildExcerptSnippet(mem.content, terms[0] ?? qLower),
      section_title: mem.status === 'candidate' ? '待确认记忆' : '已生效记忆',
      page_start: null,
      score,
      allow_ai: mem.status === 'active',
      deep_link: '/me/vault#memories',
    })
  }

  hits.sort((a, b) => b.score - a.score)
  return hits.slice(0, 40)
}
