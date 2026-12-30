import { FolioFigure } from "./design/FolioFigure"
import { useCallback, useEffect, useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router-dom"
import { previewSource } from "./classroom/assignment"
import { motion } from "motion/react"
import { toast } from "sonner"
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Eye,
  GitFork,
} from "lucide-react"
import { api, errorMessage } from "./api"
import BrandMark from "./BrandMark"
import ChemistryScene, {
  type ChemistrySceneLiveState,
  type ChemistrySceneSpec,
  type ChemistryVerificationBadge,
} from "./ChemistryScene"
import PhysicsScene, {
  type PhysicsSceneLiveState,
  type PhysicsSceneSpec,
  type PhysicsVerificationBadge,
} from "./PhysicsScene"
import SandboxArtifactFrame, { type SandboxArtifact } from "./SandboxArtifactFrame"
import StemScene, {
  type StemSceneLiveState,
  type StemSceneSpec,
  type StemVerificationBadge,
} from "./StemScene"
import { STAGE_VARIANTS, TactileButton } from "./design"
import { ErrorNotice, Loading, MathText, plainMathLabel } from "./ui"
import "./stem.css"

interface SharedArtifactDetail {
  id: number
  slug: string
  share_url: string
  owner_id: string
  author_name: string
  subject: "math" | "physics" | "chemistry"
  artifact_kind: "stem_scene" | "physics_scene" | "chemistry_scene" | "sandbox_demo"
  title: string
  version: number
  payload: unknown
  verification: { verified?: boolean; label?: string; level?: string } | null
  view_count: number
  fork_count: number
  created_at: string
}

type LiveSceneState = {
  scene: unknown
  verification: { verified?: boolean; label?: string; level?: string } | null
  dirty: boolean
}

const SUBJECT_CN: Record<string, string> = {
  math: "高中数学",
  physics: "高中物理",
  chemistry: "高中化学",
}

export default function ShareArtifactPage() {
  const { slug = "" } = useParams()
  const navigate = useNavigate()
  const [item, setItem] = useState<SharedArtifactDetail | null>(null)
  const [liveState, setLiveState] = useState<LiveSceneState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [forking, setForking] = useState(false)
  const [retry, setRetry] = useState(0)
  const [manualLink, setManualLink] = useState("")
  const [copied, setCopied] = useState(false)

  const normalizedSlug = slug.trim().toLowerCase()
  const assignment = previewSource(useLocation().state, normalizedSlug)
  const slugMatches = Boolean(
    item && item.slug.trim().toLowerCase() === normalizedSlug,
  )

  useEffect(() => {
    let live = true
    setLoading(true)
    setItem(null)
    setCopied(false)
    setManualLink("")
    setError("")
    setLiveState(null)
    api
      .get<SharedArtifactDetail>(`/api/shares/${encodeURIComponent(slug.trim())}`)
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
  }, [slug, retry])

  const handleChemistryChange = useCallback((state: ChemistrySceneLiveState) => {
    setLiveState({
      scene: state.scene,
      verification: state.verification,
      dirty: state.dirty,
    })
  }, [])

  const handlePhysicsChange = useCallback((state: PhysicsSceneLiveState) => {
    setLiveState({
      scene: state.scene,
      verification: state.verification,
      dirty: state.dirty,
    })
  }, [])

  const handleStemChange = useCallback((state: StemSceneLiveState) => {
    setLiveState({
      scene: state.scene,
      verification: state.verification,
      dirty: state.dirty,
    })
  }, [])

  async function copyLink() {
    const url = window.location.href
    try {
      await navigator.clipboard.writeText(url)
      setManualLink("")
      setCopied(true)
      toast.success("已复制交互实验链接")
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setManualLink(url)
    }
  }

  async function forkToStudio() {
    if (!item || !slugMatches || forking) return
    setForking(true)
    try {
      const body = liveState
        ? {
            payload_override: liveState.scene,
            verification_override: liveState.verification,
          }
        : {}
      const { data } = await api.post<{ session_id: number }>(
        `/api/shares/${encodeURIComponent(item.slug)}/fork`,
        { ...body, ...assignment },
      )
      toast.success(
        liveState?.dirty
          ? "已将调整后的参数带入课堂"
          : "实验已加入课堂",
      )
      navigate(`/learn/${data.session_id}`)
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setForking(false)
    }
  }

  const effectiveVerification = liveState ? liveState.verification : item?.verification ?? null
  const isDirty = liveState?.dirty ?? false
  const isVerified = !isDirty && Boolean(effectiveVerification?.verified)

  return (
    <div className="orrery-share-page orrery-paper-surface">
      {/* Calm Open-Folio Top Header (Single Unified Fork CTA) */}
      <header className="orrery-share-bar">
        <div className="orrery-share-bar__inner">
          <div className="orrery-share-brand">
            <Link to="/learn" className="orrery-share-brand__home">
              <BrandMark size={24} />
              <span className="orrery-share-brand__wordmark">Orrery</span>
            </Link>
            <span className="orrery-share-brand__sep" aria-hidden="true">
              /
            </span>
            <Link to="/explore" className="orrery-share-back">
              <ArrowLeft size={13} />
              <span>实验展馆</span>
            </Link>
          </div>

          <div className="orrery-share-actions">
            <TactileButton
              variant="outline"
              size="sm"
              disabled={!item || loading || !slugMatches}
              onClick={() => void copyLink()}
              iconLeft={copied ? <Check size={14} /> : <Copy size={14} />}
            >
              {copied ? "已复制链接" : "复制链接"}
            </TactileButton>
            <TactileButton
              variant="primary"
              size="sm"
              loading={forking}
              disabled={!item || loading || !slugMatches}
              onClick={() => void forkToStudio()}
              iconLeft={<GitFork size={14} />}
              iconRight={<ArrowRight size={13} />}
            >
              {forking ? "正在加入…" : assignment ? "加入本次任务" : isDirty ? "带上当前参数" : "加入课堂"}
            </TactileButton>
          </div>
        </div>
      </header>

      <main className="orrery-share-main">
        {loading && <Loading />}
        {manualLink && <label className="block text-center text-sm">浏览器未允许自动复制，请选中链接手动复制
          <input className="field w-full" readOnly value={manualLink} onFocus={e=>e.target.select()} onClick={e=>e.currentTarget.select()} /></label>}
        {!loading && error && <div className="folio-blank">
          <div className="empty-state"><FolioFigure instrument="lens"/><strong>暂时无法查看实验</strong></div>
          <ErrorNotice error={error} retry={()=>setRetry(n=>n+1)} />
          <div className="folio-empty-action mt-4"><Link to="/explore">浏览其他实验 →</Link></div>
        </div>}
        {!loading && item && (
          <motion.article
            key={item.slug}
            className="orrery-share-folio"
            variants={STAGE_VARIANTS}
            initial="initial"
            animate="animate"
          >
            {/* Editorial Folio Header — Single H1 + Quiet Metadata + Live Verification Status */}
            <header className="orrery-share-head">
              <FolioFigure instrument="orrery" />
              <div className="orrery-share-head__left">
                <div className="orrery-share-meta">
                  <span className="orrery-section-num">
                    {SUBJECT_CN[item.subject] || item.subject}
                  </span>
                  <span className="orrery-share-meta__dot" aria-hidden="true">
                    ·
                  </span>
                  <span>{item.author_name}</span>
                  <span className="orrery-share-meta__dot" aria-hidden="true">
                    ·
                  </span>
                  <span className="orrery-tabular">第 {item.version} 版</span>
                  {(isDirty || effectiveVerification) && (
                    <span className="orrery-share-meta__dot" aria-hidden="true">·</span>
                  )}
                  {isDirty ? (
                    <span
                      className="orrery-share-live-badge orrery-share-live-badge--dirty"
                      role="status"
                    >
                      ○ 参数已变更 · 待验算
                    </span>
                  ) : isVerified ? (
                    <span
                      className="orrery-share-live-badge orrery-share-live-badge--verified"
                      role="status"
                    >
                      ✓ 已通过科学验算
                    </span>
                  ) : effectiveVerification ? (
                    <span
                      className="orrery-share-live-badge orrery-share-live-badge--failed"
                      role="status"
                    >
                      × 验算未通过
                    </span>
                  ) : null}
                </div>

                <h1 className="orrery-share-title">
                  <MathText text={item.title} />
                </h1>
              </div>

              <div className="orrery-share-stats" aria-label="体验与复刻统计">
                <span className="orrery-share-stat">
                  <Eye size={13} />
                  {item.view_count} 体验
                </span>
                <span className="orrery-share-stat">
                  <GitFork size={13} />
                  {item.fork_count} 复刻
                </span>
              </div>
            </header>

            <div className="orrery-spine orrery-spine--horizontal" aria-hidden="true" />

            {/* Embedded Flagship Scientific Instrument (Zero Duplicate H2) */}
            {item.artifact_kind === "stem_scene" ? (
              <StemScene
                scene={item.payload as StemSceneSpec}
                embedded
                onStateChange={handleStemChange}
                onVerifyMath={async (expr, params) => {
                  const sc = item.payload as StemSceneSpec
                  const { data } = await api.post<StemVerificationBadge>(
                    "/api/shares/public/verify-math",
                    {
                      expr,
                      params,
                      domain: sc.domain,
                    },
                  )
                  return data
                }}
              />
            ) : item.artifact_kind === "physics_scene" ? (
              <PhysicsScene
                scene={item.payload as PhysicsSceneSpec}
                embedded
                onStateChange={handlePhysicsChange}
                onVerifyPhysics={async (modelKind, params) => {
                  const { data } = await api.post<PhysicsVerificationBadge>(
                    "/api/shares/public/verify-physics",
                    {
                      model_kind: modelKind,
                      params,
                    },
                  )
                  return data
                }}
              />
            ) : item.artifact_kind === "chemistry_scene" ? (
              <ChemistryScene
                scene={item.payload as ChemistrySceneSpec}
                embedded
                onStateChange={handleChemistryChange}
                onVerifyChemistry={async (modelKind, payload) => {
                  const { data } = await api.post<ChemistryVerificationBadge>(
                    "/api/shares/public/verify-chemistry",
                    {
                      model_kind: modelKind,
                      params: payload.params,
                      molecule_id: payload.molecule_id,
                    },
                  )
                  return data
                }}
              />
            ) : (
              <SandboxArtifactFrame
                embedded
                artifact={item.payload as SandboxArtifact}
                problemText={item.title}
                allowRefine={false}
              />
            )}
          </motion.article>
        )}
      </main>
    </div>
  )
}
