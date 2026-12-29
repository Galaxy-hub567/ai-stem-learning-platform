import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpenText,
  Compass,
  FileUp,
  GitBranch,
  Maximize2,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Plus,
  Route,
  Search,
  Network,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { Engraving } from '../design/Engraving'
import {
  FolioTabs,
  OriginPopover,
  SPRING_TACTILE,
  SegmentedControl,
  SpatialDrawer,
  SpatialModal,
  TAP_PRESS,
  TactileButton,
  type FolioTabItem,
  type SegmentedControlOption,
} from '../design'
import type { StudyPlanPathOut } from '../personal/types'
import ConstellationCanvas, {
  normalizeMastery,
  type ConstellationCanvasHandle,
  type ConstellationCluster,
  type ConstellationEdge,
  type ConstellationNode,
  type MasteryLevel,
  type SubjectKey,
} from './ConstellationGraph'
import { ErrorNotice, Loading, MathText, plainMathLabel, useLoad, useWorkspace } from '../ui'
import './constellation.css'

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
  subject: SubjectKey
  chapter_no: number
  title: string
  exam_tips: string
  gaokao_weight: string
}

type SubjectFilter = 'all' | SubjectKey

const SUBJECT_META: Record<
  SubjectKey,
  { short: string; full: string; marker: string; colorVar: string }
> = {
  math: { short: '数学', full: '高中数学', marker: '数学', colorVar: 'var(--indigo)' },
  physics: { short: '物理', full: '高中物理', marker: '物理', colorVar: 'var(--vermilion)' },
  chemistry: { short: '化学', full: '高中化学', marker: '化学', colorVar: 'var(--emerald)' },
}

const FILTER_TABS: ReadonlyArray<FolioTabItem<SubjectFilter>> = [
  { id: 'all', label: '全部' },
  { id: 'math', label: '数学' },
  { id: 'physics', label: '物理' },
  { id: 'chemistry', label: '化学' },
]

const MODAL_SUB_TABS: ReadonlyArray<FolioTabItem<SubjectKey>> = [
  { id: 'math', label: '数学' },
  { id: 'physics', label: '物理' },
  { id: 'chemistry', label: '化学' },
]

const EXTRACT_MODE_TABS: ReadonlyArray<FolioTabItem<'file' | 'text'>> = [
  { id: 'file', label: '上传课本 / 文档' },
  { id: 'text', label: '粘贴笔记正文' },
]

const MASTERY_LABEL: Record<MasteryLevel, string> = {
  new: '初识',
  learning: '学习中',
  mastered: '已掌握',
}

const MASTERY_COLOR: Record<MasteryLevel, string> = {
  new: 'var(--muted, #7B7263)',
  learning: 'var(--brass, #B67822)',
  mastered: 'var(--emerald, #2B6E57)',
}

const PATH_SUBJECT_OPTIONS: ReadonlyArray<SegmentedControlOption<SubjectFilter>> = [
  { value: 'all', label: '全部' },
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

function sanitizeStatement(raw: string | undefined): string {
  return (raw || '')
    .replace(/通过\s*POE-T\s*探究/gi, '通过分步讲解')
    .replace(/POE-T\s*探究/gi, '分步讲解')
    .replace(/\bPOE-T\b/gi, '分步讲解')
    .trim()
}

/** Only accept genuine numeric learning session references (`session:<id>` or `session:<id>#turn:<tid>`) */
function parseNumericSessionId(sourceRef: string | undefined): number | null {
  if (!sourceRef) return null
  const match = /^session:([1-9]\d*)(?:#turn:\d+)?$/i.exec(sourceRef.trim())
  if (!match) return null
  const id = Number(match[1])
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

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
      const cleaned = sanitizeStatement(plainMathLabel(cluster.label))
      if (cleaned) return cleaned
    }
  }

  // Prefer clean root proposition label over raw hyphenated slug chain IDs
  const stripped = chainId.replace(/^chain:/i, '').trim()
  const looksLikeSlug =
    /^session[-_:]?\d+/i.test(stripped) ||
    /(?:[a-z0-9]-[a-z0-9])|(?:[\u4e00-\u9fff]-[a-zA-Z0-9\u4e00-\u9fff])/i.test(stripped)

  if (looksLikeSlug && rootNode?.label) {
    const rootClean = sanitizeStatement(plainMathLabel(rootNode.label))
    if (rootClean) return rootClean
  }

  const normalized = stripped
    .replace(/^session[-_:]?\d*[-_:]?/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()

  const finalLabel = sanitizeStatement(plainMathLabel(normalized || rootNode?.label || stripped))
  return finalLabel || '推理链'
}

/** Semantic mastery glyph matching Canvas rendering (○ 初识 / ◐ 学习中 / ● 已掌握) */
function MasteryGlyph({
  level,
  color = 'currentColor',
  size = 10,
}: {
  level: MasteryLevel
  color?: string
  size?: number
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      className="armillary-glyph"
      aria-hidden="true"
    >
      {level === 'new' && (
        <circle cx="6" cy="6" r="4.3" fill="var(--bg)" stroke={color} strokeWidth="1.6" />
      )}
      {level === 'learning' && (
        <>
          <circle cx="6" cy="6" r="4.3" fill="var(--bg)" stroke={color} strokeWidth="1.5" />
          <path d="M6 1.7 A4.3 4.3 0 0 0 6 10.3 Z" fill={color} />
        </>
      )}
      {level === 'mastered' && <circle cx="6" cy="6" r="4.6" fill={color} />}
    </svg>
  )
}

function ExtractFilesModal({
  open,
  onClose,
  onDone,
  defaultSubject = 'physics',
}: {
  open: boolean
  onClose: () => void
  onDone: () => void
  defaultSubject?: SubjectKey
}) {
  const { notify } = useWorkspace()
  const [tab, setTab] = useState<'file' | 'text'>('file')
  const [subject, setSubject] = useState<SubjectKey>(defaultSubject)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (open) {
      setSubject(defaultSubject)
      setErr('')
    }
  }, [open, defaultSubject])

  function pickFile(next?: File | null) {
    if (!next) return
    setErr('')
    const prevBase = selectedFile?.name.replace(/\.[^.]+$/, '').slice(0, 120) || ''
    const nextBase = next.name.replace(/\.[^.]+$/, '').slice(0, 120)
    if (!title || title === prevBase) {
      setTitle(nextBase)
    }
    setSelectedFile(next)
  }

  function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }

  async function submitFile() {
    if (!selectedFile) {
      setErr('请先选择要提炼的课本、课件、笔记文档或照片')
      return
    }
    const fd = new FormData()
    fd.append('file', selectedFile)
    fd.set('subject', subject)
    if (title.trim()) fd.set('title', title.trim())
    setBusy(true)
    setErr('')
    try {
      const { data } = await api.post<{ added_nodes: number; added_edges: number }>(
        '/api/harness/extract-file',
        fd,
        { timeout: 0 },
      )
      notify(`已提炼 ${data.added_nodes} 个核心概念与 ${data.added_edges} 条关联，已收录到知识图谱`)
      setTitle('')
      setSelectedFile(null)
      onDone()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const EXTRACT_TITLE_MIN = 2
  const EXTRACT_TITLE_MAX = 120
  const EXTRACT_CONTENT_MIN = 20
  const EXTRACT_CONTENT_MAX = 200_000

  const trimmedTitle = title.trim()
  const trimmedContent = content.trim()
  const textExtractInvalid =
    trimmedTitle.length < EXTRACT_TITLE_MIN ||
    trimmedTitle.length > EXTRACT_TITLE_MAX ||
    trimmedContent.length < EXTRACT_CONTENT_MIN ||
    trimmedContent.length > EXTRACT_CONTENT_MAX

  async function submitText(e: React.FormEvent) {
    e.preventDefault()
    if (trimmedTitle.length < EXTRACT_TITLE_MIN || trimmedTitle.length > EXTRACT_TITLE_MAX) {
      setErr(`专题标题需为 ${EXTRACT_TITLE_MIN}–${EXTRACT_TITLE_MAX} 个字符`)
      return
    }
    if (trimmedContent.length < EXTRACT_CONTENT_MIN || trimmedContent.length > EXTRACT_CONTENT_MAX) {
      setErr(`正文内容需为 ${EXTRACT_CONTENT_MIN}–${EXTRACT_CONTENT_MAX.toLocaleString()} 个字符`)
      return
    }
    setBusy(true)
    setErr('')
    try {
      const { data } = await api.post<{ added_nodes: number; added_edges: number }>(
        '/api/harness/extract-text',
        { title: trimmedTitle, subject, content: trimmedContent },
        { timeout: 180000 },
      )
      notify(`已提炼 ${data.added_nodes} 个核心概念与 ${data.added_edges} 条关联，已收录到知识图谱`)
      setTitle('')
      setContent('')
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
      title="从课本或笔记提炼知识脉络"
      description="上传讲义或粘贴笔记，自动提取知识点和推导关系。"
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
            items={MODAL_SUB_TABS}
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
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault()
              void submitFile()
            }}
          >
            <label
              className={
                'flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center transition-colors cursor-pointer ' +
                (dragging
                  ? 'border-[var(--indigo)] bg-[var(--indigo-soft)]'
                  : 'border-[var(--line-strong)] bg-[var(--bg)] hover:border-[var(--indigo)]')
              }
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                pickFile(e.dataTransfer.files?.[0])
              }}
            >
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--indigo)]">
                <FileUp size={19} />
              </span>
              {selectedFile ? (
                <div className="space-y-1 max-w-full">
                  <div className="text-[14.5px] font-medium text-[var(--ink)] break-all">
                    {selectedFile.name}
                  </div>
                  <div className="text-[13px] text-[var(--muted)]">
                    {formatFileSize(selectedFile.size)} · 点击可更换文件
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="text-[14.5px] font-medium text-[var(--ink)]">
                    点击选择或拖拽课本 / 笔记文件到此处
                  </div>
                  <div className="text-[13px] text-[var(--muted)]">
                    支持 PDF（含扫描版自动 OCR）、Word、PPT、Markdown/代码文件及笔记照片
                  </div>
                </div>
              )}
              <input
                type="file"
                name="file"
                aria-label="选择课本或笔记文件"
                disabled={busy}
                accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.bmp,.c,.h,.cpp,.py,.java,.js,.ts,.tex,.csv"
                className="sr-only"
                onChange={(e) => {
                  pickFile(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </label>
            <input
              className="field w-full text-[14.5px]"
              maxLength={EXTRACT_TITLE_MAX}
              placeholder="专题名称（选填，默认取文件名）"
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
                disabled={!selectedFile}
                iconLeft={<FileUp size={14} />}
              >
                {busy ? '正在解析并提炼脉络…' : '开始提炼并收录'}
              </TactileButton>
            </div>
          </form>
        ) : (
          <form className="space-y-3" onSubmit={submitText}>
            <input
              className="field w-full text-sm"
              required
              minLength={EXTRACT_TITLE_MIN}
              maxLength={EXTRACT_TITLE_MAX}
              placeholder="专题标题（2–120 字，如：电磁感应双杆模型笔记）"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                if (err) setErr('')
              }}
            />
            <textarea
              className="field w-full text-sm"
              rows={6}
              required
              minLength={EXTRACT_CONTENT_MIN}
              maxLength={EXTRACT_CONTENT_MAX}
              placeholder="粘贴你的笔记、公式总结或错题复盘（20–200,000 字）…"
              value={content}
              onChange={(e) => {
                setContent(e.target.value)
                if (err) setErr('')
              }}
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
                disabled={textExtractInvalid}
                iconLeft={<Network size={14} />}
              >
                {busy ? '正在提炼脉络…' : '提炼并收录到图谱'}
              </TactileButton>
            </div>
          </form>
        )}
      </div>
    </SpatialModal>
  )
}

function StageLearningPathDrawer({
  open,
  onOpenChange,
  initialSubject,
  provinceCode,
  onNavigateStage,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialSubject: SubjectFilter
  provinceCode?: string
  onNavigateStage: (targetRoute: string) => void
}) {
  const [subFilter, setSubFilter] = useState<SubjectFilter>(initialSubject)

  useEffect(() => {
    if (open) {
      setSubFilter(initialSubject)
    }
  }, [open, initialSubject])

  const { data, loading, error, reload } = useLoad<StudyPlanPathOut | undefined>(
    async () => (open ? (await api.get<StudyPlanPathOut>('/api/study-plan/path')).data : undefined),
    [open, provinceCode],
  )

  const visibleStages = useMemo(() => {
    const stages = data?.stages ?? []
    if (subFilter === 'all') return stages
    return stages.filter((s) => s.subject === subFilter)
  }, [data, subFilter])

  const summary = useMemo(() => {
    let mastered = 0
    let learning = 0
    let wrong = 0
    let due = 0
    for (const st of visibleStages) {
      const m = normalizeMastery(st.mastery_state)
      if (m === 'mastered') mastered += 1
      else if (m === 'learning') learning += 1
      wrong += st.wrong_unmastered ?? 0
      due += st.due_cards ?? 0
    }
    return { mastered, learning, wrong, due }
  }, [visibleStages])

  return (
    <SpatialDrawer
      open={open}
      onOpenChange={onOpenChange}
      direction="right"
      title="分省考纲与掌握进度"
      description={
        data
          ? `${data.province_name} · ${data.exam_region}`
          : undefined
      }
      className="orrery-drawer-content--wide"
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-3">
          {data && (
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px] text-[var(--muted)]">
              <span className="font-medium text-[var(--ink-2)]">
                {data.province_name} · {data.exam_region}
              </span>
              <span className="font-mono tabular-nums text-[13px]">
                共 <strong className="text-[var(--ink)]">{visibleStages.length}</strong> 个阶段 ·
                已掌握 <strong className="text-[var(--emerald)]">{summary.mastered}</strong> ·
                学习中 <strong className="text-[var(--brass)]">{summary.learning}</strong>
              </span>
            </div>
          )}

          <SegmentedControl
            options={PATH_SUBJECT_OPTIONS}
            value={subFilter}
            onChange={setSubFilter}
            size="xs"
            tone="paper"
            fullWidth
            layoutId="orrery-stage-path-subject"
            ariaLabel="按学科筛选阶段学习路径"
          />
        </div>

        {loading && !data && <Loading />}
        {error && <ErrorNotice error={error} retry={reload} />}

        {data && visibleStages.length === 0 && (
          <div className="rounded-[var(--radius-md,10px)] border border-[var(--line)] bg-[var(--bg)]/60 px-5 py-8 text-center space-y-2">
            <div
              className="text-[15px] font-semibold text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              该学科暂无阶段路径条目
            </div>
            <p className="m-0 text-[13px] text-[var(--muted)]">
              可切换至「全部」查看当前考区的完整数理化阶段进度。
            </p>
            {subFilter !== 'all' && (
              <div className="pt-1">
                <TactileButton variant="outline" size="xs" onClick={() => setSubFilter('all')}>
                  查看全部学科
                </TactileButton>
              </div>
            )}
          </div>
        )}

        {data && visibleStages.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--muted)]">
              <div className="inline-flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <MasteryGlyph level="new" color={MASTERY_COLOR.new} size={8} />
                  <span>初识</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <MasteryGlyph level="learning" color={MASTERY_COLOR.learning} size={8} />
                  <span>学习中</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <MasteryGlyph level="mastered" color={MASTERY_COLOR.mastered} size={8} />
                  <span>已掌握</span>
                </span>
              </div>
              <span className="font-mono tabular-nums">
                待巩固错题 {summary.wrong} · 待复习卡片 {summary.due}
              </span>
            </div>

            <div
              role="list"
              aria-label="分省阶段学习路径清单"
              className="border-y border-[var(--line)] divide-y divide-[var(--line)]"
            >
              {visibleStages.map((stage, idx) => {
                const meta = SUBJECT_META[stage.subject] ?? SUBJECT_META.math
                const mastery = normalizeMastery(stage.mastery_state)
                const hasRetrievability =
                  stage.avg_retrievability != null &&
                  typeof stage.avg_retrievability === 'number' &&
                  Number.isFinite(stage.avg_retrievability)
                const retentionPct = hasRetrievability
                  ? Math.round(stage.avg_retrievability! * 100)
                  : null

                return (
                  <div
                    key={`${stage.subject}-${stage.topic}-${idx}`}
                    role="listitem"
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4 transition-colors hover:bg-[var(--bg)]/50 px-1.5 -mx-1.5 rounded-[var(--radius-sm,6px)]"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                        <span
                          className="inline-flex items-center gap-1.5 font-medium"
                          style={{ color: meta.colorVar }}
                        >
                          <span
                            aria-hidden="true"
                            className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: meta.colorVar }}
                          />
                          <span>{stage.subject_label || meta.short}</span>
                        </span>

                        {stage.province_weight && (
                          <span className="rounded-[4px] border border-[var(--line)] bg-[var(--bg)] px-1.5 py-0.5 text-[13px] font-mono tabular-nums text-[var(--ink-2)]">
                            {stage.province_weight}
                          </span>
                        )}

                        <span
                          className="inline-flex items-center gap-1 text-[13px] font-medium"
                          style={{ color: MASTERY_COLOR[mastery] }}
                        >
                          <MasteryGlyph level={mastery} color={MASTERY_COLOR[mastery]} size={9} />
                          <span>{MASTERY_LABEL[mastery]}</span>
                        </span>
                      </div>

                      <div
                        className="text-[15px] font-semibold leading-snug text-[var(--ink)]"
                        style={{ fontFamily: 'var(--font-serif)' }}
                      >
                        <MathText text={stage.topic} />
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px] font-mono tabular-nums text-[var(--muted)]">
                        <span
                          className={
                            stage.wrong_unmastered > 0
                              ? 'text-[var(--crimson,#B43C38)] font-medium'
                              : undefined
                          }
                        >
                          待巩固错题 {stage.wrong_unmastered}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            stage.due_cards > 0
                              ? 'text-[var(--indigo,#23486A)] font-medium'
                              : undefined
                          }
                        >
                          待复习卡片 {stage.due_cards}
                        </span>
                        {retentionPct !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                retentionPct >= 85
                                  ? 'text-[var(--emerald,#2B6E57)]'
                                  : retentionPct < 70
                                    ? 'text-[var(--vermilion,#B84A32)]'
                                    : 'text-[var(--ink-2)]'
                              }
                            >
                              平均留存 {retentionPct}%
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex sm:justify-end">
                      <TactileButton
                        variant={
                          stage.wrong_unmastered > 0 || stage.due_cards > 0 ? 'subtle' : 'outline'
                        }
                        size="xs"
                        iconRight={<ArrowRight size={12.5} />}
                        onClick={() => onNavigateStage(stage.target_route)}
                      >
                        {stage.recommended_action}
                      </TactileButton>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </SpatialDrawer>
  )
}

function CurriculumCatalogModal({
  open,
  onClose,
  onPick,
  busy,
}: {
  open: boolean
  onClose: () => void
  onPick: (topic: string, subject: SubjectKey) => void
  busy: boolean
}) {
  const [sub, setSub] = useState<SubjectKey>('physics')
  const { data, loading, error } = useLoad(
    async () =>
      open ? (await api.get<{ chapters: CatalogChapter[] }>('/api/harness/catalog')).data : undefined,
    [open],
  )
  const items = useMemo(() => (data?.chapters || []).filter((c) => c.subject === sub), [data, sub])

  return (
    <SpatialModal
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose()
      }}
      title="高中考纲参考目录"
      description="选一个章节开始学习，学完会自动收进知识图谱。"
      size="lg"
      disablePointerDismissal={busy}
    >
      <div className="space-y-4">
        <FolioTabs
          items={MODAL_SUB_TABS}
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
              disabled={busy}
              className="w-full rounded-[var(--radius-md,10px)] border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-left transition-colors hover:border-[var(--brass)] flex items-start justify-between gap-3 cursor-pointer"
              onClick={() => onPick(ch.title, ch.subject)}
            >
              <div className="min-w-0">
                <strong className="text-[14px] font-semibold block text-[var(--ink)]">
                  {ch.title}
                </strong>
                <span className="text-[13px] text-[var(--muted)] leading-relaxed block mt-0.5">
                  {ch.exam_tips}
                </span>
              </div>
              <span className="shrink-0 text-[13px] font-medium text-[var(--indigo)] px-2.5 py-1 rounded-[var(--radius-xs,4px)] bg-[var(--indigo-soft)]">
                开始学习
              </span>
            </button>
          ))}
        </div>
      </div>
    </SpatialModal>
  )
}

interface InspectorDetailProps {
  node: ConstellationNode
  isHoverPreview: boolean
  clusterLabel: string
  prerequisites: ConstellationNode[]
  nextConcepts: ConstellationNode[]
  onClose?: () => void
  onJumpNode: (node: ConstellationNode) => void
  onDeepStudy: (node: ConstellationNode) => void
  onPracticeOne: (node: ConstellationNode) => void
  onResumeSession: (sessionId: number) => void
}

function ConceptMarginaliaDetail({
  node,
  isHoverPreview,
  clusterLabel,
  prerequisites,
  nextConcepts,
  onClose,
  onJumpNode,
  onDeepStudy,
  onPracticeOne,
  onResumeSession,
}: InspectorDetailProps) {
  const meta = SUBJECT_META[node.subject] ?? SUBJECT_META.math
  const mastery = normalizeMastery(node.mastery)
  const cleanStmt = sanitizeStatement(node.statement)
  const sessionId = parseNumericSessionId(node.source_ref)

  const sourceDesc =
    node.source_type === 'session'
      ? '学习记录整理'
      : clusterLabel
        ? `资料提炼 · ${truncateCluster(clusterLabel)}`
        : '资料提炼'

  return (
    <>
      <div className="armillary-inspector__kicker-row">
        <span className="orrery-section-num">
          {isHoverPreview ? '概念速览' : '概念详情'}
        </span>
        {onClose && !isHoverPreview && (
          <button
            type="button"
            className="armillary-inspector__close"
            onClick={onClose}
            aria-label="返回图谱索引"
            title="返回图谱索引 (Esc)"
          >
            <X size={15} />
          </button>
        )}
      </div>

      <div className="space-y-2">
        <div className="armillary-inspector__meta-row">
          <span className="armillary-subject-pill" data-subject={node.subject}>
            {meta.full}
          </span>
          <span className="armillary-mastery-pill" data-mastery={mastery}>
            <MasteryGlyph level={mastery} color="currentColor" size={9} />
            <span>{MASTERY_LABEL[mastery]}</span>
          </span>
        </div>

        <h3 className="armillary-inspector__title">
          <MathText text={node.label} />
        </h3>
      </div>

      <p className="armillary-inspector__statement">
        {cleanStmt ? (
          <MathText text={cleanStmt} />
        ) : (
          <span className="text-[var(--muted)]">暂无摘要，可以去提问继续补充。</span>
        )}
      </p>

      {prerequisites.length > 0 && (
        <div className="armillary-rel-block">
          <div className="armillary-rel-label">
            <ArrowLeft size={11} />
            <span>前置概念 ({prerequisites.length})</span>
          </div>
          <div className="armillary-rel-list">
            {prerequisites.map((prev) => {
              const pm = SUBJECT_META[prev.subject] ?? SUBJECT_META.math
              return (
                <button
                  key={prev.id}
                  type="button"
                  className="armillary-rel-chip"
                  onClick={() => onJumpNode(prev)}
                >
                  <MasteryGlyph
                    level={normalizeMastery(prev.mastery)}
                    color={pm.colorVar}
                    size={9}
                  />
                  <span className="truncate flex-1">
                    <MathText text={prev.label} />
                  </span>
                  <Compass size={12} className="armillary-rel-chip__arrow" />
                </button>
              )
            })}
          </div>
        </div>
      )}

      {nextConcepts.length > 0 && (
        <div className="armillary-rel-block">
          <div className="armillary-rel-label">
            <ArrowRight size={11} />
            <span>后续推演 ({nextConcepts.length})</span>
          </div>
          <div className="armillary-rel-list">
            {nextConcepts.map((nxt) => {
              const nm = SUBJECT_META[nxt.subject] ?? SUBJECT_META.math
              return (
                <button
                  key={nxt.id}
                  type="button"
                  className="armillary-rel-chip"
                  onClick={() => onJumpNode(nxt)}
                >
                  <MasteryGlyph
                    level={normalizeMastery(nxt.mastery)}
                    color={nm.colorVar}
                    size={9}
                  />
                  <span className="truncate flex-1">
                    <MathText text={nxt.label} />
                  </span>
                  <Compass size={12} className="armillary-rel-chip__arrow" />
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="armillary-source">
        <span className="truncate" title={sourceDesc}>
          来源：{sourceDesc}
        </span>
        {sessionId !== null && (
          <button
            type="button"
            className="armillary-source__link"
            onClick={() => onResumeSession(sessionId)}
          >
            <span>继续原课</span>
            <ArrowUpRight size={13} />
          </button>
        )}
      </div>

      <div className="armillary-inspector__actions">
        <TactileButton
          variant="primary"
          size="sm"
          className="w-full"
          iconLeft={<BookOpenText size={14} />}
          onClick={() => onDeepStudy(node)}
        >
          围绕此概念深入推演
        </TactileButton>
        <TactileButton
          variant="outline"
          size="sm"
          className="w-full"
          iconLeft={<PenLine size={13.5} />}
          onClick={() => onPracticeOne(node)}
        >
          用这点练一道
        </TactileButton>
        {isHoverPreview && (
          <div className="armillary-hover-note">点击星点可锁定批注并跳转关联概念</div>
        )}
      </div>
    </>
  )
}

function truncateCluster(label: string): string {
  const clean = sanitizeStatement(plainMathLabel(label))
  return clean.length > 14 ? clean.slice(0, 13) + '…' : clean
}

export default function KnowledgeGraph() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { user, notify } = useWorkspace()

  const canvasRef = useRef<ConstellationCanvasHandle>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchComposingRef = useRef(false)

  const [subjectFilter, setSubjectFilter] = useState<SubjectFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [activeChainId, setActiveChainId] = useState('')
  const [chainsOpen, setChainsOpen] = useState(false)
  const [stagePathOpen, setStagePathOpen] = useState(false)
  const [selected, setSelected] = useState<ConstellationNode | null>(null)
  const [hovered, setHovered] = useState<ConstellationNode | null>(null)
  const [folioCollapsed, setFolioCollapsed] = useState(false)
  const [extractOpen, setExtractOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [startingCatalog, setStartingCatalog] = useState(false)

  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<HarnessGraphResponse>('/api/harness/graph')).data,
    [],
  )

  const cleanGraph = useMemo(() => {
    if (!data) return null
    const junkRe = /当前处于离线测试模式|连接你的\s*ChatGPT|已收到你的问题|本课核心主干已完成/i
    const seen = new Map<string, ConstellationNode>()
    for (const n of data.nodes) {
      if (!n.id || junkRe.test(n.label || '')) continue
      if (!seen.has(n.id)) seen.set(n.id, n)
    }
    const nodes = Array.from(seen.values())
    const ids = new Set(nodes.map((n) => n.id))
    const edgeSeen = new Set<string>()
    const edges = data.edges.filter((e) => {
      if (!ids.has(e.from) || !ids.has(e.to)) return false
      const key = `${e.from}=>${e.to}:${e.chain_id}`
      if (edgeSeen.has(key)) return false
      edgeSeen.add(key)
      return true
    })
    const clusters = data.clusters
      .map((c) => ({ ...c, members: c.members.filter((m) => ids.has(m)) }))
      .filter((c) => c.members.length > 0)
    return {
      nodes,
      edges,
      clusters,
      stats: {
        ...data.stats,
        total_nodes: nodes.length,
        total_edges: edges.length,
        cluster_count: clusters.length,
      },
    }
  }, [data])

  const filtered = useMemo(() => {
    if (!cleanGraph) return { nodes: [], edges: [], clusters: [] }
    if (subjectFilter === 'all') return cleanGraph
    const nodes = cleanGraph.nodes.filter((n) => n.subject === subjectFilter)
    const ids = new Set(nodes.map((n) => n.id))
    const edges = cleanGraph.edges.filter((e) => ids.has(e.from) && ids.has(e.to))
    const clusters = cleanGraph.clusters.filter((c) => c.subject === subjectFilter)
    return { nodes, edges, clusters }
  }, [cleanGraph, subjectFilter])

  const nodeById = useMemo(
    () => new Map(filtered.nodes.map((n) => [n.id, n])),
    [filtered.nodes],
  )
  const clusterById = useMemo(
    () => new Map(filtered.clusters.map((c) => [c.id, c])),
    [filtered.clusters],
  )

  const chains = useMemo(() => {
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
    return Array.from(edgesByChain.entries()).map(([cid, edgeList]) => {
      const firstNode = nodeById.get(edgeList[0]?.from) ?? nodeById.get(edgeList[0]?.to)
      return {
        id: cid,
        count: edgeList.length,
        subject: (firstNode?.subject ?? 'math') as SubjectKey,
        label: formatChainLabel(cid, edgeList, nodeById, clusterById, clusterChainCounts),
      }
    })
  }, [filtered.edges, nodeById, clusterById])

  const degreeMap = useMemo(() => {
    const map = new Map<string, number>()
    for (const n of filtered.nodes) map.set(n.id, 0)
    for (const e of filtered.edges) {
      map.set(e.from, (map.get(e.from) ?? 0) + 1)
      map.set(e.to, (map.get(e.to) ?? 0) + 1)
    }
    return map
  }, [filtered.nodes, filtered.edges])

  const subjectCounts = useMemo(() => {
    const counts: Record<SubjectKey, number> = { math: 0, physics: 0, chemistry: 0 }
    if (!cleanGraph) return counts
    for (const n of cleanGraph.nodes) {
      if (n.subject in counts) counts[n.subject] += 1
    }
    return counts
  }, [cleanGraph])

  const topEntries = useMemo(() => {
    const mRank = (m: MasteryLevel) => (m === 'mastered' ? 3 : m === 'learning' ? 2 : 1)
    return [...filtered.nodes]
      .sort((a, b) => {
        const degDiff = (degreeMap.get(b.id) ?? 0) - (degreeMap.get(a.id) ?? 0)
        if (degDiff !== 0) return degDiff
        const mDiff = mRank(normalizeMastery(b.mastery)) - mRank(normalizeMastery(a.mastery))
        if (mDiff !== 0) return mDiff
        return a.label.localeCompare(b.label, 'zh-CN')
      })
      .slice(0, 5)
  }, [filtered.nodes, degreeMap])

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return []
    return filtered.nodes.filter(
      (n) =>
        plainMathLabel(n.label).toLowerCase().includes(q) ||
        n.label.toLowerCase().includes(q) ||
        n.statement.toLowerCase().includes(q),
    )
  }, [filtered.nodes, searchQuery])

  // Global `/` focuses inline search; `Escape` clears selection
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (
        stagePathOpen ||
        extractOpen ||
        catalogOpen ||
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        return
      }
      const target = e.target as HTMLElement | null
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)

      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !inEditable) {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      } else if (e.key === 'Escape' && !inEditable && selected) {
        setSelected(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selected, stagePathOpen, extractOpen, catalogOpen])

  const handleSelect = useCallback((node: ConstellationNode | null) => {
    setSelected(node)
    setChainsOpen(false)
    if (node) setFolioCollapsed(false)
  }, [])

  const handleHover = useCallback((node: ConstellationNode | null) => {
    setHovered(node)
  }, [])

  const handleJumpNode = useCallback((node: ConstellationNode) => {
    setSelected(node)
    setFolioCollapsed(false)
    canvasRef.current?.focusNode(node.id)
  }, [])

  const handleDeepStudy = useCallback(
    (node: ConstellationNode) => {
      const cleanLabel = sanitizeStatement(plainMathLabel(node.label)) || node.label
      navigate(
        `/learn?q=${encodeURIComponent('请带我系统梳理并推演：' + cleanLabel)}&subject=${node.subject}`,
      )
    },
    [navigate],
  )

  const handlePracticeOne = useCallback(
    (node: ConstellationNode) => {
      const cleanLabel = sanitizeStatement(plainMathLabel(node.label)) || node.label
      navigate(
        `/learn?q=${encodeURIComponent('请围绕「' + cleanLabel + '」出一道典型高考变式题并引导我推导')}&subject=${node.subject}`,
      )
    },
    [navigate],
  )

  const handleResumeSession = useCallback(
    (sessionId: number) => {
      navigate(`/learn/${sessionId}`)
    },
    [navigate],
  )

  async function startCatalogLesson(topic: string, subject: SubjectKey) {
    const clean = topic.trim()
    if (!clean || startingCatalog) return
    setStartingCatalog(true)
    try {
      const resp = await api.post<{ id: number }>(
        '/api/harness/sessions',
        {
          topic: clean,
          subject,
          mode: 'teach',
          defer_run: true,
        },
        { timeout: 30000 },
      )
      setCatalogOpen(false)
      navigate('/learn/' + resp.data.id)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setStartingCatalog(false)
    }
  }

  const inspectedNode = selected ?? hovered
  const isHoverPreview = selected === null && hovered !== null

  const { prerequisites, nextConcepts } = useMemo(() => {
    if (!inspectedNode) return { prerequisites: [], nextConcepts: [] }
    const preSet = new Map<string, ConstellationNode>()
    const nextSet = new Map<string, ConstellationNode>()
    for (const e of filtered.edges) {
      if (e.to === inspectedNode.id) {
        const src = nodeById.get(e.from)
        if (src && src.id !== inspectedNode.id) preSet.set(src.id, src)
      } else if (e.from === inspectedNode.id) {
        const dst = nodeById.get(e.to)
        if (dst && dst.id !== inspectedNode.id) nextSet.set(dst.id, dst)
      }
    }
    return {
      prerequisites: Array.from(preSet.values()),
      nextConcepts: Array.from(nextSet.values()),
    }
  }, [inspectedNode, filtered.edges, nodeById])

  const isGlobalEmpty = Boolean(cleanGraph && cleanGraph.nodes.length === 0)
  const isSliceEmpty = Boolean(cleanGraph && cleanGraph.nodes.length > 0 && filtered.nodes.length === 0)
  const isStandalone = pathname === '/graph'

  const displayNodeCount = cleanGraph
    ? subjectFilter === 'all'
      ? cleanGraph.stats.total_nodes
      : filtered.nodes.length
    : 0
  const displayEdgeCount = cleanGraph
    ? subjectFilter === 'all'
      ? cleanGraph.stats.total_edges
      : filtered.edges.length
    : 0

  const activeChainObj = chains.find((c) => c.id === activeChainId)
  const defaultExtractSubject: SubjectKey =
    subjectFilter === 'all' ? 'physics' : subjectFilter

  return (
    <div className="armillary-folio">
      {isStandalone && (
        <header className="armillary-standalone-head">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="armillary-standalone-head__title">知识图谱</h1>
          </div>
          <span className="text-[13px] text-[var(--muted)]">
            从学习记录和资料中自动整理出的数理化知识脉络
          </span>
        </header>
      )}

      {loading && !data && <Loading />}
      {error && <ErrorNotice error={error} retry={reload} />}

      {data && (
        <>
          {/* Single Hairline Top Utility Strip directly on cotton paper */}
          <div className="armillary-toolbar">
            <div className="armillary-toolbar__left">
              <FolioTabs
                items={FILTER_TABS}
                value={subjectFilter}
                onChange={(next) => {
                  setSubjectFilter(next)
                  setActiveChainId('')
                  setSelected(null)
                  setHovered(null)
                  setChainsOpen(false)
                }}
                layoutId="orrery-armillary-subject-tabs"
                variant="underline"
                accent="vermilion"
                size="sm"
                ariaLabel="按学科筛选知识图谱"
                className="armillary-subject-tabs"
              />

              {!isGlobalEmpty && (
                <div className="armillary-search">
                  <Search size={13} className="armillary-search__icon" />
                  <input
                    ref={searchInputRef}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onCompositionStart={() => {
                      searchComposingRef.current = true
                    }}
                    onCompositionEnd={() => {
                      searchComposingRef.current = false
                    }}
                    onKeyDown={(e) => {
                      if (
                        searchComposingRef.current ||
                        e.nativeEvent.isComposing ||
                        e.keyCode === 229 ||
                        e.key === 'Process'
                      ) {
                        return
                      }
                      if (e.key === 'Enter' && searchMatches.length > 0) {
                        e.preventDefault()
                        handleJumpNode(searchMatches[0])
                      } else if (e.key === 'Escape') {
                        if (searchQuery) setSearchQuery('')
                        else searchInputRef.current?.blur()
                      }
                    }}
                    placeholder="检索概念…"
                    aria-label="检索图谱概念（按 / 聚焦）"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      className="armillary-search__clear"
                      aria-label="清空检索"
                      onClick={() => setSearchQuery('')}
                    >
                      <X size={12} />
                    </button>
                  ) : (
                    <kbd className="armillary-search__kbd" aria-hidden="true">
                      /
                    </kbd>
                  )}
                </div>
              )}
            </div>

            <div className="armillary-toolbar__right">
              <span className="armillary-stats">
                <strong>{displayNodeCount}</strong> 个概念 · <strong>{displayEdgeCount}</strong>{' '}
                条关联
                {chains.length > 0 && (
                  <>
                    {' '}
                    · <strong>{chains.length}</strong> 组推理链
                  </>
                )}
              </span>

              {chains.length > 0 && (
                <OriginPopover
                  open={chainsOpen}
                  onOpenChange={setChainsOpen}
                  side="bottom"
                  align="end"
                  sideOffset={8}
                  ariaLabel="选择推理链"
                  contentClassName="armillary-chain-popover"
                  trigger={
                    <button
                      type="button"
                      className="armillary-chain-trigger"
                      data-active={activeChainId ? 'true' : undefined}
                    >
                      <GitBranch size={13} />
                      <span>推理链</span>
                    </button>
                  }
                >
                  <div className="armillary-chain-popover__head">
                    <span>推理链筛选</span>
                    <span className="font-mono text-[13px]">{chains.length}</span>
                  </div>
                  <div className="armillary-chain-list">
                    <button
                      type="button"
                      className="armillary-chain-item"
                      data-active={!activeChainId ? 'true' : undefined}
                      onClick={() => {
                        setActiveChainId('')
                        setChainsOpen(false)
                      }}
                    >
                      <span
                        className="armillary-chain-item__dot"
                        style={{ background: 'var(--brass)' }}
                      />
                      <span className="truncate flex-1">全部推理链</span>
                      <span className="armillary-chain-item__count">{filtered.edges.length}</span>
                    </button>
                    {chains.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        className="armillary-chain-item"
                        data-active={activeChainId === ch.id ? 'true' : undefined}
                        onClick={() => {
                          setActiveChainId(ch.id)
                          setChainsOpen(false)
                        }}
                      >
                        <span
                          className="armillary-chain-item__dot"
                          style={{ background: SUBJECT_META[ch.subject].colorVar }}
                        />
                        <span className="truncate flex-1" title={ch.label}>
                          {ch.label}
                        </span>
                        <span className="armillary-chain-item__count">{ch.count}</span>
                      </button>
                    ))}
                  </div>
                </OriginPopover>
              )}

              <button
                type="button"
                className="armillary-chain-trigger"
                data-active={stagePathOpen ? 'true' : undefined}
                onClick={() => {
                  setChainsOpen(false)
                  setStagePathOpen(true)
                }}
              >
                <Route size={13} />
                <span>阶段路径</span>
              </button>

              <TactileButton
                variant="outline"
                size="sm"
                iconLeft={<FileUp size={13.5} />}
                onClick={() => {
                  setChainsOpen(false)
                  setExtractOpen(true)
                }}
              >
                从资料提取
              </TactileButton>
            </div>
          </div>

          {/* Main Frameless Bookplate: Transparent Celestial Armillary Canvas + Right Marginalia */}
          <div
            className={
              'armillary-plate' +
              (folioCollapsed || isGlobalEmpty ? ' armillary-plate--collapsed' : '')
            }
          >
            <div className="armillary-stage">
              <ConstellationCanvas
                ref={canvasRef}
                nodes={filtered.nodes}
                edges={filtered.edges}
                clusters={filtered.clusters}
                selectedId={selected?.id ?? null}
                searchQuery={searchQuery}
                activeChainId={activeChainId}
                onSelect={handleSelect}
                onHover={handleHover}
              />

              {/* Subtle active filter tags on canvas corner */}
              {(activeChainObj || searchQuery.trim()) && !isGlobalEmpty && (
                <div className="armillary-filter-ribbon">
                  {activeChainObj && (
                    <span className="armillary-filter-chip">
                      <span>推理链：{activeChainObj.label}</span>
                      <button
                        type="button"
                        aria-label="取消推理链筛选"
                        onClick={() => setActiveChainId('')}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  )}
                  {searchQuery.trim() && (
                    <span className="armillary-filter-chip">
                      <span>
                        检索命中 {searchMatches.length} / {filtered.nodes.length}
                      </span>
                      <button
                        type="button"
                        aria-label="清空检索"
                        onClick={() => setSearchQuery('')}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  )}
                </div>
              )}

              {/* Quiet desktop marginalia collapse/expand toggle */}
              {!isGlobalEmpty && (
                <button
                  type="button"
                  className="armillary-folio-toggle"
                  onClick={() => setFolioCollapsed((c) => !c)}
                  title={folioCollapsed ? '展开右侧批注栏' : '收起右侧批注栏'}
                  aria-label={folioCollapsed ? '展开右侧批注栏' : '收起右侧批注栏'}
                >
                  {folioCollapsed ? <PanelRightOpen size={14} /> : <PanelRightClose size={14} />}
                </button>
              )}

              {/* Compact icon-only zoom / fit controls tucked at bottom-right */}
              {!isGlobalEmpty && !isSliceEmpty && (
                <div className="armillary-zoom-controls" role="group" aria-label="图谱缩放控制">
                  <motion.button
                    type="button"
                    className="armillary-zoom-btn"
                    title="缩小"
                    aria-label="缩小图谱"
                    whileTap={TAP_PRESS}
                    transition={SPRING_TACTILE}
                    onClick={() => canvasRef.current?.zoomOut()}
                  >
                    <Minus size={14} />
                  </motion.button>
                  <motion.button
                    type="button"
                    className="armillary-zoom-btn"
                    title="放大"
                    aria-label="放大图谱"
                    whileTap={TAP_PRESS}
                    transition={SPRING_TACTILE}
                    onClick={() => canvasRef.current?.zoomIn()}
                  >
                    <Plus size={14} />
                  </motion.button>
                  <span className="armillary-zoom-divider" aria-hidden="true" />
                  <motion.button
                    type="button"
                    className="armillary-zoom-btn"
                    title="适合窗口"
                    aria-label="适合窗口"
                    whileTap={TAP_PRESS}
                    transition={SPRING_TACTILE}
                    onClick={() => canvasRef.current?.fitView()}
                  >
                    <Maximize2 size={13} />
                  </motion.button>
                </div>
              )}

              {/* Empty State (0 total nodes) */}
              {isGlobalEmpty && (
                <div className="armillary-empty">
                  <div className="armillary-empty__plate">
                    <div className="study-print"><Engraving instrument="orrery" /></div>
                    <h2 className="armillary-empty__title">从一个知识点开始</h2>
                    <p className="armillary-empty__desc">
                      完成一次提问讲解，或导入课本笔记后，知识点关联会自动整理在这里。
                    </p>
                    <div className="armillary-empty__actions">
                      <TactileButton
                        variant="primary"
                        size="sm"
                        iconLeft={<BookOpenText size={14} />}
                        onClick={() => navigate('/learn')}
                      >
                        去提问学习
                      </TactileButton>
                      <TactileButton
                        variant="outline"
                        size="sm"
                        iconLeft={<FileUp size={14} />}
                        onClick={() => setExtractOpen(true)}
                      >
                        从课本/笔记提炼概念
                      </TactileButton>
                    </div>
                    <button
                      type="button"
                      className="armillary-empty__catalog-link"
                      onClick={() => setCatalogOpen(true)}
                    >
                      或从高中考纲目录挑一个起点
                    </button>
                  </div>
                </div>
              )}

              {/* Filtered Empty Slice (e.g., subject has 0 nodes yet) */}
              {isSliceEmpty && subjectFilter !== 'all' && (
                <div className="armillary-empty">
                  <div className="armillary-empty__plate">
                    <span className="orrery-section-num">{SUBJECT_META[subjectFilter].marker}</span>
                    <h2 className="armillary-empty__title">
                      {SUBJECT_META[subjectFilter].full}还没有知识点
                    </h2>
                    <p className="armillary-empty__desc">
                      可以切换回全部学科查看已有内容，或导入{SUBJECT_META[subjectFilter].short}
                      笔记直接提取。
                    </p>
                    <div className="armillary-empty__actions">
                      <TactileButton
                        variant="outline"
                        size="sm"
                        onClick={() => setSubjectFilter('all')}
                      >
                        查看全部学科
                      </TactileButton>
                      <TactileButton
                        variant="primary"
                        size="sm"
                        iconLeft={<FileUp size={14} />}
                        onClick={() => setExtractOpen(true)}
                      >
                        提炼{SUBJECT_META[subjectFilter].short}资料
                      </TactileButton>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Quiet Archival Marginalia Inspector (Right Folio Column on Desktop >= 1024px) */}
            {!isGlobalEmpty && (
              <aside className="armillary-inspector" aria-label="概念批注与卷首索引">
                {inspectedNode ? (
                  <ConceptMarginaliaDetail
                    node={inspectedNode}
                    isHoverPreview={isHoverPreview}
                    clusterLabel={clusterById.get(inspectedNode.cluster_id)?.label || ''}
                    prerequisites={prerequisites}
                    nextConcepts={nextConcepts}
                    onClose={() => setSelected(null)}
                    onJumpNode={handleJumpNode}
                    onDeepStudy={handleDeepStudy}
                    onPracticeOne={handlePracticeOne}
                    onResumeSession={handleResumeSession}
                  />
                ) : (
                  <>
                    <div className="armillary-index__section">
                      <div className="armillary-inspector__kicker-row">
                        <span className="orrery-section-num">知识索引</span>
                        <span className="text-[13px] text-[var(--muted)]">
                          悬停或点按节点查看详情
                        </span>
                      </div>
                      <div className="armillary-subject-summary">
                        {(['math', 'physics', 'chemistry'] as const)
                          .filter((sub) => subjectCounts[sub] > 0)
                          .map((sub) => {
                            const meta = SUBJECT_META[sub]
                            const active = subjectFilter === sub
                            return (
                              <button
                                key={sub}
                                type="button"
                                className="armillary-subject-row"
                                data-active={active ? 'true' : undefined}
                                onClick={() =>
                                  setSubjectFilter((prev) => (prev === sub ? 'all' : sub))
                                }
                              >
                                <span className="armillary-subject-row__left">
                                  <MasteryGlyph level="mastered" color={meta.colorVar} size={8} />
                                  <span>{meta.marker}</span>
                                </span>
                                <span className="armillary-subject-row__count">
                                  {subjectCounts[sub]}
                                </span>
                              </button>
                            )
                          })}
                      </div>
                    </div>

                    {topEntries.length > 0 && (
                      <div className="armillary-index__section">
                        <div className="armillary-index__heading">
                          <span>核心知识点</span>
                          <span className="font-mono text-[13px]">关联度</span>
                        </div>
                        <div className="armillary-index-entries">
                          {topEntries.map((entry) => {
                            const meta = SUBJECT_META[entry.subject] ?? SUBJECT_META.math
                            const deg = degreeMap.get(entry.id) ?? 0
                            return (
                              <button
                                key={entry.id}
                                type="button"
                                className="armillary-index-entry"
                                onClick={() => handleJumpNode(entry)}
                              >
                                <MasteryGlyph
                                  level={normalizeMastery(entry.mastery)}
                                  color={meta.colorVar}
                                  size={9}
                                />
                                <span className="armillary-index-entry__label">
                                  <MathText text={entry.label} />
                                </span>
                                {deg > 0 && (
                                  <span className="armillary-index-entry__deg">{deg}</span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {chains.length > 0 && (
                      <div className="armillary-index__section">
                        <div className="armillary-index__heading">
                          <span>当前推理链</span>
                          <span className="font-mono text-[13px]">{chains.length} 组</span>
                        </div>
                        <div className="armillary-index-entries">
                          {chains.slice(0, 3).map((ch) => (
                            <button
                              key={ch.id}
                              type="button"
                              className="armillary-index-entry"
                              onClick={() =>
                                setActiveChainId((prev) => (prev === ch.id ? '' : ch.id))
                              }
                            >
                              <GitBranch
                                size={12}
                                style={{
                                  color:
                                    activeChainId === ch.id
                                      ? 'var(--brass)'
                                      : SUBJECT_META[ch.subject].colorVar,
                                  flexShrink: 0,
                                }}
                              />
                              <span className="armillary-index-entry__label" title={ch.label}>
                                {ch.label}
                              </span>
                              <span className="armillary-index-entry__deg">{ch.count}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="armillary-legend" aria-label="掌握度图例">
                      <span className="armillary-legend__item">
                        <MasteryGlyph level="new" color="var(--ink-2)" size={9} />
                        <span>初识</span>
                      </span>
                      <span className="armillary-legend__item">
                        <MasteryGlyph level="learning" color="var(--ink-2)" size={9} />
                        <span>学习中</span>
                      </span>
                      <span className="armillary-legend__item">
                        <MasteryGlyph level="mastered" color="var(--ink-2)" size={9} />
                        <span>已掌握</span>
                      </span>
                    </div>
                  </>
                )}
              </aside>
            )}
          </div>

          {/* Mobile (<1024px) quiet legend & interaction hint strip */}
          {!isGlobalEmpty && (
            <div className="armillary-mobile-legend-bar">
              <div className="flex items-center gap-3">
                <span className="armillary-legend__item">
                  <MasteryGlyph level="new" color="var(--ink-2)" size={9} />
                  <span>初识</span>
                </span>
                <span className="armillary-legend__item">
                  <MasteryGlyph level="learning" color="var(--ink-2)" size={9} />
                  <span>学习中</span>
                </span>
                <span className="armillary-legend__item">
                  <MasteryGlyph level="mastered" color="var(--ink-2)" size={9} />
                  <span>已掌握</span>
                </span>
              </div>
              <span>轻点任意星点查看概念批注</span>
            </div>
          )}

          {/* Mobile (<1024px) Smooth Slide-Up Archival Sheet when a star is clicked */}
          <AnimatePresence>
            {selected && (
              <>
                <motion.div
                  className="armillary-mobile-sheet-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  onClick={() => setSelected(null)}
                />
                <motion.aside
                  className="armillary-mobile-sheet"
                  aria-label="概念批注面板"
                  initial={{ y: '100%' }}
                  animate={{ y: 0 }}
                  exit={{ y: '100%' }}
                  transition={SPRING_TACTILE}
                >
                  <div className="armillary-mobile-sheet__handle" aria-hidden="true" />
                  <ConceptMarginaliaDetail
                    node={selected}
                    isHoverPreview={false}
                    clusterLabel={clusterById.get(selected.cluster_id)?.label || ''}
                    prerequisites={prerequisites}
                    nextConcepts={nextConcepts}
                    onClose={() => setSelected(null)}
                    onJumpNode={handleJumpNode}
                    onDeepStudy={handleDeepStudy}
                    onPracticeOne={handlePracticeOne}
                    onResumeSession={handleResumeSession}
                  />
                </motion.aside>
              </>
            )}
          </AnimatePresence>
        </>
      )}

      <StageLearningPathDrawer
        open={stagePathOpen}
        onOpenChange={setStagePathOpen}
        initialSubject={subjectFilter}
        provinceCode={user.province_code}
        onNavigateStage={(targetRoute) => {
          setStagePathOpen(false)
          if (targetRoute) navigate(targetRoute)
        }}
      />

      <ExtractFilesModal
        open={extractOpen}
        onClose={() => setExtractOpen(false)}
        defaultSubject={defaultExtractSubject}
        onDone={() => {
          setExtractOpen(false)
          reload()
        }}
      />

      <CurriculumCatalogModal
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        busy={startingCatalog}
        onPick={(topic, subject) => {
          void startCatalogLesson(topic, subject)
        }}
      />
    </div>
  )
}
