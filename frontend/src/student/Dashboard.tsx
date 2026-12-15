import { useState } from 'react'
import {
  BookMarked,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileDown,
  MapPin,
  NotebookPen,
  PenLine,
  Printer,
  Radar,
  Target,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import { RadarChart, ScoreChart, type ScorePoint } from '../Charts'
import { DashboardSkeleton, ErrorNotice, Modal, useLoad, useWorkspace } from '../ui'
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
    'id' | 'title' | 'subject' | 'resource_type' | 'knowledge_tags' | 'description' | 'source_url'
  >[]
}

const choices = [
  ['', '全部学科'],
  ['math', '数学'],
  ['physics', '物理'],
  ['chemistry', '化学'],
]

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
          <button className="btn primary mb-5" onClick={async () => {
            await document.fonts.ready
            window.print()
          }}>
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

export default function Dashboard({ offline }: { offline: boolean }) {
  const { user, provinces, navigate, settings } = useWorkspace()
  const province = provinces.find((p) => p.code === user.province_code)
  const [subject, setSubject] = useState('')
  const [show, setShow] = useState(false)
  const [limit, setLimit] = useState(10)
  const { data, loading, error, reload } = useLoad(
    async () =>
      offline
        ? undefined
        : (await api.get<Stats>('/api/stats/student', { params: { subject: subject || undefined } })).data,
    [subject, offline],
  )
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
  return (
    <div className="stack dashboard">
      <section className="welcome card">
        <Geometry />
        <div className="relative">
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
          <button className="exam-context" onClick={() => settings('province')}>
            <MapPin size={16} />
            <span>
              {province
                ? [
                    province.name.split('（')[0],
                    province.exam_mode.replace(/，[^）]+/g, ''),
                    province.textbook_version.split(' / ')[0],
                  ].join(' · ')
                : '查看考区与年级'}
            </span>
            <ChevronRight size={14} />
          </button>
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
          </div>
        </div>
      </section>

      <div className="summary-toolbar row">
        <h2 className="section-title">学情分析</h2>
        <div className="subjects" aria-label="选择学科">
          {choices.map(([key, label]) => (
            <button key={key} aria-pressed={subject === key} onClick={() => setSubject(key)}>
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
      <section className="card">
        <div className="row justify-between mb-2">
          <h2 className="section-title">个性化学习推荐</h2>
          <button className="link" onClick={() => navigate('/knowledge?tab=resources')}>
            全部资料
            <ChevronRight size={15} />
          </button>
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
