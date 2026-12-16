import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Atom,
  Award,
  CheckCircle2,
  Compass,
  ExternalLink,
  FlaskConical,
  GitFork,
  Search,
  Send,
  ShieldCheck,
  Sigma,
  Sparkles,
  Eye,
} from 'lucide-react'
import { api, errorMessage } from './api'
import type { ClassroomOut } from './types'
import { Empty, ErrorNotice, Loading, MathText, Modal, plainMathLabel, useLoad, useWorkspace } from './ui'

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
  stats: {
    total: number
    teacher_verified: number
    total_forks: number
  }
}

const subjectMeta: Record<string, { label: string; color: string; Icon: typeof Sigma }> = {
  math: { label: '高中数学', color: '#2D6A5B', Icon: Sigma },
  physics: { label: '高中物理', color: '#C96A42', Icon: Atom },
  chemistry: { label: '高中化学', color: '#B87B20', Icon: FlaskConical },
}

const kindLabel: Record<string, string> = {
  stem_scene: 'Mafs 数学引擎',
  physics_scene: 'RK4 物理引擎',
  chemistry_scene: '3D 分子/平衡引擎',
  sandbox_demo: '沙盒交互实验',
}

export default function GalleryPage() {
  const { user, notify } = useWorkspace()
  const navigate = useNavigate()
  const isTeacher = user.role === 'teacher'

  const [subject, setSubject] = useState<'all' | 'math' | 'physics' | 'chemistry'>('all')
  const [sort, setSort] = useState<'featured' | 'popular' | 'newest'>('featured')
  const [verifiedOnly, setVerifiedOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [busySlug, setBusySlug] = useState('')

  // Teacher "Assign to Classroom" modal state
  const [assignCard, setAssignCard] = useState<GalleryCard | null>(null)
  const [targetClassroomId, setTargetClassroomId] = useState<string>('')
  const [assignInstructions, setAssignInstructions] = useState('')
  const [assignBusy, setAssignBusy] = useState(false)

  const queryParams = useMemo(() => {
    const params = new URLSearchParams()
    if (subject !== 'all') params.set('subject', subject)
    if (verifiedOnly) params.set('teacher_verified_only', 'true')
    params.set('sort', sort)
    if (search.trim()) params.set('search', search.trim())
    return params.toString()
  }, [subject, verifiedOnly, sort, search])

  const gallery = useLoad(
    async () => (await api.get<GalleryResponse>(`/api/shares/gallery?${queryParams}`)).data,
    [queryParams],
  )

  const classrooms = useLoad(
    async () => (isTeacher ? (await api.get<ClassroomOut[]>('/api/classrooms')).data : []),
    [isTeacher],
  )

  async function forkArtifact(card: GalleryCard) {
    if (busySlug) return
    setBusySlug('fork:' + card.slug)
    try {
      const { data } = await api.post<{ session_id: number }>(`/api/shares/${card.slug}/fork`)
      notify(`已复刻「${plainMathLabel(card.title)}」到你的沉浸讲堂`)
      navigate(`/learn/${data.session_id}`)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setBusySlug('')
    }
  }

  async function endorseArtifact(card: GalleryCard) {
    if (!isTeacher || busySlug) return
    setBusySlug('endorse:' + card.slug)
    try {
      await api.post(`/api/shares/${card.slug}/endorse`)
      notify(`已为「${plainMathLabel(card.title)}」盖章教师教研推荐`)
      gallery.reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setBusySlug('')
    }
  }

  function openAssignModal(card: GalleryCard) {
    setAssignCard(card)
    setAssignInstructions(`请先拖动实验参数观察临界变化，再点击「复刻进讲堂」完成 POE-T 迁移检验。`)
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
  const stats = gallery.data?.stats

  return (
    <div className="stack max-w-6xl mx-auto">
      {/* Editorial Hero Header */}
      <section className="card !p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2D6A5B]">
              <Compass size={14} />
              <span>Orrery Verified STEM Gallery · 数理化实证交互广场</span>
            </div>
            <h1
              className="text-2xl font-semibold tracking-tight text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              作品精选广场
            </h1>
            <p className="muted text-sm leading-6">
              每一张交互实验卡片都经过 SymPy 符号微积分、RK4 物理守恒或 Van &apos;t Hoff
              热力学校验。支持免登录直开拖动、一键复刻进个人讲堂推演，教师可直接布置为班级互动实验。
            </p>
          </div>
          {stats && (
            <div className="grid grid-cols-3 gap-2.5 shrink-0">
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5 text-center">
                <div className="text-lg font-semibold tabular-nums text-[var(--ink)]">{stats.total}</div>
                <div className="text-[11px] muted">已收录实验</div>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5 text-center">
                <div className="text-lg font-semibold tabular-nums text-[#2D6A5B]">{stats.teacher_verified}</div>
                <div className="text-[11px] muted">教研认证</div>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5 text-center">
                <div className="text-lg font-semibold tabular-nums text-[#C96A42]">{stats.total_forks}</div>
                <div className="text-[11px] muted">累计复刻</div>
              </div>
            </div>
          )}
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[var(--line)]">
          <div className="inline-flex rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-1 gap-1">
            {(
              [
                ['all', '全部学科'],
                ['math', '高中数学'],
                ['physics', '高中物理'],
                ['chemistry', '高中化学'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSubject(k)}
                className={
                  'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ' +
                  (subject === k
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs border border-[var(--line)]'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]')
                }
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[200px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
            <input
              className="field w-full !pl-8 !py-1.5 text-xs"
              placeholder="搜索题型、知识点标签或作者…"
              aria-label="搜索精选交互实验"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <button
            type="button"
            onClick={() => setVerifiedOnly((v) => !v)}
            className={
              'btn text-xs !py-1.5 ' +
              (verifiedOnly ? '!border-[#2D6A5B] !bg-[#2D6A5B]/10 !text-[#2D6A5B]' : '')
            }
          >
            <Award size={13} />
            仅看教师教研认证
          </button>

          <select
            className="field !py-1.5 text-xs"
            aria-label="排序方式"
            value={sort}
            onChange={(e) => setSort(e.target.value as 'featured' | 'popular' | 'newest')}
          >
            <option value="featured">教研精选优先</option>
            <option value="popular">复刻热度优先</option>
            <option value="newest">最新发布优先</option>
          </select>
        </div>
      </section>

      <ErrorNotice error={gallery.error} retry={gallery.reload} />
      {gallery.loading && !gallery.data && <Loading />}
      {!gallery.loading && gallery.data && items.length === 0 && (
        <Empty
          title="没有找到匹配的交互实验"
          description="尝试清空搜索词或切换学科筛选，或在沉浸讲堂中创建新的交互仿真并分享到广场。"
        />
      )}

      {/* Cards Grid */}
      {items.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {items.map((card) => {
            const sm = subjectMeta[card.subject] ?? subjectMeta.math
            const SubIcon = sm.Icon
            const isForking = busySlug === 'fork:' + card.slug
            const isEndorsing = busySlug === 'endorse:' + card.slug
            return (
              <article
                key={card.slug}
                className="card !p-5 flex flex-col justify-between gap-4 hover:border-[var(--primary)]/40 transition-colors"
              >
                <div className="space-y-3">
                  {/* Top Badges */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium"
                      style={{ background: `${sm.color}14`, color: sm.color }}
                    >
                      <SubIcon size={12} />
                      {sm.label} · {kindLabel[card.artifact_kind] ?? '交互实验'}
                    </span>
                    {card.teacher_verified && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#2D6A5B]/12 text-[#2D6A5B]">
                        <CheckCircle2 size={11} />
                        教研认证
                      </span>
                    )}
                  </div>

                  {/* Title & Verification Badge */}
                  <div>
                    <h2 className="text-[15px] font-semibold leading-snug text-[var(--ink)]">
                      <MathText text={card.title} />
                    </h2>
                    <div className="mt-1.5 flex items-center gap-2 text-xs muted flex-wrap">
                      <span>{card.author_name}</span>
                      <span>·</span>
                      <span>v{card.version}</span>
                      {card.endorsed_by && (
                        <>
                          <span>·</span>
                          <span className="text-[#2D6A5B]">背书：{card.endorsed_by}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Scientific Verification Stamp */}
                  {card.verification?.verified && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-[#2D6A5B]/20 bg-[#2D6A5B]/6 px-2.5 py-1.5 text-[11px] text-[#2D6A5B]">
                      <ShieldCheck size={13} className="shrink-0" />
                      <span className="truncate">
                        <MathText text={card.verification.label || '已通过 L1–L3 科学计算内核校验'} />
                      </span>
                    </div>
                  )}

                  {/* Tags */}
                  {card.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {card.tags.slice(0, 4).map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded-md border border-[var(--line)] bg-[var(--surface-2)] text-[11px] muted"
                        >
                          <MathText text={t} />
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Footer Metrics + Actions */}
                <div className="space-y-3 pt-3 border-t border-[var(--line)]">
                  <div className="flex items-center justify-between text-xs muted tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Eye size={13} />
                      {card.view_count} 次体验
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <GitFork size={13} />
                      {card.fork_count} 次复刻
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn flex-1 justify-center text-xs !py-1.5"
                      onClick={() => navigate(`/share/${card.slug}`)}
                    >
                      <ExternalLink size={13} />
                      打开体验
                    </button>
                    <button
                      type="button"
                      className="btn primary flex-1 justify-center text-xs !py-1.5"
                      disabled={!!busySlug}
                      onClick={() => void forkArtifact(card)}
                    >
                      <Sparkles size={13} />
                      {isForking ? '复刻中…' : '复刻进讲堂'}
                    </button>
                  </div>

                  {isTeacher && (
                    <div className="flex gap-2 pt-1">
                      {!card.teacher_verified && (
                        <button
                          type="button"
                          className="btn ghost flex-1 justify-center text-xs !py-1 text-[#2D6A5B]"
                          disabled={!!busySlug}
                          onClick={() => void endorseArtifact(card)}
                        >
                          <Award size={13} />
                          {isEndorsing ? '认证中…' : '教研盖章推荐'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn ghost flex-1 justify-center text-xs !py-1"
                        onClick={() => openAssignModal(card)}
                      >
                        <Send size={13} />
                        布置给班级
                      </button>
                    </div>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* Teacher Assign Artifact Modal */}
      {assignCard && (
        <Modal title="布置交互实验给班级" onClose={() => !assignBusy && setAssignCard(null)}>
          <form className="stack" onSubmit={submitAssignment}>
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3.5 text-sm">
              <div className="text-xs muted mb-1">待布置实验卡片</div>
              <strong>
                <MathText text={assignCard.title} />
              </strong>
            </div>

            {classrooms.data && classrooms.data.length === 0 ? (
              <div className="rounded-xl border border-[var(--line)] p-4 text-xs muted space-y-2">
                <p>你还没有创建班级，请先前往「班级管理」创建班级并生成邀请码。</p>
                <button
                  type="button"
                  className="btn primary text-xs"
                  onClick={() => {
                    setAssignCard(null)
                    navigate('/teacher/classes')
                  }}
                >
                  前往创建班级
                </button>
              </div>
            ) : (
              <>
                <label className="grid gap-1.5 text-sm">
                  选择目标班级
                  <select
                    className="field w-full"
                    required
                    value={targetClassroomId}
                    onChange={(e) => setTargetClassroomId(e.target.value)}
                  >
                    {(classrooms.data ?? []).map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}（{c.member_count} 人 · 邀请码 {c.invite_code}）
                      </option>
                    ))}
                  </select>
                </label>

                <label className="grid gap-1.5 text-sm">
                  实验探究要求（选填）
                  <textarea
                    className="field w-full"
                    rows={3}
                    maxLength={800}
                    value={assignInstructions}
                    onChange={(e) => setAssignInstructions(e.target.value)}
                    placeholder="如：调整磁感应强度 B 与初速度 v0，记录偏转半径规律并完成迁移题…"
                  />
                </label>

                <div className="row justify-end pt-2">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={assignBusy}
                    onClick={() => setAssignCard(null)}
                  >
                    取消
                  </button>
                  <button className="btn primary" disabled={assignBusy || !targetClassroomId}>
                    <Send size={14} />
                    {assignBusy ? '布置中…' : '确认布置给全班'}
                  </button>
                </div>
              </>
            )}
          </form>
        </Modal>
      )}
    </div>
  )
}
