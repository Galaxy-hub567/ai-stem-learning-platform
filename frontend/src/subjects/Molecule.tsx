import { useEffect, useRef, useState } from 'react'

type Atom = [string, number, number, number]
type Bond = [number, number, number?]
interface Model {
  name: string
  shape: string
  angle: string
  hybrid: string
  note: string
  atoms: Atom[]
  bonds: Bond[]
}
const deg = Math.PI / 180
const ring = (n: number, r: number, y = 0): Atom[] =>
  Array.from({ length: n }, (_, i) => [
    'H',
    r * Math.cos((i * 2 * Math.PI) / n),
    y,
    r * Math.sin((i * 2 * Math.PI) / n),
  ])
function central(
  name: string,
  shape: string,
  angle: string,
  hybrid: string,
  note: string,
  center: string,
  others: Atom[],
  order = 1,
): Model {
  return {
    name,
    shape,
    angle,
    hybrid,
    note,
    atoms: [[center, 0, 0, 0], ...others],
    bonds: others.map((_, i) => [0, i + 1, order]),
  }
}
const nh = Math.sqrt((Math.cos(107 * deg) + 0.5) / 1.5)
const water = 52.25 * deg
const cube: Atom[] = []
for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) cube.push(['Cu', x, y, z])
const edges: Bond[] = []
for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if ([1, 2, 4].includes(i ^ j)) edges.push([i, j])
for (const d of [-1, 1]) cube.push(['Cu', d, 0, 0], ['Cu', 0, d, 0], ['Cu', 0, 0, d])
const benzene: Atom[] = [],
  benzeneBonds: Bond[] = []
for (let i = 0; i < 6; i++) {
  const theta = (i * Math.PI) / 3
  for (const r of [1, 1.8]) benzene.push([r === 1 ? 'C' : 'H', r * Math.cos(theta), r * Math.sin(theta), 0])
  benzeneBonds.push([2 * i, 2 * i + 1], [2 * i, (2 * i + 2) % 12, i % 2 ? 1 : 2])
}
const models: Model[] = [
  central('CH₄ 甲烷', '正四面体', '109.5°', 'sp³', '非极性，中心碳没有孤电子对。', 'C', [
    ['H', 0, -1, 0],
    ...ring(3, Math.sqrt(8) / 3, 1 / 3),
  ]),
  central(
    'NH₃ 氨',
    '三角锥',
    '107°',
    'sp³',
    '极性，氮上有一对孤电子，键角被压缩。',
    'N',
    ring(3, Math.sqrt(1 - nh * nh), nh),
  ),
  central(
    'H₂O 水',
    'V 形',
    '104.5°',
    'sp³',
    '极性，氧上有两对孤电子，键偶极不能相互抵消。',
    'O',
    [-1, 1].map((s) => ['H', s * Math.sin(water), Math.cos(water), 0]),
  ),
  central(
    'BF₃ 三氟化硼',
    '平面三角形',
    '120°',
    'sp²',
    '非极性，中心硼无孤电子对，三个键共面。',
    'B',
    ring(3, 1).map(([, x, , z]) => ['F', x, z, 0]),
  ),
  central(
    'CO₂ 二氧化碳',
    '直线形',
    '180°',
    'sp',
    '非极性，中心碳无孤电子对，两个键偶极抵消。',
    'C',
    [
      ['O', -1, 0, 0],
      ['O', 1, 0, 0],
    ],
    2,
  ),
  {
    name: 'C₂H₄ 乙烯',
    shape: '六原子共面',
    angle: '约 120°',
    hybrid: 'sp²',
    note: '非极性，两个碳均无孤电子对，碳碳双键限制旋转。',
    atoms: [
      ['C', -0.56, 0, 0],
      ['C', 0.56, 0, 0],
      ['H', -1.06, 0.866, 0],
      ['H', -1.06, -0.866, 0],
      ['H', 1.06, 0.866, 0],
      ['H', 1.06, -0.866, 0],
    ],
    bonds: [
      [0, 1, 2],
      [0, 2],
      [0, 3],
      [1, 4],
      [1, 5],
    ],
  },
  {
    name: 'C₆H₆ 苯',
    shape: '平面正六边形',
    angle: '120°',
    hybrid: 'sp²',
    note: '非极性，碳无孤电子对。交替双键为凯库勒表示，实际六个碳碳键等长。',
    atoms: benzene,
    bonds: benzeneBonds,
  },
  {
    name: 'FCC 铜晶胞',
    shape: '面心立方',
    angle: '晶轴夹角 90°',
    hybrid: '金属晶体',
    note: '8 个顶点各占 1/8，6 个面心各占 1/2，每胞 4 个原子，配位数 12。细线标出晶胞边界。',
    atoms: cube,
    bonds: edges,
  },
]
const colors: Record<string, number[]> = {
  C: [85, 111, 148],
  H: [221, 235, 251],
  O: [236, 64, 86],
  N: [50, 137, 255],
  B: [249, 160, 85],
  F: [36, 191, 140],
  Cu: [206, 116, 58],
}
type Point = { x: number; y: number; z: number; r: number; symbol: string }
function renderer(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  let depth: Float32Array,
    pixels: ImageData,
    scale = 1,
    dpr = 1
  function resize() {
    dpr = window.devicePixelRatio
    canvas.width = Math.round(canvas.clientWidth * dpr)
    canvas.height = Math.round(canvas.clientHeight * dpr)
    if (!canvas.width || !canvas.height) return
    depth = new Float32Array(canvas.width * canvas.height)
    pixels = ctx.createImageData(canvas.width, canvas.height)
    scale = Math.min(canvas.width, canvas.height) * 0.36
  }
  // Rasterize a sphere or a swept bond. Each pixel competes against the same z-buffer.
  function shade(p: Point, q: Point, r: number, rgb: number[]) {
    const w = canvas.width,
      h = canvas.height
    const dx = q.x - p.x,
      dy = q.y - p.y,
      len = dx * dx + dy * dy
    const lo = Math.max(0, Math.floor(Math.min(p.x, q.x) - r)),
      hi = Math.min(w, Math.ceil(Math.max(p.x, q.x) + r))
    const bottom = Math.min(h, Math.ceil(Math.max(p.y, q.y) + r))
    const data = pixels.data
    for (let y = Math.max(0, Math.floor(Math.min(p.y, q.y) - r)); y < bottom; y++) {
      for (let x = lo; x < hi; x++) {
        const t = len ? Math.min(1, Math.max(0, ((x - p.x) * dx + (y - p.y) * dy) / len)) : 0
        const nx = (x - p.x - t * dx) / r,
          ny = (y - p.y - t * dy) / r,
          n2 = 1 - nx * nx - ny * ny
        if (n2 < 0) continue
        const nz = Math.sqrt(n2),
          z = p.z + t * (q.z - p.z) + r * nz
        const i = y * w + x
        if (depth[i] >= z) continue
        depth[i] = z
        const light = 0.36 + 0.68 * Math.max(0, -0.43 * nx - 0.57 * ny + 0.7 * nz)
        let spec = Math.max(0, -0.24 * nx - 0.32 * ny + 0.91 * nz)
        spec *= spec
        spec *= spec
        spec *= spec
        spec *= spec
        spec *= spec
        const k = i * 4
        data[k] = rgb[0] * light + spec * 175
        data[k + 1] = rgb[1] * light + spec * 175
        data[k + 2] = rgb[2] * light + spec * 175
        data[k + 3] = 255
      }
    }
  }
  function draw(model: Model, rx: number, ry: number, labels: boolean, dark: boolean) {
    if (!pixels || !canvas.width || !canvas.height) return
    depth.fill(-Infinity)
    pixels.data.fill(0)
    const size = scale / Math.max(...model.atoms.map(([, x, y, z]) => Math.hypot(x, y, z)))
    const points = model.atoms.map(([symbol, x, y, z]) => {
      const a = x * Math.cos(ry) + z * Math.sin(ry),
        b = z * Math.cos(ry) - x * Math.sin(ry)
      const u = y * Math.cos(rx) - b * Math.sin(rx),
        v = b * Math.cos(rx) + y * Math.sin(rx)
      const perspective = 5 / (5 - (v * size) / scale)
      return {
        x: canvas.width / 2 + a * size * perspective,
        y: canvas.height / 2 + u * size * perspective,
        z: v * size,
        r: size * perspective * (symbol === 'H' ? 0.155 : symbol === 'Cu' ? 0.215 : 0.24),
        symbol,
      }
    })
    for (const [i, j, n] of model.bonds) {
      const p = points[i],
        q = points[j],
        angle = Math.atan2(q.y - p.y, q.x - p.x)
      for (const side of n === 2 ? [-1, 1] : [0]) {
        const shift = (a: Point) => ({
          ...a,
          x: a.x - Math.sin(angle) * side * 0.065 * size,
          y: a.y + Math.cos(angle) * side * 0.065 * size,
        })
        shade(
          shift(p),
          shift(q),
          size * (p.symbol === 'Cu' ? 0.014 : n === 2 ? 0.034 : 0.055),
          dark ? [154, 182, 204] : [109, 127, 150],
        )
      }
    }
    for (const p of points) shade(p, p, p.r, colors[p.symbol])
    ctx.putImageData(pixels, 0, 0)
    if (!labels) return
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const p of points) {
      if (depth[Math.floor(p.y) * canvas.width + Math.floor(p.x)] > p.z + p.r + 1) continue
      ctx.font = 'bold ' + Math.max(10 * dpr, Math.min(16 * dpr, p.r)) + 'px Arial'
      ctx.fillStyle = ['H', 'B', 'F'].includes(p.symbol) ? '#142536' : 'white'
      ctx.fillText(p.symbol, p.x, p.y)
    }
  }
  return { draw, resize }
}
export default function Molecule() {
  const [index, choose] = useState(0),
    [auto, rotate] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches),
    [labels, label] = useState(true),
    [angle, angles] = useState(true),
    [hybrid, orbitals] = useState(true),
    [note, notes] = useState(true)
  const ref = useRef<HTMLCanvasElement>(null)
  const pose = useRef({ x: -0.36, y: 0.45 })
  const model = models[index]
  useEffect(() => {
    const el = ref.current!,
      view = renderer(el)
    let frame = 0,
      last = 0,
      dark = false
    function draw() {
      view.draw(model, pose.current.x, pose.current.y, labels, dark)
    }
    function theme() {
      dark = document.documentElement.dataset.theme === 'aurora'
      draw()
    }
    function resize() {
      view.resize()
      draw()
    }
    function animate(now: number) {
      if (now - last >= 1000 / 32) {
        pose.current.y += Math.min(60, now - last) * 0.00042
        last = now
        draw()
      }
      frame = requestAnimationFrame(animate)
    }
    function move(e: PointerEvent) {
      if (!el.hasPointerCapture(e.pointerId)) return
      pose.current.y += e.movementX * 0.012
      pose.current.x -= e.movementY * 0.012
      draw()
    }
    const observer = new ResizeObserver(resize),
      colors = new MutationObserver(theme)
    observer.observe(el)
    colors.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    el.addEventListener('pointermove', move)
    theme()
    resize()
    if (auto) frame = requestAnimationFrame(animate)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      colors.disconnect()
      el.removeEventListener('pointermove', move)
    }
  }, [model, auto, labels])
  return (
    <div className="lab-grid">
      <div className="lab-visual">
        <canvas
          ref={ref}
          aria-label={model.name + ' 三维球棍模型'}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            rotate(false)
          }}
        />
        <div className="lab-results">
          <div className="row">
            <b>{model.shape}</b>
            {angle && (
              <span>
                {index === 7 ? '' : '键角 '}
                {model.angle}
              </span>
            )}
            {hybrid && (
              <span className="badge blue">
                {model.hybrid}
                {index === 7 ? '' : ' 杂化'}
              </span>
            )}
          </div>
          {note && <p className="mt-2">{model.note}</p>}
        </div>
      </div>
      <aside className="lab-controls">
        <select
          className="field"
          aria-label="分子与晶胞"
          value={index}
          onChange={(e) => {
            pose.current = { x: -0.36, y: 0.45 }
            choose(+e.target.value)
          }}
        >
          {models.map((m, i) => (
            <option key={m.name} value={i}>
              {m.name}
            </option>
          ))}
        </select>
        {(
          [
            ['自动旋转', auto, rotate],
            ['原子标签', labels, label],
            ['键角', angle, angles],
            ['杂化方式', hybrid, orbitals],
            ['极性与孤电子对', note, notes],
          ] as const
        ).map(([s, value, set]) => (
          <label key={s}>
            <input type="checkbox" checked={value} onChange={() => set(!value)} />
            {s}
          </label>
        ))}
        <p className="lab-hint">按住模型向任意方向拖动，观察空间构型。拖动时自动暂停旋转。</p>
      </aside>
    </div>
  )
}
