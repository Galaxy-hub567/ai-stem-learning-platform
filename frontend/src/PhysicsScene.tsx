import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { MathText } from "./MathText"

type Values = Record<string, number>
export type PhysicsParamSpec = {
  name: string; label: string; unit: string; value: number; min: number; max: number; step: number
}
export type PhysicsVerificationBadge = {
  level: "L3"
  verified: boolean
  label: string
  scope_notice: string
  metrics: {
    radius_m: number | null; exit_speed_ms: number | null; accel_ms2: number | null
    conservation_residual: number; flight_time_s: number; max_speed_ms: number; heat_j: number | null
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
type Props = {
  scene: PhysicsSceneSpec
  onClose?: () => void
  onObserved?: (summary: string) => void
  onShare?: (scene: PhysicsSceneSpec) => void | Promise<void>
  onVerifyPhysics?: (modelKind: PhysicsSceneSpec["model_kind"], params: Values) => Promise<PhysicsVerificationBadge>
}

type Point = { t: number; x: number; y: number; vx: number; vy: number }
function step(z: Point, h: number, ax: number, ay: number, omega: number): Point {
  const rate = (u: Point) => [u.vx, u.vy, ax + omega*u.vy, ay - omega*u.vx]
  const add = (k: number[], dt: number) => ({
    t: z.t + dt, x: z.x + dt*k[0], y: z.y + dt*k[1], vx: z.vx + dt*k[2], vy: z.vy + dt*k[3],
  })
  const a = rate(z), b = rate(add(a, h/2)), c = rate(add(b, h/2)), d = rate(add(c, h))
  return add(a.map((v, i) => (v + 2*b[i] + 2*c[i] + d[i])/6), h)
}

function simulate(em: boolean, p: Values) {
  const v = p.v0, theta = (p.theta_deg ?? 0)*Math.PI/180, g = p.g ?? 9.8
  const raw = em ? 0 : g*(Math.sin(theta) - p.mu*Math.cos(theta))
  const a = Math.abs(raw) < 1e-14 || (!v && raw < 0) ? 0 : raw
  const entry = em ? p.x_split/v : Infinity
  const ay = em ? p.q_over_m*p.E : 0, omega = em ? p.q_over_m*p.B : 0
  const back = em ? entry + (Math.PI + 2*Math.atan2(ay*entry, v))/omega : Infinity
  const radius = em && entry <= 3 ? Math.hypot(v, ay*entry)/omega : null
  const end = em ? 3 : !v && !a ? 0 : v*v + 2*a*p.L < 0 ? -v/a :
    2*p.L/(v + Math.sqrt(v*v + 2*a*p.L))
  const magnetic = (t: number) => t >= entry && t < back
  const advance = (z: Point, t: number) => magnetic(z.t)
    ? step(z, t-z.t, 0, 0, omega) : step(z, t-z.t, a, ay, 0)
  let z = { t: 0, x: 0, y: 0, vx: v, vy: 0 }
  const points = [z]
  let left = 0, right = em ? p.x_split : p.L, top = 0, bottom = 0
  // Constant acceleration permits direct sampling even for very long slides.
  const dt = em ? .002 : Math.max(.002, end/10000)
  while (z.t < end) {
    const t = Math.min(end, z.t + dt, z.t < entry ? entry : z.t < back ? back : Infinity)
    z = { ...advance(z, t), t }
    points.push(z)
    left = Math.min(left, z.x); right = Math.max(right, z.x)
    top = Math.max(top, z.y); bottom = Math.min(bottom, z.y)
  }
  function at(t: number) {
    let lo = 0, hi = points.length
    while (hi-lo > 1) {
      const mid = (lo+hi) >> 1
      if (points[mid].t <= t) lo = mid
      else hi = mid
    }
    return advance(points[lo], t)
  }
  const entryY = em ? ay*entry*entry/2 : 0
  const returnY = back <= end ? at(back).y : 0
  function electricDistance(point: Point) {
    if (point.t < entry) return point.y
    return entryY + (point.t >= back ? point.y-returnY : 0)
  }
  return { em, p, a, theta, entry, ay, omega, radius, end, magnetic, points, at, left, right, top, bottom, electricDistance }
}

function draw(canvas: HTMLCanvasElement, sim: ReturnType<typeof simulate>, z: Point) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1
  if (!w || !h) return
  if (canvas.width !== Math.round(w*dpr)) canvas.width = Math.round(w*dpr)
  if (canvas.height !== Math.round(h*dpr)) canvas.height = Math.round(h*dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const css = getComputedStyle(canvas)
  const color = (name: string, fallback: string) => css.getPropertyValue("--"+name).trim() || fallback
  const jade = color("orrery-jade", "#2d6a5b"), gold = color("orrery-brass", "#d49a3a")
  const terra = color("orrery-terra", "#c96a42"), ink = color("ink", "#232321")
  const muted = color("muted", "#817f77"), line = color("line", "#dedbd1")
  ctx.font = "italic 14px Georgia, serif"
  ctx.lineCap = "round"
  const segment = (x: number, y: number, dx: number, dy: number, stroke: string, width = 1) => {
    ctx.strokeStyle = stroke; ctx.lineWidth = width
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+dx,y+dy); ctx.stroke()
  }
  const arrow = (x: number, y: number, dx: number, dy: number, stroke: string, label: string) => {
    if (Math.hypot(dx,dy) < .001) return
    const angle = Math.atan2(dy,dx)
    segment(x,y,dx,dy,stroke,label ? 2 : 1)
    for (const side of [-.5,.5]) {
      const size = label ? 7 : 4
      segment(x+dx,y+dy,-size*Math.cos(angle+side),-size*Math.sin(angle+side),stroke,1.5)
    }
    ctx.fillStyle = ink
    ctx.fillText(label,x+dx+(dx < -1 ? -17 : 4),y+dy+(dy < 0 ? -4 : 12))
  }
  const { p, theta, left, right, top, bottom, radius, entry, ay, omega } = sim
  if (sim.em) {
    const pad = Math.min(68,w*.23)
    const scale = Math.min((w-2*pad)/(right-left),(h-144)/(top-bottom || 1))
    const X = (x: number) => w/2 + (x-(left+right)/2)*scale
    const Y = (y: number) => h/2 - (y-(top+bottom)/2)*scale
    const split = X(p.x_split)
    ctx.globalAlpha = .055
    ctx.fillStyle = jade; ctx.fillRect(0,0,split,h)
    ctx.fillStyle = gold; ctx.fillRect(split,0,w-split,h)
    ctx.globalAlpha = .32
    for (let x=18; x<split-8; x+=32)
      for (let y=54; y<h-12; y+=44) arrow(x,y,0,-22*Math.sign(p.E),jade,"")
    for (let x=split+17; x<w-6; x+=28)
      for (let y=44; y<h-6; y+=28) {
        segment(x-3,y-3,6,6,muted); segment(x-3,y+3,6,-6,muted)
      }
    ctx.globalAlpha = 1
    ctx.setLineDash([5,5]); segment(split,0,0,h,muted)
    if (radius !== null) {
      ctx.strokeStyle = gold; ctx.lineWidth = 1.4; ctx.beginPath()
      ctx.arc(X(p.x_split+ay*entry/omega),Y(ay*entry*entry/2-p.v0/omega),radius*scale,0,2*Math.PI)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.fillStyle = ink; ctx.fillText("E",12,21); ctx.fillText("B",w-24,21)
    ctx.fillText("x = "+p.x_split+" m",Math.min(w-94,Math.max(34,split-28)),21)
    for (const future of [true,false]) {
      ctx.beginPath(); ctx.strokeStyle = jade; ctx.lineWidth = future ? 1.3 : 2.5
      ctx.globalAlpha = future ? .32 : 1
      for (const u of sim.points) {
        if (!future && u.t > z.t) break
        ctx.lineTo(X(u.x),Y(u.y))
      }
      if (!future) ctx.lineTo(X(z.x),Y(z.y))
      ctx.stroke()
    }
    const x = X(z.x), y = Y(z.y), speed = Math.hypot(z.vx,z.vy)
    arrow(x,y,44*z.vx/speed,-44*z.vy/speed,terra,"v")
    if (sim.magnetic(z.t)) arrow(x,y,37*z.vy/speed,37*z.vx/speed,gold,"F")
    else arrow(x,y,0,-37*Math.sign(ay),gold,"F")
    ctx.fillStyle = jade; ctx.beginPath(); ctx.arc(x,y,5,0,2*Math.PI); ctx.fill()
  } else {
    const c = Math.cos(theta), s = Math.sin(theta)
    const length = Math.min((w-144)/c,(h-146)/s)
    const x = (w-length*c)/2, y = (h-length*s)/2+10
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x,y+length*s); ctx.lineTo(x+length*c,y+length*s)
    ctx.closePath(); ctx.fillStyle = color("surface-2", "#efede6"); ctx.fill()
    ctx.lineWidth = 1; ctx.strokeStyle = line; ctx.stroke()
    segment(x,y,length*c,length*s,jade,2)
    ctx.strokeStyle = gold; ctx.beginPath()
    ctx.arc(x+length*c,y+length*s,34,Math.PI,Math.PI+theta); ctx.stroke()
    ctx.fillStyle = ink; ctx.fillText("θ",x+length*c-50,y+length*s-4)
    const bx = x+length*c*z.x/p.L+11*s, by = y+length*s*z.x/p.L-11*c
    ctx.save(); ctx.translate(bx,by); ctx.rotate(theta)
    ctx.fillStyle = jade; ctx.fillRect(-16,-11,32,22); ctx.restore()
    const f = z.vx <= 0 && !sim.end ? s : p.mu*c
    arrow(bx,by,0,48,terra,"mg")
    arrow(bx,by,48*c*s,-48*c*c,gold,"N")
    arrow(bx,by,-48*f*c,-48*f*s,ink,"f")
  }
}

export function PhysicsScene(props: Props) {
  return <Lab key={JSON.stringify(props.scene)} {...props} />
}

function Lab({scene, onClose, onObserved, onShare, onVerifyPhysics}: Props) {
  const [params, setParams] = useState<Values>(() => Object.fromEntries(scene.params.map(p => [p.name,p.value])))
  const [badge, setBadge] = useState<PhysicsVerificationBadge | null>(scene.verification)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const request = useRef(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const em = scene.model_kind === "charged_particle_em"
  const sim = useMemo(() => simulate(em, params), [em, params])
  const z = useMemo(() => sim.at(time), [sim,time])
  const { end, theta, ay, radius } = sim
  const current = useRef(z)
  useLayoutEffect(() => {
    current.current = z
    draw(canvas.current!,sim,z)
  }, [sim,z])
  useLayoutEffect(() => {
    const node = canvas.current!
    const paint = () => draw(node,sim,current.current)
    const resize = new ResizeObserver(paint)
    resize.observe(node)
    const theme = new MutationObserver(paint)
    theme.observe(document.documentElement,{attributes:true,attributeFilter:["data-theme","class","style"]})
    window.addEventListener("resize",paint)
    return () => {
      resize.disconnect(); theme.disconnect(); window.removeEventListener("resize",paint)
    }
  }, [sim])
  const position = useRef(0)
  useEffect(() => {
    if (!playing) return
    const start = performance.now() - position.current*1000
    let frame: number
    function tick(now: number) {
      const next = Math.max(0,Math.min(end,(now-start)/1000))
      position.current = next
      setTime(next)
      if (next < end) frame = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  },[playing,end])
  function seek(t: number) {
    setPlaying(false); position.current = t; setTime(t)
  }
  async function verify() {
    if (!onVerifyPhysics) return
    const id = ++request.current
    setPending(true); setError("")
    try {
      const result = await onVerifyPhysics(scene.model_kind,{...params})
      if (id === request.current) setBadge(result)
    } catch {
      if (id === request.current) setError("验算请求失败，请重试。")
    } finally {
      if (id === request.current) setPending(false)
    }
  }
  const speed = Math.hypot(z.vx,z.vy)
  const weight = params.m*params.g
  const kinetic = params.m*speed**2/2
  const potential = Math.max(0, weight*(params.L-z.x)*Math.sin(theta))
  const heat = weight*params.mu*Math.cos(theta)*z.x
  const total = params.m*params.v0**2/2 + weight*params.L*Math.sin(theta)
  // Electric work is constant during the magnetic arc, then resumes at re-entry.
  const electricY = sim.electricDistance(z)
  const residual = em ? Math.abs((speed**2-params.v0**2)/2-ay*electricY)/Math.max(1,speed**2/2)
    : Math.abs(kinetic+potential+heat-total)/Math.max(1,total)
  const readings = [
    ["t", time.toFixed(3)+" s"], ["v(t)", speed.toFixed(3)+" m/s"],
    em ? ["R",radius === null ? "未入场" : radius.toFixed(3)+" m"] : ["a",sim.a.toFixed(3)+" m/s²"],
    ["守恒残差",residual.toExponential(1)],
  ]
  const energies = [
    {label:"动能 Eₖ",value:kinetic,color:"var(--pine)"},
    {label:"势能 Eₚ",value:potential,color:"var(--orrery-brass,#d49a3a)"},
    {label:"摩擦生热 Q",value:heat,color:"var(--orrery-terra,#c96a42)"},
  ]
  const summary = [scene.title,...readings.map(([k,v]) => k+" = "+v),
    ...em ? [] : energies.map(e => e.label+" = "+e.value.toFixed(3)+" J"),
    JSON.stringify(params)].join("，")
  return <section className="physics-lab">
    <style>{styles}</style>
    <div className="row">
      <h3><MathText text={scene.title} /></h3>
      <span role="status" data-valid={!!badge?.verified}>
        {badge ? <>{badge.level} · <MathText text={badge.label} /></> : "参数已修改 · 待重新校验"}
      </span>
      {onClose && <button type="button" aria-label="关闭实验" onClick={onClose}>×</button>}
    </div>
    <p><MathText text={scene.subtitle} /></p>
    <canvas ref={canvas} role="img" aria-label={em ? "电场与磁场中的粒子轨迹、速度和受力" : "滑块沿斜面运动与受力"} />
    {!em && <>
      <div className="energy">{energies.map(e => <div key={e.label} style={{width:100*e.value/total+"%",background:e.color}} />)}</div>
      <div className="row legend">{energies.map(e => <span key={e.label}>
        <b style={{color:e.color}}>●</b> {e.label} {e.value.toFixed(2)} J</span>)}</div>
    </>}
    <div className="readings">{readings.map(([k,v]) => <span key={k}>{k} <strong>{v}</strong></span>)}</div>
    <div className="row">
      <button type="button" disabled={!end} onClick={() => {
        if (time >= end) seek(0)
        setPlaying(!playing)
      }}>{playing ? "暂停" : "播放"}</button>
      <button type="button" onClick={() => seek(0)}>重置</button>
      <input aria-label="时间 t" type="range" min={0} max={end} step="any" value={time}
        disabled={!end} onChange={e => seek(e.target.valueAsNumber)} />
      <output>{end.toFixed(3)} s</output>
    </div>
    <div className="params">{scene.params.filter(p => p.min < p.max).map(p => <label key={p.name}>
      {p.label}
      <input type="range" min={p.min} max={p.max} step={p.step} value={params[p.name]}
        onChange={e => {
          request.current++; setBadge(null); setPending(false); setError(""); seek(0)
          setParams({...params,[p.name]:e.target.valueAsNumber})
        }} />
      <output>{params[p.name]} {p.unit}</output>
    </label>)}</div>
    {!badge?.verified && <button type="button" disabled={pending || !onVerifyPhysics} onClick={verify}>
      {pending ? "验算中…" : "重新物理验算"}</button>}
    {(error || badge?.error) && <p role="alert">{error || badge?.error}</p>}
    <small><MathText text={scene.verification.scope_notice} /></small>
    <p><MathText text={scene.poe_prompt} /></p>
    <div className="row">
      {onObserved && <button className="record" type="button" onClick={() => onObserved(summary)}>记录当前实验读数并进入解释</button>}
      {onShare && <button type="button" disabled={!badge} onClick={async () => {
        if (!badge) return
        try {
          await onShare({...scene,params:scene.params.map(p => ({...p,value:params[p.name]})),verification:badge})
        } catch { setError("分享失败，请重试。") }
      }}>分享实验卡</button>}
    </div>
  </section>
}

export default PhysicsScene

const styles = `
.physics-lab {
  --pine:var(--orrery-jade,#2d6a5b); --rule:var(--line,#dedbd1);
  background:var(--bg,#FAF9F5); color:var(--ink,#232321); padding:clamp(14px,2.4vw,24px);
  border:1px solid var(--rule); border-radius:14px; min-width:0;
  font:14px/1.6 system-ui,sans-serif; font-variant-numeric:tabular-nums; overflow-wrap:anywhere;
}
.physics-lab .row {display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.physics-lab h3 {flex:1 1 190px;margin:0;font:600 19px/1.4 var(--font-serif,Georgia,"Songti SC",serif)}
.physics-lab p {margin:10px 0;color:var(--secondary,#59574f)}
.physics-lab small {display:block;margin-top:6px;color:var(--muted,#706e65)}
.physics-lab [role=alert] {color:var(--orrery-terra,#c96a42)}
.physics-lab [role=status] {font-size:12px;color:var(--amber,#875411);background:var(--warn,#f7ebd4);padding:4px 10px;border-radius:20px;font-weight:500}
.physics-lab [data-valid=true] {background:var(--soft,#e4efe9);color:var(--pine)}
.physics-lab canvas {display:block;width:100%;height:clamp(280px,39vw,400px);border-radius:10px;background:var(--surface,#FAF9F5)}
.physics-lab .energy {display:flex;border-radius:5px;overflow:hidden;height:9px;margin:14px 0 6px}
.physics-lab .legend {font-size:12px;justify-content:space-between}
.physics-lab .readings {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(115px,48%),1fr));text-align:center;padding:10px 0;margin:8px 0 12px;border-block:1px solid var(--rule);font:italic 16px Georgia,serif}
.physics-lab strong {display:inline-block;color:var(--pine);font:600 15px/1.6 system-ui}
.physics-lab button {font:inherit;color:var(--pine);background:transparent;cursor:pointer;border:1px solid var(--rule);border-radius:8px;padding:6px 11px}
.physics-lab button:hover {border-color:var(--pine)}
.physics-lab button:disabled {opacity:.5;cursor:default}
.physics-lab .record {background:var(--pine);color:var(--bg,#FAF9F5);border-color:transparent;padding:9px 16px;font-weight:500}
.physics-lab :focus-visible {outline:2px solid var(--pine);outline-offset:3px}
.physics-lab .params {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:0 24px;margin:12px 0}
.physics-lab label {display:grid;grid-template-columns:5em 1fr 6em;align-items:center;gap:8px;min-height:34px}
.physics-lab input {flex:1 1 80px;min-width:0;width:100%;accent-color:var(--pine);cursor:pointer}
.physics-lab output {text-align:right;color:var(--muted)}
`
