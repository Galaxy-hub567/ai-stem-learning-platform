import { useMemo, useState } from 'react'
import { FolioFigure } from '../design/FolioFigure'
import '../teacher/teacher.css'
import '../teacher/folio.css'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FlaskConical,
  Grid2x2,
  Plus,
  RefreshCw,
  Send,
  FilePenLine,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import {
  NumberTicker,
  NumberTickerGroup,
  OriginPopover,
  ScrollArea,
  SearchCombobox,
  SelectField,
  SpatialModal,
  TactileButton,
  confirmAction,
} from '../design'
import {
  Empty,
  ErrorNotice,
  Loading,
  MathText,
  plainMathLabel,
  useLoad,
  useWorkspace,
} from '../ui'
import type { ClassroomCreateRequest, ClassroomOut } from '../types'
import { subjects } from '../student/Practice'
import {
  CLASSROOM_API,
  GRADE_SELECT_OPTIONS,
  SUBJECT_SELECT_OPTIONS,
  buildGalleryComboboxOptions,
  buildProvinceComboboxOptions,
  formatDateTime,
  heatmapCellTone,
  pct,
  sanitizeClassCopy,
  subjectBadgeTone,
  subjectName,
  type ClassroomDetail,
  type ClassroomMemberRow,
  type GalleryOption,
  type HeatmapAssignment,
  type HeatmapPayload,
} from './types'

interface SelectedCellEvidence {
  studentId: string
  student: string
  grade: string
  conceptKey: string
  conceptLabel: string
  subject: string
  state: 0 | 1 | 2 | 3
  label: string
  wrongs: number
  transferVerified: boolean
}

export default function TeacherClassroom({ embedded = false }: { embedded?: boolean }) {
  const { user, provinces, notify } = useWorkspace()
  const navigate = useNavigate()

  const [selectedId, setSelectedId] = useState<number | undefined>()
  const [memberQuery, setMemberQuery] = useState('')
  const [needsPractice, setNeedsPractice] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createName, setCreateName] = useState('')
  const [createSubject, setCreateSubject] =
    useState<NonNullable<ClassroomCreateRequest['subject']>>('all')
  const [createGrade, setCreateGrade] =
    useState<NonNullable<ClassroomCreateRequest['grade']>>('高三')
  const [createProvince, setCreateProvince] = useState(
    () => user.province_code || 'ALL',
  )
  const [createDesc, setCreateDesc] = useState('')

  const [assigning, setAssigning] = useState(false)
  const [assignSlug, setAssignSlug] = useState('')
  const [assignNote, setAssignNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [forkingId, setForkingId] = useState<number | null>(null)
  const [copiedCode, setCopiedCode] = useState('')
  const [error, setError] = useState('')
  const [selectedCell, setSelectedCell] = useState<SelectedCellEvidence | null>(
    null,
  )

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
  const galleryCards = useLoad(
    async () =>
      assigning
        ? (
            await api.get<{ items: GalleryOption[] }>(
              '/api/shares/gallery?sort=featured',
            )
          ).data.items
        : [],
    [assigning],
  )

  const room = detail.data
  const members = useMemo(() => {
    const term = memberQuery.trim().toLowerCase()
    return (room?.members ?? []).filter(m =>
      (!needsPractice || m.unmastered_wrongs > 0) &&
      (!term || [m.display_name, m.username, m.student_id].some(s => s?.toLowerCase().includes(term))),
    )
  }, [room, memberQuery, needsPractice])
  function resetRoster() {
    setMemberQuery('')
    setNeedsPractice(false)
  }
  const mapData = heatmap.data
  const isRefreshing = list.loading || detail.loading || heatmap.loading

  const provinceOptions = useMemo(
    () => buildProvinceComboboxOptions(provinces),
    [provinces],
  )
  const galleryOptions = useMemo(
    () => buildGalleryComboboxOptions(galleryCards.data ?? []),
    [galleryCards.data],
  )
  const effectiveAssignSlug = assignSlug || galleryCards.data?.[0]?.slug || ''

  const conceptByKey = useMemo(() => {
    const map = new Map<string, HeatmapPayload['concepts'][number]>()
    for (const c of mapData?.concepts ?? []) {
      map.set(c.key, c)
    }
    return map
  }, [mapData?.concepts])

  const provinceNameByCode = useMemo(() => {
    const map = new Map<string, string>()
    map.set('ALL', '全国通用')
    for (const p of provinces) {
      map.set(p.code, p.name)
    }
    return map
  }, [provinces])

  function reloadAll() {
    list.reload()
    detail.reload()
    heatmap.reload()
  }

  function openCreateModal() {
    setError('')
    setCreateName('')
    setCreateSubject('all')
    setCreateGrade('高三')
    setCreateProvince(user.province_code || 'ALL')
    setCreateDesc('')
    setCreating(true)
  }

  function openAssignModal(defaultNote?: string) {
    setAssignNote(
      defaultNote ??
        '请完成交互参数探究并点击「打开实验」进入讲堂完成推演与迁移检验。',
    )
    setAssignSlug('')
    setAssigning(true)
  }

  async function submitCreateClass(e: React.FormEvent) {
    e.preventDefault()
    const cleanName = createName.trim()
    if (cleanName.length < 2) {
      setError('班级名称至少需要 2 个字符。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const payload: ClassroomCreateRequest = {
        name: cleanName,
        subject: createSubject,
        grade: createGrade,
        province_code: createProvince || 'ALL',
        description: createDesc.trim(),
      }
      const { data } = await api.post<ClassroomOut>(CLASSROOM_API, payload)
      resetRoster()
      setSelectedId(data.id)
      setCreating(false)
      reloadAll()
      notify('班级已创建并生成邀请码')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function removeMemberOrDisband(student?: ClassroomMemberRow) {
    if (!room || busy) return
    const ok = student
      ? await confirmAction({
          title: `移出「${student.display_name}」？`,
          description: `将从「${plainMathLabel(room.name)}」花名册中移出该学生，此操作无法撤销。`,
          confirmLabel: '确认移出',
          cancelLabel: '取消',
          tone: 'danger',
        })
      : await confirmAction({
          title: `解散「${plainMathLabel(room.name)}」？`,
          description: '解散后将同时移除全部班级成员关联与已派发实验任务，此操作无法撤销。',
          confirmLabel: '确认解散',
          cancelLabel: '取消',
          tone: 'danger',
        })

    if (!ok) return
    setBusy(true)
    try {
      await api.delete(
        `${CLASSROOM_API}/${room.id}${student ? `/members/${encodeURIComponent(student.student_id)}` : ''}`,
      )
      list.reload()
      if (student) {
        setSelectedCell((prev) =>
          prev?.studentId === student.student_id ? null : prev,
        )
        detail.reload()
        heatmap.reload()
        notify(`已移出 ${student.display_name}`)
      } else {
        setSelectedCell(null)
        resetRoster()
        setSelectedId(undefined)
        notify('班级已解散')
      }
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function submitAssignment(e: React.FormEvent) {
    e.preventDefault()
    if (!room || !effectiveAssignSlug) return
    setBusy(true)
    try {
      await api.post(`${CLASSROOM_API}/${room.id}/assignments`, {
        share_slug: effectiveAssignSlug,
        instructions: assignNote.trim(),
      })
      notify('已布置互动实验到班级')
      setAssigning(false)
      setAssignNote('')
      setAssignSlug('')
      heatmap.reload()
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function removeAssignment(a: HeatmapAssignment) {
    if (!room || busy) return
    const ok = await confirmAction({
      title: '撤回该班级互动实验任务？',
      description: `撤回「${plainMathLabel(a.title)}」后，学生端本周任务列表将不再展示该实验。`,
      confirmLabel: '确认撤回',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (!ok) return
    setBusy(true)
    try {
      await api.delete(`${CLASSROOM_API}/${room.id}/assignments/${a.id}`)
      notify('已撤回实验任务')
      heatmap.reload()
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function forkAssignment(a: HeatmapAssignment) {
    if (forkingId !== null) return
    setForkingId(a.id)
    try {
      const { data } = await api.post<{ session_id: number }>(
        `/api/shares/${a.share_slug}/fork`,
      )
      notify(`已复刻「${plainMathLabel(a.title)}」，进入讲堂演示…`)
      navigate(`/learn/${data.session_id}`)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setForkingId(null)
    }
  }

  async function copyInviteCode(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopiedCode(code)
      notify('邀请码已复制')
      window.setTimeout(() => {
        setCopiedCode((curr) => (curr === code ? '' : curr))
      }, 1800)
    } catch {
      notify(`请手动复制邀请码 ${code}`, 'error')
    }
  }

  const pageHeading = '班级管理'
  const pageDescription =
    '在热力图里查看学生的薄弱知识点，为班级布置实验。'

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <TactileButton
        variant="outline"
        size="sm"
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
      <TactileButton
        variant="primary"
        size="sm"
        iconLeft={<Plus size={14} />}
        onClick={openCreateModal}
      >
        创建班级
      </TactileButton>
    </div>
  )

  return (
    <div className="tw-page tw-folio tw-classes pb-12 md:pb-6">
      {embedded ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2
              className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              {pageHeading}
            </h2>
            <p className="m-0 text-[13.5px] text-[var(--muted)]">
              {pageDescription}
            </p>
          </div>
          {headerActions}
        </div>
      ) : (
        <header className="tw-masthead">
          <FolioFigure instrument="orrery" />
          <div className="tw-masthead__copy">
            <div className="tw-masthead__kicker"><span className="orrery-section-num">授课班级</span></div>
            <h1 className="tw-masthead__title">{pageHeading}</h1>
            <p className="tw-masthead__desc">{pageDescription}</p>
          </div>
          <div className="tw-masthead__actions">{headerActions}</div>
        </header>
      )}

      {/* Create Classroom Modal — v6 SelectField & SearchCombobox */}
      <SpatialModal
        open={creating}
        onOpenChange={(next) => {
          if (!next && !busy) {
            setCreating(false)
            setError('')
          }
        }}
        title="创建班级"
        description="创建后自动生成 6 位专属邀请码，学生输入即可加入本班。"
        size="md"
      >
        <form className="space-y-4" onSubmit={submitCreateClass}>
          <div className="space-y-1.5">
            <label
              htmlFor="teacher-create-name"
              className="block text-caption font-medium text-[var(--ink-2)]"
            >
              班级名称
            </label>
            <input
              id="teacher-create-name"
              name="name"
              autoFocus
              required
              minLength={2}
              maxLength={128}
              className="field w-full"
              placeholder="如 高三（1）班"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span
                id="teacher-create-subject-label"
                className="block text-caption font-medium text-[var(--ink-2)]"
              >
                学科
              </span>
              <SelectField
                name="subject"
                ariaLabelledBy="teacher-create-subject-label"
                value={createSubject}
                onChange={(val) =>
                  setCreateSubject(
                    val as NonNullable<ClassroomCreateRequest['subject']>,
                  )
                }
                options={SUBJECT_SELECT_OPTIONS}
                className="w-full"
              />
            </div>

            <div className="space-y-1.5">
              <span
                id="teacher-create-grade-label"
                className="block text-caption font-medium text-[var(--ink-2)]"
              >
                年级
              </span>
              <SelectField
                name="grade"
                ariaLabelledBy="teacher-create-grade-label"
                value={createGrade}
                onChange={(val) =>
                  setCreateGrade(
                    val as NonNullable<ClassroomCreateRequest['grade']>,
                  )
                }
                options={GRADE_SELECT_OPTIONS}
                className="w-full"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span
              id="teacher-create-province-label"
              className="block text-caption font-medium text-[var(--ink-2)]"
            >
              考区
            </span>
            <SearchCombobox
              name="province_code"
              ariaLabel="选择班级考区"
              ariaLabelledBy="teacher-create-province-label"
              value={createProvince}
              onChange={setCreateProvince}
              options={provinceOptions}
              placeholder="选择考区…"
              searchPlaceholder="搜索省市或考卷类型…"
              emptyText="未找到匹配考区"
              className="w-full"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="teacher-create-desc"
              className="block text-caption font-medium text-[var(--ink-2)]"
            >
              班级简介（可选）
            </label>
            <textarea
              id="teacher-create-desc"
              className="field w-full"
              name="description"
              rows={2}
              maxLength={500}
              placeholder="简要说明本班教学安排或复习重点…"
              value={createDesc}
              onChange={(e) => setCreateDesc(e.target.value)}
            />
          </div>

          <ErrorNotice error={error} />

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--line)]">
            <TactileButton
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setCreating(false)
                setError('')
              }}
            >
              取消
            </TactileButton>
            <TactileButton
              type="submit"
              variant="primary"
              size="sm"
              loading={busy}
            >
              创建并生成邀请码
            </TactileButton>
          </div>
        </form>
      </SpatialModal>

      {/* Assign Interactive Experiment Modal — v6 SearchCombobox */}
      <SpatialModal
        open={assigning && Boolean(room)}
        onOpenChange={(next) => {
          if (!next && !busy) setAssigning(false)
        }}
        title={room ? `向「${plainMathLabel(room.name)}」布置互动实验` : '布置互动实验'}
        description="从科学展馆选择已校验的交互实验，学生端将立即收到本周实验任务。"
        size="md"
      >
        <form className="space-y-4" onSubmit={submitAssignment}>
          <div className="space-y-1.5">
            <span
              id="teacher-assign-experiment-label"
              className="block text-caption font-medium text-[var(--ink-2)]"
            >
              选择交互实验卡片
            </span>
            {galleryCards.loading && !galleryCards.data?.length ? (
              <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5 text-caption text-[var(--muted)]">
                正在加载精选实验列表…
              </div>
            ) : (
              <SearchCombobox
                name="share_slug"
                ariaLabel="选择要派发的交互实验"
                ariaLabelledBy="teacher-assign-experiment-label"
                value={effectiveAssignSlug}
                onChange={setAssignSlug}
                options={galleryOptions}
                placeholder="选择实验卡片…"
                searchPlaceholder="按标题、学科或教研认证检索…"
                emptyText="暂无匹配的实验卡片"
                disabled={busy || !galleryOptions.length}
                className="w-full"
              />
            )}
            <ErrorNotice error={galleryCards.error} retry={galleryCards.reload} />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="teacher-assign-note"
              className="block text-caption font-medium text-[var(--ink-2)]"
            >
              课堂 / 课后探究要求
            </label>
            <textarea
              id="teacher-assign-note"
              className="field w-full"
              rows={3}
              maxLength={800}
              value={assignNote}
              onChange={(e) => setAssignNote(e.target.value)}
              placeholder="例如：请拖动参数验证临界条件，并在讲堂中通过 1 道迁移题点亮星图。"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--line)]">
            <TactileButton
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setAssigning(false)}
            >
              取消
            </TactileButton>
            <TactileButton
              type="submit"
              variant="primary"
              size="sm"
              loading={busy}
              disabled={!effectiveAssignSlug}
              iconLeft={<Send size={13} />}
            >
              {busy ? '派发中…' : '派发给全班'}
            </TactileButton>
          </div>
        </form>
      </SpatialModal>

      {!creating && <ErrorNotice error={error} />}
      <ErrorNotice error={list.error} retry={list.reload} />
      {list.loading && !list.data && <Loading />}

      {!list.loading && classes.length === 0 && (
        <Empty
          motif="wave" title="创建你的第一个班级"
          description="邀请学生加入后，可以查看班级的薄弱考点，布置对应的实验。"
        />
      )}

      {classes.length > 0 && (
        <div className="class-layout">
          {/* Teacher Cohort Selector Rail */}
          <aside className="stack !gap-2.5" aria-label="我的授课班级">
            <div className="px-1 text-caption font-semibold uppercase tracking-[0.06em] text-[var(--muted)]">
              授课班级（{classes.length}）
            </div>
            {classes.map((c) => {
              const isSelected = selected?.id === c.id
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={isSelected}
                  className="class-choice card text-left !p-4"
                  onClick={() => {
                    resetRoster()
                    setSelectedCell(null)
                    setSelectedId(c.id)
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <strong className="text-[14.5px] leading-snug text-[var(--ink)]">
                      <MathText text={c.name} />
                    </strong>
                    <span className="shrink-0 rounded-[var(--radius-xs)] border border-[var(--line)] bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-caption tracking-wider text-[var(--ink-2)]">
                      {c.invite_code}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-caption text-[var(--muted)] orrery-tabular">
                    <span className="inline-flex items-center gap-1">
                      <Users size={13} />
                      {c.member_count} 人
                    </span>
                    <span>·</span>
                    <span>均分率 {pct(c.avg_accuracy_pct)}</span>
                  </div>
                </button>
              )
            })}
          </aside>

          {/* Main Teacher Workbench */}
          <div className="stack min-w-0">
            <ErrorNotice error={detail.error} retry={detail.reload} />
            {detail.loading && !room && <Loading />}

            {room && (
              <>
                {/* Classroom Masthead + Linear-Grade Telemetry KPI Strip */}
                <section className="card space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <h2
                        className="m-0 text-[21px] font-semibold tracking-[-0.02em] text-[var(--ink)]"
                        style={{ fontFamily: 'var(--font-serif)' }}
                      >
                        <MathText text={room.name} />
                      </h2>
                      <p className="m-0 text-caption text-[var(--muted)] orrery-tabular">
                        {room.grade} · {subjects[room.subject] || '数理化综合'} ·{' '}
                        {provinceNameByCode.get(room.province_code) ||
                          room.province_code}{' '}
                        · 均分率 {pct(room.avg_accuracy_pct)}
                      </p>
                      {room.description && (
                        <p className="m-0 pt-1 text-[13px] leading-relaxed text-[var(--ink-2)]">
                          <MathText text={sanitizeClassCopy(room.description)} />
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <TactileButton
                        variant="outline"
                        size="sm"
                        onClick={() => void copyInviteCode(room.invite_code)}
                        iconLeft={
                          copiedCode === room.invite_code ? (
                            <Check size={14} className="text-[var(--emerald)]" />
                          ) : (
                            <Copy size={14} />
                          )
                        }
                      >
                        邀请码{' '}
                        <span className="font-mono font-semibold tracking-[0.14em] text-[var(--indigo)]">
                          {room.invite_code}
                        </span>
                      </TactileButton>

                      <TactileButton
                        variant="primary"
                        size="sm"
                        iconLeft={<Plus size={14} />}
                        onClick={() => openAssignModal()}
                      >
                        布置互动实验
                      </TactileButton>
                    </div>
                  </div>

                  {mapData && (
                    <NumberTickerGroup>
                      <div className="grid grid-cols-2 gap-2.5 border-t border-[var(--line)] pt-3.5 sm:grid-cols-4">
                        <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
                          <div className="text-caption font-medium text-[var(--muted)]">
                            在班学生
                          </div>
                          <div className="mt-1 text-[20px] font-semibold leading-none text-[var(--ink)]">
                            <NumberTicker value={mapData.summary.student_count} suffix=" 人" />
                          </div>
                        </div>

                        <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
                          <div className="text-caption font-medium text-[var(--muted)]">
                            追踪知识点
                          </div>
                          <div className="mt-1 text-[20px] font-semibold leading-none text-[var(--ink)]">
                            <NumberTicker value={mapData.summary.concept_count} suffix=" 项" />
                          </div>
                        </div>

                        <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
                          <div className="text-caption font-medium text-[var(--muted)]">
                            高危共性误区
                          </div>
                          <div
                            className="mt-1 text-[20px] font-semibold leading-none"
                            style={{
                              color:
                                mapData.summary.high_risk_concepts > 0
                                  ? 'var(--vermilion)'
                                  : 'var(--ink)',
                            }}
                          >
                            <NumberTicker
                              value={mapData.summary.high_risk_concepts}
                              suffix=" 项"
                            />
                          </div>
                        </div>

                        <div className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5">
                          <div className="text-caption font-medium text-[var(--muted)]">
                            迁移校验掌握率
                          </div>
                          <div
                            className="mt-1 text-[20px] font-semibold leading-none"
                            style={{ color: 'var(--emerald)' }}
                          >
                            <NumberTicker
                              value={mapData.summary.avg_mastery_pct}
                              suffix="%"
                            />
                          </div>
                        </div>
                      </div>
                    </NumberTickerGroup>
                  )}
                </section>

                {/* Student × Concept Misconception Heatmap Matrix */}
                <section className="card space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="section-title m-0 inline-flex items-center gap-1.5">
                          <Grid2x2
                            size={16}
                            style={{ color: 'var(--vermilion)' }}
                          />
                          班级共性误区热力矩阵（学生 × 知识点）
                        </h3>
                      </div>
                      <p className="mt-1 text-caption text-[var(--muted)]">
                        综合全班待巩固错题、知识星图与迁移记录生成；悬停列标题查看完整知识点，点击格子查看诊断证据。
                      </p>
                    </div>

                    {/* Style C Pigment Legend */}
                    <div className="flex flex-wrap items-center gap-1.5 text-caption">
                      {([1, 2, 3, 0] as const).map((stateCode) => {
                        const tone = heatmapCellTone(stateCode)
                        return (
                          <span
                            key={stateCode}
                            className="inline-flex items-center rounded-[var(--radius-xs)] border px-2 py-0.5 font-medium"
                            style={{
                              background: tone.bg,
                              borderColor: tone.border,
                              color: tone.color,
                            }}
                          >
                            {tone.badgeLabel}
                          </span>
                        )
                      })}
                    </div>
                  </div>

                  {heatmap.error && (
                    <ErrorNotice error={heatmap.error} retry={heatmap.reload} />
                  )}
                  {heatmap.loading && !mapData && <Loading />}

                  {mapData && mapData.concepts.length === 0 && (
                    <p className="m-0 text-sm text-[var(--muted)]">
                      班级暂无错题或星图学习实证。学生在讲堂完成迁移检验或提交测验后，热力矩阵会自动点亮。
                    </p>
                  )}

                  {mapData && mapData.concepts.length > 0 && (
                    <>
                      {/* High-risk Callout Bar */}
                      {mapData.concepts.some((c) => c.severity === 'high') && (
                        <div
                          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border px-3.5 py-2.5"
                          style={{
                            background: 'var(--vermilion-soft)',
                            borderColor:
                              'color-mix(in srgb, var(--vermilion) 36%, transparent)',
                          }}
                        >
                          <div className="flex items-start gap-2 text-caption leading-5 text-[var(--ink)]">
                            <AlertTriangle
                              size={15}
                              className="mt-0.5 shrink-0"
                              style={{ color: 'var(--vermilion)' }}
                            />
                            <div>
                              <strong style={{ color: 'var(--vermilion)' }}>
                                共性误区预警：
                              </strong>
                              {mapData.concepts
                                .filter((c) => c.severity === 'high')
                                .slice(0, 3)
                                .map(
                                  (c) =>
                                    `「${plainMathLabel(c.label)}」（${c.misconception_students}人卡点）`,
                                )
                                .join('、')}
                            </div>
                          </div>

                          <TactileButton
                            variant="vermilion"
                            size="xs"
                            iconLeft={<FlaskConical size={13} />}
                            onClick={() => {
                              const topRisk = mapData.concepts
                                .filter((c) => c.severity === 'high')
                                .slice(0, 2)
                                .map((c) => plainMathLabel(c.label))
                                .join('、')
                              openAssignModal(
                                `针对班级高危共性误区「${topRisk}」，请拖动参数验证边界条件并完成 1 道迁移题。`,
                              )
                            }}
                          >
                            定向派发互动实验
                          </TactileButton>
                        </div>
                      )}

                      {/* Matrix wrapped in ScrollArea ([data-scroll-area] thin archival scrollbar) */}
                      <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)]">
                        <ScrollArea
                          orientation="horizontal"
                          fadeMasks={false}
                          ariaLabel="学生与知识点误区热力矩阵"
                        >
                          <table className="w-max min-w-full border-collapse text-caption">
                            <thead>
                              <tr className="border-b border-[var(--line)] bg-[var(--surface-2)]">
                                <th className="sticky left-0 z-10 min-w-[124px] whitespace-nowrap border-r border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5 text-left font-semibold text-[var(--ink)] shadow-[4px_0_10px_-4px_rgba(27,26,23,0.14)]">
                                  学生 \ 知识点
                                </th>
                                {mapData.concepts.map((c) => {
                                  const riskBg =
                                    c.severity === 'high'
                                      ? 'var(--vermilion-soft)'
                                      : c.severity === 'medium'
                                        ? 'var(--brass-soft)'
                                        : 'var(--emerald-soft)'
                                  const riskColor =
                                    c.severity === 'high'
                                      ? 'var(--vermilion)'
                                      : c.severity === 'medium'
                                        ? 'color-mix(in srgb, var(--brass) 84%, var(--ink))'
                                        : 'var(--emerald)'
                                  const cleanTitle = plainMathLabel(c.label)

                                  return (
                                    <th
                                      key={c.key}
                                      className="min-w-[138px] max-w-[164px] px-2.5 py-2.5 text-center align-bottom font-medium last:pr-4"
                                    >
                                      <OriginPopover
                                        openOnHover
                                        delay={160}
                                        closeDelay={100}
                                        side="top"
                                        align="center"
                                        sound="none"
                                        ariaLabel={`知识点详情：${cleanTitle}`}
                                        contentClassName="w-[260px] p-3 text-left"
                                        trigger={
                                          <button
                                            type="button"
                                            title={`${cleanTitle}（${subjectName[c.subject] || c.subject} · 误区 ${c.misconception_students} 人 / 掌握 ${c.mastered_students} 人）`}
                                            className="group mx-auto block w-full max-w-[144px] rounded-[var(--radius-xs)] px-1 py-0.5 text-center text-[var(--ink)] transition-colors hover:bg-[var(--surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--indigo)]"
                                          >
                                            <span className="line-clamp-2 break-words leading-snug group-hover:text-[var(--indigo)]">
                                              <MathText text={c.label} />
                                            </span>
                                          </button>
                                        }
                                      >
                                        <div className="space-y-2 text-caption">
                                          <div className="flex items-center justify-between gap-2">
                                            <span className="badge">
                                              {subjectName[c.subject] || c.subject}
                                            </span>
                                            <span
                                              className="rounded-full px-2 py-0.5 text-caption font-medium orrery-tabular"
                                              style={{
                                                background: riskBg,
                                                color: riskColor,
                                              }}
                                            >
                                              风险 {c.risk_score}%
                                            </span>
                                          </div>
                                          <div
                                            className="text-[13px] font-semibold leading-snug text-[var(--ink)]"
                                            style={{ fontFamily: 'var(--font-serif)' }}
                                          >
                                            <MathText text={c.label} />
                                          </div>
                                          <div className="grid grid-cols-3 gap-1.5 border-t border-[var(--line)] pt-2 text-center orrery-tabular">
                                            <div>
                                              <div className="text-caption text-[var(--muted)]">
                                                误区
                                              </div>
                                              <div
                                                className="font-semibold"
                                                style={{ color: 'var(--vermilion)' }}
                                              >
                                                {c.misconception_students} 人
                                              </div>
                                            </div>
                                            <div>
                                              <div className="text-caption text-[var(--muted)]">
                                                探究中
                                              </div>
                                              <div
                                                className="font-semibold"
                                                style={{
                                                  color:
                                                    'color-mix(in srgb, var(--brass) 84%, var(--ink))',
                                                }}
                                              >
                                                {c.learning_students} 人
                                              </div>
                                            </div>
                                            <div>
                                              <div className="text-caption text-[var(--muted)]">
                                                已掌握
                                              </div>
                                              <div
                                                className="font-semibold"
                                                style={{ color: 'var(--emerald)' }}
                                              >
                                                {c.mastered_students} 人
                                              </div>
                                            </div>
                                          </div>
                                          {c.total_wrongs > 0 && (
                                            <div className="text-caption text-[var(--muted)] orrery-tabular">
                                              全班累计待巩固错题 {c.total_wrongs} 次
                                            </div>
                                          )}
                                        </div>
                                      </OriginPopover>

                                      <div className="mt-1.5 flex items-center justify-center gap-1.5 whitespace-nowrap text-caption">
                                        <span className="shrink-0 text-[var(--muted)]">
                                          {subjectName[c.subject] || c.subject}
                                        </span>
                                        <span
                                          className="shrink-0 rounded-full px-1.5 py-0.5 font-medium orrery-tabular"
                                          style={{
                                            background: riskBg,
                                            color: riskColor,
                                          }}
                                        >
                                          风险 {c.risk_score}%
                                        </span>
                                      </div>
                                    </th>
                                  )
                                })}
                              </tr>
                            </thead>
                            <tbody>
                              {mapData.matrix.map((row) => (
                                <tr
                                  key={row.student_id}
                                  className="border-t border-[var(--line)] transition-colors hover:bg-[var(--surface-2)]/40"
                                >
                                  <td className="sticky left-0 z-10 min-w-[124px] whitespace-nowrap border-r border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 font-medium text-[var(--ink)] shadow-[4px_0_10px_-4px_rgba(27,26,23,0.14)]">
                                    <div>{row.display_name}</div>
                                    {row.grade && (
                                      <div className="text-caption font-normal text-[var(--muted)]">
                                        {row.grade}
                                      </div>
                                    )}
                                  </td>
                                  {row.cells.map((cell) => {
                                    const tone = heatmapCellTone(cell.state)
                                    const conceptMeta = conceptByKey.get(
                                      cell.concept_key,
                                    )
                                    const conceptLabel =
                                      conceptMeta?.label || cell.concept_key
                                    const isActive =
                                      selectedCell?.studentId === row.student_id &&
                                      selectedCell?.conceptKey === cell.concept_key

                                    return (
                                      <td
                                        key={cell.concept_key}
                                        className="p-1.5 text-center last:pr-4"
                                      >
                                        <button
                                          type="button"
                                          aria-pressed={isActive}
                                          title={`${row.display_name} · ${plainMathLabel(conceptLabel)}：${plainMathLabel(cell.state_label)}`}
                                          onClick={() =>
                                            setSelectedCell({
                                              studentId: row.student_id,
                                              student: row.display_name,
                                              grade: row.grade,
                                              conceptKey: cell.concept_key,
                                              conceptLabel,
                                              subject: conceptMeta?.subject || '',
                                              state: cell.state,
                                              label: cell.state_label,
                                              wrongs: cell.wrongs,
                                              transferVerified:
                                                cell.transfer_verified,
                                            })
                                          }
                                          className="w-full cursor-pointer rounded-[var(--radius-sm)] border px-2 py-1.5 text-caption font-medium transition-transform hover:scale-[1.03] orrery-tabular"
                                          style={{
                                            background: tone.bg,
                                            borderColor: isActive
                                              ? 'var(--indigo)'
                                              : tone.border,
                                            color: tone.color,
                                            boxShadow: isActive
                                              ? '0 0 0 2px var(--indigo-soft)'
                                              : undefined,
                                          }}
                                        >
                                          {cell.state === 1 && cell.wrongs > 0
                                            ? `${tone.text} · ${cell.wrongs}`
                                            : tone.text}
                                        </button>
                                      </td>
                                    )
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </ScrollArea>
                      </div>

                      {/* Selected Cell Diagnostic Evidence Panel */}
                      {selectedCell && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--line-strong)] bg-[var(--surface-2)] px-4 py-3 text-caption">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <strong className="text-[13px] text-[var(--ink)]">
                                {selectedCell.student}
                              </strong>
                              {selectedCell.grade && (
                                <span className="text-[var(--muted)]">
                                  {selectedCell.grade}
                                </span>
                              )}
                              <span className="text-[var(--muted)]">·</span>
                              <span className="font-medium text-[var(--ink)]">
                                <MathText text={selectedCell.conceptLabel} />
                              </span>
                              {selectedCell.subject && (
                                <span className="badge">
                                  {subjectName[selectedCell.subject] ||
                                    selectedCell.subject}
                                </span>
                              )}
                              {(() => {
                                const tone = heatmapCellTone(selectedCell.state)
                                return (
                                  <span
                                    className="inline-flex items-center rounded-[var(--radius-xs)] border px-1.5 py-0.5 text-caption font-medium"
                                    style={{
                                      background: tone.bg,
                                      borderColor: tone.border,
                                      color: tone.color,
                                    }}
                                  >
                                    {tone.badgeLabel}
                                  </span>
                                )
                              })()}
                            </div>
                            <div className="text-[var(--ink-2)]">
                              诊断证据：
                              <MathText text={sanitizeClassCopy(selectedCell.label)} />
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {selectedCell.state === 1 && (
                              <TactileButton
                                variant="outline"
                                size="xs"
                                iconLeft={<FlaskConical size={12} />}
                                onClick={() =>
                                  openAssignModal(
                                    `针对「${plainMathLabel(selectedCell.conceptLabel)}」的典型卡点，请先完成参数探究再通过讲堂迁移检验。`,
                                  )
                                }
                              >
                                派发定向实验
                              </TactileButton>
                            )}
                            <button
                              type="button"
                              aria-label="收起诊断详情"
                              className="icon-btn !h-7 !w-7"
                              onClick={() => setSelectedCell(null)}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </section>

                {/* Assigned Interactive Experiments */}
                <section className="card space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="section-title m-0 inline-flex items-center gap-1.5">
                          <FlaskConical
                            size={16}
                            style={{ color: 'var(--emerald)' }}
                          />
                          班级互动实验作业
                        </h3>
                      </div>
                      <p className="mt-1 text-caption text-[var(--muted)]">
                        打开实验仅表示已创建本次课堂。作答、提交观察和迁移通过按课堂记录分别统计，打开不代表完成作业。
                      </p>
                    </div>
                    <TactileButton
                      variant="outline"
                      size="xs"
                      onClick={() => navigate('/explore')}
                    >
                      浏览科学展馆
                    </TactileButton>
                  </div>

                  {!mapData?.assignments.length ? (
                    <p className="m-0 text-sm text-[var(--muted)]">
                      尚未向本班布置互动实验，点击上方「布置互动实验」即可派发。
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {mapData.assignments.map((a) => {
                        const pctOpened =
                          a.total_students > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (a.forked_students / a.total_students) * 100,
                                ),
                              )
                            : 0
                        const subjTone = subjectBadgeTone(a.subject)

                        return (
                          <div
                            key={a.id}
                            className="flex flex-col justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] p-4"
                          >
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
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
                                  <span className="text-caption text-[var(--muted)] orrery-tabular">
                                    任务 #{a.id} · {formatDateTime(a.created_at)}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  className="icon-btn !h-7 !w-7 text-[var(--crimson)]"
                                  title="撤回该实验任务"
                                  aria-label={`撤回实验 ${plainMathLabel(a.title)}`}
                                  disabled={busy}
                                  onClick={() => void removeAssignment(a)}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>

                              <strong className="block text-[14px] leading-snug text-[var(--ink)]">
                                <MathText text={a.title} />
                              </strong>

                              {a.instructions && (
                                <p className="m-0 text-caption leading-5 text-[var(--muted)]">
                                  <MathText
                                    text={sanitizeClassCopy(a.instructions)}
                                  />
                                </p>
                              )}
                            </div>

                            <div className="space-y-2 border-t border-[var(--line)] pt-2.5">
                              <div className="flex items-center justify-between text-caption text-[var(--muted)] orrery-tabular">
                                <span>本次已打开</span>
                                <span>
                                  {a.forked_students} / {a.total_students} 人（
                                  {pctOpened}%）
                                </span>
                              </div>
                              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--line)]">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${pctOpened}%`,
                                    background: 'var(--indigo)',
                                  }}
                                />
                              </div>
                              <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-[var(--ink-2)] orrery-tabular">
                                <span>有作答或观察 {a.interacted_students} 人</span>
                                <span>已提交观察 {a.observed_students} 人</span>
                                <span>迁移通过 {a.transfer_passed_students} 人</span>
                              </div>
                              <p className="m-0 text-caption text-[var(--muted)]">
                                全班曾复刻此实验 {a.ever_forked_students} 人（含本次）
                              </p>
                              <div className="flex gap-2 pt-1">
                                <TactileButton
                                  variant="outline"
                                  size="xs"
                                  className="flex-1 justify-center"
                                  iconLeft={<ExternalLink size={12} />}
                                  onClick={() =>
                                    navigate(`/share/${a.share_slug}`)
                                  }
                                >
                                  打开实验
                                </TactileButton>
                                <TactileButton
                                  variant="primary"
                                  size="xs"
                                  className="flex-1 justify-center"
                                  loading={forkingId === a.id}
                                  disabled={
                                    forkingId !== null &&
                                    forkingId !== a.id
                                  }
                                  iconLeft={<FilePenLine size={12} />}
                                  onClick={() => void forkAssignment(a)}
                                >
                                  {forkingId === a.id
                                    ? '复刻中…'
                                    : '课堂演示'}
                                </TactileButton>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>

                {/* High-Frequency Weak Points & Roster */}
                <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
                  <section className="card space-y-3.5 xl:col-span-2">
                    <div className="flex items-center gap-2">
                      <h3 className="section-title m-0">班级高频错题排行</h3>
                    </div>
                    {!room.class_weak_points.length ? (
                      <p className="m-0 text-sm text-[var(--muted)]">
                        目前没有待巩固错题。
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {room.class_weak_points.map((w, i) => {
                          const maxCnt = Math.max(
                            1,
                            room.class_weak_points[0]?.student_wrong_count ?? 1,
                          )
                          const widthPct = Math.max(
                            6,
                            Math.round((w.student_wrong_count / maxCnt) * 100),
                          )
                          return (
                            <div
                              key={w.knowledge_point}
                              className="space-y-1 text-caption"
                            >
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="min-w-0 truncate text-[var(--ink)]">
                                  <span className="mr-2 font-mono text-caption text-[var(--muted)]">
                                    {String(i + 1).padStart(2, '0')}
                                  </span>
                                  <MathText text={w.knowledge_point} />
                                </span>
                                <span className="shrink-0 font-medium text-[var(--vermilion)] orrery-tabular">
                                  {w.student_wrong_count} 题
                                </span>
                              </div>
                              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${widthPct}%`,
                                    background: 'var(--vermilion)',
                                  }}
                                />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </section>

                  <section className="card space-y-3.5 xl:col-span-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="section-title m-0">学生花名册</h3>
                      </div>
                      <span className="text-caption text-[var(--muted)] orrery-tabular">
                        <span role="status">{members.length} / {room.members.length} 人</span>
                      </span>
                    </div>

                    {!!room.members.length && <div className="tw-roster-filter">
                      <input type="search" className="field" aria-label="搜索花名册"
                        placeholder="搜索姓名或账号" value={memberQuery}
                        onChange={e => setMemberQuery(e.target.value)} />
                      <label><input type="checkbox" checked={needsPractice}
                        onChange={e => setNeedsPractice(e.target.checked)} /> 仅看有待巩固错题的学生</label>
                      {(needsPractice || memberQuery) && <button type="button" className="tw-text-link" onClick={resetRoster}>清除筛选</button>}
                    </div>}
                    {!room.members.length ? (
                      <p className="m-0 text-sm text-[var(--muted)]">
                        学生凭邀请码加入后会显示在这里。
                      </p>
                    ) : !members.length ? (
                      <p className="muted text-sm">没有符合当前筛选条件的学生。</p>
                    ) : (
                      <ScrollArea
                        orientation="horizontal"
                        fadeMasks={false}
                        ariaLabel="班级学生花名册"
                      >
                        <table className="orrery-monograph-table">
                          <thead>
                            <tr>
                              <th>学生</th>
                              <th>测验</th>
                              <th>平均得分率</th>
                              <th>待巩固错题</th>
                              <th className="text-right">操作</th>
                            </tr>
                          </thead>
                          <tbody>
                            {members.map((m) => (
                              <tr key={m.student_id}>
                                <td className="font-medium text-[var(--ink)]">
                                  <MathText text={m.display_name} />
                                  {m.grade && (
                                    <span className="ml-1.5 text-caption font-normal text-[var(--muted)]">
                                      {m.grade}
                                    </span>
                                  )}
                                </td>
                                <td>{m.submission_count} 次</td>
                                <td>{pct(m.avg_accuracy_pct)}</td>
                                <td>
                                  <span
                                    style={{
                                      color:
                                        m.unmastered_wrongs > 0
                                          ? 'var(--vermilion)'
                                          : 'var(--emerald)',
                                    }}
                                  >
                                    {m.unmastered_wrongs} 题
                                  </span>
                                </td>
                                <td className="text-right">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    className="link text-caption text-[var(--crimson)] hover:underline"
                                    onClick={() =>
                                      void removeMemberOrDisband(m)
                                    }
                                  >
                                    移出
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </ScrollArea>
                    )}
                  </section>
                </div>

                {/* Disband Classroom Danger Action */}
                <div className="flex justify-end">
                  <TactileButton
                    variant="ghost"
                    size="xs"
                    disabled={busy}
                    className="!text-[var(--crimson)] hover:!bg-[var(--crimson-soft)]"
                    iconLeft={<Trash2 size={13} />}
                    onClick={() => void removeMemberOrDisband()}
                  >
                    解散班级
                  </TactileButton>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
