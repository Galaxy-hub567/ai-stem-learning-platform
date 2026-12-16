import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'motion/react'
import {
  Award,
  Check,
  ArrowUpRight,
  ExternalLink,
  Eye,
  GitFork,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import { api, errorMessage } from './api'
import {
  FolioTabs,
  SPRING_CARD,
  SelectField,
  SpatialModal,
  TactileButton,
  useHoverCapable,
  type FolioTabItem,
} from './design'
import SpecimenPreview, { type SpecimenPreviewData } from './SpecimenPreview'
import type { ClassroomOut } from './types'
import { Empty, ErrorNotice, Loading, MathText, plainMathLabel, useLoad, useWorkspace } from './ui'

type SubjectFilter = 'all' | 'math' | 'physics' | 'chemistry'
type SortKey = 'featured' | 'popular' | 'newest'

interface GalleryCard {
  id: number
  slug: string
  share_url: string
  owner_id: string
  author_name: string
  subject: 'math' | 'physics' | 'chemistry'
  artifact_kind: 'stem_scene' | 'physics_scene' | 'chemistry_scene' | 'sandbox_demo'
  title: string
  version: number
  verification: { verified?: boolean; label?: string; level?: string } | null
  preview?: SpecimenPreviewData | null
  view_count: number
  fork_count: number
  is_public_gallery: boolean
  is_featured: boolean
  teacher_verified: boolean
  endorsed_by: string
  tags: string[]
  created_at: string
}

interface GalleryResponse {
  items: GalleryCard[]
  stats?: {
    total: number
    teacher_verified: number
    total_forks: number
  }
}

const SUBJECT_TABS: ReadonlyArray<FolioTabItem<SubjectFilter>> = [
  { id: 'all', label: '全部' },
  { id: 'math', label: '数学' },
  { id: 'physics', label: '物理' },
  { id: 'chemistry', label: '化学' },
]

const SUBJECT_META: Record<'math' | 'physics' | 'chemistry', { label: string; dot: string }> = {
  math: { label: '数学', dot: 'var(--indigo, #23486A)' },
  physics: { label: '物理', dot: 'var(--vermilion, #B84A32)' },
  chemistry: { label: '化学', dot: 'var(--emerald, #2B6E57)' },
}

function parseSubject(raw: string | null): SubjectFilter {
  if (raw === 'math' || raw === 'physics' || raw === 'chemistry') return raw
  return 'all'
}

function parseSort(raw: string | null): SortKey {
  if (raw === 'popular' || raw === 'newest') return raw
  return 'featured'
}

function tidyCardTitle(raw: string): string {
  return (raw || '')
    .replace(/\u3000/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\$\s+([^$\n]+?)\s*\$/g, '$$$1$$')
    .replace(/\$([^$\n]+?)\s+\$/g, '$$$1$$')
    .replace(/([\u4e00-\u9fff])\s+(\$[^$\n]+\$)/g, '$1\u2009$2')
    .replace(/(\$[^$\n]+\$)\s+([\u4e00-\u9fff])/g, '$1\u2009$2')
    .trim()
}

export default function GalleryPage() {
  const { user, notify } = useWorkspace()
  const navigate = useNavigate()
  const canHover = useHoverCapable()
  const isTeacher = user.role === 'teacher'

  const [searchParams, setSearchParams] = useSearchParams()
  const subject = parseSubject(searchParams.get('subject'))
  const sort = parseSort(searchParams.get('sort'))
  const verifiedOnly = searchParams.get('verified') === '1'
  const urlSearch = searchParams.get('q') ?? ''

  const [searchInput, setSearchInput] = useState(urlSearch)
  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({})

  // Teacher "Assign to Classroom" modal state
  const [assignCard, setAssignCard] = useState<GalleryCard | null>(null)
  const [targetClassroomId, setTargetClassroomId] = useState<string>('')
  const [assignInstructions, setAssignInstructions] = useState('')
  const [assignBusy, setAssignBusy] = useState(false)

  // Keep search input synchronized on browser Back / Forward navigation
  useEffect(() => {
    setSearchInput(urlSearch)
  }, [urlSearch])

  const updateParam = useCallback(
    (mutate: (next: URLSearchParams) => void) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          mutate(next)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  // 250ms debounced sync from search input to URL search params
  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === urlSearch) return
    const timer = window.setTimeout(() => {
      updateParam((next) => {
        if (trimmed) next.set('q', trimmed)
        else next.delete('q')
      })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput, urlSearch, updateParam])

  const queryParams = useMemo(() => {
    const params = new URLSearchParams()
    if (subject !== 'all') params.set('subject', subject)
    if (verifiedOnly) params.set('teacher_verified_only', 'true')
    params.set('sort', sort)
    if (urlSearch) params.set('search', urlSearch)
    return params.toString()
  }, [subject, verifiedOnly, sort, urlSearch])

  const gallery = useLoad(
    async () => (await api.get<GalleryResponse>(`/api/shares/gallery?${queryParams}`)).data,
    [queryParams],
  )

  const classrooms = useLoad(
    async () => (isTeacher ? (await api.get<ClassroomOut[]>('/api/classrooms')).data : []),
    [isTeacher],
  )

  function setCardBusy(key: string, value: boolean) {
    setBusyMap((prev) => {
      if (value) return { ...prev, [key]: true }
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  async function forkArtifact(card: GalleryCard) {
    const key = `fork:${card.slug}`
    if (busyMap[key]) return
    setCardBusy(key, true)
    try {
      const { data } = await api.post<{ session_id: number }>(`/api/shares/${card.slug}/fork`)
      notify(`已复刻「${plainMathLabel(card.title)}」到你的书房讲堂`)
      navigate(`/learn/${data.session_id}`)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setCardBusy(key, false)
    }
  }

  async function endorseArtifact(card: GalleryCard) {
    const key = `endorse:${card.slug}`
    if (!isTeacher || busyMap[key]) return
    setCardBusy(key, true)
    try {
      await api.post(`/api/shares/${card.slug}/endorse`)
      notify(`已为「${plainMathLabel(card.title)}」标记教研精选`)
      gallery.reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setCardBusy(key, false)
    }
  }

  function openAssignModal(card: GalleryCard) {
    setAssignCard(card)
    setAssignInstructions('请先拖动实验参数观察临界变化，再复刻进自己的书房完成推导记录。')
    const firstId = classrooms.data?.[0]?.id
    setTargetClassroomId(firstId ? String(firstId) : '')
  }

  async function submitAssignment(e: React.FormEvent) {
    e.preventDefault()
    if (!assignCard || !targetClassroomId) return
    setAssignBusy(true)
    try {
      await api.post(`/api/classrooms/${targetClassroomId}/assignments`, {
        share_slug: assignCard.slug,
        title: assignCard.title,
        instructions: assignInstructions.trim(),
      })
      notify(`已将「${plainMathLabel(assignCard.title)}」布置到目标班级`)
      setAssignCard(null)
    } catch (err) {
      notify(errorMessage(err), 'error')
    } finally {
      setAssignBusy(false)
    }
  }

  const items = gallery.data?.items ?? []
  const destinations = [
    ['/explore', '实验展馆'],
    ['/textbooks', '课本精读'],
    [isTeacher ? '/teacher/provinces' : '/provinces', '考情图册'],
    [isTeacher ? '/teacher/studio' : '/exams', '专题测验'],
    [isTeacher ? '/teacher/resources' : '/knowledge', '公开文库'],
  ]

  return (
    <div className="max-w-6xl mx-auto px-1 pb-12 space-y-7">
      <header className="space-y-5">
        <nav aria-label="探索导览" className="orrery-no-scrollbar flex items-center gap-5 sm:gap-8 overflow-x-auto border-b border-[var(--line)]">
          {destinations.map(([path, label]) => (
            <Link
              key={path}
              to={path}
              aria-current={path === '/explore' ? 'page' : undefined}
              className="shrink-0 border-b-2 border-transparent py-2 text-sm text-[var(--muted)] hover:text-[var(--ink)] aria-[current=page]:border-[var(--indigo)] aria-[current=page]:text-[var(--indigo)] aria-[current=page]:font-semibold focus-visible:outline-offset-[-2px]"
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="row justify-between">
          <h1 className="m-0">实验展馆</h1>
          <Link className="link text-sm" to={'/subjects/' + (subject === 'all' ? 'physics' : subject)}>
            进入{subject === 'all' ? '学科' : SUBJECT_META[subject].label}实验室
            <ArrowUpRight size={15} />
          </Link>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-x-5 gap-y-3 border-b border-[var(--line,#DFD7C5)] pb-3">
          <div className="overflow-x-auto overflow-y-hidden orrery-no-scrollbar shrink-0">
            <FolioTabs
              items={SUBJECT_TABS}
              value={subject}
              onChange={(nextSub) =>
                updateParam((next) => {
                  if (nextSub === 'all') next.delete('subject')
                  else next.set('subject', nextSub)
                })
              }
              layoutId="orrery-gallery-subject-tabs"
              variant="underline"
              accent="vermilion"
              size="sm"
              ariaLabel="按学科筛选展品"
              className="!border-b-0 min-w-max"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 w-full md:w-auto md:flex-1 md:justify-end">
            {/* Archival search input (type="text" prevents duplicate native WebKit cancel icon) */}
            <div className="relative col-span-2 sm:flex-1 sm:min-w-[196px] sm:max-w-[276px]">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted,#7B7263)]"
              />
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="检索展品、概念或作者…"
                aria-label="检索实验展品"
                className="w-full h-[34px] pl-8 pr-7 text-[13px] leading-none text-[var(--ink,#1B1A17)] placeholder:text-[var(--muted,#7B7263)] bg-[var(--surface-2,#EFE8D9)]/70 border border-[var(--line,#DFD7C5)] rounded-[var(--radius-sm,6px)] outline-none transition-colors focus:bg-[var(--surface,#FCF9F2)] focus:border-[var(--indigo,#23486A)]"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  aria-label="清空检索词"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted,#7B7263)] hover:text-[var(--ink,#1B1A17)] cursor-pointer bg-transparent border-0 p-0.5"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <TactileButton
              variant="outline"
              size="sm"
              sound="toggle"
              active={verifiedOnly}
              className="w-full sm:w-auto !h-[34px] !min-h-[34px] !py-0 !px-3 !text-[12.5px] shrink-0"
              iconLeft={<Check size={12.5} strokeWidth={2.3} />}
              onClick={() =>
                updateParam((next) => {
                  if (verifiedOnly) next.delete('verified')
                  else next.set('verified', '1')
                })
              }
            >
              教研精选
            </TactileButton>

            <div className="relative w-full sm:w-auto shrink-0">
              <SelectField
                ariaLabel="展品排序方式"
                size="sm"
                align="end"
                value={sort}
                options={[
                  { value: 'featured', label: '精选排序' },
                  { value: 'popular', label: '复刻热度' },
                  { value: 'newest', label: '最新发布' },
                ]}
                onChange={(key) => updateParam((next) => {
                  if (key === 'featured') next.delete('sort')
                  else next.set('sort', key)
                })}
              />
            </div>
          </div>
        </div>
      </header>

      <ErrorNotice error={gallery.error} retry={gallery.reload} />
      {gallery.loading && !gallery.data && <Loading />}

      {!gallery.loading && gallery.data && items.length === 0 && (
        <Empty
          title="展馆里暂无匹配的实验手稿"
          description="试试放宽学科筛选或更换检索词，也可以在书房中推演新的交互实验并分享到这里。"
        />
      )}

      {/* Visual-First Exhibition Specimen Grid */}
      {items.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {items.map((card) => {
            const sm = SUBJECT_META[card.subject] ?? SUBJECT_META.math
            const isForking = !!busyMap[`fork:${card.slug}`]
            const isEndorsing = !!busyMap[`endorse:${card.slug}`]

            return (
              <motion.article
                key={card.slug}
                whileHover={canHover ? { y: -3 } : undefined}
                transition={SPRING_CARD}
                className="group flex flex-col rounded-[var(--radius-lg,14px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface,#FCF9F2)] p-3.5 shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] duration-200 hover:border-[var(--line-strong,#C5B9A1)] hover:shadow-[var(--shadow-hover)]"
              >
                {/* Live Copperplate Specimen Preview */}
                <button
                  type="button"
                  onClick={() => navigate(`/share/${card.slug}`)}
                  className="block w-full text-left p-0 m-0 bg-transparent border-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--indigo,#23486A)] rounded-[var(--radius-md,10px)]"
                  aria-label={`打开实验：${plainMathLabel(card.title)}`}
                >
                  <SpecimenPreview
                    subject={card.subject}
                    artifactKind={card.artifact_kind}
                    preview={card.preview}
                    title={card.title}
                  />
                </button>

                {/* Quiet 3-Layer Editorial Metadata & Actions */}
                <div className="flex flex-col flex-1 pt-3 px-1">
                  {/* Layer 1: Quiet inline subject eyebrow + optional verified mark */}
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--muted,#7B7263)]">
                      <span
                        aria-hidden="true"
                        className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: sm.dot }}
                      />
                      {sm.label}
                    </span>
                    {card.teacher_verified && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--emerald,#2B6E57)]/90">
                        <Check size={11.5} strokeWidth={2.2} />
                        教研精选
                      </span>
                    )}
                  </div>

                  {/* Layer 2: Crisp serif title */}
                  <h2
                    className="m-0 mt-1.5 mb-3.5 text-[16px] font-semibold leading-[1.42] tracking-[-0.015em] text-[var(--ink,#1B1A17)]"
                    style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/share/${card.slug}`)}
                      className="text-left bg-transparent border-0 p-0 text-inherit font-inherit cursor-pointer hover:text-[var(--indigo,#23486A)] transition-colors"
                    >
                      <MathText text={tidyCardTitle(card.title)} />
                    </button>
                  </h2>

                  {/* Layer 3: Subtle footer metadata + two tactile actions */}
                  <div className="mt-auto pt-2.5 border-t border-[var(--line,#DFD7C5)]/80 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--muted,#7B7263)]">
                      <span className="truncate">{card.author_name}</span>
                      <span className="inline-flex items-center gap-2.5 shrink-0 tabular-nums font-mono text-[11px] opacity-85">
                        <span className="inline-flex items-center gap-1" title="浏览次数">
                          <Eye size={11.5} />
                          {card.view_count}
                        </span>
                        <span className="inline-flex items-center gap-1" title="复刻次数">
                          <GitFork size={11.5} />
                          {card.fork_count}
                        </span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <TactileButton
                        variant="outline"
                        size="xs"
                        className="flex-1 !min-h-[30px]"
                        iconLeft={<ExternalLink size={12} />}
                        onClick={() => navigate(`/share/${card.slug}`)}
                      >
                        打开实验
                      </TactileButton>
                      <TactileButton
                        variant="primary"
                        size="xs"
                        className="flex-1 !min-h-[30px]"
                        loading={isForking}
                        iconLeft={<Sparkles size={12} />}
                        onClick={() => void forkArtifact(card)}
                      >
                        {isForking ? '复刻中…' : '复刻进书房'}
                      </TactileButton>
                    </div>

                    {isTeacher && (
                      <div className="flex items-center gap-2 pt-0.5">
                        {!card.teacher_verified && (
                          <TactileButton
                            variant="ghost"
                            size="xs"
                            className="flex-1 !text-[var(--emerald,#2B6E57)]"
                            loading={isEndorsing}
                            iconLeft={<Award size={12} />}
                            onClick={() => void endorseArtifact(card)}
                          >
                            {isEndorsing ? '推荐中…' : '教研推荐'}
                          </TactileButton>
                        )}
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          className="flex-1"
                          iconLeft={<Send size={12} />}
                          onClick={() => openAssignModal(card)}
                        >
                          布置给班级
                        </TactileButton>
                      </div>
                    )}
                  </div>
                </div>
              </motion.article>
            )
          })}
        </div>
      )}

      {/* Teacher Assign Artifact SpatialModal */}
      <SpatialModal
        open={Boolean(assignCard)}
        onOpenChange={(open) => {
          if (!open && !assignBusy) setAssignCard(null)
        }}
        sectionMarker="§ 教研派发"
        title="布置交互实验给班级"
        description="学生将直接收到此实验手稿，可拖动参数探究并复刻进自己的书房。"
        size="md"
        disablePointerDismissal={assignBusy}
      >
        {assignCard && (
          <form className="space-y-4" onSubmit={submitAssignment}>
            <div className="rounded-[var(--radius-md,10px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface-2,#EFE8D9)] p-3.5">
              <div className="text-[11.5px] text-[var(--muted,#7B7263)] mb-1">选定展品</div>
              <div
                className="text-[15px] font-semibold text-[var(--ink,#1B1A17)]"
                style={{ fontFamily: 'var(--font-serif)' }}
              >
                <MathText text={assignCard.title} />
              </div>
            </div>

            <ErrorNotice error={classrooms.error} retry={classrooms.reload} />
            {classrooms.data && classrooms.data.length === 0 ? (
              <div className="rounded-[var(--radius-md,10px)] border border-[var(--line,#DFD7C5)] p-4 text-[13px] text-[var(--muted,#7B7263)] space-y-3">
                <p className="m-0">你还没有创建班级，请先前往「班级管理」创建班级并生成邀请码。</p>
                <TactileButton
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setAssignCard(null)
                    navigate('/teacher/classes')
                  }}
                >
                  前往创建班级
                </TactileButton>
              </div>
            ) : (
              <>
                <label className="grid gap-1.5 text-[13.5px] font-medium text-[var(--ink,#1B1A17)]">
                  选择目标班级
                  <SelectField
                    ariaLabel="选择目标班级"
                    value={targetClassroomId}
                    onChange={setTargetClassroomId}
                    disabled={assignBusy || classrooms.loading}
                    placeholder={classrooms.loading ? '正在读取班级…' : '请选择班级'}
                    options={(classrooms.data ?? []).map((c) => ({
                      value: String(c.id),
                      label: c.name,
                      hint: `${c.member_count} 人 · 邀请码 ${c.invite_code}`,
                    }))}
                  />
                </label>

                <label className="grid gap-1.5 text-[13.5px] font-medium text-[var(--ink,#1B1A17)]">
                  实验探究说明（选填）
                  <textarea
                    className="field w-full"
                    rows={3}
                    maxLength={800}
                    value={assignInstructions}
                    onChange={(e) => setAssignInstructions(e.target.value)}
                    placeholder="如：调节磁感应强度 B 与初速度 v0，观察偏转半径变化并写下结论…"
                  />
                </label>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <TactileButton
                    variant="ghost"
                    size="sm"
                    disabled={assignBusy}
                    onClick={() => setAssignCard(null)}
                  >
                    取消
                  </TactileButton>
                  <TactileButton
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={assignBusy}
                    disabled={!targetClassroomId}
                    iconLeft={<Send size={13} />}
                  >
                    {assignBusy ? '布置中…' : '确认布置给全班'}
                  </TactileButton>
                </div>
              </>
            )}
          </form>
        )}
      </SpatialModal>
    </div>
  )
}
