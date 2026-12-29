import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, ArrowUpRight, Clock, EyeOff, MoreHorizontal } from 'lucide-react'
import { api, errorMessage } from '../api'
import { OriginPopover, ScholarCitation, useTactileFeedback } from '../design'
import { MathText, plainMathLabel, useWorkspace } from '../ui'
import type {
  StudyPlanEvidence,
  StudyPlanItemOut,
  StudyPlanTodayOut,
} from './types'

const KIND_MARKERS: Record<StudyPlanItemOut['kind'], string> = {
  fsrs_review: '快忘了',
  wrong_redo: '再做一次错题',
  vault_continue: '接着看资料',
  concept_study: '概念进阶',
  experiment_revisit: '实验复盘',
}

const SUBJECT_LABELS: Record<StudyPlanItemOut['subject'], string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
}

function normalizeUnit(val: number): number {
  if (!Number.isFinite(val)) return 0
  const scaled = val > 1.05 ? val / 100 : val
  return Math.max(0, Math.min(1, scaled))
}

function appendPlanItemParam(route: string, itemId: string): string {
  if (!route) return `/learn?plan_item=${encodeURIComponent(itemId)}`
  if (route.includes('plan_item=')) return route
  if (!route.startsWith('/learn')) return route
  const sep = route.includes('?') ? '&' : '?'
  return `${route}${sep}plan_item=${encodeURIComponent(itemId)}`
}

function ForgettingSparkline({
  points,
  retrievability,
}: {
  points: number[]
  retrievability: number
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const gradId = `fsrs-slope-${uid}`
  const areaId = `fsrs-wash-${uid}`

  const normalized = useMemo(() => points.map(normalizeUnit), [points])
  const r = normalizeUnit(retrievability)
  const pct = Math.round(r * 100)

  const width = 92
  const height = 28
  const padX = 3
  const padY = 4
  const innerW = width - padX * 2
  const innerH = height - padY * 2

  const coords = normalized.map((v, idx) => {
    const x =
      normalized.length <= 1
        ? padX
        : padX + (idx / (normalized.length - 1)) * innerW
    const y = padY + (1 - v) * innerH
    return { x, y }
  })

  const pathD = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ')

  const areaD =
    coords.length >= 2
      ? `${pathD} L${coords[coords.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L${coords[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
      : ''

  const thresholdY = padY + (1 - 0.7) * innerH
  const last = coords[coords.length - 1]
  const tone = r < 0.7 ? 'vermilion' : r < 0.85 ? 'brass' : 'indigo'

  return (
    <div
      className="learn-rx-spark"
      aria-label={`FSRS 记忆留存曲线，当前留存率 ${pct}%`}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="learn-rx-spark__svg"
        role="img"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--indigo)" />
            <stop offset="68%" stopColor="var(--brass)" />
            <stop offset="100%" stopColor="var(--vermilion)" />
          </linearGradient>
          <linearGradient id={areaId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="var(--indigo)" stopOpacity="0.14" />
            <stop offset="100%" stopColor="var(--vermilion)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Subtle 70% FSRS retention threshold */}
        <line
          x1={padX}
          y1={thresholdY.toFixed(1)}
          x2={width - padX}
          y2={thresholdY.toFixed(1)}
          stroke="var(--line-strong)"
          strokeWidth="0.9"
          strokeDasharray="2.2 2.2"
          opacity="0.85"
        />

        {/* Delicate copperplate baseline */}
        <line
          x1={padX}
          y1={(height - padY).toFixed(1)}
          x2={width - padX}
          y2={(height - padY).toFixed(1)}
          stroke="var(--line)"
          strokeWidth="0.75"
        />

        {areaD && <path d={areaD} fill={`url(#${areaId})`} />}

        <path
          d={pathD}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {last && (
          <circle
            cx={last.x.toFixed(1)}
            cy={last.y.toFixed(1)}
            r="2.4"
            fill={r < 0.7 ? 'var(--vermilion)' : 'var(--indigo)'}
            stroke="var(--surface)"
            strokeWidth="1"
          />
        )}
      </svg>

      <span className={`learn-rx-spark__badge is-${tone} orrery-tabular`}>
        留存 {pct}%
      </span>
    </div>
  )
}

function EvidenceDetailList({ evidence }: { evidence: StudyPlanEvidence[] }) {
  return (
    <ul className="learn-rx-ev-list">
      {evidence.map((ev, idx) => (
        <li key={`${ev.kind}-${idx}`} className="learn-rx-ev-row">
          <span className="learn-rx-ev-row__label">{ev.label}</span>
          <span className="learn-rx-ev-row__detail">
            <MathText text={ev.detail} />
          </span>
        </li>
      ))}
    </ul>
  )
}

export interface TodayPrescriptionStripProps {
  className?: string
  onStartRoute?: (route: string) => void
}

export default function TodayPrescriptionStrip({
  className,
  onStartRoute,
}: TodayPrescriptionStripProps) {
  const navigate = useNavigate()
  const { user, notify } = useWorkspace()
  const feedback = useTactileFeedback()

  const [plan, setPlan] = useState<StudyPlanTodayOut | null>(null)
  const [hiddenIds, setHiddenIds] = useState<Record<string, true>>({})
  const [startingId, setStartingId] = useState<string | null>(null)
  const [mutatingId, setMutatingId] = useState<string | null>(null)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)

  const fetchToday = useCallback(async (signal?: AbortSignal) => {
    try {
      const { data } = await api.get<StudyPlanTodayOut>('/api/study-plan/today', {
        timeout: 12000,
        signal,
      })
      if (!signal?.aborted && data && Array.isArray(data.items)) {
        setPlan(data)
      }
    } catch {
      // Silent graceful degradation while backend updates or offline
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    setPlan(null)
    setHiddenIds({})
    void fetchToday(ctrl.signal)
    return () => ctrl.abort()
  }, [fetchToday, user.id])

  const visibleItems = useMemo(() => {
    if (!plan) return []
    return plan.items
      .filter(
        (it) =>
          !hiddenIds[it.id] &&
          it.status !== 'deferred' &&
          it.status !== 'dismissed' &&
          it.status !== 'completed',
      )
      .slice(0, 3)
  }, [plan, hiddenIds])

  const handleStart = useCallback(
    async (item: StudyPlanItemOut) => {
      if (startingId) return
      feedback.click()
      setStartingId(item.id)
      let target = item.target_route
      try {
        const { data } = await api.post<{
          target_route?: string
          item?: { target_route?: string }
        }>(`/api/study-plan/items/${encodeURIComponent(item.id)}/start`, undefined, {
          timeout: 10000,
        })
        target = data?.target_route || data?.item?.target_route || item.target_route
      } catch {
        // Fallback cleanly to item.target_route
        target = item.target_route
      } finally {
        setStartingId(null)
      }
      const finalRoute = appendPlanItemParam(target, item.id)
      if (onStartRoute) onStartRoute(finalRoute)
      else navigate(finalRoute)
    },
    [feedback, navigate, onStartRoute, startingId],
  )

  const handleUpdateStatus = useCallback(
    async (item: StudyPlanItemOut, nextStatus: 'deferred' | 'dismissed') => {
      if (mutatingId) return
      feedback.click()
      setOpenMenuId(null)
      setMutatingId(item.id)
      setHiddenIds((prev) => ({ ...prev, [item.id]: true }))
      try {
        await api.patch(
          `/api/study-plan/items/${encodeURIComponent(item.id)}`,
          { status: nextStatus },
          { timeout: 10000 },
        )
        notify(nextStatus === 'deferred' ? '已推迟到稍后提醒' : '今天已忽略这项提醒')
        void fetchToday()
      } catch (e) {
        setHiddenIds((prev) => {
          const copy = { ...prev }
          delete copy[item.id]
          return copy
        })
        notify(errorMessage(e), 'error')
      } finally {
        setMutatingId(null)
      }
    },
    [feedback, fetchToday, mutatingId, notify],
  )

  if (!plan) return null

  // Zero-Fake-Data Honesty Rule: no real history and no items -> single quiet 1-line archival note
  if (!plan.has_real_history && visibleItems.length === 0) {
    return (
      <section
        className={['learn-rx-empty', className].filter(Boolean).join(' ')}
        aria-label="今天复习什么"
      >
        <p className="learn-rx-empty__text">
          完成首次提问、错题重做或导入资料后，这里会自动安排今天要复习的内容
        </p>
        <Link to="/me/vault" className="learn-rx-empty__link">
          <span>前往个人资料库</span>
          <ArrowUpRight size={13} />
        </Link>
      </section>
    )
  }

  // Real history exists, but all items for today were completed/deferred/dismissed
  if (visibleItems.length === 0) {
    return (
      <section
        className={['learn-rx-empty', className].filter(Boolean).join(' ')}
        aria-label="今天复习什么"
      >
        <p className="learn-rx-empty__text">
          {plan.summary_note?.trim() ||
            '今天的复习安排已完成，可以直接在上方提问或去资料库看看。'}
        </p>
        <Link to="/me/vault" className="learn-rx-empty__link">
          <span>前往个人资料库</span>
          <ArrowUpRight size={13} />
        </Link>
      </section>
    )
  }

  const displayedMinutes =
    visibleItems.length === plan.items.length
      ? plan.estimated_total_minutes
      : visibleItems.reduce((acc, it) => acc + (it.estimated_minutes || 0), 0)

  const colCount = visibleItems.length

  return (
    <section
      className={['learn-rx', className].filter(Boolean).join(' ')}
      aria-label="今天复习什么"
    >
      <div className="learn-rx__header">
        <span className="orrery-section-num">今天复习什么</span>
        <span className="learn-rx__rule" aria-hidden="true" />
        <span className="learn-rx__budget orrery-tabular">
          {plan.province_name} · 约 {displayedMinutes} 分钟
        </span>
      </div>

      <div
        className={`learn-rx__grid learn-rx__grid--cols-${colCount}`}
        role="list"
      >
        {visibleItems.map((item) => {
          const kindMarker =
            item.kind === 'fsrs_review'
              ? item.retrievability != null
                ? '快忘了'
                : '间隔复习'
              : KIND_MARKERS[item.kind] ?? '复习建议'
          const detail = item.evidence?.[0]?.detail || item.subtitle || ''
          const primaryEvidence = detail.includes('个人库') && detail.includes(item.title)
            ? '来自个人库' : detail
          const hasSparkline =
            item.retrievability != null &&
            Array.isArray(item.sparkline) &&
            item.sparkline.length >= 2
          const isBusy = startingId === item.id || mutatingId === item.id

          return (
            <article key={item.id} className="learn-rx-col" role="listitem">
              <div className="learn-rx-col__top">
                <span className="orrery-section-num learn-rx-col__kind">
                  {kindMarker}
                </span>
                <span className="learn-rx-col__sub">
                  {SUBJECT_LABELS[item.subject] ?? item.subject}
                </span>
              </div>

              <h2 className="learn-rx-col__title">
                <MathText text={item.title} />
              </h2>

              {hasSparkline && item.retrievability != null && (
                <ForgettingSparkline
                  points={item.sparkline}
                  retrievability={item.retrievability}
                />
              )}

              <div className="learn-rx-col__evidence">
                <span className="learn-rx-col__evidence-text">
                  <MathText text={primaryEvidence} />
                </span>
                {item.evidence && item.evidence.length > 0 && (
                  <ScholarCitation
                    marker={item.evidence.length > 1 ? `依据 ${item.evidence.length}` : '依据'}
                    variant={item.kind === 'wrong_redo' || item.kind === 'fsrs_review' ? 'vermilion' : 'brass'}
                    title={plainMathLabel(item.title)}
                    source={`${plan.province_name} · ${SUBJECT_LABELS[item.subject] ?? item.subject}`}
                    location={`预计 ${item.estimated_minutes} 分钟`}
                    openOnHover
                    side="top"
                    align="start"
                  >
                    <EvidenceDetailList evidence={item.evidence} />
                  </ScholarCitation>
                )}
              </div>

              <div className="learn-rx-col__foot">
                <button
                  type="button"
                  className="learn-rx-col__action"
                  disabled={isBusy}
                  onClick={() => void handleStart(item)}
                >
                  <span className="orrery-tabular">
                    {item.estimated_minutes} 分钟 · {startingId === item.id ? '正在打开…' : item.action_label}
                  </span>
                  <ArrowRight size={13} className="shrink-0" />
                </button>

                <OriginPopover
                  open={openMenuId === item.id}
                  onOpenChange={(next) => setOpenMenuId(next ? item.id : null)}
                  side="top"
                  align="end"
                  sideOffset={6}
                  ariaLabel="复习项操作"
                  contentClassName="learn-rx-menu"
                  trigger={
                    <button
                      type="button"
                      className="learn-rx-col__more"
                      disabled={isBusy}
                      aria-label={`更多操作：${item.title}`}
                      title="稍后提醒或忽略"
                    >
                      <MoreHorizontal size={14} />
                    </button>
                  }
                >
                  <button
                    type="button"
                    className="learn-rx-menu__item"
                    onClick={() => void handleUpdateStatus(item, 'deferred')}
                  >
                    <Clock size={13} />
                    <span>稍后提醒</span>
                  </button>
                  <button
                    type="button"
                    className="learn-rx-menu__item"
                    onClick={() => void handleUpdateStatus(item, 'dismissed')}
                  >
                    <EyeOff size={13} />
                    <span>今日忽略</span>
                  </button>
                </OriginPopover>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
