import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, Download, Film, Loader2, Maximize2, Minimize2, Share2, X } from 'lucide-react'
import { api, errorMessage } from './api'
import { MathText } from './MathText'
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

/** Inject strict offline CSP so arbitrary generated HTML cannot exfiltrate data or load external scripts. */
function hardenSandboxHtml(rawHtml: string): string {
  const cspMeta =
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src \'none\';">'
  const html = rawHtml || ''
  if (/http-equiv=["']Content-Security-Policy["']/i.test(html)) return html
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${cspMeta}`)
  }
  return `<!doctype html><html><head><meta charset="utf-8">${cspMeta}</head><body>${html}</body></html>`
}

export default function SandboxArtifactFrame({
  artifact: initialArtifact,
  problemText,
  allowRefine = true,
  onClose,
  onShare,
  bare = false,
}: {
  artifact: SandboxArtifact
  problemText?: string
  allowRefine?: boolean
  onClose?: () => void
  onShare?: () => void | Promise<void>
  bare?: boolean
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

  const hardenedHtml = useMemo(() => hardenSandboxHtml(artifact.html), [artifact.html])

  useEffect(() => {
    setArtifact(initialArtifact)
  }, [initialArtifact])

  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return
      if (!ev.data || typeof ev.data !== 'object') return
      const msg = ev.data as Record<string, unknown>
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

  function downloadSourceFile() {
    const isManim = Boolean(artifact.manim_code)
    const content = isManim ? artifact.manim_code! : artifact.html
    const filename = isManim
      ? 'problem_explainer_scene.py'
      : `${(artifact.title || 'orrery-artifact').replace(/[^\w\u4e00-\u9fff-]+/g, '_')}.html`
    const blob = new Blob([content], { type: isManim ? 'text/x-python;charset=utf-8' : 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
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
      setShowCode(false)
      setRefineText('')
      notify('已根据你的建议更新作品')
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setRefining(false)
    }
  }

  const isVideo = artifact.skill === 'explainer-video-director'
  const engineLabel =
    artifact.engine_mode === 'inline_artifact'
      ? `模型原生交互绘制 (${artifact.model || 'LLM'})`
      : artifact.engine_mode === 'llm_synthesized'
        ? `大模型实时编写 (${artifact.model || 'LLM'})`
        : artifact.engine_mode === 'llm_director'
          ? '大模型导演分镜'
          : artifact.engine_mode === 'math_expr_compiler'
            ? '数学表达式即时编译引擎'
            : artifact.engine_mode === 'parametric_engine'
              ? '参数化数理化仿真引擎'
              : '规则分镜渲染引擎'

  const hasCode = Boolean(artifact.manim_code || artifact.html)
  const scriptVisible = showCode && hasCode
  const stageHeight = bare ? Math.max(height, 560) : height
  const action = 'inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-2)] hover:text-[var(--ink)]'

  return (
    <div className={`flex min-w-0 flex-col overflow-hidden bg-[var(--surface)] text-xs text-[var(--secondary)] ${
      expanded ? 'fixed inset-0 z-[90] overflow-y-auto' : bare ? '' : 'mt-3 rounded-2xl border border-[var(--line)]'
    }`}>
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--line)] px-3 py-2">
        <h3 className="min-w-0 flex-[1_1_9rem] truncate pl-1 text-sm font-medium text-[var(--ink)]" title={artifact.title}>
          <MathText text={artifact.title} />
        </h3>
        {hasCode && (
          <div role="group" aria-label="作品视图" className="flex rounded-lg bg-[var(--surface-2)] p-0.5">
            {[false, true].map(code => (
              <button
                key={String(code)}
                type="button"
                aria-pressed={scriptVisible === code}
                onClick={() => setShowCode(code)}
                className="rounded-md px-3 py-1 aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)] aria-pressed:shadow-sm"
              >
                {code ? (artifact.manim_code ? '脚本' : '源码') : '预览'}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex items-center">
          {onShare && (
            <button type="button" className={action} onClick={() => void onShare()} title="生成公开分享链接">
              <Share2 size={14} />
              分享
            </button>
          )}
          <button type="button" className={action} disabled={recording || refining} onClick={triggerRecordVideo} title="录制并下载 WebM 视频">
            <Film size={14} />
            {recording ? '录制中…' : '导出视频'}
          </button>
          <button type="button" className={action} onClick={() => setExpanded(v => !v)}>
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {expanded ? '退出全屏' : '全屏'}
          </button>
          {onClose && (
            <button type="button" className={action} aria-label="关闭作品" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>
      </header>

      <div className={expanded ? 'min-h-48 flex-1' : ''} style={{ height: expanded ? undefined : stageHeight }}>
        <iframe
          ref={iframeRef}
          title={artifact.title}
          className={scriptVisible ? 'hidden' : 'block h-full w-full border-0'}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={hardenedHtml}
        />
        {scriptVisible && (
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-[var(--line)]">
              <span className="truncate font-mono text-[11px]">{artifact.manim_code ? 'problem_explainer_scene.py' : `${artifact.title}.html`}</span>
              <button type="button" className={action + ' shrink-0'} onClick={downloadSourceFile}>
                <Download size={14} /> {artifact.manim_code ? '下载脚本' : '下载 HTML'}
              </button>
            </div>
            <pre className="flex-1 overflow-auto px-4 py-3 font-mono text-[11.5px] leading-5 text-[var(--ink)]">
              <code>{artifact.manim_code || artifact.html}</code>
            </pre>
          </div>
        )}
      </div>

      <footer className="shrink-0 border-t border-[var(--line)] px-3 py-1">
        <button
          type="button"
          className={action}
          aria-expanded={showTrace}
          onClick={() => setShowTrace(v => !v)}
        >
          运行信息
          <ChevronDown size={13} className={showTrace ? 'rotate-180' : ''} />
        </button>
        {showTrace && (
          <div className="max-h-40 space-y-1 overflow-y-auto px-2 pb-2 leading-5 [overflow-wrap:anywhere]">
            <p>{engineLabel}{artifact.verified != null && (artifact.verified ? ' · 校验通过' : ' · 校验未通过')}</p>
            {artifact.notes && <p><MathText text={artifact.notes} /></p>}
            <ol>
              {artifact.trace?.map((step, index) => (
                <li key={index}>
                  {{ ok: '通过', warn: '提醒', error: '错误' }[step.status]} · {step.step}　<MathText text={step.detail} />
                  {typeof step.duration_ms === 'number' && <span className="ml-2 tabular-nums">{step.duration_ms} ms</span>}
                </li>
              ))}
            </ol>
          </div>
        )}
        {allowRefine && !isVideo && (
          <form onSubmit={submitRefine} className="mb-2 flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] py-2 pl-4 pr-2 text-sm text-[var(--ink)]">
            <input
              aria-label="微调作品"
              className="flex-1 border-0 bg-transparent py-1"
              disabled={refining}
              value={refineText}
              onChange={e => setRefineText(e.target.value)}
              placeholder={refining ? '正在更新作品…' : '想怎么调整？例如，增加一条动能曲线'}
            />
            <button
              type="submit"
              aria-label={refining ? '正在更新作品' : '发送修改建议'}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white enabled:hover:brightness-95"
              disabled={recording || refining || refineText.trim().length < 2}
            >
              {refining ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <ArrowUp size={18} />}
            </button>
          </form>
        )}
      </footer>
    </div>
  )
}
