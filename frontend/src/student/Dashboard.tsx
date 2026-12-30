import { Feed, Halls } from '../subjects/Feed'
import { useState, useEffect } from 'react'
import {
  ArrowRight,
  Atom,
  BookMarked,
  BookOpenText,
  CalendarClock,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Download,
  FileDown,
  FlaskConical,
  ScanLine,
  Orbit,
  PencilLine,
  MapPin,
  NotebookPen,
  LibraryBig,
  Printer,
  Radar,
  Sigma,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import { snapshotNote, submissionSummary, type AssessmentStats } from '../assessmentStats'
import { RadarChart, ScoreChart, type ScorePoint } from '../Charts'
import { DashboardSkeleton, Empty, ErrorNotice, MathText, Modal, useLoad, useWorkspace } from '../ui'
import { ResourceList } from '../ResourcePreview'
import { getOverview, type CurriculumOverview } from './curriculum'
import type { ResourceSummaryOut } from '../types'
import './dashboard.css'
import { Geometry } from './Geometry'
import { DiagnosisReport } from './DiagnosisReport'

interface Stats extends AssessmentStats {
  total_questions_answered: number
  average_accuracy_pct: number | null
  unmastered_wrong_questions: number
  score_trend: Array<ScorePoint & { submitted_at: string }>
  knowledge_radar: Array<{ subject: string; knowledge_point: string; mastery_rate: number; total_questions: number }>
  recommended_resources: Pick<
    ResourceSummaryOut,
    | 'id'
    | 'title'
    | 'subject'
    | 'resource_type'
    | 'knowledge_tags'
    | 'description'
    | 'source_url'
    | 'source_origin'
  >[]
}

const choices = [
  ['', '全部学科'],
  ['math', '数学'],
  ['physics', '物理'],
  ['chemistry', '化学'],
]

const subjectMeta = [
  { id: 'math', label: '高中数学', Icon: Sigma },
  { id: 'physics', label: '高中物理', Icon: Atom },
  { id: 'chemistry', label: '高中化学', Icon: FlaskConical },
] as const

function Countdown({ date }: { date: CurriculumOverview['countdown'] }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const seconds = Math.max(0, Math.floor((Date.parse(date.target_date + 'T09:00:00+08:00') - now) / 1000))
  const times = [
    Math.floor(seconds / 86400),
    Math.floor(seconds / 3600) % 24,
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
  return (
    <aside className="countdown-card">
      <div className="row justify-between">
        <strong className="row">
          <CalendarClock size={17} className="text-brand" />
          {date.target_year} 年高考倒计时
        </strong>
        <span className="badge blue">{date.grade}</span>
      </div>
      <div className="digits" role="timer">
        {times.map((t, i) => (
          <div key={i}>
            <b>{String(t).padStart(2, '0')}</b>
            <small>{'天时分秒'[i]}</small>
          </div>
        ))}
      </div>
      <p className="text-caption muted text-center">北京时间 · {date.target_date} 09:00</p>
    </aside>
  )
}

function Reports({ subject, close }: { subject: string; close: () => void }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState('')
  async function open(format: 'markdown' | 'html') {
    setBusy(true)
    setMessage('')
    const params = { format, subject: subject || undefined }
    try {
      if (format === 'markdown') {
        await download('/api/reports/student', '学习诊断报告.md', params)
      } else {
        const { data } = await api.get<string>('/api/reports/student', { params })
        const markdown = new DOMParser().parseFromString(data, 'text/html').querySelector('pre')?.textContent
        if (!markdown) throw new Error('未能读取报告内容，请重新导出。')
        setReport(markdown)
      }
    } catch (e) {
      setMessage(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="导出学习报告" onClose={close} wide={!!report}>
      {!report ? (
        <div className="stack">
          <p className="muted">
            {choices.find(([id]) => id === subject)?.[1]}的测验记录、知识点掌握率与错题解析
          </p>
          <button className="btn" disabled={busy} onClick={() => open('markdown')}>
            <Download />
            下载 Markdown 诊断报告
          </button>
          <button className="btn primary" disabled={busy} onClick={() => open('html')}>
            <Printer />
            预览并打印 PDF 诊断报告
          </button>
          <ErrorNotice error={message} />
        </div>
      ) : (
        <>
          <button
            className="btn primary mb-5"
            onClick={async () => {
              await document.fonts.ready
              window.print()
            }}
          >
            <Printer />
            打印或另存为 PDF
          </button>
          <DiagnosisReport markdown={report} />
        </>
      )}
    </Modal>
  )
}

function Metric({
  icon: Icon,
  title,
  value,
  unit,
  tone,
}: {
  icon: LucideIcon
  title: string
  value?: number
  unit: string
  tone: string
}) {
  return (
    <div className="card metric">
      <div className={'metric-icon ' + tone}>
        <Icon size={20} />
      </div>
      <div>
        <div className="metric-label">{title}</div>
        <div className="metric-no">
          {value ?? '—'}
          {value !== undefined && <span>{unit}</span>}
        </div>
      </div>
    </div>
  )
}

function NoScores({ radar = false, unavailable }: { radar?: boolean; unavailable: boolean }) {
  const Icon = radar ? Radar : ChartNoAxesCombined
  if (unavailable)
    return (
      <div className="no-scores">
        <Icon size={34} />
        <strong>暂时无法读取学情</strong>
        <p>请在恢复连接后重试</p>
      </div>
    )
  return (
    <div className="no-scores">
      <Icon size={34} />
      <strong>{radar ? '暂无已评分题目' : '暂无已出分答卷'}</strong>
      <p>{radar ? '单题评分后，这里会显示对应知识点的掌握率' : '整卷批改完成后，成绩会计入平均得分率和趋势'}</p>
    </div>
  )
}

const shortRegion = (name: string) => name.split(/[（(]/)[0]

export default function Dashboard({ offline }: { offline: boolean }) {
  const { user, provinces, navigate, settings } = useWorkspace()
  const province = provinces.find((p) => p.code === user.province_code)
  const [subject, setSubject] = useState('')
  const [matrixSubject, setMatrixSubject] = useState<'math' | 'physics' | 'chemistry'>('math')
  const [show, setShow] = useState(false)
  const [limit, setLimit] = useState(10)

  const { data, loading, error, reload } = useLoad(
    async () =>
      offline
        ? undefined
        : (await api.get<Stats>('/api/stats/student', { params: { subject: subject || undefined } })).data,
    [subject, offline, user.province_code, user.grade],
  )
  const cockpit = useLoad(
    async () => (offline ? undefined : await getOverview()),
    [offline, user.province_code, user.grade],
  )

  const visibleChapters = (cockpit.data?.chapters ?? []).filter((c) => c.subject === matrixSubject)

  const scores = data?.score_trend.slice(-limit) ?? []
  const dates = scores.map((s) => {
    const date = new Date(/Z$|[+-]\d\d:\d\d$/.test(s.submitted_at) ? s.submitted_at : s.submitted_at + 'Z')
    return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
  })
  const scoreLabels =
    new Set(dates).size === dates.length
      ? dates
      : dates.map((_, i) => '第 ' + ((data?.score_trend.length ?? 0) - dates.length + i + 1) + ' 次')
  const unavailable = offline || !!error
  const points = data?.knowledge_radar ?? []
  const query = subject ? '?subject=' + subject : ''
  const now = new Date()
  const hour = now.getHours()
  const greeting =
    hour < 6 ? '你好' : hour < 12 ? '上午好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const countdown = cockpit.data?.countdown

  return (
    <div className="stack dashboard">
      <section className="welcome card">
        <Geometry />
        <div className="welcome-grid relative">
          <div className="min-w-0">
            <div className="today">
              {now.toLocaleDateString('zh-CN', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                weekday: 'long',
              })}
            </div>
            <h1>
              {greeting}，{user.display_name.split(/[（(]/)[0]}
            </h1>
            <div className="row mt-2 mb-5 gap-3">
              <button className="exam-context !my-0" onClick={() => settings('province')}>
                <MapPin size={16} />
                <span>
                  {province
                    ? [
                        shortRegion(province.name),
                        province.exam_region || '全国通用',
                        province.exam_mode.match(/3\+[^）)]*/)?.[0] || user.grade,
                      ].join(' · ')
                    : '查看考区与年级'}
                </span>
                <ChevronRight size={14} />
              </button>
              <button type="button" className="link text-caption" onClick={() => navigate('/provinces')}>
                全国 31 省考情
                <ChevronRight size={13} />
              </button>
            </div>
            <div className="row quick">
              <button className="btn primary" onClick={() => navigate('/textbooks' + query)}>
                <LibraryBig />
                AI 课本精讲
              </button>
              <button className="btn" onClick={() => navigate('/snap' + query)}>
                <ScanLine />
                拍照识题
              </button>
              <button className="btn" onClick={() => navigate('/graph' + query)}>
                <Orbit />
                探索知识图谱
              </button>
              <button className="btn" onClick={() => navigate('/notes' + query)}>
                <BookOpenText />
                打开讲义笔记
              </button>
            </div>
          </div>
          {countdown && <Countdown date={countdown} />}
        </div>
      </section>
      <Halls />
      {!offline && (
        <div>
          <div className="subjects mb-3">
            {subjectMeta.map(({ id, label }) => (
              <button key={id} aria-pressed={id === matrixSubject} onClick={() => setMatrixSubject(id)}>
                {label.slice(2)}
              </button>
            ))}
          </div>
          <Feed compact key={matrixSubject} subject={matrixSubject} />
        </div>
      )}
      {cockpit.error && <ErrorNotice error={cockpit.error} retry={cockpit.reload} />}
      {cockpit.loading && !cockpit.data && !offline && (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card space-y-3 !p-5">
              <div className="skeleton h-4 w-24" />
              <div className="skeleton h-5 w-4/5" />
              <div className="skeleton h-8 w-28" />
            </div>
          ))}
        </section>
      )}
      {cockpit.data?.daily_plan && cockpit.data.daily_plan.length > 0 && (
        <section className="stack !gap-3">
          <div className="row justify-between">
            <h2 className="section-title row">
              <PencilLine className="text-brand" size={20} />
              今日三步 AI 备考路径
            </h2>
            <span className="muted text-caption">
              按当前考区（{shortRegion(cockpit.data.province_name)}）与个人学情自动编排
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {cockpit.data.daily_plan.map((item) => (
              <article key={item.step} className="card plan-step flex flex-col justify-between gap-4 !p-5">
                <div>
                  <div className="row justify-between mb-2.5">
                    <span className="badge blue tabular-nums">0{item.step}</span>
                    <span className="muted inline-flex items-center gap-1 text-caption tabular-nums">
                      <Clock3 size={13} />约 {item.duration_min} 分钟
                    </span>
                  </div>
                  <h3 className="text-[15px] font-semibold leading-snug text-ink">
                    <MathText text={item.title} />
                  </h3>
                  <p className="muted mt-1.5 text-caption leading-5">
                    <MathText text={item.subtitle} />
                  </p>
                </div>
                <button type="button" className="link self-start" onClick={() => navigate(item.target_path)}>
                  {item.action_label}
                  <ArrowRight size={14} />
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="summary-toolbar row">
        <h2 className="section-title">学情分析</h2>
        <div className="subjects" aria-label="选择学科">
          {choices.map(([key, label]) => (
            <button
              key={key}
              aria-pressed={subject === key}
              onClick={() => {
                setSubject(key)
                if (key === 'math' || key === 'physics' || key === 'chemistry') {
                  setMatrixSubject(key)
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button className="btn export" onClick={() => setShow(true)}>
          <FileDown />
          导出学习报告
        </button>
      </div>
      {error && <ErrorNotice error={error} retry={reload} />}
      {loading && !data && !offline ? (
        <DashboardSkeleton />
      ) : (
        <>
          <section className="metrics" aria-busy={loading}>
            <Metric
              title="累计交卷"
              value={data?.total_submissions}
              icon={ClipboardCheck}
              unit="份"
              tone="sky"
            />
            <Metric
              title="平均得分率"
              value={data?.average_accuracy_pct ?? undefined}
              icon={TrendingUp}
              unit="%"
              tone="green"
            />
            <Metric
              title="累计作答题数"
              value={data?.total_questions_answered}
              icon={NotebookPen}
              unit="题"
              tone="ochre"
            />
            <Metric
              title="待巩固错题"
              value={data?.unmastered_wrong_questions}
              icon={BookMarked}
              unit="题"
              tone="red"
            />
          </section>
          {data && (
            <div className="muted text-caption tabular-nums">
              <p>{submissionSummary(data)}</p>
              {snapshotNote(data) && <p>{snapshotNote(data)}</p>}
            </div>
          )}
          <section className="data-grid">
            <div className="card">
              <div className="row justify-between plot-title">
                <h3 className="section-title">历史得分趋势</h3>
                <select
                  aria-label="得分趋势范围"
                  className="plot-range"
                  value={limit}
                  onChange={(e) => setLimit(+e.target.value)}
                >
                  <option value="10">最近 10 次</option>
                  <option value="20">最近 20 次</option>
                  <option value="0">全部记录</option>
                </select>
              </div>
              {scores.length ? (
                <ScoreChart scores={scores} labels={scoreLabels} />
              ) : (
                <NoScores unavailable={unavailable} />
              )}
            </div>
            <div className="card">
              <div className="row justify-between plot-title">
                <h3 className="section-title">知识点掌握率</h3>
                {points.length > 0 && <span className="muted text-caption">已评分 {data?.graded_questions} 题 · {points.length} 个知识点</span>}
              </div>
              {points.length ? (
                <RadarChart
                  labels={points.map((k) => {
                    const name = choices.find(([id]) => id === k.subject)?.[1]
                    return (!subject && name ? name + ' · ' : '') + k.knowledge_point
                  })}
                  values={points.map((k) => k.mastery_rate)}
                />
              ) : (
                <NoScores radar unavailable={unavailable} />
              )}
            </div>
          </section>

          {cockpit.data && cockpit.data.chapters.length > 0 && (
            <section className="card stack">
              <div className="row justify-between gap-3">
                <div>
                  <h2 className="section-title flex items-center gap-2">
                    <BookOpenText size={18} className="text-brand" />
                    {cockpit.data.total_chapters} 章新课标通关矩阵
                  </h2>
                  <p className="muted mt-1 text-caption">
                    覆盖必修第一册至选择性必修全册核心章节，直接关联专题测验与复习讲义
                  </p>
                </div>
                <div className="row gap-3">
                  <div className="subjects" role="group" aria-label="切换教材学科">
                    {subjectMeta.map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={matrixSubject === id}
                        onClick={() => setMatrixSubject(id)}
                      >
                        {label.replace('高中', '')}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="link" onClick={() => navigate('/knowledge')}>
                    查看全部 {cockpit.data.total_chapters} 章
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
              {!visibleChapters.length ? (
                <Empty title="当前学科暂无章节记录" description="可切换其他学科或进入知识库查看全部章节。" />
              ) : (
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                  {visibleChapters.map((ch) => {
                    const pct = ch.mastery_pct
                    return (
                      <article
                        key={ch.id}
                        className="chapter-tile flex flex-col justify-between gap-3 rounded-xl border border-line p-4"
                        style={
                          {
                            '--heat':
                              pct === null
                                ? 'var(--muted)'
                                : pct >= 80
                                  ? 'var(--teal)'
                                  : pct >= 60
                                    ? 'var(--blue)'
                                    : 'var(--rose)',
                          } as React.CSSProperties
                        }
                      >
                        <div className="space-y-2">
                          <div className="row justify-between gap-2 text-caption">
                            <span className="muted">
                              {ch.book_name} · {ch.grade_hint}
                            </span>
                            <span className="badge">{ch.gaokao_weight}</span>
                          </div>
                          <h3 className="text-[15px] font-semibold text-ink">
                            第 {ch.chapter_no} 章 · <MathText text={ch.title} />
                          </h3>
                          <div className="flex flex-wrap gap-1.5">
                            {ch.key_points.slice(0, 3).map((kp) => (
                              <span key={kp} className="badge">
                                <MathText text={kp} />
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="space-y-2 border-t border-line pt-3">
                          <div className="row justify-between text-caption tabular-nums">
                            <span className="muted">
                              {ch.question_count} 题 · {ch.resource_count} 份资料
                            </span>
                            <span className="font-medium text-ink">
                              {pct !== null ? `掌握率 ${pct}%` : '待测评'}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-stone-200">
                            <div
                              className="h-full rounded-full bg-[var(--heat)]"
                              style={{ width: (pct ?? 0) + '%' }}
                            />
                          </div>
                          <div className="row justify-between pt-1">
                            {ch.quizzes.length > 0 ? (
                              <button
                                type="button"
                                className="link text-caption"
                                onClick={() => navigate('/exams/take/' + ch.quizzes[0].id)}
                              >
                                专题测验
                                <ArrowRight size={13} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="link text-caption"
                                onClick={() => navigate('/adaptive?subject=' + ch.subject)}
                              >
                                自适应刷题
                                <ArrowRight size={13} />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={!ch.handbook_resource_id}
                              className="link text-caption"
                              onClick={() => navigate('/notes?handbook=' + ch.handbook_resource_id)}
                            >
                              精读讲义
                            </button>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </section>
          )}

          <section className="card">
            <div className="row justify-between mb-2">
              <h2 className="section-title">个性化学习推荐</h2>
              <div className="row gap-4">
                <button className="link" onClick={() => navigate('/notes?tab=directory')}>
                  权威公开资源库
                  <ChevronRight size={15} />
                </button>
                <button className="link" onClick={() => navigate('/notes?tab=resources')}>
                  全部本校资料
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
            {data?.recommended_resources.length ? (
              <ResourceList items={data.recommended_resources} />
            ) : (
              <p className="muted mt-3">系统会根据你的薄弱知识点推荐相关讲义、博客和视频。</p>
            )}
          </section>
        </>
      )}
      {show && <Reports subject={subject} close={() => setShow(false)} />}
    </div>
  )
}
