import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowRight,
  Search,
  Lightbulb,
  Plus,
  RefreshCw,
  RotateCw,
  PencilLine,
  Trash2,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { Engraving } from '../design/Engraving'
import {
  FolioTabs,
  NumberTicker,
  NumberTickerGroup,
  SPRING_MORPH,
  SpatialModal,
  TactileButton,
  confirmAction,
  type FolioTabItem,
} from '../design'
import { MarkdownMath } from '../MarkdownMath'
import { ErrorNotice, MathText, useLoad, useWorkspace } from '../ui'
import './practice.css'

type Subject = 'math' | 'physics' | 'chemistry'
type FilterSubject = 'all' | Subject

interface FlashcardOut {
  id: number
  subject: Subject
  front_md: string
  back_md: string
  hint_md: string
  source_node_slug: string
  source_session_id: number | null
  ease_factor: number
  interval_days: number
  repetitions: number
  due_at: string
  is_due: boolean
  last_reviewed_at: string | null
  fsrs_stability?: number | null
  fsrs_difficulty?: number | null
  retrievability?: number | null
  fsrs_lapses?: number
  scheduler_version?: string
  next_intervals?: Record<string, string>
}

function hasValidFsrsRetention(
  card: FlashcardOut | null | undefined,
): card is FlashcardOut & { retrievability: number; scheduler_version: 'fsrs5' } {
  return (
    !!card &&
    card.scheduler_version === 'fsrs5' &&
    card.retrievability != null &&
    typeof card.retrievability === 'number' &&
    Number.isFinite(card.retrievability)
  )
}

function formatFsrsMarginalia(card: FlashcardOut): string {
  if (
    card.fsrs_stability != null &&
    typeof card.fsrs_stability === 'number' &&
    Number.isFinite(card.fsrs_stability)
  ) {
    return `FSRS-5 · 稳定度 ${card.fsrs_stability.toFixed(1)} 天`
  }
  return 'FSRS-5 间隔记忆'
}

interface DueResponse {
  due: FlashcardOut[]
  all_cards: FlashcardOut[]
  stats: {
    due_count: number
    total_count: number
    reviewed_today: number
    mastered_count: number
  }
}

const SUB_META: Record<Subject, { label: string; numeral: string; dot: string }> = {
  math: { label: '数学', numeral: '01', dot: 'var(--indigo, #23486A)' },
  physics: { label: '物理', numeral: '02', dot: 'var(--vermilion, #B84A32)' },
  chemistry: { label: '化学', numeral: '03', dot: 'var(--emerald, #2B6E57)' },
}

const FILTER_TABS: ReadonlyArray<FolioTabItem<FilterSubject>> = [
  { id: 'all', label: '全部' },
  { id: 'math', label: '数学' },
  { id: 'physics', label: '物理' },
  { id: 'chemistry', label: '化学' },
]

const CREATE_SUB_TABS: ReadonlyArray<FolioTabItem<Subject>> = [
  { id: 'math', label: '数学' },
  { id: 'physics', label: '物理' },
  { id: 'chemistry', label: '化学' },
]

const RATING_OPTIONS: ReadonlyArray<{
  rating: 1 | 2 | 3 | 4
  keyHint: string
  label: string
  hint: string
  colorVar: string
  softVar: string
}> = [
  {
    rating: 1,
    keyHint: '1',
    label: '重来',
    hint: '10 分钟后',
    colorVar: 'var(--crimson, #B43C38)',
    softVar: 'var(--crimson-soft, rgba(180, 60, 56, 0.11))',
  },
  {
    rating: 2,
    keyHint: '2',
    label: '困难',
    hint: '较短间隔',
    colorVar: 'var(--brass, #B67822)',
    softVar: 'var(--brass-soft, rgba(182, 120, 34, 0.13))',
  },
  {
    rating: 3,
    keyHint: '3',
    label: '良好',
    hint: '标准递增',
    colorVar: 'var(--indigo, #23486A)',
    softVar: 'var(--indigo-soft, rgba(35, 72, 106, 0.10))',
  },
  {
    rating: 4,
    keyHint: '4',
    label: '轻松',
    hint: '拉长间隔',
    colorVar: 'var(--emerald, #2B6E57)',
    softVar: 'var(--emerald-soft, rgba(43, 110, 87, 0.11))',
  },
]

const LEGACY_PREFIX_RE = /^(?:(?:请用自己的话)?复述核心原理[：:]\s*|请解释核心概念[：:]\s*|请推导并复述[：:]\s*)/

function sanitizeCardCopy(raw: string): string {
  return (raw ?? '')
    .replace(/通过\s*POE-T\s*探究/gi, '通过书房推演')
    .replace(/POE-T\s*证据阶段[：:]\s*predict/gi, '书房推演阶段：猜想预判')
    .replace(/POE-T\s*证据阶段[：:]\s*observe/gi, '书房推演阶段：实验观察')
    .replace(/POE-T\s*证据阶段[：:]\s*explain/gi, '书房推演阶段：原理解释')
    .replace(/POE-T\s*证据阶段[：:]\s*transfer/gi, '书房推演阶段：迁移验证')
    .replace(/POE-T\s*证据阶段/gi, '书房推演阶段')
    .replace(/POE-T\s*迁移检验/gi, '迁移检验')
    .replace(/POE-T\s*迁移证据/gi, '推演迁移记录')
    .replace(/POE-T\s*深度讲解/gi, '分步精讲')
    .replace(/POE-T\s*探究/gi, '书房推演')
    .replace(/\bPOE-T\b/gi, '书房推演')
}

function cleanCardFront(raw: string): string {
  const sanitized = sanitizeCardCopy(raw).trim()
  const cleaned = sanitized.replace(LEGACY_PREFIX_RE, '').trim()
  return cleaned || sanitized
}

function formatCatalogPreview(raw: string): string {
  return cleanCardFront(raw)
    // Preserve every formula intact by converting display blocks to inline math inside catalog cards
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, inner: string) => `$${inner.replace(/\s*\n\s*/g, ' ').trim()}$`)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, inner: string) => `$${inner.replace(/\s*\n\s*/g, ' ').trim()}$`)
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function FlashcardsSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-busy="true">
      <span className="sr-only">正在加载每日复习卡…</span>
      <article
        aria-hidden="true"
        className="relative overflow-hidden rounded-[var(--radius-lg,14px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface,#FCF9F2)] shadow-[var(--shadow-sm)]"
      >
        <div
          className="h-[2.5px] w-full opacity-55"
          style={{ background: 'var(--vermilion, #B84A32)' }}
        />
        <div className="p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--line,#DFD7C5)]">
            <div className="flex items-center gap-3">
              <div className="wrong-skeleton h-4 w-24" />
              <div className="wrong-skeleton h-3.5 w-16" />
            </div>
            <div className="wrong-skeleton h-3.5 w-20" />
          </div>
          <div className="min-h-[144px] flex flex-col justify-center gap-3 py-2">
            <div className="wrong-skeleton h-3 w-14" />
            <div className="wrong-skeleton h-6 w-11/12 max-w-[540px]" />
            <div className="wrong-skeleton h-6 w-3/4 max-w-[420px]" />
          </div>
          <div className="flex flex-col items-center gap-2 pt-3 border-t border-[var(--line,#DFD7C5)]">
            <div className="wrong-skeleton h-10 w-44 rounded-[8px]" />
            <div className="wrong-skeleton h-3 w-36" />
          </div>
        </div>
      </article>

      <div aria-hidden="true" className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
        {Array.from({ length: 4 }, (_, idx) => (
          <div
            key={idx}
            className="rounded-[var(--radius-md,10px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface,#FCF9F2)] px-4 py-3.5 space-y-2.5"
          >
            <div className="flex items-center gap-2.5">
              <div className="wrong-skeleton h-3 w-12" />
              <div className="wrong-skeleton h-3 w-20" />
            </div>
            <div className="wrong-skeleton h-4 w-11/12" />
            <div className="wrong-skeleton h-4 w-2/3" />
          </div>
        ))}
      </div>
    </div>
  )
}

export default function FlashcardsDeck({ embedded = false }: { embedded?: boolean }) {
  const { notify } = useWorkspace()
  const [searchParams, setSearchParams] = useSearchParams()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLElement | null>(null)
  const [catalogSearch, setCatalogSearch] = useState('')
  const [catalogLimit, setCatalogLimit] = useState(12)
  const [subjectFilter, setSubjectFilter] = useState<FilterSubject>('all')
  const [flipped, setFlipped] = useState(false)
  const [showHint, setShowHint] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [savingNew, setSavingNew] = useState(false)
  const [frontDraft, setFrontDraft] = useState('')
  const [backDraft, setBackDraft] = useState('')
  const [newSub, setNewSub] = useState<Subject>('physics')
  const [pendingWrongCount, setPendingWrongCount] = useState<number | null>(null)
  const [deepLinkCard, setDeepLinkCard] = useState<FlashcardOut | null>(null)
  const [fetchedDeepLinkId, setFetchedDeepLinkId] = useState<number | null>(null)

  const rawCardParam = searchParams.get('card')
  const targetCardId =
    rawCardParam && /^[1-9]\d*$/.test(rawCardParam.trim()) ? Number(rawCardParam.trim()) : null

  const clearCardParam = useCallback(() => {
    setDeepLinkCard(null)
    setFetchedDeepLinkId(null)
    if (searchParams.has('card')) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('card')
          return next
        },
        { replace: true },
      )
    }
  }, [searchParams, setSearchParams])

  const url = subjectFilter === 'all' ? '/api/flashcards/due' : `/api/flashcards/due?subject=${subjectFilter}`
  const { data, loading, error, reload } = useLoad<DueResponse>(
    async () => (await api.get<DueResponse>(url)).data,
    [url],
  )

  const due = data?.due ?? []
  const allCards = data?.all_cards ?? []
  const needle = catalogSearch.trim().toLowerCase()
  const catalog = needle ? allCards.filter(card =>
    [card.front_md, card.back_md, card.hint_md].some(text => text?.toLowerCase().includes(needle)),
  ) : allCards

  function openCard(id: number) {
    const next = new URLSearchParams(searchParams)
    next.set('kind', 'cards')
    next.set('card', String(id))
    setFlipped(false)
    setShowHint(false)
    setSearchParams(next, { replace: true })
    stageRef.current?.focus({ preventScroll: true })
    stageRef.current?.scrollIntoView({ block: 'start' })
  }
  const stats = data?.stats ?? { due_count: 0, total_count: 0, reviewed_today: 0, mastered_count: 0 }
  const dueHeadId = data?.due?.[0]?.id ?? null

  useEffect(() => {
    if (targetCardId === null) {
      setDeepLinkCard(null)
      setFetchedDeepLinkId(null)
      return
    }
    setFlipped(false)
    setShowHint(false)
  }, [targetCardId])

  useEffect(() => {
    if (targetCardId === null || !data) return
    if (dueHeadId === targetCardId) {
      setDeepLinkCard(null)
      setFetchedDeepLinkId(targetCardId)
      return
    }
    if (fetchedDeepLinkId === targetCardId) return
    let alive = true
    api
      .get<FlashcardOut>(`/api/flashcards/${targetCardId}`)
      .then(({ data: card }) => {
        if (!alive) return
        setDeepLinkCard(card && card.id === targetCardId ? card : null)
        setFetchedDeepLinkId(targetCardId)
      })
      .catch(() => {
        if (!alive) return
        setDeepLinkCard(null)
        setFetchedDeepLinkId(targetCardId)
      })
    return () => {
      alive = false
    }
  }, [targetCardId, data, dueHeadId, fetchedDeepLinkId])

  const dueMatch = targetCardId !== null ? due.find((c) => c.id === targetCardId) ?? null : null
  const allMatch = targetCardId !== null ? allCards.find((c) => c.id === targetCardId) ?? null : null
  const matchedDeepLink =
    targetCardId !== null && deepLinkCard?.id === targetCardId ? deepLinkCard : null
  const waitingForDeepLink =
    targetCardId !== null &&
    data !== undefined &&
    dueHeadId !== targetCardId &&
    !matchedDeepLink &&
    !dueMatch &&
    !allMatch &&
    fetchedDeepLinkId !== targetCardId

  const activeCard =
    targetCardId !== null
      ? matchedDeepLink ?? dueMatch ?? allMatch ?? (waitingForDeepLink ? null : due[0] ?? null)
      : due[0] ?? null
  const isDeepLinkedActive =
    targetCardId !== null && activeCard !== null && activeCard.id === targetCardId

  // Fetch unmastered wrong question count quietly when due cards finish, to enrich the study continuity bridge
  useEffect(() => {
    if (!data || activeCard) return
    let alive = true
    setPendingWrongCount(null)
    api
      .get<{ total: number }>('/api/wrong-questions/my', {
        params: {
          mastered: false,
          subject: subjectFilter === 'all' ? undefined : subjectFilter,
        },
      })
      .then(({ data: res }) => {
        if (alive && typeof res?.total === 'number') setPendingWrongCount(res.total)
      })
      .catch(() => {
        // Non-blocking: bridge link remains available even if count lookup fails
      })
    return () => {
      alive = false
    }
  }, [data, activeCard, subjectFilter])

  async function syncFromGraph() {
    setSyncing(true)
    try {
      const { data: res } = await api.post<{ added: number; total: number }>('/api/flashcards/sync')
      notify(res.added > 0 ? `已从个人知识星图同步 ${res.added} 张新复习卡` : '星图概念已全部同步，暂无新增卡片')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setSyncing(false)
    }
  }

  const rateCard = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!activeCard || reviewing) return
      setReviewing(true)
      try {
        const clientRequestId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `card-${activeCard.id}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
        const { data: updated } = await api.post<FlashcardOut>(`/api/flashcards/${activeCard.id}/review`, {
          rating,
          client_request_id: clientRequestId,
        })
        const predictedLabel = activeCard.next_intervals?.[String(rating)]?.trim()
        const withAfter = (label: string) => (label.endsWith('后') ? label : `${label}后`)
        setFlipped(false)
        setShowHint(false)
        if (targetCardId !== null && activeCard.id === targetCardId) {
          clearCardParam()
        }
        const msg =
          rating === 1
            ? `已标记重来 · ${predictedLabel ? withAfter(predictedLabel) : '10 分钟后'}再次巩固`
            : updated.interval_days > 0
              ? `已安排 ${updated.interval_days} 天后再次复习`
              : predictedLabel
                ? `已安排 ${withAfter(predictedLabel)}再次复习`
                : '已更新复习间隔'
        notify(msg)
        reload()
      } catch (e) {
        notify(errorMessage(e), 'error')
      } finally {
        setReviewing(false)
      }
    },
    [activeCard, reviewing, targetCardId, clearCardParam, notify, reload],
  )

  // Keyboard shortcuts: Space to flip, 1-4 to rate, H to reveal hint (IME-safe and overlay-safe)
  useEffect(() => {
    if (!activeCard || creating) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const root = rootRef.current
      if (!root || root.closest('[hidden]') !== null) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return

      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable ||
        target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
      ) {
        return
      }
      if (e.code === 'Space' && target?.closest('button, a, [role="tab"]')) {
        return
      }

      if (e.code === 'Space' && !flipped) {
        e.preventDefault()
        setFlipped(true)
      } else if ((e.key === 'h' || e.key === 'H') && !flipped && activeCard?.hint_md) {
        e.preventDefault()
        setShowHint((v) => !v)
      } else if (flipped && !reviewing) {
        if (e.key === '1') {
          e.preventDefault()
          void rateCard(1)
        } else if (e.key === '2') {
          e.preventDefault()
          void rateCard(2)
        } else if (e.key === '3') {
          e.preventDefault()
          void rateCard(3)
        } else if (e.key === '4') {
          e.preventDefault()
          void rateCard(4)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeCard, creating, flipped, reviewing, rateCard])

  async function addManualCard(e: React.FormEvent) {
    e.preventDefault()
    if (!frontDraft.trim() || !backDraft.trim() || savingNew) return
    setSavingNew(true)
    try {
      await api.post('/api/flashcards', {
        subject: newSub,
        front_md: frontDraft.trim(),
        back_md: backDraft.trim(),
      })
      setFrontDraft('')
      setBackDraft('')
      setCreating(false)
      notify('已收入复习卡盒')
      reload()
    } catch (e2) {
      notify(errorMessage(e2), 'error')
    } finally {
      setSavingNew(false)
    }
  }

  async function removeCard(id: number) {
    const ok = await confirmAction({
      title: '删除这张复习卡？',
      description: '删除后无法恢复。',
      confirmLabel: '删除',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await api.delete(`/api/flashcards/${id}`)
      if (activeCard?.id === id) {
        setFlipped(false)
        setShowHint(false)
      }
      if (targetCardId !== null && id === targetCardId) {
        clearCardParam()
      }
      notify('已移除该复习卡')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const activeMeta = activeCard ? SUB_META[activeCard.subject] : null

  return (
    <div ref={rootRef} className="max-w-4xl mx-auto space-y-6 pb-16 md:pb-10">
      {/* Quiet Editorial Header + Single Status Line (Zero 4-Card Admin KPI Wall) */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="orrery-section-num">间隔重复 · 主动回忆</div>
            {embedded ? (
              <h2
                className="m-0 text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink,#1B1A17)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                每日复习卡
              </h2>
            ) : (
              <h1
                className="m-0 text-[24px] sm:text-[27px] font-semibold tracking-[-0.02em] text-[var(--ink,#1B1A17)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                每日复习卡
              </h1>
            )}
            {data ? (
              <NumberTickerGroup>
                <p className="m-0 text-[13.5px] text-[var(--muted,#7B7263)] flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    今日待复习{' '}
                    <strong className="font-mono font-semibold text-[var(--vermilion,#B84A32)]">
                      <NumberTicker value={stats.due_count} />
                    </strong>{' '}
                    张
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    已掌握{' '}
                    <strong className="font-mono font-semibold text-[var(--emerald,#2B6E57)]">
                      <NumberTicker value={stats.mastered_count} />
                    </strong>{' '}
                    张
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {stats.reviewed_today > 0 ? (
                      <>
                        今日已巩固{' '}
                        <strong className="font-mono font-semibold text-[var(--ink,#1B1A17)]">
                          <NumberTicker value={stats.reviewed_today} />
                        </strong>{' '}
                        张
                      </>
                    ) : (
                      '今日尚未复习'
                    )}
                  </span>
                </p>
              </NumberTickerGroup>
            ) : (
              <div className="flex items-center gap-2 pt-0.5" aria-hidden="true">
                <div className="wrong-skeleton h-4 w-24" />
                <div className="wrong-skeleton h-4 w-20" />
                <div className="wrong-skeleton h-4 w-16" />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <TactileButton
              variant="outline"
              size="sm"
              loading={syncing}
              iconLeft={<RefreshCw size={13.5} className={syncing ? 'animate-spin' : ''} />}
              onClick={() => void syncFromGraph()}
            >
              {syncing ? '同步中…' : '同步星图卡片'}
            </TactileButton>
            <TactileButton
              variant="primary"
              size="sm"
              iconLeft={<Plus size={14} />}
              onClick={() => setCreating(true)}
            >
              新建卡片
            </TactileButton>
          </div>
        </div>

        <div className="border-b border-[var(--line,#DFD7C5)]">
          <FolioTabs
            items={FILTER_TABS}
            value={subjectFilter}
            onChange={(sub) => {
              if (targetCardId !== null) clearCardParam()
              setSubjectFilter(sub)
              setCatalogSearch('')
              setCatalogLimit(12)
              setFlipped(false)
              setShowHint(false)
            }}
            layoutId="orrery-flashcards-subject-tabs"
            variant="underline"
            accent="vermilion"
            size="sm"
            ariaLabel="按学科筛选复习卡"
            className="!border-b-0"
          />
        </div>
      </header>

      {((loading && !data) || waitingForDeepLink) && <FlashcardsSkeleton />}
      {error && <ErrorNotice error={error} retry={reload} />}

      {/* Tactile Archival Paper Flashcard Stage */}
      {data && !waitingForDeepLink && (
        <section ref={stageRef} tabIndex={-1} className="study-stage" aria-label="复习卡台面">
          <AnimatePresence mode="wait">
            {activeCard && activeMeta ? (
              <motion.article
                key={activeCard.id}
                initial={{ opacity: 0, y: 8, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.985 }}
                transition={SPRING_MORPH}
                className="relative overflow-hidden rounded-[var(--radius-lg,14px)] border border-[var(--line-strong,#C5B9A1)] bg-[var(--surface,#FCF9F2)] shadow-[var(--shadow-md)]"
              >
                {/* Archival index-card vermilion top rule */}
                <div
                  aria-hidden="true"
                  className="h-[2.5px] w-full"
                  style={{ background: 'var(--vermilion, #B84A32)' }}
                />

                <div className="p-6 sm:p-8 space-y-6">
                  {/* Card Index Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line,#DFD7C5)] text-caption">
                    <div className="inline-flex flex-wrap items-center gap-2.5">
                      <span className="orrery-section-num">
                        {activeMeta.numeral} · {activeMeta.label}
                      </span>
                      <span className="text-[var(--muted,#7B7263)] tabular-nums">
                        已巩固 {activeCard.repetitions} 次
                      </span>
                      {hasValidFsrsRetention(activeCard) && (
                        <span
                          className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--line,#DFD7C5)] bg-[var(--surface-2,#EFE8D9)]/75 px-2 py-0.5 text-caption font-mono tabular-nums text-[var(--ink-2,#4A443A)]"
                          title={formatFsrsMarginalia(activeCard)}
                        >
                          <span>预计记忆留存 {Math.round(activeCard.retrievability * 100)}%</span>
                          {activeCard.fsrs_stability != null &&
                            Number.isFinite(activeCard.fsrs_stability) && (
                              <span className="text-caption text-[var(--muted,#7B7263)]">
                                · FSRS-5 · 稳定度 {activeCard.fsrs_stability.toFixed(1)} 天
                              </span>
                            )}
                        </span>
                      )}
                      {isDeepLinkedActive && !activeCard.is_due && (
                        <span className="rounded-[4px] border border-[var(--line,#DFD7C5)] bg-[var(--indigo-soft,rgba(35,72,106,0.10))] px-2 py-0.5 text-caption text-[var(--indigo,#23486A)]">
                          指定直达 · 提前复习
                        </span>
                      )}
                    </div>

                    <div className="inline-flex items-center gap-3 text-[var(--muted,#7B7263)]">
                      {isDeepLinkedActive && (
                        <button
                          type="button"
                          onClick={() => { setFlipped(false); setShowHint(false); clearCardParam() }}
                          className="text-caption text-[var(--indigo,#23486A)] bg-transparent border-0 p-0 cursor-pointer underline underline-offset-4 hover:opacity-80"
                        >
                          返回今日复习
                        </button>
                      )}
                      <span className="tabular-nums font-mono text-caption">
                        剩余{' '}
                        <strong className="text-[var(--ink,#1B1A17)]">
                          <NumberTicker value={due.length} />
                        </strong>{' '}
                        张
                      </span>
                      {activeCard.source_session_id && (
                        <Link
                          to={`/learn/${activeCard.source_session_id}`}
                          className="text-[var(--indigo,#23486A)] underline underline-offset-4 hover:opacity-80"
                        >
                          回看原课堂
                        </Link>
                      )}
                    </div>
                  </div>

                  {/* Card Front (clickable to flip when unflipped) */}
                  <div
                    role={!flipped ? 'button' : undefined}
                    tabIndex={!flipped ? 0 : undefined}
                    onClick={(e) => {
                      if (flipped) return
                      const sel = window.getSelection()?.toString()
                      if (sel) return
                      if ((e.target as HTMLElement | null)?.closest('button, a, input, textarea, select')) return
                      setFlipped(true)
                    }}
                    onKeyDown={(e) => {
                      if (flipped) return
                      if ((e.target as HTMLElement | null)?.closest('button, a, input, textarea, select')) return
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setFlipped(true)
                      }
                    }}
                    className={
                      'min-h-[144px] flex flex-col justify-center py-2 ' +
                      (!flipped ? 'cursor-pointer' : '')
                    }
                  >
                    <div className="text-caption tracking-wider text-[var(--muted,#7B7263)] mb-2.5">
                      主动回忆
                    </div>
                    <div
                      className="text-[18px] sm:text-[20px] leading-[1.6] text-[var(--ink,#1B1A17)]"
                      style={{ fontFamily: 'var(--font-serif)' }}
                    >
                      <MarkdownMath markdown={cleanCardFront(activeCard.front_md)} />
                    </div>

                    {activeCard.hint_md && !flipped && (
                      <div className="mt-4">
                        {showHint ? (
                          <div className="orrery-marginalia py-1">
                            线索：<MathText text={sanitizeCardCopy(activeCard.hint_md)} />
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 text-caption text-[var(--brass,#B67822)] bg-transparent border-0 p-0 cursor-pointer hover:underline underline-offset-4"
                            onClick={() => setShowHint(true)}
                          >
                            <Lightbulb size={13} />
                            <span>查看线索</span>
                            <kbd className="orrery-kbd">H</kbd>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Flip Action or Revealed Answer + Tactile SM-2 Rating */}
                  <AnimatePresence mode="wait">
                    {!flipped ? (
                      <motion.div
                        key="front-cta"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.18 }}
                        className="flex flex-col items-center gap-2 pt-2 border-t border-[var(--line,#DFD7C5)]"
                      >
                        <TactileButton
                          variant="primary"
                          size="md"
                          sound="thunk"
                          iconLeft={<RotateCw size={14} />}
                          onClick={() => setFlipped(true)}
                        >
                          <span>翻面核对解析</span>
                          <kbd className="orrery-kbd !bg-white/15 !border-white/25 !text-current !shadow-none ml-1">
                            Space
                          </kbd>
                        </TactileButton>
                        <span className="text-caption text-[var(--muted,#7B7263)]">
                          点击卡片任意处或按空格键翻面
                        </span>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="back-reveal"
                        initial={{ opacity: 0, y: 12, scale: 0.985 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={SPRING_MORPH}
                        className="space-y-5 pt-4 border-t border-[var(--line,#DFD7C5)]"
                      >
                        <div className="rounded-[var(--radius-md,10px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface-2,#EFE8D9)]/75 p-4 sm:p-5">
                          <div className="text-caption font-medium text-[var(--muted,#7B7263)] mb-2">
                            参考解析
                          </div>
                          <div className="text-[15px] leading-[1.68] text-[var(--ink,#1B1A17)]">
                            <MarkdownMath markdown={sanitizeCardCopy(activeCard.back_md)} />
                          </div>
                        </div>

                        <div className="space-y-2.5">
                          <div className="text-caption text-[var(--muted,#7B7263)] text-center">
                            评估回忆清晰度，系统自动安排下次复习间隔
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {RATING_OPTIONS.map((opt) => {
                              const predictedInterval =
                                activeCard.next_intervals?.[String(opt.rating)]?.trim() || opt.hint
                              return (
                                <TactileButton
                                  key={opt.rating}
                                  variant="outline"
                                  size="md"
                                  sound="click"
                                  disabled={reviewing}
                                  onClick={() => void rateCard(opt.rating)}
                                  className="!flex-col !h-auto !py-2.5 !px-3 !gap-0.5 w-full"
                                  style={{
                                    borderColor: `color-mix(in srgb, ${opt.colorVar} 46%, var(--line))`,
                                    backgroundColor: opt.softVar,
                                    color: opt.colorVar,
                                  }}
                                >
                                  <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold">
                                    <span>{opt.label}</span>
                                    <kbd className="orrery-kbd">{opt.keyHint}</kbd>
                                  </span>
                                  <span className="text-caption opacity-80 font-normal tabular-nums">
                                    {predictedInterval}
                                  </span>
                                </TactileButton>
                              )
                            })}
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </motion.article>
            ) : (
              <motion.div
                key="empty-stage"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={SPRING_MORPH}
                className="rounded-[var(--radius-lg,14px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface,#FCF9F2)] py-12 px-6 text-center space-y-3 shadow-[var(--shadow-sm)]"
              >
                <div className="study-print"><Engraving instrument="books" /></div>
                <h3
                  className="m-0 text-[20px] font-semibold text-[var(--ink,#1B1A17)]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  {stats.total_count > 0 ? '今日卡片已复习完' : '卡盒里还没有复习卡'}
                </h3>
                <p className="m-0 text-[14px] text-[var(--muted,#7B7263)] max-w-md mx-auto leading-relaxed">
                  {stats.total_count > 0
                    ? '下次复习已安排好。想提前巩固某个概念，可以在下方目录选一张卡片。'
                    : '新建卡片，正面写问题，背面写答案。已有知识图谱时，也可以直接同步卡片。'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                  <TactileButton
                    variant="outline"
                    size="sm"
                    loading={syncing}
                    iconLeft={<PencilLine size={13.5} />}
                    onClick={() => void syncFromGraph()}
                  >
                    同步星图卡片
                  </TactileButton>
                  <Link
                    to="/me/review?kind=wrong"
                    className="orrery-btn orrery-btn--subtle orrery-btn--sm no-underline"
                  >
                    <span>
                      {pendingWrongCount !== null && pendingWrongCount > 0
                        ? `去重做待巩固错题（${pendingWrongCount}）`
                        : '去重做待巩固错题'}
                    </span>
                    <ArrowRight size={13.5} />
                  </Link>
                  <Link
                    to="/learn"
                    className="orrery-btn orrery-btn--primary orrery-btn--sm no-underline"
                  >
                    去课堂学习
                  </Link>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      )}

      {/* Clean Scannable Archival List Below */}
      {allCards.length > 0 && (
        <section className="space-y-3 pt-2">
          <div className="flex items-baseline justify-between gap-2 border-b border-[var(--line,#DFD7C5)] pb-2">
            <h2
              className="m-0 text-[15px] font-semibold text-[var(--ink,#1B1A17)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              藏卡目录
            </h2>
            <span role="status" className="text-caption text-[var(--muted,#7B7263)] font-mono tabular-nums">
              {needle ? `匹配 ${catalog.length} 张` : `共 ${stats.total_count} 张`}
              {stats.total_count > allCards.length && ` · 仅列出最早到期的 ${allCards.length} 张`}
            </span>
          </div>
          <label className="study-find">
            <Search size={15} aria-hidden="true" />
            <input type="search" value={catalogSearch} placeholder="搜索卡片正面、答案或提示" aria-label="搜索藏卡目录"
              onChange={event => { setCatalogSearch(event.target.value); setCatalogLimit(12) }} />
          </label>
          {!catalog.length && <button type="button" className="study-link" onClick={() => setCatalogSearch('')}>没有匹配的卡片，清空搜索</button>}
          <div className="study-catalog">
            {catalog.slice(0, catalogLimit).map((c) => {
              const sm = SUB_META[c.subject] ?? SUB_META.math
              const previewText = formatCatalogPreview(c.front_md)
              return (
                <div
                  key={c.id}
                  className="study-catalog-row"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-caption">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-2,#4A443A)]">
                        <span
                          aria-hidden="true"
                          className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: sm.dot }}
                        />
                        {sm.label}
                      </span>
                      <span
                        className={
                          'font-mono tabular-nums ' +
                          (c.is_due
                            ? 'text-[var(--vermilion,#B84A32)] font-medium'
                            : 'text-[var(--muted,#7B7263)]')
                        }
                      >
                        {c.is_due ? '今日待复习' : '可提前复习'}
                      </span>
                      <span className="text-[var(--muted,#7B7263)] font-mono tabular-nums">
                        {c.repetitions} 次
                      </span>
                      {hasValidFsrsRetention(c) && (
                        <span
                          className="text-[var(--muted,#7B7263)] font-mono tabular-nums"
                          title={formatFsrsMarginalia(c)}
                        >
                          留存 {Math.round(c.retrievability * 100)}%
                        </span>
                      )}
                    </div>
                    <div className="flashcard-catalog-preview">
                      <MathText text={previewText} />
                    </div>
                    <button type="button" className="study-link" disabled={reviewing || loading}
                      aria-label={`复习这张卡片 · ${previewText}`} onClick={() => openCard(c.id)}>
                      复习这张 <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                  <TactileButton
                    variant="ghost"
                    size="xs"
                    className="!px-1.5 shrink-0 text-[var(--muted,#7B7263)] hover:!text-[var(--crimson,#B43C38)]"
                    onClick={() => void removeCard(c.id)}
                    aria-label={`删除卡片 · ${previewText}`}
                    title="删除卡片"
                  >
                    <Trash2 size={13} />
                  </TactileButton>
                </div>
              )
            })}
          </div>
          {catalog.length > catalogLimit && <button type="button" className="study-link"
            onClick={() => setCatalogLimit(limit => limit + 12)}>
            继续查看 · 还有 {catalog.length - catalogLimit} 张
          </button>}
        </section>
      )}

      {/* New Card SpatialModal */}
      <SpatialModal
        open={creating}
        onOpenChange={(open) => {
          if (!open && !savingNew) setCreating(false)
        }}
        title="新建复习卡片"
        description="支持行内与独立 LaTeX 公式，保存后将按记忆曲线安排每日复习。"
        size="md"
        disablePointerDismissal={savingNew}
      >
        <form className="space-y-4" onSubmit={(e) => void addManualCard(e)}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[var(--ink-2,#4A443A)]">所属学科</span>
            <FolioTabs
              items={CREATE_SUB_TABS}
              value={newSub}
              onChange={setNewSub}
              layoutId="orrery-flashcards-create-sub"
              variant="pill"
              accent="indigo"
              size="sm"
            />
          </div>

          <label className="grid gap-1.5 text-[13px] font-medium text-[var(--ink,#1B1A17)]">
            正面概念 / 提问
            <textarea
              rows={2}
              required
              value={frontDraft}
              onChange={(e) => setFrontDraft(e.target.value)}
              placeholder="例如：为什么洛伦兹力永远不对带电粒子做功？"
              className="field w-full text-sm"
            />
          </label>

          <label className="grid gap-1.5 text-[13px] font-medium text-[var(--ink,#1B1A17)]">
            背面解析 / 推导要点
            <textarea
              rows={4}
              required
              value={backDraft}
              onChange={(e) => setBackDraft(e.target.value)}
              placeholder="写下核心推导、关键公式或易错边界…"
              className="field w-full text-sm"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <TactileButton
              variant="ghost"
              size="sm"
              disabled={savingNew}
              onClick={() => setCreating(false)}
            >
              取消
            </TactileButton>
            <TactileButton
              type="submit"
              variant="primary"
              size="sm"
              loading={savingNew}
              disabled={!frontDraft.trim() || !backDraft.trim()}
            >
              {savingNew ? '保存中…' : '存入卡盒'}
            </TactileButton>
          </div>
        </form>
      </SpatialModal>
    </div>
  )
}
