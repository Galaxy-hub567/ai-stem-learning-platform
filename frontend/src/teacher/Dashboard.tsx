import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Ban,
  CheckCheck,
  ChevronRight,
  Clock,
  FileCheck2,
  FilePenLine,
  FileSpreadsheet,
  Files,
  Globe2,
  ListChecks,
  Map as MapIcon,
  NotebookPen,
  PenLine,
  Plus,
  RotateCcw,
  Settings2,
  Users,
} from 'lucide-react'
import { api, canonicalServerKey, errorMessage, getActiveBaseUrl } from '../api'
import { loadQuizRecovery } from './quizRecovery'
import { BarChart } from '../Charts'
import { NumberTicker, SegmentedControl, TactileButton } from '../design'
import {
  isActiveTaskStatus,
  isModelConfigError,
  taskStatusMeta,
  taskTypeLabel,
} from '../taskStatus'
import { DashboardSkeleton, Empty, ErrorNotice, MathText, useLoad, useWorkspace } from '../ui'
import type { AsyncTaskOut, ClassroomOut } from '../types'
import { compactDate, ExportScores, Status, SubjectTag } from './shared'

type TeacherStats = {
  total_quizzes: number
  published_quizzes: number
  pending_short_review_count: number
  high_error_knowledge_points: { knowledge_point: string; error_rate: number; wrong: number; total: number }[]
  quiz_summaries: {
    quiz_id: number
    title: string
    subject: string
    province_code: string
    status: string
    submission_count: number
    avg_accuracy_pct: number
  }[]
}

type QueueTab = 'all' | 'review' | 'drafts' | 'tasks'
type LedgerFilter = 'all' | 'published' | 'draft'
type ErrorView = 'ledger' | 'chart'

export default function Dashboard() {
  const { navigate, notify, provinces, settings, user } = useWorkspace()
  const [queueTab, setQueueTab] = useState<QueueTab>('all')
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('all')
  const [errorView, setErrorView] = useState<ErrorView>('ledger')
  const [cancellingTaskId, setCancellingTaskId] = useState<string | null>(null)
  const hadActiveTasksRef = useRef(false)

  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<TeacherStats>('/api/stats/teacher')).data,
    [],
  )

  const aux = useLoad(async () => {
    const [tasksRes, classesRes] = await Promise.allSettled([
      api.get<AsyncTaskOut[]>('/api/tasks'),
      api.get<ClassroomOut[]>('/api/classrooms'),
    ])
    return {
      tasks: tasksRes.status === 'fulfilled' ? tasksRes.value.data : [],
      classrooms: classesRes.status === 'fulfilled' ? classesRes.value.data : [],
    }
  }, [])

  const provinceName = useMemo(() => {
    const map = new Map(provinces.map((p) => [p.code, p.name]))
    return (code: string) => map.get(code) ?? (code === 'ALL' ? '全国通用' : code)
  }, [provinces])

  const quizzes = data?.quiz_summaries ?? []
  const draftQuizzes = useMemo(() => quizzes.filter((q) => q.status !== 'published'), [quizzes])
  const reviewableQuizzes = useMemo(
    () => quizzes.filter((q) => q.submission_count > 0),
    [quizzes],
  )
  const recentTasks = useMemo(() => (aux.data?.tasks ?? []).slice(0, 8), [aux.data?.tasks])
  const activeTasks = useMemo(
    () => (aux.data?.tasks ?? []).filter((t) => isActiveTaskStatus(t.status)),
    [aux.data?.tasks],
  )

  useEffect(() => {
    if (activeTasks.length > 0) {
      hadActiveTasksRef.current = true
      const timer = window.setTimeout(() => aux.reload(), 4000)
      return () => window.clearTimeout(timer)
    }
    if (hadActiveTasksRef.current) {
      hadActiveTasksRef.current = false
      reload()
    }
  }, [activeTasks.length, aux.reload, reload])

  async function handleCancelTask(taskId: string) {
    setCancellingTaskId(taskId)
    try {
      const { data: task } = await api.post<AsyncTaskOut>('/api/tasks/' + encodeURIComponent(taskId) + '/cancel')
      notify(task.status === 'cancelled' ? '后台任务已取消' : '任务状态：' + taskStatusMeta(task.status).label)
      aux.reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setCancellingTaskId(null)
    }
  }
  const classrooms = aux.data?.classrooms ?? []
  const totalStudents = useMemo(
    () => classrooms.reduce((sum, c) => sum + (c.member_count || 0), 0),
    [classrooms],
  )

  const errors = data?.high_error_knowledge_points ?? []

  const filteredSummaries = useMemo(() => {
    if (ledgerFilter === 'published') return quizzes.filter((q) => q.status === 'published')
    if (ledgerFilter === 'draft') return quizzes.filter((q) => q.status !== 'published')
    return quizzes
  }, [quizzes, ledgerFilter])

  const pendingShort = data?.pending_short_review_count ?? 0

  function taskAction(t: AsyncTaskOut): { label: string; to: string } | null {
    const res = t.result ?? {}
    if (t.task_type === 'generate_quiz' && res.quiz_id) {
      return { label: '打开草稿', to: '/teacher/studio?quiz=' + res.quiz_id }
    }
    if (t.task_type === 'generate_guide' && res.resource_id) {
      return { label: '阅览讲义', to: '/teacher/resources?preview=' + res.resource_id }
    }
    return null
  }

  const queueCounts = {
    review: pendingShort > 0 ? pendingShort : reviewableQuizzes.length,
    drafts: draftQuizzes.length,
    tasks: activeTasks.length || recentTasks.length,
  }

  return (
    <div className="tw-page">
      <header className="tw-masthead">
        <div className="tw-masthead__copy">
          <h1 className="tw-masthead__title">教研总览</h1>
          <p className="tw-masthead__desc">
            行动队列优先：集中处理待复核答卷、草稿校订、后台出题任务与班级学情台账。
          </p>
        </div>
        <div className="tw-masthead__actions">
          <ExportScores />
          <TactileButton
            variant="outline"
            size="sm"
            iconLeft={<FileSpreadsheet size={14} />}
            onClick={() => navigate('/teacher/studio?create=bulk')}
          >
            批量导入
          </TactileButton>
          <TactileButton
            variant="primary"
            size="sm"
            iconLeft={<Plus size={15} />}
            onClick={() => navigate('/teacher/studio?create=ai')}
          >
            AI 新建试卷
          </TactileButton>
        </div>
      </header>

      {loading && !data ? (
        <DashboardSkeleton teacher />
      ) : error ? (
        <ErrorNotice error={error} retry={reload} />
      ) : (
        data && (
          <>
            {/* Compact Hairline Telemetry Ledger */}
            <section className="tw-metrics-strip" aria-label="教研关键指标">
              <button
                type="button"
                className={'tw-metric-cell' + (pendingShort > 0 ? ' tw-metric-cell--urgent' : '')}
                onClick={() => navigate('/teacher/review')}
              >
                <span className="tw-metric-cell__top">
                  <span className="tw-metric-cell__label">
                    <NotebookPen size={14} style={{ color: pendingShort > 0 ? 'var(--vermilion)' : 'var(--muted)' }} />
                    待复核简答题
                  </span>
                  <ArrowUpRight size={14} className="tw-metric-cell__arrow" />
                </span>
                <span className="tw-metric-cell__value-row">
                  <NumberTicker value={pendingShort} />
                  <span className="tw-metric-cell__sub">{pendingShort > 0 ? '需人工核分' : '已全部清零'}</span>
                </span>
              </button>

              <button
                type="button"
                className="tw-metric-cell"
                onClick={() => navigate('/teacher/studio?status=draft')}
              >
                <span className="tw-metric-cell__top">
                  <span className="tw-metric-cell__label">
                    <FilePenLine size={14} style={{ color: 'var(--brass)' }} />
                    草稿试卷
                  </span>
                  <ArrowUpRight size={14} className="tw-metric-cell__arrow" />
                </span>
                <span className="tw-metric-cell__value-row">
                  <NumberTicker value={draftQuizzes.length} />
                  <span className="tw-metric-cell__sub">待校订发布</span>
                </span>
              </button>

              <button
                type="button"
                className="tw-metric-cell"
                onClick={() => navigate('/teacher/studio?status=published')}
              >
                <span className="tw-metric-cell__top">
                  <span className="tw-metric-cell__label">
                    <CheckCheck size={14} style={{ color: 'var(--emerald)' }} />
                    已发布试卷
                  </span>
                  <ArrowUpRight size={14} className="tw-metric-cell__arrow" />
                </span>
                <span className="tw-metric-cell__value-row">
                  <NumberTicker value={data.published_quizzes} />
                  <span className="tw-metric-cell__sub">/ 共 {data.total_quizzes} 份</span>
                </span>
              </button>

              <button
                type="button"
                className="tw-metric-cell"
                onClick={() => settings('tasks')}
              >
                <span className="tw-metric-cell__top">
                  <span className="tw-metric-cell__label">
                    <ListChecks size={14} style={{ color: 'var(--indigo)' }} />
                    后台任务队列
                  </span>
                  <ArrowUpRight size={14} className="tw-metric-cell__arrow" />
                </span>
                <span className="tw-metric-cell__value-row">
                  <NumberTicker value={activeTasks.length} />
                  <span className="tw-metric-cell__sub">
                    {activeTasks.length > 0 ? '运行中' : `近期 ${recentTasks.length} 条`}
                  </span>
                </span>
              </button>
            </section>

            {/* Primary Action Queue + Quick Workspace Jumps */}
            <div className="tw-dash-grid">
              {/* Left Column: Action Queue */}
              <section className="tw-panel">
                <div className="tw-panel__header">
                  <div className="tw-section-head__title-row">
                    <h2 className="tw-section-head__title">待办行动队列</h2>
                  </div>
                  <SegmentedControl<QueueTab>
                    size="xs"
                    tone="vermilion"
                    ariaLabel="队列筛选"
                    value={queueTab}
                    onChange={setQueueTab}
                    options={[
                      { value: 'all', label: '全部' },
                      { value: 'review', label: '待批答卷', badge: queueCounts.review || undefined },
                      { value: 'drafts', label: '草稿', badge: queueCounts.drafts || undefined },
                      { value: 'tasks', label: '任务', badge: queueCounts.tasks || undefined },
                    ]}
                  />
                </div>

                <div className="tw-queue-list">
                  {/* Pending short-answer grading banner item */}
                  {(queueTab === 'all' || queueTab === 'review') && pendingShort > 0 && (
                    <button
                      type="button"
                      className="tw-queue-row tw-queue-row--interactive"
                      onClick={() => navigate('/teacher/review')}
                    >
                      <span className="tw-queue-row__marker tw-queue-row__marker--vermilion">
                        <FileCheck2 size={14} />
                      </span>
                      <span className="tw-queue-row__main">
                        <span className="tw-queue-row__title">
                          {pendingShort} 道学生简答题待人工复核
                        </span>
                        <span className="tw-queue-row__meta">
                          <span>核定采分点后自动重算班级总分并同步学生端</span>
                        </span>
                      </span>
                      <span className="tw-queue-row__end">
                        <span className="tw-status tw-status--pending">
                          <span className="tw-status__dot" />
                          优先处理
                        </span>
                        <ChevronRight size={15} className="muted" />
                      </span>
                    </button>
                  )}

                  {/* Published quizzes with submissions ready to inspect/grade */}
                  {(queueTab === 'all' || queueTab === 'review') &&
                    reviewableQuizzes
                      .slice(0, queueTab === 'all' ? 3 : 10)
                      .map((q) => (
                        <button
                          key={'rev-' + q.quiz_id}
                          type="button"
                          className="tw-queue-row tw-queue-row--interactive"
                          onClick={() => navigate('/teacher/review?quiz=' + q.quiz_id)}
                        >
                          <span className="tw-queue-row__marker tw-queue-row__marker--indigo">
                            <NotebookPen size={14} />
                          </span>
                          <span className="tw-queue-row__main">
                            <span className="tw-queue-row__title">
                              <MathText text={q.title} />
                            </span>
                            <span className="tw-queue-row__meta">
                              <SubjectTag subject={q.subject} />
                              <span>{provinceName(q.province_code)}</span>
                              <span>·</span>
                              <span>{q.submission_count} 份答卷</span>
                              <span>·</span>
                              <span>均分 {q.avg_accuracy_pct}%</span>
                            </span>
                          </span>
                          <span className="tw-queue-row__end">
                            <span className="text-caption font-medium text-[var(--indigo)]">进入批阅</span>
                            <ChevronRight size={15} className="muted" />
                          </span>
                        </button>
                      ))}

                  {/* Draft quizzes */}
                  {(queueTab === 'all' || queueTab === 'drafts') &&
                    draftQuizzes
                      .slice(0, queueTab === 'all' ? 3 : 10)
                      .map((q) => (
                        <button
                          key={'draft-' + q.quiz_id}
                          type="button"
                          className="tw-queue-row tw-queue-row--interactive"
                          onClick={() => navigate('/teacher/studio?quiz=' + q.quiz_id)}
                        >
                          <span className="tw-queue-row__marker tw-queue-row__marker--brass">
                            <PenLine size={14} />
                          </span>
                          <span className="tw-queue-row__main">
                            <span className="tw-queue-row__title">
                              <MathText text={q.title} />
                            </span>
                            <span className="tw-queue-row__meta">
                              <SubjectTag subject={q.subject} />
                              <span>{provinceName(q.province_code)}</span>
                              <span>·</span>
                              <span>草稿待校订</span>
                            </span>
                          </span>
                          <span className="tw-queue-row__end">
                            <Status status="draft" />
                            <ChevronRight size={15} className="muted" />
                          </span>
                        </button>
                      ))}

                  {/* Recent async tasks */}
                  {(queueTab === 'all' || queueTab === 'tasks') &&
                    recentTasks
                      .slice(0, queueTab === 'all' ? 3 : 8)
                      .map((t) => {
                        const act = taskAction(t)
                        const statusMeta = taskStatusMeta(t.status)
                        const isActive = isActiveTaskStatus(t.status)
                        const isCancelled = t.status === 'cancelled'
                        const isFailed = t.status === 'failed'
                        const needsModel = isFailed && isModelConfigError(t.error_msg)
                        const canRetryQuiz =
                          (isFailed || isCancelled) && t.task_type === 'generate_quiz'
                        const markerTone =
                          t.status === 'succeeded'
                            ? ' tw-queue-row__marker--emerald'
                            : isFailed
                              ? ' tw-queue-row__marker--crimson'
                              : isCancelled
                                ? ''
                                : ' tw-queue-row__marker--indigo'
                        return (
                          <div key={t.task_id} className="tw-queue-row">
                            <span className={`tw-queue-row__marker${markerTone}`}>
                              {isCancelled ? <Ban size={14} /> : <Clock size={14} />}
                            </span>
                            <span className="tw-queue-row__main">
                              <span className="tw-queue-row__title">
                                {taskTypeLabel(t.task_type)}
                              </span>
                              <span className="tw-queue-row__meta">
                                <span>{compactDate(t.created_at, true)}</span>
                                {t.error_msg && (
                                  <span
                                    className={
                                      (isFailed ? 'text-[var(--crimson)]' : 'text-[var(--muted)]') +
                                      ' truncate max-w-[260px]'
                                    }
                                    title={t.error_msg}
                                  >
                                    · {t.error_msg}
                                  </span>
                                )}
                              </span>
                            </span>
                            <span className="tw-queue-row__end flex-wrap justify-end">
                              <span className={`tw-status tw-status--${statusMeta.tone}`}>
                                <span className="tw-status__dot" />
                                {statusMeta.label}
                              </span>
                              {isActive && (
                                <TactileButton
                                  variant="ghost"
                                  size="xs"
                                  loading={cancellingTaskId === t.task_id}
                                  onClick={() => void handleCancelTask(t.task_id)}
                                >
                                  取消
                                </TactileButton>
                              )}
                              {needsModel && (
                                <TactileButton
                                  variant="outline"
                                  size="xs"
                                  iconLeft={<Settings2 size={12} />}
                                  onClick={() => settings('model')}
                                >
                                  配置模型
                                </TactileButton>
                              )}
                              {canRetryQuiz && (
                                <TactileButton
                                  variant="ghost"
                                  size="xs"
                                  iconLeft={<RotateCcw size={12} />}
                                  onClick={() => {
                                    const saved = loadQuizRecovery({
                                      serverKey: canonicalServerKey(getActiveBaseUrl()),
                                      userId: user.id,
                                      taskId: t.task_id,
                                    })
                                    navigate(saved
                                      ? '/teacher/studio?task=' + encodeURIComponent(t.task_id)
                                      : '/teacher/studio?create=ai')
                                  }}
                                >
                                  重新出题
                                </TactileButton>
                              )}
                              {act ? (
                                <TactileButton
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => navigate(act.to)}
                                >
                                  {act.label}
                                  <ChevronRight size={13} />
                                </TactileButton>
                              ) : (
                                <TactileButton
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => settings('tasks')}
                                >
                                  详情
                                </TactileButton>
                              )}
                            </span>
                          </div>
                        )
                      })}

                  {/* Empty queue states */}
                  {queueTab === 'review' && pendingShort === 0 && reviewableQuizzes.length === 0 && (
                    <Empty title="暂无待批阅答卷" description="学生提交已发布试卷后，答卷会自动汇入此队列。" />
                  )}
                  {queueTab === 'drafts' && draftQuizzes.length === 0 && (
                    <Empty title="没有未发布的草稿" description="可在试卷工坊通过 AI 出题或模板批量导入新试卷。" />
                  )}
                  {queueTab === 'tasks' && recentTasks.length === 0 && (
                    <Empty title="暂无后台任务记录" description="AI 出题、生成讲义或自动批改任务会实时显示在这里。" />
                  )}
                  {queueTab === 'all' &&
                    pendingShort === 0 &&
                    reviewableQuizzes.length === 0 &&
                    draftQuizzes.length === 0 &&
                    recentTasks.length === 0 && (
                      <Empty title="当前队列已清空" description="点击右上角「AI 新建试卷」或「批量导入」开启教研任务。" />
                    )}
                </div>
              </section>

              {/* Right Column: Quick Workspace Jumps + High-Error Knowledge Points */}
              <div className="flex flex-col gap-4 min-w-0">
                <section className="tw-panel">
                  <div className="tw-panel__header">
                    <div className="tw-section-head__title-row">
                      <h2 className="tw-section-head__title">快捷工作区</h2>
                    </div>
                  </div>
                  <div className="tw-jump-list">
                    <button
                      type="button"
                      className="tw-jump-item"
                      onClick={() => navigate('/teacher/classes')}
                    >
                      <span className="tw-jump-item__left">
                        <Users size={15} className="tw-jump-item__icon" />
                        <span className="min-w-0">
                          <span className="tw-jump-item__title block">班级管理与邀请码</span>
                          <span className="tw-jump-item__sub block">
                            {classrooms.length > 0
                              ? `${classrooms.length} 个班级 · ${totalStudents} 名学生`
                              : '创建班级、分发邀请码并追踪学情'}
                          </span>
                        </span>
                      </span>
                      <span className="tw-jump-item__right">
                        <ArrowUpRight size={14} />
                      </span>
                    </button>

                    <button
                      type="button"
                      className="tw-jump-item"
                      onClick={() => navigate('/teacher/studio')}
                    >
                      <span className="tw-jump-item__left">
                        <PenLine size={15} className="tw-jump-item__icon" />
                        <span className="min-w-0">
                          <span className="tw-jump-item__title block">试卷工坊</span>
                          <span className="tw-jump-item__sub block">
                            AI 出题 · CSV/MD 批量导入 · 逐题校订
                          </span>
                        </span>
                      </span>
                      <span className="tw-jump-item__right">
                        <span>{data.total_quizzes} 卷</span>
                        <ArrowUpRight size={14} />
                      </span>
                    </button>

                    <button
                      type="button"
                      className="tw-jump-item"
                      onClick={() => navigate('/teacher/review')}
                    >
                      <span className="tw-jump-item__left">
                        <FileCheck2 size={15} className="tw-jump-item__icon" />
                        <span className="min-w-0">
                          <span className="tw-jump-item__title block">三栏答卷批阅台</span>
                          <span className="tw-jump-item__sub block">
                            原卷对照 · 采分点核分 · 快捷键连续批阅
                          </span>
                        </span>
                      </span>
                      <span className="tw-jump-item__right">
                        {pendingShort > 0 && (
                          <span className="text-[var(--vermilion)] font-medium">{pendingShort} 待核</span>
                        )}
                        <ArrowUpRight size={14} />
                      </span>
                    </button>

                    <button
                      type="button"
                      className="tw-jump-item"
                      onClick={() => navigate('/teacher/resources')}
                    >
                      <span className="tw-jump-item__left">
                        <Globe2 size={15} className="tw-jump-item__icon" />
                        <span className="min-w-0">
                          <span className="tw-jump-item__title block">AI 课本与资源库</span>
                          <span className="tw-jump-item__sub block">
                            网页抓取 · AI 专题讲义 · 权威库收录
                          </span>
                        </span>
                      </span>
                      <span className="tw-jump-item__right">
                        <ArrowUpRight size={14} />
                      </span>
                    </button>

                    <button
                      type="button"
                      className="tw-jump-item"
                      onClick={() => navigate('/teacher/provinces')}
                    >
                      <span className="tw-jump-item__left">
                        <MapIcon size={15} className="tw-jump-item__icon" />
                        <span className="min-w-0">
                          <span className="tw-jump-item__title block">全国 31 省市考情库</span>
                          <span className="tw-jump-item__sub block">
                            新课标 I / II 卷与自主命题风格对照
                          </span>
                        </span>
                      </span>
                      <span className="tw-jump-item__right">
                        <ArrowUpRight size={14} />
                      </span>
                    </button>
                  </div>
                </section>

                {/* High-error Knowledge Points */}
                <section className="tw-panel">
                  <div className="tw-panel__header">
                    <div className="tw-section-head__title-row">
                      <h2 className="tw-section-head__title">高频错题知识点</h2>
                    </div>
                    {errors.length > 0 && (
                      <SegmentedControl<ErrorView>
                        size="xs"
                        ariaLabel="错题视图切换"
                        value={errorView}
                        onChange={setErrorView}
                        options={[
                          { value: 'ledger', label: '清单' },
                          { value: 'chart', label: '图示' },
                        ]}
                      />
                    )}
                  </div>
                  <div className="tw-panel__body">
                    {!errors.length ? (
                      <Empty
                        title="暂无知识点错误率统计"
                        description="学生提交答卷后，将按错误率从高到低汇总薄弱点。"
                      />
                    ) : errorView === 'chart' ? (
                      <BarChart
                        labels={errors.map((e) => e.knowledge_point)}
                        values={errors.map((e) => e.error_rate)}
                      />
                    ) : (
                      <div className="divide-y divide-[var(--line)]">
                        {errors.slice(0, 7).map((item, idx) => {
                          const tone =
                            item.error_rate >= 60
                              ? 'crimson'
                              : item.error_rate >= 35
                                ? 'brass'
                                : 'emerald'
                          return (
                            <div
                              key={item.knowledge_point + idx}
                              className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-[13px]"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-[var(--ink)] truncate">
                                  <MathText text={item.knowledge_point} />
                                </div>
                                <div className="text-caption muted orrery-tabular">
                                  错 {item.wrong} / 共 {item.total} 题次
                                </div>
                              </div>
                              <div className="tw-meter shrink-0">
                                <span className="tw-meter__track">
                                  <span
                                    className={`tw-meter__fill tw-meter__fill--${tone}`}
                                    style={{ width: `${Math.min(100, Math.max(4, item.error_rate))}%` }}
                                  />
                                </span>
                                <span className="font-mono text-caption font-medium text-[var(--ink)] w-11 text-right">
                                  {item.error_rate}%
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </section>
              </div>
            </div>

            {/* Full-Width Quiz Performance Ledger */}
            <section className="tw-panel">
              <div className="tw-panel__header">
                <div className="tw-section-head__title-row">
                  <h2 className="tw-section-head__title">试卷作答台账</h2>
                  <span className="text-caption muted orrery-tabular">({filteredSummaries.length})</span>
                </div>
                <div className="row gap-2">
                  <SegmentedControl<LedgerFilter>
                    size="xs"
                    ariaLabel="按试卷状态筛选"
                    value={ledgerFilter}
                    onChange={setLedgerFilter}
                    options={[
                      { value: 'all', label: '全部' },
                      { value: 'published', label: '已发布' },
                      { value: 'draft', label: '草稿' },
                    ]}
                  />
                  <button
                    type="button"
                    className="teacher-action text-caption"
                    onClick={() => navigate('/teacher/studio')}
                  >
                    <Files size={13} />
                    全部工坊
                  </button>
                </div>
              </div>

              {!filteredSummaries.length ? (
                <div className="p-4">
                  <Empty title="当前筛选下暂无试卷" description="可在试卷工坊创建或发布试卷。" />
                </div>
              ) : (
                <div className="tw-table-wrap" data-scroll-area="true">
                  <table className="tw-table">
                    <thead>
                      <tr>
                        <th>试卷名称</th>
                        <th>学科 · 考区</th>
                        <th>状态</th>
                        <th>提交份数</th>
                        <th>平均得分率</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSummaries.map((q) => {
                        const rateTone =
                          q.avg_accuracy_pct >= 75
                            ? 'emerald'
                            : q.avg_accuracy_pct >= 55
                              ? 'brass'
                              : 'crimson'
                        return (
                          <tr key={q.quiz_id}>
                            <td className="max-w-[380px]">
                              <button
                                type="button"
                                className="teacher-title"
                                onClick={() =>
                                  navigate(
                                    q.status === 'published'
                                      ? '/teacher/review?quiz=' + q.quiz_id
                                      : '/teacher/studio?quiz=' + q.quiz_id,
                                  )
                                }
                              >
                                <MathText text={q.title} />
                              </button>
                            </td>
                            <td>
                              <div className="flex items-center gap-2 flex-wrap">
                                <SubjectTag subject={q.subject} />
                                <span className="text-caption muted">{provinceName(q.province_code)}</span>
                              </div>
                            </td>
                            <td>
                              <Status status={q.status} />
                            </td>
                            <td className="font-mono text-[13px] text-[var(--ink)]">
                              {q.submission_count}
                              <span className="muted text-caption ml-1">份</span>
                            </td>
                            <td>
                              {q.submission_count > 0 ? (
                                <span className="tw-meter">
                                  <span className="tw-meter__track">
                                    <span
                                      className={`tw-meter__fill tw-meter__fill--${rateTone}`}
                                      style={{ width: `${Math.min(100, q.avg_accuracy_pct)}%` }}
                                    />
                                  </span>
                                  <span className="font-mono text-caption font-medium text-[var(--ink)]">
                                    {q.avg_accuracy_pct}%
                                  </span>
                                </span>
                              ) : (
                                <span className="muted text-caption">—</span>
                              )}
                            </td>
                            <td>
                              <div className="teacher-actions">
                                {q.status === 'published' ? (
                                  <TactileButton
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => navigate('/teacher/review?quiz=' + q.quiz_id)}
                                  >
                                    查看答卷
                                  </TactileButton>
                                ) : (
                                  <TactileButton
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => navigate('/teacher/studio?quiz=' + q.quiz_id)}
                                  >
                                    编辑草稿
                                  </TactileButton>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )
      )}
    </div>
  )
}
