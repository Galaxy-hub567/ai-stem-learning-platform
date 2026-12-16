import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowUpRight, Check, Pencil, X } from 'lucide-react'
import { api, errorMessage } from '../api'
import { SPRING_POPOVER, TactileButton, useTactileFeedback } from '../design'
import { MathText, useWorkspace } from '../ui'
import type { MemoryKind, PersonalMemoryListOut, PersonalMemoryOut } from './types'

const MEMORY_KIND_LABEL: Record<MemoryKind, string> = {
  misconception: '易错点',
  preference: '偏好',
  strategy: '策略',
  goal: '目标',
  strength: '优势',
}

const SUBJECT_CN: Record<string, string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
}

function referencesSession(mem: PersonalMemoryOut, sessionId: number): boolean {
  const sid = String(sessionId)
  return (mem.source_refs ?? []).some((ref) => {
    const k = (ref.kind || '').toLowerCase()
    const rid = String(ref.id || '')
    if (k === 'session' || k === 'lesson' || k === 'harness_session' || k === 'learn') {
      return rid === sid || rid.startsWith(`${sid}:`)
    }
    return rid === sid
  })
}

function referencesDifferentSession(mem: PersonalMemoryOut, sessionId: number): boolean {
  const sid = String(sessionId)
  const sessionRefs = (mem.source_refs ?? []).filter((ref) => {
    const k = (ref.kind || '').toLowerCase()
    return k === 'session' || k === 'lesson' || k === 'harness_session' || k === 'learn'
  })
  if (sessionRefs.length === 0) return false
  return !sessionRefs.some((ref) => {
    const rid = String(ref.id || '')
    return rid === sid || rid.startsWith(`${sid}:`)
  })
}

export interface MemoryCandidateBannerProps {
  sessionId: number
  subject?: 'math' | 'physics' | 'chemistry'
  externalCandidates?: PersonalMemoryOut[]
  refreshKey?: number
  onMemoryConfirmed?: (memory: PersonalMemoryOut) => void
}

export default function MemoryCandidateBanner({
  sessionId,
  subject,
  externalCandidates,
  refreshKey = 0,
  onMemoryConfirmed,
}: MemoryCandidateBannerProps) {
  const { notify } = useWorkspace()
  const feedback = useTactileFeedback()

  const [fetched, setFetched] = useState<PersonalMemoryOut[]>([])
  const [resolvedIds, setResolvedIds] = useState<Record<string, true>>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const editInputRef = useRef<HTMLTextAreaElement>(null)

  const loadCandidates = useCallback(async (signal?: AbortSignal) => {
    try {
      const { data } = await api.get<PersonalMemoryListOut | PersonalMemoryOut[]>(
        '/api/personal/memories',
        { timeout: 10000, signal },
      )
      if (signal?.aborted) return
      const raw = Array.isArray(data)
        ? data.filter((m) => m.status === 'candidate')
        : Array.isArray(data?.candidates)
          ? data.candidates.filter((m) => m.status === 'candidate')
          : []
      setFetched(raw)
    } catch {
      // Silent graceful degradation if backend endpoint is updating or unavailable
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    void loadCandidates(ctrl.signal)
    return () => ctrl.abort()
  }, [loadCandidates, sessionId, refreshKey])

  useEffect(() => {
    setResolvedIds({})
    setEditingId(null)
    setDraft('')
  }, [sessionId])

  const candidates = useMemo(() => {
    const byId = new Map<string, { item: PersonalMemoryOut; direct: boolean }>()

    for (const item of externalCandidates ?? []) {
      if (item && item.status === 'candidate' && !resolvedIds[item.id]) {
        byId.set(item.id, { item, direct: true })
      }
    }

    for (const item of fetched) {
      if (!item || item.status !== 'candidate' || resolvedIds[item.id]) continue
      const direct = referencesSession(item, sessionId)
      if (!direct) {
        if (referencesDifferentSession(item, sessionId)) continue
        if (item.subject && subject && item.subject !== subject) continue
      }
      if (!byId.has(item.id)) {
        byId.set(item.id, { item, direct })
      }
    }

    return Array.from(byId.values())
      .sort((a, b) => {
        if (a.direct !== b.direct) return a.direct ? -1 : 1
        return String(b.item.created_at || '').localeCompare(String(a.item.created_at || ''))
      })
      .map((entry) => entry.item)
  }, [externalCandidates, fetched, resolvedIds, sessionId, subject])

  const current = candidates[0] ?? null
  const isEditing = current !== null && editingId === current.id
  const isBusy = current !== null && busyId === current.id

  useEffect(() => {
    if (isEditing) {
      window.requestAnimationFrame(() => editInputRef.current?.focus())
    }
  }, [isEditing])

  const submitDecision = useCallback(
    async (
      item: PersonalMemoryOut,
      status: 'active' | 'rejected',
      editedContent?: string,
    ) => {
      if (busyId) return
      const trimmed = editedContent !== undefined ? editedContent.trim() : undefined
      if (trimmed !== undefined && trimmed.length < 2) {
        notify('记忆内容至少需要 2 个字', 'error')
        return
      }
      feedback.click()
      setBusyId(item.id)
      try {
        const body: { status: 'active' | 'rejected'; content?: string } = { status }
        if (trimmed !== undefined) body.content = trimmed
        const { data } = await api.patch<PersonalMemoryOut>(
          `/api/personal/memories/${encodeURIComponent(item.id)}`,
          body,
          { timeout: 10000 },
        )
        setResolvedIds((prev) => ({ ...prev, [item.id]: true }))
        setEditingId(null)
        setDraft('')
        if (status === 'active') {
          notify('已确认记住，后续推演将按需参考这条学习画像')
          onMemoryConfirmed?.(data ?? { ...item, status: 'active', content: trimmed ?? item.content })
        } else {
          notify('已忽略该条候选，不会写入长期画像')
        }
      } catch (e) {
        notify(errorMessage(e), 'error')
      } finally {
        setBusyId(null)
      }
    },
    [busyId, feedback, notify, onMemoryConfirmed],
  )

  return (
    <AnimatePresence initial={false}>
      {current && (
        <motion.aside
          key={current.id}
          className="learn-mem-banner"
          aria-label="学习画像候选确认"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={SPRING_POPOVER}
        >
          <div className="learn-mem-banner__head">
            <span className="orrery-section-num">
              § 书房记录了一条学习画像候选（确认后才会生效）
            </span>
            <div className="learn-mem-banner__meta">
              <span
                className={
                  'learn-mem-tag' +
                  (current.kind === 'misconception' ? ' is-vermilion' : '')
                }
              >
                {MEMORY_KIND_LABEL[current.kind] ?? current.kind}
              </span>
              {current.subject && (
                <span className="learn-mem-tag">
                  {SUBJECT_CN[current.subject] ?? current.subject}
                </span>
              )}
              {candidates.length > 1 && (
                <span className="learn-mem-count orrery-tabular">
                  1 / {candidates.length}
                </span>
              )}
              <Link to="/me/vault" className="learn-mem-vault-link">
                <span>管理画像</span>
                <ArrowUpRight size={12} />
              </Link>
            </div>
          </div>

          {isEditing ? (
            <div className="learn-mem-banner__editor">
              <textarea
                ref={editInputRef}
                className="learn-mem-banner__textarea"
                rows={2}
                value={draft}
                disabled={isBusy}
                aria-label="修改学习画像内容"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setEditingId(null)
                    setDraft('')
                  } else if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void submitDecision(current, 'active', draft)
                  }
                }}
              />
              <div className="learn-mem-banner__actions">
                <TactileButton
                  variant="primary"
                  size="xs"
                  loading={isBusy}
                  disabled={draft.trim().length < 2}
                  iconLeft={<Check size={13} />}
                  onClick={() => void submitDecision(current, 'active', draft)}
                >
                  保存并记住
                </TactileButton>
                <TactileButton
                  variant="ghost"
                  size="xs"
                  disabled={isBusy}
                  onClick={() => {
                    setEditingId(null)
                    setDraft('')
                  }}
                >
                  取消
                </TactileButton>
              </div>
            </div>
          ) : (
            <>
              <div className="learn-mem-banner__content">
                <MathText text={current.content} />
              </div>

              <div className="learn-mem-banner__actions">
                <TactileButton
                  variant="primary"
                  size="xs"
                  loading={isBusy}
                  iconLeft={<Check size={13} />}
                  onClick={() => void submitDecision(current, 'active')}
                >
                  确认记住
                </TactileButton>
                <TactileButton
                  variant="outline"
                  size="xs"
                  disabled={isBusy}
                  iconLeft={<Pencil size={12} />}
                  onClick={() => {
                    feedback.click()
                    setEditingId(current.id)
                    setDraft(current.content)
                  }}
                >
                  修改后保留
                </TactileButton>
                <TactileButton
                  variant="ghost"
                  size="xs"
                  disabled={isBusy}
                  iconLeft={<X size={13} />}
                  onClick={() => void submitDecision(current, 'rejected')}
                >
                  忽略
                </TactileButton>
              </div>
            </>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
