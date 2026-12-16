import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Share2,
  X,
} from "lucide-react"
import { MathText } from "./MathText"
import {
  BrassRulerSlider,
  FolioTabs,
  NumberTicker,
  NumberTickerGroup,
  OriginPopover,
  ScholarCitation,
  TactileButton,
  useTactileFeedback,
  type BrassRulerSliderAccent,
} from "./design"
import "./stem.css"

type Values = Record<string, number>

export type ChemistryParamSpec = {
  name: string
  label: string
  unit: string
  min: number
  max: number
  step: number
  value: number
}
export type ChemistryAtomSpec = { el: string; x: number; y: number; z: number }
export type ChemistryBondSpec = { a: number; b: number; order: number }
type Entry = { id: string; formula: string; name: string }
export type ChemistryMoleculeSpec = Entry & {
  geometry: string
  hybridization: string
  polarity: string
  bond_angle_deg: number
  atoms: ChemistryAtomSpec[]
  bonds: ChemistryBondSpec[]
  catalog: Entry[]
}
export type ChemistryVerificationBadge = {
  level: "L3"
  verified: boolean
  label: string
  scope_notice: string
  metrics: {
    kp: number | null
    conversion_pct: number | null
    eq_n2: number | null
    eq_h2: number | null
    eq_nh3: number | null
    atom_residual: number
    mass_action_residual: number | null
    bond_angle_deg: number | null
    geometry: string | null
    hybridization: string | null
    polarity: string | null
  }
  checks: { name: string; passed: boolean; detail: string }[]
  error: string | null
}
export type ChemistrySceneSpec = {
  kind: "chemistry_lab"
  model_kind: "equilibrium_shift" | "molecule_3d"
  title: string
  subtitle: string
  params: ChemistryParamSpec[]
  molecule: ChemistryMoleculeSpec | null
  poe_prompt: string
  verification: ChemistryVerificationBadge
}
export type ChemistrySceneLiveState = {
  scene: ChemistrySceneSpec
  verification: ChemistryVerificationBadge
  dirty: boolean
}
type Props = {
  scene: ChemistrySceneSpec
  embedded?: boolean
  onClose?: () => void
  onObserved?: (summary: string) => void
  onShare?: (scene: ChemistrySceneSpec, opts?: { isPublicGallery?: boolean }) => void | Promise<void>
  onVerifyChemistry?: (
    modelKind: ChemistrySceneSpec["model_kind"],
    payload: { params?: Values; molecule_id?: string },
  ) => Promise<ChemistryVerificationBadge>
  onStateChange?: (state: ChemistrySceneLiveState) => void
}

function molecule(
  id: string,
  name: string,
  geometry: string,
  hybridization: string,
  polarity: string,
  bond_angle_deg: number,
  xyz: [string, number, number, number][],
  edges: [number, number, number][],
): ChemistryMoleculeSpec {
  return {
    id,
    formula: id,
    name,
    geometry,
    hybridization,
    polarity,
    bond_angle_deg,
    atoms: xyz.map(([el, x, y, z]) => ({ el, x, y, z })),
    bonds: edges.map(([a, b, order]) => ({ a, b, order })),
    catalog: [],
  }
}

// Snapshot of the verifier's idealized coordinates, in Å. Bond order 1.5 denotes aromaticity.
const structures: ChemistryMoleculeSpec[] = [
  molecule(
    "CH4",
    "甲烷",
    "正四面体",
    "sp³",
    "非极性",
    109.5,
    [
      ["C", 0, 0, 0],
      ["H", 0.6293117934166922, 0.6293117934166922, 0.6293117934166922],
      ["H", 0.6293117934166922, -0.6293117934166922, -0.6293117934166922],
      ["H", -0.6293117934166922, 0.6293117934166922, -0.6293117934166922],
      ["H", -0.6293117934166922, -0.6293117934166922, 0.6293117934166922],
    ],
    [
      [0, 1, 1],
      [0, 2, 1],
      [0, 3, 1],
      [0, 4, 1],
    ],
  ),
  molecule(
    "H2O",
    "水",
    "V形",
    "sp³",
    "极性",
    104.5,
    [
      ["O", 0, 0, 0],
      ["H", -0.7574806116466019, 0.5865041542730024, 0],
      ["H", 0.7574806116466019, 0.5865041542730024, 0],
    ],
    [
      [0, 1, 1],
      [0, 2, 1],
    ],
  ),
  molecule(
    "NH3",
    "氨气",
    "三角锥形",
    "sp³",
    "极性",
    107.3,
    [
      ["N", 0, 0, 0],
      ["H", 0.9411690223821012, 0, -0.37194740395426873],
      ["H", -0.4705845111910504, 0.8150762826378646, -0.37194740395426873],
      ["H", -0.470584511191051, -0.8150762826378644, -0.37194740395426873],
    ],
    [
      [0, 1, 1],
      [0, 2, 1],
      [0, 3, 1],
    ],
  ),
  molecule(
    "CO2",
    "二氧化碳",
    "直线形",
    "sp",
    "非极性",
    180,
    [
      ["O", -1.16, 0, 0],
      ["C", 0, 0, 0],
      ["O", 1.16, 0, 0],
    ],
    [
      [0, 1, 2],
      [1, 2, 2],
    ],
  ),
  molecule(
    "C2H4",
    "乙烯",
    "平面形",
    "sp²",
    "非极性",
    120,
    [
      ["C", -0.67, 0, 0],
      ["C", 0.67, 0, 0],
      ["H", -1.215, -0.9439676901250381, 0],
      ["H", -1.215, 0.9439676901250381, 0],
      ["H", 1.215, -0.9439676901250381, 0],
      ["H", 1.215, 0.9439676901250381, 0],
    ],
    [
      [0, 1, 2],
      [0, 2, 1],
      [0, 3, 1],
      [1, 4, 1],
      [1, 5, 1],
    ],
  ),
  molecule(
    "C6H6",
    "苯",
    "平面正六边形",
    "sp²",
    "非极性",
    120,
    [
      ["C", 1.397, 0, 0],
      ["C", 0.6985000000000001, 1.2098374890868608, 0],
      ["C", -0.6984999999999997, 1.2098374890868608, 0],
      ["C", -1.397, 1.7108315784088525e-16, 0],
      ["C", -0.6985000000000007, -1.2098374890868606, 0],
      ["C", 0.6985000000000001, -1.2098374890868608, 0],
      ["H", 2.487, 0, 0],
      ["H", 1.2435000000000003, 2.153805179211899, 0],
      ["H", -1.2434999999999996, 2.1538051792118993, 0],
      ["H", -2.487, 3.0456965894794675e-16, 0],
      ["H", -1.2435000000000012, -2.1538051792118984, 0],
      ["H", 1.2435000000000003, -2.153805179211899, 0],
    ],
    [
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
  ),
  molecule(
    "C2H5OH",
    "乙醇",
    "四面体骨架+羟基",
    "sp³",
    "极性",
    109.5,
    [
      ["C", 0, 0, 0],
      ["C", 0.8775724091682313, 0.8775724091682313, 0.8775724091682313],
      ["O", 0.05196152422706635, 1.7031832941093963, 1.7031832941093963],
      ["H", 0.6293117934166922, -0.6293117934166922, -0.6293117934166922],
      ["H", -0.6293117934166922, 0.6293117934166922, -0.6293117934166922],
      ["H", -0.6293117934166922, -0.6293117934166922, 0.6293117934166922],
      ["H", 1.5068842025849234, 0.24826061575153913, 1.5068842025849234],
      ["H", 1.5068842025849234, 1.5068842025849234, 0.24826061575153913],
      ["H", -0.7440135712369141, 1.184757567107236, 1.8419579783403064],
    ],
    [
      [0, 1, 1],
      [1, 2, 1],
      [0, 3, 1],
      [0, 4, 1],
      [0, 5, 1],
      [1, 6, 1],
      [1, 7, 1],
      [2, 8, 1],
    ],
  ),
]
const catalog = structures.map(({ id, name, formula: f }) => ({ id, name, formula: f }))
const formula = (s: string) => s.replace(/\d/g, (n) => "₀₁₂₃₄₅₆₇₈₉"[Number(n)])

// Exact Van 't Hoff + Bisection Equilibrium Solver (UNTOUCHED)
function equilibrium({ temp_k: T, pressure_atm: P, n_n2: n, n_h2: h, catalyst }: Values) {
  const kp = 0.08 * Math.exp((92400 / 8.314) * (1 / T - 1 / 673))
  let lo = 0,
    hi = Math.min(n, h / 3)
  for (let i = 0; i < 80; i++) {
    const x = (lo + hi) / 2,
      s = P / (n + h - 2 * x)
    if (x === lo || x === hi) break
    if (h <= 3 * x || (2 * x * s) ** 2 / ((n - x) * s * ((h - 3 * x) * s) ** 3) >= kp) hi = x
    else lo = x
  }
  const residual = Math.max(Math.abs(2 * (n - lo) + 2 * lo - 2 * n), Math.abs(2 * (h - 3 * lo) + 6 * lo - 2 * h))
  // Constant pressure: volume follows total moles. Time is in units of uncatalysed τ.
  const total = (P / (0.082057 * T)) * 1000
  function at(t: number) {
    const x = lo * (1 - Math.exp(-t * catalyst))
    return [n - x, h - 3 * x, 2 * x].map((v) => (v * total) / (n + h - 2 * x))
  }
  return { kp, residual, at, total, conversion: (100 * lo) / n, time: Math.log(100) / catalyst }
}

type SimResult = ReturnType<typeof equilibrium>
type ProjectedAtom = { idx: number; x: number; y: number; z: number; r: number; el: string }

const T_MAX = 8

function getPlotPad(w: number, h: number) {
  const compact = h < 270 || w < 460
  return compact
    ? { left: 46, right: 42, top: 44, bottom: 32, handleY: 25 }
    : { left: 56, right: 56, top: 52, bottom: 44, handleY: 24 }
}

function cleanPrompt(text: string): string {
  return text.replace(/\bPOE-?T\b\s*[:：·\-—]?\s*/gi, "").trim()
}

const PRIMARY_NAMES = new Set(["temp_k", "pressure_atm", "catalyst"])
const PARAM_META: Record<string, { symbol: string; accent: BrassRulerSliderAccent }> = {
  temp_k: { symbol: "T", accent: "vermilion" },
  pressure_atm: { symbol: "P", accent: "indigo" },
  catalyst: { symbol: "cat", accent: "brass" },
  n_n2: { symbol: "n₀(N₂)", accent: "indigo" },
  n_h2: { symbol: "n₀(H₂)", accent: "brass" },
}

function valuesEqual(a: Values | null, b: Values): boolean {
  if (!a) return false
  const keys = Object.keys(b)
  return keys.every((k) => Math.abs((a[k] ?? NaN) - b[k]) < 1e-9)
}

function formatKpCompact(kp: number): string {
  if (!Number.isFinite(kp)) return "—"
  if (kp >= 0.001 && kp < 10000) return Number(kp.toPrecision(4)).toString()
  return kp.toExponential(2)
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

function plotEquilibrium(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  sim: SimResult,
  baselineSim: SimResult | null,
  baselineLabel: string,
  liveLabel: string,
  probeTime: number,
  hoveringProbe: boolean,
  draggingProbe: boolean,
  showWhisper: boolean,
  color: (key: string, fallback: string) => string,
) {
  const pad = getPlotPad(w, h)
  const left = pad.left
  const right = w - pad.right
  const top = pad.top
  const bottom = h - pad.bottom
  const plotW = Math.max(40, right - left)
  const plotH = Math.max(40, bottom - top)

  const maxC = Math.max(sim.total, baselineSim ? baselineSim.total : 0, 1e-6)
  const xOf = (t: number) => left + (plotW * Math.max(0, Math.min(T_MAX, t))) / T_MAX
  const yOf = (c: number) => bottom - (plotH * Math.max(0, Math.min(maxC, c))) / maxC

  const cIndigo = color("indigo", "#23486A")
  const cBrass = color("brass", "#B67822")
  const cVermilion = color("vermilion", "#B84A32")
  const cEmerald = color("emerald", "#2B6E57")
  const cInk = color("ink", "#1B1A17")
  const cInk2 = color("ink-2", "#4A443A")
  const cMuted = color("muted", "#7B7263")
  const cLine = color("line", "#DFD7C5")
  const cLineStrong = color("line-strong", "#C5B9A1")
  const cSurface = color("surface", "#FCF9F2")
  const cBrassHi = color("brass-hi", "#DFAA55")
  const cBrassLo = color("brass-lo", "#8C5913")
  const cBrassRim = color("brass-rim", "#6E450C")
  const monoFont = "11px 'JetBrains Mono', ui-monospace, monospace"
  const sansFont = "11.5px 'Inter', -apple-system, 'PingFang SC', sans-serif"

  const speciesColors = [cIndigo, cBrass, cVermilion]
  const speciesNames = ["N₂", "H₂", "NH₃"]

  // Subtle horizontal copperplate grid lines + Y-axis numeric ticks
  ctx.font = monoFont
  for (let i = 0; i <= 4; i++) {
    const cVal = (maxC * i) / 4
    const py = yOf(cVal)
    ctx.strokeStyle = i === 0 ? cLineStrong : cLine
    ctx.lineWidth = i === 0 ? 1.15 : 0.85
    ctx.beginPath()
    ctx.moveTo(left, py)
    ctx.lineTo(right, py)
    ctx.stroke()

    ctx.fillStyle = cMuted
    ctx.textAlign = "right"
    ctx.textBaseline = "middle"
    ctx.fillText(cVal >= 100 ? cVal.toFixed(0) : cVal.toFixed(1), left - 9, py)
  }

  // Left vertical axis spine & bottom time ticks (0, 2, 4, 6, 8)
  ctx.strokeStyle = cLineStrong
  ctx.lineWidth = 1.15
  ctx.beginPath()
  ctx.moveTo(left, top)
  ctx.lineTo(left, bottom)
  ctx.stroke()

  for (let t = 0; t <= T_MAX; t += 1) {
    const px = xOf(t)
    const isMajor = t % 2 === 0
    ctx.strokeStyle = isMajor ? cLineStrong : cLine
    ctx.lineWidth = isMajor ? 1 : 0.75
    ctx.beginPath()
    ctx.moveTo(px, bottom)
    ctx.lineTo(px, bottom + (isMajor ? 5 : 3))
    ctx.stroke()
    if (isMajor) {
      ctx.fillStyle = cMuted
      ctx.textAlign = "center"
      ctx.textBaseline = "top"
      ctx.fillText(String(t), px, bottom + 8)
    }
  }

  // Axis captions
  ctx.font = pad.top <= 44 ? "10.5px 'Inter', -apple-system, 'PingFang SC', sans-serif" : sansFont
  ctx.fillStyle = cMuted
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillText("浓度 / mmol·L⁻¹", 8, pad.top <= 44 ? 4 : 8)
  ctx.textAlign = "right"
  ctx.textBaseline = "bottom"
  ctx.fillText("时间 / τ₀", w - 10, h - (pad.bottom <= 34 ? 4 : 7))

  // Baseline ghost curves (dashed copperplate)
  let bx99Pos: number | null = null
  if (baselineSim) {
    // Baseline 99% vertical hairline
    if (baselineSim.time <= T_MAX) {
      const bx99 = xOf(baselineSim.time)
      bx99Pos = bx99
      ctx.save()
      ctx.setLineDash([3, 4])
      ctx.strokeStyle = cMuted
      ctx.globalAlpha = 0.5
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(bx99, top)
      ctx.lineTo(bx99, bottom)
      ctx.stroke()
      ctx.restore()
    }

    // Dashed baseline species curves
    for (let i = 0; i < 3; i++) {
      ctx.save()
      ctx.strokeStyle = speciesColors[i]
      ctx.globalAlpha = 0.42
      ctx.lineWidth = 1.65
      ctx.setLineDash([5, 4])
      ctx.beginPath()
      for (let j = 0; j <= 320; j++) {
        const t = (T_MAX * j) / 320
        const ptX = xOf(t)
        const ptY = yOf(baselineSim.at(t)[i])
        if (j === 0) ctx.moveTo(ptX, ptY)
        else ctx.lineTo(ptX, ptY)
      }
      ctx.stroke()
      ctx.restore()
    }
  }

  // Current 99% equilibrium time hairline
  let x99Pos: number | null = null
  const timeChanged = baselineSim ? Math.abs(sim.time - baselineSim.time) > 0.02 : false
  if (sim.time <= T_MAX) {
    const x99 = xOf(sim.time)
    x99Pos = x99
    ctx.save()
    ctx.setLineDash([4, 4])
    ctx.strokeStyle = timeChanged ? cVermilion : cEmerald
    ctx.globalAlpha = 0.72
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(x99, top)
    ctx.lineTo(x99, bottom)
    ctx.stroke()
    ctx.restore()
  }

  // Live solid copperplate curves
  for (let i = 0; i < 3; i++) {
    ctx.save()
    ctx.strokeStyle = speciesColors[i]
    ctx.lineWidth = 2.45
    ctx.lineJoin = "round"
    ctx.lineCap = "round"
    ctx.beginPath()
    for (let j = 0; j <= 360; j++) {
      const t = (T_MAX * j) / 360
      const ptX = xOf(t)
      const ptY = yOf(sim.at(t)[i])
      if (j === 0) ctx.moveTo(ptX, ptY)
      else ctx.lineTo(ptX, ptY)
    }
    ctx.stroke()
    ctx.restore()
  }

  // Crisp non-overlapping equilibrium pills inside upper plot lane (below top brass rail)
  const drawPlotPill = (cx: number, cy: number, text: string, strokeCol: string, textCol: string) => {
    ctx.font = monoFont
    const pw = ctx.measureText(text).width + 12
    const ph = 18
    const rx = Math.max(left + 18, Math.min(right - pw - 4, cx - pw / 2))
    const ry = cy - ph / 2
    roundRectPath(ctx, rx, ry, pw, ph, 4)
    ctx.fillStyle = cSurface
    ctx.globalAlpha = 0.92
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.lineWidth = 0.9
    ctx.strokeStyle = strokeCol
    ctx.stroke()
    ctx.fillStyle = textCol
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(text, rx + pw / 2, cy + 0.5)
  }

  if (bx99Pos !== null) {
    const closeToLive = x99Pos !== null && Math.abs(bx99Pos - x99Pos) < 92
    drawPlotPill(bx99Pos, closeToLive ? top + 34 : top + 14, baselineLabel, cLineStrong, cMuted)
  }
  if (x99Pos !== null) {
    const tagText = timeChanged ? `${liveLabel} · 99%` : `99% · ${sim.time.toFixed(2)}τ₀`
    drawPlotPill(
      x99Pos,
      top + 14,
      tagText,
      timeChanged ? cVermilion : cEmerald,
      timeChanged ? cVermilion : cEmerald,
    )
  }

  // Anti-collision right-margin direct curve labels
  const endVals = sim.at(T_MAX)
  const labelItems = [0, 1, 2]
    .map((i) => ({ idx: i, y: yOf(endVals[i]), color: speciesColors[i], name: speciesNames[i] }))
    .sort((a, b) => a.y - b.y)
  for (let k = 1; k < labelItems.length; k++) {
    if (labelItems[k].y - labelItems[k - 1].y < 14) {
      labelItems[k].y = Math.min(bottom - 6, labelItems[k - 1].y + 14)
    }
  }
  ctx.font = "600 11.5px 'Inter', -apple-system, sans-serif"
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  for (const item of labelItems) {
    ctx.fillStyle = item.color
    ctx.fillText(item.name, right + 8, item.y)
  }

  // --- Directly Draggable Brass Time Probe (Dedicated top rail, zero overlap!) ---
  const px = xOf(probeTime)
  const probeConc = sim.at(probeTime)
  const handleY = pad.handleY

  // Vertical brass hairline
  ctx.save()
  ctx.strokeStyle = cBrass
  ctx.lineWidth = draggingProbe ? 2.1 : 1.55
  ctx.globalAlpha = draggingProbe ? 0.96 : 0.85
  ctx.beginPath()
  ctx.moveTo(px, handleY + 9)
  ctx.lineTo(px, bottom)
  ctx.stroke()
  ctx.restore()

  // Intersection beads on live curves
  for (let i = 0; i < 3; i++) {
    const py = yOf(probeConc[i])
    ctx.beginPath()
    ctx.arc(px, py, draggingProbe ? 5.2 : 4.4, 0, Math.PI * 2)
    ctx.fillStyle = cSurface
    ctx.fill()
    ctx.lineWidth = 2.2
    ctx.strokeStyle = speciesColors[i]
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(px, py, 2.2, 0, Math.PI * 2)
    ctx.fillStyle = speciesColors[i]
    ctx.fill()
  }

  // Circular machined brass handle at top of probe
  const handleR = draggingProbe ? 9.5 : hoveringProbe ? 8.8 : 7.8
  if (hoveringProbe || draggingProbe) {
    ctx.beginPath()
    ctx.arc(px, handleY, handleR + 4.5, 0, Math.PI * 2)
    ctx.fillStyle = cBrass
    ctx.globalAlpha = draggingProbe ? 0.22 : 0.14
    ctx.fill()
    ctx.globalAlpha = 1
  }
  const brassGrad = ctx.createRadialGradient(
    px - handleR * 0.3,
    handleY - handleR * 0.35,
    1,
    px,
    handleY,
    handleR,
  )
  brassGrad.addColorStop(0, cBrassHi)
  brassGrad.addColorStop(0.6, cBrass)
  brassGrad.addColorStop(1, cBrassLo)
  ctx.beginPath()
  ctx.arc(px, handleY, handleR, 0, Math.PI * 2)
  ctx.fillStyle = brassGrad
  ctx.fill()
  ctx.lineWidth = 1.25
  ctx.strokeStyle = cBrassRim
  ctx.stroke()

  // Specular grip mark inside brass knob
  ctx.beginPath()
  ctx.arc(px, handleY, 2.1, 0, Math.PI * 2)
  ctx.fillStyle = cSurface
  ctx.globalAlpha = 0.82
  ctx.fill()
  ctx.globalAlpha = 1

  // Readout pill beside brass knob (`2.30 τ₀`, plus live NH₃ readout while dragging on compact canvas)
  const pillText =
    draggingProbe && pad.top <= 44
      ? `${probeTime.toFixed(2)} τ₀ · NH₃ ${probeConc[2].toFixed(1)}`
      : `${probeTime.toFixed(2)} τ₀`
  ctx.font = "600 11px 'JetBrains Mono', ui-monospace, monospace"
  const pillW = ctx.measureText(pillText).width + 14
  const pillH = 20
  const placeLeft = px + handleR + 8 + pillW > right
  const pillX = placeLeft ? px - handleR - 8 - pillW : px + handleR + 8
  const pillY = handleY - pillH / 2
  roundRectPath(ctx, pillX, pillY, pillW, pillH, 10)
  ctx.fillStyle = cSurface
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = cBrass
  ctx.stroke()
  ctx.fillStyle = cInk
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(pillText, pillX + pillW / 2, handleY + 0.5)

  // Subtle whisper hint on top rail until first drag (`⇄ 拖动时间探针`)
  if (showWhisper && !draggingProbe) {
    const hintText = "⇄ 拖动时间探针"
    ctx.font = "500 11px 'Inter', -apple-system, 'PingFang SC', sans-serif"
    const hw = ctx.measureText(hintText).width + 16
    const hh = 20
    const rightSpace = right - (pillX + pillW + 8)
    const hx =
      !placeLeft && rightSpace >= hw
        ? pillX + pillW + 8
        : Math.max(left + 6, Math.min(right - hw - 6, px + (placeLeft ? -hw - 10 : 12)))
    const hy = !placeLeft && rightSpace >= hw ? handleY - hh / 2 : top + 34
    roundRectPath(ctx, hx, hy, hw, hh, 10)
    ctx.fillStyle = cSurface
    ctx.globalAlpha = 0.94
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.lineWidth = 1
    ctx.strokeStyle = cLineStrong
    ctx.stroke()
    ctx.fillStyle = cInk2
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(hintText, hx + hw / 2, hy + hh / 2 + 0.5)
  }
}

// --- 3D Molecule Geometry & Archival Mineral Renderer ---
function isBonded(mol: ChemistryMoleculeSpec, i: number, j: number): boolean {
  return mol.bonds.some((b) => (b.a === i && b.b === j) || (b.a === j && b.b === i))
}

function atomDistance(a: ChemistryAtomSpec, b: ChemistryAtomSpec): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

function resolveAngleTriple(
  mol: ChemistryMoleculeSpec,
  selected: number[],
): { a: number; vertex: number; b: number; deg: number } | null {
  if (selected.length !== 3) return null
  const [i, j, k] = selected
  let vertex = j,
    a = i,
    b = k
  if (isBonded(mol, j, i) && isBonded(mol, j, k)) {
    vertex = j
    a = i
    b = k
  } else if (isBonded(mol, i, j) && isBonded(mol, i, k)) {
    vertex = i
    a = j
    b = k
  } else if (isBonded(mol, k, i) && isBonded(mol, k, j)) {
    vertex = k
    a = i
    b = j
  }
  const av = mol.atoms[vertex],
    aa = mol.atoms[a],
    ab = mol.atoms[b]
  if (!av || !aa || !ab) return null
  const ux = aa.x - av.x,
    uy = aa.y - av.y,
    uz = aa.z - av.z
  const vx = ab.x - av.x,
    vy = ab.y - av.y,
    vz = ab.z - av.z
  const lu = Math.hypot(ux, uy, uz)
  const lv = Math.hypot(vx, vy, vz)
  if (lu < 1e-8 || lv < 1e-8) return null
  const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lu * lv)))
  return { a, vertex, b, deg: (Math.acos(cos) * 180) / Math.PI }
}

const MINERALS: Record<string, { hi: string; mid: string; lo: string; label: string }> = {
  C: { hi: "#787a7e", mid: "#47494d", lo: "#22252b", label: "#FAF6EE" },
  H: { hi: "#FFFFFF", mid: "#ECE4D4", lo: "#AEA694", label: "#2A2721" },
  O: { hi: "#E89B7C", mid: "#C05838", lo: "#7A2E1A", label: "#FFF9F2" },
  N: { hi: "#7FA5CE", mid: "#2F5682", lo: "#18304B", label: "#F7FAFD" },
}

function renderMolecule(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  mol: ChemistryMoleculeSpec,
  yaw: number,
  pitch: number,
  selectedAtoms: number[],
  hoveredAtom: number | null,
  color: (key: string, fallback: string) => string,
): ProjectedAtom[] {
  const mean = (k: "x" | "y" | "z") => mol.atoms.reduce((sum, a) => sum + a[k], 0) / mol.atoms.length
  const cx = mean("x"),
    cy = mean("y"),
    cz = mean("z")
  const radius = Math.max(...mol.atoms.map((a) => Math.hypot(a.x - cx, a.y - cy, a.z - cz))) + 0.45
  const scale = (0.42 * Math.min(w, h)) / radius

  const cBrass = color("brass", "#B67822")
  const cVermilion = color("vermilion", "#B84A32")
  const cInk = color("ink", "#1B1A17")
  const cMuted = color("muted", "#7B7263")
  const cSurface = color("surface", "#FCF9F2")
  const cLineStrong = color("line-strong", "#C5B9A1")

  const project3D = (px: number, py: number, pz: number) => {
    const x = px - cx,
      y = py - cy,
      z = pz - cz
    const u = x * Math.cos(yaw) + z * Math.sin(yaw)
    const v = z * Math.cos(yaw) - x * Math.sin(yaw)
    const depth = y * Math.sin(pitch) + v * Math.cos(pitch)
    const factor = scale / (1 - depth / (5 * radius))
    return {
      x: w / 2 + u * factor,
      y: h / 2 - (y * Math.cos(pitch) - v * Math.sin(pitch)) * factor,
      z: depth,
      factor,
    }
  }

  const points: ProjectedAtom[] = mol.atoms.map((a, idx) => {
    const p = project3D(a.x, a.y, a.z)
    return {
      idx,
      x: p.x,
      y: p.y,
      z: p.z,
      r: p.factor * (a.el === "H" ? 0.24 : 0.36),
      el: a.el,
    }
  })

  // Subtle archival ground-shadow ellipse
  ctx.save()
  ctx.beginPath()
  ctx.ellipse(w / 2, h - 22, Math.min(w * 0.26, 110), 9, 0, 0, Math.PI * 2)
  ctx.fillStyle = cLineStrong
  ctx.globalAlpha = 0.22
  ctx.fill()
  ctx.restore()

  const selectedSet = new Set(selectedAtoms)
  const angleTriple = resolveAngleTriple(mol, selectedAtoms)

  const isHighlightedEdge = (u: number, v: number) => {
    if (selectedAtoms.length === 2) {
      return (selectedAtoms[0] === u && selectedAtoms[1] === v) || (selectedAtoms[0] === v && selectedAtoms[1] === u)
    }
    if (angleTriple) {
      const { a, vertex, b } = angleTriple
      return (
        (vertex === u && (a === v || b === v)) ||
        (vertex === v && (a === u || b === u))
      )
    }
    return false
  }

  const layers: { z: number; draw: () => void }[] = []

  // Draw chemical bonds
  for (const bond of mol.bonds) {
    const a = points[bond.a],
      b = points[bond.b]
    const dx = b.x - a.x,
      dy = b.y - a.y,
      d = Math.hypot(dx, dy)
    if (d <= (a.r + b.r) * 0.72) continue
    const thick = Math.max(2.2, scale * 0.072)
    const inner = dx * (h / 2 - a.y) - dy * (w / 2 - a.x) > 0 ? 1 : -1
    const offsets = bond.order === 2 ? [-1, 1] : bond.order === 1.5 ? [0, 2 * inner] : [0]
    const hl = isHighlightedEdge(bond.a, bond.b)
    for (const offset of offsets) {
      layers.push({
        z: (a.z + b.z) / 2,
        draw: () => {
          ctx.save()
          ctx.translate(a.x, a.y)
          ctx.rotate(Math.atan2(dy, dx))
          ctx.lineWidth = hl ? thick * 1.38 : thick
          ctx.lineCap = "round"
          ctx.strokeStyle = hl ? cBrass : cMuted
          if (bond.order === 1.5 && offset) ctx.setLineDash([thick, thick * 1.6])
          ctx.beginPath()
          ctx.moveTo(0.78 * a.r, offset * thick)
          ctx.lineTo(d - 0.78 * b.r, offset * thick)
          ctx.stroke()
          ctx.restore()
        },
      })
    }
  }

  // Draw atoms
  for (const pt of points) {
    const { idx, x, y, z, r, el } = pt
    const isSel = selectedSet.has(idx)
    const isHov = hoveredAtom === idx
    layers.push({
      z,
      draw: () => {
        const pal = MINERALS[el] ?? MINERALS.C
        const g = ctx.createRadialGradient(x - 0.3 * r, y - 0.36 * r, 0.04 * r, x, y, r)
        g.addColorStop(0, pal.hi)
        g.addColorStop(0.5, pal.mid)
        g.addColorStop(1, pal.lo)
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fillStyle = g
        ctx.fill()
        ctx.lineWidth = isSel ? 2.4 : 1
        ctx.strokeStyle = isSel ? cBrass : "rgba(123, 114, 99, 0.38)"
        ctx.stroke()

        // Outer selection or hover reticle
        if (isSel || isHov) {
          ctx.save()
          ctx.beginPath()
          ctx.arc(x, y, r + (isSel ? 5 : 3.5), 0, Math.PI * 2)
          ctx.strokeStyle = isSel ? cBrass : cLineStrong
          ctx.lineWidth = isSel ? 1.8 : 1.25
          if (!isSel) ctx.setLineDash([3, 3])
          ctx.stroke()
          ctx.restore()
        }

        // Crisp element symbol inside sphere
        if (r >= 10) {
          ctx.font = `600 ${Math.max(10, Math.min(14, Math.round(r * 0.62)))}px 'Inter', sans-serif`
          ctx.fillStyle = pal.label
          ctx.textAlign = "center"
          ctx.textBaseline = "middle"
          ctx.fillText(el, x, y + 0.5)
        }
      },
    })
  }

  layers.sort((a, b) => a.z - b.z).forEach((layer) => layer.draw())

  // Overlay: 2-atom bond/distance measurement caliper
  if (selectedAtoms.length === 2) {
    const [i, j] = selectedAtoms
    const pa = points[i],
      pb = points[j]
    const dist = atomDistance(mol.atoms[i], mol.atoms[j])
    const bonded = isBonded(mol, i, j)
    if (!bonded) {
      ctx.save()
      ctx.setLineDash([5, 4])
      ctx.strokeStyle = cBrass
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.moveTo(pa.x, pa.y)
      ctx.lineTo(pb.x, pb.y)
      ctx.stroke()
      ctx.restore()
    }
    const mx = (pa.x + pb.x) / 2
    const my = (pa.y + pb.y) / 2 - 14
    const tag = `${mol.atoms[i].el}–${mol.atoms[j].el}  ${dist.toFixed(2)} Å`
    ctx.font = "600 11.5px 'JetBrains Mono', ui-monospace, monospace"
    const tw = ctx.measureText(tag).width + 16
    const th = 22
    const tx = Math.max(8, Math.min(w - tw - 8, mx - tw / 2))
    const ty = Math.max(8, Math.min(h - th - 8, my - th / 2))
    roundRectPath(ctx, tx, ty, tw, th, 11)
    ctx.fillStyle = cSurface
    ctx.fill()
    ctx.lineWidth = 1.3
    ctx.strokeStyle = cBrass
    ctx.stroke()
    ctx.fillStyle = cInk
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(tag, tx + tw / 2, ty + th / 2 + 0.5)
  }

  // Overlay: 3-atom 3D-projected geodesic brass angle arc
  if (angleTriple) {
    const { a, vertex, b, deg } = angleTriple
    const av = mol.atoms[vertex],
      aa = mol.atoms[a],
      ab = mol.atoms[b]
    const pv = points[vertex]
    const ux = aa.x - av.x,
      uy = aa.y - av.y,
      uz = aa.z - av.z
    const vx = ab.x - av.x,
      vy = ab.y - av.y,
      vz = ab.z - av.z
    const lu = Math.hypot(ux, uy, uz)
    const lv = Math.hypot(vx, vy, vz)
    const uHat = [ux / lu, uy / lu, uz / lu]
    const vHat = [vx / lv, vy / lv, vz / lv]
    const arcR = Math.min(lu, lv) * 0.48
    const steps = 28
    const arc2D: { x: number; y: number }[] = []

    // Construct orthogonal basis in the (u, v) plane (handles 180 deg CO2 cleanly too!)
    const dot = Math.max(-1, Math.min(1, uHat[0] * vHat[0] + uHat[1] * vHat[1] + uHat[2] * vHat[2]))
    const thetaRad = Math.acos(dot)
    let ox = vHat[0] - dot * uHat[0]
    let oy = vHat[1] - dot * uHat[1]
    let oz = vHat[2] - dot * uHat[2]
    let ol = Math.hypot(ox, oy, oz)
    if (ol < 1e-5) {
      // Collinear (e.g. 180° CO2): pick a deterministic perpendicular axis
      const ref = Math.abs(uHat[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
      ox = uHat[1] * ref[2] - uHat[2] * ref[1]
      oy = uHat[2] * ref[0] - uHat[0] * ref[2]
      oz = uHat[0] * ref[1] - uHat[1] * ref[0]
      ol = Math.hypot(ox, oy, oz)
    }
    const oHat = [ox / ol, oy / ol, oz / ol]

    for (let s = 0; s <= steps; s++) {
      const ang = (thetaRad * s) / steps
      const ca = Math.cos(ang),
        sa = Math.sin(ang)
      const dirX = uHat[0] * ca + oHat[0] * sa
      const dirY = uHat[1] * ca + oHat[1] * sa
      const dirZ = uHat[2] * ca + oHat[2] * sa
      const proj = project3D(av.x + dirX * arcR, av.y + dirY * arcR, av.z + dirZ * arcR)
      arc2D.push({ x: proj.x, y: proj.y })
    }

    // Translucent brass sector fill
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(pv.x, pv.y)
    for (const p of arc2D) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.fillStyle = cBrass
    ctx.globalAlpha = 0.2
    ctx.fill()
    ctx.restore()

    // Crisp brass arc stroke
    ctx.save()
    ctx.beginPath()
    arc2D.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
    ctx.strokeStyle = cBrass
    ctx.lineWidth = 2.2
    ctx.stroke()
    ctx.restore()

    // Degree badge positioned along bisector outside arc
    const midAng = thetaRad / 2
    const midProj = project3D(
      av.x + (uHat[0] * Math.cos(midAng) + oHat[0] * Math.sin(midAng)) * (arcR * 1.48),
      av.y + (uHat[1] * Math.cos(midAng) + oHat[1] * Math.sin(midAng)) * (arcR * 1.48),
      av.z + (uHat[2] * Math.cos(midAng) + oHat[2] * Math.sin(midAng)) * (arcR * 1.48),
    )
    const label = `∠ ${aa.el}–${av.el}–${ab.el} = ${deg.toFixed(1)}°`
    ctx.font = "600 11.5px 'JetBrains Mono', ui-monospace, monospace"
    const tw = ctx.measureText(label).width + 16
    const th = 22
    const bx = Math.max(8, Math.min(w - tw - 8, midProj.x - tw / 2))
    const by = Math.max(8, Math.min(h - th - 8, midProj.y - th / 2))
    roundRectPath(ctx, bx, by, tw, th, 11)
    ctx.fillStyle = cSurface
    ctx.fill()
    ctx.lineWidth = 1.35
    ctx.strokeStyle = cVermilion
    ctx.stroke()
    ctx.fillStyle = cVermilion
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(label, bx + tw / 2, by + th / 2 + 0.5)
  }

  return points
}

export function ChemistryScene(props: Props) {
  return <Experiment key={JSON.stringify(props.scene)} {...props} />
}

function Experiment({
  scene,
  embedded = false,
  onClose,
  onObserved,
  onShare,
  onVerifyChemistry,
  onStateChange,
}: Props) {
  const feedback = useTactileFeedback()
  const [params, setParams] = useState<ChemistryParamSpec[]>(scene.params)
  const [mol, setMol] = useState<ChemistryMoleculeSpec | null>(
    scene.model_kind === "molecule_3d" ? scene.molecule : null,
  )
  const [badge, setBadge] = useState<ChemistryVerificationBadge | null>(scene.verification)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  // Equilibrium anti-textbook state: ghost baseline + draggable brass time probe + secondary disclosure
  const initialValues = useMemo<Values>(
    () => Object.fromEntries(scene.params.map((p) => [p.name, p.value])),
    [scene.params],
  )
  const [baselineValues, setBaselineValues] = useState<Values | null>(() => ({ ...initialValues }))
  const initialProbeTime = useMemo(() => {
    if (scene.model_kind === "molecule_3d") return 2.3
    const s = equilibrium(initialValues)
    if (Number.isFinite(s.time) && s.time >= 2.3) return 2.3
    return Number.isFinite(s.time) ? Number(Math.max(0.2, Math.min(6, s.time * 0.7)).toFixed(2)) : 2.3
  }, [initialValues, scene.model_kind])
  const [probeTime, setProbeTime] = useState<number>(initialProbeTime)
  const [hasDraggedProbe, setHasDraggedProbe] = useState(false)
  const [hoveringProbe, setHoveringProbe] = useState(false)
  const [draggingProbe, setDraggingProbe] = useState(false)
  const [showMoreMoles, setShowMoreMoles] = useState(false)
  const [showDetailTable, setShowDetailTable] = useState(false)

  // 3D Molecule anti-textbook state: clickable atom measurement + rotation inertia
  const [spin, setSpin] = useState(false)
  const [selectedAtoms, setSelectedAtoms] = useState<number[]>([])
  const [hoveredAtom, setHoveredAtom] = useState<number | null>(null)
  const projectedRef = useRef<ProjectedAtom[]>([])
  const rotation = useRef({ yaw: 0.42, pitch: 0.3 })
  const velocity = useRef({ vyaw: 0, vpitch: 0 })
  const inertiaRaf = useRef(0)
  const molDrag = useRef<{
    id: number
    startX: number
    startY: number
    lastX: number
    lastY: number
    lastTime: number
    moved: boolean
  } | null>(null)
  const probeDragId = useRef<number | null>(null)
  const lastProbeDetent = useRef<number>(Math.round(initialProbeTime * 4))

  // Share popover state (private by default!)
  const [shareOpen, setShareOpen] = useState(false)
  const [sharePublic, setSharePublic] = useState(false)
  const [sharing, setSharing] = useState(false)

  const revision = useRef(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const redraw = useRef(() => {})
  const onStateChangeRef = useRef(onStateChange)
  onStateChangeRef.current = onStateChange

  const values = useMemo<Values>(
    () => Object.fromEntries(params.map((p) => [p.name, p.value])),
    [params],
  )
  const sim = useMemo(() => (mol ? null : equilibrium(values)), [mol, values])
  const hasBaselineDiff = !mol && baselineValues !== null && !valuesEqual(baselineValues, values)
  const baselineSim = useMemo(
    () => (!mol && baselineValues ? equilibrium(baselineValues) : null),
    [mol, baselineValues],
  )

  const invalid =
    !mol &&
    (scene.model_kind === "molecule_3d" ||
      params.some((p) => !Number.isFinite(p.value) || p.value < p.min || p.value > p.max) ||
      !Number.isFinite(sim?.kp))

  const pendingLabel = "参数已变更 · 点击验算同步"

  const effectiveBadge = useMemo<ChemistryVerificationBadge>(() => {
    if (!dirty && badge) return badge
    return {
      level: "L3",
      verified: false,
      label: pendingLabel,
      scope_notice: scene.verification.scope_notice,
      checks: [],
      error: null,
      metrics: {
        kp: sim ? sim.kp : null,
        conversion_pct: sim ? sim.conversion : null,
        eq_n2: null,
        eq_h2: null,
        eq_nh3: null,
        atom_residual: sim?.residual ?? 0,
        mass_action_residual: null,
        bond_angle_deg: mol ? mol.bond_angle_deg : null,
        geometry: mol ? mol.geometry : null,
        hybridization: mol ? mol.hybridization : null,
        polarity: mol ? mol.polarity : null,
      },
    }
  }, [badge, dirty, mol, scene.verification.scope_notice, sim])

  const currentSnapshot = useMemo<ChemistrySceneSpec>(
    () => ({
      ...scene,
      params,
      molecule: mol,
      verification: effectiveBadge,
    }),
    [effectiveBadge, mol, params, scene],
  )

  // Propagate live snapshot + dirty status to ShareArtifactPage / parent
  useEffect(() => {
    onStateChangeRef.current?.({
      scene: currentSnapshot,
      verification: effectiveBadge,
      dirty,
    })
  }, [currentSnapshot, dirty, effectiveBadge])

  // Baseline & live labels for canvas overlay
  const baselineLabel = useMemo(() => {
    if (!baselineValues) return "基线"
    const cat = baselineValues.catalyst
    if (cat !== undefined && Math.abs(cat - (values.catalyst ?? cat)) > 1e-6) {
      return `${cat}× 基线`
    }
    return "初始基线"
  }, [baselineValues, values.catalyst])

  const liveLabel = useMemo(() => {
    const cat = values.catalyst
    if (baselineValues && cat !== undefined && Math.abs(cat - (baselineValues.catalyst ?? cat)) > 1e-6) {
      return `${cat}× 催化剂`
    }
    return "当前"
  }, [baselineValues, values.catalyst])

  const stopInertia = useCallback(() => {
    if (inertiaRaf.current) {
      cancelAnimationFrame(inertiaRaf.current)
      inertiaRaf.current = 0
    }
    velocity.current = { vyaw: 0, vpitch: 0 }
  }, [])

  // Main Canvas Paint Loop + ResizeObserver + Theme MutationObserver
  useLayoutEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext("2d")
    if (!el || !ctx || invalid) return

    function paint() {
      if (!el || !ctx) return
      const w = el.clientWidth
      const h = el.clientHeight
      const dpr = window.devicePixelRatio || 1
      if (!w || !h) return
      if (el.width !== Math.round(w * dpr)) el.width = Math.round(w * dpr)
      if (el.height !== Math.round(h * dpr)) el.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const css = getComputedStyle(el)
      const getColor = (key: string, fallback: string) =>
        css.getPropertyValue("--" + key).trim() || fallback
      ctx.save()
      if (mol) {
        projectedRef.current = renderMolecule(
          ctx,
          w,
          h,
          mol,
          rotation.current.yaw,
          rotation.current.pitch,
          selectedAtoms,
          hoveredAtom,
          getColor,
        )
      } else if (sim) {
        plotEquilibrium(
          ctx,
          w,
          h,
          sim,
          hasBaselineDiff ? baselineSim : null,
          baselineLabel,
          liveLabel,
          probeTime,
          hoveringProbe,
          draggingProbe,
          !hasDraggedProbe,
          getColor,
        )
      }
      ctx.restore()
    }

    redraw.current = paint
    const resize = new ResizeObserver(paint)
    resize.observe(el)
    const theme = new MutationObserver(paint)
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    })
    for (let node: HTMLElement | null = el.parentElement; node; node = node.parentElement) {
      theme.observe(node, { attributes: true, attributeFilter: ["class", "data-theme", "style"] })
    }
    window.addEventListener("resize", paint)

    let frame = 0
    let last = performance.now()
    function tick(now: number) {
      rotation.current.yaw += Math.min(50, now - last) * 0.00048
      last = now
      paint()
      frame = requestAnimationFrame(tick)
    }
    paint()
    if (spin && mol) {
      stopInertia()
      frame = requestAnimationFrame(tick)
    }
    return () => {
      resize.disconnect()
      theme.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener("resize", paint)
    }
  }, [
    mol,
    sim,
    baselineSim,
    hasBaselineDiff,
    baselineLabel,
    liveLabel,
    probeTime,
    hoveringProbe,
    draggingProbe,
    hasDraggedProbe,
    selectedAtoms,
    hoveredAtom,
    spin,
    invalid,
    stopInertia,
  ])

  useEffect(() => stopInertia, [stopInertia])

  const markDirty = useCallback(() => {
    revision.current++
    setDirty(true)
    setBadge(null)
    setBusy(false)
    setError("")
  }, [])

  const updateParam = useCallback(
    (name: string, nextVal: number) => {
      markDirty()
      setParams((prev) => prev.map((q) => (q.name === name ? { ...q, value: nextVal } : q)))
    },
    [markDirty],
  )

  async function verify() {
    if (!onVerifyChemistry) return
    const version = ++revision.current
    setBusy(true)
    setError("")
    try {
      const result = await onVerifyChemistry(
        scene.model_kind,
        mol ? { molecule_id: mol.id } : { params: values },
      )
      if (version === revision.current) {
        setBadge(result)
        setDirty(false)
      }
    } catch {
      if (version === revision.current) setError("验算请求失败，请重试。")
    } finally {
      if (version === revision.current) setBusy(false)
    }
  }

  async function handleShareSubmit() {
    if (!onShare || sharing) return
    const version = revision.current
    setSharing(true)
    setError("")
    try {
      await onShare(currentSnapshot, { isPublicGallery: sharePublic })
      setShareOpen(false)
    } catch {
      if (revision.current === version) setError("分享失败，请重试。")
    } finally {
      setSharing(false)
    }
  }

  // Convert canvas clientX to probeTime ∈ [0, T_MAX]
  const clientXToTime = useCallback((el: HTMLCanvasElement, clientX: number): number => {
    const rect = el.getBoundingClientRect()
    const pad = getPlotPad(rect.width, rect.height)
    const x = clientX - rect.left
    const plotW = Math.max(40, rect.width - pad.left - pad.right)
    const ratio = (x - pad.left) / plotW
    const t = Math.max(0, Math.min(T_MAX, ratio * T_MAX))
    return Number(t.toFixed(2))
  }, [])

  const updateProbe = useCallback(
    (nextT: number) => {
      const clamped = Number(Math.max(0, Math.min(T_MAX, nextT)).toFixed(2))
      const detentIdx = Math.round(clamped * 4)
      if (detentIdx !== lastProbeDetent.current) {
        lastProbeDetent.current = detentIdx
        feedback.detent()
      }
      setProbeTime(clamped)
    },
    [feedback],
  )

  const hitTestAtom = useCallback((el: HTMLCanvasElement, clientX: number, clientY: number): number | null => {
    const rect = el.getBoundingClientRect()
    const lx = clientX - rect.left
    const ly = clientY - rect.top
    // Check front-most atoms first (highest z)
    const sorted = [...projectedRef.current].sort((a, b) => b.z - a.z)
    for (const pt of sorted) {
      const hitR = Math.max(pt.r * 1.35, 16)
      if (Math.hypot(lx - pt.x, ly - pt.y) <= hitR) return pt.idx
    }
    return null
  }, [])

  const startInertia = useCallback(() => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      velocity.current = { vyaw: 0, vpitch: 0 }
      return
    }
    if (Math.hypot(velocity.current.vyaw, velocity.current.vpitch) < 0.0005) return
    let last = performance.now()
    const stepFrame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      rotation.current.yaw += velocity.current.vyaw * dt * 60
      rotation.current.pitch += velocity.current.vpitch * dt * 60
      const decay = Math.exp(-dt * 4.8)
      velocity.current.vyaw *= decay
      velocity.current.vpitch *= decay
      redraw.current()
      if (Math.hypot(velocity.current.vyaw, velocity.current.vpitch) >= 0.00018) {
        inertiaRaf.current = requestAnimationFrame(stepFrame)
      } else {
        inertiaRaf.current = 0
        velocity.current = { vyaw: 0, vpitch: 0 }
      }
    }
    inertiaRaf.current = requestAnimationFrame(stepFrame)
  }, [])

  // Partition equilibrium sliders: primary 3 immediately visible, secondary initial moles under disclosure.
  // Prioritize catalyst first whenever the problem/title discusses catalysis so it sits right at the top.
  const primaryParams = useMemo(() => {
    const picked = params.filter((p) => PRIMARY_NAMES.has(p.name))
    const base = picked.length > 0 ? picked : params.slice(0, 3)
    const mentionsCatalyst =
      /催化/.test(scene.title) || (!/温度|压强/.test(scene.title) && /催化/.test(scene.poe_prompt))
    const order = mentionsCatalyst
      ? ["catalyst", "temp_k", "pressure_atm"]
      : ["temp_k", "pressure_atm", "catalyst"]
    return [...base].sort((a, b) => {
      const ia = order.indexOf(a.name)
      const ib = order.indexOf(b.name)
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
    })
  }, [params, scene.poe_prompt, scene.title])
  const secondaryParams = useMemo(() => {
    const primarySet = new Set(primaryParams.map((p) => p.name))
    return params.filter((p) => !primarySet.has(p.name))
  }, [params, primaryParams])

  const probeConcentrations = sim && !invalid ? sim.at(probeTime) : [0, 0, 0]
  const baselineProbeConcentrations =
    baselineSim && hasBaselineDiff && !invalid ? baselineSim.at(probeTime) : null

  // 3D molecule measurement details
  const bondMeasure = useMemo(() => {
    if (!mol || selectedAtoms.length !== 2) return null
    const [i, j] = selectedAtoms
    const a = mol.atoms[i],
      b = mol.atoms[j]
    if (!a || !b) return null
    return {
      label: isBonded(mol, i, j) ? `实测键长 ${a.el}–${b.el}` : `原子间距 ${a.el}···${b.el}`,
      dist: atomDistance(a, b),
    }
  }, [mol, selectedAtoms])

  const angleMeasure = useMemo(() => {
    if (!mol || selectedAtoms.length !== 3) return null
    const res = resolveAngleTriple(mol, selectedAtoms)
    if (!res) return null
    return {
      label: `实测键角 ∠${mol.atoms[res.a].el}–${mol.atoms[res.vertex].el}–${mol.atoms[res.b].el}`,
      deg: res.deg,
    }
  }, [mol, selectedAtoms])

  // Summary for observation recording
  const observationSummary = useMemo(() => {
    if (mol) {
      const parts = [
        `${mol.name} ${formula(mol.formula)}`,
        `空间构型 ${mol.geometry}`,
        `杂化方式 ${mol.hybridization}`,
        `标准键角 ${mol.id === "C2H5OH" ? "109.5° / 104.5°" : mol.bond_angle_deg.toFixed(1) + "°"}`,
        `分子极性 ${mol.polarity}`,
      ]
      if (bondMeasure) parts.push(`${bondMeasure.label} ${bondMeasure.dist.toFixed(2)} Å`)
      if (angleMeasure) parts.push(`${angleMeasure.label} ${angleMeasure.deg.toFixed(1)}°`)
      return parts.join("，")
    }
    if (!sim) return scene.title
    return [
      scene.title,
      ...params.map((p) => `${p.label} ${p.value}${p.unit}`),
      `Kₚ(T) ${formatKpCompact(sim.kp)} atm⁻²`,
      `N₂ 转化率 ${sim.conversion.toFixed(2)}%`,
      `达平衡时间 (99%) ${sim.time.toFixed(2)} τ₀`,
      `探针 t = ${probeTime.toFixed(2)} τ₀ 时 [NH₃] = ${probeConcentrations[2].toFixed(1)} mmol·L⁻¹`,
    ].join("，")
  }, [angleMeasure, bondMeasure, mol, params, probeConcentrations, probeTime, scene.title, sim])

  const isVerified = !dirty && !!badge?.verified
  const statusPillClass = isVerified
    ? "orrery-status-pill orrery-status-pill--verified"
    : dirty
      ? "orrery-status-pill orrery-status-pill--dirty"
      : "orrery-status-pill orrery-status-pill--error"

  const moleculeTabItems = useMemo(
    () =>
      structures.map((m) => ({
        id: m.id,
        label: formula(m.formula),
        title: `${m.name} (${m.geometry})`,
        ariaLabel: `${m.name} ${m.formula}`,
      })),
    [],
  )

  const handleSelectMolecule = useCallback(
    (nextId: string) => {
      if (!mol || nextId === mol.id) return
      const found = structures.find((m) => m.id === nextId)
      if (!found) return
      stopInertia()
      markDirty()
      setSpin(false)
      setSelectedAtoms([])
      setHoveredAtom(null)
      setMol({ ...found, catalog })
      rotation.current = { yaw: 0.42, pitch: 0.3 }
    },
    [markDirty, mol, stopInertia],
  )

  const paramsDifferFromInitial = !mol && !valuesEqual(initialValues, values)
  const inquiryNote = cleanPrompt(scene.poe_prompt || "")

  if (invalid) {
    return (
      <section
        className={`orrery-instrument ${embedded ? "orrery-instrument--embedded" : "orrery-instrument--standalone"}`}
      >
        <p className="orrery-alert">{scene.verification.error || "无法加载化学实验参数。"}</p>
        {!embedded && onClose && (
          <TactileButton variant="outline" size="sm" onClick={onClose} className="mt-3">
            关闭
          </TactileButton>
        )}
      </section>
    )
  }

  const timeChanged =
    !mol && sim && baselineSim && hasBaselineDiff
      ? Math.abs(sim.time - baselineSim.time) > 0.005
      : false
  const convDiff =
    !mol && sim && baselineSim && hasBaselineDiff ? sim.conversion - baselineSim.conversion : 0
  const convChanged = Math.abs(convDiff) >= 0.005
  const kpChanged =
    !mol && sim && baselineSim && hasBaselineDiff
      ? Math.abs(sim.kp - baselineSim.kp) / Math.max(1e-9, baselineSim.kp) >= 1e-4
      : false

  const boundaryCitation = (
    <ScholarCitation
      marker="§ 边界"
      title={mol ? "VSEPR 理想化三维坐标模型" : "合成氨恒压平衡教学模型"}
      variant="vermilion"
      side="bottom"
      align="end"
      source={mol ? "标准键长与键角坐标库" : "Van 't Hoff 方程 · Kₚ(673 K) = 0.08 atm⁻²"}
      quote={
        mol
          ? mol.id === "C6H6"
            ? "苯环内圈虚线表示六碳离域共轭大 π 键（键级 1.5），C–C 键长均等为 1.40 Å。"
            : mol.id === "C2H4"
              ? "双线表示碳碳双键（sp² 杂化平面构型），分子内所有原子共平面。"
              : mol.id === "C2H5OH"
                ? "乙醇包含四面体碳骨架（C–C–O ≈ 109.5°）与极性羟基（C–O–H ≈ 104.5°）。"
                : "原子坐标按实验键长与 VSEPR 键角构建，球体半径按视觉比例示意。"
          : "ΔH° = −92.4 kJ·mol⁻¹，恒压条件体积随总物质的量同步变化，τ₀ 为无催化剂基准时间常数。"
      }
    />
  )

  const probeStripNode =
    !mol && sim ? (
      <div className="orrery-probe-strip" aria-live="polite">
        <span className="orrery-probe-strip__time">探针 t = {probeTime.toFixed(2)} τ₀</span>
        <div className="orrery-probe-strip__values">
          <span className="orrery-probe-chip">
            <span className="orrery-probe-dot" style={{ background: "var(--indigo)" }} />
            [N₂] <strong>{probeConcentrations[0].toFixed(1)}</strong>
          </span>
          <span className="orrery-probe-chip">
            <span className="orrery-probe-dot" style={{ background: "var(--brass)" }} />
            [H₂] <strong>{probeConcentrations[1].toFixed(1)}</strong>
          </span>
          <span className="orrery-probe-chip">
            <span className="orrery-probe-dot" style={{ background: "var(--vermilion)" }} />
            [NH₃] <strong>{probeConcentrations[2].toFixed(1)}</strong>
            {baselineProbeConcentrations && (
              <span className="orrery-delta orrery-delta--muted">
                (基线 {baselineProbeConcentrations[2].toFixed(1)})
              </span>
            )}
          </span>
          <span style={{ color: "var(--muted)" }}>mmol·L⁻¹</span>
        </div>
      </div>
    ) : null

  const equilibriumMonograph =
    !mol && sim ? (
      <div className="orrery-slot--monograph">
        <button
          type="button"
          className="orrery-narrow-only orrery-disclosure__trigger"
          aria-expanded={showDetailTable}
          onClick={() => {
            feedback.toggle(!showDetailTable)
            setShowDetailTable((v) => !v)
          }}
        >
          <span>{showDetailTable ? "收起详细对照表" : "展开详细对照表"}</span>
          {showDetailTable ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>

        <div className="orrery-narrow-collapsible" data-open={showDetailTable ? "true" : "false"}>
          <div className="orrery-narrow-only mb-2">
            <div className="orrery-probe-strip orrery-probe-strip--inset" aria-live="polite">
              <span className="orrery-probe-strip__time">t = {probeTime.toFixed(2)} τ₀</span>
              <div className="orrery-probe-strip__values">
                <span className="orrery-probe-chip">
                  <span className="orrery-probe-dot" style={{ background: "var(--indigo)" }} />
                  N₂ <strong>{probeConcentrations[0].toFixed(1)}</strong>
                </span>
                <span className="orrery-probe-chip">
                  <span className="orrery-probe-dot" style={{ background: "var(--brass)" }} />
                  H₂ <strong>{probeConcentrations[1].toFixed(1)}</strong>
                </span>
                <span className="orrery-probe-chip">
                  <span className="orrery-probe-dot" style={{ background: "var(--vermilion)" }} />
                  NH₃ <strong>{probeConcentrations[2].toFixed(1)}</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="orrery-monograph-wrap">
            <NumberTickerGroup>
              <table className="orrery-monograph-table">
                <thead>
                  <tr>
                    <th>平衡指标</th>
                    <th data-numeric="true">当前状态</th>
                    <th data-numeric="true">基线对比</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>达平衡时间 (99%)</td>
                    <td data-numeric="true">
                      <span className="orrery-mono-val">
                        <NumberTicker
                          value={sim.time}
                          format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                          suffix=" τ₀"
                        />
                      </span>
                    </td>
                    <td data-numeric="true">
                      {!baselineSim ? (
                        <span className="orrery-delta orrery-delta--muted">未锁定基线</span>
                      ) : !hasBaselineDiff ? (
                        <span className="orrery-delta orrery-delta--muted">
                          {baselineSim.time.toFixed(2)} τ₀（当前基线）
                        </span>
                      ) : timeChanged ? (
                        <span className="orrery-delta orrery-delta--changed">
                          {baselineSim.time.toFixed(2)} → {sim.time.toFixed(2)} τ₀
                        </span>
                      ) : (
                        <span className="orrery-delta orrery-delta--invariant">
                          {baselineSim.time.toFixed(2)} τ₀（无变化）
                        </span>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>N₂ 平衡转化率</td>
                    <td data-numeric="true">
                      <span className="orrery-mono-val orrery-tabular">
                        {sim.conversion.toFixed(2)}%
                      </span>
                    </td>
                    <td data-numeric="true">
                      {!baselineSim ? (
                        <span className="orrery-delta orrery-delta--muted">未锁定基线</span>
                      ) : !hasBaselineDiff ? (
                        <span className="orrery-delta orrery-delta--muted">
                          {baselineSim.conversion.toFixed(2)}%（当前基线）
                        </span>
                      ) : !convChanged ? (
                        <span className="orrery-delta orrery-delta--invariant">
                          {baselineSim.conversion.toFixed(2)}%（无变化）
                        </span>
                      ) : (
                        <span className="orrery-delta orrery-delta--changed">
                          {baselineSim.conversion.toFixed(2)}% → {sim.conversion.toFixed(2)}% (
                          {convDiff >= 0 ? "+" : ""}
                          {convDiff.toFixed(2)}%)
                        </span>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>平衡常数 Kₚ(T)</td>
                    <td data-numeric="true">
                      <span className="orrery-mono-val orrery-tabular">
                        {sim.kp >= 0.001 && sim.kp < 10000
                          ? `${formatKpCompact(sim.kp)} atm⁻²`
                          : `${sim.kp.toExponential(2)} atm⁻²`}
                      </span>
                    </td>
                    <td data-numeric="true">
                      {!baselineSim ? (
                        <span className="orrery-delta orrery-delta--muted">未锁定基线</span>
                      ) : !hasBaselineDiff ? (
                        <span className="orrery-delta orrery-delta--muted">
                          {formatKpCompact(baselineSim.kp)}（当前基线）
                        </span>
                      ) : !kpChanged ? (
                        <span className="orrery-delta orrery-delta--invariant">无变化（仅随 T 变）</span>
                      ) : (
                        <span className="orrery-delta orrery-delta--changed">
                          {formatKpCompact(baselineSim.kp)} → {formatKpCompact(sim.kp)}
                        </span>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </NumberTickerGroup>
          </div>
        </div>
      </div>
    ) : null

  return (
    <section
      className={`orrery-instrument ${
        embedded ? "orrery-instrument--embedded" : "orrery-instrument--standalone"
      }`}
    >
      {/* Standalone Header only — completely suppressed in frameless embedded mode */}
      {!embedded && (
        <header className="orrery-inst-head">
          <div className="orrery-inst-title-group">
            <div className="orrery-inst-eyebrow">
              <span className="orrery-section-num">
                § {mol ? "三维分子构型仪" : "化学平衡推演仪"}
              </span>
            </div>
            <h2 className="orrery-inst-title">
              <MathText text={scene.title} />
            </h2>
            {scene.subtitle && (
              <p className="orrery-inst-subtitle">
                <MathText text={scene.subtitle} />
              </p>
            )}
          </div>
          {onClose && (
            <TactileButton
              variant="ghost"
              size="xs"
              aria-label="关闭实验"
              onClick={onClose}
              iconLeft={<X size={15} />}
            />
          )}
        </header>
      )}

      {/* Dual-mode Copperplate Workbench: narrow (<680px) slider-first stack | wide (>=680px) 2-column desk */}
      <div className={mol ? "orrery-desk orrery-desk--mol" : "orrery-desk orrery-desk--equilibrium"}>
        <div className="orrery-desk__left">
          {/* SLOT 1: Compact 1-Row Condition Bar + Crisp Copperplate Canvas + Live Telemetry */}
          <div className="orrery-slot--plate">
            <figure className="orrery-plate">
              <figcaption className="orrery-cond-bar">
                {mol ? (
                  <>
                    <div className="orrery-cond-bar__main">
                      <span className="orrery-cond-eq">
                        {mol.name} {formula(mol.formula)}
                      </span>
                      <span className="orrery-cond-sub">
                        {mol.geometry} · {mol.hybridization} · {mol.polarity}
                      </span>
                    </div>
                    <div className="orrery-cond-bar__actions">
                      {selectedAtoms.length > 0 && (
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          onClick={() => setSelectedAtoms([])}
                        >
                          清除 ({selectedAtoms.length})
                        </TactileButton>
                      )}
                      <TactileButton
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          stopInertia()
                          setSpin(false)
                          rotation.current = { yaw: 0.42, pitch: 0.3 }
                          redraw.current()
                        }}
                        iconLeft={<RotateCcw size={12} />}
                        title="重置视角"
                      >
                        归位
                      </TactileButton>
                      <TactileButton
                        variant="outline"
                        size="xs"
                        active={spin}
                        aria-pressed={spin}
                        onClick={() => {
                          stopInertia()
                          setSpin((s) => !s)
                        }}
                        iconLeft={<RotateCw size={12} />}
                        title={spin ? "暂停旋转" : "自动旋转"}
                      >
                        {spin ? "暂停" : "旋转"}
                      </TactileButton>
                      {boundaryCitation}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="orrery-cond-bar__main">
                      <span
                        className="orrery-cond-eq"
                        title={scene.subtitle || "N₂(g) + 3H₂(g) ⇌ 2NH₃(g) ΔH = −92.4 kJ/mol"}
                      >
                        <MathText
                          text={scene.subtitle || "N₂(g) + 3H₂(g) ⇌ 2NH₃(g)　ΔH = −92.4 kJ/mol"}
                        />
                      </span>
                      <div className="orrery-plate__legend orrery-wide-only-flex">
                        <span className="orrery-legend-item">
                          <span className="orrery-legend-swatch" style={{ background: "var(--indigo)" }} />
                          N₂
                        </span>
                        <span className="orrery-legend-item">
                          <span className="orrery-legend-swatch" style={{ background: "var(--brass)" }} />
                          H₂
                        </span>
                        <span className="orrery-legend-item">
                          <span className="orrery-legend-swatch" style={{ background: "var(--vermilion)" }} />
                          NH₃
                        </span>
                        {hasBaselineDiff && (
                          <span className="orrery-legend-item" style={{ color: "var(--muted)" }}>
                            <span className="orrery-legend-swatch orrery-legend-swatch--dashed" />
                            {baselineLabel}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="orrery-cond-bar__actions">
                      {baselineValues ? (
                        <>
                          {hasBaselineDiff && (
                            <TactileButton
                              variant="outline"
                              size="xs"
                              sound="toggle"
                              onClick={() => setBaselineValues({ ...values })}
                              iconLeft={<Pin size={12} />}
                              title="以当前状态覆盖参考基线"
                            >
                              锁定基线
                            </TactileButton>
                          )}
                          <TactileButton
                            variant="ghost"
                            size="xs"
                            sound="toggle"
                            onClick={() => setBaselineValues(null)}
                            iconLeft={<PinOff size={12} />}
                            title="清除虚线参考基线"
                          >
                            清除基线
                          </TactileButton>
                        </>
                      ) : (
                        <TactileButton
                          variant="outline"
                          size="xs"
                          sound="toggle"
                          onClick={() => setBaselineValues({ ...values })}
                          iconLeft={<Pin size={12} />}
                        >
                          锁定基线
                        </TactileButton>
                      )}
                      {paramsDifferFromInitial && (
                        <TactileButton
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            markDirty()
                            setParams(scene.params)
                          }}
                          iconLeft={<RotateCcw size={12} />}
                          aria-label="恢复初始参数"
                          title="恢复初始参数"
                        >
                          <span className="orrery-btn-label-wide">重置</span>
                        </TactileButton>
                      )}
                      {boundaryCitation}
                    </div>
                  </>
                )}
              </figcaption>

              <div className="orrery-plate__canvas-wrap">
                <canvas
                  ref={canvas}
                  tabIndex={0}
                  className={`orrery-plate__canvas ${mol ? "orrery-plate__canvas--mol" : ""}`}
                  aria-label={
                    mol
                      ? `${mol.name}三维分子模型：拖动或按方向键旋转，点击2个原子测键长，点击3个原子测键角`
                      : "恒压下合成氨各组分浓度随时间变化曲线，可左右拖动黄铜时间探针或按左右方向键查看任意时刻浓度"
                  }
                  style={{
                    touchAction: "none",
                    cursor: mol
                      ? hoveredAtom !== null
                        ? "pointer"
                        : "grab"
                      : draggingProbe
                        ? "grabbing"
                        : "ew-resize",
                  }}
                  onPointerDown={(e) => {
                    const el = e.currentTarget
                    if (mol) {
                      stopInertia()
                      setSpin(false)
                      el.setPointerCapture(e.pointerId)
                      molDrag.current = {
                        id: e.pointerId,
                        startX: e.clientX,
                        startY: e.clientY,
                        lastX: e.clientX,
                        lastY: e.clientY,
                        lastTime: performance.now(),
                        moved: false,
                      }
                    } else {
                      el.setPointerCapture(e.pointerId)
                      probeDragId.current = e.pointerId
                      setDraggingProbe(true)
                      setHasDraggedProbe(true)
                      updateProbe(clientXToTime(el, e.clientX))
                    }
                  }}
                  onPointerMove={(e) => {
                    const el = e.currentTarget
                    if (mol) {
                      const d = molDrag.current
                      if (d && d.id === e.pointerId) {
                        const dx = e.clientX - d.lastX
                        const dy = e.clientY - d.lastY
                        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) {
                          d.moved = true
                        }
                        const now = performance.now()
                        const dt = Math.max(8, now - d.lastTime)
                        const dyaw = dx * 0.0115
                        const dpitch = dy * 0.0115
                        rotation.current.yaw += dyaw
                        rotation.current.pitch += dpitch
                        velocity.current.vyaw = velocity.current.vyaw * 0.45 + (dyaw / dt) * 16 * 0.55
                        velocity.current.vpitch = velocity.current.vpitch * 0.45 + (dpitch / dt) * 16 * 0.55
                        d.lastX = e.clientX
                        d.lastY = e.clientY
                        d.lastTime = now
                        redraw.current()
                      } else {
                        const hit = hitTestAtom(el, e.clientX, e.clientY)
                        if (hit !== hoveredAtom) setHoveredAtom(hit)
                      }
                    } else {
                      if (probeDragId.current === e.pointerId) {
                        updateProbe(clientXToTime(el, e.clientX))
                      } else if (!hoveringProbe) {
                        setHoveringProbe(true)
                      }
                    }
                  }}
                  onPointerUp={(e) => {
                    const el = e.currentTarget
                    if (mol) {
                      const d = molDrag.current
                      if (d && d.id === e.pointerId) {
                        molDrag.current = null
                        if (!d.moved) {
                          const hit = hitTestAtom(el, e.clientX, e.clientY)
                          if (hit === null) {
                            if (selectedAtoms.length > 0) setSelectedAtoms([])
                          } else {
                            feedback.click()
                            setSelectedAtoms((prev) => {
                              if (prev.includes(hit)) return prev.filter((id) => id !== hit)
                              if (prev.length >= 3) return [hit]
                              return [...prev, hit]
                            })
                          }
                        } else {
                          startInertia()
                        }
                      }
                    } else if (probeDragId.current === e.pointerId) {
                      probeDragId.current = null
                      setDraggingProbe(false)
                    }
                  }}
                  onPointerLeave={() => {
                    if (mol) setHoveredAtom(null)
                    else if (probeDragId.current === null) setHoveringProbe(false)
                  }}
                  onLostPointerCapture={() => {
                    molDrag.current = null
                    probeDragId.current = null
                    setDraggingProbe(false)
                  }}
                  onKeyDown={(e) => {
                    if (mol) {
                      if (!e.key.startsWith("Arrow")) return
                      e.preventDefault()
                      stopInertia()
                      setSpin(false)
                      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                        rotation.current.yaw += e.key === "ArrowRight" ? 0.14 : -0.14
                      } else {
                        rotation.current.pitch += e.key === "ArrowUp" ? -0.14 : 0.14
                      }
                      redraw.current()
                    } else {
                      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
                      e.preventDefault()
                      setHasDraggedProbe(true)
                      const delta = (e.shiftKey ? 0.5 : 0.1) * (e.key === "ArrowRight" ? 1 : -1)
                      updateProbe(probeTime + delta)
                    }
                  }}
                />
              </div>

              {/* Narrow-mode Compact Live Telemetry Strip (Equilibrium, ~40px, same-frame updates!) */}
              {!mol && sim && (
                <div className="orrery-narrow-only">
                  <NumberTickerGroup>
                    <div className="orrery-telemetry-strip" aria-live="polite">
                      <div className="orrery-telemetry-cell">
                        <span className="orrery-telemetry-cell__label">
                          <span>达平衡 (99%)</span>
                          {hasBaselineDiff && !timeChanged && (
                            <span className="orrery-telemetry-badge orrery-telemetry-badge--invariant">
                              不变
                            </span>
                          )}
                        </span>
                        <span
                          className={`orrery-telemetry-cell__val ${
                            timeChanged ? "orrery-telemetry-cell__val--changed" : ""
                          }`}
                        >
                          {timeChanged && baselineSim ? (
                            <>
                              <span>{baselineSim.time.toFixed(2)} →</span>
                              <NumberTicker
                                value={sim.time}
                                format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                                suffix=" τ₀"
                              />
                            </>
                          ) : (
                            <NumberTicker
                              value={sim.time}
                              format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                              suffix=" τ₀"
                            />
                          )}
                        </span>
                      </div>

                      <div className="orrery-telemetry-cell">
                        <span className="orrery-telemetry-cell__label">
                          <span>平衡转化率</span>
                          {hasBaselineDiff && (
                            <span
                              className={`orrery-telemetry-badge ${
                                convChanged
                                  ? "orrery-telemetry-badge--changed"
                                  : "orrery-telemetry-badge--invariant"
                              }`}
                            >
                              {convChanged
                                ? `${convDiff >= 0 ? "+" : ""}${convDiff.toFixed(1)}%`
                                : "不变"}
                            </span>
                          )}
                        </span>
                        <span
                          className={`orrery-telemetry-cell__val ${
                            convChanged ? "orrery-telemetry-cell__val--changed" : ""
                          }`}
                        >
                          <NumberTicker
                            value={sim.conversion}
                            format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                            suffix="%"
                          />
                        </span>
                      </div>

                      <div className="orrery-telemetry-cell">
                        <span className="orrery-telemetry-cell__label">
                          <span>Kₚ(T)</span>
                          {hasBaselineDiff && (
                            <span
                              className={`orrery-telemetry-badge ${
                                kpChanged
                                  ? "orrery-telemetry-badge--changed"
                                  : "orrery-telemetry-badge--invariant"
                              }`}
                            >
                              {kpChanged ? "已变" : "仅随T"}
                            </span>
                          )}
                        </span>
                        <span
                          className={`orrery-telemetry-cell__val ${
                            kpChanged ? "orrery-telemetry-cell__val--changed" : ""
                          }`}
                        >
                          {sim.kp >= 0.001 && sim.kp < 10000 ? (
                            <NumberTicker
                              value={sim.kp}
                              format={{ maximumSignificantDigits: 4 }}
                            />
                          ) : (
                            sim.kp.toExponential(2)
                          )}
                        </span>
                      </div>
                    </div>
                  </NumberTickerGroup>
                </div>
              )}

              {/* 3D Molecule Live Measurement Readout Strip (Directly beneath 3D canvas) */}
              {mol && (
                <div className="orrery-mol-measure" aria-live="polite">
                  {angleMeasure ? (
                    <>
                      <span className="orrery-mol-measure__label">
                        <span className="orrery-section-num">§ 实测</span>
                        {angleMeasure.label}
                      </span>
                      <span className="orrery-mol-measure__val">
                        <NumberTicker
                          value={angleMeasure.deg}
                          format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }}
                          suffix="°"
                        />
                      </span>
                    </>
                  ) : bondMeasure ? (
                    <>
                      <span className="orrery-mol-measure__label">
                        <span className="orrery-section-num">§ 实测</span>
                        {bondMeasure.label}
                      </span>
                      <span className="orrery-mol-measure__val">
                        <NumberTicker
                          value={bondMeasure.dist}
                          format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                          suffix=" Å"
                        />
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="orrery-mol-measure__label">
                        {selectedAtoms.length === 1
                          ? `已选 ${mol.atoms[selectedAtoms[0]]?.el} — 再点 1 原子测键长，点满 3 原子测键角`
                          : "拖动旋转 · 点 2 原子测键长 (Å) · 点 3 原子测键角 (°)"}
                      </span>
                      <span className="orrery-mono-val" style={{ fontSize: "0.78rem" }}>
                        ∠ {mol.id === "C2H5OH" ? "109.5°/104.5°" : `${mol.bond_angle_deg.toFixed(1)}°`}
                      </span>
                    </>
                  )}
                </div>
              )}

              {/* Wide-only Probe Strip + Caption (hidden in narrow mode to keep sliders above fold) */}
              <div className="orrery-wide-only">
                {probeStripNode}
                <div className="orrery-plate__caption">
                  <span>
                    {mol
                      ? "拖动或按方向键旋转 · 点击 2 个原子测键长 · 点击 3 个原子测键角"
                      : "拖动黄铜探针查看任意时刻组分浓度，虚线标出达到平衡值 99% 的时刻。"}
                  </span>
                </div>
              </div>
            </figure>
          </div>

          {/* SLOT 4 (Equilibrium): 3-Row Monograph Table (Left col in wide; collapsible below actions in narrow) */}
          {equilibriumMonograph}
        </div>

        <div className="orrery-desk__right">
          {/* SLOT 2: Primary BrassRulerSliders (Equilibrium) / Molecule Switcher (3D Molecule) */}
          <div className="orrery-slot--controls">
            {!mol ? (
              <div className="orrery-panel-section">
                <div className="orrery-panel-head orrery-wide-only-flex">
                  <h3 className="orrery-panel-heading">
                    <span className="orrery-section-num">§ 01</span>
                    反应条件调控
                  </h3>
                  {paramsDifferFromInitial && (
                    <TactileButton
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        markDirty()
                        setParams(scene.params)
                      }}
                      iconLeft={<RotateCcw size={12} />}
                    >
                      恢复初始
                    </TactileButton>
                  )}
                </div>

                <div className="orrery-slider-stack">
                  {primaryParams.map((p) => {
                    const meta = PARAM_META[p.name]
                    return (
                      <BrassRulerSlider
                        key={p.name}
                        label={p.label}
                        symbol={meta?.symbol}
                        unit={p.unit}
                        value={p.value}
                        min={p.min}
                        max={p.max}
                        step={p.step}
                        accent={meta?.accent ?? "brass"}
                        showTicks
                        onChange={(nextVal) => updateParam(p.name, nextVal)}
                      />
                    )
                  })}
                </div>

                {secondaryParams.length > 0 && (
                  <div className="orrery-disclosure">
                    <button
                      type="button"
                      className="orrery-disclosure__trigger"
                      aria-expanded={showMoreMoles}
                      onClick={() => {
                        feedback.toggle(!showMoreMoles)
                        setShowMoreMoles((v) => !v)
                      }}
                    >
                      <span>更多初始物料条件</span>
                      {showMoreMoles ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                    <AnimatePresence initial={false}>
                      {showMoreMoles && (
                        <motion.div
                          key="secondary-moles"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                          className="orrery-disclosure__body"
                        >
                          {secondaryParams.map((p) => {
                            const meta = PARAM_META[p.name]
                            return (
                              <BrassRulerSlider
                                key={p.name}
                                label={p.label}
                                symbol={meta?.symbol}
                                unit={p.unit}
                                value={p.value}
                                min={p.min}
                                max={p.max}
                                step={p.step}
                                accent={meta?.accent ?? "indigo"}
                                showTicks
                                onChange={(nextVal) => updateParam(p.name, nextVal)}
                              />
                            )
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            ) : (
              <div className="orrery-mol-tabs">
                <FolioTabs
                  items={moleculeTabItems}
                  value={mol.id}
                  onChange={handleSelectMolecule}
                  variant="pill"
                  accent="vermilion"
                  size="sm"
                  ariaLabel="选择三维分子标本"
                />
              </div>
            )}
          </div>

          {/* SLOT 4 (3D Molecule): Molecular Structure Parameters Table (Right col in wide; collapsible below actions in narrow) */}
          {mol && (
            <div className="orrery-slot--monograph">
              <button
                type="button"
                className="orrery-narrow-only orrery-disclosure__trigger"
                aria-expanded={showDetailTable}
                onClick={() => {
                  feedback.toggle(!showDetailTable)
                  setShowDetailTable((v) => !v)
                }}
              >
                <span>{showDetailTable ? "收起分子结构参数表" : "展开分子结构参数表"}</span>
                {showDetailTable ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>

              <div className="orrery-narrow-collapsible" data-open={showDetailTable ? "true" : "false"}>
                <div className="orrery-panel-section">
                  <div className="orrery-panel-head orrery-wide-only-flex">
                    <h3 className="orrery-panel-heading">
                      <span className="orrery-section-num">§ 01</span>
                      分子结构参数表
                    </h3>
                  </div>
                  <table className="orrery-monograph-table">
                    <thead>
                      <tr>
                        <th>结构特征</th>
                        <th data-numeric="true">测定结果</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>空间构型</td>
                        <td
                          data-numeric="true"
                          style={{ fontFamily: "var(--font-sans)", fontWeight: 600, color: "var(--ink)" }}
                        >
                          {mol.geometry}
                        </td>
                      </tr>
                      <tr>
                        <td>中心原子杂化</td>
                        <td data-numeric="true" className="orrery-mono-val">
                          {mol.hybridization}
                        </td>
                      </tr>
                      <tr>
                        <td>标准键角</td>
                        <td data-numeric="true" className="orrery-mono-val">
                          {mol.id === "C2H5OH" ? "109.5° / 104.5°" : `${mol.bond_angle_deg.toFixed(1)}°`}
                        </td>
                      </tr>
                      <tr>
                        <td>分子极性</td>
                        <td
                          data-numeric="true"
                          style={{ fontFamily: "var(--font-sans)", fontWeight: 600, color: "var(--ink)" }}
                        >
                          {mol.polarity}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SLOT 3: Single Calm Action Footer (Verification Pill + Sync + Observe CTA; NO duplicate Share in embedded) */}
          <div className="orrery-slot--actions">
            <footer className="orrery-action-footer">
              <div className="orrery-action-footer__status">
                <OriginPopover
                  side="top"
                  align="start"
                  ariaLabel="科学验算依据"
                  contentClassName="orrery-proof-slip"
                  trigger={
                    <button type="button" className={statusPillClass} role="status">
                      {isVerified ? <Check size={12} /> : <span aria-hidden="true">○</span>}
                      <span>
                        {isVerified
                          ? "已核验 ▾"
                          : dirty
                            ? "待同步验算 ▾"
                            : "验算未通过 ▾"}
                      </span>
                    </button>
                  }
                >
                  <div className="orrery-proof-slip">
                    <h4 className="orrery-proof-slip__title">
                      <span>
                        <MathText text={effectiveBadge.label} />
                      </span>
                      <span className="orrery-section-num">§ 守恒核验</span>
                    </h4>
                    <p className="orrery-proof-slip__scope">
                      <MathText text={effectiveBadge.scope_notice} />
                    </p>
                    {!mol && sim && (
                      <div className="orrery-proof-metrics">
                        <span>原子守恒残差 {sim.residual.toExponential(1)} mol</span>
                        {badge?.metrics.mass_action_residual !== null &&
                          badge?.metrics.mass_action_residual !== undefined && (
                            <span>
                              质量作用残差 {badge.metrics.mass_action_residual.toExponential(1)}
                            </span>
                          )}
                      </div>
                    )}
                    {effectiveBadge.checks.length > 0 ? (
                      <div className="orrery-proof-checks">
                        {effectiveBadge.checks.map((c) => (
                          <div key={c.name} className="orrery-proof-check">
                            <span
                              className={`orrery-proof-check__mark ${
                                c.passed ? "orrery-proof-check__mark--ok" : "orrery-proof-check__mark--fail"
                              }`}
                            >
                              {c.passed ? "✓" : "×"}
                            </span>
                            <span>
                              <strong>{c.name}</strong>　<MathText text={c.detail} />
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="orrery-marginalia" style={{ margin: 0 }}>
                        当前参数与上次核验快照不同，点击「同步验算」即可执行实时守恒核验。
                      </p>
                    )}
                  </div>
                </OriginPopover>

                {onVerifyChemistry && (
                  <TactileButton
                    variant={dirty ? "primary" : "outline"}
                    size="xs"
                    loading={busy}
                    onClick={() => void verify()}
                    iconLeft={<RefreshCw size={12} />}
                  >
                    {busy ? "验算中…" : dirty ? "同步验算" : "重新验算"}
                  </TactileButton>
                )}
              </div>

              {(onObserved || (!embedded && onShare)) && (
                <div className="orrery-action-footer__cta">
                  {onObserved && (
                    <TactileButton
                      variant="primary"
                      size="sm"
                      onClick={() => onObserved(observationSummary)}
                    >
                      记录当前读数并解释
                    </TactileButton>
                  )}

                  {!embedded && onShare && (
                    <OriginPopover
                      open={shareOpen}
                      onOpenChange={setShareOpen}
                      side="top"
                      align="end"
                      ariaLabel="分享实验卡选项"
                      trigger={
                        <TactileButton variant="outline" size="sm" iconLeft={<Share2 size={13} />}>
                          分享实验卡
                        </TactileButton>
                      }
                    >
                      <div className="orrery-share-popover">
                        <h4 className="orrery-share-popover__title">生成交互实验链接</h4>
                        <p className="orrery-share-popover__desc">
                          保留当前参数与状态快照。默认仅持链接者可访问，不会自动公开至展馆。
                        </p>
                        <label className="orrery-share-check">
                          <input
                            type="checkbox"
                            checked={sharePublic}
                            onChange={(e) => setSharePublic(e.target.checked)}
                          />
                          <span>
                            同时公开至科学展馆
                            <small>勾选后其他同学可在「探索 · 科学展馆」检索并复刻</small>
                          </span>
                        </label>
                        <TactileButton
                          variant="primary"
                          size="sm"
                          loading={sharing}
                          onClick={() => void handleShareSubmit()}
                        >
                          {sharing ? "正在生成…" : "生成分享链接"}
                        </TactileButton>
                      </div>
                    </OriginPopover>
                  )}
                </div>
              )}
            </footer>

            {(error || effectiveBadge.error) && (
              <p className="orrery-alert" role="alert">
                {error || effectiveBadge.error}
              </p>
            )}
          </div>

          {/* SLOT 5: Quiet sepia inquiry marginalia */}
          {inquiryNote && (
            <div className="orrery-slot--marginalia">
              <div className="orrery-marginalia">
                <MathText text={inquiryNote} />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

export default ChemistryScene
