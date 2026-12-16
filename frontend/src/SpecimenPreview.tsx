import { memo, useId, useMemo } from 'react'
import { plainMathLabel } from './MathText'

export interface SpecimenPreviewData {
  kind?: string
  model_kind?: string
  subtitle?: string
  expr?: string
  expression_latex?: string
  molecule_id?: string
  domain?: [number, number] | number[]
  range?: [number, number] | number[]
  params?: Record<string, number>
}

export interface SpecimenPreviewProps {
  subject: 'math' | 'physics' | 'chemistry' | string
  artifactKind: 'stem_scene' | 'physics_scene' | 'chemistry_scene' | 'sandbox_demo' | string
  preview?: SpecimenPreviewData | null
  title?: string
  className?: string
}

const W = 320
const H = 176

type CurveFn = (x: number) => number

const MATH_OPS = new Map<string, CurveFn>([
  ['sin', Math.sin],
  ['cos', Math.cos],
  ['tan', Math.tan],
  ['exp', Math.exp],
  ['ln', Math.log],
  ['log', Math.log],
  ['sqrt', Math.sqrt],
  ['abs', Math.abs],
  ['Abs', Math.abs],
  ['sign', Math.sign],
])

function compileSafeExpr(source: string, params: Record<string, number>): CurveFn | null {
  if (!source || source.length > 240) return null
  const tokens = source.match(/\d+(?:\.\d+)?|\.\d+|[A-Za-z]+|\*\*|\S/g) ?? []
  let i = 0
  const take = (tok: string) => {
    if (tokens[i] !== tok) return false
    i++
    return true
  }
  const group = (): CurveFn => {
    if (!take('(')) throw new Error('expected (')
    const val = sum()
    if (!take(')')) throw new Error('expected )')
    return val
  }
  const atom = (): CurveFn => {
    if (tokens[i] === '(') return group()
    const t = tokens[i++]
    if (!t) throw new Error('eof')
    if (t === 'x') return (x) => x
    const op = MATH_OPS.get(t)
    if (op) {
      const arg = group()
      return (x) => op(arg(x))
    }
    const val =
      t === 'pi'
        ? Math.PI
        : t === 'e' || t === 'E'
          ? Math.E
          : /^[a-z]$/.test(t)
            ? (params[t] ?? 1)
            : Number(t)
    if (!Number.isFinite(val)) throw new Error('nan')
    return () => val
  }
  const unary = (): CurveFn => {
    if (take('+')) return unary()
    if (take('-')) {
      const arg = unary()
      return (x) => -arg(x)
    }
    const base = atom()
    if (!take('^') && !take('**')) return base
    const exp = unary()
    return (x) => base(x) ** exp(x)
  }
  const product = (): CurveFn => {
    let val = unary()
    while (i < tokens.length) {
      const div = take('/')
      if (!div && !take('*') && !/^[A-Za-z(]/.test(tokens[i])) break
      const left = val
      const right = unary()
      val = div ? (x) => left(x) / right(x) : (x) => left(x) * right(x)
    }
    return val
  }
  const sum = (): CurveFn => {
    let val = product()
    while (tokens[i] === '+' || tokens[i] === '-') {
      const add = tokens[i++] === '+'
      const left = val
      const right = product()
      val = add ? (x) => left(x) + right(x) : (x) => left(x) - right(x)
    }
    return val
  }
  try {
    const fn = sum()
    return i === tokens.length ? fn : null
  } catch {
    return null
  }
}

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(1) : '0'
}

/* ---------- 1. Chemistry: Equilibrium Shift (Haber-Bosch Ammonia) ---------- */

function EquilibriumSpecimen({ params }: { params?: Record<string, number> }) {
  const data = useMemo(() => {
    const T = Number.isFinite(params?.temp_k) ? Number(params!.temp_k) : 673
    const P = Number.isFinite(params?.pressure_atm) ? Number(params!.pressure_atm) : 5
    const nN2 = Number.isFinite(params?.n_n2) ? Number(params!.n_n2) : 1
    const nH2 = Number.isFinite(params?.n_h2) ? Number(params!.n_h2) : 3
    const rawCat = Number.isFinite(params?.catalyst) ? Number(params!.catalyst) : 1
    // Compare catalyzed trajectory (2x default when preview starts at 1x) against 1x baseline
    const kActive = rawCat > 1.05 ? rawCat : 2
    const kBase = 1

    const kp = 0.08 * Math.exp((92400 / 8.314) * (1 / T - 1 / 673))
    let lo = 0
    let hi = Math.min(nN2, nH2 / 3)
    for (let iter = 0; iter < 64; iter++) {
      const x = (lo + hi) / 2
      const s = P / Math.max(1e-6, nN2 + nH2 - 2 * x)
      if (x === lo || x === hi) break
      if (nH2 <= 3 * x || (2 * x * s) ** 2 / ((nN2 - x) * s * ((nH2 - 3 * x) * s) ** 3) >= kp) {
        hi = x
      } else {
        lo = x
      }
    }
    const xEq = lo
    const total = (P / (0.082057 * T)) * 1000

    const evalConc = (t: number, k: number): [number, number, number] => {
      const x = xEq * (1 - Math.exp(-t * k))
      const denom = Math.max(1e-6, nN2 + nH2 - 2 * x)
      return [((nN2 - x) * total) / denom, ((nH2 - 3 * x) * total) / denom, (2 * x * total) / denom]
    }

    const padL = 28
    const padR = 46
    const padT = 26
    const padB = 24
    const plotW = W - padL - padR
    const plotH = H - padT - padB
    const tMax = 7.6
    const toX = (t: number) => padL + (t / tMax) * plotW
    const toY = (c: number) => padT + plotH - (Math.min(total, Math.max(0, c)) / total) * plotH

    const buildPath = (speciesIdx: 0 | 1 | 2, k: number) => {
      const pts: string[] = []
      const steps = 72
      for (let j = 0; j <= steps; j++) {
        const t = (tMax * j) / steps
        const c = evalConc(t, k)[speciesIdx]
        pts.push(`${j === 0 ? 'M' : 'L'}${fmt(toX(t))},${fmt(toY(c))}`)
      }
      return pts.join(' ')
    }

    const tProbe = Math.min(tMax - 0.3, Math.log(100) / kActive)
    const probeX = toX(tProbe)
    const probeNh3Y = toY(evalConc(tProbe, kActive)[2])

    const tBase = Math.min(tMax - 0.35, Math.log(100) / kBase)
    const baseProbeX = toX(tBase)
    const showBaseProbe = Math.abs(baseProbeX - probeX) > 28
    const baseConc = evalConc(tBase, kBase)
    const baseH2Y = toY(baseConc[1])
    const baseLowestCurveY = Math.max(toY(baseConc[0]), toY(baseConc[1]), toY(baseConc[2]))
    // Place "1× 基线" cleanly in upper-right open whitespace beside the 1× reference line (never touching N₂)
    const baselineLabelX = showBaseProbe
      ? Math.min(padL + plotW - 36, baseProbeX + 5)
      : Math.min(padL + plotW - 36, probeX + 44)
    const baselineLabelY =
      baseH2Y > padT + 26
        ? padT + 14
        : Math.min(padT + plotH - 4, baseLowestCurveY + 15)

    const endC = evalConc(tMax, kActive)
    const rawLabels: { text: string; y: number; color: string }[] = [
      { text: 'H₂', y: toY(endC[1]), color: 'var(--brass, #B67822)' },
      { text: 'NH₃', y: toY(endC[2]), color: 'var(--vermilion, #B84A32)' },
      { text: 'N₂', y: toY(endC[0]), color: 'var(--indigo, #23486A)' },
    ].sort((a, b) => a.y - b.y)

    // Guarantee >= 13px vertical clearance between species labels
    for (let idx = 1; idx < rawLabels.length; idx++) {
      if (rawLabels[idx].y - rawLabels[idx - 1].y < 13) {
        rawLabels[idx].y = rawLabels[idx - 1].y + 13
      }
    }

    return {
      padL,
      padT,
      plotW,
      plotH,
      pathN2: buildPath(0, kActive),
      pathH2: buildPath(1, kActive),
      pathNH3: buildPath(2, kActive),
      ghostNH3: buildPath(2, kBase),
      ghostH2: buildPath(1, kBase),
      probeX,
      probeNh3Y,
      probeLabel: `${tProbe.toFixed(2)} τ₀`,
      baseProbeX,
      showBaseProbe,
      baselineLabelX,
      baselineLabelY,
      labels: rawLabels,
    }
  }, [params])

  const bottomY = data.padT + data.plotH
  const rightX = data.padL + data.plotW

  return (
    <g>
      {/* Horizontal drafting calibration lines */}
      {[0.25, 0.5, 0.75, 1].map((frac) => {
        const y = data.padT + data.plotH * (1 - frac)
        return (
          <line
            key={frac}
            x1={data.padL}
            y1={y}
            x2={rightX}
            y2={y}
            stroke="var(--line, #DFD7C5)"
            strokeWidth="0.75"
            strokeDasharray={frac === 1 ? undefined : '2 3'}
          />
        )
      })}

      {/* Axes */}
      <line x1={data.padL} y1={data.padT - 4} x2={data.padL} y2={bottomY} stroke="var(--line-strong, #C5B9A1)" strokeWidth="1" />
      <line x1={data.padL} y1={bottomY} x2={rightX + 4} y2={bottomY} stroke="var(--line-strong, #C5B9A1)" strokeWidth="1" />

      {/* 1x Baseline ghost curves */}
      <path
        d={data.ghostH2}
        fill="none"
        stroke="var(--brass, #B67822)"
        strokeWidth="1.15"
        strokeDasharray="3.5 3"
        strokeOpacity="0.34"
      />
      <path
        d={data.ghostNH3}
        fill="none"
        stroke="var(--vermilion, #B84A32)"
        strokeWidth="1.35"
        strokeDasharray="4 3"
        strokeOpacity="0.48"
      />

      {/* Active catalyzed equilibrium trajectories */}
      <path d={data.pathN2} fill="none" stroke="var(--indigo, #23486A)" strokeWidth="2" strokeLinecap="round" />
      <path d={data.pathH2} fill="none" stroke="var(--brass, #B67822)" strokeWidth="2" strokeLinecap="round" />
      <path d={data.pathNH3} fill="none" stroke="var(--vermilion, #B84A32)" strokeWidth="2.15" strokeLinecap="round" />

      {/* Vertical brass time probe (99% equilibration) */}
      <g className="orrery-specimen-probe transition-[filter] duration-300 group-hover:[filter:drop-shadow(0_0_3px_rgba(182,120,34,0.48))] motion-reduce:transition-none">
        <line
          x1={data.probeX}
          y1={data.padT - 2}
          x2={data.probeX}
          y2={bottomY}
          stroke="var(--brass, #B67822)"
          strokeWidth="1.2"
          strokeDasharray="3 2.5"
        />
        <rect
          x={data.probeX - 3.2}
          y={data.padT - 5.2}
          width="6.4"
          height="6.4"
          rx="1"
          transform={`rotate(45 ${fmt(data.probeX)} ${fmt(data.padT - 2)})`}
          fill="var(--brass, #B67822)"
          stroke="var(--surface, #FCF9F2)"
          strokeWidth="0.9"
        />
        <circle
          cx={data.probeX}
          cy={data.probeNh3Y}
          r="3.2"
          fill="var(--surface, #FCF9F2)"
          stroke="var(--vermilion, #B84A32)"
          strokeWidth="1.6"
        />
        <text
          x={data.probeX + 6}
          y={data.padT + 4}
          fill="var(--brass, #B67822)"
          fontSize="9.5"
          fontWeight="600"
          fontFamily="var(--font-mono)"
        >
          {data.probeLabel}
        </text>
      </g>

      {/* 1x Baseline equilibration vertical reference + upper-right annotation */}
      {data.showBaseProbe && (
        <line
          x1={data.baseProbeX}
          y1={data.padT + 2}
          x2={data.baseProbeX}
          y2={bottomY}
          stroke="var(--muted, #7B7263)"
          strokeWidth="0.9"
          strokeDasharray="2.5 3"
          strokeOpacity="0.5"
        />
      )}
      <text
        x={data.baselineLabelX}
        y={data.baselineLabelY}
        fill="var(--muted, #7B7263)"
        fontSize="8.5"
        fontFamily="var(--font-sans)"
      >
        1× 基线
      </text>

      {/* Clean right-margin species labels */}
      {data.labels.map((lbl) => (
        <text
          key={lbl.text}
          x={rightX + 6}
          y={Math.min(bottomY - 2, Math.max(data.padT + 8, lbl.y + 3))}
          fill={lbl.color}
          fontSize="10"
          fontWeight="600"
          fontFamily="var(--font-sans)"
        >
          {lbl.text}
        </text>
      ))}

      {/* Subtle axis captions */}
      <text x={data.padL - 2} y={16} fill="var(--muted, #7B7263)" fontSize="8.5" fontFamily="var(--font-sans)">
        c / mmol·L⁻¹
      </text>
      <text x={rightX} y={H - 8} textAnchor="end" fill="var(--muted, #7B7263)" fontSize="8.5" fontFamily="var(--font-mono)">
        t / τ₀
      </text>
    </g>
  )
}

/* ---------- 2. Chemistry: 3D Molecule Isometric Copperplate Projection ---------- */

interface MolDef {
  id: string
  formulaSub: string
  hybrid: string
  angleDeg: number
  yaw: number
  pitch: number
  angleTriple: [number, number, number]
  atoms: [string, number, number, number][]
  bonds: [number, number, number][]
}

const MOLECULES: Record<string, MolDef> = {
  CH4: {
    id: 'CH4',
    formulaSub: 'CH₄',
    hybrid: 'sp³',
    angleDeg: 109.5,
    yaw: 0.48,
    pitch: 0.32,
    angleTriple: [1, 0, 2],
    atoms: [
      ['C', 0, 0, 0],
      ['H', 0.6293, 0.6293, 0.6293],
      ['H', 0.6293, -0.6293, -0.6293],
      ['H', -0.6293, 0.6293, -0.6293],
      ['H', -0.6293, -0.6293, 0.6293],
    ],
    bonds: [
      [0, 1, 1],
      [0, 2, 1],
      [0, 3, 1],
      [0, 4, 1],
    ],
  },
  H2O: {
    id: 'H2O',
    formulaSub: 'H₂O',
    hybrid: 'sp³',
    angleDeg: 104.5,
    yaw: 0.16,
    pitch: 0.14,
    angleTriple: [1, 0, 2],
    atoms: [
      ['O', 0, -0.15, 0],
      ['H', -0.7575, 0.4365, 0],
      ['H', 0.7575, 0.4365, 0],
    ],
    bonds: [
      [0, 1, 1],
      [0, 2, 1],
    ],
  },
  NH3: {
    id: 'NH3',
    formulaSub: 'NH₃',
    hybrid: 'sp³',
    angleDeg: 107.3,
    yaw: 0.42,
    pitch: 0.46,
    angleTriple: [1, 0, 2],
    atoms: [
      ['N', 0, 0, 0.22],
      ['H', 0.9412, 0, -0.152],
      ['H', -0.4706, 0.8151, -0.152],
      ['H', -0.4706, -0.8151, -0.152],
    ],
    bonds: [
      [0, 1, 1],
      [0, 2, 1],
      [0, 3, 1],
    ],
  },
  CO2: {
    id: 'CO2',
    formulaSub: 'CO₂',
    hybrid: 'sp',
    angleDeg: 180,
    yaw: 0.28,
    pitch: 0.18,
    angleTriple: [0, 1, 2],
    atoms: [
      ['O', -1.16, 0, 0],
      ['C', 0, 0, 0],
      ['O', 1.16, 0, 0],
    ],
    bonds: [
      [0, 1, 2],
      [1, 2, 2],
    ],
  },
  C2H4: {
    id: 'C2H4',
    formulaSub: 'C₂H₄',
    hybrid: 'sp²',
    angleDeg: 120,
    yaw: 0.36,
    pitch: 0.36,
    angleTriple: [2, 0, 1],
    atoms: [
      ['C', -0.67, 0, 0],
      ['C', 0.67, 0, 0],
      ['H', -1.215, -0.944, 0],
      ['H', -1.215, 0.944, 0],
      ['H', 1.215, -0.944, 0],
      ['H', 1.215, 0.944, 0],
    ],
    bonds: [
      [0, 1, 2],
      [0, 2, 1],
      [0, 3, 1],
      [1, 4, 1],
      [1, 5, 1],
    ],
  },
  C6H6: {
    id: 'C6H6',
    formulaSub: 'C₆H₆',
    hybrid: 'sp²',
    angleDeg: 120,
    yaw: 0.32,
    pitch: 0.42,
    angleTriple: [5, 0, 1],
    atoms: [
      ['C', 1.397, 0, 0],
      ['C', 0.6985, 1.2098, 0],
      ['C', -0.6985, 1.2098, 0],
      ['C', -1.397, 0, 0],
      ['C', -0.6985, -1.2098, 0],
      ['C', 0.6985, -1.2098, 0],
      ['H', 2.487, 0, 0],
      ['H', 1.2435, 2.1538, 0],
      ['H', -1.2435, 2.1538, 0],
      ['H', -2.487, 0, 0],
      ['H', -1.2435, -2.1538, 0],
      ['H', 1.2435, -2.1538, 0],
    ],
    bonds: [
      [0, 1, 1.5],
      [1, 2, 1.5],
      [2, 3, 1.5],
      [3, 4, 1.5],
      [4, 5, 1.5],
      [5, 0, 1.5],
      [0, 6, 1],
      [1, 7, 1],
      [2, 8, 1],
      [3, 9, 1],
      [4, 10, 1],
      [5, 11, 1],
    ],
  },
  C2H5OH: {
    id: 'C2H5OH',
    formulaSub: 'C₂H₅OH',
    hybrid: 'sp³',
    angleDeg: 109.5,
    yaw: 0.54,
    pitch: 0.32,
    angleTriple: [0, 1, 2],
    atoms: [
      ['C', 0, 0, 0],
      ['C', 0.8776, 0.8776, 0.8776],
      ['O', 0.052, 1.7032, 1.7032],
      ['H', 0.6293, -0.6293, -0.6293],
      ['H', -0.6293, 0.6293, -0.6293],
      ['H', -0.6293, -0.6293, 0.6293],
      ['H', 1.5069, 0.2483, 1.5069],
      ['H', 1.5069, 1.5069, 0.2483],
      ['H', -0.744, 1.1848, 1.842],
    ],
    bonds: [
      [0, 1, 1],
      [1, 2, 1],
      [0, 3, 1],
      [0, 4, 1],
      [0, 5, 1],
      [1, 6, 1],
      [1, 7, 1],
      [2, 8, 1],
    ],
  },
}

function resolveMolecule(rawId?: string): MolDef {
  const key = (rawId || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (key && MOLECULES[key]) return MOLECULES[key]
  for (const id of Object.keys(MOLECULES)) {
    if (key.includes(id)) return MOLECULES[id]
  }
  return MOLECULES.C6H6
}

function MoleculeSpecimen({ moleculeId }: { moleculeId?: string }) {
  const mol = useMemo(() => resolveMolecule(moleculeId), [moleculeId])

  const scene = useMemo(() => {
    const cx = mol.atoms.reduce((s, a) => s + a[1], 0) / mol.atoms.length
    const cy = mol.atoms.reduce((s, a) => s + a[2], 0) / mol.atoms.length
    const cz = mol.atoms.reduce((s, a) => s + a[3], 0) / mol.atoms.length
    const maxR = Math.max(...mol.atoms.map((a) => Math.hypot(a[1] - cx, a[2] - cy, a[3] - cz)), 0.8) + 0.35
    const scale = 68 / maxR
    const centerX = 148
    const centerY = 91
    const cosY = Math.cos(mol.yaw)
    const sinY = Math.sin(mol.yaw)
    const cosP = Math.cos(mol.pitch)
    const sinP = Math.sin(mol.pitch)

    const project = (px: number, py: number, pz: number) => {
      const x = px - cx
      const y = py - cy
      const z = pz - cz
      const u = x * cosY + z * sinY
      const v = z * cosY - x * sinY
      const depth = y * sinP + v * cosP
      const factor = scale / (1 - depth / (5.5 * maxR))
      return {
        x: centerX + u * factor,
        y: centerY - (y * cosP - v * sinP) * factor,
        z: depth,
        factor,
      }
    }

    const pts = mol.atoms.map(([el, x, y, z], idx) => {
      const p = project(x, y, z)
      return {
        idx,
        el,
        x: p.x,
        y: p.y,
        z: p.z,
        r: el === 'H' ? Math.max(4.4, Math.min(7.5, p.factor * 0.21)) : Math.max(7.2, Math.min(11.5, p.factor * 0.31)),
      }
    })

    // Projected aromatic dashed inner ring for benzene
    let aromaticPath = ''
    if (mol.id === 'C6H6') {
      const ringPts: string[] = []
      const rIn = 0.86
      for (let k = 0; k <= 36; k++) {
        const ang = (k / 36) * Math.PI * 2
        const p = project(rIn * Math.cos(ang), rIn * Math.sin(ang), 0)
        ringPts.push(`${k === 0 ? 'M' : 'L'}${fmt(p.x)},${fmt(p.y)}`)
      }
      aromaticPath = ringPts.join(' ') + ' Z'
    }

    // Bond-angle arc at angleTriple [i, j, k]
    const [ai, aj, ak] = mol.angleTriple
    const pA = pts[ai]
    const pB = pts[aj]
    const pC = pts[ak]
    let angleArc = ''
    let angleTextPos = { x: pB.x + 16, y: pB.y - 10 }
    if (pA && pB && pC) {
      const ang1 = Math.atan2(pA.y - pB.y, pA.x - pB.x)
      const ang2 = Math.atan2(pC.y - pB.y, pC.x - pB.x)
      let diff = ang2 - ang1
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      const arcR = 19
      const x1 = pB.x + Math.cos(ang1) * arcR
      const y1 = pB.y + Math.sin(ang1) * arcR
      const x2 = pB.x + Math.cos(ang1 + diff) * arcR
      const y2 = pB.y + Math.sin(ang1 + diff) * arcR
      const sweep = diff >= 0 ? 1 : 0
      angleArc = `M${fmt(x1)},${fmt(y1)} A${arcR},${arcR} 0 0,${sweep} ${fmt(x2)},${fmt(y2)}`
      const midAng = ang1 + diff / 2
      angleTextPos = {
        x: pB.x + Math.cos(midAng) * (arcR + 11),
        y: pB.y + Math.sin(midAng) * (arcR + 11) + 3,
      }
    }

    type DrawItem =
      | { kind: 'bond'; key: string; z: number; x1: number; y1: number; x2: number; y2: number; order: number }
      | { kind: 'atom'; key: string; z: number; x: number; y: number; r: number; el: string }

    const items: DrawItem[] = []
    mol.bonds.forEach(([aIdx, bIdx, order], idx) => {
      const a = pts[aIdx]
      const b = pts[bIdx]
      items.push({
        kind: 'bond',
        key: `b-${idx}`,
        z: (a.z + b.z) / 2 - 0.05,
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        order,
      })
    })
    pts.forEach((p) => {
      items.push({
        kind: 'atom',
        key: `a-${p.idx}`,
        z: p.z,
        x: p.x,
        y: p.y,
        r: p.r,
        el: p.el,
      })
    })
    items.sort((u, v) => u.z - v.z)

    return { items, aromaticPath, angleArc, angleTextPos }
  }, [mol])

  const atomFill = (el: string) => {
    if (el === 'O') return 'var(--vermilion, #B84A32)'
    if (el === 'N') return 'var(--indigo, #23486A)'
    if (el === 'H') return 'var(--surface, #FCF9F2)'
    return 'var(--ink, #1B1A17)'
  }

  return (
    <g>
      {/* Subtle copperplate orbital reference ring */}
      <circle
        cx="148"
        cy="91"
        r="64"
        fill="none"
        stroke="var(--line, #DFD7C5)"
        strokeWidth="0.75"
        strokeDasharray="2.5 3.5"
      />
      <line x1="78" y1="91" x2="218" y2="91" stroke="var(--line, #DFD7C5)" strokeWidth="0.6" strokeOpacity="0.6" />
      <line x1="148" y1="22" x2="148" y2="160" stroke="var(--line, #DFD7C5)" strokeWidth="0.6" strokeOpacity="0.6" />

      {/* Aromatic inner dashed ring for C6H6 */}
      {scene.aromaticPath && (
        <path
          d={scene.aromaticPath}
          fill="none"
          stroke="var(--brass, #B67822)"
          strokeWidth="1.45"
          strokeDasharray="4 3"
          className="orrery-specimen-probe transition-[filter] duration-300 group-hover:[filter:drop-shadow(0_0_3px_rgba(182,120,34,0.48))] motion-reduce:transition-none"
        />
      )}

      {/* Bond-angle arc */}
      {scene.angleArc && (
        <g className="orrery-specimen-probe transition-[filter] duration-300 group-hover:[filter:drop-shadow(0_0_3px_rgba(182,120,34,0.48))] motion-reduce:transition-none">
          <path d={scene.angleArc} fill="none" stroke="var(--brass, #B67822)" strokeWidth="1.3" />
          <text
            x={scene.angleTextPos.x}
            y={scene.angleTextPos.y}
            textAnchor="middle"
            fill="var(--brass, #B67822)"
            fontSize="8.8"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            {mol.angleDeg}°
          </text>
        </g>
      )}

      {/* Depth-sorted bonds & atoms */}
      {scene.items.map((item) => {
        if (item.kind === 'bond') {
          const dx = item.x2 - item.x1
          const dy = item.y2 - item.y1
          const len = Math.hypot(dx, dy) || 1
          const nx = (-dy / len) * 2.4
          const ny = (dx / len) * 2.4
          if (item.order === 2) {
            return (
              <g key={item.key}>
                <line
                  x1={item.x1 + nx}
                  y1={item.y1 + ny}
                  x2={item.x2 + nx}
                  y2={item.y2 + ny}
                  stroke="var(--ink-2, #4A443A)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <line
                  x1={item.x1 - nx}
                  y1={item.y1 - ny}
                  x2={item.x2 - nx}
                  y2={item.y2 - ny}
                  stroke="var(--ink-2, #4A443A)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </g>
            )
          }
          return (
            <line
              key={item.key}
              x1={item.x1}
              y1={item.y1}
              x2={item.x2}
              y2={item.y2}
              stroke={item.order === 1.5 ? 'var(--indigo, #23486A)' : 'var(--ink-2, #4A443A)'}
              strokeWidth={item.order === 1.5 ? '2' : '1.6'}
              strokeLinecap="round"
              strokeOpacity="0.88"
            />
          )
        }

        const isH = item.el === 'H'
        return (
          <g key={item.key}>
            <circle
              cx={item.x}
              cy={item.y}
              r={item.r}
              fill={atomFill(item.el)}
              stroke={isH ? 'var(--ink-2, #4A443A)' : 'var(--surface, #FCF9F2)'}
              strokeWidth={isH ? '1.2' : '1.1'}
            />
            {!isH && (
              <text
                x={item.x}
                y={item.y + 3}
                textAnchor="middle"
                fill="var(--surface, #FCF9F2)"
                fontSize="8"
                fontWeight="600"
                fontFamily="var(--font-sans)"
              >
                {item.el}
              </text>
            )}
          </g>
        )
      })}

      {/* Right specimen plate */}
      <g>
        <text
          x={W - 16}
          y={32}
          textAnchor="end"
          fill="var(--ink, #1B1A17)"
          fontSize="12"
          fontWeight="600"
          fontFamily="var(--font-serif)"
        >
          {mol.formulaSub}
        </text>
        <text
          x={W - 16}
          y={46}
          textAnchor="end"
          fill="var(--muted, #7B7263)"
          fontSize="9"
          fontFamily="var(--font-mono)"
        >
          {mol.hybrid} · {mol.angleDeg}°
        </text>
      </g>
    </g>
  )
}

/* ---------- 3. Physics: Charged Particle in E & B Combined Fields ---------- */

function ChargedParticleSpecimen({ params }: { params?: Record<string, number> }) {
  const sim = useMemo(() => {
    const v0 = Number.isFinite(params?.v0) ? Math.max(0.5, Number(params!.v0)) : 4
    const qm = Number.isFinite(params?.q_over_m) ? Number(params!.q_over_m) : 1.5
    const E = Number.isFinite(params?.E) ? Number(params!.E) : 2
    const B = Number.isFinite(params?.B) ? Math.max(0.2, Number(params!.B)) : 1.2
    const xSplit = Number.isFinite(params?.x_split) ? Number(params!.x_split) : 3

    const ay = qm * E
    const omega = qm * B
    const entry = xSplit / v0
    const back = entry + (Math.PI + 2 * Math.atan2(ay * entry, v0)) / omega
    const tEnd = Math.min(3.2, Math.max(entry + 1.4, back + 0.45))

    type Pt = { t: number; x: number; y: number; vx: number; vy: number }
    const rk4 = (z: Pt, h: number, ax: number, ayAcc: number, w: number): Pt => {
      const rate = (u: Pt) => [u.vx, u.vy, ax + w * u.vy, ayAcc - w * u.vx]
      const add = (k: number[], dt: number): Pt => ({
        t: z.t + dt,
        x: z.x + dt * k[0],
        y: z.y + dt * k[1],
        vx: z.vx + dt * k[2],
        vy: z.vy + dt * k[3],
      })
      const k1 = rate(z)
      const k2 = rate(add(k1, h / 2))
      const k3 = rate(add(k2, h / 2))
      const k4 = rate(add(k3, h))
      return add(
        k1.map((val, idx) => (val + 2 * k2[idx] + 2 * k3[idx] + k4[idx]) / 6),
        h,
      )
    }

    let z: Pt = { t: 0, x: 0, y: 0, vx: v0, vy: 0 }
    const pts: Pt[] = [z]
    const dt = 0.016
    let minX = 0
    let maxX = xSplit
    let minY = 0
    let maxY = 0

    while (z.t < tEnd && pts.length < 320) {
      const inB = z.t >= entry && z.t < back
      const target = Math.min(tEnd, z.t + dt, z.t < entry ? entry : z.t < back ? back : Infinity)
      const stepDt = target - z.t
      if (stepDt <= 1e-9) break
      z = inB ? rk4(z, stepDt, 0, 0, omega) : rk4(z, stepDt, 0, ay, 0)
      z.t = target
      pts.push(z)
      minX = Math.min(minX, z.x)
      maxX = Math.max(maxX, z.x)
      minY = Math.min(minY, z.y)
      maxY = Math.max(maxY, z.y)
    }

    const padX = 24
    const padY = 22
    const spanX = Math.max(1e-3, maxX - minX)
    const spanY = Math.max(1e-3, maxY - minY)
    const sc = Math.min((W - 2 * padX) / spanX, (H - 2 * padY) / spanY)
    const midX = (minX + maxX) / 2
    const midY = (minY + maxY) / 2
    const X = (x: number) => W / 2 + (x - midX) * sc
    const Y = (y: number) => H / 2 - (y - midY) * sc

    const splitX = X(xSplit)
    const entryY = (ay * entry * entry) / 2
    const radius = Math.hypot(v0, ay * entry) / omega
    const larmorCx = X(xSplit + (ay * entry) / omega)
    const larmorCy = Y(entryY - v0 / omega)
    const larmorR = radius * sc

    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(X(p.x))},${fmt(Y(p.y))}`).join(' ')

    // Pick particle marker partway into the B-field arc
    const tMarker = entry < tEnd ? entry + Math.min(back - entry, tEnd - entry) * 0.42 : tEnd * 0.65
    let marker = pts[Math.floor(pts.length * 0.5)]
    for (const p of pts) {
      if (p.t >= tMarker) {
        marker = p
        break
      }
    }
    const mx = X(marker.x)
    const my = Y(marker.y)
    const spd = Math.hypot(marker.vx, marker.vy) || 1
    const vLen = 28
    const vxEnd = mx + (marker.vx / spd) * vLen
    const vyEnd = my - (marker.vy / spd) * vLen
    const vAng = Math.atan2(vyEnd - my, vxEnd - mx)

    return {
      splitX,
      pathD,
      larmorCx,
      larmorCy,
      larmorR,
      mx,
      my,
      vxEnd,
      vyEnd,
      vAng,
      signE: Math.sign(E) || 1,
      xSplit,
    }
  }, [params])

  const ah = 5.5
  const arrowLeft = `${fmt(sim.vxEnd - ah * Math.cos(sim.vAng - 0.45))},${fmt(sim.vyEnd - ah * Math.sin(sim.vAng - 0.45))}`
  const arrowRight = `${fmt(sim.vxEnd - ah * Math.cos(sim.vAng + 0.45))},${fmt(sim.vyEnd - ah * Math.sin(sim.vAng + 0.45))}`

  return (
    <g>
      {/* Subtle E-field left tint & B-field right crosses */}
      <rect
        x="0"
        y="0"
        width={Math.max(0, Math.min(W, sim.splitX))}
        height={H}
        fill="var(--indigo, #23486A)"
        fillOpacity="0.035"
      />
      {[0.25, 0.55, 0.8].map((fx) => {
        const x = Math.max(18, sim.splitX * fx)
        if (x > sim.splitX - 12) return null
        return [42, 88, 134].map((y) => (
          <g key={`e-${fx}-${y}`} opacity="0.28" stroke="var(--indigo, #23486A)" strokeWidth="0.9">
            <line x1={x} y1={y + 8 * sim.signE} x2={x} y2={y - 8 * sim.signE} />
            <polyline
              fill="none"
              points={`${fmt(x - 2.5)},${fmt(y - 5 * sim.signE)} ${fmt(x)},${fmt(y - 8 * sim.signE)} ${fmt(x + 2.5)},${fmt(y - 5 * sim.signE)}`}
            />
          </g>
        ))
      })}
      {[0.22, 0.52, 0.82].map((fx) => {
        const x = sim.splitX + (W - sim.splitX) * fx
        if (x < sim.splitX + 14 || x > W - 12) return null
        return [38, 86, 134].map((y) => (
          <g key={`b-${fx}-${y}`} opacity="0.28" stroke="var(--muted, #7B7263)" strokeWidth="0.9">
            <line x1={x - 2.6} y1={y - 2.6} x2={x + 2.6} y2={y + 2.6} />
            <line x1={x - 2.6} y1={y + 2.6} x2={x + 2.6} y2={y - 2.6} />
          </g>
        ))
      })}

      {/* Region boundary */}
      <line
        x1={sim.splitX}
        y1={12}
        x2={sim.splitX}
        y2={H - 12}
        stroke="var(--line-strong, #C5B9A1)"
        strokeWidth="1.1"
        strokeDasharray="4 3"
      />

      {/* Delicate dashed Larmor circle */}
      {Number.isFinite(sim.larmorR) && sim.larmorR > 4 && sim.larmorR < 200 && (
        <circle
          cx={sim.larmorCx}
          cy={sim.larmorCy}
          r={sim.larmorR}
          fill="none"
          stroke="var(--brass, #B67822)"
          strokeWidth="1.15"
          strokeDasharray="3.5 3"
          strokeOpacity="0.52"
        />
      )}

      {/* Trajectory: parabolic E -> circular B */}
      <path d={sim.pathD} fill="none" stroke="var(--indigo, #23486A)" strokeWidth="2.1" strokeLinecap="round" />

      {/* Velocity tangent arrow & particle */}
      <g className="orrery-specimen-probe transition-[filter] duration-300 group-hover:[filter:drop-shadow(0_0_3px_rgba(182,120,34,0.48))] motion-reduce:transition-none">
        <line
          x1={sim.mx}
          y1={sim.my}
          x2={sim.vxEnd}
          y2={sim.vyEnd}
          stroke="var(--vermilion, #B84A32)"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <polyline
          fill="none"
          points={`${arrowLeft} ${fmt(sim.vxEnd)},${fmt(sim.vyEnd)} ${arrowRight}`}
          stroke="var(--vermilion, #B84A32)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text
          x={sim.vxEnd + (sim.vxEnd >= sim.mx ? 5 : -10)}
          y={sim.vyEnd + (sim.vyEnd <= sim.my ? -3 : 10)}
          fill="var(--vermilion, #B84A32)"
          fontSize="10"
          fontStyle="italic"
          fontWeight="600"
          fontFamily="var(--font-serif)"
        >
          v
        </text>
        <circle
          cx={sim.mx}
          cy={sim.my}
          r="3.8"
          fill="var(--brass, #B67822)"
          stroke="var(--surface, #FCF9F2)"
          strokeWidth="1.2"
        />
      </g>

      {/* Field markers */}
      <text x="16" y="24" fill="var(--indigo, #23486A)" fontSize="11" fontStyle="italic" fontWeight="600" fontFamily="var(--font-serif)">
        E
      </text>
      <text x={W - 16} y="24" textAnchor="end" fill="var(--brass, #B67822)" fontSize="11" fontStyle="italic" fontWeight="600" fontFamily="var(--font-serif)">
        B
      </text>
      <text
        x={Math.min(W - 44, Math.max(40, sim.splitX))}
        y={H - 8}
        textAnchor="middle"
        fill="var(--muted, #7B7263)"
        fontSize="8.5"
        fontFamily="var(--font-mono)"
      >
        x = {sim.xSplit} m
      </text>
    </g>
  )
}

/* ---------- 4. Physics: Inclined Plane + Force Vectors + Energy Inset ---------- */

function InclineBlockSpecimen({ params }: { params?: Record<string, number> }) {
  const geo = useMemo(() => {
    const thetaDeg = Number.isFinite(params?.theta_deg) ? Number(params!.theta_deg) : 30
    const clampedDeg = Math.max(16, Math.min(50, thetaDeg))
    const theta = (clampedDeg * Math.PI) / 180
    const mu = Number.isFinite(params?.mu) ? Number(params!.mu) : 0.2
    const v0 = Number.isFinite(params?.v0) ? Number(params!.v0) : 1.5
    const m = Number.isFinite(params?.m) ? Number(params!.m) : 2
    const L = Number.isFinite(params?.L) ? Number(params!.L) : 6
    const g = 9.8

    const cos = Math.cos(theta)
    const sin = Math.sin(theta)
    const len = Math.min(144 / cos, 92 / sin)
    const x0 = 26
    const y0 = 144 - len * sin
    const x1 = x0 + len * cos
    const y1 = 144

    // Block resting 44% down the plane
    const frac = 0.44
    const bx = x0 + len * cos * frac + 9 * sin
    const by = y0 + len * sin * frac - 9 * cos

    // Force arrows
    const mgLen = 36
    const nLen = 34 * cos
    const fLen = Math.max(18, Math.min(34, 38 * Math.max(mu, 0.22) * cos))

    // Angle arc at bottom-right vertex (x1, y1)
    const arcR = 24
    const arcStartX = x1 - arcR
    const arcStartY = y1
    const arcEndX = x1 - arcR * cos
    const arcEndY = y1 - arcR * sin

    // Energy inset box [212..302] x [34..136]
    const ix = 212
    const iy = 38
    const iw = 88
    const ih = 96
    const e0 = 0.5 * m * v0 * v0 + m * g * L * sin
    const eMax = Math.max(1, e0 * 1.08)
    const ex = (s: number) => ix + (s / L) * iw
    const ey = (e: number) => iy + ih - (Math.max(0, Math.min(eMax, e)) / eMax) * ih

    const ep0 = m * g * L * sin
    const qEnd = mu * m * g * cos * L
    const ek0 = 0.5 * m * v0 * v0
    const ekEnd = Math.max(0, e0 - qEnd)

    return {
      thetaDeg,
      clampedDeg,
      x0,
      y0,
      x1,
      y1,
      bx,
      by,
      cos,
      sin,
      mgLen,
      nLen,
      fLen,
      arcPath: `M${fmt(arcStartX)},${fmt(arcStartY)} A${arcR},${arcR} 0 0,1 ${fmt(arcEndX)},${fmt(arcEndY)}`,
      ix,
      iy,
      iw,
      ih,
      eTotY: ey(e0),
      epLine: `M${fmt(ex(0))},${fmt(ey(ep0))} L${fmt(ex(L))},${fmt(ey(0))}`,
      qLine: `M${fmt(ex(0))},${fmt(ey(0))} L${fmt(ex(L))},${fmt(ey(qEnd))}`,
      ekLine: `M${fmt(ex(0))},${fmt(ey(ek0))} L${fmt(ex(L))},${fmt(ey(ekEnd))}`,
    }
  }, [params])

  const drawVec = (x: number, y: number, dx: number, dy: number, color: string, label: string, lx: number, ly: number) => {
    const x2 = x + dx
    const y2 = y + dy
    const ang = Math.atan2(dy, dx)
    const ah = 5
    return (
      <g>
        <line x1={x} y1={y} x2={x2} y2={y2} stroke={color} strokeWidth="1.65" strokeLinecap="round" />
        <polyline
          fill="none"
          points={`${fmt(x2 - ah * Math.cos(ang - 0.48))},${fmt(y2 - ah * Math.sin(ang - 0.48))} ${fmt(x2)},${fmt(y2)} ${fmt(x2 - ah * Math.cos(ang + 0.48))},${fmt(y2 - ah * Math.sin(ang + 0.48))}`}
          stroke={color}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text x={x2 + lx} y={y2 + ly} fill={color} fontSize="9.5" fontStyle="italic" fontWeight="600" fontFamily="var(--font-serif)">
          {label}
        </text>
      </g>
    )
  }

  return (
    <g>
      {/* Inclined plane wedge */}
      <polygon
        points={`${fmt(geo.x0)},${fmt(geo.y0)} ${fmt(geo.x0)},${fmt(geo.y1)} ${fmt(geo.x1)},${fmt(geo.y1)}`}
        fill="var(--surface, #FCF9F2)"
        stroke="var(--line-strong, #C5B9A1)"
        strokeWidth="1"
      />
      <line
        x1={geo.x0}
        y1={geo.y0}
        x2={geo.x1}
        y2={geo.y1}
        stroke="var(--indigo, #23486A)"
        strokeWidth="2"
        strokeLinecap="round"
      />

      {/* Angle arc θ */}
      <path d={geo.arcPath} fill="none" stroke="var(--brass, #B67822)" strokeWidth="1.25" />
      <text
        x={geo.x1 - 28}
        y={geo.y1 - 8}
        textAnchor="end"
        fill="var(--brass, #B67822)"
        fontSize="9"
        fontStyle="italic"
        fontWeight="600"
        fontFamily="var(--font-serif)"
      >
        θ={geo.thetaDeg}°
      </text>

      {/* Block + resolved force vectors */}
      <g transform={`translate(${fmt(geo.bx)}, ${fmt(geo.by)}) rotate(${geo.clampedDeg})`}>
        <rect
          x="-13"
          y="-9"
          width="26"
          height="18"
          rx="2"
          fill="var(--surface, #FCF9F2)"
          stroke="var(--indigo, #23486A)"
          strokeWidth="1.6"
        />
      </g>
      <g className="orrery-specimen-probe transition-[filter] duration-300 group-hover:[filter:drop-shadow(0_0_3px_rgba(182,120,34,0.48))] motion-reduce:transition-none">
        {drawVec(geo.bx, geo.by, 0, geo.mgLen, 'var(--vermilion, #B84A32)', 'mg', 4, 3)}
        {drawVec(geo.bx, geo.by, geo.nLen * geo.sin, -geo.nLen * geo.cos, 'var(--brass, #B67822)', 'N', 4, -2)}
        {drawVec(geo.bx, geo.by, -geo.fLen * geo.cos, -geo.fLen * geo.sin, 'var(--indigo, #23486A)', 'f', -11, -3)}
        <circle cx={geo.bx} cy={geo.by} r="2.2" fill="var(--ink, #1B1A17)" />
      </g>

      {/* Miniature energy conservation inset */}
      <g>
        <rect
          x={geo.ix - 6}
          y={geo.iy - 16}
          width={geo.iw + 14}
          height={geo.ih + 32}
          rx="4"
          fill="var(--surface, #FCF9F2)"
          fillOpacity="0.72"
          stroke="var(--line, #DFD7C5)"
          strokeWidth="0.9"
        />
        <text x={geo.ix} y={geo.iy - 5} fill="var(--muted, #7B7263)" fontSize="8.2" fontFamily="var(--font-mono)">
          E(s) 守恒
        </text>
        <line
          x1={geo.ix}
          y1={geo.eTotY}
          x2={geo.ix + geo.iw}
          y2={geo.eTotY}
          stroke="var(--line-strong, #C5B9A1)"
          strokeWidth="0.9"
          strokeDasharray="3 2.5"
        />
        <path d={geo.epLine} fill="none" stroke="var(--indigo, #23486A)" strokeWidth="1.5" />
        <path d={geo.ekLine} fill="none" stroke="var(--brass, #B67822)" strokeWidth="1.5" />
        <path d={geo.qLine} fill="none" stroke="var(--vermilion, #B84A32)" strokeWidth="1.4" strokeDasharray="3 2" />
        <line x1={geo.ix} y1={geo.iy + geo.ih} x2={geo.ix + geo.iw} y2={geo.iy + geo.ih} stroke="var(--line-strong, #C5B9A1)" strokeWidth="0.9" />
        <line x1={geo.ix} y1={geo.iy} x2={geo.ix} y2={geo.iy + geo.ih} stroke="var(--line-strong, #C5B9A1)" strokeWidth="0.9" />
        <g fontSize="7.8" fontFamily="var(--font-mono)">
          <text x={geo.ix} y={geo.iy + geo.ih + 11} fill="var(--brass, #B67822)">Ek</text>
          <text x={geo.ix + 24} y={geo.iy + geo.ih + 11} fill="var(--indigo, #23486A)">Ep</text>
          <text x={geo.ix + 48} y={geo.iy + geo.ih + 11} fill="var(--vermilion, #B84A32)">Q</text>
        </g>
      </g>
    </g>
  )
}

/* ---------- 5. Math: Stem Scene Curve + Derivative + Critical/Zero Points ---------- */

function prettyFormulaLabel(exprLatex?: string, rawExpr?: string): string {
  let s = plainMathLabel(exprLatex || rawExpr || '')
  if (!s) return ''
  // Pretty-print SymPy's log(x) -> ln(x) and exp(x) -> eˣ
  s = s
    .replace(/\blog\s*\(/gi, 'ln(')
    .replace(/\bexp\s*\(\s*x\s*\)/gi, 'eˣ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\b([a-zA-Z])\s*\*\s*([a-zA-Z])/g, '$1$2')
    .replace(/\b([a-d])\s+(x)\b/g, '$1$2')
    .replace(/\b([a-d])\s+(eˣ)/g, '$1·$2')
  // Reorder SymPy's "- ax + ln(x) + 1" -> "ln(x) − ax + 1"
  s = s.replace(/^[-−]\s*([a-zA-Z0-9·]+)\s*\+\s*(ln\([^)]+\))(.*)$/i, '$2 − $1$3')
  // Normalize binary/leading minus signs to typographic minus (−) with clean spacing
  s = s
    .replace(/\s*\+\s*/g, ' + ')
    .replace(/(?<=[^\s(])\s*[-−]\s*/g, ' − ')
    .replace(/^-\s*/, '−')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return s.slice(0, 26)
}

function MathFunctionSpecimen({ preview }: { preview?: SpecimenPreviewData | null }) {
  const plot = useMemo(() => {
    const rawExpr = preview?.expr || 'a*exp(x) - x^2'
    const params = preview?.params ?? { a: 1 }
    const fn = compileSafeExpr(rawExpr, params) ?? ((x: number) => Math.exp(x) - x * x)

    const dom = Array.isArray(preview?.domain) && preview!.domain.length >= 2 ? preview!.domain : [-3, 3]
    const rng = Array.isArray(preview?.range) && preview!.range.length >= 2 ? preview!.range : [-4, 6]
    const xMin = Number.isFinite(dom[0]) ? Number(dom[0]) : -3
    const xMax = Number.isFinite(dom[1]) && dom[1] > xMin ? Number(dom[1]) : xMin + 6
    const yMin = Number.isFinite(rng[0]) ? Number(rng[0]) : -4
    const yMax = Number.isFinite(rng[1]) && rng[1] > yMin ? Number(rng[1]) : yMin + 10

    const padL = 22
    const padR = 20
    const padT = 28
    const padB = 20
    const plotW = W - padL - padR
    const plotH = H - padT - padB
    const toX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW
    const toY = (y: number) => padT + plotH - ((y - yMin) / (yMax - yMin)) * plotH

    const df = (x: number) => {
      const h = 1e-4 * Math.max(1, Math.abs(x))
      const y1 = fn(x + h)
      const y0 = fn(x - h)
      return Number.isFinite(y1) && Number.isFinite(y0) ? (y1 - y0) / (2 * h) : NaN
    }

    const samplePath = (evaluator: CurveFn) => {
      const segs: string[] = []
      const n = 150
      const margin = (yMax - yMin) * 0.45
      let open = false
      let prevY = NaN
      for (let i = 0; i <= n; i++) {
        const x = xMin + ((xMax - xMin) * i) / n
        const y = evaluator(x)
        const ok = Number.isFinite(y) && y >= yMin - margin && y <= yMax + margin
        if (!ok || (open && Math.abs(y - prevY) > (yMax - yMin) * 1.1)) {
          open = false
          prevY = NaN
          continue
        }
        const sx = toX(x)
        const sy = toY(y)
        segs.push(`${open ? 'L' : 'M'}${fmt(sx)},${fmt(sy)}`)
        open = true
        prevY = y
      }
      return segs.join(' ')
    }

    // Bisection helper for zeros and critical points
    const findRoots = (evaluator: CurveFn) => {
      const roots: number[] = []
      const steps = 120
      let prevX = xMin
      let prevV = evaluator(prevX)
      for (let i = 1; i <= steps; i++) {
        const curX = xMin + ((xMax - xMin) * i) / steps
        const curV = evaluator(curX)
        if (Number.isFinite(prevV) && Number.isFinite(curV)) {
          if (Math.abs(curV) < 1e-6) {
            roots.push(curX)
          } else if (prevV * curV < 0 && Math.abs(curV - prevV) < (yMax - yMin) * 8) {
            let a = prevX
            let b = curX
            let fa = prevV
            for (let k = 0; k < 24; k++) {
              const mid = (a + b) / 2
              const fm = evaluator(mid)
              if (!Number.isFinite(fm)) break
              if (fa * fm <= 0) {
                b = mid
              } else {
                a = mid
                fa = fm
              }
            }
            roots.push((a + b) / 2)
          }
        }
        prevX = curX
        prevV = curV
      }
      // Deduplicate closely spaced roots
      return roots.filter((r, idx) => idx === 0 || Math.abs(r - roots[idx - 1]) > (xMax - xMin) * 0.03).slice(0, 4)
    }

    const zeros = findRoots(fn)
      .map((x) => ({ x, y: 0, sx: toX(x), sy: toY(0) }))
      .filter((p) => p.sy >= padT && p.sy <= padT + plotH)

    const criticals = findRoots(df)
      .map((x) => {
        const y = fn(x)
        return { x, y, sx: toX(x), sy: toY(y) }
      })
      .filter((p) => Number.isFinite(p.y) && p.y >= yMin && p.y <= yMax)

    const axisX = xMin <= 0 && xMax >= 0 ? toX(0) : null
    const axisY = yMin <= 0 && yMax >= 0 ? toY(0) : null
    const formulaLabel = prettyFormulaLabel(preview?.expression_latex, rawExpr)

    return {
      padL,
      padT,
      plotW,
      plotH,
      mainPath: samplePath(fn),
      derivPath: samplePath(df),
      zeros,
      criticals,
      axisX,
      axisY,
      formulaLabel,
    }
  }, [preview])

  const clipId = useId()

  return (
    <g>
      <defs>
        <clipPath id={clipId}>
          <rect x={plot.padL} y={plot.padT} width={plot.plotW} height={plot.plotH} />
        </clipPath>
      </defs>

      {/* Axes */}
      {plot.axisY !== null && (
        <line
          x1={plot.padL}
          y1={plot.axisY}
          x2={plot.padL + plot.plotW}
          y2={plot.axisY}
          stroke="var(--line-strong, #C5B9A1)"
          strokeWidth="1"
        />
      )}
      {plot.axisX !== null && (
        <line
          x1={plot.axisX}
          y1={plot.padT}
          x2={plot.axisX}
          y2={plot.padT + plot.plotH}
          stroke="var(--line-strong, #C5B9A1)"
          strokeWidth="1"
        />
      )}

      {/* Clipped curves */}
      <g clipPath={`url(#${clipId})`}>
        <path
          d={plot.derivPath}
          fill="none"
          stroke="var(--brass, #B67822)"
          strokeWidth="1.35"
          strokeDasharray="4 3"
          strokeOpacity="0.68"
        />
        <path
          d={plot.mainPath}
          fill="none"
          stroke="var(--indigo, #23486A)"
          strokeWidth="2.15"
          strokeLinecap="round"
        />
      </g>

      {/* Critical points & zeros in vermilion */}
      <g className="orrery-specimen-probe transition-[filter] duration-300 group-hover:[filter:drop-shadow(0_0_3px_rgba(182,120,34,0.48))] motion-reduce:transition-none">
        {plot.criticals.map((pt, idx) => (
          <g key={`c-${idx}`}>
            {plot.axisY !== null && (
              <line
                x1={pt.sx}
                y1={pt.sy}
                x2={pt.sx}
                y2={plot.axisY}
                stroke="var(--vermilion, #B84A32)"
                strokeWidth="0.9"
                strokeDasharray="2.5 2.5"
                strokeOpacity="0.6"
              />
            )}
            <circle
              cx={pt.sx}
              cy={pt.sy}
              r="3.4"
              fill="var(--surface, #FCF9F2)"
              stroke="var(--vermilion, #B84A32)"
              strokeWidth="1.7"
            />
          </g>
        ))}
        {plot.zeros.map((pt, idx) => (
          <circle
            key={`z-${idx}`}
            cx={pt.sx}
            cy={pt.sy}
            r="3"
            fill="var(--vermilion, #B84A32)"
            stroke="var(--surface, #FCF9F2)"
            strokeWidth="1"
          />
        ))}
      </g>

      {/* Subtle formula plate & legend (generous inset padding clear of corner brackets) */}
      {plot.formulaLabel && (
        <text
          x={18}
          y={20}
          fill="var(--ink-2, #4A443A)"
          fontSize="9.5"
          fontFamily="var(--font-serif)"
        >
          {plot.formulaLabel}
        </text>
      )}
      <g fontSize="8.2" fontFamily="var(--font-serif)" fontStyle="italic">
        <text x={W - 18} y={20} textAnchor="end" fill="var(--brass, #B67822)">
          f&apos;(x)
        </text>
        <text x={W - 46} y={20} textAnchor="end" fill="var(--indigo, #23486A)">
          f(x)
        </text>
      </g>
    </g>
  )
}

/* ---------- 6. Sandbox / Fallback: Copperplate Orbital Reticle ---------- */

function OrbitalReticleSpecimen() {
  const curve = useMemo(() => {
    const pts: string[] = []
    const steps = 160
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * Math.PI * 2
      const x = W / 2 + 86 * Math.cos(3 * t + 0.5)
      const y = H / 2 + 54 * Math.sin(2 * t)
      pts.push(`${i === 0 ? 'M' : 'L'}${fmt(x)},${fmt(y)}`)
    }
    return pts.join(' ') + ' Z'
  }, [])

  const markerT = 0.65
  const mx = W / 2 + 86 * Math.cos(3 * markerT + 0.5)
  const my = H / 2 + 54 * Math.sin(2 * markerT)

  return (
    <g>
      {[28, 52, 74].map((r) => (
        <circle
          key={r}
          cx={W / 2}
          cy={H / 2}
          r={r}
          fill="none"
          stroke="var(--line, #DFD7C5)"
          strokeWidth="0.8"
          strokeDasharray={r === 52 ? '3 3' : undefined}
        />
      ))}
      <line x1={W / 2 - 96} y1={H / 2} x2={W / 2 + 96} y2={H / 2} stroke="var(--line-strong, #C5B9A1)" strokeWidth="0.75" />
      <line x1={W / 2} y1={16} x2={W / 2} y2={H - 16} stroke="var(--line-strong, #C5B9A1)" strokeWidth="0.75" />
      <path d={curve} fill="none" stroke="var(--indigo, #23486A)" strokeWidth="1.9" strokeOpacity="0.9" />
      <g className="orrery-specimen-probe transition-[filter] duration-300 group-hover:[filter:drop-shadow(0_0_3px_rgba(182,120,34,0.48))] motion-reduce:transition-none">
        <circle cx={W / 2} cy={H / 2} r="3" fill="var(--vermilion, #B84A32)" />
        <circle cx={mx} cy={my} r="4" fill="var(--brass, #B67822)" stroke="var(--surface, #FCF9F2)" strokeWidth="1.2" />
      </g>
    </g>
  )
}

/* ---------- Main Copperplate Specimen Wrapper ---------- */

function inferMoleculeIdFromText(text: string): string | undefined {
  if (/甲烷|CH4|CH₄/i.test(text)) return 'CH4'
  if (/苯|C6H6|C₆H₆/i.test(text)) return 'C6H6'
  if (/水分子|H2O|H₂O/i.test(text)) return 'H2O'
  if (/氨分子|NH3|NH₃/i.test(text)) return 'NH3'
  if (/二氧化碳|CO2|CO₂/i.test(text)) return 'CO2'
  if (/乙烯|C2H4|C₂H₄/i.test(text)) return 'C2H4'
  if (/乙醇|C2H5OH|C₂H₅OH/i.test(text)) return 'C2H5OH'
  return undefined
}

export const SpecimenPreview = memo(function SpecimenPreview({
  subject,
  artifactKind,
  preview,
  title = '',
  className = '',
}: SpecimenPreviewProps) {
  const gridId = useId()
  const kind = preview?.kind || artifactKind
  const modelKind = preview?.model_kind
  const hintText = `${title} ${preview?.subtitle || ''}`

  const mentionsEM = /电场|平抛|粒子|磁场|洛伦兹|回旋|偏转/.test(hintText)
  const mentionsIncline = /斜面|滑块|摩擦|倾角/.test(hintText)
  const mentionsMolecule = /分子|构型|甲烷|苯|键角|杂化|VSEPR/i.test(hintText)
  const mentionsEquilibrium = /平衡|合成氨|催化|速率|转化率|勒夏特列/.test(hintText)

  const emParams =
    preview?.params && ('E' in preview.params || 'B' in preview.params || 'q_over_m' in preview.params)
      ? preview.params
      : undefined
  const inclineParams =
    preview?.params && ('theta_deg' in preview.params || 'mu' in preview.params || 'L' in preview.params)
      ? preview.params
      : undefined

  let body: React.JSX.Element
  let ariaLabel = '科学实验铜版示意图'

  if (kind === 'chemistry_scene' || subject === 'chemistry') {
    const isMolecule =
      modelKind === 'molecule_3d' ||
      Boolean(preview?.molecule_id) ||
      (mentionsMolecule && !mentionsEquilibrium)
    if (isMolecule) {
      const resolvedMol = preview?.molecule_id || inferMoleculeIdFromText(hintText)
      body = <MoleculeSpecimen moleculeId={resolvedMol} />
      ariaLabel = `${resolvedMol || 'C6H6'} 三维分子构型示意图`
    } else {
      body = <EquilibriumSpecimen params={preview?.params} />
      ariaLabel = '化学平衡速率与浓度曲线示意图'
    }
  } else if (kind === 'physics_scene' || subject === 'physics') {
    const titleMentionsEM = /电场|平抛|粒子|磁场|洛伦兹|回旋|偏转/.test(title)
    const titleMentionsIncline = /斜面|滑块|摩擦|倾角/.test(title)
    const useEM =
      modelKind === 'electric_parabola' ||
      modelKind === 'charged_particle_em' ||
      (titleMentionsEM && !titleMentionsIncline) ||
      (mentionsEM && !mentionsIncline) ||
      (modelKind !== 'incline_block_energy' && !mentionsIncline)
    if (useEM) {
      body = <ChargedParticleSpecimen params={emParams} />
      ariaLabel = '带电粒子在电磁组合场中的运动轨迹示意图'
    } else {
      body = <InclineBlockSpecimen params={inclineParams} />
      ariaLabel = '斜面滑块受力与能量守恒示意图'
    }
  } else if (kind === 'stem_scene' || subject === 'math') {
    body = <MathFunctionSpecimen preview={preview} />
    ariaLabel = '函数曲线与导数极值示意图'
  } else if (mentionsEM && !mentionsIncline) {
    body = <ChargedParticleSpecimen params={emParams} />
    ariaLabel = '带电粒子在电磁组合场中的运动轨迹示意图'
  } else if (mentionsIncline) {
    body = <InclineBlockSpecimen params={inclineParams} />
    ariaLabel = '斜面滑块受力与能量守恒示意图'
  } else if (mentionsMolecule && !mentionsEquilibrium) {
    const resolvedMol = inferMoleculeIdFromText(hintText)
    body = <MoleculeSpecimen moleculeId={resolvedMol} />
    ariaLabel = `${resolvedMol || 'C6H6'} 三维分子构型示意图`
  } else if (mentionsEquilibrium) {
    body = <EquilibriumSpecimen params={preview?.params} />
    ariaLabel = '化学平衡速率与浓度曲线示意图'
  } else {
    body = <OrbitalReticleSpecimen />
  }

  return (
    <div
      className={
        'orrery-specimen relative w-full aspect-[16/9] overflow-hidden rounded-[var(--radius-md,10px)] border border-[var(--line,#DFD7C5)] bg-[var(--surface-2,#EFE8D9)] ' +
        className
      }
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-full block select-none"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <pattern id={gridId} width="20" height="20" patternUnits="userSpaceOnUse">
            <circle cx="10" cy="10" r="0.65" fill="var(--line-strong, #C5B9A1)" opacity="0.48" />
          </pattern>
        </defs>

        {/* Drafting-paper micro-grid */}
        <rect x="0" y="0" width={W} height={H} fill={`url(#${gridId})`} />

        {/* Subtle corner copperplate registration ticks */}
        <g stroke="var(--line-strong, #C5B9A1)" strokeWidth="0.9" fill="none" opacity="0.72">
          <path d="M8,15 L8,8 L15,8" />
          <path d={`M${W - 15},8 L${W - 8},8 L${W - 8},15`} />
          <path d={`M8,${H - 15} L8,${H - 8} L15,${H - 8}`} />
          <path d={`M${W - 15},${H - 8} L${W - 8},${H - 8} L${W - 8},${H - 15}`} />
        </g>

        {body}
      </svg>

      {/* Subtle warm archival copperplate sheen on card hover */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100 motion-reduce:hidden"
        style={{
          background:
            'linear-gradient(120deg, transparent 18%, rgba(182, 120, 34, 0.09) 50%, transparent 82%)',
        }}
      />
    </div>
  )
})

export default SpecimenPreview
