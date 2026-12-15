import { useState } from 'react'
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
  Globe2,
  MapPin,
  NotebookPen,
  PenLine,
  Printer,
  Radar,
  Sigma,
  Target,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import { RadarChart, ScoreChart, type ScorePoint } from '../Charts'
import { DashboardSkeleton, Empty, ErrorNotice, MathText, Modal, useLoad, useWorkspace } from '../ui'
import { ResourceList } from '../ResourcePreview'
import type { ResourceSummaryOut } from '../types'
import './dashboard.css'
import { Geometry } from './Geometry'
import { DiagnosisReport } from './DiagnosisReport'

interface Stats {
  total_submissions: number
  total_questions_answered: number
  average_accuracy_pct: number
  unmastered_wrong_questions: number
  score_trend: Array<ScorePoint & { submitted_at: string }>
  knowledge_radar: Array<{ knowledge_point: string; mastery_rate: number }>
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

export interface CurriculumChapterOverview {
  id: number
  subject: string
  book_name: string
  grade_hint: string
  chapter_no: number
  title: string
  key_points: string[]
  gaokao_weight: string
  exam_tips: string
  quiz_count: number
  quizzes: Array<{ id: number; title: string; province_code: string }>
  question_count: number
  resource_count: number
  answered_count: number
  mastery_pct: number | null
}

export interface CurriculumOverview {
  countdown: {
    grade: string
    target_year: number
    target_date: string
    days_left: number
  }
  province_code: string
  province_name: string
  total_chapters: number
  total_published_quizzes: number
  total_pool_questions: number
  total_resources: number
  daily_plan: Array<{
    step: number
    title: string
    subtitle: string
    duration_min: number
    action_label: string
    target_path: string
  }>
  chapters: CurriculumChapterOverview[]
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
      <strong>{radar ? '暂无知识点数据' : '暂无测验记录'}</strong>
      <p>{radar ? '完成作答后，查看各知识点的掌握情况' : '完成一次测验后，这里将展示得分变化'}</p>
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
    async () =>
      offline ? undefined : (await api.get<CurriculumOverview>('/api/curriculum/overview')).data,
    [offline, user.province_code, user.grade],
  )

  const activeMatrixSubject = (subject || matrixSubject) as 'math' | 'physics' | 'chemistry'
  const visibleChapters = (cockpit.data?.chapters ?? []).filter((c) => c.subject === activeMatrixSubject)

  const scores = data?.score_trend.slice(-limit) ?? []
  const dates = scores.map((s) => {
    const date = new Date(/Z$|[+-]\d\d:\d\d$/.test(s.submitted_at) ? s.submitted_at : s.submitted_at + 'Z')
    return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
  })
  const scoreLabels =
    new Set(dates).size === dates.length
      ? dates
      : dates.map((_, i) => '第 ' + ((data?.total_submissions ?? 0) - dates.length + i + 1) + ' 次')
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
                        province.exam_mode.replace(/，[^）]+/g, ''),
                      ].join(' · ')
                    : '查看考区与年级'}
                </span>
                <ChevronRight size={14} />
              </button>
              <button type="button" className="link text-xs" onClick={() => navigate('/provinces')}>
                全国 31 省考情
                <ChevronRight size={13} />
              </button>
            </div>
            <div className="row quick">
              <button className="btn primary" onClick={() => navigate('/exams' + query)}>
                <PenLine />
                开始测验
              </button>
              <button className="btn" onClick={() => navigate('/adaptive' + query)}>
                <Target />
                自适应刷题
              </button>
              <button className="btn" onClick={() => navigate('/wrong' + query)}>
                <BookMarked />
                错题巩固
              </button>
              <button className="btn" onClick={() => navigate('/knowledge?tab=directory')}>
                <Globe2 />
                找资料与真题
              </button>
            </div>
            {cockpit.data && (
              <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line/80 pt-3.5 text-xs muted tabular-nums">
                <span>覆盖全国 {Math.max(provinces.length - 1, 31)} 省考情</span>
                <span>·</span>
                <span>{cockpit.data.total_chapters} 章高中数理化课标</span>
                <span>·</span>
                <span>{cockpit.data.total_published_quizzes} 套专题试卷</span>
                <span>·</span>
                <span>{cockpit.data.total_pool_questions} 道精选题</span>
                <span>·</span>
                <span>{cockpit.data.total_resources} 份可溯源资料</span>
              </div>
            )}
          </div>

          {countdown && (
            <aside className="countdown-card" aria-label="高考倒计时">
              <div className="row justify-between text-xs muted">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                  <CalendarClock size={15} className="text-brand" />
                  {countdown.target_year} 年高考倒计时
                </span>
                <span className="badge blue">{countdown.grade}</span>
              </div>
              <div className="mt-3 flex items-baseline gap-1.5">
                <strong className="text-4xl font-bold tracking-tight text-brand tabular-nums">
                  {countdown.days_left}
                </strong>
                <span className="muted text-sm">天</span>
              </div>
              <p className="muted mt-2 text-xs tabular-nums">目标开考日：{countdown.target_date}</p>
            </aside>
          )}
        </div>
      </section>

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
            <h2 className="section-title">今日三步备考计划</h2>
            <span className="muted text-xs">
              按当前考区（{shortRegion(cockpit.data.province_name)}）与个人学情自动编排
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {cockpit.data.daily_plan.map((item) => (
              <article key={item.step} className="card flex flex-col justify-between gap-4 !p-5">
                <div>
                  <div className="row justify-between mb-2.5">
                    <span className="badge blue tabular-nums">STEP 0{item.step}</span>
                    <span className="muted inline-flex items-center gap-1 text-xs tabular-nums">
                      <Clock3 size={13} />
                      约 {item.duration_min} 分钟
                    </span>
                  </div>
                  <h3 className="text-[15px] font-semibold leading-snug text-ink">{item.title}</h3>
                  <p className="muted mt-1.5 text-xs leading-5">{item.subtitle}</p>
                </div>
                <button
                  type="button"
                  className="btn self-start"
                  onClick={() => navigate(item.target_path)}
                >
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
            <Metric title="累计测验" value={data?.total_submissions} icon={ClipboardCheck} unit="次" tone="sky" />
            <Metric
              title="平均得分率"
              value={data?.total_submissions ? data.average_accuracy_pct : undefined}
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
                {points.length > 0 && <span className="muted text-xs">{points.length} 个知识点</span>}
              </div>
              {points.length ? (
                <RadarChart
                  labels={points.map((k) => k.knowledge_point)}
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
                    高中数理化 {cockpit.data.total_chapters} 章课标掌握矩阵
                  </h2>
                  <p className="muted mt-1 text-xs">
                    覆盖必修第一册至选择性必修全册核心章节，直接关联专题测验与复习讲义
                  </p>
                </div>
                <div className="row gap-3">
                  {!subject && (
                    <div className="subjects" role="group" aria-label="切换教材学科">
                      {subjectMeta.map(({ id, label }) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={activeMatrixSubject === id}
                          onClick={() => setMatrixSubject(id)}
                        >
                          {label.replace('高中', '')}
                        </button>
                      ))}
                    </div>
                  )}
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
                  const tone =
                    pct === null ? 'bg-stone-200' : pct >= 80 ? 'bg-mastery' : pct >= 60 ? 'bg-brand' : 'bg-wrong'
                  return (
                    <article
                      key={ch.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-paper/50 p-4 transition hover:border-brand/40 hover:bg-white"
                    >
                      <div className="space-y-2">
                        <div className="row justify-between gap-2 text-xs">
                          <span className="muted">
                            {ch.book_name} · {ch.grade_hint}
                          </span>
                          <span className="badge">{ch.gaokao_weight}</span>
                        </div>
                        <h3 className="text-[15px] font-semibold text-ink">
                          第 {ch.chapter_no} 章 · {ch.title}
                        </h3>
                        <div className="flex flex-wrap gap-1.5">
                          {ch.key_points.slice(0, 3).map((kp) => (
                            <span key={kp} className="badge">
                              <MathText text={kp} />
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-2 border-t border-line/70 pt-3">
                        <div className="row justify-between text-xs tabular-nums">
                          <span className="muted">
                            {ch.question_count} 题 · {ch.resource_count} 份资料
                          </span>
                          <span className="font-medium text-ink">
                            {pct !== null ? `掌握率 ${pct}%` : '待测评'}
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-stone-200/80">
                          <div
                            className={'h-full rounded-full ' + tone}
                            style={{ width: (pct !== null ? Math.max(pct, 6) : 0) + '%' }}
                          />
                        </div>
                        <div className="row justify-between pt-1">
                          {ch.quizzes.length > 0 ? (
                            <button
                              type="button"
                              className="link text-xs"
                              onClick={() => navigate('/exams/take/' + ch.quizzes[0].id)}
                            >
                              做本节专题卷
                              <ArrowRight size={13} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="link text-xs"
                              onClick={() => navigate('/adaptive?subject=' + ch.subject)}
                            >
                              自适应刷题
                              <ArrowRight size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="muted text-xs hover:text-brand"
                            onClick={() => navigate('/knowledge?tab=curriculum&subject=' + ch.subject)}
                          >
                            考情要点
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
                <button className="link" onClick={() => navigate('/knowledge?tab=directory')}>
                  权威公开资源库
                  <ChevronRight size={15} />
                </button>
                <button className="link" onClick={() => navigate('/knowledge?tab=resources')}>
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
