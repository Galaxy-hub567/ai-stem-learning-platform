import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  FileUp,
  GitBranch,
  Map,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import ModelSwitcher from '../ModelSwitcher'
import ConstellationCanvas, {
  type ConstellationCluster,
  type ConstellationEdge,
  type ConstellationNode,
} from './ConstellationGraph'
import { ErrorNotice, Loading, Modal, useLoad, useWorkspace } from '../ui'
import '../atlas.css'

interface HarnessGraphResponse {
  nodes: ConstellationNode[]
  edges: ConstellationEdge[]
  clusters: ConstellationCluster[]
  stats: {
    total_nodes: number
    personal_nodes: number
    total_edges: number
    cluster_count: number
  }
}

const subCn = { math: '高中数学', physics: '高中物理', chemistry: '高中化学' } as const

function ExtractFilesModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { notify } = useWorkspace()
  const [tab, setTab] = useState<'file' | 'text'>('file')
  const [subject, setSubject] = useState<'math' | 'physics' | 'chemistry'>('physics')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function submitFile(form: HTMLFormElement) {
    const fd = new FormData(form)
    fd.set('subject', subject)
    if (title.trim()) fd.set('title', title.trim())
    setBusy(true)
    setErr('')
    try {
      const { data } = await api.post<{ added_nodes: number; added_edges: number }>(
        '/api/harness/extract-file',
        fd,
        { timeout: 180000 },
      )
      notify(`已抽取 ${data.added_nodes} 个命题节点与 ${data.added_edges} 条推理链写入星图`)
      onDone()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function submitText(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim() || content.trim().length < 20) return
    setBusy(true)
    setErr('')
    try {
      const { data } = await api.post<{ added_nodes: number; added_edges: number }>(
        '/api/harness/extract-text',
        { title: title.trim(), subject, content: content.trim() },
        { timeout: 180000 },
      )
      notify(`已抽取 ${data.added_nodes} 个命题节点与 ${data.added_edges} 条推理链写入星图`)
      onDone()
    } catch (ex) {
      setErr(errorMessage(ex))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Extract files · 从文件或笔记抽取命题星图" onClose={() => !busy && onClose()}>
      <div className="stack">
        <p className="muted text-xs leading-6">
          运行 LearnHarness 风格三阶段抽取流水线（Extractor → Auditor 去重合并 → Merger），把任意讲义、课本或个人笔记转化为可点击的命题与推理链，直接长进你的知识星图。
        </p>
        <div className="subjects self-start">
          <button type="button" aria-pressed={tab === 'file'} onClick={() => setTab('file')}>
            上传 PDF / DOCX / MD / TXT
          </button>
          <button type="button" aria-pressed={tab === 'text'} onClick={() => setTab('text')}>
            直接粘贴笔记正文
          </button>
        </div>

        <div className="subjects self-start">
          {(['math', 'physics', 'chemistry'] as const).map((s) => (
            <button key={s} type="button" aria-pressed={subject === s} onClick={() => setSubject(s)}>
              {subCn[s]}
            </button>
          ))}
        </div>

        {tab === 'file' ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              void submitFile(e.currentTarget)
            }}
          >
            <input
              type="file"
              name="file"
              required
              accept=".pdf,.docx,.txt,.md"
              className="field w-full"
              onChange={(e) => {
                if (!title) setTitle(e.target.files?.[0]?.name.replace(/\.[^.]+$/, '') || '')
              }}
            />
            <input
              className="field w-full"
              placeholder="星群名称（可选，默认取文件名）"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            {err && <ErrorNotice error={err} />}
            <button className="btn primary" disabled={busy}>
              <FileUp size={15} />
              {busy ? '正在抽取命题与推理链…' : '开始抽取写入星图'}
            </button>
          </form>
        ) : (
          <form className="stack" onSubmit={submitText}>
            <input
              className="field w-full"
              required
              placeholder="星群标题（如：电磁感应双杆模型笔记）"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <textarea
              className="field w-full"
              rows={7}
              required
              minLength={20}
              placeholder="粘贴你的笔记、公式总结或错题复盘（至少 20 字）…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            {err && <ErrorNotice error={err} />}
            <button className="btn primary" disabled={busy || content.trim().length < 20}>
              <Sparkles size={15} />
              {busy ? '正在抽取命题与推理链…' : '抽取并融入星图'}
            </button>
          </form>
        )}
      </div>
    </Modal>
  )
}

export default function KnowledgeGraph() {
  const navigate = useNavigate()
  const { notify } = useWorkspace()
  const [subjectFilter, setSubjectFilter] = useState<string>('')
  const [searchQuery, setSearchQuery] = useState('')
  const [activeChainId, setActiveChainId] = useState('')
  const [selected, setSelected] = useState<ConstellationNode | null>(null)
  const [goalText, setGoalText] = useState('')
  const [mode, setMode] = useState<'teach' | 'practice'>('teach')
  const [extractOpen, setExtractOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [resetSignal, setResetSignal] = useState(0)

  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<HarnessGraphResponse>('/api/harness/graph')).data,
    [],
  )

  const filtered = useMemo(() => {
    if (!data) return { nodes: [], edges: [], clusters: [] }
    if (!subjectFilter) return data
    const nodes = data.nodes.filter((n) => n.subject === subjectFilter)
    const ids = new Set(nodes.map((n) => n.id))
    const edges = data.edges.filter((e) => ids.has(e.from) && ids.has(e.to))
    const clusters = data.clusters.filter((c) => c.subject === subjectFilter)
    return { nodes, edges, clusters }
  }, [data, subjectFilter])

  const handleSelect = useCallback((node: ConstellationNode | null) => {
    setSelected(node)
  }, [])

  async function startProgressiveLesson(topic: string, subject: 'math' | 'physics' | 'chemistry') {
    if (starting) return
    setStarting(true)
    try {
      const resp = await api.post<{ id: number }>('/api/harness/sessions', {
        topic: topic.trim(),
        subject,
        mode,
      })
      navigate('/learn/' + resp.data.id)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="constellation-fullbleed">
      {loading && !data && <Loading />}
      {error && <ErrorNotice error={error} retry={reload} />}

      {data && (
        <section className="constellation-stage is-hero">
          {/* Minimal Floating Top Bar (LearnHarness restraint: Search + Chains + Extract files + Map) */}
          <div className="constellation-topbar">
            <div className="constellation-search">
              <Search size={14} className="opacity-65" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search nodes...（搜索星图命题或章节）"
              />
            </div>

            <div className="constellation-top-btns">
              <div className="constellation-sub-pills">
                {[
                  ['', '全部'],
                  ['math', '数学'],
                  ['physics', '物理'],
                  ['chemistry', '化学'],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={subjectFilter === k}
                    onClick={() => {
                      setSubjectFilter(k)
                      setSelected(null)
                    }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={'lh-pill' + (activeChainId ? ' is-lit' : '')}
                onClick={() =>
                  setActiveChainId((cur) =>
                    cur ? '' : (filtered.edges[0]?.chain_id || 'chain:physics'),
                  )
                }
                title="高亮推理链"
              >
                <GitBranch size={13} />
                <span>Chains</span>
              </button>

              <button
                type="button"
                className="lh-pill"
                onClick={() => setExtractOpen(true)}
                title="上传文件或笔记，抽取命题推理链到个人星图"
              >
                <FileUp size={13} />
                <span>Extract files...</span>
              </button>

              <button
                type="button"
                className="lh-pill"
                onClick={() => navigate('/provinces')}
                title="查看全国 31 省考情地图"
              >
                <Map size={13} />
                <span>全国考情</span>
              </button>

              <button
                type="button"
                className="lh-pill"
                onClick={() => {
                  setSearchQuery('')
                  setActiveChainId('')
                  setSelected(null)
                  setResetSignal((n) => n + 1)
                }}
                title="重置视角"
              >
                <RotateCcw size={13} />
              </button>
            </div>
          </div>

          {/* 60fps Single-Canvas2D + d3-force + d3-zoom Starfield */}
          <ConstellationCanvas
            nodes={filtered.nodes}
            edges={filtered.edges}
            clusters={filtered.clusters}
            selectedId={selected?.id ?? null}
            searchQuery={searchQuery}
            activeChainId={activeChainId}
            resetSignal={resetSignal}
            onSelect={handleSelect}
          />

          {/* Progressive Disclosure: Node Capsule ONLY appears when a node is clicked */}
          {selected && (
            <aside className="constellation-node-card">
              <div className="row justify-between">
                <span className="badge blue">
                  {subCn[selected.subject]} · {selected.source_type === 'curriculum' ? '课程主干' : '个人抽取命题'}
                </span>
                <button className="icon-btn" onClick={() => setSelected(null)} aria-label="关闭节点详情">
                  <X size={15} />
                </button>
              </div>
              <h3>{selected.label}</h3>
              <p>{selected.statement}</p>
              <button
                type="button"
                className="btn primary w-full justify-center"
                disabled={starting}
                onClick={() => void startProgressiveLesson(selected.label, selected.subject)}
              >
                <Sparkles size={15} />
                {starting ? '正在启动摸底探针…' : '开始摸底精讲'}
              </button>
            </aside>
          )}

          {/* Minimal Floating Bottom LearnHarness Composer (1 Primary Goal) */}
          <form
            className="constellation-composer"
            onSubmit={(e) => {
              e.preventDefault()
              const topic = goalText.trim() || selected?.label
              if (!topic) return
              const sub =
                selected?.subject ||
                (subjectFilter as 'math' | 'physics' | 'chemistry') ||
                (/函数|导数|椭圆|数列|概率|向量/.test(topic)
                  ? 'math'
                  : /化学|平衡|滴定|电池|有机|反应/.test(topic)
                    ? 'chemistry'
                    : 'physics')
              void startProgressiveLesson(topic, sub)
            }}
          >
            <div className="constellation-input-row">
              <input
                value={goalText}
                onChange={(e) => setGoalText(e.target.value)}
                disabled={starting}
                placeholder={
                  selected
                    ? `围绕「${selected.label}」开始摸底精讲，或输入任意题目…`
                    : '今天想真正搞懂什么？（输入知识点或粘贴一道数理化大题，回车即开课）'
                }
              />
              <button
                type="submit"
                className="constellation-send"
                disabled={starting || (!goalText.trim() && !selected)}
                aria-label="开启渐进式学习"
              >
                <ArrowRight size={16} />
              </button>
            </div>
            <div className="constellation-composer-foot">
              <div className="constellation-mode-tabs">
                <button type="button" aria-pressed={mode === 'teach'} onClick={() => setMode('teach')}>
                  TEACH 摸底精讲
                </button>
                <button type="button" aria-pressed={mode === 'practice'} onClick={() => setMode('practice')}>
                  PRACTICE 实战演练
                </button>
              </div>
              <div className="row">
                <span className="text-[11px] text-slate-400">
                  {data.stats.total_nodes} 节点 · {data.stats.personal_nodes} 个人抽取
                </span>
                <ModelSwitcher align="up" compact />
              </div>
            </div>
          </form>
        </section>
      )}

      {extractOpen && (
        <ExtractFilesModal
          onClose={() => setExtractOpen(false)}
          onDone={() => {
            setExtractOpen(false)
            reload()
          }}
        />
      )}
    </div>
  )
}
