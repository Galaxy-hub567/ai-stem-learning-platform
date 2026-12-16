import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, Check, Compass, Copy, Eye, GitFork, Sparkles } from 'lucide-react'
import { api, errorMessage } from './api'
import BrandMark from './BrandMark'
import ChemistryScene, { type ChemistrySceneSpec, type ChemistryVerificationBadge } from './ChemistryScene'
import PhysicsScene, { type PhysicsSceneSpec, type PhysicsVerificationBadge } from './PhysicsScene'
import SandboxArtifactFrame, { type SandboxArtifact } from './SandboxArtifactFrame'
import StemScene, { type StemSceneSpec, type StemVerificationBadge } from './StemScene'
import { ErrorNotice, Loading, MathText, plainMathLabel, useWorkspace } from './ui'

interface SharedArtifactDetail {
  id: number
  slug: string
  share_url: string
  owner_id: string
  author_name: string
  subject: 'math' | 'physics' | 'chemistry'
  artifact_kind: 'stem_scene' | 'physics_scene' | 'chemistry_scene' | 'sandbox_demo'
  title: string
  version: number
  payload: unknown
  verification: { verified?: boolean; label?: string; level?: string } | null
  view_count: number
  fork_count: number
  created_at: string
}

const subCn: Record<string, string> = { math: '高中数学', physics: '高中物理', chemistry: '高中化学' }

export default function ShareArtifactPage() {
  const { slug = '' } = useParams()
  const navigate = useNavigate()
  const { notify } = useWorkspace()
  const [item, setItem] = useState<SharedArtifactDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [forking, setForking] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    api
      .get<SharedArtifactDetail>(`/api/shares/${encodeURIComponent(slug)}`)
      .then((res) => {
        if (live) {
          setItem(res.data)
          document.title = `${plainMathLabel(res.data.title)} · Orrery`
        }
      })
      .catch((e) => {
        if (live) setError(errorMessage(e))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [slug])

  async function copyLink() {
    const url = window.location.href
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      notify('已复制分享链接，可直接发给全班同学体验')
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      notify(url)
    }
  }

  async function forkToStudio() {
    if (!item || forking) return
    setForking(true)
    try {
      const { data } = await api.post<{ session_id: number }>(`/api/shares/${item.slug}/fork`)
      notify('已复刻到你的 Orrery 讲堂，正在进入交互推演…')
      navigate(`/learn/${data.session_id}`)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setForking(false)
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex flex-col">
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--bg)]/95 backdrop-blur px-5 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3 flex-wrap">
          <Link to="/learn" className="flex items-center gap-2.5 no-underline text-[var(--ink)]">
            <BrandMark size={26} />
            <span style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em' }}>
              Orrery
            </span>
            <span className="text-xs muted hidden sm:inline">· 公开交互实验卡片</span>
          </Link>

          <div className="flex items-center gap-2">
            <Link to="/gallery" className="btn ghost text-xs no-underline">
              <Compass size={14} />
              作品广场
            </Link>
            <button type="button" className="btn ghost text-xs" onClick={() => void copyLink()}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? '已复制链接' : '复制链接'}
            </button>
            <button
              type="button"
              className="btn primary text-xs"
              disabled={!item || forking}
              onClick={() => void forkToStudio()}
            >
              <Sparkles size={14} />
              {forking ? '正在复刻…' : '复刻到我的讲堂继续推演'}
              <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 py-7">
        <div className="max-w-4xl mx-auto space-y-5">
          {loading && <Loading />}
          {!loading && error && <ErrorNotice error={error} />}
          {!loading && item && (
            <>
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <div className="flex items-center gap-2 text-xs muted mb-1.5 flex-wrap">
                    <span>{subCn[item.subject] || item.subject}</span>
                    <span>·</span>
                    <span>作者：{item.author_name}</span>
                    <span>·</span>
                    <span>v{item.version}</span>
                    {item.verification?.verified && (
                      <>
                        <span>·</span>
                        <span className="text-[var(--primary)] font-medium">
                          ✓ <MathText text={item.verification.label || '已校验'} />
                        </span>
                      </>
                    )}
                  </div>
                  <h1
                    className="m-0 text-2xl font-semibold tracking-tight"
                    style={{ fontFamily: 'var(--font-serif)' }}
                  >
                    <MathText text={item.title} />
                  </h1>
                </div>
                <div className="flex items-center gap-3 text-xs muted pt-1">
                  <span className="inline-flex items-center gap-1">
                    <Eye size={13} /> {item.view_count} 次体验
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <GitFork size={13} /> {item.fork_count} 次复刻
                  </span>
                </div>
              </div>

              {item.artifact_kind === 'stem_scene' ? (
                <StemScene
                  scene={item.payload as StemSceneSpec}
                  onVerifyMath={async (expr, params) => {
                    const sc = item.payload as StemSceneSpec
                    const { data } = await api.post<StemVerificationBadge>('/api/shares/public/verify-math', {
                      expr,
                      params,
                      domain: sc.domain,
                    })
                    return data
                  }}
                />
              ) : item.artifact_kind === 'physics_scene' ? (
                <PhysicsScene
                  scene={item.payload as PhysicsSceneSpec}
                  onVerifyPhysics={async (modelKind, params) => {
                    const { data } = await api.post<PhysicsVerificationBadge>('/api/shares/public/verify-physics', {
                      model_kind: modelKind,
                      params,
                    })
                    return data
                  }}
                />
              ) : item.artifact_kind === 'chemistry_scene' ? (
                <ChemistryScene
                  scene={item.payload as ChemistrySceneSpec}
                  onVerifyChemistry={async (modelKind, payload) => {
                    const { data } = await api.post<ChemistryVerificationBadge>('/api/shares/public/verify-chemistry', {
                      model_kind: modelKind,
                      params: payload.params,
                      molecule_id: payload.molecule_id,
                    })
                    return data
                  }}
                />
              ) : (
                <SandboxArtifactFrame
                  artifact={item.payload as SandboxArtifact}
                  problemText={item.title}
                  allowRefine={false}
                />
              )}

              <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-5 py-4 flex items-center justify-between gap-4 flex-wrap">
                <div className="text-sm">
                  <strong className="font-medium">想在这道题的基础上做 POE-T 预测验证、追问变式并点亮个人星图？</strong>
                  <div className="text-xs muted mt-0.5">
                    无需重输题干，一键复刻即可保留当前参数与校验徽章直接开课。
                  </div>
                </div>
                <button
                  type="button"
                  className="btn primary text-xs shrink-0"
                  disabled={forking}
                  onClick={() => void forkToStudio()}
                >
                  <GitFork size={14} />
                  {forking ? '正在复刻…' : '一键复刻并进入讲堂'}
                </button>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
