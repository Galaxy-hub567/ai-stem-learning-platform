import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Film,
  ImagePlus,
  Layers,
  Sparkles,
  Square,
  Video,
  Wrench,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { getDroppedImageFile, getPastedImageFile, readImageFileAsDataUrl } from '../imagePaste'
import { postSSE } from '../sseClient'
import ThinkingPanel, { type ThinkingLog, type ThinkingStep } from '../ThinkingPanel'
import ModelSwitcher from '../ModelSwitcher'
import SandboxArtifactFrame, { type SandboxArtifact } from '../SandboxArtifactFrame'
import { ErrorNotice, useLoad, useWorkspace } from '../ui'

type SubjectKey = 'math' | 'physics' | 'chemistry'

interface LoadedSkill {
  name: string
  title: string
  version: string
  role: string
  triggers: string[]
  tools: string[]
  inspired_by: string[]
  verifier: string
  skill_file: string
}

const subMeta: Record<
  SubjectKey,
  {
    name: string
    placeholder: string
    examples: { label: string; prompt: string }[]
  }
> = {
  math: {
    name: '高中数学',
    placeholder:
      '输入任意高中数学函数、导数、圆锥曲线或几何大题（如：讨论 f(x) = x^3 - 3*a*x + 1 的极值与零点个数变化）…',
    examples: [
      {
        label: '含参三次函数极值与零点',
        prompt: '已知函数 f(x) = x^3 - 3*a*x + 1，动态观察参数 a 变化时函数图像、切线斜率、极值点与实根零点个数的临界变化过程。',
      },
      {
        label: '指数函数切线放缩',
        prompt: '可视化研究 f(x) = exp(x) - a*x - 1 的导函数、切线放缩与零点分布规律。',
      },
      {
        label: '三角叠加波动态演示',
        prompt: '研究函数 f(x) = a*sin(2*x) + b*cos(x) 的极值点、导数符号与周期变化。',
      },
    ],
  },
  physics: {
    name: '高中物理',
    placeholder:
      '粘贴任意高中物理大题（如：带电粒子以 v0=5m/s 经匀强电场 E=2N/C 偏转后进入匀强磁场 B=1.2T，求临界半径与运动全过程）…',
    examples: [
      {
        label: '带电粒子组合场偏转大题',
        prompt:
          '一质量为 m、电荷量为 q 的带电粒子以初速度 v0=4.5m/s 垂直进入匀强电场 E=2.0N/C 偏转，再进入匀强磁场 B=1.5T 做圆周运动，动态演示完整轨迹、速度与洛伦兹力矢量及临界圆心。',
      },
      {
        label: '电磁感应光滑双杆模型',
        prompt:
          '光滑平行金属导轨上放置两根导体棒，左侧棒以初速度 v0=6m/s 向右切割磁感线，动态演示两棒速度趋于共速、感应电流衰减与焦耳热转化的全过程。',
      },
      {
        label: '斜面滑块与动量能量全过程',
        prompt:
          '物块从倾角 θ=32° 的斜面滑下并经历粗糙水平段，实时绘制重力/支持力/摩擦力矢量分解、v-t 曲线与动能势能转换。',
      },
    ],
  },
  chemistry: {
    name: '高中化学',
    placeholder:
      '输入任意高中化学反应动力学、化学平衡移动、酸碱滴定或电化学大题，由 Skill 实时生成交互实验与分镜视频…',
    examples: [
      {
        label: '可逆反应速率与平衡扰动',
        prompt:
          '对于可逆反应 N2 + 3H2 ⇌ 2NH3 (ΔH < 0)，动态演示建立化学平衡的速率演化，以及升温/加压扰动下 Q 与 K 变化引起的勒夏特列移动过程。',
      },
      {
        label: '酸碱中和滴定 pH 突跃',
        prompt:
          '用 0.1mol/L NaOH 滴定 20mL 0.1mol/L CH3COOH，实时可视化 pH 滴定曲线、缓冲区间、突跃范围与粒子浓度守恒。',
      },
      {
        label: '原电池离子迁移与电子流向',
        prompt:
          'Cu-Zn 盐桥原电池放电全过程：动态演示外电路电子流向、内电路阴阳离子定向迁移及两极氧化还原半反应。',
      },
    ],
  },
}

export default function SubjectHall() {
  const { subject = '' } = useParams()
  const navigate = useNavigate()
  const { notify } = useWorkspace()
  const [prompt, setPrompt] = useState('')
  const [pastedImg, setPastedImg] = useState<string | null>(null)
  const [busyMode, setBusyMode] = useState<'idle' | 'sim' | 'video'>('idle')
  const [error, setError] = useState('')
  const [simArtifact, setSimArtifact] = useState<SandboxArtifact | null>(null)
  const [videoArtifact, setVideoArtifact] = useState<SandboxArtifact | null>(null)
  const [activeTab, setActiveTab] = useState<'sim' | 'video'>('sim')
  const [skillsOpen, setSkillsOpen] = useState(false)
  const [liveLog, setLiveLog] = useState<ThinkingLog | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (busyMode === 'idle') return
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      setLiveLog((prev) =>
        prev && prev.running
          ? { ...prev, elapsedSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)) }
          : prev,
      )
    }, 200)
    return () => window.clearInterval(timer)
  }, [busyMode])

  useEffect(() => () => abortRef.current?.abort(), [])

  function stopRun() {
    abortRef.current?.abort()
    abortRef.current = null
    setBusyMode('idle')
    setLiveLog((prev) => (prev ? { ...prev, running: false } : null))
    notify('已停止当前生成')
  }

  async function attachFile(file: File | null) {
    if (!file) return
    try {
      const url = await readImageFileAsDataUrl(file)
      setPastedImg(url)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const loadedSkills = useLoad(
    async () => (await api.get<{ skills: LoadedSkill[]; count: number }>('/api/skills')).data,
    [],
  )

  if (!Object.hasOwn(subMeta, subject)) return <Navigate replace to="/subjects/physics" />
  const subKey = subject as SubjectKey
  const meta = subMeta[subKey]

  async function runSkill(kind: 'sim' | 'video', customPrompt?: string) {
    const text = (customPrompt ?? prompt).trim()
    const img = customPrompt ? null : pastedImg
    if ((text.length < 2 && !img) || busyMode !== 'idle') return
    if (customPrompt) {
      setPrompt(customPrompt)
      setPastedImg(null)
    }
    setBusyMode(kind)
    setError('')
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setLiveLog({
      steps: [
        {
          stage: 'init',
          label: kind === 'sim' ? '已启动技能 interactive-sim-builder，正在连接大模型…' : '已启动技能 explainer-video-director…',
          elapsed_s: 0,
        },
      ],
      thoughtText: '',
      elapsedSec: 0,
      running: true,
    })
    try {
      if (kind === 'sim') {
        await postSSE(
          '/api/skills/sim/stream',
          { problem_text: text, subject: subKey, image_data_url: img || undefined },
          {
            signal: ctrl.signal,
            onEvent: (ev, evData) => {
              if (ev === 'status') {
                const st: ThinkingStep = {
                  stage: String(evData.stage || 'step'),
                  label: String(evData.label || '处理中…'),
                  detail: evData.detail ? String(evData.detail) : undefined,
                  elapsed_s: typeof evData.elapsed_s === 'number' ? evData.elapsed_s : undefined,
                }
                setLiveLog((prev) => {
                  if (!prev) return prev
                  const arr = [...prev.steps]
                  if (arr.length && arr[arr.length - 1].stage === st.stage) arr[arr.length - 1] = st
                  else arr.push(st)
                  return { ...prev, steps: arr }
                })
              } else if (ev === 'thinking') {
                const delta = String(evData.delta || '')
                if (delta) setLiveLog((prev) => (prev ? { ...prev, thoughtText: prev.thoughtText + delta } : prev))
              } else if (ev === 'artifact') {
                setSimArtifact(evData as unknown as SandboxArtifact)
                setActiveTab('sim')
                notify('技能 interactive-sim-builder 已实时编译并通过沙箱校验')
              } else if (ev === 'error') {
                setError(String(evData.message || '生成失败'))
              }
            },
          },
        )
      } else {
        const { data } = await api.post<SandboxArtifact>(
          '/api/skills/video/generate',
          { problem_text: text, subject: subKey, image_data_url: img || undefined },
          { timeout: 180000, signal: ctrl.signal },
        )
        setVideoArtifact(data)
        setActiveTab('video')
        notify('技能 explainer-video-director 已生成分镜视频与 Manim 脚本')
      }
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') {
        setError(errorMessage(e))
      }
    } finally {
      abortRef.current = null
      setBusyMode('idle')
      setLiveLog((prev) => (prev ? { ...prev, running: false } : null))
    }
  }

  async function launchFullLesson() {
    const text = prompt.trim()
    if (text.length < 2 && !pastedImg) {
      navigate('/learn')
      return
    }
    try {
      const { data } = await api.post<{ id: number }>(
        '/api/harness/sessions',
        {
          topic: text,
          subject: subKey,
          mode: 'teach',
          defer_run: true,
          image_data_url: pastedImg || undefined,
        },
        { timeout: 30000 },
      )
      navigate('/learn/' + data.id)
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  return (
    <div className="stack max-w-4xl mx-auto py-4">
      {/* Claude Editorial Header — quiet serif title, zero admin badges */}
      <header className="row justify-between flex-wrap gap-3">
        <div>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontWeight: 500, fontSize: '28px' }}>
            仿真与视频工坊 · {meta.name}
          </h1>
          <p className="muted text-xs mt-1">
            粘贴任意数理化题目或截图，由大模型现场编写可交互仿真画板或分镜讲解视频。
          </p>
        </div>
        <div className="subjects">
          {(['physics', 'math', 'chemistry'] as SubjectKey[]).map((k) => (
            <Link
              key={k}
              to={'/subjects/' + k}
              className="px-3 py-1 rounded-md text-xs font-medium"
              style={
                k === subKey
                  ? { background: 'var(--surface)', color: 'var(--ink)', boxShadow: '0 1px 2px rgba(0,0,0,0.06)' }
                  : { color: 'var(--muted)' }
              }
            >
              {subMeta[k].name}
            </Link>
          ))}
        </div>
      </header>

      {/* Single focused prompt composer (supports Ctrl+V screenshot paste & drag-drop) */}
      <section
        className="card p-4 stack"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void attachFile(getDroppedImageFile(e))
        }}
      >
        {pastedImg && (
          <div className="flex items-center gap-3 pb-2 border-b border-[var(--line)]">
            <div className="relative inline-block">
              <img
                src={pastedImg}
                alt="已粘贴的题目截图"
                className="h-20 max-w-[200px] object-cover rounded-lg border border-[var(--line)]"
              />
              <button
                type="button"
                onClick={() => setPastedImg(null)}
                aria-label="移除图片"
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900 text-white grid place-items-center border border-white/20"
              >
                <X size={11} />
              </button>
            </div>
            <span className="muted text-xs leading-5">
              已粘贴题目图片！点击下方按钮，Skill 将直接识图读取题干与受力/函数图示并现场编写动态交互仿真。
            </span>
          </div>
        )}
        <textarea
          className="field w-full text-sm leading-6"
          rows={4}
          value={prompt}
          disabled={busyMode !== 'idle'}
          onChange={(e) => setPrompt(e.target.value)}
          onPaste={(e) => {
            const f = getPastedImageFile(e)
            if (f) {
              e.preventDefault()
              void attachFile(f)
            }
          }}
          placeholder={meta.placeholder + '（也可直接 Ctrl+V 粘贴题目截图）'}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void attachFile(e.target.files?.[0] || null)
            e.target.value = ''
          }}
        />

        <div className="row justify-between flex-wrap gap-2">
          <div className="row flex-wrap gap-2">
            <button
              type="button"
              className="btn text-xs"
              disabled={busyMode !== 'idle'}
              onClick={() => fileRef.current?.click()}
              title="上传图片或直接 Ctrl+V 粘贴截图"
            >
              <ImagePlus size={14} />
              贴图/上传题目
            </button>

            <button
              type="button"
              className="btn primary"
              disabled={busyMode !== 'idle' || (prompt.trim().length < 2 && !pastedImg)}
              onClick={() => void runSkill('sim')}
            >
              <Sparkles size={15} />
              {busyMode === 'sim' ? 'Skill 识图编写与校验中…' : '实时生成交互仿真'}
            </button>

            <button
              type="button"
              className="btn"
              disabled={busyMode !== 'idle' || (prompt.trim().length < 2 && !pastedImg)}
              onClick={() => void runSkill('video')}
            >
              <Video size={15} />
              {busyMode === 'video' ? '导演分镜与 Manim 校验中…' : '生成分镜讲解视频 + Manim'}
            </button>

            <button
              type="button"
              className="btn ghost text-xs"
              disabled={busyMode !== 'idle' || (prompt.trim().length < 2 && !pastedImg)}
              onClick={() => void launchFullLesson()}
            >
              带本题进入递进讲堂
              <ArrowRight size={13} />
            </button>
            {busyMode !== 'idle' && (
              <button type="button" className="btn text-xs !border-rose-500/40 !text-rose-500" onClick={stopRun}>
                <Square size={12} fill="currentColor" />
                停止生成
              </button>
            )}
          </div>
          <ModelSwitcher align="up" compact />
        </div>

        {liveLog && (
          <ThinkingPanel
            log={liveLog}
            onStop={busyMode !== 'idle' ? stopRun : undefined}
            defaultOpen={busyMode !== 'idle'}
          />
        )}

        {/* Quick authentic problem starters */}
        <div className="row flex-wrap gap-2 pt-2 border-t border-[var(--line)]">
          <span className="muted text-xs">直接试一道真题场景：</span>
          {meta.examples.map((ex) => (
            <button
              key={ex.label}
              type="button"
              disabled={busyMode !== 'idle'}
              className="badge hover:border-sky-400 cursor-pointer transition"
              onClick={() => void runSkill('sim', ex.prompt)}
            >
              {ex.label}
            </button>
          ))}
        </div>

        {error && <ErrorNotice error={error} />}
      </section>

      {/* Output tabs (Interactive Sim vs Explainer Video) */}
      {(simArtifact || videoArtifact) && (
        <section className="stack">
          <div className="row justify-between flex-wrap gap-2">
            <div className="subjects">
              {simArtifact && (
                <button
                  type="button"
                  aria-pressed={activeTab === 'sim'}
                  onClick={() => setActiveTab('sim')}
                >
                  <Sparkles size={13} className="inline mr-1" />
                  实时交互仿真 (`interactive-sim-builder`)
                </button>
              )}
              {videoArtifact && (
                <button
                  type="button"
                  aria-pressed={activeTab === 'video'}
                  onClick={() => setActiveTab('video')}
                >
                  <Film size={13} className="inline mr-1" />
                  分镜讲解视频 (`explainer-video-director`)
                </button>
              )}
            </div>
            {simArtifact && !videoArtifact && (
              <button
                type="button"
                className="btn text-xs"
                disabled={busyMode !== 'idle'}
                onClick={() => void runSkill('video')}
              >
                <Video size={13} />
                顺便生成本题分镜讲解视频
              </button>
            )}
          </div>

          {activeTab === 'sim' && simArtifact && (
            <SandboxArtifactFrame artifact={simArtifact} problemText={prompt} allowRefine />
          )}
          {activeTab === 'video' && videoArtifact && (
            <SandboxArtifactFrame artifact={videoArtifact} problemText={prompt} allowRefine={false} />
          )}
        </section>
      )}

      {/* Quiet footer link to inspect loaded Agent Skills (hidden by default so student stays focused) */}
      <section className="pt-1">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-xs muted hover:text-[var(--ink)]"
          onClick={() => setSkillsOpen((v) => !v)}
        >
          <Layers size={13} />
          <span>查看底层已挂载的 {loadedSkills.data?.count ?? 4} 个专业技能（SKILL.md）</span>
          {skillsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>

        {skillsOpen && loadedSkills.data && (
          <div className="grid md:grid-cols-2 gap-3 mt-3">
            {loadedSkills.data.skills.map((sk) => (
              <div key={sk.name} className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] stack gap-1.5">
                <div className="row justify-between">
                  <strong className="text-xs font-mono text-[var(--primary)]">{sk.name}</strong>
                  <span className="muted text-[11px]">{sk.skill_file}</span>
                </div>
                <div className="text-xs font-medium">{sk.title}</div>
                <div className="text-[11px] muted flex items-center gap-1.5 flex-wrap">
                  <Wrench size={11} />
                  <span>校验门禁：{sk.verifier}</span>
                </div>
                {sk.inspired_by.length > 0 && (
                  <div className="text-[11px] muted">参考架构：{sk.inspired_by.join(' · ')}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
