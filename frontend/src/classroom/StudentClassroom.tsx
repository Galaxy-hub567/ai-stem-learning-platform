import { gradeLabel, gradeState } from '../grading'
import { FolioFigure } from '../design/FolioFigure'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FlaskConical,
  LogOut,
  Plus,
  RefreshCw,
  MessageCircle,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import {
  OriginPopover,
  SelectField,
  TactileButton,
  confirmAction,
  type SelectFieldOption,
} from '../design'
import {
  ErrorNotice,
  Loading,
  MathText,
  plainMathLabel,
  useLoad,
  useWorkspace,
} from '../ui'
import type { ClassroomOut } from '../types'
import {
  CLASSROOM_API,
  buildLearnFocusUrl,
  formatDateTime,
  formatShortDate,
  sanitizeClassCopy,
  subjectBadgeTone,
  subjectFolioLabel,
  subjectName,
  type ClassroomDetail,
  type HeatmapAssignment,
  type HeatmapPayload,
  type StudentSessionSummary,
  type StudentSubmissionSummary,
} from './types'

interface WeakFocusItem {
  key: string
  topic: string
  subject?: string
  priority: 1 | 2 | 3
  badgeText: string
  reason: string
}

interface TimelineRecord {
  id: string
  timestamp: string
  sortKey: number
  kind: 'lab' | 'session' | 'exam'
  tag: string
  title: string
  subject?: string
  meta: string
  href: string
}

function parseIsoMs(iso?: string | null): number {
  if (!iso) return 0
  const normalized = /(Z|[+-]\d\d:\d\d)$/i.test(iso) ? iso : `${iso}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : 0
}

function sessionPhaseLabel(s: StudentSessionSummary): string {
  if (s.extracted_at) return '已收入图谱'
  if (s.phase === 'completed') return '已完成'
  if (s.phase === 'teaching') return '讲解中'
  if (s.phase === 'probing') return '摸底中'
  return '学习中'
}

export default function StudentClassroom({ embedded = false }: { embedded?: boolean }) {
  const { user, notify } = useWorkspace()
  const navigate = useNavigate()

  const [selectedId, setSelectedId] = useState<number | undefined>()
  const [joinPopoverOpen, setJoinPopoverOpen] = useState(false)
  const [inviteCode, setInviteCode] = useState('')
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [unopenedOnly, setUnopenedOnly] = useState(false)
  const [openingSlug, setOpeningSlug] = useState('')

  const list = useLoad(
    async () => (await api.get<ClassroomOut[]>(CLASSROOM_API)).data,
    [],
  )

  const classes = list.data ?? []
  const selected = classes.find((c) => c.id === selectedId) ?? classes[0]

  const detail = useLoad(
    async () =>
      selected
        ? (await api.get<ClassroomDetail>(`${CLASSROOM_API}/${selected.id}`)).data
        : undefined,
    [selected?.id],
  )

  const heatmap = useLoad(
    async () =>
      selected
        ? (
            await api.get<HeatmapPayload>(
              `${CLASSROOM_API}/${selected.id}/heatmap`,
            )
          ).data
        : undefined,
    [selected?.id],
  )

  // Real personal study sessions & submissions for 我的近期记录 (strictly own data)
  const myActivity = useLoad(
    async () => {
      if (!selected) {
        return {
          sessions: [] as StudentSessionSummary[],
          submissions: [] as StudentSubmissionSummary[],
        }
      }
      const [sessionsRes, submissionsRes] = await Promise.all([
        api
          .get<StudentSessionSummary[]>('/api/harness/sessions')
          .then((r) => (Array.isArray(r.data) ? r.data : []))
          .catch(() => [] as StudentSessionSummary[]),
        api
          .get<StudentSubmissionSummary[]>('/api/submissions/my')
          .then((r) => (Array.isArray(r.data) ? r.data : []))
          .catch(() => [] as StudentSubmissionSummary[]),
      ])
      return { sessions: sessionsRes, submissions: submissionsRes }
    },
    [selected?.id],
  )

  const room = detail.data
  const mapData = heatmap.data
  const assignments = mapData?.assignments ?? []
  const isRefreshing =
    list.loading || detail.loading || heatmap.loading || myActivity.loading

  function reloadAll() {
    list.reload()
    detail.reload()
    heatmap.reload()
    myActivity.reload()
  }

  async function handleJoinSubmit(e: React.FormEvent) {
    e.preventDefault()
    const clean = inviteCode.trim().toUpperCase()
    if (!/^[A-Z0-9]{6}$/.test(clean)) {
      setJoinError('请输入 6 位字母或数字组成的班级邀请码。')
      return
    }
    setJoining(true)
    setJoinError('')
    try {
      const { data } = await api.post<ClassroomOut>(`${CLASSROOM_API}/join`, {
        invite_code: clean,
      })
      setSelectedId(data.id)
      setInviteCode('')
      setJoinPopoverOpen(false)
      list.reload()
      detail.reload()
      heatmap.reload()
      myActivity.reload()
      notify(`已加入「${plainMathLabel(data.name)}」`)
    } catch (err) {
      setJoinError(errorMessage(err))
    } finally {
      setJoining(false)
    }
  }

  async function handleLeaveClass() {
    if (!room || leaving) return
    const ok = await confirmAction({
      title: `退出「${plainMathLabel(room.name)}」？`,
      description: '退出后将不再接收该班级的互动实验与任务；如需重新加入，可再次输入班级邀请码。',
      confirmLabel: '确认退出',
      cancelLabel: '保留在班',
      tone: 'danger',
    })
    if (!ok) return

    setLeaving(true)
    try {
      await api.delete(
        `${CLASSROOM_API}/${room.id}/members/${encodeURIComponent(user.id)}`,
      )
      setSelectedId(undefined)
      list.reload()
      notify('已退出班级')
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setLeaving(false)
    }
  }

  // Map assignment share_slug -> student's most recent forked session (100% real data)
  const forkedSessionBySlug = useMemo(() => {
    const map = new Map<string, StudentSessionSummary>()
    const sessions = myActivity.data?.sessions ?? []
    for (const s of sessions) {
      const slug = s.plan?.share_source?.slug
      if (slug && !map.has(slug)) {
        map.set(slug, s)
      }
    }
    return map
  }, [myActivity.data?.sessions])

  async function openAssignment(a: HeatmapAssignment) {
    if (openingSlug) return
    const existing = forkedSessionBySlug.get(a.share_slug)
    if (existing) {
      navigate(`/learn/${existing.id}`)
      return
    }
    setOpeningSlug(a.share_slug)
    try {
      const { data } = await api.post<{ session_id: number }>(
        `/api/shares/${a.share_slug}/fork`,
      )
      notify(`已开启「${plainMathLabel(a.title)}」，进入讲堂实操…`)
      navigate(`/learn/${data.session_id}`)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setOpeningSlug('')
    }
  }

  // Strictly student's own row in heatmap.matrix (never peers)
  const myRow = useMemo(() => {
    if (!mapData?.matrix.length) return undefined
    return mapData.matrix.find((r) => r.student_id === user.id)
  }, [mapData?.matrix, user.id])

  const conceptMetaByKey = useMemo(() => {
    const map = new Map<string, { label: string; subject: string }>()
    for (const c of mapData?.concepts ?? []) {
      map.set(c.key, { label: c.label, subject: c.subject })
    }
    return map
  }, [mapData?.concepts])

  // 值得再练的薄弱点: own weak/exploring cells + anonymous class focus (excluding mastered)
  const weakFocusItems = useMemo<WeakFocusItem[]>(() => {
    const items: WeakFocusItem[] = []
    const seen = new Set<string>()
    const masteredKeys = new Set<string>()

    if (myRow) {
      for (const cell of myRow.cells) {
        if (room?.subject && room.subject !== 'all' && conceptMetaByKey.get(cell.concept_key)?.subject !== room.subject) continue
        if (cell.state === 3) {
          masteredKeys.add(cell.concept_key)
          continue
        }
        if (cell.state === 1 || cell.state === 2) {
          const meta = conceptMetaByKey.get(cell.concept_key)
          const topic = meta?.label || cell.concept_key
          const subj =
            meta?.subject ||
            (room && room.subject !== 'all' ? room.subject : undefined)
          seen.add(cell.concept_key)
          seen.add(topic)

          if (cell.state === 1) {
            items.push({
              key: `self-${cell.concept_key}`,
              topic,
              subject: subj,
              priority: 1,
              badgeText: '待巩固',
              reason:
                cell.wrongs > 0
                  ? `个人待巩固错题 ${cell.wrongs} 道`
                  : '迁移检验尚未通过，建议分步复盘',
            })
          } else {
            items.push({
              key: `exp-${cell.concept_key}`,
              topic,
              subject: subj,
              priority: 2,
              badgeText: '探究中',
              reason: '尚待完成一道迁移变式检验',
            })
          }
        }
      }
    }

    // Anonymous class-level common weak points (zero peer names)
    for (const w of room?.class_weak_points ?? []) {
      const kp = (w.knowledge_point || '').trim()
      if (!kp || seen.has(kp) || masteredKeys.has(kp)) continue
      const meta = conceptMetaByKey.get(kp)
      if (room?.subject && room.subject !== 'all' && (w.subject || meta?.subject) !== room.subject) continue
      seen.add(kp)
      const subj =
        w.subject || meta?.subject ||
        (room && room.subject !== 'all' ? room.subject : undefined)
      items.push({
        key: `class-${kp}`,
        topic: meta?.label || kp,
        subject: subj,
        priority: 3,
        badgeText: '班级共性重点',
        reason: '近期课堂高频易错点，建议针对性演练',
      })
    }

    return items.sort((a, b) => a.priority - b.priority).slice(0, 6)
  }, [conceptMetaByKey, myRow, room])

  // Student's own confirmed mastered concepts (state === 3)
  const myMasteredConcepts = useMemo(() => {
    if (!myRow) return []
    return myRow.cells
      .filter(c => c.state === 3 && (!room?.subject || room.subject === 'all' ||
        conceptMetaByKey.get(c.concept_key)?.subject === room.subject))
      .map((c) => {
        const meta = conceptMetaByKey.get(c.concept_key)
        return {
          key: c.concept_key,
          label: meta?.label || c.concept_key,
          subject: meta?.subject,
        }
      })
  }, [conceptMetaByKey, myRow, room])

  // 我的近期记录: real chronological timeline from own sessions & submissions
  const recentRecords = useMemo<TimelineRecord[]>(() => {
    if (!room) return []
    const records: TimelineRecord[] = []
    const assignmentSlugs = new Set(assignments.map((a) => a.share_slug))
    const filterBySubject = room.subject && room.subject !== 'all'

    for (const s of myActivity.data?.sessions ?? []) {
      const forkSlug = s.plan?.share_source?.slug
      const isClassLab = Boolean(forkSlug && assignmentSlugs.has(forkSlug))
      if (!isClassLab && filterBySubject && s.subject !== room.subject) {
        continue
      }
      const ts = s.updated_at || s.created_at
      records.push({
        id: `session-${s.id}`,
        timestamp: ts,
        sortKey: parseIsoMs(ts),
        kind: isClassLab ? 'lab' : 'session',
        tag: isClassLab ? '班级实验' : '学习记录',
        title: s.title,
        subject: s.subject,
        meta: sessionPhaseLabel(s),
        href: `/learn/${s.id}`,
      })
    }

    for (const sub of myActivity.data?.submissions ?? []) {
      if (filterBySubject && sub.subject !== room.subject) {
        continue
      }
      records.push({
        id: `sub-${sub.submission_id}`,
        timestamp: sub.submitted_at,
        sortKey: parseIsoMs(sub.submitted_at),
        kind: 'exam',
        tag: '测验记录',
        title: sub.quiz_title,
        subject: sub.subject,
        meta: gradeState(sub.status) !== 'graded' ? gradeLabel(sub.status) : `实得 ${sub.total_score} / ${sub.max_score} 分（${sub.accuracy_pct}%）`,
        href: `/exams/review/${sub.submission_id}`,
      })
    }

    return records.sort((a, b) => b.sortKey - a.sortKey).slice(0, 6)
  }, [assignments, myActivity.data, room])

  // Student's own join record from detail.members (strictly self)
  const myMemberRecord = useMemo(
    () => room?.members.find((m) => m.student_id === user.id),
    [room?.members, user.id],
  )

  const classSelectOptions = useMemo<SelectFieldOption[]>(
    () =>
      classes.map((c) => ({
        value: String(c.id),
        label: plainMathLabel(c.name),
        hint: `${c.teacher_name} · ${subjectFolioLabel[c.subject] || '数理化'}`,
      })),
    [classes],
  )

  const cleanDescription = room?.description
    ? sanitizeClassCopy(room.description).trim()
    : ''

  // Initial loading
  if (list.loading && !list.data) {
    return (
      <div className="mx-auto max-w-[820px] py-8">
        <Loading />
      </div>
    )
  }

  // 0 Classes State — Serene Cotton Paper Invite Card
  if (!list.loading && classes.length === 0) {
    return (
      <div className={embedded ? 'py-6' : 'mx-auto max-w-[820px] py-8'}>
        <ErrorNotice error={list.error} retry={list.reload} />

        <section className="folio-class-entry">
          <FolioFigure instrument="orrery" />
          <div>
          <div className="orrery-section-num mb-2">我的班级</div>
          <h2
            className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            加入你的班级
          </h2>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--muted)]">
            输入任课老师提供的 6 位邀请码，同步接收本周互动实验任务与个人薄弱点练习。
          </p>

          <form onSubmit={handleJoinSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="student-join-code-empty"
                className="block text-caption font-medium text-[var(--ink-2)]"
              >
                6 位班级邀请码
              </label>
              <div className="flex items-stretch gap-2.5">
                <input
                  id="student-join-code-empty"
                  className="field flex-1 font-mono text-[15px] tracking-[0.22em] uppercase"
                  required
                  pattern="[A-Za-z0-9]{6}"
                  maxLength={6}
                  placeholder="例如 ZX8K2M"
                  aria-label="6 位班级邀请码"
                  aria-invalid={Boolean(joinError)} aria-describedby={joinError ? "join-error" : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  value={inviteCode}
                  onChange={(e) => {
                    setJoinError('')
                    setInviteCode(e.target.value.replace(/\s+/g, '').toUpperCase())
                  }}
                />
                <TactileButton
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={joining}
                >
                  加入班级
                </TactileButton>
              </div>
            </div>
            <div id="join-error"><ErrorNotice error={joinError} /></div>
          </form>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div
      className={
        embedded
          ? 'mx-auto max-w-[860px] space-y-8 pb-12 pt-1'
          : 'mx-auto max-w-[860px] space-y-8 pb-14 pt-2'
      }
    >
      <ErrorNotice error={list.error} retry={list.reload} />
      <ErrorNotice error={detail.error} retry={detail.reload} />

      {detail.loading && !room ? (
        <Loading />
      ) : room ? (
        <>
          {/* Single Clean Editorial Masthead — Class Name Rendered ONCE */}
          <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div className="min-w-0 space-y-1.5">
              <h2
                className="m-0 text-[24px] sm:text-[26px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                <MathText text={room.name} />
              </h2>
              <p className="m-0 text-[13.5px] text-[var(--muted)]">
                {room.teacher_name} · {subjectFolioLabel[room.subject] || '数理化'}
              </p>
              {cleanDescription && (
                <p className="m-0 pt-0.5 text-[13px] leading-relaxed text-[var(--ink-2)] max-w-[56ch]">
                  <MathText text={cleanDescription} />
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {classes.length > 1 && (
                <SelectField
                  value={String(room.id)}
                  onChange={(val) => setSelectedId(Number(val))}
                  options={classSelectOptions}
                  size="sm"
                  ariaLabel="切换班级"
                  className="min-w-[148px]"
                />
              )}

              <OriginPopover
                open={joinPopoverOpen}
                onOpenChange={(next) => {
                  setJoinPopoverOpen(next)
                  if (!next) setJoinError('')
                }}
                side="bottom"
                align="end"
                sideOffset={8}
                ariaLabel="输入邀请码加入其他班级"
                contentClassName="w-[300px] p-4"
                trigger={
                  <TactileButton
                    variant="outline"
                    size="sm"
                    iconLeft={<Plus size={14} />}
                  >
                    加入其他班级
                  </TactileButton>
                }
              >
                <form onSubmit={handleJoinSubmit} className="space-y-3">
                  <div>
                    <div
                      className="text-[14px] font-semibold text-[var(--ink)]"
                      style={{ fontFamily: 'var(--font-serif)' }}
                    >
                      加入其他班级
                    </div>
                    <p className="mt-0.5 text-caption text-[var(--muted)]">
                      输入任课老师提供的 6 位班级邀请码
                    </p>
                  </div>
                  <input
                    className="field w-full font-mono text-sm tracking-[0.2em] uppercase"
                    autoFocus
                    required
                    pattern="[A-Za-z0-9]{6}"
                    maxLength={6}
                    placeholder="6 位邀请码"
                    aria-label="其他班级邀请码"
                    aria-invalid={Boolean(joinError)} aria-describedby={joinError ? "join-error" : undefined}
                    autoComplete="off"
                    spellCheck={false}
                    value={inviteCode}
                    onChange={(e) => {
                      setJoinError('')
                      setInviteCode(
                        e.target.value.replace(/\s+/g, '').toUpperCase(),
                      )
                    }}
                  />
                  <div id="join-error"><ErrorNotice error={joinError} /></div>
                  <div className="flex justify-end gap-2 pt-0.5">
                    <TactileButton
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={joining}
                      onClick={() => setJoinPopoverOpen(false)}
                    >
                      取消
                    </TactileButton>
                    <TactileButton
                      type="submit"
                      variant="primary"
                      size="xs"
                      loading={joining}
                    >
                      确认加入
                    </TactileButton>
                  </div>
                </form>
              </OriginPopover>

              <TactileButton
                variant="ghost"
                size="sm"
                aria-label="刷新班级内容"
                title="刷新班级内容"
                disabled={isRefreshing}
                onClick={reloadAll}
                iconLeft={
                  <RefreshCw
                    size={14}
                    className={isRefreshing ? 'animate-spin' : undefined}
                  />
                }
              >
                刷新
              </TactileButton>
            </div>
          </header>

          <ErrorNotice error={heatmap.error} retry={heatmap.reload} />

          {/* 本周实验与任务 */}
          <section className="space-y-3.5" aria-labelledby="student-sec-assignments">
            <div className="flex items-baseline justify-between gap-3">
              <div className="flex items-baseline gap-2.5">
                <h3
                  id="student-sec-assignments"
                  className="m-0 text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  本周实验与任务
                </h3>
              </div>
              {assignments.length > 0 && (
                <span className="text-caption text-[var(--muted)] orrery-tabular">
                  <button className="link mr-3" aria-pressed={unopenedOnly} onClick={()=>setUnopenedOnly(v=>!v)}>
                    {unopenedOnly ? '查看全部' : '只看未加入'}
                  </button>
                  共 {assignments.length} 项
                </span>
              )}
            </div>

            {heatmap.loading && !mapData ? (
              <Loading />
            ) : assignments.length === 0 ? (
              <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] px-5 py-4 text-[13.5px] text-[var(--muted)]">
                老师暂未发布新的实验任务
              </div>
            ) : (
              <div className="folio-tasks">
                {unopenedOnly && assignments.every(a=>forkedSessionBySlug.has(a.share_slug)) &&
                  <p className="folio-status bg-[var(--bg)] px-3">全部实验都已加入学习记录。<button onClick={()=>setUnopenedOnly(false)}>查看全部</button></p>}
                {assignments.filter(a=>!unopenedOnly || !forkedSessionBySlug.has(a.share_slug)).map((a) => {
                  const subjTone = subjectBadgeTone(a.subject)
                  const existingSession = forkedSessionBySlug.get(a.share_slug)
                  const isOpening = openingSlug === a.share_slug
                  const publishedLabel = formatShortDate(a.created_at)

                  return (
                    <article
                      key={a.id}
                      className="rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)] transition-colors hover:border-[var(--line-strong)]"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2 text-caption">
                            <span
                              className="inline-flex items-center rounded-[var(--radius-xs)] border px-2 py-0.5 text-caption font-medium"
                              style={{
                                background: subjTone.bg,
                                color: subjTone.color,
                                borderColor: subjTone.border,
                              }}
                            >
                              {subjectName[a.subject] || a.subject}
                            </span>
                            {a.teacher_verified && (
                              <span className="inline-flex items-center gap-1 text-caption font-medium text-[var(--emerald)]">
                                <CheckCircle2 size={12} />
                                教研认证
                              </span>
                            )}
                            {existingSession && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--emerald-soft)] px-2 py-0.5 text-caption font-medium text-[var(--emerald)]">
                                已加入学习记录
                              </span>
                            )}
                            {publishedLabel && (
                              <span className="text-caption text-[var(--muted)] orrery-tabular">
                                {publishedLabel} 发布
                              </span>
                            )}
                          </div>

                          <h4
                            className="m-0 text-[16px] font-semibold leading-snug text-[var(--ink)]"
                            style={{ fontFamily: 'var(--font-serif)' }}
                          >
                            <MathText text={a.title} />
                          </h4>

                          {a.instructions && (
                            <div className="orrery-marginalia">
                              <span className="mr-1.5 font-medium text-[var(--ink-2)]">
                                老师的要求：
                              </span>
                              <MathText text={sanitizeClassCopy(a.instructions)} />
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-row items-center gap-2 sm:flex-col sm:items-end">
                          <TactileButton
                            variant="primary"
                            size="sm"
                            loading={isOpening}
                            disabled={Boolean(openingSlug) && !isOpening}
                            iconRight={<ArrowUpRight size={14} />}
                            onClick={() => void openAssignment(a)}
                          >
                            {isOpening ? '正在打开…' : existingSession ? '继续实验' : '打开实验'}
                          </TactileButton>
                          <button
                            type="button"
                            className="link px-1.5 py-1 text-caption text-[var(--muted)] hover:text-[var(--ink)]"
                            onClick={() => navigate(`/share/${a.share_slug}`)}
                          >
                            <ExternalLink size={12} />
                            独立预览
                          </button>
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>

          {/* 值得再练的薄弱点 */}
          <section className="space-y-3.5" aria-labelledby="student-sec-weak">
            <div className="flex items-baseline gap-2.5">
              <h3
                id="student-sec-weak"
                className="m-0 text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                值得再练的薄弱点
              </h3>
            </div>

            {heatmap.loading && !mapData ? (
              <Loading />
            ) : weakFocusItems.length === 0 ? (
              <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] px-5 py-4 text-[13.5px] text-[var(--muted)]">
                当前没有待巩固的薄弱点，保持节奏即可。
              </div>
            ) : (
              <div className="divide-y divide-[var(--line)] rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-sm)]">
                {weakFocusItems.map((item) => {
                  const dotColor =
                    item.priority === 1
                      ? 'var(--vermilion)'
                      : item.priority === 2
                        ? 'var(--brass)'
                        : 'var(--indigo)'
                  const badgeBg =
                    item.priority === 1
                      ? 'var(--vermilion-soft)'
                      : item.priority === 2
                        ? 'var(--brass-soft)'
                        : 'var(--indigo-soft)'
                  const badgeColor =
                    item.priority === 1
                      ? 'var(--vermilion)'
                      : item.priority === 2
                        ? 'color-mix(in srgb, var(--brass) 84%, var(--ink))'
                        : 'var(--indigo)'

                  return (
                    <div
                      key={item.key}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: dotColor }}
                            aria-hidden="true"
                          />
                          <strong className="text-[14.5px] font-medium text-[var(--ink)]">
                            <MathText text={item.topic} />
                          </strong>
                          {item.subject && subjectName[item.subject] && (
                            <span className="text-caption text-[var(--muted)]">
                              {subjectName[item.subject]}
                            </span>
                          )}
                          <span
                            className="inline-flex items-center rounded-full px-2 py-0.5 text-caption font-medium"
                            style={{ background: badgeBg, color: badgeColor }}
                          >
                            {item.badgeText}
                          </span>
                        </div>
                        <p className="m-0 pl-4 text-caption text-[var(--muted)]">
                          {item.reason}
                        </p>
                      </div>

                      <TactileButton
                        variant="outline"
                        size="xs"
                        iconLeft={<MessageCircle size={13} />}
                        iconRight={<ArrowUpRight size={13} />}
                        onClick={() =>
                          navigate(buildLearnFocusUrl(item.topic, item.subject))
                        }
                      >
                        去讲堂攻克
                      </TactileButton>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* 我的近期记录 */}
          <section className="space-y-3.5" aria-labelledby="student-sec-records">
            <div className="flex items-baseline gap-2.5">
              <h3
                id="student-sec-records"
                className="m-0 text-[17px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                我的近期记录
              </h3>
            </div>

            {myMasteredConcepts.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-caption">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--emerald)]">
                  <CheckCircle2 size={14} />
                  已通过迁移检验
                </span>
                {myMasteredConcepts.map((c) => (
                  <span
                    key={c.key}
                    className="inline-flex items-center rounded-[var(--radius-xs)] border px-2 py-0.5 text-caption"
                    style={{
                      background: 'var(--emerald-soft)',
                      borderColor:
                        'color-mix(in srgb, var(--emerald) 30%, transparent)',
                      color: 'var(--emerald)',
                    }}
                  >
                    <MathText text={c.label} />
                  </span>
                ))}
              </div>
            )}

            {recentRecords.length === 0 ? (
              <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] px-5 py-4 text-[13.5px] text-[var(--muted)]">
                {myMemberRecord?.joined_at ? (
                  <div className="flex items-center justify-between gap-3">
                    <span>已加入本班级，打开上方实验或完成讲堂推演后会自动记录轨迹。</span>
                    <span className="shrink-0 text-caption orrery-tabular">
                      {formatShortDate(myMemberRecord.joined_at)} 加入
                    </span>
                  </div>
                ) : (
                  '暂无近期实操记录，点击上方「打开实验」即可自动记录学习进度。'
                )}
              </div>
            ) : (
              <ol className="relative m-0 list-none space-y-0 border-l border-[var(--line)] pl-5">
                {recentRecords.map((rec, idx) => {
                  const Icon =
                    rec.kind === 'lab'
                      ? FlaskConical
                      : rec.kind === 'exam'
                        ? ClipboardCheck
                        : BookOpen
                  const dotColor =
                    rec.kind === 'lab'
                      ? 'var(--emerald)'
                      : rec.kind === 'exam'
                        ? 'var(--indigo)'
                        : 'var(--brass)'
                  return (
                    <li
                      key={rec.id}
                      className={
                        'relative py-3' +
                        (idx > 0 ? ' border-t border-[var(--line)]/65' : '')
                      }
                    >
                      <span
                        className="absolute -left-[25px] top-[18px] h-2.5 w-2.5 rounded-full border-2 border-[var(--bg)]"
                        style={{ background: dotColor }}
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        onClick={() => navigate(rec.href)}
                        className="group flex w-full flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2 py-1 -mx-2 text-left transition-colors hover:bg-[var(--surface-2)]"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Icon
                              size={13}
                              className="shrink-0 text-[var(--muted)]"
                              aria-hidden="true"
                            />
                            <span className="text-caption font-medium text-[var(--muted)]">
                              {rec.tag}
                            </span>
                            {rec.subject && subjectName[rec.subject] && (
                              <span className="text-caption text-[var(--muted)]">
                                · {subjectName[rec.subject]}
                              </span>
                            )}
                            <span className="truncate text-[14px] font-medium text-[var(--ink)] group-hover:text-[var(--indigo)]">
                              <MathText text={rec.title} />
                            </span>
                          </div>
                          <div className="text-caption text-[var(--muted)]">
                            {rec.meta}
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 text-caption text-[var(--muted)] orrery-tabular shrink-0">
                          {formatDateTime(rec.timestamp)}
                          <ArrowUpRight
                            size={13}
                            className="opacity-60 transition-opacity group-hover:opacity-100 group-hover:text-[var(--indigo)]"
                          />
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            )}
          </section>

          {/* Quiet Footer Action */}
          <footer className="flex items-center justify-end border-t border-[var(--line)] pt-4">
            <button
              type="button"
              disabled={leaving}
              onClick={() => void handleLeaveClass()}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-xs)] px-2 py-1 text-caption text-[var(--muted)] transition-colors hover:bg-[var(--crimson-soft)] hover:text-[var(--crimson)]"
            >
              <LogOut size={13} />
              {leaving ? '正在退出…' : '退出当前班级'}
            </button>
          </footer>
        </>
      ) : null}
    </div>
  )
}
