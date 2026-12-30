export type LearnSubject = 'math' | 'physics' | 'chemistry'
export type DraftSlot = 'home' | number

export interface LearnDraft {
  text: string
  subject: LearnSubject
  skipProbe: boolean
  image: string | null
  missingImage: boolean
}

export const DRAFT_TTL = 30 * 60 * 1000
const PREFIX = 'orrery.learn.v1:'

export function isSubject(value: unknown): value is LearnSubject {
  return value === 'math' || value === 'physics' || value === 'chemistry'
}

function tabStorage() {
  try { return window.sessionStorage } catch { return null }
}

// One instance per authenticated workspace. An image never crosses the storage
// boundary, even when it is the only content in an unsent question.
export class LearnDrafts {
  readonly scope: string
  private readonly storage: Storage | null
  private readonly memory = new Map<string, { value: LearnDraft; expiresAt: number }>()

  constructor(server: string, user: string, storage = tabStorage()) {
    this.scope = PREFIX + JSON.stringify([server, user]) + ':'
    this.storage = storage
  }

  read(slot: DraftSlot): LearnDraft | null {
    const key = this.scope + slot
    const cached = this.memory.get(key)
    if (cached && cached.expiresAt > Date.now()) return cached.value
    this.memory.delete(key)
    try {
      const raw = this.storage?.getItem(key)
      if (!raw) return null
      const saved = JSON.parse(raw)
      if (
        Number.isFinite(saved?.expiresAt) && saved.expiresAt > Date.now() &&
        saved.expiresAt <= Date.now() + DRAFT_TTL &&
        typeof saved.text === 'string' && (saved.text.trim() || saved.hasImage) &&
        isSubject(saved.subject) && typeof saved.skipProbe === 'boolean' &&
        typeof saved.hasImage === 'boolean'
      ) {
        return {
          text: saved.text, subject: saved.subject, skipProbe: saved.skipProbe,
          image: null, missingImage: saved.hasImage,
        }
      }
    } catch { /* Ignore malformed or unavailable tab storage. */ }
    this.remove(slot)
    return null
  }

  save(slot: DraftSlot, draft: LearnDraft) {
    const { text, image, missingImage, subject, skipProbe } = draft
    const hasImage = Boolean(image || missingImage)
    if (!text.trim() && !hasImage) return this.remove(slot)
    const key = this.scope + slot
    const expiresAt = Date.now() + DRAFT_TTL
    this.memory.set(key, { value: { text, subject, skipProbe, image, missingImage }, expiresAt })
    try {
      this.storage?.setItem(key, JSON.stringify({ text, subject, skipProbe, hasImage, expiresAt }))
    } catch {
      // A quota failure must not cause an older text to reappear on reload.
      try { this.storage?.removeItem(key) } catch { /* Memory only. */ }
    }
  }

  remove(slot: DraftSlot) {
    const key = this.scope + slot
    this.memory.delete(key)
    try { this.storage?.removeItem(key) } catch { /* Memory only. */ }
  }

  // Expire inactive classrooms too. On logout only remove this account's data.
  prune(reason?: 'logout') {
    const signingOut = reason === 'logout'
    const now = Date.now()
    for (const [key, draft] of this.memory) {
      if (signingOut || draft.expiresAt <= now) this.memory.delete(key)
    }
    const storage = this.storage
    if (!storage) return
    try {
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i)
        if (!key?.startsWith(signingOut ? this.scope : PREFIX)) continue
        if (!signingOut) {
          try {
            const expiry = JSON.parse(storage.getItem(key) || 'null')?.expiresAt
            if (Number.isFinite(expiry) && expiry > now && expiry <= now + DRAFT_TTL) continue
          } catch { /* Remove malformed entries. */ }
        }
        storage.removeItem(key)
      }
    } catch { /* Tab storage may be disabled. */ }
  }
}
