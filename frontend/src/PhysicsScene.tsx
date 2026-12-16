import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pause,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  RotateCcw,
  Share2,
  SkipForward,
  X,
} from "lucide-react"
import { MathText } from "./MathText"
import {
  BrassRulerSlider,
  NumberTicker,
  NumberTickerGroup,
  OriginPopover,
  ScholarCitation,
  TactileButton,
  type BrassRulerSliderAccent,
} from "./design"
import "./stem.css"

type Values = Record<string, number>

export type PhysicsParamSpec = {
  name: string
  label: string
  unit: string
  value: number
  min: number
  max: number
  step: number
}
export type PhysicsVerificationBadge = {
  level: "L3"
  verified: boolean
  label: string
  scope_notice: string
  metrics: {
    radius_m: number | null
    exit_speed_ms: number | null
    accel_ms2: number | null
    conservation_residual: number
    flight_time_s: number
    max_speed_ms: number
    heat_j: number | null
  }
  checks: { name: string; passed: boolean; detail: string }[]
  error: string | null
}
export type PhysicsSceneSpec = {
  kind: "rk4_physics_lab"
  model_kind: "charged_particle_em" | "incline_block_energy"
  title: string
  subtitle: string
  params: PhysicsParamSpec[]
  poe_prompt: string
  verification: PhysicsVerificationBadge
}
export type PhysicsSceneLiveState = {
  scene: PhysicsSceneSpec
  verification: PhysicsVerificationBadge
  dirty: boolean
}
type Props = {
  scene: PhysicsSceneSpec
  embedded?: boolean
  onClose?: () => void
  onObserved?: (summary: string) => void
  onShare?: (scene: PhysicsSceneSpec, opts?: { isPublicGallery?: boolean }) => void | Promise<void>
  onVerifyPhysics?: (
    modelKind: PhysicsSceneSpec["model_kind"],
    params: Values,
  ) => Promise<PhysicsVerificationBadge>
  onStateChange?: (state: PhysicsSceneLiveState) => void
}

type Point = { t: number; x: number; y: number; vx: number; vy: number }

// Exact 4th-order Runge-Kutta Integrator (UNTOUCHED)
function step(z: Point, h: number, ax: number, ay: number, omega: number): Point {
  const rate = (u: Point) => [u.vx, u.vy, ax + omega * u.vy, ay - omega * u.vx]
  const add = (k: number[], dt: number) => ({
    t: z.t + dt,
    x: z.x + dt * k[0],
    y: z.y + dt * k[1],
    vx: z.vx + dt * k[2],
    vy: z.vy + dt * k[3],
  })
  const a = rate(z),
    b = rate(add(a, h / 2)),
    c = rate(add(b, h / 2)),
    d = rate(add(c, h))
  return add(
    a.map((v, i) => (v + 2 * b[i] + 2 * c[i] + d[i]) / 6),
    h,
  )
}

function simulate(em: boolean, p: Values) {
  const v = p.v0,
    theta = ((p.theta_deg ?? 0) * Math.PI) / 180,
    g = p.g ?? 9.8
  const raw = em ? 0 : g * (Math.sin(theta) - p.mu * Math.cos(theta))
  const a = Math.abs(raw) < 1e-14 || (!v && raw < 0) ? 0 : raw
  const entry = em ? p.x_split / v : Infinity
  const ay = em ? p.q_over_m * p.E : 0,
    omega = em ? p.q_over_m * p.B : 0
  const back = em ? entry + (Math.PI + 2 * Math.atan2(ay * entry, v)) / omega : Infinity
  const radius = em && entry <= 3 ? Math.hypot(v, ay * entry) / omega : null
  const end = em
    ? 3
    : !v && !a
      ? 0
      : v * v + 2 * a * p.L < 0
        ? -v / a
        : (2 * p.L) / (v + Math.sqrt(v * v + 2 * a * p.L))
  const magnetic = (t: number) => t >= entry && t < back
  const advance = (z: Point, t: number) =>
    magnetic(z.t) ? step(z, t - z.t, 0, 0, omega) : step(z, t - z.t, a, ay, 0)
  let z = { t: 0, x: 0, y: 0, vx: v, vy: 0 }
  const points = [z]
  let left = 0,
    right = em ? p.x_split : p.L,
    top = 0,
    bottom = 0
  // Constant acceleration permits direct sampling even for very long slides.
  const dt = em ? 0.002 : Math.max(0.002, end / 10000)
  while (z.t < end) {
    const t = Math.min(end, z.t + dt, z.t < entry ? entry : z.t < back ? back : Infinity)
    z = { ...advance(z, t), t }
    points.push(z)
    left = Math.min(left, z.x)
    right = Math.max(right, z.x)
    top = Math.max(top, z.y)
    bottom = Math.min(bottom, z.y)
  }
  function at(t: number) {
    let lo = 0,
      hi = points.length
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (points[mid].t <= t) lo = mid
      else hi = mid
    }
    return advance(points[lo], t)
  }
  const entryY = em ? (ay * entry * entry) / 2 : 0
  const returnY = back <= end ? at(back).y : 0
  function electricDistance(point: Point) {
    if (point.t < entry) return point.y
    return entryY + (point.t >= back ? point.y - returnY : 0)
  }
  return {
    em,
    p,
    a,
    theta,
    entry,
    ay,
    omega,
    radius,
    end,
    magnetic,
    points,
    at,
    left,
    right,
    top,
    bottom,
    electricDistance,
  }
}

type SimResult = ReturnType<typeof simulate>

const PARAM_META: Record<string, { symbol: string; accent: BrassRulerSliderAccent }> = {
  v0: { symbol: "v₀", accent: "vermilion" },
  E: { symbol: "E", accent: "indigo" },
  B: { symbol: "B", accent: "brass" },
  q_over_m: { symbol: "q/m", accent: "emerald" },
  x_split: { symbol: "x₀", accent: "indigo" },
  theta_deg: { symbol: "θ", accent: "brass" },
  mu: { symbol: "μ", accent: "vermilion" },
  L: { symbol: "L", accent: "indigo" },
  m: { symbol: "m", accent: "emerald" },
  g: { symbol: "g", accent: "brass" },
}

const PRIMARY_EM = ["v0", "E", "B"]
const PRIMARY_SLOPE = ["theta_deg", "mu", "v0"]

function cleanPrompt(text: string): string {
  return text.replace(/\bPOE-?T\b\s*[:：·\-—]?\s*/gi, "").trim()
}

function valuesEqual(a: Values | null, b: Values): boolean {
  if (!a) return false
  return Object.keys(b).every((k) => Math.abs((a[k] ?? NaN) - b[k]) < 1e-9)
}

function drawPhysics(
  canvas: HTMLCanvasElement,
  sim: SimResult,
  z: Point,
  baselineSim: SimResult | null,
  time: number,
) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    dpr = window.devicePixelRatio || 1
  if (!w || !h) return
  if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr)
  if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)

  const css = getComputedStyle(canvas)
  const color = (name: string, fallback: string) => css.getPropertyValue("--" + name).trim() || fallback
  const indigo = color("indigo", "#23486A")
  const vermilion = color("vermilion", "#B84A32")
  const brass = color("brass", "#B67822")
  const emerald = color("emerald", "#2B6E57")
  const ink = color("ink", "#1B1A17")
  const muted = color("muted", "#7B7263")
  const line = color("line", "#DFD7C5")
  const surface = color("surface", "#FCF9F2")
  const surface2 = color("surface-2", "#EFE8D9")

  ctx.font = "italic 13.5px 'Source Serif 4', Georgia, serif"
  ctx.lineCap = "round"

  const segment = (x: number, y: number, dx: number, dy: number, stroke: string, width = 1) => {
    ctx.strokeStyle = stroke
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + dx, y + dy)
    ctx.stroke()
  }

  const arrow = (x: number, y: number, dx: number, dy: number, stroke: string, label: string) => {
    if (Math.hypot(dx, dy) < 0.001) return
    const angle = Math.atan2(dy, dx)
    segment(x, y, dx, dy, stroke, label ? 2.1 : 1)
    for (const side of [-0.48, 0.48]) {
      const size = label ? 7 : 4
      segment(x + dx, y + dy, -size * Math.cos(angle + side), -size * Math.sin(angle + side), stroke, 1.55)
    }
    if (label) {
      ctx.fillStyle = stroke
      ctx.fillText(label, x + dx + (dx < -1 ? -16 : 5), y + dy + (dy < 0 ? -4 : 13))
    }
  }

  const { p, theta, radius, entry, ay, omega } = sim

  if (sim.em) {
    const left = baselineSim ? Math.min(sim.left, baselineSim.left) : sim.left
    const right = baselineSim ? Math.max(sim.right, baselineSim.right) : sim.right
    const top = baselineSim ? Math.max(sim.top, baselineSim.top) : sim.top
    const bottom = baselineSim ? Math.min(sim.bottom, baselineSim.bottom) : sim.bottom

    const pad = Math.min(h < 270 ? 44 : 62, w * 0.14)
    const vPad = h < 270 ? 70 : 110
    const scale = Math.min(
      (w - 2 * pad) / Math.max(1e-4, right - left),
      (h - vPad) / Math.max(1e-4, top - bottom || 1),
    )
    const X = (x: number) => w / 2 + (x - (left + right) / 2) * scale
    const Y = (y: number) => h / 2 - (y - (top + bottom) / 2) * scale
    const split = X(p.x_split)

    // Field zone washes (copperplate pastel tint)
    ctx.save()
    ctx.globalAlpha = 0.055
    ctx.fillStyle = indigo
    ctx.fillRect(0, 0, Math.max(0, split), h)
    ctx.fillStyle = brass
    ctx.fillRect(Math.max(0, split), 0, Math.max(0, w - split), h)
    ctx.restore()

    // E-field vertical lines & B-field cross markers
    ctx.save()
    ctx.globalAlpha = 0.28
    for (let x = 22; x < split - 10; x += 34) {
      for (let y = 52; y < h - 16; y += 46) {
        arrow(x, y, 0, -20 * Math.sign(p.E || 1), indigo, "")
      }
    }
    for (let x = split + 18; x < w - 10; x += 30) {
      for (let y = 44; y < h - 12; y += 30) {
        segment(x - 3, y - 3, 6, 6, muted, 1)
        segment(x - 3, y + 3, 6, -6, muted, 1)
      }
    }
    ctx.restore()

    // Field boundary rule x = x_split
    ctx.save()
    ctx.setLineDash([5, 4])
    segment(split, 0, 0, h, muted, 1.1)
    ctx.restore()

    // Cyclotron reference circle for live trajectory
    if (radius !== null) {
      ctx.save()
      ctx.setLineDash([4, 4])
      ctx.strokeStyle = brass
      ctx.globalAlpha = 0.65
      ctx.lineWidth = 1.25
      ctx.beginPath()
      ctx.arc(
        X(p.x_split + (ay * entry) / omega),
        Y((ay * entry * entry) / 2 - p.v0 / omega),
        radius * scale,
        0,
        2 * Math.PI,
      )
      ctx.stroke()
      ctx.restore()
    }

    // Ghost reference trajectory (when locked & modified!)
    if (baselineSim) {
      ctx.save()
      ctx.beginPath()
      ctx.setLineDash([5, 4])
      ctx.strokeStyle = muted
      ctx.globalAlpha = 0.65
      ctx.lineWidth = 1.75
      baselineSim.points.forEach((u, idx) => {
        if (idx === 0) ctx.moveTo(X(u.x), Y(u.y))
        else ctx.lineTo(X(u.x), Y(u.y))
      })
      ctx.stroke()

      const bz = baselineSim.at(Math.min(time, baselineSim.end))
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.arc(X(bz.x), Y(bz.y), 4.2, 0, Math.PI * 2)
      ctx.fillStyle = surface
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = muted
      ctx.stroke()
      ctx.restore()
    }

    // Field labels
    ctx.font = "italic 600 13.5px 'Source Serif 4', Georgia, serif"
    ctx.fillStyle = indigo
    ctx.fillText("E 匀强电场", 14, 22)
    ctx.fillStyle = brass
    ctx.textAlign = "right"
    ctx.fillText("B 匀强磁场 (⊗)", w - 14, 22)
    ctx.textAlign = "left"
    ctx.font = "11px 'JetBrains Mono', ui-monospace, monospace"
    ctx.fillStyle = muted
    ctx.fillText("x = " + p.x_split + " m", Math.min(w - 110, Math.max(88, split + 6)), 22)

    // Future faint path + traced live path in Indigo
    for (const future of [true, false]) {
      ctx.save()
      ctx.beginPath()
      ctx.strokeStyle = indigo
      ctx.lineWidth = future ? 1.35 : 2.6
      ctx.globalAlpha = future ? 0.28 : 1
      let started = false
      for (const u of sim.points) {
        if (!future && u.t > z.t) break
        if (!started) {
          ctx.moveTo(X(u.x), Y(u.y))
          started = true
        } else {
          ctx.lineTo(X(u.x), Y(u.y))
        }
      }
      if (!future) ctx.lineTo(X(z.x), Y(z.y))
      ctx.stroke()
      ctx.restore()
    }

    // Velocity & Force vectors + particle bead
    const px = X(z.x),
      py = Y(z.y),
      speed = Math.max(1e-6, Math.hypot(z.vx, z.vy))
    ctx.font = "italic 600 13px 'Source Serif 4', Georgia, serif"
    arrow(px, py, (44 * z.vx) / speed, (-44 * z.vy) / speed, vermilion, "v")
    if (sim.magnetic(z.t)) arrow(px, py, (37 * z.vy) / speed, (37 * z.vx) / speed, brass, "F")
    else arrow(px, py, 0, -37 * Math.sign(ay || 1), brass, "F")

    ctx.beginPath()
    ctx.arc(px, py, 6, 0, Math.PI * 2)
    ctx.fillStyle = surface
    ctx.fill()
    ctx.lineWidth = 2.4
    ctx.strokeStyle = indigo
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(px, py, 2.8, 0, Math.PI * 2)
    ctx.fillStyle = indigo
    ctx.fill()
  } else {
    // Incline Plane Copperplate Diagram
    const c = Math.cos(theta),
      s = Math.sin(theta)
    const hPad = w < 480 ? 96 : 148
    const vPad = h < 270 ? 84 : 144
    const length = Math.min((w - hPad) / Math.max(0.1, c), (h - vPad) / Math.max(0.1, s))
    const x = (w - length * c) / 2,
      y = (h - length * s) / 2 + (h < 270 ? 4 : 8)

    // Incline body
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x, y + length * s)
    ctx.lineTo(x + length * c, y + length * s)
    ctx.closePath()
    ctx.fillStyle = surface2
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = line
    ctx.stroke()

    // Surface top hairline
    segment(x, y, length * c, length * s, indigo, 2.2)

    // Angle arc θ
    ctx.strokeStyle = brass
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(x + length * c, y + length * s, 34, Math.PI, Math.PI + theta)
    ctx.stroke()
    ctx.fillStyle = ink
    ctx.fillText("θ", x + length * c - 50, y + length * s - 5)

    // Ghost reference block at same timestamp (when baseline locked & params differ)
    if (baselineSim) {
      const bz = baselineSim.at(Math.min(time, baselineSim.end))
      const frac = Math.max(0, Math.min(1, bz.x / Math.max(1e-4, baselineSim.p.L)))
      const gx = x + length * c * frac + 11 * s
      const gy = y + length * s * frac - 11 * c
      ctx.save()
      ctx.translate(gx, gy)
      ctx.rotate(theta)
      ctx.setLineDash([4, 3])
      ctx.strokeStyle = muted
      ctx.lineWidth = 1.5
      ctx.strokeRect(-16, -11, 32, 22)
      ctx.restore()
    }

    // Live block
    const fracLive = Math.max(0, Math.min(1, z.x / Math.max(1e-4, p.L)))
    const bx = x + length * c * fracLive + 11 * s
    const by = y + length * s * fracLive - 11 * c
    ctx.save()
    ctx.translate(bx, by)
    ctx.rotate(theta)
    ctx.fillStyle = indigo
    ctx.fillRect(-16, -11, 32, 22)
    ctx.strokeStyle = surface
    ctx.lineWidth = 1
    ctx.strokeRect(-15.5, -10.5, 31, 21)
    ctx.restore()

    // Force vectors: mg (vermilion), N (brass), f (emerald)
    const f = z.vx <= 0 && !sim.end ? s : p.mu * c
    const vecLen = h < 270 ? 36 : 48
    ctx.font = "italic 600 13px 'Source Serif 4', Georgia, serif"
    arrow(bx, by, 0, vecLen, vermilion, "mg")
    arrow(bx, by, vecLen * c * s, -vecLen * c * c, brass, "N")
    arrow(bx, by, -vecLen * f * c, -vecLen * f * s, emerald, "f")
  }
}

export function PhysicsScene(props: Props) {
  return <Lab key={JSON.stringify(props.scene)} {...props} />
}

function Lab({
  scene,
  embedded = false,
  onClose,
  onObserved,
  onShare,
  onVerifyPhysics,
  onStateChange,
}: Props) {
  const initialValues = useMemo<Values>(
    () => Object.fromEntries(scene.params.map((p) => [p.name, p.value])),
    [scene.params],
  )
  const [params, setParams] = useState<Values>(() => ({ ...initialValues }))
  const [baselineValues, setBaselineValues] = useState<Values | null>(() => ({ ...initialValues }))
  const [badge, setBadge] = useState<PhysicsVerificationBadge | null>(scene.verification)
  const [dirty, setDirty] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [showMoreParams, setShowMoreParams] = useState(false)
  const [showDetailTable, setShowDetailTable] = useState(false)

  // Share popover state (private by default)
  const [shareOpen, setShareOpen] = useState(false)
  const [sharePublic, setSharePublic] = useState(false)
  const [sharing, setSharing] = useState(false)

  const request = useRef(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const position = useRef(0)
  const onStateChangeRef = useRef(onStateChange)
  onStateChangeRef.current = onStateChange

  const em = scene.model_kind === "charged_particle_em"
  const sim = useMemo(() => simulate(em, params), [em, params])
  const hasBaselineDiff = baselineValues !== null && !valuesEqual(baselineValues, params)
  const baselineSim = useMemo(
    () => (baselineValues ? simulate(em, baselineValues) : null),
    [em, baselineValues],
  )
  const z = useMemo(() => sim.at(time), [sim, time])
  const { end, theta, ay, radius } = sim

  const speed = Math.hypot(z.vx, z.vy)
  const weight = (params.m ?? 1) * (params.g ?? 9.8)
  const kinetic = ((params.m ?? 1) * speed ** 2) / 2
  const potential = Math.max(0, weight * ((params.L ?? 1) - z.x) * Math.sin(theta))
  const heat = weight * (params.mu ?? 0) * Math.cos(theta) * z.x
  const total = Math.max(
    1e-9,
    ((params.m ?? 1) * (params.v0 ?? 0) ** 2) / 2 + weight * (params.L ?? 1) * Math.sin(theta),
  )
  const electricY = sim.electricDistance(z)
  const residual = em
    ? Math.abs((speed ** 2 - params.v0 ** 2) / 2 - ay * electricY) / Math.max(1, speed ** 2 / 2)
    : Math.abs(kinetic + potential + heat - total) / Math.max(1, total)

  const effectiveBadge = useMemo<PhysicsVerificationBadge>(() => {
    if (!dirty && badge) return badge
    return {
      level: "L3",
      verified: false,
      label: "参数已变更 · 点击验算同步",
      scope_notice: scene.verification.scope_notice,
      metrics: {
        radius_m: radius,
        exit_speed_ms: null,
        accel_ms2: em ? null : sim.a,
        conservation_residual: residual,
        flight_time_s: end,
        max_speed_ms: speed,
        heat_j: em ? null : heat,
      },
      checks: [],
      error: null,
    }
  }, [badge, dirty, em, end, heat, radius, residual, scene.verification.scope_notice, sim.a, speed])

  const currentSnapshot = useMemo<PhysicsSceneSpec>(
    () => ({
      ...scene,
      params: scene.params.map((p) => ({ ...p, value: params[p.name] ?? p.value })),
      verification: effectiveBadge,
    }),
    [effectiveBadge, params, scene],
  )

  useEffect(() => {
    onStateChangeRef.current?.({
      scene: currentSnapshot,
      verification: effectiveBadge,
      dirty,
    })
  }, [currentSnapshot, dirty, effectiveBadge])

  const currentRef = useRef({ z, time })
  useLayoutEffect(() => {
    currentRef.current = { z, time }
    if (canvas.current) {
      drawPhysics(canvas.current, sim, z, hasBaselineDiff ? baselineSim : null, time)
    }
  }, [sim, z, baselineSim, hasBaselineDiff, time])

  useLayoutEffect(() => {
    const node = canvas.current
    if (!node) return
    const paint = () =>
      drawPhysics(
        node,
        sim,
        currentRef.current.z,
        hasBaselineDiff ? baselineSim : null,
        currentRef.current.time,
      )
    const resize = new ResizeObserver(paint)
    resize.observe(node)
    const theme = new MutationObserver(paint)
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class", "style"],
    })
    window.addEventListener("resize", paint)
    return () => {
      resize.disconnect()
      theme.disconnect()
      window.removeEventListener("resize", paint)
    }
  }, [sim, baselineSim, hasBaselineDiff])

  useEffect(() => {
    if (!playing) return
    const start = performance.now() - position.current * 1000
    let frame = 0
    function tick(now: number) {
      const next = Math.max(0, Math.min(end, (now - start) / 1000))
      position.current = next
      setTime(next)
      if (next < end) frame = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, end])

  const seek = useCallback((t: number) => {
    const clamped = Math.max(0, Math.min(end, t))
    setPlaying(false)
    position.current = clamped
    setTime(clamped)
  }, [end])

  const updateParam = useCallback(
    (name: string, val: number) => {
      request.current++
      setDirty(true)
      setBadge(null)
      setPending(false)
      setError("")
      setPlaying(false)
      position.current = 0
      setTime(0)
      setParams((prev) => ({ ...prev, [name]: val }))
    },
    [],
  )

  async function verify() {
    if (!onVerifyPhysics) return
    const id = ++request.current
    setPending(true)
    setError("")
    try {
      const result = await onVerifyPhysics(scene.model_kind, { ...params })
      if (id === request.current) {
        setBadge(result)
        setDirty(false)
      }
    } catch {
      if (id === request.current) setError("验算请求失败，请重试。")
    } finally {
      if (id === request.current) setPending(false)
    }
  }

  async function handleShareSubmit() {
    if (!onShare || sharing) return
    const id = request.current
    setSharing(true)
    setError("")
    try {
      await onShare(currentSnapshot, { isPublicGallery: sharePublic })
      setShareOpen(false)
    } catch {
      if (request.current === id) setError("分享失败，请重试。")
    } finally {
      setSharing(false)
    }
  }

  const energies = [
    { label: "动能 Eₖ", value: kinetic, color: "var(--emerald)" },
    { label: "势能 Eₚ", value: potential, color: "var(--brass)" },
    { label: "摩擦生热 Q", value: heat, color: "var(--vermilion)" },
  ]

  const summary = [
    scene.title,
    `t = ${time.toFixed(3)} s`,
    `v(t) = ${speed.toFixed(3)} m/s`,
    em
      ? `R = ${radius === null ? "未入场" : radius.toFixed(3) + " m"}`
      : `a = ${sim.a.toFixed(3)} m/s²`,
    `守恒残差 = ${residual.toExponential(1)}`,
    ...(em ? [] : energies.map((e) => `${e.label} = ${e.value.toFixed(3)} J`)),
    JSON.stringify(params),
  ].join("，")

  const isVerified = !dirty && !!badge?.verified
  const statusPillClass = isVerified
    ? "orrery-status-pill orrery-status-pill--verified"
    : dirty
      ? "orrery-status-pill orrery-status-pill--dirty"
      : "orrery-status-pill orrery-status-pill--error"

  const adjustableParams = useMemo(
    () => scene.params.filter((p) => p.min < p.max),
    [scene.params],
  )
  const primaryOrder = em ? PRIMARY_EM : PRIMARY_SLOPE
  const primaryParams = useMemo(() => {
    const picked = adjustableParams.filter((p) => primaryOrder.includes(p.name))
    const ordered = [...picked].sort(
      (a, b) => primaryOrder.indexOf(a.name) - primaryOrder.indexOf(b.name),
    )
    return ordered.length > 0 ? ordered : adjustableParams.slice(0, 3)
  }, [adjustableParams, primaryOrder])
  const secondaryParams = useMemo(() => {
    const set = new Set(primaryParams.map((p) => p.name))
    return adjustableParams.filter((p) => !set.has(p.name))
  }, [adjustableParams, primaryParams])

  const paramsDifferFromInitial = !valuesEqual(initialValues, params)
  const inquiryNote = cleanPrompt(scene.poe_prompt || "")

  const baselineSpeed = useMemo(() => {
    if (!baselineSim || !hasBaselineDiff) return null
    const bz = baselineSim.at(Math.min(time, baselineSim.end))
    return Math.hypot(bz.vx, bz.vy)
  }, [baselineSim, hasBaselineDiff, time])

  const speedChanged = baselineSpeed !== null && Math.abs(speed - baselineSpeed) > 0.01
  const radiusChanged =
    em &&
    baselineSim !== null &&
    hasBaselineDiff &&
    baselineSim.radius !== null &&
    radius !== null &&
    Math.abs(radius - baselineSim.radius) >= 1e-3
  const accelChanged =
    !em &&
    baselineSim !== null &&
    hasBaselineDiff &&
    Math.abs(sim.a - baselineSim.a) >= 1e-3

  const resetAllParams = () => {
    request.current++
    setDirty(true)
    setBadge(null)
    setPending(false)
    setError("")
    seek(0)
    setParams({ ...initialValues })
  }

  return (
    <section
      className={`orrery-instrument ${
        embedded ? "orrery-instrument--embedded" : "orrery-instrument--standalone"
      }`}
    >
      {!embedded && (
        <header className="orrery-inst-head">
          <div className="orrery-inst-title-group">
            <div className="orrery-inst-eyebrow">
              <span className="orrery-section-num">
                § {em ? "电磁组合场轨迹仪" : "斜面动力学能量仪"}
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

      <div className="orrery-desk">
        <div className="orrery-desk__left">
          {/* SLOT 1: Compact 1-Row Transport/Baseline Bar + Crisp Canvas + Time Rail + Live Telemetry */}
          <div className="orrery-slot--plate">
            <figure className="orrery-plate">
              <figcaption className="orrery-cond-bar">
                <div className="orrery-cond-bar__main">
                  <div className="orrery-transport-btns">
                    <TactileButton
                      variant={playing ? "vermilion" : "primary"}
                      size="xs"
                      disabled={!end}
                      onClick={() => {
                        if (time >= end) seek(0)
                        setPlaying((p) => !p)
                      }}
                      iconLeft={playing ? <Pause size={12} /> : <Play size={12} />}
                    >
                      {playing ? "暂停" : "播放"}
                    </TactileButton>
                    <TactileButton
                      variant="outline"
                      size="xs"
                      disabled={!end}
                      onClick={() => seek(Math.min(end, time + Math.max(0.02, end / 40)))}
                      iconLeft={<SkipForward size={12} />}
                      aria-label="单步前进"
                      title="单步前进"
                    >
                      <span className="orrery-btn-label-wide">单步</span>
                    </TactileButton>
                    <TactileButton
                      variant="ghost"
                      size="xs"
                      onClick={() => seek(0)}
                      iconLeft={<RotateCcw size={12} />}
                      aria-label="时间归零"
                      title="时间归零"
                    >
                      <span className="orrery-btn-label-wide">归零</span>
                    </TactileButton>
                  </div>

                  <div className="orrery-plate__legend orrery-wide-only-flex">
                    <span className="orrery-legend-item">
                      <span className="orrery-legend-swatch" style={{ background: "var(--indigo)" }} />
                      {em ? "轨迹" : "滑块"}
                    </span>
                    <span className="orrery-legend-item">
                      <span className="orrery-legend-swatch" style={{ background: "var(--vermilion)" }} />
                      {em ? "v" : "mg"}
                    </span>
                    <span className="orrery-legend-item">
                      <span className="orrery-legend-swatch" style={{ background: "var(--brass)" }} />
                      {em ? "F / R" : "N"}
                    </span>
                    {hasBaselineDiff && (
                      <span className="orrery-legend-item" style={{ color: "var(--muted)" }}>
                        <span className="orrery-legend-swatch orrery-legend-swatch--dashed" />
                        基线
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
                          onClick={() => setBaselineValues({ ...params })}
                          iconLeft={<Pin size={12} />}
                          title="以当前状态锁定为参考轨迹"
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
                        title="清除参考轨迹"
                      >
                        清除基线
                      </TactileButton>
                    </>
                  ) : (
                    <TactileButton
                      variant="outline"
                      size="xs"
                      sound="toggle"
                      onClick={() => setBaselineValues({ ...params })}
                      iconLeft={<Pin size={12} />}
                    >
                      锁定基线
                    </TactileButton>
                  )}
                  {paramsDifferFromInitial && (
                    <TactileButton
                      variant="ghost"
                      size="xs"
                      onClick={resetAllParams}
                      iconLeft={<RotateCcw size={12} />}
                      aria-label="恢复初始参数"
                      title="恢复初始参数"
                    >
                      <span className="orrery-btn-label-wide">重置</span>
                    </TactileButton>
                  )}
                  <ScholarCitation
                    marker="§ 内核"
                    title={em ? "RK4 电磁场动力学积分" : "斜面动力学功能守恒模型"}
                    variant="vermilion"
                    side="bottom"
                    align="end"
                    source="4th-Order Runge-Kutta · dt = 0.002 s"
                    quote={scene.verification.scope_notice}
                  />
                </div>
              </figcaption>

              <div className="orrery-plate__canvas-wrap">
                <canvas
                  ref={canvas}
                  role="img"
                  className="orrery-plate__canvas orrery-plate__canvas--phys"
                  aria-label={em ? "电场与磁场中的粒子轨迹、速度和受力" : "滑块沿斜面运动与受力"}
                />
              </div>

              {/* Incline energy ribbon (ultra-slim 5px in narrow mode; full bar with legend in wide mode) */}
              {!em && (
                <>
                  <div className="orrery-narrow-only">
                    <div className="orrery-energy-ribbon" aria-label="能量转化分布">
                      {energies.map((e) => (
                        <div
                          key={e.label}
                          style={{
                            width: `${Math.max(0, Math.min(100, (100 * e.value) / total))}%`,
                            background: e.color,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="orrery-wide-only">
                    <div className="orrery-energy-wrap">
                      <div className="orrery-energy-bar" aria-label="能量转化分布">
                        {energies.map((e) => (
                          <div
                            key={e.label}
                            style={{
                              width: `${Math.max(0, Math.min(100, (100 * e.value) / total))}%`,
                              background: e.color,
                            }}
                          />
                        ))}
                      </div>
                      <div className="orrery-energy-legend">
                        {energies.map((e) => (
                          <span key={e.label} className="orrery-probe-chip">
                            <span className="orrery-probe-dot" style={{ background: e.color }} />
                            <span>{e.label}</span>
                            <strong style={{ color: "var(--ink)" }}>
                              <NumberTicker
                                value={e.value}
                                format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                                suffix=" J"
                              />
                            </strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Slim Integrated Brass Time Scrubber Rail (~26px) */}
              <div className="orrery-time-rail">
                <span className="orrery-time-rail__label">
                  t = {time.toFixed(2)} / {end.toFixed(2)} s
                </span>
                <input
                  type="range"
                  className="orrery-time-rail__range"
                  aria-label="演进时刻 t"
                  min={0}
                  max={end > 0 ? end : 1}
                  step={end > 0 ? Math.max(0.001, Number((end / 300).toFixed(4))) : 0.01}
                  value={time}
                  disabled={!end}
                  onChange={(e) => seek(Number(e.target.value))}
                />
              </div>

              {/* Narrow-mode Compact Single-Row Live Telemetry Strip (~40px) */}
              <div className="orrery-narrow-only">
                <NumberTickerGroup>
                  <div className="orrery-telemetry-strip" aria-live="polite">
                    {em ? (
                      <>
                        <div className="orrery-telemetry-cell">
                          <span className="orrery-telemetry-cell__label">坐标 (x, y)</span>
                          <span className="orrery-telemetry-cell__val">
                            ({z.x.toFixed(2)}, {z.y.toFixed(2)}) m
                          </span>
                        </div>
                        <div className="orrery-telemetry-cell">
                          <span className="orrery-telemetry-cell__label">
                            <span>速率 v(t)</span>
                            {hasBaselineDiff && speedChanged && baselineSpeed !== null && (
                              <span className="orrery-telemetry-badge orrery-telemetry-badge--changed">
                                基线 {baselineSpeed.toFixed(1)}
                              </span>
                            )}
                          </span>
                          <span
                            className={`orrery-telemetry-cell__val ${
                              speedChanged ? "orrery-telemetry-cell__val--changed" : ""
                            }`}
                          >
                            <NumberTicker
                              value={speed}
                              format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                              suffix=" m/s"
                            />
                          </span>
                        </div>
                        <div className="orrery-telemetry-cell">
                          <span className="orrery-telemetry-cell__label">
                            <span>回旋半径 R</span>
                            {hasBaselineDiff && baselineSim?.radius !== null && radius !== null && (
                              <span
                                className={`orrery-telemetry-badge ${
                                  radiusChanged
                                    ? "orrery-telemetry-badge--changed"
                                    : "orrery-telemetry-badge--invariant"
                                }`}
                              >
                                {radiusChanged ? `基线 ${baselineSim.radius.toFixed(2)}` : "不变"}
                              </span>
                            )}
                          </span>
                          <span
                            className={`orrery-telemetry-cell__val ${
                              radiusChanged ? "orrery-telemetry-cell__val--changed" : ""
                            }`}
                          >
                            {radius === null ? (
                              "未入场"
                            ) : (
                              <NumberTicker
                                value={radius}
                                format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                                suffix=" m"
                              />
                            )}
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="orrery-telemetry-cell">
                          <span className="orrery-telemetry-cell__label">
                            <span>速率 v · a</span>
                            <span
                              className={`orrery-telemetry-badge ${
                                accelChanged
                                  ? "orrery-telemetry-badge--changed"
                                  : "orrery-telemetry-badge--muted"
                              }`}
                            >
                              a={sim.a.toFixed(2)}
                            </span>
                          </span>
                          <span
                            className={`orrery-telemetry-cell__val ${
                              speedChanged ? "orrery-telemetry-cell__val--changed" : ""
                            }`}
                          >
                            <NumberTicker
                              value={speed}
                              format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                              suffix=" m/s"
                            />
                          </span>
                        </div>
                        <div className="orrery-telemetry-cell">
                          <span className="orrery-telemetry-cell__label">
                            <span className="orrery-probe-chip">
                              <span className="orrery-probe-dot" style={{ background: "var(--emerald)" }} />
                              动能 Eₖ
                            </span>
                          </span>
                          <span className="orrery-telemetry-cell__val">
                            <NumberTicker
                              value={kinetic}
                              format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                              suffix=" J"
                            />
                          </span>
                        </div>
                        <div className="orrery-telemetry-cell">
                          <span className="orrery-telemetry-cell__label">
                            <span>势能 Eₚ · 热 Q</span>
                          </span>
                          <span className="orrery-telemetry-cell__val">
                            {potential.toFixed(1)} / {heat.toFixed(1)} J
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                </NumberTickerGroup>
              </div>

              {/* Wide-only Caption */}
              <div className="orrery-wide-only">
                <div className="orrery-plate__caption">
                  <span>
                    {em
                      ? "调节参数或拖动时间滑轨，观察 RK4 轨迹相对虚线基线的偏移。"
                      : "对照动能、重力势能与摩擦生热，检验斜面动力学功能守恒。"}
                  </span>
                </div>
              </div>
            </figure>
          </div>

          {/* SLOT 4: 3-Row Monograph Readout Table (Left col in wide; collapsible below actions in narrow) */}
          <div className="orrery-slot--monograph">
            <button
              type="button"
              className="orrery-narrow-only orrery-disclosure__trigger"
              aria-expanded={showDetailTable}
              onClick={() => setShowDetailTable((v) => !v)}
            >
              <span>{showDetailTable ? "收起详细对照表" : "展开详细对照表"}</span>
              {showDetailTable ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            <div className="orrery-narrow-collapsible" data-open={showDetailTable ? "true" : "false"}>
              <div className="orrery-monograph-wrap">
                <NumberTickerGroup>
                  <table className="orrery-monograph-table">
                    <thead>
                      <tr>
                        <th>物理量</th>
                        <th data-numeric="true">实时读数</th>
                        <th data-numeric="true">参考轨迹对比</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>瞬时速率 v(t)</td>
                        <td data-numeric="true" className="orrery-mono-val">
                          <NumberTicker
                            value={speed}
                            format={{ minimumFractionDigits: 3, maximumFractionDigits: 3 }}
                            suffix=" m/s"
                          />
                        </td>
                        <td data-numeric="true">
                          {!baselineSim ? (
                            <span className="orrery-delta orrery-delta--muted">未锁定参考</span>
                          ) : !hasBaselineDiff ? (
                            <span className="orrery-delta orrery-delta--muted">当前参考态</span>
                          ) : (
                            <span className="orrery-delta orrery-delta--changed">
                              {(baselineSpeed ?? speed).toFixed(2)} → {speed.toFixed(2)} m/s
                            </span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td>{em ? "磁场回旋半径 R" : "沿斜面加速度 a"}</td>
                        <td data-numeric="true" className="orrery-mono-val">
                          {em ? (
                            radius === null ? (
                              "未入场"
                            ) : (
                              <NumberTicker
                                value={radius}
                                format={{ minimumFractionDigits: 3, maximumFractionDigits: 3 }}
                                suffix=" m"
                              />
                            )
                          ) : (
                            <NumberTicker
                              value={sim.a}
                              format={{ minimumFractionDigits: 3, maximumFractionDigits: 3 }}
                              suffix=" m/s²"
                            />
                          )}
                        </td>
                        <td data-numeric="true">
                          {!baselineSim ? (
                            <span className="orrery-delta orrery-delta--muted">未锁定参考</span>
                          ) : !hasBaselineDiff ? (
                            <span className="orrery-delta orrery-delta--muted">当前参考态</span>
                          ) : em ? (
                            baselineSim.radius === null || radius === null ? (
                              <span className="orrery-delta orrery-delta--muted">边界未入场</span>
                            ) : !radiusChanged ? (
                              <span className="orrery-delta orrery-delta--invariant">无变化</span>
                            ) : (
                              <span className="orrery-delta orrery-delta--changed">
                                {baselineSim.radius.toFixed(3)} → {radius.toFixed(3)} m
                              </span>
                            )
                          ) : !accelChanged ? (
                            <span className="orrery-delta orrery-delta--invariant">无变化</span>
                          ) : (
                            <span className="orrery-delta orrery-delta--changed">
                              {baselineSim.a.toFixed(2)} → {sim.a.toFixed(2)} m/s²
                            </span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td>能量守恒残差</td>
                        <td data-numeric="true" className="orrery-mono-val">
                          {residual.toExponential(1)}
                        </td>
                        <td data-numeric="true">
                          <span className="orrery-delta orrery-delta--invariant">
                            总时长 {end.toFixed(2)} s
                          </span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </NumberTickerGroup>
              </div>
            </div>
          </div>
        </div>

        <div className="orrery-desk__right">
          {/* SLOT 2: Primary BrassRulerSliders Immediately Below Telemetry */}
          <div className="orrery-slot--controls">
            <div className="orrery-panel-section">
              <div className="orrery-panel-head orrery-wide-only-flex">
                <h3 className="orrery-panel-heading">
                  <span className="orrery-section-num">§ 01</span>
                  实验参数调控
                </h3>
                {paramsDifferFromInitial && (
                  <TactileButton
                    variant="ghost"
                    size="xs"
                    onClick={resetAllParams}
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
                      value={params[p.name] ?? p.value}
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
                <div>
                  <button
                    type="button"
                    className="orrery-narrow-only orrery-disclosure__trigger"
                    aria-expanded={showMoreParams}
                    onClick={() => setShowMoreParams((v) => !v)}
                  >
                    <span>
                      更多装置参数 ({secondaryParams.map((p) => p.label).join(" / ")})
                    </span>
                    {showMoreParams ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                  <div
                    className="orrery-narrow-collapsible"
                    data-open={showMoreParams ? "true" : "false"}
                  >
                    <div className="orrery-slider-stack orrery-slider-stack--continued">
                      {secondaryParams.map((p) => {
                        const meta = PARAM_META[p.name]
                        return (
                          <BrassRulerSlider
                            key={p.name}
                            label={p.label}
                            symbol={meta?.symbol}
                            unit={p.unit}
                            value={params[p.name] ?? p.value}
                            min={p.min}
                            max={p.max}
                            step={p.step}
                            accent={meta?.accent ?? "indigo"}
                            showTicks
                            onChange={(nextVal) => updateParam(p.name, nextVal)}
                          />
                        )
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* SLOT 3: Single Calm Action Footer */}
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
                    <div className="orrery-proof-metrics">
                      <span>守恒残差 {residual.toExponential(1)}</span>
                      <span>总历时 {end.toFixed(3)} s</span>
                    </div>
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
                        参数调整后点击「同步验算」以更新实时 RK4 守恒核验记录。
                      </p>
                    )}
                  </div>
                </OriginPopover>

                {onVerifyPhysics && (
                  <TactileButton
                    variant={dirty ? "primary" : "outline"}
                    size="xs"
                    loading={pending}
                    onClick={() => void verify()}
                    iconLeft={<RefreshCw size={12} />}
                  >
                    {pending ? "验算中…" : dirty ? "同步验算" : "重新验算"}
                  </TactileButton>
                )}
              </div>

              {(onObserved || (!embedded && onShare)) && (
                <div className="orrery-action-footer__cta">
                  {onObserved && (
                    <TactileButton variant="primary" size="sm" onClick={() => onObserved(summary)}>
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
                          保留当前物理参数快照。默认仅持链接者可访问，不会自动公开至展馆。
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

export default PhysicsScene
