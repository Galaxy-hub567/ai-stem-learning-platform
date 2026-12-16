import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Coordinates, Line, Mafs, Plot, Point, Text, useMovablePoint } from "mafs"
import "mafs/core.css"
import {
  Check,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Share2,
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

type Pair = [number, number]
type Values = Record<string, number>
type Curve = (x: number) => number

export type StemParamSpec = { name: string; value: number; min: number; max: number; step: number }
export type StemFunctionSpec = { expr: string; label?: string }
export type StemVerificationBadge = {
  level: "L1" | "L2"
  verified: boolean
  label: string
  scope_notice: string
  expression_latex: string
  derivative_expr: string
  derivative_latex: string
  critical_points: { x: number; y: number; kind: "local_max" | "local_min" | "inflection" }[]
  zeros: number[]
  checks: { name: string; passed: boolean; detail: string }[]
  error: string | null
}
export type StemSceneSpec = {
  kind: "mafs_function_lab"
  title: string
  subtitle: string
  expression_latex: string
  domain: Pair
  range: Pair
  params: StemParamSpec[]
  functions: StemFunctionSpec[]
  initial_x: number
  poe_prompt: string
  verification: StemVerificationBadge
}
export type StemSceneLiveState = {
  scene: StemSceneSpec
  verification: StemVerificationBadge
  dirty: boolean
}
type Props = {
  scene: StemSceneSpec
  embedded?: boolean
  onClose?: () => void
  onObserved?: (summary: string) => void
  onShare?: (scene: StemSceneSpec, opts?: { isPublicGallery?: boolean }) => void | Promise<void>
  onVerifyMath?: (expr: string, params: Values) => Promise<StemVerificationBadge>
  onStateChange?: (state: StemSceneLiveState) => void
}

const operations = new Map<string, Curve>([
  ["sin", Math.sin],
  ["cos", Math.cos],
  ["tan", Math.tan],
  ["exp", Math.exp],
  ["ln", Math.log],
  ["log", Math.log],
  ["sqrt", Math.sqrt],
  ["abs", Math.abs],
  ["Abs", Math.abs],
  ["sign", Math.sign],
])

// Compile once per edit. Each node closes over its operands, never executable source. (UNTOUCHED)
function compile(source: string, params: Values): Curve | null {
  if (!source || source.length > 240) return null
  const tokens = source.match(/\d+(?:\.\d+)?|\.\d+|[A-Za-z]+|\*\*|\S/g) ?? []
  let i = 0
  function take(token: string) {
    if (tokens[i] !== token) return false
    i++
    return true
  }
  function group(): Curve {
    if (!take("(")) throw Error()
    const value = sum()
    if (!take(")")) throw Error()
    return value
  }
  function atom(): Curve {
    if (tokens[i] === "(") return group()
    const t = tokens[i++]
    if (t === "x") return (x) => x
    const op = operations.get(t)
    if (op) {
      const arg = group()
      return (x) => op(arg(x))
    }
    const value =
      t === "pi"
        ? Math.PI
        : t === "e" || t === "E"
          ? Math.E
          : /^[a-z]$/.test(t)
            ? params[t]
            : Number(t)
    if (!Number.isFinite(value)) throw Error()
    return () => value
  }
  function unary(): Curve {
    if (take("+")) return unary()
    if (take("-")) {
      const arg = unary()
      return (x) => -arg(x)
    }
    const base = atom()
    if (!take("^") && !take("**")) return base
    const exponent = unary()
    return (x) => base(x) ** exponent(x)
  }
  function product(): Curve {
    let value = unary()
    while (i < tokens.length) {
      const divide = take("/")
      if (!divide && !take("*") && !/^[A-Za-z(]/.test(tokens[i])) break
      const left = value,
        right = unary()
      value = divide ? (x) => left(x) / right(x) : (x) => left(x) * right(x)
    }
    return value
  }
  function sum(): Curve {
    let value = product()
    while (tokens[i] === "+" || tokens[i] === "-") {
      const add = tokens[i++] === "+"
      const left = value,
        right = product()
      value = add ? (x) => left(x) + right(x) : (x) => left(x) - right(x)
    }
    return value
  }
  try {
    const curve = sum()
    return i === tokens.length ? curve : null
  } catch {
    return null
  }
}

const C_INDIGO = "var(--indigo, #23486A)"
const C_VERMILION = "var(--vermilion, #B84A32)"
const C_BRASS = "var(--brass, #B67822)"
const C_MUTED = "var(--muted, #7B7263)"
const SLIDER_ACCENTS: BrassRulerSliderAccent[] = ["indigo", "vermilion", "brass", "emerald"]

function sameSnapshot(
  base: { expr: string; params: Values } | null,
  expr: string,
  params: Values,
): boolean {
  if (!base) return false
  if (base.expr !== expr) return false
  return Object.keys(params).every((k) => Math.abs((base.params[k] ?? NaN) - params[k]) < 1e-9)
}

export function StemScene(props: Props) {
  return <Lab key={JSON.stringify(props.scene)} {...props} />
}

function Lab({
  scene,
  embedded = false,
  onClose,
  onObserved,
  onShare,
  onVerifyMath,
  onStateChange,
}: Props) {
  const initialExpr = scene.functions[0]?.expr ?? ""
  const initialParams = useMemo<Values>(
    () => Object.fromEntries(scene.params.map((p) => [p.name, p.value])),
    [scene.params],
  )

  const [expr, setExpr] = useState(initialExpr)
  const [params, setParams] = useState<Values>(() => ({ ...initialParams }))
  const [baseline, setBaseline] = useState<{ expr: string; params: Values } | null>(() => ({
    expr: initialExpr,
    params: { ...initialParams },
  }))
  const [badge, setBadge] = useState<StemVerificationBadge | null>(scene.verification)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState("")
  const [derivative, showDerivative] = useState(false)
  const [tangent, showTangent] = useState(true)

  // Share popover state (private by default)
  const [shareOpen, setShareOpen] = useState(false)
  const [sharePublic, setSharePublic] = useState(false)
  const [sharing, setSharing] = useState(false)

  const revision = useRef(0)
  const onStateChangeRef = useRef(onStateChange)
  onStateChangeRef.current = onStateChange

  const invalidate = useCallback(() => {
    revision.current++
    setDirty(true)
    setBadge(null)
    setFailure("")
    setBusy(false)
  }, [])

  const curve = useMemo(() => compile(expr, params), [expr, params])
  const hasBaselineDiff = baseline !== null && !sameSnapshot(baseline, expr, params)
  const baselineCurve = useMemo(
    () => (baseline && hasBaselineDiff ? compile(baseline.expr, baseline.params) : null),
    [baseline, hasBaselineDiff],
  )

  const verified = !dirty && !!curve && !!badge?.verified
  const f = curve ?? (() => NaN)
  const exact = useMemo(
    () => (!dirty ? compile(badge?.derivative_expr ?? "", params) : null),
    [badge, dirty, params],
  )
  const df =
    exact ??
    ((x: number) => {
      const h = 1e-5 * Math.max(1, Math.abs(x))
      return (f(x + h) - f(x - h)) / (2 * h)
    })

  const [lo, hi] = scene.domain
  const [bottom, top] = scene.range

  const project = useCallback(
    (xVal: number): Pair | null => {
      const u = Math.max(lo, Math.min(hi, xVal)),
        yVal = f(u)
      return Number.isFinite(yVal) && yVal >= bottom && yVal <= top ? [u, yVal] : null
    },
    [bottom, f, hi, lo, top],
  )

  const start = useMemo(() => {
    if (!curve) return null
    const initial = project(scene.initial_x)
    if (initial) return initial
    for (let i = 0; i <= 400; i++) {
      const point = project(lo + ((hi - lo) * i) / 400)
      if (point) return point
    }
    return null
  }, [curve, scene.initial_x, lo, hi, project])

  const handle = useMovablePoint(start ?? [0, 0], {
    color: C_INDIGO,
    constrain: ([xVal]): Pair => project(xVal) ?? handle.point,
  })
  const current = project(handle.x) ?? start
  const [x, y] = current ?? [NaN, NaN]
  const slope = df(x)
  const { setPoint } = handle
  useLayoutEffect(() => {
    if (Number.isFinite(y) && (x !== handle.x || y !== handle.y)) setPoint([x, y])
  }, [x, y, handle.x, handle.y, setPoint])

  const effectiveBadge = useMemo<StemVerificationBadge>(() => {
    if (!dirty && badge) return badge
    return {
      level: scene.verification.level ?? "L1",
      verified: false,
      label: "参数已变更 · 点击验算同步",
      scope_notice: scene.verification.scope_notice,
      expression_latex: expr,
      derivative_expr: "",
      derivative_latex: "",
      critical_points: [],
      zeros: [],
      checks: [],
      error: null,
    }
  }, [badge, dirty, expr, scene.verification.level, scene.verification.scope_notice])

  const currentSnapshot = useMemo<StemSceneSpec>(
    () => ({
      ...scene,
      functions: [{ expr, label: scene.functions[0]?.label || "f(x)" }, ...scene.functions.slice(1)],
      params: scene.params.map((p) => ({ ...p, value: params[p.name] ?? p.value })),
      verification: effectiveBadge,
    }),
    [effectiveBadge, expr, params, scene],
  )

  useEffect(() => {
    onStateChangeRef.current?.({
      scene: currentSnapshot,
      verification: effectiveBadge,
      dirty,
    })
  }, [currentSnapshot, dirty, effectiveBadge])

  async function verify() {
    if (!onVerifyMath || !curve) return
    const id = ++revision.current
    setBusy(true)
    setFailure("")
    try {
      const next = await onVerifyMath(expr, { ...params })
      if (revision.current === id) {
        setBadge(next)
        setDirty(false)
      }
    } catch {
      if (revision.current === id) setFailure("校验请求失败，请重试。")
    } finally {
      if (revision.current === id) setBusy(false)
    }
  }

  async function handleShareSubmit() {
    if (!onShare || sharing) return
    const id = revision.current
    setSharing(true)
    setFailure("")
    try {
      await onShare(currentSnapshot, { isPublicGallery: sharePublic })
      setShareOpen(false)
    } catch {
      if (revision.current === id) setFailure("分享失败，请重试。")
    } finally {
      setSharing(false)
    }
  }

  const warning = failure || (!curve ? "请检查括号、函数名和参数。" : effectiveBadge.error)
  const statusPillClass = verified
    ? "orrery-status-pill orrery-status-pill--verified"
    : dirty
      ? "orrery-status-pill orrery-status-pill--dirty"
      : "orrery-status-pill orrery-status-pill--error"

  const differsFromInitial = !sameSnapshot({ expr: initialExpr, params: initialParams }, expr, params)

  return (
    <section
      className={`orrery-instrument orrery-stem-lab ${
        embedded ? "orrery-instrument--embedded" : "orrery-instrument--standalone"
      }`}
    >
      {!embedded && (
        <header className="orrery-inst-head">
          <div className="orrery-inst-title-group">
            <div className="orrery-inst-eyebrow">
              <span className="orrery-section-num">§ 含参函数微积分图仪</span>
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

      {embedded && scene.subtitle && (
        <p className="orrery-inst-subtitle--embedded">
          <MathText text={scene.subtitle} />
        </p>
      )}

      <div className="orrery-desk">
        {/* LEFT STAGE: Copperplate Mafs Plot + Monograph Readout Table */}
        <div className="orrery-desk__stage">
          <figure className="orrery-plate">
            <figcaption className="orrery-plate__bar">
              <div className="orrery-plate__legend">
                <span className="orrery-legend-item">
                  <span className="orrery-legend-swatch" style={{ background: "var(--indigo)" }} />
                  f(x)
                </span>
                {derivative && (
                  <span className="orrery-legend-item">
                    <span
                      className="orrery-legend-swatch"
                      style={{ background: "var(--vermilion)" }}
                    />
                    f′(x)
                  </span>
                )}
                {tangent && (
                  <span className="orrery-legend-item">
                    <span className="orrery-legend-swatch" style={{ background: "var(--brass)" }} />
                    切线
                  </span>
                )}
                {baselineCurve && (
                  <span className="orrery-legend-item" style={{ color: "var(--muted)" }}>
                    <span className="orrery-legend-swatch orrery-legend-swatch--dashed" />
                    参考曲线
                  </span>
                )}
              </div>

              <div className="orrery-plate__actions">
                <TactileButton
                  variant="outline"
                  size="xs"
                  active={derivative}
                  aria-pressed={derivative}
                  sound="toggle"
                  onClick={() => showDerivative((v) => !v)}
                >
                  导函数 f′(x)
                </TactileButton>
                <TactileButton
                  variant="outline"
                  size="xs"
                  active={tangent}
                  aria-pressed={tangent}
                  sound="toggle"
                  onClick={() => showTangent((v) => !v)}
                >
                  切线
                </TactileButton>
                {baseline ? (
                  <>
                    {hasBaselineDiff && (
                      <TactileButton
                        variant="outline"
                        size="xs"
                        sound="toggle"
                        onClick={() => setBaseline({ expr, params: { ...params } })}
                        iconLeft={<Pin size={12} />}
                      >
                        锁定当前
                      </TactileButton>
                    )}
                    <TactileButton
                      variant="ghost"
                      size="xs"
                      sound="toggle"
                      onClick={() => setBaseline(null)}
                      iconLeft={<PinOff size={12} />}
                    >
                      清除参考
                    </TactileButton>
                  </>
                ) : (
                  <TactileButton
                    variant="outline"
                    size="xs"
                    sound="toggle"
                    onClick={() => setBaseline({ expr, params: { ...params } })}
                    iconLeft={<Pin size={12} />}
                  >
                    锁定参考曲线
                  </TactileButton>
                )}
              </div>
            </figcaption>

            <div className="orrery-plate__canvas-wrap">
              <Mafs
                height={348}
                viewBox={{ x: scene.domain, y: scene.range, padding: 0.3 }}
                pan={false}
                zoom={false}
                preserveAspectRatio={false}
              >
                <Coordinates.Cartesian />
                {baselineCurve && (
                  <Plot.OfX
                    y={baselineCurve}
                    domain={scene.domain}
                    color={C_MUTED}
                    style="dashed"
                    weight={1.6}
                    opacity={0.5}
                  />
                )}
                {curve && <Plot.OfX y={f} domain={scene.domain} color={C_INDIGO} weight={2.5} />}
                {curve && derivative && (
                  <Plot.OfX
                    y={df}
                    domain={scene.domain}
                    color={C_VERMILION}
                    style="dashed"
                    weight={2}
                  />
                )}
                {current && tangent && Number.isFinite(slope) && (
                  <Line.PointSlope point={current} slope={slope} color={C_BRASS} weight={1.9} />
                )}
                {verified &&
                  badge?.critical_points.map((pt) => (
                    <Point
                      key={`${pt.kind}-${pt.x}`}
                      x={pt.x}
                      y={pt.y}
                      color={C_VERMILION}
                      svgCircleProps={{ r: 4.5 }}
                    />
                  ))}
                {current && (
                  <Text x={x} y={y} attach="ne" color={C_INDIGO}>
                    P
                  </Text>
                )}
                {current && handle.element}
              </Mafs>
            </div>

            <div className="orrery-plate__caption">
              <span>拖动 P 查看函数值与切线斜率，朱红点标记已核验的极值点与拐点。</span>
              <ScholarCitation
                marker="§ 符号内核"
                title="SymPy 符号微积分与数值核验"
                variant="vermilion"
                side="top"
                align="end"
                source={`定义域 [${lo}, ${hi}]`}
                quote={effectiveBadge.scope_notice}
              />
            </div>
          </figure>

          {/* Monograph Three-Line Readout Table */}
          <div className="orrery-monograph-wrap">
            <NumberTickerGroup>
              <table className="orrery-monograph-table">
                <thead>
                  <tr>
                    <th>动点坐标与导数</th>
                    <th data-numeric="true">当前读数</th>
                    <th data-numeric="true">几何含义</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>横坐标 x₀</td>
                    <td data-numeric="true" className="orrery-mono-val">
                      <NumberTicker
                        value={x}
                        format={{ minimumFractionDigits: 3, maximumFractionDigits: 3 }}
                      />
                    </td>
                    <td data-numeric="true" className="orrery-delta orrery-delta--muted">
                      定义域 [{lo}, {hi}]
                    </td>
                  </tr>
                  <tr>
                    <td>函数值 f(x₀)</td>
                    <td data-numeric="true" className="orrery-mono-val">
                      <NumberTicker
                        value={y}
                        format={{ minimumFractionDigits: 3, maximumFractionDigits: 3 }}
                      />
                    </td>
                    <td data-numeric="true" className="orrery-delta orrery-delta--muted">
                      {baselineCurve && Number.isFinite(x) && Number.isFinite(baselineCurve(x))
                        ? `参考 ${baselineCurve(x).toFixed(3)}`
                        : "曲线纵坐标"}
                    </td>
                  </tr>
                  <tr>
                    <td>切线斜率 f′(x₀)</td>
                    <td data-numeric="true" className="orrery-mono-val">
                      <NumberTicker
                        value={slope}
                        format={{ minimumFractionDigits: 3, maximumFractionDigits: 3 }}
                      />
                    </td>
                    <td data-numeric="true">
                      <span
                        className={`orrery-delta ${
                          !Number.isFinite(slope)
                            ? "orrery-delta--muted"
                            : Math.abs(slope) < 0.05
                              ? "orrery-delta--changed"
                              : slope > 0
                                ? "orrery-delta--invariant"
                                : "orrery-delta--muted"
                        }`}
                      >
                        {!Number.isFinite(slope)
                          ? "—"
                          : Math.abs(slope) < 0.05
                            ? "接近驻点"
                            : slope > 0
                              ? "单调递增"
                              : "单调递减"}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </NumberTickerGroup>
          </div>
          {curve && !current && (
            <p className="orrery-alert">当前视窗内没有可拖动的点，请调整公式或参数。</p>
          )}
        </div>

        {/* RIGHT PANEL: Formula Editor + Stacked BrassRulerSliders + Proof Popover */}
        <div className="orrery-desk__panel">
          <div className="orrery-panel-section">
            <div className="orrery-panel-head">
              <h3 className="orrery-panel-heading">
                <span className="orrery-section-num">§ 01</span>
                解析式与参数调控
              </h3>
              {differsFromInitial && (
                <TactileButton
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    invalidate()
                    setExpr(initialExpr)
                    setParams({ ...initialParams })
                  }}
                  iconLeft={<RotateCcw size={12} />}
                >
                  恢复初始
                </TactileButton>
              )}
            </div>

            <label className="orrery-formula-bar">
              <span className="orrery-formula-bar__prefix">f(x) =</span>
              <input
                className="orrery-formula-input"
                value={expr}
                maxLength={240}
                spellCheck={false}
                aria-label="函数表达式 f(x)"
                onChange={(e) => {
                  invalidate()
                  setExpr(e.target.value)
                }}
              />
            </label>

            {scene.params.length > 0 && (
              <div className="orrery-slider-stack">
                {scene.params.map((p, idx) => (
                  <BrassRulerSlider
                    key={p.name}
                    label={`参数 ${p.name}`}
                    value={params[p.name] ?? p.value}
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    accent={SLIDER_ACCENTS[idx % SLIDER_ACCENTS.length]}
                    showTicks
                    onChange={(nextVal) => {
                      invalidate()
                      setParams((prev) => ({ ...prev, [p.name]: nextVal }))
                    }}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Verification Status + Proof OriginPopover */}
          <div className="orrery-verify-bar">
            <OriginPopover
              side="top"
              align="start"
              ariaLabel="科学验算依据"
              contentClassName="orrery-proof-slip"
              trigger={
                <button type="button" className={statusPillClass} role="status">
                  {verified ? <Check size={13} /> : <span aria-hidden="true">○</span>}
                  <span>
                    {verified
                      ? "符号演算依据 ▾"
                      : dirty
                        ? "公式已变更 · 待验算 ▾"
                        : "演算校验未通过 ▾"}
                  </span>
                </button>
              }
            >
              <div className="orrery-proof-slip">
                <h4 className="orrery-proof-slip__title">
                  <span>
                    <MathText text={effectiveBadge.label} />
                  </span>
                  <span className="orrery-section-num">§ 符号核验</span>
                </h4>
                <p className="orrery-proof-slip__scope">
                  <MathText text={effectiveBadge.scope_notice} />
                </p>
                {verified && badge?.derivative_latex && (
                  <div className="orrery-proof-metrics">
                    <span>
                      f′(x) = <MathText text={`$${badge.derivative_latex}$`} />
                    </span>
                  </div>
                )}
                {verified && (badge?.zeros.length || badge?.critical_points.length) ? (
                  <div className="orrery-proof-metrics">
                    {badge.zeros.length > 0 && (
                      <span>零点：{badge.zeros.map((z) => z.toFixed(2)).join(", ")}</span>
                    )}
                    {badge.critical_points.length > 0 && (
                      <span>极值点：{badge.critical_points.length} 个</span>
                    )}
                  </div>
                ) : null}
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
                    表达式或参数变更后，点击「同步验算」即可获取 SymPy 精确解析导数、零点与极值。
                  </p>
                )}
              </div>
            </OriginPopover>

            {onVerifyMath && (
              <TactileButton
                variant="primary"
                size="xs"
                loading={busy}
                disabled={!curve}
                onClick={() => void verify()}
                iconLeft={<RefreshCw size={12} />}
              >
                {busy ? "验算中…" : dirty ? "同步验算" : "重新验算"}
              </TactileButton>
            )}
          </div>

          {warning && (
            <p className="orrery-alert" role="alert">
              {warning}
            </p>
          )}

          {scene.poe_prompt && (
            <div className="orrery-marginalia">
              <MathText text={scene.poe_prompt} />
            </div>
          )}

          {(onObserved || onShare) && (
            <footer className="orrery-inst-footer">
              {onObserved && (
                <TactileButton
                  variant="primary"
                  size="sm"
                  disabled={!current || !Number.isFinite(slope)}
                  onClick={() =>
                    onObserved(
                      `f(x) = ${expr}，x₀ = ${x}，f(x₀) = ${y}，f′(x₀) = ${slope}，params = ${JSON.stringify(params)}`,
                    )
                  }
                >
                  记录当前实验读数并进入解释
                </TactileButton>
              )}

              {onShare && (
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
                      保留当前函数表达式与参数快照。默认仅持链接者可访问，不会自动公开至展馆。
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
            </footer>
          )}
        </div>
      </div>
    </section>
  )
}

export default StemScene
