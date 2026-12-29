import { useState } from 'react'
import { Film, Maximize2, Minimize2, Play, RefreshCw, Activity, X } from 'lucide-react'
import { api, errorMessage } from './api'
import { ErrorNotice, MathText } from './ui'

export interface DynamicVisualResult {
  title: string
  subject: string
  scene_type: string
  summary: string
  stages: { t0: number; t1: number; label: string; caption: string }[]
  html: string
  mode: string
}

export default function DynamicSimPlayer({
  subject,
  chapterTitle = '',
  problemText,
  explanationMd = '',
  autoStart = false,
  compactTriggerLabel = '生成动态过程演示 & 录制视频',
}: {
  subject: 'math' | 'physics' | 'chemistry'
  chapterTitle?: string
  problemText: string
  explanationMd?: string
  autoStart?: boolean
  compactTriggerLabel?: string
}) {
  const [data, setData] = useState<DynamicVisualResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [booted, setBooted] = useState(false)

  async function generate() {
    if (loading) return
    setLoading(true)
    setError('')
    try {
      const resp = await api.post<DynamicVisualResult>(
        '/api/visuals/generate',
        {
          subject,
          chapter_title: chapterTitle,
          problem_text: problemText.slice(0, 10000),
          explanation_md: explanationMd.slice(0, 8000),
        },
        { timeout: 180000 },
      )
      setData(resp.data)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  if (autoStart && !booted && !data && !loading) {
    setBooted(true)
    void generate()
  }

  if (!data) {
    return (
      <div className="sim-launcher">
        <button
          type="button"
          className="sim-launch-btn"
          disabled={loading}
          onClick={() => void generate()}
        >
          {loading ? <RefreshCw size={14} className="animate-spin" /> : <Film size={14} />}
          <span>{loading ? '正在按本题建模并生成动态过程画板…' : compactTriggerLabel}</span>
        </button>
        {error && <ErrorNotice error={error} />}
      </div>
    )
  }

  const modeTag =
    data.mode === 'codex_cli'
      ? 'GPT 订阅实时编程仿真'
      : data.mode === 'live_llm'
        ? '大模型实时编程仿真'
        : '实时物理/数学数值仿真'

  return (
    <div className={'sim-card' + (expanded ? ' is-expanded' : '')}>
      <div className="sim-card-head">
        <div className="row min-w-0">
          <Play size={14} className="text-[var(--blue)] shrink-0" />
          <strong className="truncate text-sm"><MathText text={data.title} /></strong>
          <span className="badge teal shrink-0">{modeTag}</span>
        </div>
        <div className="row shrink-0">
          <button
            type="button"
            className="gpt-act-btn"
            disabled={loading}
            onClick={() => void generate()}
            title="重新生成本过程动态仿真"
          >
            <Activity size={13} />
            {loading ? '重绘中…' : '重新生成'}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? '退出全屏演示' : '全屏放大演示'}
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          {expanded && (
            <button type="button" className="icon-btn" onClick={() => setExpanded(false)} aria-label="关闭">
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {data.summary && <p className="sim-card-summary"><MathText text={data.summary} /></p>}

      <iframe
        title={data.title}
        className="sim-iframe"
        sandbox="allow-scripts allow-downloads"
        srcDoc={data.html}
      />
    </div>
  )
}
