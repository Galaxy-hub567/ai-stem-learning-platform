import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  BookOpen,
  Check,
  FileUp,
  GitBranch,
  ImagePlus,
  Map as MapIcon,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import {
  FolioTabs,
  OriginPopover,
  SpatialModal,
  TactileButton,
  type FolioTabItem,
} from '../design'
import { getDroppedImageFile, getPastedImageFile, readImageFileAsDataUrl } from '../imagePaste'
import type { CatalogModel, LLMCatalog } from '../ModelSwitcher'
import ConstellationCanvas, {
  type ConstellationCluster,
  type ConstellationEdge,
  type ConstellationNode,
} from './ConstellationGraph'
import { ErrorNotice, Loading, MathText, plainMathLabel, useLoad, useWorkspace } from '../ui'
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

type SubjectKey = 'math' | 'physics' | 'chemistry'

const SUB_CN: Record<SubjectKey, string> = {
  math: '高中数学',
  physics: '高中物理',
  chemistry: '高中化学',
}

const SUB_TABS: ReadonlyArray<FolioTabItem<SubjectKey>> = [
  { id: 'math', label: '数学' },
  { id: 'physics', label: '物理' },
  { id: 'chemistry', label: '化学' },
]

const EXTRACT_MODE_TABS: ReadonlyArray<FolioTabItem<'file' | 'text'>> = [
  { id: 'file', label: '上传课本 / 文档' },
  { id: 'text', label: '粘贴笔记正文' },
]

function formatChainLabel(
  chainId: string,
  chainEdges: ConstellationEdge[],
  nodeById: Map<string, ConstellationNode>,
  clusterById: Map<string, ConstellationCluster>,
  clusterChainCounts: Map<string, number>,
): string {
  const clusterIds = new Set<string>()
  const targets = new Set(chainEdges.map((e) => e.to))
  let rootNode: ConstellationNode | undefined

  for (const e of chainEdges) {
    const src = nodeById.get(e.from)
    const dst = nodeById.get(e.to)
    if (src?.cluster_id) clusterIds.add(src.cluster_id)
    if (dst?.cluster_id) clusterIds.add(dst.cluster_id)
    if (!rootNode && src && !targets.has(e.from)) {
      rootNode = src
    }
  }
  if (!rootNode && chainEdges[0]) {
    rootNode = nodeById.get(chainEdges[0].from) ?? nodeById.get(chainEdges[0].to)
  }

  // Prefer human-readable cluster title when this chain uniquely represents that cluster
  if (clusterIds.size === 1) {
    const onlyCid = Array.from(clusterIds)[0]
    const cluster = clusterById.get(onlyCid)
    if (cluster?.label && (clusterChainCounts.get(onlyCid) ?? 1) === 1) {
      const cleaned = plainMathLabel(cluster.label)
      if (cleaned) return cleaned
    }
  }

  // Prefer clean root proposition label over raw hyphenated slug chain IDs
  const stripped = chainId.replace(/^chain:/i, '').trim()
  const looksLikeSlug =
    /^session[-_:]?\d+/i.test(stripped) ||
    /(?:[a-z0-9]-[a-z0-9])|(?:[\u4e00-\u9fff]-[a-zA-Z0-9\u4e00-\u9fff])/i.test(stripped)

  if (looksLikeSlug && rootNode?.label) {
    const rootClean = plainMathLabel(rootNode.label)
    if (rootClean) return rootClean
  }

  const normalized = stripped
    .replace(/^session[-_:]?\d*[-_:]?/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()

  const finalLabel = plainMathLabel(normalized || rootNode?.label || stripped)
  return finalLabel || '推理链'
}

function ExtractFilesModal({
  open,
  onClose,
  onDone,
}: {
  open: boolean
  onClose: () => void
  onDone: () => void
}) {
  const { notify } = useWorkspace()
  const [tab, setTab] = useState<'file' | 'text'>('file')
  const [subject, setSubject] = useState<SubjectKey>('physics')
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
      notify(`已提炼 ${data.added_nodes} 个核心概念与 ${data.added_edges} 条推理链，点亮星图`)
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
      notify(`已提炼 ${data.added_nodes} 个核心概念与 ${data.added_edges} 条推理链，点亮星图`)
      onDone()
    } catch (ex) {
      setErr(errorMessage(ex))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SpatialModal
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose()
      }}
      sectionMarker="§ 笔记提炼"
      title="从课本或笔记提炼知识链"
      description="上传讲义、课本摘录或粘贴学习笔记，自动整理核心概念与前提→结论推理脉络。"
      size="md"
      disablePointerDismissal={busy}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FolioTabs
            items={EXTRACT_MODE_TABS}
            value={tab}
            onChange={setTab}
            layoutId="orrery-extract-mode-tabs"
            variant="underline"
            accent="vermilion"
            size="sm"
          />
          <FolioTabs
            items={SUB_TABS}
            value={subject}
            onChange={setSubject}
            layoutId="orrery-extract-subject-tabs"
            variant="pill"
            accent="indigo"
            size="sm"
          />
        </div>

        {tab === 'file' ? (
          <form
            className="space-y-3"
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
              className="field w-full text-sm"
              onChange={(e) => {
                if (!title) setTitle(e.target.files?.[0]?.name.replace(/\.[^.]+$/, '') || '')
              }}
            />
            <input
              className="field w-full text-sm"
              placeholder="星群名称（选填，默认取文件名）"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            {err && <ErrorNotice error={err} />}
            <div className="flex justify-end gap-2 pt-1">
              <TactileButton variant="ghost" size="sm" disabled={busy} onClick={onClose}>
                取消
              </TactileButton>
              <TactileButton
                type="submit"
                variant="primary"
                size="sm"
                loading={busy}
                iconLeft={<FileUp size={14} />}
              >
                {busy ? '正在提炼推理链…' : '开始提炼并点亮星图'}
              </TactileButton>
            </div>
          </form>
        ) : (
          <form className="space-y-3" onSubmit={submitText}>
            <input
              className="field w-full text-sm"
              required
              placeholder="星群标题（如：电磁感应双杆模型笔记）"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <textarea
              className="field w-full text-sm"
              rows={6}
              required
              minLength={20}
              placeholder="粘贴你的笔记、公式总结或错题复盘（至少 20 字）…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            {err && <ErrorNotice error={err} />}
            <div className="flex justify-end gap-2 pt-1">
              <TactileButton variant="ghost" size="sm" disabled={busy} onClick={onClose}>
                取消
              </TactileButton>
              <TactileButton
                type="submit"
                variant="primary"
                size="sm"
                loading={busy}
                disabled={content.trim().length < 20 || !title.trim()}
                iconLeft={<Sparkles size={14} />}
              >
                {busy ? '正在提炼推理链…' : '提炼并点亮星图'}
              </TactileButton>
            </div>
          </form>
        )}
      </div>
    </SpatialModal>
  )
}

function CurriculumCatalogModal({
  open,
  onClose,
  onPick,
}: {
  open: boolean
  onClose: () => void
  onPick: (topic: string, subject: SubjectKey) => void
}) {
  const [sub, setSub] = useState<SubjectKey>('physics')
  const { data, loading, error } = useLoad(
    async () => (open ? (await api.get<{ chapters: CatalogChapter[] }>('/api/harness/catalog')).data : undefined),
    [open],
  )
  const items = useMemo(() => (data?.chapters || []).filter((c) => c.subject === sub), [data, sub])

  return (
    <SpatialModal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      sectionMarker="§ 考纲目录"
      title="高中考纲参考目录"
      description="点击任意章节即可直接开启探究，真正理解后会沉淀为你的个人知识星图。"
      size="lg"
    >
      <div className="space-y-4">
        <FolioTabs
          items={SUB_TABS}
          value={sub}
          onChange={setSub}
          layoutId="orrery-catalog-subject-tabs"
          variant="underline"
          accent="vermilion"
          size="sm"
        />
        {loading && <Loading />}
        {error && <ErrorNotice error={error} />}
        <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
          {items.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className="w-full rounded-[var(--radius-md,10px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface,#FCF9F2)] px-4 py-3 text-left transition-colors hover:border-[var(--indigo,#23486A)] flex items-start justify-between gap-3 cursor-pointer"
              onClick={() => onPick(ch.title, ch.subject)}
            >
              <div className="min-w-0">
                <strong className="text-[14px] font-semibold block text-[var(--ink,#1B1A17)]">
                  {ch.title}
                </strong>
                <span className="text-[12px] text-[var(--muted,#7B7263)] leading-relaxed block mt-0.5">
                  {ch.exam_tips}
                </span>
              </div>
              <span className="shrink-0 text-[12px] font-medium text-[var(--indigo,#23486A)] px-2.5 py-1 rounded-[var(--radius-xs,4px)] bg-[var(--indigo-soft)]">
                开始学习
              </span>
            </button>
          ))}
        </div>
      </div>
    </SpatialModal>
  )
}

export default function KnowledgeGraph() {
  const navigate = useNavigate()
  const { notify, settings } = useWorkspace()
  const [subjectFilter, setSubjectFilter] = useState<string>('')
  const [searchQuery, setSearchQuery] = useState('')
  const [activeChainId, setActiveChainId] = useState('')
  const [activePopover, setActivePopover] = useState<'chains' | 'model' | null>(null)
  const [selected, setSelected] = useState<ConstellationNode | null>(null)
  const [goalText, setGoalText] = useState('')
  const [pastedImg, setPastedImg] = useState<string | null>(null)
  const [mode, setMode] = useState<'teach' | 'practice'>('teach')
  const [extractOpen, setExtractOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [resetSignal, setResetSignal] = useState(0)
  const imgFileRef = useRef<HTMLInputElement>(null)

  // Quiet model catalog state (loaded lazily when user opens the model popover)
  const [llmCatalog, setLlmCatalog] = useState<LLMCatalog | null>(null)
  const [modelBusy, setModelBusy] = useState(false)

  const loadLlmCatalog = useCallback(async () => {
    try {
      const { data: cat } = await api.get<LLMCatalog>('/api/llm/catalog')
      setLlmCatalog(cat)
    } catch {
      /* ignore softly */
    }
  }, [])

  useEffect(() => {
    if (activePopover === 'model') {
      void loadLlmCatalog()
    }
  }, [activePopover, loadLlmCatalog])

  async function pickQuietModel(m: CatalogModel) {
    if (!m.available) {
      setActivePopover(null)
      settings('model')
      notify(`请先在「模型设置」中完成 ${m.provider_name} 接入后再切换`)
      return
    }
    setModelBusy(true)
    try {
      await api.post('/api/llm/switch', {
        provider: m.provider,
        model_name: m.model_id,
        reasoning_effort: llmCatalog?.active?.reasoning_effort || 'medium',
      })
      await loadLlmCatalog()
      setActivePopover(null)
      notify(`已切换推演模型为 ${m.label}`)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setModelBusy(false)
    }
  }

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
    const nodeById = new Map(filtered.nodes.map((n) => [n.id, n]))
    const clusterById = new Map(filtered.clusters.map((c) => [c.id, c]))
    const edgesByChain = new Map<string, ConstellationEdge[]>()
    for (const e of filtered.edges) {
      const list = edgesByChain.get(e.chain_id)
      if (list) list.push(e)
      else edgesByChain.set(e.chain_id, [e])
    }
    const clusterChainCounts = new Map<string, number>()
    for (const edgeList of edgesByChain.values()) {
      const cids = new Set<string>()
      for (const e of edgeList) {
        const s = nodeById.get(e.from)?.cluster_id
        const t = nodeById.get(e.to)?.cluster_id
        if (s) cids.add(s)
        if (t) cids.add(t)
      }
      if (cids.size === 1) {
        const only = Array.from(cids)[0]
        clusterChainCounts.set(only, (clusterChainCounts.get(only) ?? 0) + 1)
      }
    }
    return Array.from(edgesByChain.entries()).map(([cid, edgeList]) => ({
      id: cid,
      count: edgeList.length,
      label: formatChainLabel(cid, edgeList, nodeById, clusterById, clusterChainCounts),
    }))
  }, [filtered.nodes, filtered.edges, filtered.clusters])

  const handleSelect = useCallback((node: ConstellationNode | null) => {
    setSelected(node)
    setActivePopover(null)
  }, [])

  function inferSubject(text: string): SubjectKey {
    if (subjectFilter === 'math' || subjectFilter === 'physics' || subjectFilter === 'chemistry') {
      return subjectFilter
    }
    if (/反应|化学|平衡|滴定|电池|电解|溶液|摩尔|有机|原子|氧化还原/.test(text)) return 'chemistry'
    if (/函数|导数|椭圆|双曲线|抛物线|数列|概率|向量|立体几何|三角|不等式|微积分/.test(text)) return 'math'
    return 'physics'
  }

  async function startProgressiveLesson(
    topic: string,
    subject?: SubjectKey,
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
  const sortedModels = useMemo(() => {
    const list = llmCatalog?.models ?? []
    return [...list].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1
      if (a.available !== b.available) return a.available ? -1 : 1
      return 0
    })
  }, [llmCatalog])

  return (
    <div className="w-full pb-24 md:pb-2">
      {loading && !data && <Loading />}
      {error && <ErrorNotice error={error} retry={reload} />}

      {data && (
        <section
          className="relative flex flex-col h-[clamp(520px,calc(100dvh_-_252px),640px)] md:h-[clamp(620px,calc(100dvh_-_152px),820px)] rounded-[var(--radius-lg,14px)] border border-white/10 overflow-hidden shadow-[0_22px_54px_rgba(2,6,23,0.42)]"
          style={{ background: '#09090b' }}
        >
          {/* Dedicated Atmospheric Top Filter Strip (guarantees top stars NEVER collide under controls) */}
          <div className="relative z-10 shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3 border-b border-white/[0.07] bg-[#090B0E]/92 backdrop-blur-md">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/[0.06] border border-white/[0.12] text-slate-200 w-full sm:w-[240px]">
              <Search size={13.5} className="text-slate-400 shrink-0" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="检索星图概念…"
                aria-label="检索星图概念"
                className="w-full bg-transparent border-0 outline-none text-[12.5px] text-slate-100 placeholder:text-slate-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="清空检索"
                  onClick={() => setSearchQuery('')}
                  className="text-slate-400 hover:text-white bg-transparent border-0 p-0 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
                        setActiveChainId('')
                        setSelected(null)
                        setActivePopover(null)
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              )}

              {chains.length > 0 && (
                <OriginPopover
                  open={activePopover === 'chains'}
                  onOpenChange={(open) => setActivePopover(open ? 'chains' : null)}
                  side="bottom"
                  align="end"
                  sideOffset={8}
                  ariaLabel="选择知识推理链"
                  contentClassName="!p-1.5 !w-[272px] !bg-[#12151C] !border-white/15 !text-slate-100 !shadow-[0_18px_40px_rgba(0,0,0,0.62)]"
                  trigger={
                    <button
                      type="button"
                      className={
                        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer ' +
                        (activeChainId
                          ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                          : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.11]')
                      }
                    >
                      <GitBranch size={13} />
                      <span>推理链 ({chains.length})</span>
                    </button>
                  }
                >
                  <div className="flex flex-col gap-0.5 max-h-[280px] overflow-y-auto">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveChainId('')
                        setActivePopover(null)
                      }}
                      className={
                        'flex items-center gap-2 px-2.5 py-2 rounded-md text-[12.5px] text-left cursor-pointer border-0 transition-colors ' +
                        (!activeChainId
                          ? 'bg-white/12 text-white font-medium'
                          : 'bg-transparent text-slate-300 hover:bg-white/[0.07] hover:text-white')
                      }
                    >
                      <span className="w-2 h-2 rounded-full shrink-0 bg-sky-400" />
                      <span className="truncate flex-1">全部推理链</span>
                      <span className="text-[11px] text-slate-400 tabular-nums font-mono">
                        {filtered.edges.length}
                      </span>
                    </button>
                    {chains.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          setActiveChainId(ch.id)
                          setActivePopover(null)
                        }}
                        className={
                          'flex items-center gap-2 px-2.5 py-2 rounded-md text-[12.5px] text-left cursor-pointer border-0 transition-colors ' +
                          (activeChainId === ch.id
                            ? 'bg-white/12 text-white font-medium'
                            : 'bg-transparent text-slate-300 hover:bg-white/[0.07] hover:text-white')
                        }
                      >
                        <span className="w-2 h-2 rounded-full shrink-0 bg-amber-300" />
                        <span className="truncate flex-1" title={ch.label}>
                          {ch.label}
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums font-mono">
                          {ch.count}
                        </span>
                      </button>
                    ))}
                  </div>
                </OriginPopover>
              )}

              <button
                type="button"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.11] transition-colors cursor-pointer"
                onClick={() => {
                  setActivePopover(null)
                  setExtractOpen(true)
                }}
              >
                <FileUp size={13} />
                <span>从课本/笔记提炼</span>
              </button>

              <button
                type="button"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.11] transition-colors cursor-pointer"
                onClick={() => {
                  setActivePopover(null)
                  navigate('/provinces')
                }}
              >
                <MapIcon size={13} />
                <span>全国考情</span>
              </button>

              {!isEmpty && (
                <button
                  type="button"
                  title="重置星图视角"
                  aria-label="重置星图视角"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.11] transition-colors cursor-pointer"
                  onClick={() => setResetSignal((n) => n + 1)}
                >
                  <RotateCcw size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Constellation Viewport with Generous Horizontal & Bottom Clearance (zero label occlusion) */}
          <div className="relative flex-1 min-h-[260px] md:min-h-[380px] flex flex-col px-3 sm:px-6 pt-2 pb-12 sm:pb-20">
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

            {/* Serene Empty State */}
            {isEmpty && (
              <div className="constellation-empty">
                <div className="constellation-empty-card">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-400/12 text-amber-200 border border-amber-300/25">
                    真实学习沉淀
                  </span>
                  <h2 style={{ fontFamily: 'var(--font-serif)' }}>解答第一道题，点亮你的知识星图</h2>
                  <p>
                    个人知识链来自真正学懂后的<strong>自然沉淀</strong>，而非预置的静态目录。
                    在下方输入任意数理化概念或疑问即可开始探究；也可以点击右上角
                    <strong>「从课本/笔记提炼」</strong>整理自己的笔记。
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 mt-2">
                    <TactileButton
                      variant="brass"
                      size="sm"
                      iconLeft={<BookOpen size={14} />}
                      onClick={() => setCatalogOpen(true)}
                    >
                      从高中考纲挑一个起点
                    </TactileButton>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-[12.5px] font-medium border border-white/20 bg-white/[0.06] text-slate-100 hover:bg-white/[0.12] transition-colors cursor-pointer"
                      onClick={() => setExtractOpen(true)}
                    >
                      <FileUp size={14} />
                      从课本/笔记提炼
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Selected Star Detail Slip (cleanly inside canvas viewport, zero topbar collision) */}
            {selected && (
              <aside
                className="absolute top-3 right-4 z-12 w-[min(320px,calc(100%-32px))] max-h-[calc(100%-24px)] overflow-y-auto rounded-[var(--radius-lg,14px)] border border-white/15 bg-[#121622]/94 p-4 text-slate-100 backdrop-blur-md shadow-[0_22px_54px_rgba(0,0,0,0.58)] flex flex-col gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-amber-400/15 text-amber-200 border border-amber-300/20">
                    {SUB_CN[selected.subject]} · {selected.source_type === 'session' ? '书房沉淀' : '笔记提炼'}
                  </span>
                  <button
                    type="button"
                    aria-label="关闭概念卡片"
                    className="text-slate-400 hover:text-white bg-transparent border-0 p-0.5 cursor-pointer"
                    onClick={() => setSelected(null)}
                  >
                    <X size={15} />
                  </button>
                </div>
                <h3
                  className="m-0 text-[16px] font-semibold leading-snug text-white"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  <MathText text={selected.label} />
                </h3>
                <p className="m-0 text-[12.5px] leading-relaxed text-slate-300">
                  <MathText
                    text={(selected.statement || '')
                      .replace(/通过\s*POE-T\s*探究/gi, '通过书房推演')
                      .replace(/POE-T\s*探究/gi, '书房推演')
                      .replace(/\bPOE-T\b/gi, '书房推演')}
                  />
                </p>
                {selected.source_ref?.startsWith('session:') && (
                  <button
                    type="button"
                    className="w-full py-1.5 px-3 rounded-md text-[12px] font-medium border border-white/15 bg-white/[0.05] text-sky-300 hover:bg-white/[0.1] transition-colors cursor-pointer"
                    onClick={() => navigate('/learn/' + selected.source_ref?.replace('session:', ''))}
                  >
                    回看原学习记录
                  </button>
                )}
                <TactileButton
                  variant="brass"
                  size="sm"
                  className="w-full"
                  loading={starting}
                  iconLeft={<Sparkles size={13} />}
                  onClick={() => void startProgressiveLesson(selected.label, selected.subject)}
                >
                  {starting ? '正在进入书房…' : '围绕此概念继续推演'}
                </TactileButton>
              </aside>
            )}
          </div>

          {/* Bottom Focused Chinese Study Prompt Bar */}
          <div className="relative z-10 shrink-0 px-3 sm:px-3.5 pb-3.5 pt-2.5 border-t border-white/[0.06] bg-[#09090b]/95">
            <form
              className="mx-auto w-[min(660px,100%)] rounded-[14px] border border-white/14 bg-[#12141A]/92 px-3.5 py-2.5 backdrop-blur-md flex flex-col gap-2"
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
                      alt="已粘贴题目图片"
                      className="h-11 max-w-[120px] object-cover rounded-md border border-white/20"
                    />
                    <button
                      type="button"
                      onClick={() => setPastedImg(null)}
                      aria-label="移除图片"
                      className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-slate-900 text-white grid place-items-center border border-white/25 cursor-pointer"
                    >
                      <X size={10} />
                    </button>
                  </div>
                  <span className="text-[11.5px] text-slate-300">已附带题目截图，回车即识图开讲</span>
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
                  className="text-slate-400 hover:text-white shrink-0 bg-transparent border-0 p-0 cursor-pointer"
                  title="上传或直接粘贴题目截图"
                  aria-label="上传题目截图"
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
                  placeholder="输入一个概念或疑问，直接点亮新星轨…"
                />
                <button
                  type="submit"
                  className="constellation-send cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  disabled={starting || (goalText.trim().length < 2 && !pastedImg)}
                  title="开始探究学习"
                  aria-label="开始探究学习"
                >
                  <ArrowRight size={15} />
                </button>
              </div>

              <div className="constellation-composer-foot">
                <div className="constellation-mode-tabs">
                  <button
                    type="button"
                    aria-pressed={mode === 'teach'}
                    onClick={() => setMode('teach')}
                    className="cursor-pointer border-0"
                  >
                    精讲探究
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === 'practice'}
                    onClick={() => setMode('practice')}
                    className="cursor-pointer border-0"
                  >
                    实战演练
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-[11.5px] text-slate-400 tabular-nums">
                    已点亮 {data.stats.personal_nodes} 个概念 · {data.stats.total_edges} 条推理链
                  </span>

                  {/* Quiet tucked model selector popover (no raw model/effort pills in main chrome) */}
                  <OriginPopover
                    open={activePopover === 'model'}
                    onOpenChange={(open) => setActivePopover(open ? 'model' : null)}
                    side="top"
                    align="end"
                    sideOffset={10}
                    ariaLabel="切换推演模型"
                    contentClassName="!p-2 !w-[264px] !bg-[#12151C] !border-white/15 !text-slate-100 !shadow-[0_18px_40px_rgba(0,0,0,0.62)]"
                    trigger={
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] text-slate-300 bg-white/[0.06] border border-white/10 hover:bg-white/[0.12] hover:text-white transition-colors cursor-pointer"
                        title="切换推演模型"
                      >
                        <SlidersHorizontal size={11.5} />
                        <span>模型</span>
                      </button>
                    }
                  >
                    <div className="space-y-1.5">
                      <div className="px-2 py-1 text-[11px] font-medium text-slate-400">
                        推演模型选择
                      </div>
                      <div className="max-h-[210px] overflow-y-auto space-y-0.5">
                        {sortedModels.length === 0 ? (
                          <div className="px-2 py-3 text-[12px] text-slate-400 text-center">
                            正在读取可用模型…
                          </div>
                        ) : (
                          sortedModels.slice(0, 10).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              disabled={modelBusy}
                              onClick={() => void pickQuietModel(m)}
                              className={
                                'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-[12px] border-0 cursor-pointer transition-colors ' +
                                (m.active
                                  ? 'bg-white/12 text-white font-medium'
                                  : m.available
                                    ? 'bg-transparent text-slate-200 hover:bg-white/[0.07]'
                                    : 'bg-transparent text-slate-500 hover:bg-white/[0.04]')
                              }
                            >
                              <span className="truncate">{m.label}</span>
                              {m.active ? (
                                <Check size={13} className="text-emerald-400 shrink-0" />
                              ) : !m.available ? (
                                <span className="text-[10.5px] text-slate-500 shrink-0">未接入</span>
                              ) : null}
                            </button>
                          ))
                        )}
                      </div>
                      <div className="pt-1.5 border-t border-white/10 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setActivePopover(null)
                            settings('model')
                          }}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11.5px] text-amber-300 hover:bg-white/[0.06] bg-transparent border-0 cursor-pointer"
                        >
                          <Settings2 size={12} />
                          <span>管理模型与密钥</span>
                        </button>
                      </div>
                    </div>
                  </OriginPopover>
                </div>
              </div>
            </form>
          </div>
        </section>
      )}

      <ExtractFilesModal
        open={extractOpen}
        onClose={() => setExtractOpen(false)}
        onDone={() => {
          setExtractOpen(false)
          reload()
        }}
      />

      <CurriculumCatalogModal
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        onPick={(topic, subject) => {
          setCatalogOpen(false)
          void startProgressiveLesson(topic, subject)
        }}
      />
    </div>
  )
}
