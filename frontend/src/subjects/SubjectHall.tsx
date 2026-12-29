import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, ChevronDown, ImagePlus, Activity, Square, Video, X } from 'lucide-react'
import { api, errorMessage } from '../api'
import ChemistryScene, { type ChemistrySceneSpec, type ChemistryVerificationBadge } from '../ChemistryScene'
import PhysicsScene, { type PhysicsSceneSpec, type PhysicsVerificationBadge } from '../PhysicsScene'
import StemScene, { type StemSceneSpec, type StemVerificationBadge } from '../StemScene'
import { FolioFigure } from '../design/FolioFigure'
import { SegmentedControl, TactileButton } from '../design'
import { getDroppedImageFile, getPastedImageFile, readImageFileAsDataUrl } from '../imagePaste'
import ModelSwitcher from '../ModelSwitcher'
import SandboxArtifactFrame, { type SandboxArtifact } from '../SandboxArtifactFrame'
import { postSSE } from '../sseClient'
import { ErrorNotice, MathText, useWorkspace } from '../ui'

type SubjectKey = 'math' | 'physics' | 'chemistry'
type Task = 'sim' | 'video' | 'lesson'
type Output = { artifact: SandboxArtifact; question: string }

// Snapshots from the three project verifiers. Students can adjust them before any network request.
const physics: PhysicsSceneSpec = {
  kind: 'rk4_physics_lab',
  model_kind: 'charged_particle_em',
  title: '带电粒子在组合场中的偏转',
  subtitle: '正电荷水平入射，向上为电场正方向。观察分界线两侧的轨迹。',
  params: [
    { name: 'v0', label: '初速度', unit: 'm/s', value: 4, min: 1, max: 12, step: 0.1 },
    { name: 'q_over_m', label: '比荷', unit: 'C/kg', value: 1.5, min: 0.2, max: 5, step: 0.1 },
    { name: 'E', label: '电场强度', unit: 'N/C', value: 2, min: -6, max: 6, step: 0.1 },
    { name: 'B', label: '磁感应强度', unit: 'T', value: 1.2, min: 0.2, max: 4, step: 0.1 },
    { name: 'x_split', label: '分界位置', unit: 'm', value: 3, min: 1, max: 6, step: 0.1 },
  ],
  poe_prompt: '保持入射条件不变，磁感应强度加倍，回旋半径和速率怎样变化？',
  verification: {
    level: 'L3',
    verified: true,
    scope_notice: '在理想匀强场中，对照电场做功、磁场中的速率与回旋半径。',
    metrics: {
      radius_m: 2.5496610764841416,
      exit_speed_ms: 4.589389937671455,
      accel_ms2: null,
      conservation_residual: 1.54822916642514e-14,
      flight_time_s: 3,
      max_speed_ms: 4.589389937671459,
      heat_j: null,
    },
    checks: [
      { name: '参数与量纲', passed: true, detail: '比荷 × 电场强度为 m/s²，比荷 × 磁感应强度为 s⁻¹' },
      { name: '电场出口速度', passed: true, detail: '4.58939 m/s' },
      { name: '电场动能定理', passed: true, detail: '残差 1.73e-15' },
      { name: '回旋半径', passed: true, detail: 'R = 2.54966 m，相对偏差 1.67e-14' },
      { name: '洛伦兹力速率守恒', passed: true, detail: '最大相对残差 1.55e-14' },
    ],
    error: null,
    label: '物理守恒与轨迹已校验',
  },
}

const math: StemSceneSpec = {
  kind: 'mafs_function_lab',
  title: '含参三次函数的极值与零点',
  subtitle: '沿 $f(x)=x^3-3ax+1$ 拖动点 $P$，观察切线斜率与函数增减的关系。',
  expression_latex: '- 3 a x + x^{3} + 1',
  domain: [-3, 3],
  range: [-5, 5],
  params: [{ name: 'a', value: 1, min: -3, max: 3, step: 0.05 }],
  functions: [{ expr: 'x^3 - 3*a*x + 1', label: 'f(x)' }],
  initial_x: 0.75,
  poe_prompt: '改变 a，观察曲线与 x 轴的交点个数。切线水平时，函数一定有极值吗？',
  verification: {
    level: 'L2',
    scope_notice: '仅校验公式求导与指定区间数值极值/零点，不含题意建模正确性',
    expression_latex: '- 3 a x + x^{3} + 1',
    derivative_expr: '-3*a + 3*x**2',
    derivative_latex: '- 3 a + 3 x^{2}',
    critical_points: [{ x: -1, y: 3, kind: 'local_max' }, { x: 1, y: -1, kind: 'local_min' }],
    zeros: [-1.8793852415718169, 0.34729635533386066, 1.5320888862379562],
    checks: [
      { name: '求导', passed: true, detail: 'f′(x) = 3x² − 3a' },
      { name: '零点与驻点', passed: true, detail: '已采样 800 个点并检查零点与驻点' },
    ],
    verified: true,
    error: null,
    label: '符号与数值演算已校验',
  },
}

const chemistry: ChemistrySceneSpec = {
  kind: 'chemistry_lab',
  model_kind: 'molecule_3d',
  molecule: {
    id: 'CH4',
    name: '甲烷',
    formula: 'CH4',
    geometry: '正四面体',
    hybridization: 'sp³',
    polarity: '非极性',
    bond_angle_deg: 109.5,
    atoms: [
      { el: 'C', x: 0, y: 0, z: 0 },
      { el: 'H', x: 0.6293117934166922, y: 0.6293117934166922, z: 0.6293117934166922 },
      { el: 'H', x: 0.6293117934166922, y: -0.6293117934166922, z: -0.6293117934166922 },
      { el: 'H', x: -0.6293117934166922, y: 0.6293117934166922, z: -0.6293117934166922 },
      { el: 'H', x: -0.6293117934166922, y: -0.6293117934166922, z: 0.6293117934166922 },
    ],
    bonds: [{ a: 0, b: 1, order: 1 }, { a: 0, b: 2, order: 1 }, { a: 0, b: 3, order: 1 }, { a: 0, b: 4, order: 1 }],
    catalog: [
      { id: 'CH4', name: '甲烷', formula: 'CH4' },
      { id: 'H2O', name: '水', formula: 'H2O' },
      { id: 'NH3', name: '氨气', formula: 'NH3' },
      { id: 'CO2', name: '二氧化碳', formula: 'CO2' },
      { id: 'C2H4', name: '乙烯', formula: 'C2H4' },
      { id: 'C6H6', name: '苯', formula: 'C6H6' },
      { id: 'C2H5OH', name: '乙醇', formula: 'C2H5OH' },
    ],
  },
  params: [],
  title: '分子构型与键角',
  subtitle: '拖动甲烷分子观察正四面体构型，点选两个原子测键长、三个原子测键角。',
  poe_prompt: '依次点选氢、碳、氢，测出甲烷的键角。换成水分子，键角如何变化？',
  verification: {
    level: 'L3',
    verified: true,
    scope_notice: '根据理想分子构型的三维坐标，核对键长和键角。',
    metrics: {
      kp: null,
      conversion_pct: null,
      eq_n2: null,
      eq_h2: null,
      eq_nh3: null,
      mass_action_residual: null,
      bond_angle_deg: 109.47122063449069,
      geometry: '正四面体',
      hybridization: 'sp³',
      polarity: '非极性',
      atom_residual: 0,
    },
    checks: [
      { name: '分子式', passed: true, detail: 'CH4' },
      { name: '三维键长', passed: true, detail: '1.090、1.090、1.090、1.090 Å' },
      { name: '特征键角', passed: true, detail: '109.471°' },
    ],
    error: null,
    label: '分子构型与键角已验算',
  },
}

const presets = { physics, math, chemistry }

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
    placeholder: '输入函数、已知条件和要求解的问题，也可以粘贴题图。',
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
    placeholder: '写下运动条件、已知量和问题，也可以粘贴题图。',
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
    placeholder: '输入反应条件或分子结构问题，也可以粘贴题图。',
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


function Instrument({ subject }: { subject: SubjectKey }) {
  if (subject === 'physics') {
    return (
      <PhysicsScene
        embedded
        scene={physics}
        onVerifyPhysics={async (model_kind, params) =>
          (await api.post<PhysicsVerificationBadge>('/api/harness/verify-physics', { model_kind, params })).data
        }
      />
    )
  }
  if (subject === 'math') {
    return (
      <StemScene
        embedded
        scene={math}
        onVerifyMath={async (expr, params) =>
          (await api.post<StemVerificationBadge>('/api/harness/verify-math', { expr, params, domain: math.domain })).data
        }
      />
    )
  }
  return (
    <ChemistryScene
      embedded
      scene={chemistry}
      onVerifyChemistry={async (model_kind, payload) =>
        (await api.post<ChemistryVerificationBadge>('/api/harness/verify-chemistry', { model_kind, ...payload })).data
      }
    />
  )
}

export default function SubjectHall() {
  const { subject = '' } = useParams()
  if (!Object.hasOwn(subMeta, subject)) return <Navigate replace to="/subjects/physics" />
  return <Laboratory key={subject} subject={subject as SubjectKey} />
}

function Laboratory({ subject }: { subject: SubjectKey }) {
  const navigate = useNavigate()
  const { notify } = useWorkspace()
  const meta = subMeta[subject]
  const preset = presets[subject]
  const [open, setOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [image, setImage] = useState('')
  const [reading, setReading] = useState(false)
  const [task, setTask] = useState<Task>()
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [outputs, setOutputs] = useState<Partial<Record<'sim' | 'video', Output>>>({})
  const [tab, setTab] = useState<'preset' | 'sim' | 'video'>('preset')
  const fileRef = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController>()
  const busy = !!task || reading
  const canRun = !busy && (prompt.trim().length >= 2 || !!image)
  const output = tab === 'preset' ? undefined : outputs[tab]

  useEffect(() => () => request.current?.abort(), [])

  async function attachFile(file: File | null) {
    if (!file || busy) return
    setOpen(true)
    setReading(true)
    setError('')
    try {
      setImage(await readImageFileAsDataUrl(file))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setReading(false)
    }
  }

  function stop() {
    request.current?.abort()
    request.current = undefined
    setTask(undefined)
    setProgress('')
  }

  async function run(kind: Task) {
    const text = prompt.trim()
    const screenshot = image || undefined
    if (busy || request.current || (text.length < 2 && !screenshot)) return
    if (kind === 'lesson' && text.length > 2000) {
      setError('讲堂题干最多可带入 2000 字，请精简文字或上传题图。')
      return
    }
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    const body = { problem_text: text, subject, image_data_url: screenshot }
    setTask(kind)
    setError('')
    setProgress(kind === 'sim' ? '正在读题，整理实验条件…' : kind === 'video' ? '正在制作讲解动画…' : '正在打开讲堂…')
    try {
      if (kind === 'lesson') {
        const { data } = await api.post<{ id: number }>(
          '/api/harness/sessions',
          { topic: text, subject, mode: 'teach', defer_run: true, image_data_url: screenshot },
          { timeout: 30000, signal },
        )
        if (!signal.aborted) navigate('/learn/' + data.id)
        return
      }
      let artifact: SandboxArtifact | undefined
      let streamFailed = false
      if (kind === 'sim') {
        await postSSE('/api/skills/sim/stream', body, {
          signal,
          onEvent(event, data) {
            if (signal.aborted) return
            if (event === 'error') streamFailed = true
            if (event === 'artifact') artifact = data as unknown as SandboxArtifact
            if (event === 'status') {
              setProgress(/check|verify|valid/.test(String(data.stage))
                ? '正在检查实验结果…' : '正在绘制实验，安排可调条件…')
            }
          },
        })
      } else {
        artifact = (await api.post<SandboxArtifact>('/api/skills/video/generate', body, {
          timeout: 180000, signal,
        })).data
      }
      if (signal.aborted) return
      if (streamFailed || !artifact?.html) throw new Error()
      // Only the student-facing result belongs in the reading pane.
      const result = { artifact: { ...artifact, notes: undefined, trace: undefined }, question: text }
      setOutputs((prev) => ({ ...prev, [kind]: result }))
      setTab(kind)
      setOpen(false)
      notify(kind === 'sim' ? '交互实验已就绪' : '讲解动画已就绪')
    } catch {
      if (!signal.aborted) setError(kind === 'lesson'
        ? '暂时无法打开讲堂，请稍后再试。'
        : '这次未能完成演示。请检查题目条件、图片清晰度和模型设置后重试。')
    } finally {
      if (request.current === controller) {
        request.current = undefined
        setTask(undefined)
        setProgress('')
      }
    }
  }

  return (
    <div className="folio-lab mx-auto max-w-6xl min-w-0 space-y-4">
      <header className="row justify-between">
        <nav className="row text-[13px] muted" aria-label="面包屑">
          <Link to="/explore" className="hover:underline">探索</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">学科实验室</span>
        </nav>
        <SegmentedControl
          ariaLabel="切换实验学科"
          value={subject}
          onChange={(key) => navigate('/subjects/' + key)}
          options={[
            { value: 'physics', label: '物理' },
            { value: 'math', label: '数学' },
            { value: 'chemistry', label: '化学' },
          ]}
        />
      </header>
      <section
        className="border-b border-[var(--line-strong)] pb-3"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void attachFile(getDroppedImageFile(e))
        }}
        onPaste={(e) => {
          const file = getPastedImageFile(e)
          if (file) {
            e.preventDefault()
            void attachFile(file)
          }
        }}
      >
        <div className="folio-heading">
          <FolioFigure instrument={subject === 'chemistry' ? 'flask' : subject === 'physics' ? 'quadrant' : 'compass'} />
          <div className="flex-[1_1_17rem] min-w-0 [overflow-wrap:anywhere]">
            <h1 className="m-0"><MathText text={output?.artifact.title || preset.title} /></h1>
            <p className="mt-1 line-clamp-2 text-[13.5px] text-[var(--ink-2)] [overflow-wrap:anywhere]">
              <MathText text={output ? output.question || '根据上传的题图制作' : preset.subtitle} />
            </p>
          </div>
          <TactileButton
            variant="outline"
            size="sm"
            aria-expanded={open}
            aria-controls="lab-question"
            onClick={() => setOpen(!open)}
            iconRight={<ChevronDown size={14} className={open ? 'rotate-180' : ''} />}
          >
            {open ? '收起题目' : '换成我的题目'}
          </TactileButton>
        </div>
        <div id="lab-question" hidden={!open} className="space-y-3 pt-3">
          <div className="flex gap-3">
            {image && (
              <div className="relative">
                <img src={image} alt="已附题图" className="h-20 w-24 object-contain rounded-md border border-[var(--line)]" />
                <button className="icon-btn absolute top-0 right-0 bg-[var(--surface)]" disabled={busy}
                  onClick={() => setImage('')} aria-label="移除题图"><X size={13} /></button>
              </div>
            )}
            <textarea
              className="field min-w-0 flex-1 text-sm"
              aria-label={meta.name + '题目'}
              rows={3}
              maxLength={4000}
              value={prompt}
              disabled={busy}
              onChange={(e) => { setPrompt(e.target.value); setError('') }}
              placeholder={meta.placeholder}
            />
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => {
            void attachFile(e.target.files?.[0] || null)
            e.target.value = ''
          }} />
          <div className="row !gap-2">
            <TactileButton variant="outline" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}
              iconLeft={<ImagePlus size={14} />}>{reading ? '读取中…' : '上传题图'}</TactileButton>
            <TactileButton size="sm" variant="primary" disabled={!canRun} onClick={() => void run('sim')}
              iconLeft={<Activity size={14} />}>生成实时仿真</TactileButton>
            <TactileButton size="sm" variant="outline" disabled={!canRun} onClick={() => void run('video')}
              iconLeft={<Video size={14} />}>生成讲解动画</TactileButton>
            <TactileButton size="sm" variant="ghost" disabled={!canRun} onClick={() => void run('lesson')}
              iconRight={<ArrowRight size={14} />}>进入课堂</TactileButton>
            {open && <div className="ml-auto"><ModelSwitcher align="down" compact /></div>}
          </div>
          <div className="row text-caption muted">
            <span>{prompt.trim() ? "追加例题" : "填入例题"}</span>
            {meta.examples.map((ex) => (
              <button key={ex.label} disabled={busy} className="link text-caption" onClick={() => {
                const next = [prompt.trimEnd(), ex.prompt].filter(Boolean).join('\n')
                if (next.length > 4000) { setError('追加后超过 4000 字，请先精简题目。'); return }
                setPrompt(next)
                setError('')
                document.querySelector<HTMLTextAreaElement>('#lab-question textarea')?.focus()
              }}>
                {ex.label}
              </button>
            ))}
          </div>
        </div>
        {task && (
          <div className="row mt-2 text-sm" role="status">
            {progress}
            <button className="link text-caption" onClick={stop}><Square size={12} />停止</button>
          </div>
        )}
        <ErrorNotice error={error} />
        {error && !busy && <button className="link text-sm" onClick={()=>setOpen(true)}>检查题目和模型设置</button>}
      </section>

      {(outputs.sim || outputs.video) && (
        <SegmentedControl
          ariaLabel="切换实验内容"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'preset', label: '原实验' },
            ...(outputs.sim ? [{ value: 'sim' as const, label: '我的仿真' }] : []),
            ...(outputs.video ? [{ value: 'video' as const, label: '讲解动画' }] : []),
          ]}
        />
      )}
      {output ? (
        <SandboxArtifactFrame key={tab} embedded artifact={output.artifact} problemText={output.question} allowRefine={tab === 'sim'} />
      ) : (
        <Instrument subject={subject} />
      )}
    </div>
  )
}
