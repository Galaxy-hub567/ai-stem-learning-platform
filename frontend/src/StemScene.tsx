import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { Coordinates, Line, Mafs, Plot, Point, Text, useMovablePoint } from "mafs"
import "mafs/core.css"
import { MathText } from "./MathText"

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
type Props = {
  scene: StemSceneSpec
  onClose?: () => void
  onObserved?: (summary: string) => void
  onShare?: (scene: StemSceneSpec) => void | Promise<void>
  onVerifyMath?: (expr: string, params: Values) => Promise<StemVerificationBadge>
}

const operations = new Map<string, Curve>([
  ["sin", Math.sin], ["cos", Math.cos], ["tan", Math.tan], ["exp", Math.exp],
  ["ln", Math.log], ["log", Math.log], ["sqrt", Math.sqrt], ["abs", Math.abs],
  ["Abs", Math.abs], ["sign", Math.sign],
])

// Compile once per edit. Each node closes over its operands, never executable source.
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
    if (t === "x") return x => x
    const op = operations.get(t)
    if (op) {
      const arg = group()
      return x => op(arg(x))
    }
    const value = t === "pi" ? Math.PI : t === "e" || t === "E" ? Math.E
      : /^[a-z]$/.test(t) ? params[t] : Number(t)
    if (!Number.isFinite(value)) throw Error()
    return () => value
  }
  function unary(): Curve {
    if (take("+")) return unary()
    if (take("-")) {
      const arg = unary()
      return x => -arg(x)
    }
    const base = atom()
    if (!take("^") && !take("**")) return base
    const exponent = unary()
    return x => base(x) ** exponent(x)
  }
  function product(): Curve {
    let value = unary()
    while (i < tokens.length) {
      const divide = take("/")
      if (!divide && !take("*") && !/^[A-Za-z(]/.test(tokens[i])) break
      const left = value, right = unary()
      value = divide ? x => left(x) / right(x) : x => left(x) * right(x)
    }
    return value
  }
  function sum(): Curve {
    let value = product()
    while (tokens[i] === "+" || tokens[i] === "-") {
      const add = tokens[i++] === "+"
      const left = value, right = product()
      value = add ? x => left(x) + right(x) : x => left(x) - right(x)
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

const jade = "var(--orrery-jade, #2d6a5b)"
const terra = "var(--orrery-terra, #c96a42)"
const brass = "var(--orrery-brass, #d49a3a)"
const format = (n: number) => Number.isFinite(n) ? Number(n.toFixed(4)).toString() : "—"

export function StemScene(props: Props) {
  return <Lab key={JSON.stringify(props.scene)} {...props} />
}

function Lab({ scene, onClose, onObserved, onShare, onVerifyMath }: Props) {
  const [expr, setExpr] = useState(scene.functions[0]?.expr ?? "")
  const [params, setParams] = useState<Values>(() =>
    Object.fromEntries(scene.params.map(p => [p.name, p.value])))
  const [badge, setBadge] = useState<StemVerificationBadge | null>(scene.verification)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState("")
  const [derivative, showDerivative] = useState(false)
  const [tangent, showTangent] = useState(true)
  const revision = useRef(0)
  function invalidate() {
    revision.current++
    setBadge(null)
    setFailure("")
    setBusy(false)
  }
  async function verify() {
    if (!onVerifyMath) return
    const id = ++revision.current
    setBusy(true)
    setFailure("")
    try {
      const next = await onVerifyMath(expr, params)
      if (revision.current === id) setBadge(next)
    } catch {
      if (revision.current === id) setFailure("校验请求失败，请重试。")
    } finally {
      if (revision.current === id) setBusy(false)
    }
  }

  const curve = useMemo(() => compile(expr, params), [expr, params])
  const verified = !!curve && badge?.verified
  const f = curve ?? (() => NaN)
  const exact = useMemo(() => compile(badge?.derivative_expr ?? "", params), [badge, params])
  const df = exact ?? ((x: number) => {
    const h = 1e-5 * Math.max(1, Math.abs(x))
    return (f(x + h) - f(x - h)) / (2 * h)
  })
  const [lo, hi] = scene.domain
  const [bottom, top] = scene.range
  function project(x: number): Pair | null {
    const u = Math.max(lo, Math.min(hi, x)), y = f(u)
    return Number.isFinite(y) && y >= bottom && y <= top ? [u, y] : null
  }
  // Keep the handle reachable when a slider moves the curve outside the viewport.
  const start = useMemo(() => {
    if (!curve) return null
    const initial = project(scene.initial_x)
    if (initial) return initial
    for (let i = 0; i <= 400; i++) {
      const point = project(lo + (hi - lo) * i / 400)
      if (point) return point
    }
    return null
  }, [curve, scene.initial_x, lo, hi, bottom, top])
  const handle = useMovablePoint(start ?? [0, 0], {
    color: jade,
    constrain: ([x]): Pair => project(x) ?? handle.point,
  })
  const current = project(handle.x) ?? start
  const [x, y] = current ?? [NaN, NaN]
  const slope = df(x)
  const { setPoint } = handle
  useLayoutEffect(() => {
    if (Number.isFinite(y) && (x !== handle.x || y !== handle.y)) setPoint([x, y])
  }, [x, y, handle.x, handle.y, setPoint])
  const warning = failure || (!curve ? "请检查括号、函数名和参数。" : badge?.error)
  const status = verified ? "✓ 符号演算已校验" : badge ? "公式演算校验未通过" : "公式已修改 · 待重新校验"

  return <section className="orrery-stem-lab">
    <style>{styles}</style>
    <div className="lab-row">
      <h3><MathText text={scene.title} /></h3>
      <span role="status" className="lab-badge" data-valid={!!verified}>{status}</span>
      {onShare && (
        <button
          type="button"
          onClick={() =>
            void onShare({
              ...scene,
              functions: [{ expr, label: scene.functions[0]?.label || 'f(x)' }, ...scene.functions.slice(1)],
              params: scene.params.map((p) => ({ ...p, value: params[p.name] ?? p.value })),
              verification: badge ?? scene.verification,
            })
          }
          title="生成公开可交互分享链接"
        >
          分享实验卡
        </button>
      )}
      {onClose && <button type="button" aria-label="关闭实验" onClick={onClose}>×</button>}
    </div>
    <small><MathText text={badge?.scope_notice || scene.verification.scope_notice} /></small>
    <p><MathText text={scene.subtitle} /></p>
    <div className="lab-row">
      <label className="lab-formula">f(x) =
        <input value={expr} maxLength={240} spellCheck={false}
          onChange={e => { invalidate(); setExpr(e.target.value) }} />
      </label>
      {onVerifyMath && !verified && <button type="button" onClick={verify} disabled={busy || !curve}>
        {busy ? "验算中…" : "重新符号验算"}
      </button>}
    </div>
    {warning && <p role="alert">{warning}</p>}
    <Mafs height={340} viewBox={{ x: scene.domain, y: scene.range, padding: 0.3 }}
      pan={false} zoom={false} preserveAspectRatio={false}>
      <Coordinates.Cartesian />
      {curve && <Plot.OfX y={f} domain={scene.domain} color={jade} weight={2.6} />}
      {curve && derivative && <Plot.OfX y={df} domain={scene.domain} color={terra} style="dashed" />}
      {current && tangent && Number.isFinite(slope) &&
        <Line.PointSlope point={current} slope={slope} color={brass} weight={1.8} />}
      {verified && badge?.critical_points.map(p =>
        <Point key={p.x} x={p.x} y={p.y} color={terra} svgCircleProps={{ r: 4 }} />)}
      {current && <Text x={x} y={y} attach="ne" color={jade}>P</Text>}
      {current && handle.element}
    </Mafs>
    <div className="lab-readings">
      {["x₀", "f(x₀)", "f′(x₀)"].map((label, i) =>
        <span key={label}>{label} <strong>{format([x, y, slope][i])}</strong></span>)}
    </div>
    {curve && !current && <p>当前视窗内没有可拖动的点，请调整公式或参数。</p>}
    {scene.params.map(p => <label key={p.name} className="lab-slider">
      <i>{p.name}</i>
      <input type="range" min={p.min} max={p.max} step={p.step} value={params[p.name]}
        onChange={e => { invalidate(); setParams({ ...params, [p.name]: e.target.valueAsNumber }) }} />
      <output>{format(params[p.name])}</output>
    </label>)}
    <div className="lab-row lab-options">
      <label><input type="checkbox" checked={derivative}
        onChange={e => showDerivative(e.target.checked)} /> 显示导函数 f′(x)</label>
      <label><input type="checkbox" checked={tangent}
        onChange={e => showTangent(e.target.checked)} /> 显示切线</label>
    </div>
    <p><MathText text={scene.poe_prompt} /></p>
    {onObserved && <button type="button" className="lab-record" disabled={!current || !Number.isFinite(slope)}
      onClick={() => onObserved("f(x) = " + expr + "，x₀ = " + x + "，f(x₀) = " + y +
        "，f′(x₀) = " + slope + "，params = " + JSON.stringify(params))}>
      记录当前实验读数并进入解释
    </button>}
  </section>
}

export default StemScene

const styles = `
.orrery-stem-lab {
  --pine:var(--orrery-jade,#2d6a5b); --rule:var(--line,#dedbd1);
  background:var(--bg,#FAF9F5); color:var(--ink,#232321); padding:clamp(14px,2.4vw,24px);
  border:1px solid var(--rule); border-radius:14px; min-width:0;
  font:14px/1.6 system-ui,sans-serif; font-variant-numeric:tabular-nums; overflow-wrap:anywhere;
}
.orrery-stem-lab .MafsView {
  --mafs-bg:var(--surface,#FAF9F5); --mafs-fg:var(--ink,#232321); --mafs-origin-color:var(--muted,#817f77);
  --mafs-line-color:var(--line,#e2e0d7); --grid-line-subdivision-color:var(--surface-2,#efede6);
  --mafs-green:var(--pine); --mafs-orange:var(--orrery-terra,#c96a42);
  --mafs-yellow:var(--orrery-brass,#d49a3a); font-size:12px; border-radius:10px;
}
.orrery-stem-lab .lab-row {display:flex; align-items:center; flex-wrap:wrap; gap:10px}
.orrery-stem-lab h3 {flex:1 1 190px; margin:0; font:600 19px/1.4 var(--font-serif,Georgia,"Songti SC",serif)}
.orrery-stem-lab small {display:block; margin-top:6px; color:var(--muted,#706e65)}
.orrery-stem-lab p {margin:10px 0; color:var(--secondary,#59574f)}
.orrery-stem-lab [role=alert] {color:var(--orrery-terra,#c96a42)}
.orrery-stem-lab .lab-badge {font-size:12px; color:var(--amber,#875411); background:var(--warn,#f7ebd4); padding:4px 10px; border-radius:20px; font-weight:500}
.orrery-stem-lab .lab-badge[data-valid=true] {background:var(--soft,#e4efe9); color:var(--pine)}
.orrery-stem-lab button {font:inherit; color:var(--pine); background:transparent; cursor:pointer; border:1px solid var(--rule); border-radius:8px; padding:6px 11px}
.orrery-stem-lab button:hover {border-color:var(--pine)}
.orrery-stem-lab button:disabled {opacity:.5; cursor:default}
.orrery-stem-lab .lab-record {background:var(--pine); color:#FAF9F5; border-color:transparent; padding:9px 16px; font-weight:500}
.orrery-stem-lab :focus-visible {outline:2px solid var(--pine); outline-offset:3px}
.orrery-stem-lab .lab-formula {display:flex; align-items:center; flex:1 1 200px; gap:10px; color:var(--pine); font:italic 18px Georgia,serif}
.orrery-stem-lab .lab-formula input {flex:1; min-width:0; width:0; padding:6px 8px; font:16px Georgia,serif; background:transparent; border:0; border-bottom:1px solid var(--pine); color:var(--ink,#232321)}
.orrery-stem-lab .lab-readings {display:grid; grid-template-columns:repeat(3,1fr); text-align:center; padding:10px 0; margin:8px 0 12px; border-block:1px solid var(--rule); font:italic 16px Georgia,serif}
.orrery-stem-lab strong {display:inline-block; color:var(--pine); font:600 15px/1.6 system-ui}
.orrery-stem-lab .lab-slider {display:grid; grid-template-columns:22px 1fr 48px; align-items:center; gap:8px; min-height:34px}
.orrery-stem-lab .lab-slider i {font:italic 18px Georgia,serif}
.orrery-stem-lab output {text-align:right; color:var(--muted)}
.orrery-stem-lab input {accent-color:var(--pine); cursor:pointer}
.orrery-stem-lab input[type=range] {width:100%; min-width:0}
.orrery-stem-lab .lab-options {gap:8px 20px; margin-top:8px}
.orrery-stem-lab .lab-options input {accent-color:var(--orrery-terra,#c96a42)}
.orrery-stem-lab .lab-options label+label input {accent-color:var(--orrery-brass,#d49a3a)}
`
