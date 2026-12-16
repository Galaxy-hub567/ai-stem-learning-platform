import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  BookOpen,
  FileUp,
  GitBranch,
  ImagePlus,
  Map as MapIcon,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { getDroppedImageFile, getPastedImageFile, readImageFileAsDataUrl } from '../imagePaste'
import ModelSwitcher from '../ModelSwitcher'
import ConstellationCanvas, {
  type ConstellationCluster,
  type ConstellationEdge,
  type ConstellationNode,
} from './ConstellationGraph'
import { ErrorNotice, Loading, MathText, Modal, useLoad, useWorkspace } from '../ui'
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

interface CatalogChapter {
  id: number
  subject: 'math' | 'physics' | 'chemistry'
  chapter_no: number
  title: string
  exam_tips: string
  gaokao_weight: string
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
      notify(`技能 knowledge-chain-extractor 已抽取 ${data.added_nodes} 个命题节点与 ${data.added_edges} 条推理链点亮星图`)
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
      notify(`技能 knowledge-chain-extractor 已抽取 ${data.added_nodes} 个命题节点与 ${data.added_edges} 条推理链点亮星图`)
      onDone()
    } catch (ex) {
      setErr(errorMessage(ex))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Extract files · 从文件或笔记抽取个人知识链" onClose={() => !busy && onClose()}>
      <div className="stack">
        <p className="muted text-xs leading-6">
          调用 <code>knowledge-chain-extractor</code> 技能（Extractor → Auditor 去重 → Merger），把你自己的讲义、课本或笔记沉淀为真实的命题节点与前提→结论推理链。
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
              {busy ? '正在抽取命题与推理链…' : '开始抽取点亮星图'}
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
              {busy ? '正在抽取命题与推理链…' : '抽取并点亮个人星图'}
            </button>
          </form>
        )}
      </div>
    </Modal>
  )
}

function CurriculumCatalogModal({
  onClose,
  onPick,
}: {
  onClose: () => void
  onPick: (topic: string, subject: 'math' | 'physics' | 'chemistry') => void
}) {
  const [sub, setSub] = useState<'physics' | 'math' | 'chemistry'>('physics')
  const { data, loading, error } = useLoad(
    async () => (await api.get<{ chapters: CatalogChapter[] }>('/api/harness/catalog')).data,
    [],
  )
  const items = useMemo(() => (data?.chapters || []).filter((c) => c.subject === sub), [data, sub])

  return (
    <Modal title="高中考纲参考目录（独立于个人星图，选定即开课）" onClose={onClose}>
      <div className="stack">
        <p className="muted text-xs leading-6">
          这里只是待学章节目录，不会伪造进你的个人知识星图；点击任意章节开启精讲，真正学懂后才会由 Agent 沉淀为你的个人知识链。
        </p>
        <div className="subjects self-start">
          {(['physics', 'math', 'chemistry'] as const).map((s) => (
            <button key={s} type="button" aria-pressed={sub === s} onClick={() => setSub(s)}>
              {subCn[s]}
            </button>
          ))}
        </div>
        {loading && <Loading />}
        {error && <ErrorNotice error={error} />}
        <div className="stack max-h-[52vh] overflow-y-auto pr-1">
          {items.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className="card p-3 text-left hover:border-sky-500 transition flex items-start justify-between gap-3"
              onClick={() => onPick(ch.title, ch.subject)}
            >
              <div>
                <strong className="text-sm block">{ch.title}</strong>
                <span className="muted text-xs">{ch.exam_tips}</span>
              </div>
              <span className="badge blue shrink-0">开始摸底</span>
            </button>
          ))}
        </div>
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
  const [chainsOpen, setChainsOpen] = useState(false)
  const [selected, setSelected] = useState<ConstellationNode | null>(null)
  const [goalText, setGoalText] = useState('')
  const [pastedImg, setPastedImg] = useState<string | null>(null)
  const [mode, setMode] = useState<'teach' | 'practice'>('teach')
  const [extractOpen, setExtractOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [resetSignal, setResetSignal] = useState(0)
  const imgFileRef = useRef<HTMLInputElement>(null)

  async function attachImg(file: File | null) {
    if (!file) return
    try {
      const url = await readImageFileAsDataUrl(file)
      setPastedImg(url)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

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

  const chains = useMemo(() => {
    const map = new Map<string, number>()
    for (const e of filtered.edges) {
      map.set(e.chain_id, (map.get(e.chain_id) || 0) + 1)
    }
    return Array.from(map.entries())
  }, [filtered.edges])

  const handleSelect = useCallback((node: ConstellationNode | null) => {
    setSelected(node)
  }, [])

  function inferSubject(text: string): 'math' | 'physics' | 'chemistry' {
    if (subjectFilter === 'math' || subjectFilter === 'physics' || subjectFilter === 'chemistry') {
      return subjectFilter
    }
    if (/反应|化学|平衡|滴定|电池|电解|溶液|摩尔|有机|原子|氧化还原/.test(text)) return 'chemistry'
    if (/函数|导数|椭圆|双曲线|抛物线|数列|概率|向量|立体几何|三角|不等式|微积分/.test(text)) return 'math'
    return 'physics'
  }

  async function startProgressiveLesson(
    topic: string,
    subject?: 'math' | 'physics' | 'chemistry',
    imgUrl?: string | null,
  ) {
    const clean = topic.trim()
    const finalImg = imgUrl !== undefined ? imgUrl : pastedImg
    if ((!clean && !finalImg) || starting) return
    setStarting(true)
    try {
      const resp = await api.post<{ id: number }>(
        '/api/harness/sessions',
        {
          topic: clean,
          subject: subject || inferSubject(clean),
          mode,
          defer_run: true,
          image_data_url: finalImg || undefined,
        },
        { timeout: 30000 },
      )
      navigate('/learn/' + resp.data.id)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setStarting(false)
    }
  }

  const isEmpty = !!data && data.nodes.length === 0

  return (
    <div className="constellation-fullbleed">
      {loading && !data && <Loading />}
      {error && <ErrorNotice error={error} retry={reload} />}

      {data && (
        <section className="constellation-stage is-hero">
          {/* Minimal Floating Top Bar */}
          <div className="constellation-topbar">
            <div className="constellation-search">
              <Search size={14} className="opacity-65" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search nodes...（搜索已点亮的个人命题）"
              />
            </div>

            <div className="constellation-top-btns">
              {!isEmpty && (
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
              )}

              {chains.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    className="btn ghost text-xs !border-white/15 !bg-[#141418]/90 !text-slate-200"
                    onClick={() => setChainsOpen((v) => !v)}
                  >
                    <GitBranch size={13} />
                    Chains ({chains.length})
                  </button>
                  {chainsOpen && (
                    <div className="constellation-chain-menu">
                      <button
                        type="button"
                        className={!activeChainId ? 'is-active' : ''}
                        onClick={() => {
                          setActiveChainId('')
                          setChainsOpen(false)
                        }}
                      >
                        <i style={{ background: '#38bdf8' }} />
                        <span>显示全部推理链</span>
                        <small>{filtered.edges.length}</small>
                      </button>
                      {chains.map(([cid, cnt]) => (
                        <button
                          key={cid}
                          type="button"
                          className={activeChainId === cid ? 'is-active' : ''}
                          onClick={() => {
                            setActiveChainId(cid)
                            setChainsOpen(false)
                          }}
                        >
                          <i style={{ background: '#a78bfa' }} />
                          <span className="truncate">{cid.replace(/^chain:/, '')}</span>
                          <small>{cnt}</small>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                className="btn ghost text-xs !border-white/15 !bg-[#141418]/90 !text-slate-200"
                onClick={() => setExtractOpen(true)}
              >
                <FileUp size={13} />
                Extract files...
              </button>

              <button
                type="button"
                className="btn ghost text-xs !border-white/15 !bg-[#141418]/90 !text-slate-200"
                onClick={() => navigate('/provinces')}
              >
                <MapIcon size={13} />
                全国考情
              </button>

              {!isEmpty && (
                <button
                  type="button"
                  title="重置星图视角"
                  className="btn ghost text-xs !px-2 !border-white/15 !bg-[#141418]/90 !text-slate-200"
                  onClick={() => setResetSignal((n) => n + 1)}
                >
                  <RotateCcw size={13} />
                </button>
              )}
            </div>
          </div>

          {/* 60fps DPR-Safe Single-Canvas2D Constellation */}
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

          {/* Zero-Fake-Graph Empty State: knowledge chains are earned AFTER learning/extraction */}
          {isEmpty && (
            <div className="constellation-empty">
              <div className="constellation-empty-card">
                <span className="badge blue">0 预设假节点 · 真实学习沉淀</span>
                <h2>解答第一道题，点亮你的知识宇宙</h2>
                <p>
                  个人知识链是真正学懂后的<strong>沉淀结果</strong>，而不是提前贴上去的静态图谱。
                  在下方输入任意数理化难题或知识点开始学习，完成后 Agent 会自动提炼命题与因果链点亮星图；也可以直接点击右上角 <strong>Extract files</strong> 从你的笔记抽取。
                </p>
                <div className="row flex-wrap justify-center mt-1">
                  <button
                    type="button"
                    className="btn primary text-xs"
                    onClick={() => setCatalogOpen(true)}
                  >
                    <BookOpen size={14} />
                    从高中考纲挑一个起点
                  </button>
                  <button
                    type="button"
                    className="btn ghost text-xs !border-white/20 !text-slate-200"
                    onClick={() => setExtractOpen(true)}
                  >
                    <FileUp size={14} />
                    导入笔记抽取知识链
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Progressive Node Detail Card (appears ONLY when clicking a real learned star) */}
          {selected && (
            <aside className="constellation-node-card">
              <div className="flex items-start justify-between gap-2">
                <span className="badge blue">
                  {subCn[selected.subject]} · {selected.source_type === 'session' ? '课堂自动沉淀' : '笔记萃取'}
                </span>
                <button
                  type="button"
                  aria-label="关闭"
                  className="text-slate-400 hover:text-white"
                  onClick={() => setSelected(null)}
                >
                  <X size={15} />
                </button>
              </div>
              <h3><MathText text={selected.label} /></h3>
              <p><MathText text={selected.statement} /></p>
              {selected.source_ref?.startsWith('session:') && (
                <button
                  type="button"
                  className="btn ghost text-xs !border-white/15 !text-sky-300 justify-center"
                  onClick={() => navigate('/learn/' + selected.source_ref?.replace('session:', ''))}
                >
                  回溯原学习课堂
                </button>
              )}
              <button
                type="button"
                className="btn primary justify-center"
                disabled={starting}
                onClick={() => void startProgressiveLesson(selected.label, selected.subject)}
              >
                <Sparkles size={14} />
                {starting ? '正在进入课堂…' : '围绕此命题深入精讲'}
              </button>
            </aside>
          )}

          {/* Bottom Focused Agent Entry Bar (supports Ctrl+V screenshot paste) */}
          <form
            className="constellation-composer"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              void attachImg(getDroppedImageFile(e))
            }}
            onSubmit={(e) => {
              e.preventDefault()
              void startProgressiveLesson(goalText)
            }}
          >
            {pastedImg && (
              <div className="flex items-center gap-2.5 pb-1.5 border-b border-white/10">
                <div className="relative inline-block">
                  <img
                    src={pastedImg}
                    alt="已粘贴图片"
                    className="h-12 max-w-[120px] object-cover rounded-md border border-white/20"
                  />
                  <button
                    type="button"
                    onClick={() => setPastedImg(null)}
                    aria-label="移除图片"
                    className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-slate-900 text-white grid place-items-center border border-white/25"
                  >
                    <X size={10} />
                  </button>
                </div>
                <span className="text-[11px] text-slate-300">已粘贴题目截图，回车即识图开课</span>
              </div>
            )}
            <div className="constellation-input-row">
              <input
                ref={imgFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  void attachImg(e.target.files?.[0] || null)
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                disabled={starting}
                onClick={() => imgFileRef.current?.click()}
                className="text-slate-400 hover:text-white shrink-0"
                title="上传图片或直接 Ctrl+V 粘贴题目截图"
                aria-label="上传图片"
              >
                <ImagePlus size={16} />
              </button>
              <input
                value={goalText}
                disabled={starting}
                onChange={(e) => setGoalText(e.target.value)}
                onPaste={(e) => {
                  const f = getPastedImageFile(e)
                  if (f) {
                    e.preventDefault()
                    void attachImg(f)
                  }
                }}
                placeholder="今天想真正搞懂什么？（可输入题目或直接 Ctrl+V 粘贴截图，回车即启动识图精讲）"
              />
              <button
                type="submit"
                className="constellation-send"
                disabled={starting || (goalText.trim().length < 2 && !pastedImg)}
                title="启动 Agent 递进学习"
              >
                <ArrowRight size={15} />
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
              <div className="row gap-2">
                <span className="text-[11px] text-slate-400">
                  已沉淀 {data.stats.personal_nodes} 命题 · {data.stats.total_edges} 条推理链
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

      {catalogOpen && (
        <CurriculumCatalogModal
          onClose={() => setCatalogOpen(false)}
          onPick={(topic, subject) => {
            setCatalogOpen(false)
            void startProgressiveLesson(topic, subject)
          }}
        />
      )}
    </div>
  )
}
