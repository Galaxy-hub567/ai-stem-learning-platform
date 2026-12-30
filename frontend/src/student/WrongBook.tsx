import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import { useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Compass,
  Eye,
  RotateCcw,
  Search,
  PencilLine,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import {
  NumberTicker,
  SPRING_MORPH,
  ScrollArea,
  SegmentedControl,
  TactileButton,
  type SegmentedControlOption,
} from '../design'
import { ResourceList } from '../ResourcePreview'
import { TutorTrigger } from '../TutorPanel'
import type { PersonalMemoryOut, WrongAttemptOut, WrongAttemptRequest } from '../personal/types'
import type { RemediationRequest, ResourceSummaryOut } from '../types'
import { Empty, ErrorNotice, MathText, TaskProgress, plainMathLabel, useLoad, useWorkspace } from '../ui'
import {
  ChoiceList,
  Explanation,
  SubjectFilter,
  dateLabel,
  levels,
  useInitialSubject,
} from './Practice'
import type { Question } from './Practice'
import { isSubject } from './learnDraft'
import { wrongBookTopic } from './learnQuestion'

type Entry = Pick<Question, 'stem' | 'options' | 'q_type' | 'difficulty' | 'knowledge_point'> & {
  wrong_id: number
  source_answer_id?: number | null
  original_answer?: string | null
  question_id: number
  wrong_count: number
  subject: string
  mastered: boolean
  last_wrong_at: string
  answer: string
  explanation: string
}

type ResourceItem = Pick<
  ResourceSummaryOut,
  'id' | 'title' | 'subject' | 'resource_type' | 'knowledge_tags' | 'description' | 'source_url' | 'source_origin'
>

type Book = {
  total: number
  items: Entry[]
  recommended_resources: ResourceItem[]
}

type StatusFilter = 'false' | 'true' | 'all'

interface RedoState {
  pick: string
  note: string
  revealed: boolean
  submitting?: boolean
  attemptResult?: WrongAttemptOut | null
  memoryDecision?: 'pending' | 'active' | 'rejected'
  memorySaving?: boolean
}

function createClientRequestId(wrongId: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `wrong-${wrongId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

interface RemediationState {
  taskId: string
  pending: boolean
  quizId?: number
  error: string
  count: number
}

const EMPTY_REDO: RedoState = { pick: '', note: '', revealed: false }
const EMPTY_REMEDIATION: RemediationState = { taskId: '', pending: false, error: '', count: 0 }

const SUB_META: Record<string, { label: string; numeral: string; dot: string }> = {
  math: { label: '数学', numeral: '01', dot: 'var(--indigo, #23486A)' },
  physics: { label: '物理', numeral: '02', dot: 'var(--vermilion, #B84A32)' },
  chemistry: { label: '化学', numeral: '03', dot: 'var(--emerald, #2B6E57)' },
}

const STATUS_OPTIONS: ReadonlyArray<SegmentedControlOption<StatusFilter>> = [
  { value: 'false', label: '待巩固' },
  { value: 'true', label: '已掌握' },
  { value: 'all', label: '全部' },
]

function normalizeAnswerLetter(raw: string): string {
  const trimmed = (raw ?? '').trim().toUpperCase()
  const match = /^[（(]?([A-Z])[）).．、:：]?$/.exec(trimmed)
  return match ? match[1] : trimmed
}

function formatIndexPreview(raw: string): string {
  return (raw ?? '')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, inner: string) => `$${inner.replace(/\s*\n\s*/g, ' ').trim()}$`)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, inner: string) => `$${inner.replace(/\s*\n\s*/g, ' ').trim()}$`)
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function pickRelatedResources(item: Entry, resources: ResourceItem[]): ResourceItem[] {
  if (!resources.length) return []
  const kpPlain = plainMathLabel(item.knowledge_point).toLowerCase()
  const scored = resources.map((r) => {
    let score = 0
    if (r.subject === item.subject) score += 2
    if (
      kpPlain &&
      r.knowledge_tags.some((tag) => {
        const t = plainMathLabel(tag).toLowerCase()
        return t && (kpPlain.includes(t) || t.includes(kpPlain))
      })
    ) {
      score += 4
    }
    return { resource: r, score }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, 4).map((entry) => entry.resource)
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 960px)').matches : true,
  )
  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(min-width: 960px)')
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches)
    setIsDesktop(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return isDesktop
}

function WrongBookSkeleton() {
  return (
    <div className="wrong-desk" role="status" aria-busy="true">
      <span className="sr-only">正在加载错题本…</span>
      <aside className="wrong-rail" aria-hidden="true">
        <div className="wrong-rail__controls">
          <div className="wrong-skeleton h-9 w-full rounded-[var(--radius-sm)]" />
          <div className="wrong-skeleton h-8 w-full rounded-[var(--radius-sm)]" />
          <div className="wrong-skeleton h-8 w-full rounded-[var(--radius-md)]" />
        </div>
        <div className="wrong-rail__skeleton-list">
          {Array.from({ length: 5 }, (_, idx) => (
            <div key={idx} className="wrong-index-skeleton">
              <div className="flex items-center justify-between gap-2">
                <div className="wrong-skeleton h-3 w-20" />
                <div className="wrong-skeleton h-3 w-12" />
              </div>
              <div className="wrong-skeleton h-4 w-3/4 mt-2" />
              <div className="wrong-skeleton h-3 w-full mt-1.5" />
            </div>
          ))}
        </div>
      </aside>
      <section className="wrong-stage" aria-hidden="true">
        <div className="wrong-folio">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-[var(--line)]">
            <div className="wrong-skeleton h-4 w-36" />
            <div className="wrong-skeleton h-5 w-16 rounded-full" />
          </div>
          <div className="space-y-3 py-6">
            <div className="wrong-skeleton h-5 w-11/12" />
            <div className="wrong-skeleton h-5 w-4/5" />
            <div className="wrong-skeleton h-5 w-2/3" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            {Array.from({ length: 4 }, (_, idx) => (
              <div key={idx} className="wrong-skeleton h-14 w-full rounded-[var(--radius-md)]" />
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}

export default function WrongBook({ embedded = false }: { embedded?: boolean }) {
  const { user, notify, navigate, study } = useWorkspace()
  function openReview(item: Entry, redo: RedoState) {
    if (!study || !isSubject(item.subject)) {
      notify('暂时无法核对账号或题目学科，请重新加载错题本。', 'error')
      return
    }
    try {
      // Keep both the original answer and the current redo out of the URL.
      study.wrongReview = {
        id: item.wrong_id, subject: item.subject,
        topic: wrongBookTopic(item, item.q_type === 'mcq' ? redo.pick : redo.note),
      }
      navigate('/learn?review_wrong=' + item.wrong_id)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }
  const [searchParams, setSearchParams] = useSearchParams()
  const isDesktop = useIsDesktop()

  const rawWrongParam = searchParams.get('wrong')
  const targetWrongId =
    rawWrongParam && /^[1-9]\d*$/.test(rawWrongParam.trim()) ? Number(rawWrongParam.trim()) : null

  const [subject, setSubject] = useState(useInitialSubject())
  const [status, setStatus] = useState<StatusFilter>('all')
  const [search, setSearch] = useState('')
  const [knowledge, setKnowledge] = useState('')

  const [activeId, setActiveId] = useState<number | null>(null)
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>('list')
  const [selected, setSelected] = useState<number[]>([])
  const [batchSubject, setBatchSubject] = useState('')
  const [saving, setSaving] = useState<number>()
  const [redoById, setRedoById] = useState<Record<number, RedoState>>({})
  const [reconciledById, setReconciledById] = useState<
    Record<number, { mastered: boolean; wrong_count: number }>
  >({})
  const [rem, setRem] = useState<RemediationState>(EMPTY_REMEDIATION)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const listViewportRef = useRef<HTMLDivElement | null>(null)
  const itemRowRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const mobileListScrollRef = useRef(0)
  const lastIndexRef = useRef(0)
  const remSeqRef = useRef(0)
  const attemptStartedAtRef = useRef<Map<number, number>>(new Map())
  const answerSources = useRef(new Map<number, number | null>())
  const handledDeepLinkRef = useRef<number | null>(null)
  const autoClearedDeepLinkRef = useRef<number | null>(null)

  const filtered = !!(subject || knowledge || status !== 'all')

  const clearWrongParam = useCallback(() => {
    if (searchParams.has('wrong')) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('wrong')
          return next
        },
        { replace: true },
      )
    }
  }, [searchParams, setSearchParams])

  useEffect(() => {
    if (targetWrongId === null) {
      handledDeepLinkRef.current = null
      autoClearedDeepLinkRef.current = null
    }
  }, [targetWrongId])

  useEffect(() => {
    const timer = window.setTimeout(() => setKnowledge(search.trim()), 280)
    return () => clearTimeout(timer)
  }, [search])

  const {
    data,
    loading,
    error: loadError,
    reload,
  } = useLoad(
    async () =>
      (
        await api.get<Book>('/api/wrong-questions/my', {
          params: {
            subject: subject || undefined,
            knowledge_point: knowledge || undefined,
            mastered: status === 'all' ? undefined : status === 'true',
          },
        })
      ).data,
    [subject, status, knowledge, user.province_code],
  )

  useEffect(() => {
    setReconciledById({})
    const changed = new Set<number>()
    for (const item of data?.items ?? []) {
      const id = item.wrong_id
      const source = item.source_answer_id ?? null
      if (answerSources.current.has(id) && answerSources.current.get(id) !== source) {
        changed.add(id)
        attemptStartedAtRef.current.delete(id)
      }
      answerSources.current.set(id, source)
    }
    if (changed.size) {
      setRedoById(prev => {
        const next = { ...prev }
        for (const id of changed) delete next[id]
        return next
      })
      setSelected(prev => prev.filter(id => !changed.has(id)))
    }
  }, [data])

  const items = useMemo(
    () =>
      (data?.items ?? []).map((it) => {
        const patch = reconciledById[it.wrong_id]
        return patch ? { ...it, mastered: patch.mastered, wrong_count: patch.wrong_count } : it
      }),
    [data?.items, reconciledById],
  )

  // Scroll ONLY the left index viewport when stepping via J/K or deep-linking — never jumps window scroll!
  const scrollIndexRowIntoView = useCallback((wrongId: number) => {
    const viewport = listViewportRef.current
    const row = itemRowRefs.current.get(wrongId)
    if (!viewport || !row) return
    const vRect = viewport.getBoundingClientRect()
    const rRect = row.getBoundingClientRect()
    const pad = 10
    if (rRect.top < vRect.top + pad) {
      viewport.scrollTop -= vRect.top + pad - rRect.top
    } else if (rRect.bottom > vRect.bottom - pad) {
      viewport.scrollTop += rRect.bottom - (vRect.bottom - pad)
    }
  }, [])

  // Keep activeId valid whenever the filtered list changes, prioritizing exact `?wrong=<id>` deep-links
  useEffect(() => {
    if (
      targetWrongId !== null &&
      handledDeepLinkRef.current !== targetWrongId &&
      data !== undefined
    ) {
      const deepIdx = items.findIndex((it) => it.wrong_id === targetWrongId)
      if (deepIdx >= 0) {
        handledDeepLinkRef.current = targetWrongId
        lastIndexRef.current = deepIdx
        setActiveId(targetWrongId)
        if (!isDesktop) {
          setMobilePane('detail')
          window.scrollTo({ top: 0, behavior: 'instant' })
        } else {
          window.requestAnimationFrame(() => scrollIndexRowIntoView(targetWrongId))
        }
        return
      }
      if (filtered && autoClearedDeepLinkRef.current !== targetWrongId) {
        autoClearedDeepLinkRef.current = targetWrongId
        setSubject('')
        setStatus('all')
        setSearch('')
        setKnowledge('')
        return
      }
    }

    if (!items.length) {
      setActiveId(null)
      setMobilePane('list')
      return
    }
    const existingIdx = activeId !== null ? items.findIndex((it) => it.wrong_id === activeId) : -1
    if (existingIdx >= 0) {
      lastIndexRef.current = existingIdx
      return
    }
    const fallbackIdx = Math.min(lastIndexRef.current, items.length - 1)
    const fallback = items[Math.max(0, fallbackIdx)]
    if (fallback) {
      setActiveId(fallback.wrong_id)
      lastIndexRef.current = Math.max(0, fallbackIdx)
    }
  }, [data, items, activeId, targetWrongId, filtered, isDesktop, scrollIndexRowIntoView])

  const activeIndex = useMemo(() => {
    if (!items.length) return -1
    if (activeId !== null) {
      const idx = items.findIndex((it) => it.wrong_id === activeId)
      if (idx >= 0) return idx
    }
    if (targetWrongId !== null) {
      const deepIdx = items.findIndex((it) => it.wrong_id === targetWrongId)
      if (deepIdx >= 0) return deepIdx
    }
    return 0
  }, [items, activeId, targetWrongId])

  const activeItem = activeIndex >= 0 ? items[activeIndex] : null
  const activeRedo = activeItem ? (redoById[activeItem.wrong_id] ?? EMPTY_REDO) : EMPTY_REDO
  const normalizedAnswer = activeItem ? normalizeAnswerLetter(activeItem.answer) : ''
  const isMcq = !!activeItem && activeItem.q_type === 'mcq' && activeItem.options.length > 0

  // Start elapsed timer whenever student opens or switches to an unrevealed wrong question
  useEffect(() => {
    if (!activeItem) return
    if (!redoById[activeItem.wrong_id]?.revealed) {
      attemptStartedAtRef.current.set(activeItem.wrong_id, Date.now())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeItem?.wrong_id])

  const relatedResources = useMemo(() => {
    if (!activeItem || !data?.recommended_resources?.length) return []
    return pickRelatedResources(activeItem, data.recommended_resources)
  }, [activeItem, data?.recommended_resources])

  const selectItem = useCallback(
    (wrongId: number, openDetailOnMobile = false) => {
      const idx = items.findIndex((it) => it.wrong_id === wrongId)
      if (idx >= 0) lastIndexRef.current = idx
      setActiveId(wrongId)
      if (targetWrongId !== null && wrongId !== targetWrongId) {
        clearWrongParam()
      }
      if (!isDesktop && openDetailOnMobile) {
        mobileListScrollRef.current = window.scrollY
        setMobilePane('detail')
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
    },
    [items, isDesktop, targetWrongId, clearWrongParam],
  )

  const backToMobileList = useCallback(() => {
    setMobilePane('list')
    const savedY = mobileListScrollRef.current
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'instant' })
      })
    })
  }, [])

  const stepActive = useCallback(
    (delta: -1 | 1) => {
      if (!items.length) return
      const nextIdx = Math.max(0, Math.min(items.length - 1, activeIndex + delta))
      if (nextIdx === activeIndex) return
      const next = items[nextIdx]
      if (!next) return
      lastIndexRef.current = nextIdx
      setActiveId(next.wrong_id)
      if (targetWrongId !== null && next.wrong_id !== targetWrongId) {
        clearWrongParam()
      }
      window.requestAnimationFrame(() => scrollIndexRowIntoView(next.wrong_id))
    },
    [items, activeIndex, targetWrongId, clearWrongParam, scrollIndexRowIntoView],
  )

  const toggleSelectId = useCallback(
    (wrongId: number) => {
      if (rem.pending) return
      const entry = items.find(item => item.wrong_id === wrongId)
      if (!entry) return
      if (selected.length && !selected.includes(wrongId) && batchSubject !== entry.subject) {
        notify('一份巩固卷只能选同一学科。请先生成或清空已选题目。', 'error')
        return
      }
      if (!selected.length) setBatchSubject(entry.subject)
      setSelected((prev) => {
        if (prev.includes(wrongId)) {
          return prev.filter((id) => id !== wrongId)
        }
        if (prev.length >= 10) {
          notify('单次最多勾选 10 道错题生成变式', 'error')
          return prev
        }
        return [...prev, wrongId]
      })
    },
    [rem.pending, notify, selected.length, batchSubject, items],
  )

  const updateRedo = useCallback((wrongId: number, patch: Partial<RedoState>) => {
    setRedoById((prev) => ({
      ...prev,
      [wrongId]: { ...(prev[wrongId] ?? EMPTY_REDO), ...patch },
    }))
  }, [])

  const submitMcqCheck = useCallback(
    async (item: Entry) => {
      const current = redoById[item.wrong_id] ?? EMPTY_REDO
      if (!current.pick || current.revealed || current.submitting) return
      const targetAnswer = normalizeAnswerLetter(item.answer)
      const isCorrect = current.pick === targetAnswer
      const startedAt = attemptStartedAtRef.current.get(item.wrong_id)
      const elapsedSeconds = startedAt
        ? Math.max(1, Math.min(3600, Math.round((Date.now() - startedAt) / 1000)))
        : 1
      const payload: WrongAttemptRequest = {
        source_answer_id: item.source_answer_id,
        selected_answer: current.pick,
        is_correct: isCorrect,
        elapsed_seconds: elapsedSeconds,
        revealed_before_submit: false,
        client_request_id: createClientRequestId(item.wrong_id),
      }
      updateRedo(item.wrong_id, {
        revealed: true,
        submitting: true,
        attemptResult: null,
        memoryDecision: 'pending',
        memorySaving: false,
      })
      try {
        const { data: res } = await api.post<WrongAttemptOut>(
          `/api/wrong-questions/${item.wrong_id}/attempts`,
          payload,
        )
        if (answerSources.current.get(item.wrong_id) !== (item.source_answer_id ?? null)) return
        updateRedo(item.wrong_id, {
          submitting: false,
          attemptResult: res,
          memoryDecision: res.memory_candidate ? 'pending' : undefined,
        })
        if (!res.is_correct || res.mastered !== item.mastered) {
          setReconciledById((prev) => ({
            ...prev,
            [item.wrong_id]: {
              mastered: res.mastered,
              wrong_count: !res.is_correct ? item.wrong_count + 1 : item.wrong_count,
            },
          }))
          if (item.mastered && !res.mastered) {
            notify('重做有误，已自动移回待巩固并计入错题次数')
          }
          reload()
        }
      } catch (e) {
        if (answerSources.current.get(item.wrong_id) !== (item.source_answer_id ?? null)) return
        if (isAxiosError(e) && e.response?.status === 409) {
          setRedoById(prev => {
            const next = { ...prev }
            delete next[item.wrong_id]
            return next
          })
          reload()
        } else {
          updateRedo(item.wrong_id, { submitting: false })
        }
        notify(errorMessage(e), 'error')
      }
    },
    [redoById, updateRedo, notify, reload],
  )

  const decideMemoryCandidate = useCallback(
    async (wrongId: number, candidate: PersonalMemoryOut, nextStatus: 'active' | 'rejected') => {
      updateRedo(wrongId, { memorySaving: true })
      try {
        await api.patch(`/api/personal/memories/${encodeURIComponent(candidate.id)}`, {
          status: nextStatus,
        })
        updateRedo(wrongId, { memorySaving: false, memoryDecision: nextStatus })
        notify(nextStatus === 'active' ? '已记入长期学习记忆' : '已忽略该条学习记忆候选')
      } catch (e) {
        updateRedo(wrongId, { memorySaving: false })
        notify(errorMessage(e), 'error')
      }
    },
    [updateRedo, notify],
  )

  async function toggleMastered(item: Entry) {
    setSaving(item.wrong_id)
    try {
      await api.patch('/api/wrong-questions/' + item.wrong_id + '/mastered', { mastered: !item.mastered })
      notify(item.mastered ? '已移回待巩固' : '已标记掌握')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setSaving(undefined)
    }
  }

  async function remediate() {
    if (!selected.length || rem.pending) return
    const idsSnapshot = [...selected]
    const seq = ++remSeqRef.current
    setRem({ taskId: '', pending: true, quizId: undefined, error: '', count: idsSnapshot.length })
    try {
      const body: RemediationRequest = { wrong_question_ids: idsSnapshot, province_code: user.province_code }
      const { data: res } = await api.post<{ task_id: string }>('/api/wrong-questions/remediate', body)
      // Tracked strictly by request sequence / task_id — completely independent of filter or selection changes
      if (remSeqRef.current === seq) {
        setRem((prev) => ({ ...prev, taskId: res.task_id, pending: true, error: '' }))
      }
    } catch (e) {
      if (remSeqRef.current !== seq) return
      setRem((prev) => ({ ...prev, pending: false, error: errorMessage(e) }))
    }
  }

  // IME-safe keyboard flow: J/K step active item without scrolling page, X toggles selection, 1-4 / A-D picks MCQ option
  // Uses capture phase on document so 1-4 works cleanly inside MyStudyHub while WrongBook is visible.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const root = rootRef.current
      if (!root || root.closest('[hidden]') !== null) return
      if (!items.length) return

      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable ||
        target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')
      ) {
        return
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"], .orrery-select-popup')) {
        return
      }

      const key = e.key
      if (key === 'j' || key === 'J') {
        e.preventDefault()
        stepActive(1)
        return
      }
      if (key === 'k' || key === 'K') {
        e.preventDefault()
        stepActive(-1)
        return
      }
      if ((key === 'x' || key === 'X') && activeItem) {
        e.preventDefault()
        toggleSelectId(activeItem.wrong_id)
        return
      }

      if (activeItem && isMcq && !activeRedo.revealed && (isDesktop || mobilePane === 'detail')) {
        let optionIdx = -1
        if (key >= '1' && key <= '4') {
          optionIdx = Number(key) - 1
        } else if (/^[a-dA-D]$/.test(key)) {
          optionIdx = key.toUpperCase().charCodeAt(0) - 65
        }
        if (optionIdx >= 0 && optionIdx < activeItem.options.length) {
          e.preventDefault()
          updateRedo(activeItem.wrong_id, { pick: String.fromCharCode(65 + optionIdx) })
        }
      }
    }

    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [items.length, activeItem, activeRedo.revealed, isMcq, isDesktop, mobilePane, stepActive, toggleSelectId, updateRedo])

  const showBatchStrip = selected.length > 0 || !!(rem.taskId || rem.pending || rem.quizId || rem.error)
  const activeMeta = activeItem ? (SUB_META[activeItem.subject] ?? SUB_META.math) : null
  const activeChecked = activeItem ? selected.includes(activeItem.wrong_id) : false
  const redoIsRight = isMcq && activeRedo.revealed && !!activeRedo.pick && activeRedo.pick === normalizedAnswer
  const redoIsWrong = isMcq && activeRedo.revealed && !!activeRedo.pick && activeRedo.pick !== normalizedAnswer
  const activeAttempt = activeRedo.attemptResult ?? null
  const suggestMastered = Boolean(activeAttempt?.suggest_mastered && activeItem && !activeItem.mastered)
  const memoryCandidate = activeAttempt?.memory_candidate ?? null
  const frequent = useMemo(() => {
    const pending = items.filter(item => !item.mastered).sort((a, b) => b.wrong_count - a.wrong_count)
    return pending.filter(item => item.subject === pending[0].subject).slice(0, 5)
  }, [items])

  function clearFilters() {
    setSubject('')
    setStatus('all')
    setSearch('')
    setKnowledge('')
  }

  const batchStrip = showBatchStrip ? (
    <motion.div
      key="wrong-batch-strip"
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.16 }}
      className="wrong-batch"
      role="region"
      aria-label="错题变式批量操作"
    >
      {rem.taskId && (
        <TaskProgress
          id={rem.taskId}
          onFailure={(failed) =>
            setRem((prev) => ({
              ...prev,
              taskId: '',
              pending: false,
              error: failed.error_msg || '变式巩固题生成失败，请重新尝试。',
            }))
          }
          onSuccess={(result) => {
            const id = Number(result.result?.quiz_id)
            if (id) {
              setRem((prev) => ({ ...prev, pending: false, quizId: id, error: '' }))
            } else {
              setRem((prev) => ({
                ...prev,
                taskId: '',
                pending: false,
                error: '未获取到巩固试卷编号，请重新生成。',
              }))
            }
          }}
        />
      )}
      {rem.error && <ErrorNotice error={rem.error} />}
      {rem.quizId ? (
        <div className="wrong-batch__row">
          <span className="wrong-batch__label text-[var(--emerald)]">
            <CircleCheck size={14} />
            变式巩固卷已就绪
          </span>
          <div className="wrong-batch__actions">
            <TactileButton
              variant="ghost"
              size="xs"
              onClick={() => {
                remSeqRef.current += 1
                setRem(EMPTY_REMEDIATION)
              }}
            >
              关闭
            </TactileButton>
            <TactileButton
              variant="primary"
              size="xs"
              iconRight={<ArrowRight size={13} />}
              onClick={() => navigate('/exams/take/' + rem.quizId + '?mode=remediation')}
            >
              进入测验
            </TactileButton>
          </div>
        </div>
      ) : rem.pending ? (
        <div className="wrong-batch__row">
          <span className="wrong-batch__label">
            <PencilLine size={13.5} className="text-[var(--indigo)]" />
            正在为 {rem.count || selected.length} 题生成变式…
          </span>
          {rem.taskId && (
            <TactileButton
              variant="ghost"
              size="xs"
              onClick={() => {
                remSeqRef.current += 1
                setRem(EMPTY_REMEDIATION)
                setSelected([])
                notify('已转入后台生成，可在任务中心进入巩固测验。')
              }}
            >
              转到后台
            </TactileButton>
          )}
        </div>
      ) : (
        <div className="wrong-batch__row">
          <span className="wrong-batch__label tabular-nums">
            {SUB_META[batchSubject]?.label}已选{' '}
            <strong className="font-mono text-[var(--indigo)]">
              <NumberTicker value={selected.length} />
            </strong>
            /10
            {selected.some(id => !items.some(item => item.wrong_id === id)) && '（含筛选外）'}
          </span>
          <div className="wrong-batch__actions">
            <TactileButton
              variant="primary"
              size="xs"
              iconLeft={<PencilLine size={12.5} />}
              disabled={!selected.length || loading || !!loadError}
              onClick={() => void remediate()}
            >
              生成变式
            </TactileButton>
            <TactileButton
              variant="ghost"
              size="xs"
              onClick={() => {
                setSelected([])
                if (rem.error || (!rem.pending && rem.taskId)) setRem(EMPTY_REMEDIATION)
              }}
            >
              清空
            </TactileButton>
          </div>
        </div>
      )}
    </motion.div>
  ) : null

  return (
    <div ref={rootRef} className="wrong-root">
      {/* Calm Editorial Header */}
      <header className="wrong-header">
        <div className="space-y-1">
          <div className="orrery-section-num">02 / 订正</div>
          {embedded ? (
            <h2
              className="m-0 text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              错题重做台
            </h2>
          ) : (
            <h1
              className="m-0 text-[24px] sm:text-[27px] font-semibold tracking-[-0.02em] text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              错题本与巩固
            </h1>
          )}
          <p className="m-0 text-[13.5px] text-[var(--muted)]">
            先重做，再核对解析。勾选同科错题，还能生成一份巩固卷。
          </p>
        </div>
        {data && (
          <div className="wrong-header__count font-mono tabular-nums">
            当前列表 <strong className="text-[var(--ink)]">{data.total}</strong> 道
          </div>
        )}
      </header>

      {loadError && <ErrorNotice error={loadError} retry={reload} />}

      {loading && !data ? (
        <WrongBookSkeleton />
      ) : data && data.total === 0 ? (
        <div className="space-y-4">
          {/* Keep filters accessible when empty so student can switch right back */}
          <div className="wrong-empty-filters">
            <label className="wrong-search">
              <Search size={14} className="wrong-search__icon" />
              <input
                type="search"
                aria-label="搜索知识点"
                placeholder="搜索知识点…"
                value={search}
                className="wrong-search__input"
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  className="wrong-search__clear"
                  aria-label="清空搜索"
                  onClick={() => setSearch('')}
                >
                  <X size={13} />
                </button>
              )}
            </label>
            <SubjectFilter value={subject} onChange={setSubject} size="sm" />
            <SegmentedControl
              options={STATUS_OPTIONS}
              value={status}
              onChange={setStatus}
              size="xs"
              tone="paper"
              layoutId="orrery-wrongbook-status-empty"
              ariaLabel="掌握情况"
            />
            {filtered && (
              <TactileButton variant="ghost" size="xs" onClick={clearFilters}>
                清除筛选
              </TactileButton>
            )}
          </div>

          <AnimatePresence initial={false}>{batchStrip}</AnimatePresence>

          <section className="wrong-empty-folio">
            <Empty
              motif="lens" title={filtered ? '没有符合筛选条件的错题' : '还没有错题'}
              description={
                filtered
                  ? '试试切换学科、状态或清除搜索词。'
                  : '完成在线测验或自适应练习后，答错的题目会自动收录到这里。'
              }
            />
            <div className="flex items-center justify-center gap-2.5 pt-2">
              {filtered ? (
                <TactileButton variant="outline" size="sm" onClick={clearFilters}>
                  查看全部错题
                </TactileButton>
              ) : (
                <TactileButton
                  variant="primary"
                  size="sm"
                  iconRight={<ArrowRight size={14} />}
                  onClick={() => navigate('/exams')}
                >
                  去测验
                </TactileButton>
              )}
            </div>
          </section>
        </div>
      ) : data ? (
        <div className="wrong-desk">
          {/* Left Index Column (Desktop always visible; Mobile visible when mobilePane === 'list') */}
          {(isDesktop || mobilePane === 'list') && (
            <aside className="wrong-rail" aria-label="错题目录">
              <div className="wrong-rail__controls">
                <label className="wrong-search">
                  <Search size={14} className="wrong-search__icon" />
                  <input
                    type="search"
                    aria-label="搜索知识点"
                    placeholder="搜索知识点…"
                    value={search}
                    className="wrong-search__input"
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {search && (
                    <button
                      type="button"
                      className="wrong-search__clear"
                      aria-label="清空搜索"
                      onClick={() => setSearch('')}
                    >
                      <X size={13} />
                    </button>
                  )}
                </label>

                <div className="wrong-rail__filter-row">
                  <SubjectFilter
                    value={subject}
                    onChange={setSubject}
                    size="sm"
                    className="wrong-rail__subject"
                  />
                  {filtered && (
                    <button
                      type="button"
                      className="wrong-rail__reset"
                      onClick={clearFilters}
                    >
                      重置
                    </button>
                  )}
                </div>

                <SegmentedControl
                  options={STATUS_OPTIONS}
                  value={status}
                  onChange={setStatus}
                  size="xs"
                  tone="paper"
                  fullWidth
                  layoutId="orrery-wrongbook-status"
                  ariaLabel="掌握情况"
                />

                {!showBatchStrip && frequent.length > 0 && (
                  <button className="study-link" type="button" disabled={loading || !!loadError}
                    onClick={() => {
                      setBatchSubject(frequent[0].subject)
                      setSelected(frequent.map(item => item.wrong_id))
                      selectItem(frequent[0].wrong_id)
                      window.requestAnimationFrame(() => scrollIndexRowIntoView(frequent[0].wrong_id))
                    }}>
                    勾选易错题 · {SUB_META[frequent[0].subject]?.label} {frequent.length} 道
                  </button>
                )}
                <AnimatePresence initial={false}>{batchStrip}</AnimatePresence>
              </div>

              <ScrollArea
                ref={listViewportRef}
                className="wrong-rail__scroll"
                ariaLabel="错题列表"
                role="list"
              >
                <div className="wrong-index-list">
                  {items.map((item, idx) => {
                    const id = item.wrong_id
                    const isActive = activeItem?.wrong_id === id
                    const isChecked = selected.includes(id)
                    const sm = SUB_META[item.subject] ?? SUB_META.math
                    const itemRedo = redoById[id]
                    const itemNormalized = normalizeAnswerLetter(item.answer)
                    const sessionDone =
                      Boolean(itemRedo?.attemptResult?.is_correct) ||
                      (Boolean(itemRedo?.revealed) &&
                        item.q_type === 'mcq' &&
                        Boolean(itemRedo?.pick) &&
                        itemRedo?.pick === itemNormalized)

                    return (
                      <div
                        key={id}
                        role="listitem"
                        ref={(el) => {
                          if (el) itemRowRefs.current.set(id, el)
                          else itemRowRefs.current.delete(id)
                        }}
                        className={
                          'wrong-index-row' +
                          (isActive ? ' is-active' : '') +
                          (isChecked ? ' is-checked' : '')
                        }
                      >
                        <label
                          className="wrong-index-row__check"
                          title={isChecked ? '取消勾选变式 (X)' : '勾选生成变式 (X)'}
                        >
                          <input
                            type="checkbox"
                            aria-label={'选择第 ' + (idx + 1) + ' 道错题'}
                            checked={isChecked}
                            disabled={rem.pending || (!isChecked && selected.length >= 10)}
                            onChange={() => toggleSelectId(id)}
                          />
                        </label>

                        <button
                          type="button"
                          className="wrong-index-row__body"
                          aria-current={isActive ? 'true' : undefined}
                          onClick={() => selectItem(id, true)}
                        >
                          <div className="wrong-index-row__meta">
                            <span className="wrong-index-row__sub">
                              <span
                                aria-hidden="true"
                                className="wrong-index-row__dot"
                                style={{ backgroundColor: sm.dot }}
                              />
                              <span>{sm.label}</span>
                              {levels[item.difficulty] && (
                                <span className="wrong-index-row__diff">· {levels[item.difficulty]}</span>
                              )}
                            </span>

                            <span
                              className={
                                'wrong-index-row__status font-mono tabular-nums ' +
                                (item.mastered ? 'is-mastered' : 'is-pending')
                              }
                            >
                              {item.mastered ? (
                                <>
                                  <CircleCheck size={11.5} />
                                  已掌握
                                </>
                              ) : (
                                <>
                                  {sessionDone && <Check size={11} className="text-[var(--emerald)]" />}
                                  错 {item.wrong_count} 次
                                </>
                              )}
                            </span>
                          </div>

                          <div className="wrong-index-row__kp">
                            <MathText text={formatIndexPreview(item.knowledge_point)} />
                          </div>

                          <div className="wrong-index-row__stem">
                            <MathText text={formatIndexPreview(item.stem)} />
                          </div>
                        </button>
                      </div>
                    )
                  })}
                </div>
              </ScrollArea>
            </aside>
          )}

          {/* Right Focused Redo Folio (Desktop always visible; Mobile visible when mobilePane === 'detail') */}
          {(isDesktop || mobilePane === 'detail') && activeItem && activeMeta && (
            <section className="wrong-stage" aria-label="错题重做区">
              {!isDesktop && (
                <div className="wrong-mobile-bar">
                  <TactileButton
                    variant="ghost"
                    size="sm"
                    iconLeft={<ArrowLeft size={15} />}
                    onClick={backToMobileList}
                  >
                    返回列表
                  </TactileButton>
                  <span className="font-mono text-caption text-[var(--muted)] tabular-nums">
                    {activeIndex + 1} / {items.length}
                  </span>
                </div>
              )}

              <motion.article
                key={activeItem.wrong_id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                className="wrong-folio"
              >
                {/* Folio Header */}
                <div className="wrong-folio__head">
                  <div className="wrong-folio__crumbs">
                    <span className="orrery-section-num">
                      {activeMeta.numeral} · {activeMeta.label}
                    </span>
                    {levels[activeItem.difficulty] && (
                      <span className="wrong-folio__diff">{levels[activeItem.difficulty]}</span>
                    )}
                    <span className="wrong-folio__kp">
                      <MathText text={activeItem.knowledge_point} />
                    </span>
                  </div>

                  <div className="wrong-folio__head-right">
                    <span className="font-mono text-caption text-[var(--muted)] tabular-nums">
                      {activeIndex + 1} / {items.length}
                    </span>
                    <span className={activeItem.mastered ? 'badge teal' : 'badge rose'}>
                      {activeItem.mastered ? (
                        <>
                          <CircleCheck size={13} />
                          已掌握
                        </>
                      ) : (
                        `错 ${activeItem.wrong_count} 次`
                      )}
                    </span>
                    <TactileButton
                      variant={activeChecked ? 'subtle' : 'ghost'}
                      size="xs"
                      active={activeChecked}
                      disabled={rem.pending || (!activeChecked && selected.length >= 10)}
                      onClick={() => toggleSelectId(activeItem.wrong_id)}
                      title="勾选加入变式练习 (快捷键 X)"
                    >
                      <span>{activeChecked ? '已选变式' : '选入变式'}</span>
                      {isDesktop && <kbd className="orrery-kbd">X</kbd>}
                    </TactileButton>
                  </div>
                </div>

                {/* Question Stem */}
                <div className="wrong-folio__body">
                  <MathText text={activeItem.stem} className="stem wrong-folio__stem" />

                  {/* Interactive Redo Stage */}
                  {isMcq ? (
                    <div className="wrong-folio__redo">
                      <ChoiceList
                        options={activeItem.options}
                        value={activeRedo.pick}
                        correct={activeRedo.revealed ? normalizedAnswer : undefined}
                        onChange={
                          activeRedo.revealed
                            ? undefined
                            : (letter) => updateRedo(activeItem.wrong_id, { pick: letter })
                        }
                      />

                      {!activeRedo.revealed ? (
                        <div className="wrong-folio__check-row">
                          <TactileButton
                            variant="primary"
                            size="md"
                            sound="thunk"
                            loading={activeRedo.submitting}
                            disabled={!activeRedo.pick || activeRedo.submitting}
                            onClick={() => void submitMcqCheck(activeItem)}
                          >
                            核对答案
                          </TactileButton>
                          <TactileButton
                            variant="ghost"
                            size="sm"
                            iconLeft={<Eye size={14} />}
                            onClick={() =>
                              updateRedo(activeItem.wrong_id, {
                                pick: '',
                                revealed: true,
                                submitting: false,
                                attemptResult: null,
                              })
                            }
                          >
                            直接看解析
                          </TactileButton>
                          {!activeRedo.pick && isDesktop && (
                            <span className="wrong-folio__hint">点选选项或按 1–4 键作答</span>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div
                            className={
                              'wrong-verdict ' +
                              (redoIsRight
                                ? 'wrong-verdict--right'
                                : redoIsWrong
                                  ? 'wrong-verdict--wrong'
                                  : 'wrong-verdict--neutral')
                            }
                          >
                            <div className="wrong-verdict__copy !items-start">
                              {redoIsRight ? (
                                <CircleCheck size={17} className="shrink-0 mt-0.5" />
                              ) : redoIsWrong ? (
                                <CircleX size={17} className="shrink-0 mt-0.5" />
                              ) : (
                                <Eye size={16} className="shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0 space-y-0.5">
                                <div>
                                  {redoIsRight ? (
                                    <span>
                                      重做命中参考答案（{normalizedAnswer}），这道题的思路稳住了。
                                    </span>
                                  ) : redoIsWrong ? (
                                    <span>
                                      本次选择了 <strong>{activeRedo.pick}</strong>，参考答案为{' '}
                                      <strong>{normalizedAnswer}</strong>，对照下方解析找出分叉点。
                                    </span>
                                  ) : (
                                    <span>已展开参考答案与解析（直接查看不计入有效重做）。</span>
                                  )}
                                </div>
                                {activeRedo.submitting ? (
                                  <div className="text-caption opacity-75">正在记录有效重做…</div>
                                ) : activeAttempt ? (
                                  <div className="text-caption opacity-90 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <span>
                                      有效重做 {activeAttempt.valid_attempt_count} 次 · 命中{' '}
                                      {activeAttempt.recent_correct_count} 次
                                    </span>
                                    {suggestMastered && (
                                      <span className="font-sans font-semibold text-[var(--emerald,#2B6E57)]">
                                        · 已达掌握建议，可标记已掌握
                                      </span>
                                    )}
                                  </div>
                                ) : null}
                              </div>
                            </div>
                            <div className="wrong-verdict__actions">
                              {(redoIsRight || suggestMastered) && !activeItem.mastered && (
                                <TactileButton
                                  variant="primary"
                                  size="xs"
                                  loading={saving === activeItem.wrong_id}
                                  disabled={saving !== undefined}
                                  iconLeft={suggestMastered ? <PencilLine size={13} /> : <Check size={13} />}
                                  style={
                                    suggestMastered
                                      ? {
                                          backgroundColor: 'var(--emerald, #2B6E57)',
                                          borderColor: 'var(--emerald, #2B6E57)',
                                          color: 'var(--on-emerald, #FCF9F2)',
                                          boxShadow: '0 0 0 3px var(--emerald-soft)',
                                        }
                                      : undefined
                                  }
                                  onClick={() => void toggleMastered(activeItem)}
                                >
                                  标记已掌握
                                </TactileButton>
                              )}
                              <TactileButton
                                variant="ghost"
                                size="xs"
                                iconLeft={<RotateCcw size={12.5} />}
                                onClick={() => {
                                  attemptStartedAtRef.current.set(activeItem.wrong_id, Date.now())
                                  updateRedo(activeItem.wrong_id, EMPTY_REDO)
                                }}
                              >
                                再做一遍
                              </TactileButton>
                            </div>
                          </div>

                          {memoryCandidate && activeRedo.memoryDecision !== 'rejected' && (
                            <div
                              role="status"
                              className={
                                activeRedo.memoryDecision === 'active'
                                  ? 'flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md,10px)] border border-[color-mix(in_srgb,var(--emerald,#2B6E57)_34%,var(--line,#DFD7C5))] bg-[var(--emerald-soft)] px-3.5 py-2 text-caption text-[var(--emerald,#2B6E57)]'
                                  : 'flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius-md,10px)] border border-[color-mix(in_srgb,var(--brass,#B67822)_44%,var(--line,#DFD7C5))] bg-[var(--brass-soft,rgba(182,120,34,0.11))] px-3.5 py-2.5 text-[13px] text-[var(--ink,#1B1A17)]'
                              }
                            >
                              {activeRedo.memoryDecision === 'active' ? (
                                <div className="inline-flex items-center gap-1.5 min-w-0">
                                  <CircleCheck size={14} className="shrink-0" />
                                  <span>
                                    已记入学习记忆：
                                    <MathText text={memoryCandidate.content} />
                                  </span>
                                </div>
                              ) : (
                                <>
                                  <div className="min-w-0 flex-1 leading-relaxed">
                                    <span className="font-semibold text-[var(--brass,#B67822)]">
                                      提炼出一条学习记忆候选：
                                    </span>
                                    <MathText text={memoryCandidate.content} />
                                  </div>
                                  <div className="inline-flex items-center gap-1.5 shrink-0">
                                    <TactileButton
                                      variant="primary"
                                      size="xs"
                                      loading={activeRedo.memorySaving}
                                      disabled={activeRedo.memorySaving}
                                      iconLeft={<Check size={12.5} />}
                                      onClick={() =>
                                        void decideMemoryCandidate(
                                          activeItem.wrong_id,
                                          memoryCandidate,
                                          'active',
                                        )
                                      }
                                    >
                                      确认记住
                                    </TactileButton>
                                    <TactileButton
                                      variant="ghost"
                                      size="xs"
                                      disabled={activeRedo.memorySaving}
                                      onClick={() =>
                                        void decideMemoryCandidate(
                                          activeItem.wrong_id,
                                          memoryCandidate,
                                          'rejected',
                                        )
                                      }
                                    >
                                      忽略
                                    </TactileButton>
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="wrong-folio__redo">
                      {!activeRedo.revealed ? (
                        <>
                          <textarea
                            rows={3}
                            aria-label="写下重做思路或答案"
                            placeholder="先写下你的解题关键步骤或最终结果（可选），再核对标准解析…"
                            value={activeRedo.note}
                            onChange={(e) => updateRedo(activeItem.wrong_id, { note: e.target.value })}
                            className="field w-full text-[14.5px] leading-relaxed"
                          />
                          <div className="wrong-folio__check-row">
                            <TactileButton
                              variant="primary"
                              size="md"
                              sound="thunk"
                              onClick={() => updateRedo(activeItem.wrong_id, { revealed: true })}
                            >
                              核对答案
                            </TactileButton>
                          </div>
                        </>
                      ) : (
                        <div className="wrong-verdict wrong-verdict--neutral">
                          <div className="wrong-verdict__copy">
                            <Eye size={16} className="shrink-0" />
                            <span>已展开参考答案与解题分析，对照检验你的推导步骤。</span>
                          </div>
                          <TactileButton
                            variant="ghost"
                            size="xs"
                            iconLeft={<RotateCcw size={12.5} />}
                            onClick={() => updateRedo(activeItem.wrong_id, EMPTY_REDO)}
                          >
                            重新作答
                          </TactileButton>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Revealed Explanation & Recommended Resources */}
                  <AnimatePresence initial={false}>
                    {activeRedo.revealed && (
                      <motion.div
                        key="folio-reveal"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={SPRING_MORPH}
                        className="wrong-folio__reveal"
                      >
                        {activeItem.original_answer != null && (
                          <div className="text-caption break-words">
                            上次错答 · <MathText text={activeItem.original_answer || '未作答'} />
                          </div>
                        )}
                        <Explanation
                          answer={activeItem.answer}
                          explanation={activeItem.explanation}
                          response={
                            !isMcq && activeRedo.note.trim() ? activeRedo.note.trim() : undefined
                          }
                        />

                        {relatedResources.length > 0 && (
                          <section className="wrong-folio__resources">
                            <h3 className="wrong-folio__resources-title">
                              <BookOpen size={15} />
                              <span>薄弱知识点推荐资料</span>
                            </h3>
                            <ResourceList items={relatedResources} />
                          </section>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Folio Footer */}
                <footer className="wrong-folio__foot">
                  <div className="wrong-folio__actions">
                    <TactileButton
                      variant="outline"
                      size="sm"
                      iconLeft={<Compass size={14} />}
                      onClick={() => openReview(activeItem, activeRedo)}
                    >
                      带着这道错题追问
                    </TactileButton>
                    <TutorTrigger
                      questionId={activeItem.question_id}
                      stem={activeItem.stem}
                      knowledgePoint={activeItem.knowledge_point}
                      wrongAnswer={redoIsWrong ? activeRedo.pick : undefined}
                    />
                    <TactileButton
                      variant={
                        activeItem.mastered
                          ? 'outline'
                          : suggestMastered
                            ? 'primary'
                            : 'subtle'
                      }
                      size="sm"
                      loading={saving === activeItem.wrong_id}
                      disabled={saving !== undefined}
                      iconLeft={
                        activeItem.mastered ? (
                          <RotateCcw size={14} />
                        ) : suggestMastered ? (
                          <PencilLine size={14} />
                        ) : (
                          <Check size={14} />
                        )
                      }
                      style={
                        suggestMastered
                          ? {
                              backgroundColor: 'var(--emerald, #2B6E57)',
                              borderColor: 'var(--emerald, #2B6E57)',
                              color: 'var(--on-emerald, #FCF9F2)',
                            }
                          : undefined
                      }
                      onClick={() => void toggleMastered(activeItem)}
                    >
                      {activeItem.mastered ? '移回待巩固' : '标记已掌握'}
                    </TactileButton>
                  </div>

                  <div className="wrong-folio__subfoot">
                    <span className="text-caption text-[var(--muted)]">
                      {activeItem.mastered && `曾错 ${activeItem.wrong_count} 次 · `}最近错答{' '}
                      {dateLabel(activeItem.last_wrong_at)}
                    </span>

                    <div className="wrong-folio__nav">
                      {isDesktop && (
                        <span className="wrong-folio__kbd-legend" aria-hidden="true">
                          <kbd className="orrery-kbd">J</kbd>/<kbd className="orrery-kbd">K</kbd> 切题
                          <span>·</span>
                          <kbd className="orrery-kbd">1-4</kbd> 选选项
                          <span>·</span>
                          <kbd className="orrery-kbd">X</kbd> 勾选
                        </span>
                      )}
                      <div className="inline-flex items-center gap-1">
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          disabled={activeIndex <= 0}
                          onClick={() => stepActive(-1)}
                          aria-label="上一道错题"
                        >
                          <ChevronLeft size={14} />
                          上一题
                        </TactileButton>
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          disabled={activeIndex >= items.length - 1}
                          onClick={() => stepActive(1)}
                          aria-label="下一道错题"
                        >
                          下一题
                          <ChevronRight size={14} />
                        </TactileButton>
                      </div>
                    </div>
                  </div>
                </footer>
              </motion.article>
            </section>
          )}
        </div>
      ) : null}
    </div>
  )
}
