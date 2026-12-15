import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  Film,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sparkles,
  Video,
  Wrench,
} from 'lucide-react'
import { api, errorMessage } from './api'
import { useWorkspace } from './ui'

export interface AgentTraceStep {
  step: string
  status: 'ok' | 'warn' | 'error'
  detail: string
  duration_ms?: number
}

export interface SandboxArtifact {
  skill: 'interactive-sim-builder' | 'explainer-video-director' | string
  title: string
  subject: 'math' | 'physics' | 'chemistry'
  engine_mode: string
  model?: string
  notes?: string
  html: string
  duration?: number
  manim_code?: string
  verified?: boolean
  trace?: AgentTraceStep[]
}

export default function SandboxArtifactFrame({
  artifact: initialArtifact,
  problemText,
  allowRefine = true,
}: {
  artifact: SandboxArtifact
  problemText?: string
  allowRefine?: boolean
}) {
  const { notify } = useWorkspace()
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [artifact, setArtifact] = useState<SandboxArtifact>(initialArtifact)
  const [height, setHeight] = useState(520)
  const [expanded, setExpanded] = useState(false)
  const [showTrace, setShowTrace] = useState(false)
  const [showCode, setShowCode] = useState(false)
  const [recording, setRecording] = useState(false)
  const [refineText, setRefineText] = useState('')
  const [refining, setRefining] = useState(false)

  useEffect(() => {
    setArtifact(initialArtifact)
  }, [initialArtifact])

  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return
      const msg = ev.data || {}
      if (msg.type === 'zhixu:resize' && typeof msg.height === 'number') {
        setHeight(Math.max(400, Math.min(820, Math.round(msg.height + 10))))
      } else if (msg.type === 'zhixu:record_done' && typeof msg.dataUrl === 'string') {
        setRecording(false)
        const a = document.createElement('a')
        a.href = msg.dataUrl
        a.download = `${(artifact.title || 'zhixu-demo').replace(/[^\w\u4e00-\u9fff-]+/g, '_')}.webm`
        document.body.appendChild(a)
        a.click()
        a.remove()
        notify('WebM 讲解视频已录制并开始下载')
      } else if (msg.type === 'zhixu:record_error') {
        setRecording(false)
        notify(String(msg.error || '视频录制失败'), 'error')
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [artifact.title, notify])

  function triggerRecordVideo() {
    if (recording || !iframeRef.current?.contentWindow) return
    setRecording(true)
    const duration = Math.max(5, Math.min(18, artifact.duration || 9))
    notify(`正在实时录制 ${duration} 秒 WebM 视频，请稍候…`)
    iframeRef.current.contentWindow.postMessage({ type: 'zhixu:record_video', duration }, '*')
  }

  function downloadManimScript() {
    if (!artifact.manim_code) return
    const blob = new Blob([artifact.manim_code], { type: 'text/x-python;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'problem_explainer_scene.py'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  async function submitRefine(e: React.FormEvent) {
    e.preventDefault()
    const fb = refineText.trim()
    if (!fb || refining) return
    setRefining(true)
    try {
      const { data } = await api.post<SandboxArtifact>(
        '/api/skills/sim/generate',
        {
          problem_text: problemText || artifact.title,
          subject: artifact.subject || 'physics',
          chapter_title: artifact.title,
          feedback: fb,
          previous_html: artifact.html,
        },
        { timeout: 180000 },
      )
      setArtifact(data)
      setRefineText('')
      notify('已根据你的修改意见重新生成并通过沙箱校验')
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setRefining(false)
    }
  }

  const isVideo = artifact.skill === 'explainer-video-director'
  const engineLabel =
    artifact.engine_mode === 'llm_synthesized'
      ? `大模型实时编写 (${artifact.model || 'LLM'})`
      : artifact.engine_mode === 'llm_director'
        ? '大模型导演分镜'
        : artifact.engine_mode === 'math_expr_compiler'
          ? '数学表达式即时编译引擎'
          : artifact.engine_mode === 'parametric_engine'
            ? '参数化数理化仿真引擎'
            : '规则分镜渲染引擎'

  return (
    <div className={'sim-card' + (expanded ? ' is-expanded' : '')}>
      <div className="sim-card-head">
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <span className={isVideo ? 'badge amber' : 'badge blue'}>
            {isVideo ? <Video size={12} /> : <Sparkles size={12} />}
            {artifact.skill}
          </span>
          <strong className="text-sm truncate">{artifact.title}</strong>
          {artifact.verified !== false && (
            <span className="badge teal text-[11px]">
              <CheckCircle2 size={11} />
              沙箱校验 PASSED
            </span>
          )}
        </div>

        <div className="row gap-1.5 shrink-0">
          <button
            type="button"
            className="btn text-xs"
            disabled={recording}
            onClick={triggerRecordVideo}
            title="从当前画布实时录制并导出 WebM 视频文件"
          >
            <Film size={13} />
            {recording ? '录制中…' : '导出 WebM 视频'}
          </button>

          {artifact.manim_code && (
            <button
              type="button"
              className="btn text-xs"
              onClick={() => setShowCode((v) => !v)}
              title="查看或下载已通过 Python AST 校验的 ManimCE 脚本"
            >
              <Code2 size={13} />
              Manim 脚本
            </button>
          )}

          <button
            type="button"
            className="btn text-xs !px-2"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? '收起' : '全屏查看'}
          >
            {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      {/* Collapsible Agent Execution Trace */}
      <div className="px-3.5 py-2 border-b border-[var(--line)] bg-[var(--surface-2)]/60 flex items-center justify-between gap-2 flex-wrap text-xs">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-[var(--secondary)] hover:text-[var(--ink)]"
          onClick={() => setShowTrace((v) => !v)}
        >
          {showTrace ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Wrench size={12} />
          <span>执行引擎：{engineLabel}</span>
          {artifact.trace && <span className="muted">· {artifact.trace.length} 步校验轨迹</span>}
        </button>
        {artifact.notes && <span className="muted truncate max-w-[460px]">{artifact.notes}</span>}
      </div>

      {showTrace && artifact.trace && artifact.trace.length > 0 && (
        <ol className="px-4 py-2.5 border-b border-[var(--line)] bg-[#0b1120] text-slate-300 text-xs space-y-1 font-mono">
          {artifact.trace.map((st, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <span className={st.status === 'ok' ? 'text-emerald-400' : st.status === 'warn' ? 'text-amber-400' : 'text-rose-400'}>
                [{st.status.toUpperCase()}]
              </span>
              <span className="text-sky-300">{st.step}</span>
              <span className="flex-1 text-slate-300">{st.detail}</span>
              {typeof st.duration_ms === 'number' && <span className="text-slate-500">{st.duration_ms}ms</span>}
            </li>
          ))}
        </ol>
      )}

      {/* Sandboxed live interactive iframe */}
      <iframe
        ref={iframeRef}
        title={artifact.title}
        className="w-full border-0 block bg-[#070c18]"
        style={{ height: expanded ? 'calc(100dvh - 180px)' : `${height}px` }}
        sandbox="allow-scripts"
        srcDoc={artifact.html}
      />

      {/* Optional Manim CE Script viewer */}
      {showCode && artifact.manim_code && (
        <div className="p-3.5 border-t border-[var(--line)] bg-[#070b14] text-slate-200">
          <div className="row justify-between mb-2">
            <span className="text-xs font-mono text-sky-300">
              problem_explainer_scene.py（已通过 Python AST 校验 · 运行命令：manim -pqh problem_explainer_scene.py ProblemExplainerScene）
            </span>
            <button type="button" className="btn text-xs" onClick={downloadManimScript}>
              <Download size={13} />
              下载 .py 脚本
            </button>
          </div>
          <pre className="text-xs font-mono overflow-x-auto max-h-60 p-3 rounded-lg bg-black/50 border border-white/10">
            {artifact.manim_code}
          </pre>
        </div>
      )}

      {/* Iterative refinement bar for interactive simulations */}
      {allowRefine && !isVideo && (
        <form
          onSubmit={submitRefine}
          className="px-3.5 py-2.5 border-t border-[var(--line)] bg-[var(--surface)] flex items-center gap-2"
        >
          <input
            className="field flex-1 text-xs"
            disabled={refining}
            value={refineText}
            onChange={(e) => setRefineText(e.target.value)}
            placeholder="对这个仿真不满意？直接提修改要求（如：把磁场改为垂直向外、增加动能曲线、显示临界圆弧半径）…"
          />
          <button type="submit" className="btn text-xs" disabled={refining || refineText.trim().length < 2}>
            <RefreshCw size={13} className={refining ? 'animate-spin' : ''} />
            {refining ? '重构并校验中…' : '迭代微调'}
          </button>
        </form>
      )}
    </div>
  )
}
