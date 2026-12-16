import { useLayoutEffect, useRef, useState } from "react"
import { MathText } from "./MathText"

type Values = Record<string, number>
export type ChemistryParamSpec = {
  name: string; label: string; unit: string; min: number; max: number; step: number; value: number
}
export type ChemistryAtomSpec = { el: string; x: number; y: number; z: number }
export type ChemistryBondSpec = { a: number; b: number; order: number }
type Entry = { id: string; formula: string; name: string }
export type ChemistryMoleculeSpec = Entry & {
  geometry: string; hybridization: string; polarity: string; bond_angle_deg: number
  atoms: ChemistryAtomSpec[]; bonds: ChemistryBondSpec[]; catalog: Entry[]
}
export type ChemistryVerificationBadge = {
  level: "L3"; verified: boolean; label: string; scope_notice: string
  metrics: {
    kp: number | null; conversion_pct: number | null; eq_n2: number | null
    eq_h2: number | null; eq_nh3: number | null; atom_residual: number
    mass_action_residual: number | null; bond_angle_deg: number | null
    geometry: string | null; hybridization: string | null; polarity: string | null
  }
  checks: { name: string; passed: boolean; detail: string }[]
  error: string | null
}
export type ChemistrySceneSpec = {
  kind: "chemistry_lab"; model_kind: "equilibrium_shift" | "molecule_3d"
  title: string; subtitle: string; params: ChemistryParamSpec[]
  molecule: ChemistryMoleculeSpec | null; poe_prompt: string; verification: ChemistryVerificationBadge
}
type Props = {
  scene: ChemistrySceneSpec
  onClose?: () => void
  onObserved?: (summary: string) => void
  onShare?: (scene: ChemistrySceneSpec) => void | Promise<void>
  onVerifyChemistry?: (
    modelKind: ChemistrySceneSpec["model_kind"],
    payload: { params?: Values; molecule_id?: string },
  ) => Promise<ChemistryVerificationBadge>
}

function molecule(id: string, name: string, geometry: string, hybridization: string,
  polarity: string, bond_angle_deg: number, xyz: [string, number, number, number][],
  edges: [number, number, number][]): ChemistryMoleculeSpec {
  return { id, formula: id, name, geometry, hybridization, polarity, bond_angle_deg,
    atoms: xyz.map(([el,x,y,z]) => ({el,x,y,z})),
    bonds: edges.map(([a,b,order]) => ({a,b,order})), catalog: [] }
}

// Snapshot of the verifier's idealized coordinates, in Å. Bond order 1.5 denotes aromaticity.
const structures = [
  molecule("CH4", "甲烷", "正四面体", "sp³", "非极性", 109.5,
    [["C",0,0,0],
     ["H",0.6293117934166922,0.6293117934166922,0.6293117934166922],
     ["H",0.6293117934166922,-0.6293117934166922,-0.6293117934166922],
     ["H",-0.6293117934166922,0.6293117934166922,-0.6293117934166922],
     ["H",-0.6293117934166922,-0.6293117934166922,0.6293117934166922]],
    [[0,1,1],[0,2,1],[0,3,1],[0,4,1]]),
  molecule("H2O", "水", "V形", "sp³", "极性", 104.5,
    [["O",0,0,0],
     ["H",-0.7574806116466019,0.5865041542730024,0],
     ["H",0.7574806116466019,0.5865041542730024,0]],
    [[0,1,1],[0,2,1]]),
  molecule("NH3", "氨气", "三角锥形", "sp³", "极性", 107.3,
    [["N",0,0,0],
     ["H",0.9411690223821012,0,-0.37194740395426873],
     ["H",-0.4705845111910504,0.8150762826378646,-0.37194740395426873],
     ["H",-0.470584511191051,-0.8150762826378644,-0.37194740395426873]],
    [[0,1,1],[0,2,1],[0,3,1]]),
  molecule("CO2", "二氧化碳", "直线形", "sp", "非极性", 180,
    [["O",-1.16,0,0],
     ["C",0,0,0],
     ["O",1.16,0,0]],
    [[0,1,2],[1,2,2]]),
  molecule("C2H4", "乙烯", "平面形", "sp²", "非极性", 120,
    [["C",-0.67,0,0],
     ["C",0.67,0,0],
     ["H",-1.215,-0.9439676901250381,0],
     ["H",-1.215,0.9439676901250381,0],
     ["H",1.215,-0.9439676901250381,0],
     ["H",1.215,0.9439676901250381,0]],
    [[0,1,2],[0,2,1],[0,3,1],[1,4,1],[1,5,1]]),
  molecule("C6H6", "苯", "平面正六边形", "sp²", "非极性", 120,
    [["C",1.397,0,0],
     ["C",0.6985000000000001,1.2098374890868608,0],
     ["C",-0.6984999999999997,1.2098374890868608,0],
     ["C",-1.397,1.7108315784088525e-16,0],
     ["C",-0.6985000000000007,-1.2098374890868606,0],
     ["C",0.6985000000000001,-1.2098374890868608,0],
     ["H",2.487,0,0],
     ["H",1.2435000000000003,2.153805179211899,0],
     ["H",-1.2434999999999996,2.1538051792118993,0],
     ["H",-2.487,3.0456965894794675e-16,0],
     ["H",-1.2435000000000012,-2.1538051792118984,0],
     ["H",1.2435000000000003,-2.153805179211899,0]],
    [[0,1,1.5],[1,2,1.5],[2,3,1.5],[3,4,1.5],[4,5,1.5],[5,0,1.5],[0,6,1],[1,7,1],[2,8,1],[3,9,1],[4,10,1],[5,11,1]]),
  molecule("C2H5OH", "乙醇", "四面体骨架+羟基", "sp³", "极性", 109.5,
    [["C",0,0,0],
     ["C",0.8775724091682313,0.8775724091682313,0.8775724091682313],
     ["O",0.05196152422706635,1.7031832941093963,1.7031832941093963],
     ["H",0.6293117934166922,-0.6293117934166922,-0.6293117934166922],
     ["H",-0.6293117934166922,0.6293117934166922,-0.6293117934166922],
     ["H",-0.6293117934166922,-0.6293117934166922,0.6293117934166922],
     ["H",1.5068842025849234,0.24826061575153913,1.5068842025849234],
     ["H",1.5068842025849234,1.5068842025849234,0.24826061575153913],
     ["H",-0.7440135712369141,1.184757567107236,1.8419579783403064]],
    [[0,1,1],[1,2,1],[0,3,1],[0,4,1],[0,5,1],[1,6,1],[1,7,1],[2,8,1]]),
]
const catalog = structures.map(({id,name,formula}) => ({id,name,formula}))
const formula = (s: string) => s.replace(/\d/g, n => "₀₁₂₃₄₅₆₇₈₉"[Number(n)])

function equilibrium({temp_k: T, pressure_atm: P, n_n2: n, n_h2: h, catalyst}: Values) {
  const kp = .08*Math.exp(92400/8.314*(1/T-1/673))
  let lo = 0, hi = Math.min(n,h/3)
  for (let i=0; i<80; i++) {
    const x = (lo+hi)/2, s = P/(n+h-2*x)
    if (x === lo || x === hi) break
    if (h <= 3*x || (2*x*s)**2 / ((n-x)*s*((h-3*x)*s)**3) >= kp) hi = x
    else lo = x
  }
  const residual = Math.max(Math.abs(2*(n-lo)+2*lo-2*n), Math.abs(2*(h-3*lo)+6*lo-2*h))
  // Constant pressure: volume follows total moles. Time is in units of uncatalysed τ.
  const total = P/(.082057*T)*1000
  function at(t: number) {
    const x = lo*(1-Math.exp(-t*catalyst))
    return [n-x,h-3*x,2*x].map(v => v*total/(n+h-2*x))
  }
  return { kp, residual, at, total, conversion: 100*lo/n, time: Math.log(100)/catalyst }
}

function plot(ctx: CanvasRenderingContext2D, w: number, h: number,
  sim: ReturnType<typeof equilibrium>, color: (key: string) => string) {
  const x = (t: number) => 52+(w-72)*t/8
  const y = (c: number) => h-36-(h-70)*c/sim.total
  ctx.font = "12px system-ui"
  ctx.fillStyle = color("muted")
  ctx.fillText("浓度 / mmol·L⁻¹", 6, 16)
  ctx.textAlign = "right"
  ctx.fillText("时间 / τ₀", w-6, h-4)
  for (let i=0; i<=4; i++) {
    const c = sim.total*i/4
    ctx.strokeStyle = color("line")
    ctx.beginPath(); ctx.moveTo(x(0), y(c)); ctx.lineTo(x(8), y(c)); ctx.stroke()
    ctx.fillText(c.toFixed(1), 46, y(c)+4)
    ctx.fillText(String(i*2), x(i*2)+3, h-20)
  }
  ctx.setLineDash([4,5])
  ctx.strokeStyle = color("muted")
  ctx.beginPath(); ctx.moveTo(x(sim.time),34); ctx.lineTo(x(sim.time),y(0)); ctx.stroke()
  ctx.setLineDash([])
  ctx.textAlign = "center"
  ctx.fillText("99%", x(sim.time), 29)
  for (const [i, key] of ["jade","brass","terra"].entries()) {
    ctx.strokeStyle = color("orrery-"+key)
    ctx.lineWidth = 2.6
    ctx.beginPath()
    for (let j=0; j<=400; j++) ctx.lineTo(x(j/50),y(sim.at(j/50)[i]))
    ctx.stroke()
  }
}

const minerals: Record<string,string> = { C:"#48494b", H:"#f6f1e4", O:"#C96A42", N:"#3B5B8A" }
function renderMolecule(ctx: CanvasRenderingContext2D, w: number, h: number,
  mol: ChemistryMoleculeSpec, yaw: number, pitch: number) {
  const mean = (k: "x"|"y"|"z") => mol.atoms.reduce((sum,a) => sum+a[k],0)/mol.atoms.length
  const cx = mean("x"), cy = mean("y"), cz = mean("z")
  const radius = Math.max(...mol.atoms.map(a => Math.hypot(a.x-cx,a.y-cy,a.z-cz)))+.42
  const scale = .43*Math.min(w,h)/radius
  const points = mol.atoms.map(a => {
    const x = a.x-cx, y = a.y-cy, z = a.z-cz
    const u = x*Math.cos(yaw)+z*Math.sin(yaw), v = z*Math.cos(yaw)-x*Math.sin(yaw)
    const depth = y*Math.sin(pitch)+v*Math.cos(pitch)
    const factor = scale/(1-depth/(5*radius))
    return { x:w/2+u*factor, y:h/2-(y*Math.cos(pitch)-v*Math.sin(pitch))*factor,
      z:depth, r:factor*(a.el==="H" ? .24 : .35), el:a.el }
  })
  const layers: {z:number; draw:()=>void}[] = []
  for (const bond of mol.bonds) {
    const a = points[bond.a], b = points[bond.b]
    const dx = b.x-a.x, dy = b.y-a.y, d = Math.hypot(dx,dy)
    if (d <= a.r+b.r) continue
    const thick = Math.max(2,scale*.075)
    const inner = dx*(h/2-a.y)-dy*(w/2-a.x) > 0 ? 1 : -1
    const offsets = bond.order===2 ? [-1,1] : bond.order===1.5 ? [0,2*inner] : [0]
    for (const offset of offsets) {
      layers.push({z:(a.z+b.z)/2, draw:()=>{
        ctx.save()
        ctx.translate(a.x,a.y); ctx.rotate(Math.atan2(dy,dx))
        ctx.lineWidth = thick; ctx.lineCap = "round"; ctx.strokeStyle = "#98958a"
        if (bond.order===1.5 && offset) ctx.setLineDash([thick,thick*1.6])
        ctx.beginPath()
        ctx.moveTo(.85*a.r,offset*thick); ctx.lineTo(d-.85*b.r,offset*thick)
        ctx.stroke(); ctx.restore()
      }})
    }
  }
  for (const {x,y,z,r,el} of points) layers.push({z,draw:()=>{
    const g = ctx.createRadialGradient(x-.32*r,y-.4*r,.02*r,x,y,r)
    g.addColorStop(0,"#fffcf0"); g.addColorStop(.48,minerals[el])
    g.addColorStop(1,el==="H" ? "#b9b2a3" : el==="O" ? "#853d27" : "#242934")
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill()
    ctx.strokeStyle = "#837b6844"; ctx.lineWidth = 1; ctx.stroke()
  }})
  layers.sort((a,b)=>a.z-b.z).forEach(layer=>layer.draw())
}

const styles = `
.chem-lab{background:var(--bg,#FAF9F5);color:var(--ink);padding:clamp(12px,3%,28px);border:1px solid var(--line);border-radius:18px;font-size:14px;font-variant-numeric:tabular-nums}
.chem-lab .chem-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px}
.chem-lab h2{font:500 clamp(22px,3vw,32px)/1.3 var(--font-serif,serif);margin:0;flex:1}
.chem-lab p{margin:9px 0 16px;color:var(--secondary);line-height:1.65}
.chem-lab button{border:1px solid var(--line);border-radius:22px;background:var(--surface);color:var(--ink);font:inherit;padding:7px 13px;cursor:pointer}
.chem-lab button:hover,.chem-lab button:focus-visible{border-color:var(--orrery-jade)}
.chem-lab button:disabled{opacity:.55;cursor:wait}
.chem-lab button[aria-pressed=true],.chem-lab button.chem-primary{background:var(--ink);color:var(--bg)}
.chem-lab canvas{display:block;width:100%;height:clamp(265px,39vh,430px)}
.chem-lab figure{background:var(--surface);margin:14px 0 0;border-radius:12px 12px 0 0;padding:14px}
.chem-lab figcaption{justify-content:space-between;color:var(--secondary)}
.chem-lab .chem-data,.chem-lab .chem-controls{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr));gap:16px;margin:0 0 18px;padding:16px 12px}
.chem-lab .chem-data{background:var(--surface-2);border-radius:0 0 12px 12px;color:var(--secondary);font-size:12px}
.chem-lab strong{display:block;color:var(--ink);font:500 19px/1.6 var(--font-serif,serif)}
.chem-lab input{width:100%;margin:10px 0 0;accent-color:var(--orrery-jade)}
.chem-lab output{float:right}
.chem-lab small{color:var(--muted);line-height:1.6}
.chem-lab footer{border-top:1px solid var(--line);padding-top:16px}
.chem-lab summary{cursor:pointer}
`

export function ChemistryScene(props: Props) {
  return <Experiment key={JSON.stringify(props.scene)} {...props}/>
}

function Experiment({scene,onClose,onObserved,onShare,onVerifyChemistry}: Props) {
  const [params,setParams] = useState(scene.params)
  const [mol,setMol] = useState(scene.model_kind==="molecule_3d" ? scene.molecule : null)
  const [badge,setBadge] = useState<ChemistryVerificationBadge|null>(scene.verification)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState("")
  const [spin,setSpin] = useState(false)
  const revision = useRef(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const rotation = useRef({yaw:.38,pitch:.32})
  const drag = useRef<{x:number;y:number;id:number}|null>(null)
  const redraw = useRef(()=>{})
  const values = Object.fromEntries(params.map(p=>[p.name,p.value]))
  const sim = mol ? null : equilibrium(values)
  const invalid = !mol && (scene.model_kind==="molecule_3d" || params.some(p=>
    !Number.isFinite(p.value) || p.value<p.min || p.value>p.max) || !Number.isFinite(sim?.kp))

  useLayoutEffect(()=>{
    const el = canvas.current, ctx = el?.getContext("2d")
    if (!el || !ctx || invalid) return
    const simulation = mol ? null : equilibrium(Object.fromEntries(params.map(p=>[p.name,p.value])))
    function paint() {
      if (!el || !ctx) return
      const w = el.clientWidth, h = el.clientHeight, dpr = window.devicePixelRatio || 1
      if (!w || !h) return
      if (el.width!==Math.round(w*dpr)) el.width = Math.round(w*dpr)
      if (el.height!==Math.round(h*dpr)) el.height = Math.round(h*dpr)
      ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h)
      ctx.save()
      if (mol) renderMolecule(ctx,w,h,mol,rotation.current.yaw,rotation.current.pitch)
      else if (simulation) {
        const css = getComputedStyle(el)
        plot(ctx,w,h,simulation,key=>css.getPropertyValue("--"+key).trim() || "#817f77")
      }
      ctx.restore()
    }
    redraw.current = paint
    const resize = new ResizeObserver(paint)
    resize.observe(el)
    const theme = new MutationObserver(paint)
    for (let node: HTMLElement|null=el.parentElement; node; node=node.parentElement)
      theme.observe(node,{attributes:true,attributeFilter:["class","data-theme","style"]})
    window.addEventListener("resize",paint)
    let frame = 0, last = performance.now()
    function tick(now: number) {
      rotation.current.yaw += Math.min(50,now-last)*.00048
      last = now; paint(); frame = requestAnimationFrame(tick)
    }
    paint()
    if (spin && mol) frame = requestAnimationFrame(tick)
    return ()=>{
      resize.disconnect(); theme.disconnect(); cancelAnimationFrame(frame)
      window.removeEventListener("resize",paint)
    }
  },[mol,params,spin,invalid])

  function changed() {
    revision.current++
    setBadge(null); setBusy(false); setError("")
  }
  async function verify() {
    if (!onVerifyChemistry) return
    const version = ++revision.current
    setBusy(true); setError("")
    try {
      const result = await onVerifyChemistry(scene.model_kind,mol ? {molecule_id:mol.id} : {params:values})
      if (version===revision.current) setBadge(result)
    } catch {
      if (version===revision.current) setError("验算请求失败，请重试。")
    } finally {
      if (version===revision.current) setBusy(false)
    }
  }
  if (invalid) return <section className="chem-lab"><style>{styles}</style>
    {scene.verification.error || "无法加载实验参数。"}
    {onClose && <button type="button" onClick={onClose}>关闭</button>}</section>

  const readings = mol ? [
    ["空间构型",mol.geometry],["杂化方式",mol.hybridization],
    ["键角",mol.id==="C2H5OH" ? "109.5° / 104.5°" : mol.bond_angle_deg.toFixed(1)+"°"],
    ["分子极性",mol.polarity],
  ] : [
    ["Kₚ(T) / atm⁻²",sim!.kp.toPrecision(4)],["N₂ 转化率",sim!.conversion.toFixed(2)+"%"],
    ["达平衡时间 (99%)",sim!.time.toFixed(2)+" τ₀"],["原子守恒残差",sim!.residual.toExponential(1)+" mol"],
  ]
  const summary = [mol ? mol.name+" "+formula(mol.formula) : scene.title,
    ...params.map(p=>p.label+" "+p.value+p.unit),...readings.map(r=>r.join(" "))].join("，")
  const pending = "参数已修改 · 待重新校验"
  async function share() {
    const version = revision.current
    setError("")
    try {
      await onShare?.({...scene,params,molecule:mol,verification:badge ?? {
        level:"L3",verified:false,label:pending,scope_notice:scene.verification.scope_notice,
        checks:[],error:null,metrics:{kp:null,conversion_pct:null,eq_n2:null,eq_h2:null,eq_nh3:null,
          atom_residual:sim?.residual ?? 0,mass_action_residual:null,bond_angle_deg:null,
          geometry:null,hybridization:null,polarity:null},
      }})
    } catch {
      if (revision.current===version) setError("分享失败，请重试。")
    }
  }
  return <section className="chem-lab">
    <style>{styles}</style>
    <div className="chem-row"><h2><MathText text={scene.title} /></h2>
      {onClose && <button type="button" aria-label="关闭实验" onClick={onClose}>×</button>}
    </div>
    <p><MathText text={scene.subtitle} /></p>
    {mol && <div className="chem-row">{structures.map(m=>
      <button type="button" key={m.id} aria-pressed={m.id===mol.id} title={m.name}
        onClick={()=>{
          if (m.id===mol.id) return
          changed(); setMol({...m,catalog})
          rotation.current = {yaw:.38,pitch:.32}
        }}>{formula(m.formula)}</button>)}</div>}
    <figure>
      <figcaption className="chem-row">{mol ? <>
        <strong>{mol.name}　{formula(mol.formula)}</strong>
        <button type="button" aria-pressed={spin} onClick={()=>setSpin(!spin)}>{spin?"暂停旋转":"自动旋转"}</button>
      </> : <>{["N₂","H₂","NH₃"].map((name,i)=>
        <span key={name}><span style={{color:"var(--orrery-"+["jade","brass","terra"][i]+")"}}>━━ </span>{name}</span>)}</>}</figcaption>
      <canvas ref={canvas} tabIndex={mol?0:undefined} aria-label={mol ? mol.name+"分子，拖动或按方向键旋转" : "恒压下各组分浓度随时间的变化"}
        style={{touchAction:mol?"none":"auto",cursor:mol?"grab":"default"}}
        onPointerDown={e=>{
          if (!mol) return
          setSpin(false); e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = {x:e.clientX,y:e.clientY,id:e.pointerId}
        }}
        onPointerMove={e=>{
          const d = drag.current
          if (!d || d.id!==e.pointerId) return
          rotation.current.yaw += (e.clientX-d.x)*.012
          rotation.current.pitch += (e.clientY-d.y)*.012
          d.x=e.clientX; d.y=e.clientY; redraw.current()
        }}
        onLostPointerCapture={()=>{drag.current=null}}
        onKeyDown={e=>{
          if (!mol || !e.key.startsWith("Arrow")) return
          e.preventDefault(); setSpin(false)
          if (e.key==="ArrowRight" || e.key==="ArrowLeft") rotation.current.yaw += e.key==="ArrowRight"?.15:-.15
          else rotation.current.pitch += e.key==="ArrowUp"?-.15:.15
          redraw.current()
        }}/>
      <small>{mol ? "拖动或按方向键旋转 · "+(mol.id==="C6H6"?"虚线表示共轭大 π 键":mol.id==="C2H4"?"双线表示 C=C 双键":mol.id==="C2H5OH"?"键角依次为 C–C–O 和 C–O–H":"球体大小仅作示意")
        : "教学模型 Kₚ(673 K) = 0.08 atm⁻²。虚线标出反应进度达到平衡值的 99% 时刻，τ₀ 为无催化剂时的示意时间常数。"}</small>
    </figure>
    <div className="chem-data">{readings.map(([label,value])=>
      <div key={label}>{label}<strong>{value}</strong></div>)}</div>
    {!mol && <div className="chem-controls">{params.map(p=>
      <label key={p.name}>{p.label}<output>{p.value} {p.unit}</output>
        <input type="range" min={p.min} max={p.max} step={p.step} value={p.value}
          onChange={e=>{
            const value=e.currentTarget.valueAsNumber
            changed(); setParams(params.map(q=>q.name===p.name?{...q,value}:q))
          }}/>
      </label>)}</div>}
    <div className="chem-row">
      <span role="status" style={{color:badge?.verified?"var(--orrery-jade)":"var(--secondary)"}}>
        {badge?.verified?"L3 · ":""}<MathText text={badge?.label ?? pending} /></span>
      {onVerifyChemistry && <button type="button" disabled={busy} onClick={verify}>{busy?"验算中…":"重新化学验算"}</button>}
    </div>
    {(error || badge?.error) && <p role="alert">{error || badge?.error}</p>}
    {badge && <details><summary>校验范围与结果</summary>
      <small><MathText text={badge.scope_notice} /></small>
      {badge.checks.map(c=><div key={c.name}>{c.passed?"✓":"×"} {c.name}　<MathText text={c.detail} /></div>)}
    </details>}
    <p><MathText text={scene.poe_prompt} /></p>
    {(onObserved || onShare) && <footer className="chem-row">
      {onObserved && <button type="button" className="chem-primary" onClick={()=>onObserved(summary)}>记录当前实验读数并进入解释</button>}
      {onShare && <button type="button" onClick={share}>分享实验卡</button>}
    </footer>}
  </section>
}

export default ChemistryScene
