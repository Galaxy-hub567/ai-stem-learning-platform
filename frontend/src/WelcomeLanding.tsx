import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Cloud,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  GraduationCap,
  HardDrive,
  LampDesk,
  LogIn,
  MonitorDown,
  Orbit,
  Package,
  Server,
  ShieldCheck,
  Sigma,
  Sparkles,
  Sun,
} from 'lucide-react'
import {
  api,
  errorMessage,
  getActiveBaseUrl,
  type ServerHealthInfo,
} from './api'
import BrandMark from './BrandMark'
import {
  SearchCombobox,
  SpatialModal,
  useTactileFeedback,
  type SearchComboboxOption,
} from './design'
import type { ProvinceOut, UserOut } from './types'
import './welcome.css'

type SpecimenId = 'math' | 'physics' | 'chemistry'

interface SpecimenMeta {
  id: SpecimenId
  code: string
  subject: string
  shortTitle: string
  topic: string
  accent: 'math' | 'physics' | 'chemistry'
}

const SPECIMENS: readonly SpecimenMeta[] = [
  {
    id: 'math',
    code: '01',
    subject: '数学',
    shortTitle: '导数含参单调性',
    topic: '选必二 · 导数与极值',
    accent: 'math',
  },
  {
    id: 'physics',
    code: '02',
    subject: '物理',
    shortTitle: '斜抛与矢量分解',
    topic: '必修二 · 抛体运动',
    accent: 'physics',
  },
  {
    id: 'chemistry',
    code: '03',
    subject: '化学',
    shortTitle: '合成氨平衡移动',
    topic: '选必一 · 化学平衡',
    accent: 'chemistry',
  },
] as const

const CAPABILITIES = [
  {
    code: '01',
    title: '考纲与课本对齐',
    detail: '31 省考区与教材版本自动匹配，支持整本 PDF 课本与试卷导入拆题。',
  },
  {
    code: '02',
    title: '笔记与错题闭环',
    detail: '答疑推导沉淀为结构化笔记，结合错题重做与间隔记忆安排每日复习。',
  },
  {
    code: '03',
    title: '本机与云端自选',
    detail: '数据按账号独立保存，可本机离线使用，也可随时接入班级云服务器。',
  },
] as const

const GRADES = ['高一', '高二', '高三'] as const

const FALLBACK_PROVINCES: ProvinceOut[] = [
  {
    code: 'ALL',
    name: '全国通用（新课标）',
    exam_region: '全国通用',
    exam_mode: '新高考通用',
    textbook_version: '人教A版 / 人教版',
    math_style: '',
    physics_style: '',
    chemistry_style: '',
    high_freq_topics: {},
  },
  {
    code: 'GD',
    name: '广东省',
    exam_region: '新高考I卷',
    exam_mode: '3+1+2',
    textbook_version: '人教A版 / 粤教版',
    math_style: '',
    physics_style: '',
    chemistry_style: '',
    high_freq_topics: {},
  },
  {
    code: 'ZJ',
    name: '浙江省',
    exam_region: '新高考I卷',
    exam_mode: '3+3',
    textbook_version: '人教A版 / 苏教版',
    math_style: '',
    physics_style: '',
    chemistry_style: '',
    high_freq_topics: {},
  },
  {
    code: 'BJ',
    name: '北京市',
    exam_region: '自主命题',
    exam_mode: '3+3',
    textbook_version: '人教B版 / 人教版',
    math_style: '',
    physics_style: '',
    chemistry_style: '',
    high_freq_topics: {},
  },
]

interface DownloadAsset {
  filename: string
  url: string
  size_bytes: number
  kind: 'installer' | 'portable' | string
  platform: string
  version: string
}

function formatDownloadSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function formatProvinceSummary(p: ProvinceOut): string {
  const parts = [p.name]
  if (p.exam_region && !p.name.includes(p.exam_region)) parts.push(p.exam_region)
  if (p.exam_mode) parts.push(p.exam_mode)
  return parts.join(' · ')
}

/* ============================================================================
   Interactive High-School STEM Specimen Stage (Pure SVG + React State)
   Zero third-party chart/KaTeX imports; keeps entry JS bundle lean.
   ============================================================================ */

function MathDerivativeSpecimen({
  paramA,
  onChangeA,
}: {
  paramA: number
  onChangeA: (next: number) => void
}) {
  const sliderId = useId()
  const W = 520
  const H = 224
  const padL = 42
  const padR = 20
  const padT = 18
  const padB = 30
  const xMin = -2.4
  const xMax = 2.4
  const yMin = -4.6
  const yMax = 6.6

  const toX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * (W - padL - padR)
  const toY = (y: number) => padT + ((yMax - y) / (yMax - yMin)) * (H - padT - padB)

  const curvePath = useMemo(() => {
    const pts: string[] = []
    const steps = 96
    for (let i = 0; i <= steps; i += 1) {
      const x = xMin + ((xMax - xMin) * i) / steps
      const y = x * x * x - 3 * paramA * x + 1
      const clampedY = Math.max(yMin - 0.8, Math.min(yMax + 0.8, y))
      pts.push(`${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toY(clampedY).toFixed(1)}`)
    }
    return pts.join(' ')
  }, [paramA])

  const r = Math.sqrt(paramA)
  const hasExtrema = paramA > 0.01
  const maxY = 1 + 2 * paramA * r
  const minY = 1 - 2 * paramA * r

  const xAxisY = toY(0)
  const yAxisX = toX(0)
  const presets = [
    { value: 0, label: 'a = 0（无极值）' },
    { value: 1, label: 'a = 1.0（标准）' },
    { value: 1.6, label: 'a = 1.6（拉开）' },
  ]

  return (
    <div className="orrery-specimen__body">
      <div className="orrery-specimen__formula-bar">
        <div className="orrery-specimen__equation" aria-label="函数与导数表达式">
          <span>
            <i>f</i>(<i>x</i>) = <i>x</i>³ − {paramA === 0 ? '0' : `${(3 * paramA).toFixed(1)}x`} + 1
          </span>
          <span className="orrery-specimen__eq-sep" aria-hidden="true">·</span>
          <span className="orrery-specimen__eq-sub">
            <i>f</i>′(<i>x</i>) = 3(<i>x</i>² − {paramA.toFixed(1)})
          </span>
        </div>
        <span className="orrery-specimen__badge is-math">
          {hasExtrema ? `两驻点 x = ±${r.toFixed(2)}` : 'f′(x) ≥ 0 恒增'}
        </span>
      </div>

      <div className="orrery-specimen__canvas">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="orrery-specimen__svg"
          role="img"
          aria-label={`三次函数 f(x) = x³ − ${(3 * paramA).toFixed(1)}x + 1 图像，当前参数 a 为 ${paramA.toFixed(1)}`}
        >
          {/* Decreasing interval subtle wash when a > 0 */}
          {hasExtrema && (
            <rect
              x={toX(-r)}
              y={padT}
              width={toX(r) - toX(-r)}
              height={H - padT - padB}
              className="orrery-svg-wash-vermilion"
            />
          )}

          {/* Subtle archival grid */}
          {[-2, -1, 1, 2].map((gx) => (
            <line
              key={`gx-${gx}`}
              x1={toX(gx)}
              y1={padT}
              x2={toX(gx)}
              y2={H - padB}
              className="orrery-svg-grid"
            />
          ))}
          {[-2, 2, 4].map((gy) => (
            <line
              key={`gy-${gy}`}
              x1={padL}
              y1={toY(gy)}
              x2={W - padR}
              y2={toY(gy)}
              className="orrery-svg-grid"
            />
          ))}

          {/* Axes */}
          <line x1={padL} y1={xAxisY} x2={W - padR} y2={xAxisY} className="orrery-svg-axis" />
          <line x1={yAxisX} y1={padT} x2={yAxisX} y2={H - padB} className="orrery-svg-axis" />

          {/* Axis ticks */}
          {[-2, -1, 1, 2].map((tx) => (
            <text
              key={`tx-${tx}`}
              x={toX(tx)}
              y={H - 10}
              textAnchor="middle"
              className="orrery-svg-tick"
            >
              {tx}
            </text>
          ))}
          <text x={W - padR + 2} y={xAxisY + 4} className="orrery-svg-axis-label">
            x
          </text>
          <text x={yAxisX + 6} y={padT + 9} className="orrery-svg-axis-label">
            y
          </text>

          {/* Clip curve cleanly inside plot frame */}
          <defs>
            <clipPath id="welcome-math-clip">
              <rect x={padL} y={padT} width={W - padL - padR} height={H - padT - padB} />
            </clipPath>
          </defs>

          <path d={curvePath} clipPath="url(#welcome-math-clip)" className="orrery-svg-curve-math" />

          {/* Extrema markers & horizontal tangent lines */}
          {hasExtrema ? (
            <>
              <line
                x1={toX(-r)}
                y1={toY(maxY)}
                x2={toX(-r)}
                y2={xAxisY}
                className="orrery-svg-guide"
              />
              <line
                x1={toX(-r) - 22}
                y1={toY(maxY)}
                x2={toX(-r) + 22}
                y2={toY(maxY)}
                className="orrery-svg-tangent"
              />
              <circle cx={toX(-r)} cy={toY(maxY)} r={5} className="orrery-svg-dot-accent" />
              <text
                x={Math.max(padL + 4, toX(-r) - 8)}
                y={Math.max(padT + 13, toY(maxY) - 10)}
                textAnchor="end"
                className="orrery-svg-callout"
              >
                极大 {maxY.toFixed(1)}
              </text>

              <line
                x1={toX(r)}
                y1={toY(minY)}
                x2={toX(r)}
                y2={xAxisY}
                className="orrery-svg-guide"
              />
              <line
                x1={toX(r) - 22}
                y1={toY(minY)}
                x2={toX(r) + 22}
                y2={toY(minY)}
                className="orrery-svg-tangent"
              />
              <circle cx={toX(r)} cy={toY(minY)} r={5} className="orrery-svg-dot-math" />
              <text
                x={Math.min(W - padR - 4, toX(r) + 8)}
                y={Math.min(H - padB - 6, toY(minY) + 16)}
                textAnchor="start"
                className="orrery-svg-callout"
              >
                极小 {minY.toFixed(1)}
              </text>

              <text
                x={yAxisX}
                y={H - padB - 9}
                textAnchor="middle"
                className="orrery-svg-zone-label"
              >
                递减区间 (−{r.toFixed(2)}, {r.toFixed(2)})
              </text>
            </>
          ) : (
            <>
              <line
                x1={toX(0) - 28}
                y1={toY(1)}
                x2={toX(0) + 28}
                y2={toY(1)}
                className="orrery-svg-tangent"
              />
              <circle cx={toX(0)} cy={toY(1)} r={5} className="orrery-svg-dot-accent" />
              <text x={toX(0) + 10} y={toY(1) - 8} className="orrery-svg-callout">
                拐点 (0, 1) · 切线斜率为 0
              </text>
            </>
          )}
        </svg>
      </div>

      <div className="orrery-specimen__control">
        <div className="orrery-specimen__control-head">
          <label htmlFor={sliderId} className="orrery-specimen__control-label">
            调节参数 <i>a</i>（观察驻点分裂与极值变化）
          </label>
          <span className="orrery-specimen__control-val">a = {paramA.toFixed(1)}</span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={0}
          max={1.8}
          step={0.1}
          value={paramA}
          onChange={(e) => onChangeA(Number(e.target.value))}
          className="orrery-specimen__range is-math"
          aria-valuetext={`参数 a 等于 ${paramA.toFixed(1)}`}
        />
        <div className="orrery-specimen__presets" role="group" aria-label="数学参数快捷预设">
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              className={
                'orrery-specimen__preset' + (Math.abs(paramA - p.value) < 0.01 ? ' is-active' : '')
              }
              aria-pressed={Math.abs(paramA - p.value) < 0.01}
              onClick={() => onChangeA(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <ol className="orrery-specimen__steps">
        <li>
          <span className="orrery-specimen__step-tag">拆解</span>
          <span>
            求导得 <i>f</i>′(<i>x</i>) = 3(<i>x</i>² − <i>a</i>)，按 <i>a</i> ≤ 0 与 <i>a</i> &gt; 0 分类讨论零点。
          </span>
        </li>
        <li>
          <span className="orrery-specimen__step-tag">结论</span>
          <span>
            {hasExtrema
              ? `在 (−${r.toFixed(2)}, ${r.toFixed(2)}) 内单调递减，极大值 ${maxY.toFixed(2)}，极小值 ${minY.toFixed(2)}。`
              : '此时 f′(x) = 3x² ≥ 0 恒成立，函数在 R 上单调递增，驻点 x = 0 并非极值点。'}
          </span>
        </li>
      </ol>
    </div>
  )
}

function PhysicsProjectileSpecimen({
  angleDeg,
  onChangeAngle,
}: {
  angleDeg: number
  onChangeAngle: (next: number) => void
}) {
  const sliderId = useId()
  const W = 520
  const H = 224
  const padL = 42
  const padR = 24
  const padT = 18
  const padB = 30
  const v0 = 20
  const g = 10
  const xMax = 44
  const yMax = 21

  const toX = (x: number) => padL + (x / xMax) * (W - padL - padR)
  const toY = (y: number) => H - padB - (y / yMax) * (H - padT - padB)

  const rad = (angleDeg * Math.PI) / 180
  const vx = v0 * Math.cos(rad)
  const vy = v0 * Math.sin(rad)
  const flightT = (2 * vy) / g
  const maxH = (vy * vy) / (2 * g)
  const range = (v0 * v0 * Math.sin(2 * rad)) / g

  const buildArc = (deg: number) => {
    const r = (deg * Math.PI) / 180
    const ux = v0 * Math.cos(r)
    const uy = v0 * Math.sin(r)
    const totalT = (2 * uy) / g
    const pts: string[] = []
    for (let i = 0; i <= 64; i += 1) {
      const t = (totalT * i) / 64
      const x = ux * t
      const y = Math.max(0, uy * t - 0.5 * g * t * t)
      pts.push(`${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toY(y).toFixed(1)}`)
    }
    return pts.join(' ')
  }

  const refPath45 = useMemo(() => buildArc(45), [])
  const currentPath = useMemo(() => buildArc(angleDeg), [angleDeg])

  // Vector arrow from origin (scaled for legibility)
  const vecScale = 4.2
  const ox = toX(0)
  const oy = toY(0)
  const vxEndX = ox + vx * vecScale
  const vyEndY = oy - vy * vecScale

  const presets = [
    { value: 30, label: '30°（低平射）' },
    { value: 45, label: '45°（最大射程）' },
    { value: 60, label: '60°（互余同距）' },
  ]

  const isOptimal = angleDeg === 45
  const isComplementaryPair = angleDeg === 30 || angleDeg === 60

  return (
    <div className="orrery-specimen__body">
      <div className="orrery-specimen__formula-bar">
        <div className="orrery-specimen__equation" aria-label="斜抛公式与初速度">
          <span>
            <i>v</i>₀ = 20 m/s
          </span>
          <span className="orrery-specimen__eq-sep" aria-hidden="true">·</span>
          <span className="orrery-specimen__eq-sub">
            <i>v</i>ₓ = {vx.toFixed(1)} · <i>v</i>ᵧ = {vy.toFixed(1)} m/s
          </span>
        </div>
        <span className="orrery-specimen__badge is-physics">
          射程 R = {range.toFixed(1)} m
        </span>
      </div>

      <div className="orrery-specimen__canvas">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="orrery-specimen__svg"
          role="img"
          aria-label={`斜抛运动轨迹图，初速度 20 米每秒，抛射角 ${angleDeg} 度，最大高度 ${maxH.toFixed(1)} 米，水平射程 ${range.toFixed(1)} 米`}
        >
          {/* Reference grid */}
          {[10, 20, 30, 40].map((gx) => (
            <line
              key={`px-${gx}`}
              x1={toX(gx)}
              y1={padT}
              x2={toX(gx)}
              y2={H - padB}
              className="orrery-svg-grid"
            />
          ))}
          {[5, 10, 15].map((gy) => (
            <line
              key={`py-${gy}`}
              x1={padL}
              y1={toY(gy)}
              x2={W - padR}
              y2={toY(gy)}
              className="orrery-svg-grid"
            />
          ))}

          {/* Ground & vertical axis */}
          <line x1={padL} y1={oy} x2={W - padR} y2={oy} className="orrery-svg-axis" />
          <line x1={ox} y1={padT} x2={ox} y2={oy} className="orrery-svg-axis" />

          {[10, 20, 30, 40].map((tx) => (
            <text
              key={`ptx-${tx}`}
              x={toX(tx)}
              y={H - 10}
              textAnchor="middle"
              className="orrery-svg-tick"
            >
              {tx}m
            </text>
          ))}
          {[5, 10, 15].map((ty) => (
            <text
              key={`pty-${ty}`}
              x={padL - 8}
              y={toY(ty) + 3}
              textAnchor="end"
              className="orrery-svg-tick"
            >
              {ty}
            </text>
          ))}

          {/* 45 deg reference envelope */}
          {!isOptimal && <path d={refPath45} className="orrery-svg-ref-curve" />}

          {/* Velocity component guides at origin */}
          <line x1={ox} y1={oy} x2={vxEndX} y2={oy} className="orrery-svg-vec-sub" />
          <line x1={ox} y1={oy} x2={ox} y2={vyEndY} className="orrery-svg-vec-sub" />
          <line x1={ox} y1={oy} x2={vxEndX} y2={vyEndY} className="orrery-svg-vec-main" />

          {/* Main parabola */}
          <path d={currentPath} className="orrery-svg-curve-physics" />

          {/* Apex marker */}
          <line
            x1={toX(range / 2)}
            y1={toY(maxH)}
            x2={toX(range / 2)}
            y2={oy}
            className="orrery-svg-guide"
          />
          <circle cx={toX(range / 2)} cy={toY(maxH)} r={4.5} className="orrery-svg-dot-accent" />
          <text
            x={toX(range / 2)}
            y={Math.max(padT + 11, toY(maxH) - 9)}
            textAnchor="middle"
            className="orrery-svg-callout"
          >
            H = {maxH.toFixed(1)} m
          </text>

          {/* Landing marker */}
          <circle cx={toX(range)} cy={oy} r={4.5} className="orrery-svg-dot-physics" />
          <text
            x={Math.min(W - padR - 4, toX(range) - 10)}
            y={oy - 14}
            textAnchor="end"
            className="orrery-svg-callout"
          >
            落点 {range.toFixed(1)} m
          </text>
        </svg>
      </div>

      <div className="orrery-specimen__control">
        <div className="orrery-specimen__control-head">
          <label htmlFor={sliderId} className="orrery-specimen__control-label">
            调节抛射角 <i>θ</i>（对比虚线 45° 最大射程）
          </label>
          <span className="orrery-specimen__control-val">
            θ = {angleDeg}° · t = {flightT.toFixed(2)} s
          </span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={15}
          max={75}
          step={5}
          value={angleDeg}
          onChange={(e) => onChangeAngle(Number(e.target.value))}
          className="orrery-specimen__range is-physics"
          aria-valuetext={`抛射角 ${angleDeg} 度`}
        />
        <div className="orrery-specimen__presets" role="group" aria-label="物理抛射角快捷预设">
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              className={'orrery-specimen__preset' + (angleDeg === p.value ? ' is-active' : '')}
              aria-pressed={angleDeg === p.value}
              onClick={() => onChangeAngle(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <ol className="orrery-specimen__steps">
        <li>
          <span className="orrery-specimen__step-tag">分解</span>
          <span>
            水平匀速 <i>x</i> = <i>v</i>₀cos<i>θ</i>·<i>t</i>，竖直上抛 <i>H</i> = <i>v</i>ᵧ²/(2<i>g</i>) = {maxH.toFixed(1)} m。
          </span>
        </li>
        <li>
          <span className="orrery-specimen__step-tag">结论</span>
          <span>
            {isOptimal
              ? 'θ = 45° 时 sin(2θ) = 1，水平射程达到理论最大值 40.0 m（忽略空气阻力）。'
              : isComplementaryPair
                ? `30° 与 60° 互余，sin(2θ) 相等，因此水平射程同为 ${range.toFixed(1)} m，仅弹道高度不同。`
                : `当前射程 ${range.toFixed(1)} m；当抛射角趋近 45° 时，水平射程逐渐增大至 40.0 m。`}
          </span>
        </li>
      </ol>
    </div>
  )
}

function ChemistryEquilibriumSpecimen({
  pressureMpa,
  onChangePressure,
}: {
  pressureMpa: number
  onChangePressure: (next: number) => void
}) {
  const sliderId = useId()
  const W = 520
  const H = 224
  const padL = 44
  const padR = 24
  const padT = 18
  const padB = 30

  // Baseline equilibrium at P0 = 20 MPa; disturbance applied at t1
  const baseP = 20
  const ratio = pressureMpa / baseP
  const v0 = 0.44 // normalized rate [0..1]
  // Gas moles: reactants 4 (N2 + 3H2) vs products 2 (2NH3)
  const vFwdJump = Math.min(0.92, Math.max(0.14, v0 * Math.pow(ratio, 0.72)))
  const vRevJump = Math.min(0.84, Math.max(0.18, v0 * Math.pow(ratio, 0.38)))
  const vNewEq = (vFwdJump * 0.46 + vRevJump * 0.54)
  // Representative NH3 equilibrium mole fraction at ~450°C
  const nh3Pct = Math.min(44, Math.max(11, Math.round(14 + pressureMpa * 0.56)))

  const toX = (t: number) => padL + t * (W - padL - padR)
  const toY = (v: number) => H - padB - v * (H - padT - padB)

  const t1 = 0.34
  const t2 = 0.78

  const fwdPath = [
    `M${toX(0).toFixed(1)},${toY(v0).toFixed(1)}`,
    `L${toX(t1).toFixed(1)},${toY(v0).toFixed(1)}`,
    `M${toX(t1).toFixed(1)},${toY(vFwdJump).toFixed(1)}`,
    `Q${toX((t1 + t2) * 0.48).toFixed(1)},${toY((vFwdJump + vNewEq) * 0.48).toFixed(1)} ${toX(t2).toFixed(1)},${toY(vNewEq).toFixed(1)}`,
    `L${toX(1).toFixed(1)},${toY(vNewEq).toFixed(1)}`,
  ].join(' ')

  const revPath = [
    `M${toX(t1).toFixed(1)},${toY(vRevJump).toFixed(1)}`,
    `Q${toX((t1 + t2) * 0.48).toFixed(1)},${toY((vRevJump + vNewEq) * 0.52).toFixed(1)} ${toX(t2).toFixed(1)},${toY(vNewEq).toFixed(1)}`,
    `L${toX(1).toFixed(1)},${toY(vNewEq).toFixed(1)}`,
  ].join(' ')

  const shiftDir =
    pressureMpa > baseP ? 'forward' : pressureMpa < baseP ? 'reverse' : 'none'

  const presets = [
    { value: 10, label: '10 MPa（减压）' },
    { value: 20, label: '20 MPa（原平衡）' },
    { value: 40, label: '40 MPa（加压）' },
  ]

  return (
    <div className="orrery-specimen__body">
      <div className="orrery-specimen__formula-bar">
        <div className="orrery-specimen__equation" aria-label="合成氨可逆反应式">
          <span>N₂(g) + 3H₂(g) ⇌ 2NH₃(g)</span>
          <span className="orrery-specimen__eq-sep" aria-hidden="true">·</span>
          <span className="orrery-specimen__eq-sub">ΔH &lt; 0</span>
        </div>
        <span className="orrery-specimen__badge is-chemistry">
          {shiftDir === 'forward'
            ? '正向移动 →'
            : shiftDir === 'reverse'
              ? '← 逆向移动'
              : '保持原平衡'}
        </span>
      </div>

      <div className="orrery-specimen__canvas">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="orrery-specimen__svg"
          role="img"
          aria-label={`合成氨反应速率与时间图像，压强 ${pressureMpa} 兆帕，平衡${shiftDir === 'forward' ? '正向移动' : shiftDir === 'reverse' ? '逆向移动' : '不移动'}`}
        >
          {/* Reference grid */}
          {[0.25, 0.5, 0.75].map((gv) => (
            <line
              key={`cv-${gv}`}
              x1={padL}
              y1={toY(gv)}
              x2={W - padR}
              y2={toY(gv)}
              className="orrery-svg-grid"
            />
          ))}

          {/* Axes */}
          <line x1={padL} y1={H - padB} x2={W - padR} y2={H - padB} className="orrery-svg-axis" />
          <line x1={padL} y1={padT} x2={padL} y2={H - padB} className="orrery-svg-axis" />

          <text x={padL - 8} y={padT + 8} textAnchor="end" className="orrery-svg-axis-label">
            v
          </text>
          <text x={W - padR + 2} y={H - padB + 4} className="orrery-svg-axis-label">
            t
          </text>

          {/* t1 and t2 vertical guides */}
          <line x1={toX(t1)} y1={padT} x2={toX(t1)} y2={H - padB} className="orrery-svg-guide" />
          <line x1={toX(t2)} y1={padT} x2={toX(t2)} y2={H - padB} className="orrery-svg-guide" />
          <text x={toX(t1)} y={H - 10} textAnchor="middle" className="orrery-svg-tick">
            t₁（变条件）
          </text>
          <text x={toX(t2)} y={H - 10} textAnchor="middle" className="orrery-svg-tick">
            t₂（新平衡）
          </text>

          {/* Instantaneous vertical jump connector at t1 */}
          {shiftDir !== 'none' && (
            <line
              x1={toX(t1)}
              y1={toY(v0)}
              x2={toX(t1)}
              y2={toY(shiftDir === 'forward' ? vFwdJump : vFwdJump)}
              className="orrery-svg-jump"
            />
          )}

          {/* Curves */}
          <path d={revPath} className="orrery-svg-curve-rev" />
          <path d={fwdPath} className="orrery-svg-curve-chem" />

          {/* Initial equilibrium label */}
          <text x={toX(0.16)} y={toY(v0) - 9} textAnchor="middle" className="orrery-svg-callout">
            v(正) = v(逆)
          </text>

          {/* Jump endpoints */}
          <circle cx={toX(t1)} cy={toY(vFwdJump)} r={4.5} className="orrery-svg-dot-chem" />
          {shiftDir !== 'none' && (
            <>
              <circle cx={toX(t1)} cy={toY(vRevJump)} r={4} className="orrery-svg-dot-rev" />
              <text
                x={toX(t1) + 9}
                y={toY(vFwdJump) + (shiftDir === 'forward' ? -7 : 15)}
                className="orrery-svg-callout"
              >
                v′(正)
              </text>
              <text
                x={toX(t1) + 9}
                y={toY(vRevJump) + (shiftDir === 'forward' ? 14 : -7)}
                className="orrery-svg-callout-muted"
              >
                v′(逆)
              </text>
            </>
          )}

          <circle cx={toX(t2)} cy={toY(vNewEq)} r={4.5} className="orrery-svg-dot-accent" />
          <text
            x={toX(0.89)}
            y={toY(vNewEq) - 9}
            textAnchor="middle"
            className="orrery-svg-callout"
          >
            NH₃ ≈ {nh3Pct}%
          </text>
        </svg>
      </div>

      <div className="orrery-specimen__control">
        <div className="orrery-specimen__control-head">
          <label htmlFor={sliderId} className="orrery-specimen__control-label">
            调节体系压强 <i>P</i>（恒温，基准 20 MPa）
          </label>
          <span className="orrery-specimen__control-val">
            P = {pressureMpa} MPa · φ(NH₃) ≈ {nh3Pct}%
          </span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={10}
          max={50}
          step={5}
          value={pressureMpa}
          onChange={(e) => onChangePressure(Number(e.target.value))}
          className="orrery-specimen__range is-chemistry"
          aria-valuetext={`体系压强 ${pressureMpa} 兆帕`}
        />
        <div className="orrery-specimen__presets" role="group" aria-label="化学压强快捷预设">
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              className={
                'orrery-specimen__preset' + (pressureMpa === p.value ? ' is-active' : '')
              }
              aria-pressed={pressureMpa === p.value}
              onClick={() => onChangePressure(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <ol className="orrery-specimen__steps">
        <li>
          <span className="orrery-specimen__step-tag">判据</span>
          <span>
            气体分子数 4 → 2（正向体积缩小），加压时正反应速率增幅大于逆反应。
          </span>
        </li>
        <li>
          <span className="orrery-specimen__step-tag">结论</span>
          <span>
            {shiftDir === 'forward'
              ? `压强升至 ${pressureMpa} MPa，t₁ 处 v′(正) > v′(逆)，平衡右移，氨气平衡产率提高。`
              : shiftDir === 'reverse'
                ? `压强降至 ${pressureMpa} MPa，t₁ 处 v′(正) < v′(逆)，平衡左移，氨气体积分数降低。`
                : '保持 20 MPa 基准条件不变，正逆反应速率相等，平衡不发生移动。'}
          </span>
        </li>
      </ol>
    </div>
  )
}

export default function WelcomeLanding({
  provinces,
  isNightLamp,
  onToggleTheme,
  serverHealth,
  onOpenServerSettings,
  onAuthenticated,
}: {
  provinces: ProvinceOut[]
  isNightLamp: boolean
  onToggleTheme: () => void
  serverHealth: ServerHealthInfo | null
  onOpenServerSettings: () => void
  onAuthenticated: (user: UserOut, token: string, isNewAccount: boolean) => void
}) {
  const feedback = useTactileFeedback()
  const [activeSpecimen, setActiveSpecimen] = useState<SpecimenId>('math')
  const [mathParamA, setMathParamA] = useState(1.0)
  const [physicsAngle, setPhysicsAngle] = useState(45)
  const [chemPressure, setChemPressure] = useState(35)

  const [sheetMode, setSheetMode] = useState<'register' | 'login' | null>(null)
  const [registerStep, setRegisterStep] = useState<1 | 2>(1)

  // Registration & login state
  const [role, setRole] = useState<'student' | 'teacher'>('student')
  const [provinceCode, setProvinceCode] = useState('GD')
  const [grade, setGrade] = useState<string>('高三')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [guestBusy, setGuestBusy] = useState(false)
  const [error, setError] = useState('')
  const [downloads, setDownloads] = useState<DownloadAsset[]>([])
  const [downloadModalOpen, setDownloadModalOpen] = useState(false)

  const usernameInputRef = useRef<HTMLInputElement | null>(null)
  const tabRefs = useRef<Record<SpecimenId, HTMLButtonElement | null>>({
    math: null,
    physics: null,
    chemistry: null,
  })

  const isDesktopClient =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { __ORRERY_DESKTOP_CLIENT__?: unknown }).__ORRERY_DESKTOP_CLIENT__ ||
        (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__,
    )

  useEffect(() => {
    if (isDesktopClient) return
    let cancelled = false
    api
      .get<{ items?: DownloadAsset[] }>('/api/downloads/manifest')
      .then(({ data }) => {
        if (!cancelled && Array.isArray(data?.items)) {
          setDownloads(data.items)
        }
      })
      .catch(() => {
        /* silently ignore when server does not host desktop installers */
      })
    return () => {
      cancelled = true
    }
  }, [isDesktopClient])

  const resolveDownloadHref = (item: DownloadAsset): string => {
    const base = getActiveBaseUrl()
    return base ? `${base}${item.url}` : item.url
  }

  const availableProvinces = provinces.length > 0 ? provinces : FALLBACK_PROVINCES

  useEffect(() => {
    if (!availableProvinces.some((p) => p.code === provinceCode) && availableProvinces[0]) {
      setProvinceCode(availableProvinces[0].code)
    }
  }, [availableProvinces, provinceCode])

  // Auto-focus username input when entering login or register step 2 for keyboard flow
  useEffect(() => {
    if (sheetMode === 'login' || (sheetMode === 'register' && registerStep === 2)) {
      const raf = window.requestAnimationFrame(() => {
        usernameInputRef.current?.focus({ preventScroll: true })
      })
      return () => window.cancelAnimationFrame(raf)
    }
  }, [sheetMode, registerStep])

  const provinceOptions = useMemo<SearchComboboxOption[]>(
    () =>
      availableProvinces.map((p) => ({
        value: p.code,
        label: p.name,
        group: p.exam_region || '全国考区',
        hint: p.exam_mode || '',
        keywords: [p.code, p.name, p.exam_region, p.exam_mode, p.textbook_version].filter(
          (x): x is string => Boolean(x),
        ),
      })),
    [availableProvinces],
  )

  const selectedProvince = useMemo(
    () => availableProvinces.find((p) => p.code === provinceCode) ?? availableProvinces[0],
    [availableProvinces, provinceCode],
  )

  const currentSpecimen =
    SPECIMENS.find((item) => item.id === activeSpecimen) ?? SPECIMENS[0]
  const activeRemoteUrl = getActiveBaseUrl()
  const isCloudProd = serverHealth?.mode === 'production' || serverHealth?.database === 'postgresql'
  const isRemoteOrCloud = Boolean(isCloudProd || activeRemoteUrl)

  function openRegister() {
    feedback.click()
    setError('')
    setShowPassword(false)
    setRegisterStep(1)
    setSheetMode('register')
  }

  function openLogin() {
    feedback.click()
    setError('')
    setShowPassword(false)
    setSheetMode('login')
  }

  function selectSpecimen(id: SpecimenId) {
    if (id !== activeSpecimen) {
      feedback.click()
      setActiveSpecimen(id)
    }
  }

  async function handleGuestEntry() {
    if (guestBusy || busy) return
    feedback.click()
    setError('')
    setGuestBusy(true)
    try {
      const { data } = await api.post<{ access_token: string; user: UserOut }>('/api/auth/guest', {
        province_code: provinceCode,
        grade,
      })
      onAuthenticated(data.user, data.access_token, true)
    } catch (err) {
      setError(errorMessage(err))
      setSheetMode('login')
    } finally {
      setGuestBusy(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError('')

    const cleanUser = username.trim()
    if (sheetMode === 'register') {
      if (cleanUser.length < 3 || cleanUser.length > 32) {
        setError('登录账号需要 3 至 32 位字符（例如 zhangsan 或 study_01）')
        return
      }
      if (!/^[a-zA-Z0-9_]+$/.test(cleanUser)) {
        setError(
          '登录账号仅支持英文字母、数字和下划线，不能包含中文或空格（中文称呼请填在下方「你的名字或昵称」）',
        )
        return
      }
      if (!displayName.trim()) {
        setError('请填写你的名字或昵称')
        return
      }
      if (password.length < 6) {
        setError('密码至少需要 6 位字符')
        return
      }
      if (password !== confirmPassword) {
        setError('两次输入的密码不一致，请核对')
        return
      }
    } else {
      if (!cleanUser || !password) {
        setError('请输入登录账号和密码')
        return
      }
    }

    setBusy(true)
    try {
      if (sheetMode === 'register') {
        const { data } = await api.post<{ access_token: string; user: UserOut }>(
          '/api/auth/register',
          {
            username: cleanUser,
            password,
            display_name: displayName.trim(),
            role,
            province_code: provinceCode,
            grade: role === 'teacher' ? '高三' : grade,
          },
        )
        setSheetMode(null)
        onAuthenticated(data.user, data.access_token, true)
      } else {
        const { data } = await api.post<{ access_token: string; user: UserOut }>(
          '/api/auth/login',
          {
            username: cleanUser,
            password,
          },
        )
        setSheetMode(null)
        onAuthenticated(data.user, data.access_token, false)
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="orrery-welcome" data-welcome-ready="true">
      <a href="#welcome-main-content" className="orrery-welcome__skip">
        跳至主要内容
      </a>

      {/* Subtle engraved geometric orbital background — pure lightweight SVG */}
      <div className="orrery-welcome__backdrop" aria-hidden="true">
        <svg viewBox="0 0 1200 900" fill="none" className="orrery-welcome__backdrop-svg">
          <circle cx="940" cy="430" r="340" stroke="currentColor" strokeWidth="1" strokeDasharray="3 7" />
          <circle cx="940" cy="430" r="235" stroke="currentColor" strokeWidth="0.9" opacity="0.7" />
          <ellipse
            cx="940"
            cy="430"
            rx="430"
            ry="150"
            transform="rotate(-24 940 430)"
            stroke="currentColor"
            strokeWidth="0.9"
            opacity="0.55"
          />
        </svg>
      </div>

      {/* Top Editorial Header */}
      <header className="orrery-welcome__header">
        <div className="orrery-welcome__brand">
          <BrandMark size={26} className="orrery-welcome__brand-mark" />
          <span className="orrery-welcome__wordmark">Orrery</span>
          <span className="orrery-welcome__mode-tag" title={isRemoteOrCloud ? '当前连接云端服务器' : '当前运行于本机离线库'}>
            <span className="orrery-welcome__mode-icon" aria-hidden="true">
              {isRemoteOrCloud ? <Cloud size={13} /> : <HardDrive size={13} />}
            </span>
            <span className="orrery-welcome__mode-full">
              {isRemoteOrCloud ? '云端版' : '本机离线版'}
            </span>
            <span className="orrery-welcome__mode-short" aria-hidden="true">
              {isRemoteOrCloud ? '云端' : '离线'}
            </span>
          </span>
        </div>

        <nav className="orrery-welcome__nav-actions" aria-label="快捷工具">
          {!isDesktopClient && downloads.length > 0 && (
            <button
              type="button"
              className="orrery-welcome__ghost-btn"
              onClick={() => {
                feedback.click()
                setDownloadModalOpen(true)
              }}
              aria-label="下载 Windows 桌面客户端"
              title="下载 Orrery Windows 64位桌面客户端"
            >
              <Download size={15} aria-hidden="true" />
              <span className="hide-xs">下载桌面版</span>
            </button>
          )}

          <button
            type="button"
            className="orrery-welcome__ghost-btn"
            onClick={() => {
              feedback.click()
              onOpenServerSettings()
            }}
            aria-label={activeRemoteUrl ? '远程服务器设置' : '连接服务器'}
            title="切换本机便携库或连接班级云服务器"
          >
            <Server size={15} aria-hidden="true" />
            <span className="hide-xs">{activeRemoteUrl ? '远程服务器' : '连接服务器'}</span>
          </button>

          <button
            type="button"
            className="orrery-welcome__ghost-btn orrery-welcome__icon-btn"
            onClick={onToggleTheme}
            aria-label={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
            title={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={isNightLamp ? 'sun' : 'lamp'}
                initial={{ opacity: 0, rotate: -20, scale: 0.85 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, rotate: 20, scale: 0.85 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                className="inline-flex"
              >
                {isNightLamp ? <Sun size={16} aria-hidden="true" /> : <LampDesk size={16} aria-hidden="true" />}
              </motion.span>
            </AnimatePresence>
          </button>

          <button
            type="button"
            className="orrery-welcome__ghost-btn orrery-welcome__nav-login"
            onClick={openLogin}
          >
            <LogIn size={15} aria-hidden="true" />
            <span>登录</span>
          </button>
        </nav>
      </header>

      {/* Main Two-Column Editorial + Interactive STEM Stage */}
      <main id="welcome-main-content" className="orrery-welcome__main" tabIndex={-1}>
        <motion.section
          className="orrery-welcome__spine"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.42, ease: [0.23, 1, 0.32, 1] }}
        >
          <div className="orrery-welcome__eyebrow">
            <span className="orrery-welcome__eyebrow-dot" aria-hidden="true" />
            <span>高中数学 · 物理 · 化学</span>
          </div>

          <h1 className="orrery-welcome__headline">
            哪一步卡住了？
            <br />
            拍下来，<span className="orrery-welcome__headline-accent">一步步弄懂</span>。
          </h1>

          <p className="orrery-welcome__lead">
            打字或粘贴试卷截图提问，分步拆解思路并用互动图示调参验证；把课本、笔记与错题收在一起，按节奏复习巩固。
          </p>

          <div
            className={
              'orrery-welcome__cta-row' +
              (serverHealth?.allow_guest_login ? ' has-guest' : '')
            }
          >
            <button
              type="button"
              className="orrery-welcome__primary-cta"
              onClick={openRegister}
            >
              <Sparkles size={16} aria-hidden="true" />
              <span>开始使用</span>
              <ArrowRight size={15} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="orrery-welcome__secondary-cta"
              onClick={openLogin}
            >
              <span>登录</span>
            </button>

            {serverHealth?.allow_guest_login && (
              <button
                type="button"
                className="orrery-welcome__secondary-cta"
                disabled={guestBusy}
                onClick={() => void handleGuestEntry()}
              >
                <span>{guestBusy ? '正在进入…' : '免登录先体验'}</span>
              </button>
            )}
          </div>
        </motion.section>

        {/* Right Stage (Desktop) / First-Fold Interactive Stage (Mobile): Live STEM Teaching Specimen */}
        <motion.section
          className="orrery-specimen"
          aria-label="高中数理化互动教学演示"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.48, delay: 0.05, ease: [0.23, 1, 0.32, 1] }}
        >
          <div className="orrery-specimen__header">
            <div className="orrery-specimen__meta">
              <span className="orrery-specimen__kicker">互动演示台</span>
              <span className="orrery-specimen__topic">{currentSpecimen.topic}</span>
            </div>

            <div
              className="orrery-specimen__tabs"
              role="tablist"
              aria-label="切换数理化教学演示"
            >
              {SPECIMENS.map((item, idx) => {
                const isSelected = item.id === activeSpecimen
                const Icon =
                  item.id === 'math'
                    ? Sigma
                    : item.id === 'physics'
                      ? Orbit
                      : FlaskConical
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      tabRefs.current[item.id] = el
                    }}
                    id={`welcome-tab-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-controls={`welcome-panel-${item.id}`}
                    tabIndex={isSelected ? 0 : -1}
                    className={
                      `orrery-specimen__tab is-${item.accent}` +
                      (isSelected ? ' is-active' : '')
                    }
                    onClick={() => selectSpecimen(item.id)}
                    onKeyDown={(event) => {
                      const count = SPECIMENS.length
                      const nextIdx = {
                        ArrowLeft: (idx + count - 1) % count,
                        ArrowRight: (idx + 1) % count,
                        Home: 0,
                        End: count - 1,
                      }[event.key]
                      if (nextIdx === undefined) return
                      event.preventDefault()
                      const nextItem = SPECIMENS[nextIdx]!
                      selectSpecimen(nextItem.id)
                      tabRefs.current[nextItem.id]?.focus()
                    }}
                  >
                    <Icon size={14} aria-hidden="true" />
                    <span>{item.subject}</span>
                    <span className="orrery-specimen__tab-sub">{item.shortTitle}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div
            id={`welcome-panel-${activeSpecimen}`}
            role="tabpanel"
            aria-labelledby={`welcome-tab-${activeSpecimen}`}
            className="orrery-specimen__panel"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeSpecimen}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
              >
                {activeSpecimen === 'math' && (
                  <MathDerivativeSpecimen
                    paramA={mathParamA}
                    onChangeA={setMathParamA}
                  />
                )}
                {activeSpecimen === 'physics' && (
                  <PhysicsProjectileSpecimen
                    angleDeg={physicsAngle}
                    onChangeAngle={setPhysicsAngle}
                  />
                )}
                {activeSpecimen === 'chemistry' && (
                  <ChemistryEquilibriumSpecimen
                    pressureMpa={chemPressure}
                    onChangePressure={setChemPressure}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </motion.section>

        {/* Grounded 3-item editorial capability index (left-bottom on desktop, below interactive demo on mobile) */}
        <dl className="orrery-welcome__pillars" aria-label="核心学习能力">
          {CAPABILITIES.map((item) => (
            <div key={item.code} className="orrery-welcome__pillar">
              <dt className="orrery-welcome__pillar-term">
                <span className="orrery-welcome__pillar-code">{item.code}</span>
                <span>{item.title}</span>
              </dt>
              <dd className="orrery-welcome__pillar-desc">{item.detail}</dd>
            </div>
          ))}
        </dl>
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="orrery-welcome__footer">
        <span className="orrery-welcome__footer-note">
          <ShieldCheck size={14} aria-hidden="true" />
          个人数据按账号独立保存，支持本机离线与班级云端切换
        </span>
        <span className="orrery-welcome__footer-hint">
          支持接入自定义模型 · 键盘方向键可切换演示与调节参数
        </span>
      </footer>

      {/* Centered Editorial 2-Step Guided Onboarding & Login Modal */}
      <SpatialModal
        open={sheetMode !== null}
        onOpenChange={(open) => {
          if (!open) setSheetMode(null)
        }}
        size="sm"
        className="orrery-welcome__modal"
        title={
          sheetMode === 'login'
            ? '登录 Orrery'
            : registerStep === 1
              ? '选择身份和省份'
              : '创建账号'
        }
        description={
          sheetMode === 'login'
            ? '输入账号和密码继续学习。'
            : registerStep === 1
              ? '按省份考纲和年级准备你的学习内容。'
              : '设置账号密码，完成后直接进入。'
        }
      >
        {sheetMode === 'register' && (
          <div className="orrery-step-bar" aria-label={`注册进度：第 ${registerStep} 步，共 2 步`}>
            <span className={'orrery-step-pill' + (registerStep === 1 ? ' is-current' : ' is-done')}>
              {registerStep > 1 ? <Check size={12} aria-hidden="true" /> : '1'}
              <span>身份与考区</span>
            </span>
            <span className="orrery-step-line" aria-hidden="true" />
            <span className={'orrery-step-pill' + (registerStep === 2 ? ' is-current' : '')}>
              <span>2</span>
              <span>设置账号</span>
            </span>
          </div>
        )}

        {sheetMode === 'register' && registerStep === 1 ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <span
                id="welcome-role-label"
                className="block text-[13.5px] font-medium text-[var(--ink-2)]"
              >
                1. 请选择使用身份
              </span>
              <div
                className="orrery-role-grid"
                role="radiogroup"
                aria-labelledby="welcome-role-label"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={role === 'student'}
                  className={'orrery-role-card' + (role === 'student' ? ' is-selected' : '')}
                  onClick={() => {
                    feedback.click()
                    setRole('student')
                  }}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                      <GraduationCap size={16} className="text-[var(--vermilion,var(--accent))]" aria-hidden="true" />
                      <span>学生</span>
                    </span>
                    {role === 'student' && (
                      <Check size={15} className="text-[var(--vermilion,var(--accent))]" aria-hidden="true" />
                    )}
                  </div>
                  <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
                    分步讲解、互动演示、错题重做与每日复习
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={role === 'teacher'}
                  className={'orrery-role-card' + (role === 'teacher' ? ' is-selected' : '')}
                  onClick={() => {
                    feedback.click()
                    setRole('teacher')
                  }}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                      <BookOpen size={16} className="text-[var(--teal,var(--emerald))]" aria-hidden="true" />
                      <span>教师 / 教研</span>
                    </span>
                    {role === 'teacher' && (
                      <Check size={15} className="text-[var(--teal,var(--emerald))]" aria-hidden="true" />
                    )}
                  </div>
                  <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
                    创建班级与邀请码、上传校本资料试卷、查看班级薄弱点
                  </p>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label
                className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                id="welcome-province-label"
              >
                2. 选择高考省份 / 考区（支持搜索）
              </label>
              <SearchCombobox
                value={provinceCode}
                onChange={setProvinceCode}
                options={provinceOptions}
                ariaLabelledBy="welcome-province-label"
                placeholder="请选择高考省份…"
                searchPlaceholder="搜索省份、卷型（如：广东、浙江、新高考I卷）…"
                emptyText="未找到匹配考区"
              />
              {selectedProvince && (
                <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
                  当前考区：{formatProvinceSummary(selectedProvince)}
                </p>
              )}
            </div>

            {role === 'student' && (
              <div className="space-y-2">
                <span
                  id="welcome-grade-label"
                  className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                >
                  3. 当前年级
                </span>
                <div
                  className="grid grid-cols-3 gap-2"
                  role="radiogroup"
                  aria-labelledby="welcome-grade-label"
                >
                  {GRADES.map((g) => (
                    <button
                      key={g}
                      type="button"
                      role="radio"
                      aria-checked={grade === g}
                      className={
                        'orrery-grade-btn' + (grade === g ? ' is-selected' : '')
                      }
                      onClick={() => {
                        feedback.click()
                        setGrade(g)
                      }}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-1 space-y-2">
              <button
                type="button"
                className="orrery-welcome__primary-cta w-full"
                onClick={() => {
                  feedback.click()
                  setError('')
                  setRegisterStep(2)
                }}
              >
                <span>下一步</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>

              <div className="orrery-modal-links">
                <button
                  type="button"
                  className="orrery-modal-link is-underline"
                  onClick={() => {
                    setError('')
                    setSheetMode('login')
                  }}
                >
                  已有账号？直接登录
                </button>
                <button
                  type="button"
                  className="orrery-modal-link"
                  onClick={() => {
                    setSheetMode(null)
                    onOpenServerSettings()
                  }}
                >
                  切换远程 / 本机服务器
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={handleSubmit} noValidate>
            {sheetMode === 'register' && (
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-[13px] text-[var(--ink-2)]">
                <span>
                  {role === 'teacher' ? '教师' : `学生 · ${grade}`} ·{' '}
                  {selectedProvince?.name || provinceCode}
                </span>
                <button
                  type="button"
                  className="orrery-modal-inline-btn"
                  onClick={() => {
                    setError('')
                    setRegisterStep(1)
                  }}
                >
                  <ArrowLeft size={13} aria-hidden="true" />
                  <span>修改</span>
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                htmlFor="welcome-username"
              >
                登录账号（仅支持字母、数字、下划线）
              </label>
              <input
                ref={usernameInputRef}
                id="welcome-username"
                className="field w-full orrery-welcome__input"
                autoComplete="username"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'welcome-form-error' : undefined}
                placeholder={
                  sheetMode === 'register'
                    ? '3~32 位英文/数字/下划线，如 zhangsan'
                    : '输入注册时的登录账号'
                }
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value)
                  if (error) setError('')
                }}
                required
              />
            </div>

            {sheetMode === 'register' && (
              <div className="space-y-1.5">
                <label
                  className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                  htmlFor="welcome-displayname"
                >
                  你的名字或昵称
                </label>
                <input
                  id="welcome-displayname"
                  className="field w-full orrery-welcome__input"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'welcome-form-error' : undefined}
                  placeholder={role === 'teacher' ? '例如：陈老师' : '例如：小远'}
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value)
                    if (error) setError('')
                  }}
                  required
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                htmlFor="welcome-password"
              >
                登录密码
              </label>
              <div className="orrery-password-wrap">
                <input
                  id="welcome-password"
                  type={showPassword ? 'text' : 'password'}
                  className="field w-full orrery-welcome__input orrery-password-input"
                  autoComplete={sheetMode === 'register' ? 'new-password' : 'current-password'}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'welcome-form-error' : undefined}
                  placeholder={sheetMode === 'register' ? '至少 6 位字符' : '请输入密码'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (error) setError('')
                  }}
                  required
                />
                <button
                  type="button"
                  className="orrery-password-toggle"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
            </div>

            {sheetMode === 'register' && (
              <div className="space-y-1.5">
                <label
                  className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                  htmlFor="welcome-password-confirm"
                >
                  确认密码
                </label>
                <input
                  id="welcome-password-confirm"
                  type={showPassword ? 'text' : 'password'}
                  className="field w-full orrery-welcome__input"
                  autoComplete="new-password"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'welcome-form-error' : undefined}
                  placeholder="再次输入密码"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value)
                    if (error) setError('')
                  }}
                  required
                />
              </div>
            )}

            {error && (
              <div
                id="welcome-form-error"
                role="alert"
                className="rounded-[var(--radius-sm)] border border-[var(--crimson)]/35 bg-[var(--crimson-soft)] px-3 py-2 text-[13px] leading-relaxed text-[var(--crimson)]"
              >
                {error}
              </div>
            )}

            <div className="pt-1 space-y-2">
              <button
                type="submit"
                disabled={busy}
                className="orrery-welcome__primary-cta w-full disabled:opacity-60"
              >
                <span>
                  {busy
                    ? '正在处理…'
                    : sheetMode === 'register'
                      ? '完成注册并进入'
                      : '登录'}
                </span>
                {!busy && <ArrowRight size={15} aria-hidden="true" />}
              </button>

              <div className="orrery-modal-links">
                {sheetMode === 'register' ? (
                  <button
                    type="button"
                    className="orrery-modal-link is-underline"
                    onClick={() => {
                      setError('')
                      setSheetMode('login')
                    }}
                  >
                    已有账号？直接登录
                  </button>
                ) : (
                  <button
                    type="button"
                    className="orrery-modal-link is-underline"
                    onClick={() => {
                      setError('')
                      setRegisterStep(1)
                      setSheetMode('register')
                    }}
                  >
                    第一次使用？创建新账号
                  </button>
                )}

                <button
                  type="button"
                  className="orrery-modal-link"
                  onClick={() => {
                    setSheetMode(null)
                    onOpenServerSettings()
                  }}
                >
                  切换远程 / 本机服务器
                </button>
              </div>
            </div>
          </form>
        )}
      </SpatialModal>

      <SpatialModal
        open={downloadModalOpen}
        onOpenChange={(open) => setDownloadModalOpen(open)}
        size="sm"
        className="orrery-welcome__modal"
        title="下载 Orrery 桌面客户端"
        description="Windows 10 / 11（64位）原生客户端，无需安装 Python，安装后自动同步云端学习记录。"
      >
        <div className="space-y-3">
          {downloads.map((item) => {
            const isInstaller = item.kind === 'installer'
            return (
              <a
                key={item.filename}
                href={resolveDownloadHref(item)}
                download={item.filename}
                onClick={() => feedback.click()}
                className="orrery-download-card"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]">
                    {isInstaller ? (
                      <MonitorDown size={18} aria-hidden="true" />
                    ) : (
                      <Package size={18} aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                      <span>{isInstaller ? 'Windows 安装包（推荐）' : '绿色免安装便携版'}</span>
                      {isInstaller && (
                        <span className="rounded px-1.5 py-0.5 text-[12px] font-medium bg-[var(--vermilion-soft)] text-[var(--vermilion-text,var(--vermilion))]">
                          推荐
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[13px] text-[var(--muted)]">
                      {isInstaller
                        ? '免管理员权限，自动创建桌面与开始菜单快捷方式'
                        : '解压后直接双击 Orrery.exe 运行，U盘随身携带'}
                    </div>
                    <div className="mt-1 font-mono text-[12.5px] text-[var(--muted)] truncate">
                      {item.filename} · {formatDownloadSize(item.size_bytes)}
                    </div>
                  </div>
                </div>
                <span className="orrery-download-card__action">
                  <Download size={14} aria-hidden="true" />
                  <span>下载</span>
                </span>
              </a>
            )
          })}

          <p className="m-0 pt-1 text-[13px] leading-relaxed text-[var(--muted)]">
            若 Windows SmartScreen 提示未知发布者，点击「更多信息」→「仍要运行」即可安装。
          </p>
        </div>
      </SpatialModal>
    </div>
  )
}
