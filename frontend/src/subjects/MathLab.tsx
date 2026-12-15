import { useEffect, useMemo, useRef, useState } from 'react'
import { MathText } from '../ui'
import { Slider, fmt, Tabs } from './controls'
import { parseCurve, derivative, integral } from './expression'

const presets = ['a sin(bx+c)', 'ax^3+bx^2+cx', 'e^x-ax-1', 'ln(x)-ax']
const labels = ['三角函数', '三次多项式', '指数函数', '对数函数', '自由表达式']
const formulas = ['$f(x)=a\\sin(bx+c)$', '$f(x)=ax^3+bx^2+cx$', '$f(x)=e^x-ax-1$', '$f(x)=\\ln x-ax$']
const initial = { x: 0, y: 0, scale: 1 }
const clamp = (v: number, l: number, h: number) => Math.min(h, Math.max(l, v))
export default function MathLab() {
  const [mode, select] = useState(0)
  return (
    <section className="card lab">
      <Tabs names={['函数与微积分', '椭圆', '双曲线', '抛物线']} index={mode} select={select} />
      <Plot key={mode} mode={mode} />
    </section>
  )
}
function Plot({ mode }: { mode: number }) {
  const [preset, choose] = useState(0),
    [custom, edit] = useState('sin(x)+0.5cos(2x)')
  const [a, setA] = useState(mode === 3 ? 1 : mode ? 3 : 1.5),
    [b, setB] = useState(mode ? 2 : 1),
    [c, setC] = useState(0)
  const [point, move] = useState(0.7),
    [left, setLeft] = useState(0),
    [right, setRight] = useState(3)
  const [diff, toggleDerivative] = useState(true),
    [area, toggleIntegral] = useState(true),
    [tangent, toggleTangent] = useState(true)
  const [view, pan] = useState(initial),
    [size, resize] = useState([680, 390])
  const drag = useRef<{ x: number; y: number; point: boolean }>()
  const svg = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const el = svg.current!
    const observer = new ResizeObserver(() => resize([el.clientWidth, el.clientHeight]))
    observer.observe(el)
    function zoom(e: WheelEvent) {
      e.preventDefault()
      const box = el.getBoundingClientRect(),
        dx = e.clientX - box.left - box.width / 2,
        dy = e.clientY - box.top - box.height / 2
      pan((v) => {
        const scale = clamp(v.scale * Math.exp(-e.deltaY * 0.0015), 0.18, 12),
          ratio = scale / v.scale
        return { scale, x: dx + (v.x - dx) * ratio, y: dy + (v.y - dy) * ratio }
      })
    }
    el.addEventListener('wheel', zoom, { passive: false })
    return () => {
      observer.disconnect()
      el.removeEventListener('wheel', zoom)
    }
  }, [])
  const [w, h] = size,
    unit = Math.max(1, Math.min(w / 11, h / 7) * view.scale)
  const ox = w / 2 + view.x,
    oy = h / 2 + view.y
  const X = (x: number) => ox + x * unit,
    Y = (y: number) => oy - y * unit
  const source = presets[preset] ?? custom
  const { f, error } = useMemo(() => {
    try {
      return { f: parseCurve(source, a, b, c), error: '' }
    } catch (e) {
      return { f: () => NaN, error: (e as Error).message }
    }
  }, [source, a, b, c])
  const slope = derivative(f, point),
    y = f(point),
    offset = y - point * slope
  const ticks = (start: number, end: number) => {
    const step = 2 ** Math.ceil(Math.log2(38 / unit))
    return Array.from(
      { length: Math.ceil((end - start) / step) + 1 },
      (_, i) => (Math.ceil(start / step) + i) * step,
    )
  }
  function path(fn: (x: number) => number, shaded = false) {
    let d = '',
      connected = false,
      prev = 0,
      px = 0
    const min = shaded ? Math.max(0, X(Math.min(left, right))) : 0
    const max = shaded ? Math.min(w, X(Math.max(left, right))) : w
    for (let i = min; i <= max + 1; i += 1.3) {
      const x = Math.min(i, max),
        val = Y(fn((x - ox) / unit))
      if (!Number.isFinite(val) || Math.abs(val) > 1e6 || Math.abs(prev - val) > h * 1.5) {
        if (shaded && connected) d += 'L' + px + ' ' + oy + 'Z'
        connected = false
      }
      prev = val
      if (!Number.isFinite(val) || Math.abs(val) > 1e6) continue
      if (!connected && shaded) d += 'M' + x + ' ' + oy
      d += (connected || shaded ? 'L' : 'M') + x.toFixed(2) + ' ' + val.toFixed(2)
      connected = true
      px = x
    }
    return d + (shaded && connected ? 'L' + px + ' ' + oy + 'Z' : '')
  }
  const focal = Math.sqrt(mode === 1 ? Math.abs(a * a - b * b) : a * a + b * b)
  const fx = mode === 3 ? a : mode === 1 && b > a ? 0 : focal,
    fy = mode === 1 && b > a ? focal : 0
  const px = mode === 1 ? a * Math.cos(point) : mode === 2 ? a * Math.cosh(point) : point ** 2 / (4 * a)
  const py = mode === 1 ? b * Math.sin(point) : mode === 2 ? b * Math.sinh(point) : point
  function dot(x: number, y: number, label: string, color = 'var(--amber)') {
    return (
      <g transform={'translate(' + X(x) + ' ' + Y(y) + ')'}>
        <circle r={5} fill={color} stroke="var(--surface)" strokeWidth={2} />
        <text x={7} y={-9}>
          {label}
        </text>
      </g>
    )
  }
  const eq =
    mode === 1
      ? '$\\frac{x^2}{a^2}+\\frac{y^2}{b^2}=1$'
      : mode === 2
        ? '$\\frac{x^2}{a^2}-\\frac{y^2}{b^2}=1$'
        : '$y^2=4ax$'
  return (
    <div className="lab-grid">
      <div className="lab-visual">
        <svg
          className="plot"
          ref={svg}
          aria-label="交互坐标系"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            const box = e.currentTarget.getBoundingClientRect()
            drag.current = {
              x: e.clientX,
              y: e.clientY,
              point:
                !mode &&
                tangent &&
                Math.hypot(e.clientX - box.left - X(point), e.clientY - box.top - Y(y)) < 20,
            }
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) return
            if (d.point)
              move(clamp((e.clientX - e.currentTarget.getBoundingClientRect().left - ox) / unit, -6.3, 6.3))
            else {
              const dx = e.clientX - d.x,
                dy = e.clientY - d.y
              pan((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
            }
            d.x = e.clientX
            d.y = e.clientY
          }}
          onLostPointerCapture={() => (drag.current = undefined)}
        >
          <g fontSize="11">
            {ticks(-ox / unit, (w - ox) / unit).map((x) => (
              <g key={x}>
                <path d={'M' + X(x) + ' 0v' + h} stroke={x ? 'var(--line)' : 'var(--muted)'} />
                <text x={X(x) + 3} y={clamp(oy + 16, 14, h - 6)}>
                  {x}
                </text>
              </g>
            ))}
            {ticks((oy - h) / unit, oy / unit).map((v) => (
              <g key={v}>
                <path d={'M0 ' + Y(v) + 'h' + w} stroke={v ? 'var(--line)' : 'var(--muted)'} />
                {v !== 0 && (
                  <text x={clamp(ox + 5, 6, w - 36)} y={Y(v) - 4}>
                    {v}
                  </text>
                )}
              </g>
            ))}
          </g>
          {!mode ? (
            <>
              {area && <path d={path(f, true)} fill="var(--blue)" opacity=".18" />}
              {diff && (
                <path
                  d={path((x) => derivative(f, x))}
                  fill="none"
                  stroke="var(--teal)"
                  strokeWidth="2"
                  strokeDasharray="6 4"
                />
              )}
              <path d={path(f)} stroke="var(--blue)" strokeWidth="2.7" fill="none" />
              {tangent && Number.isFinite(slope) && Number.isFinite(y) && (
                <>
                  <path
                    d={path((x) => slope * x + offset)}
                    stroke="var(--amber)"
                    strokeWidth="2"
                    fill="none"
                  />
                  {dot(point, y, 'P')}
                </>
              )}
            </>
          ) : (
            <>
              {mode === 1 ? (
                <ellipse
                  cx={ox}
                  cy={oy}
                  rx={unit * a}
                  ry={unit * b}
                  stroke="var(--blue)"
                  fill="none"
                  strokeWidth={2.5}
                />
              ) : mode === 2 ? (
                [-1, 1].map((k) => (
                  <g key={k}>
                    <path
                      d={path((x) => k * b * Math.sqrt((x / a) ** 2 - 1))}
                      stroke="var(--blue)"
                      fill="none"
                      strokeWidth={2.5}
                    />
                    <path
                      d={path((x) => (k * b * x) / a)}
                      stroke="var(--muted)"
                      fill="none"
                      strokeDasharray="5 5"
                    />
                  </g>
                ))
              ) : (
                <>
                  {[-1, 1].map((k) => (
                    <path
                      key={k}
                      d={path((x) => k * Math.sqrt(4 * a * x))}
                      stroke="var(--blue)"
                      fill="none"
                      strokeWidth={2.5}
                    />
                  ))}
                  <path d={'M' + X(-a) + ' 0v' + h} stroke="var(--muted)" strokeDasharray="5 4" />
                </>
              )}
              <polygon
                points={[
                  [X(px), Y(py)],
                  [X(fx), Y(fy)],
                  [X(-fx), Y(mode === 3 ? py : -fy)],
                ].join(' ')}
                fill="var(--soft)"
                stroke="var(--amber)"
                strokeWidth={1.6}
              />
              {dot(fx, fy, mode === 3 ? 'F' : 'F₂')}
              {dot(-fx, mode === 3 ? py : -fy, mode === 3 ? 'H' : 'F₁')}
              {dot(px, py, 'P', 'var(--blue)')}
            </>
          )}
        </svg>
        <div className="lab-results">
          {!mode ? (
            <>
              <div className="row">
                <b className="text-brand">f(x)</b>
                {diff && <b style={{ color: 'var(--teal)' }}>虚线 f′(x)</b>}
                {tangent && (
                  <span style={{ color: 'var(--amber)' }}>
                    切线 k = {fmt(slope)}　
                    {Number.isFinite(slope)
                      ? 'y = ' + fmt(slope) + 'x ' + (offset < 0 ? '− ' : '+ ') + fmt(Math.abs(offset))
                      : ''}
                  </span>
                )}
              </div>
              {area && (
                <p>
                  定积分 ∫ 从 {left} 到 {right} ≈ <b>{fmt(integral(f, left, right))}</b>
                  　阴影表示积分区间，横轴下方取负。
                </p>
              )}
            </>
          ) : (
            <>
              <MathText text={eq} />
              　P ({fmt(px)}, {fmt(py)})　
              {mode === 3
                ? 'PF = PH = ' + fmt(px + a)
                : '焦距 ' + fmt(2 * focal) + '　焦点三角形面积 ' + fmt(Math.abs(fx * py - fy * px))}
            </>
          )}
        </div>
      </div>
      <aside className="lab-controls">
        {!mode && (
          <>
            <select
              className="field"
              aria-label="函数预设"
              value={preset}
              onChange={(e) => {
                const p = +e.target.value
                choose(p)
                setA(p === 0 ? 1.5 : 1)
                setB(p === 1 ? -1 : 1)
                setC(p === 1 ? -2 : 0)
                setLeft(p === 3 ? 0.5 : 0)
                pan(initial)
                move(0.7)
              }}
            >
              {labels.map((t, i) => (
                <option key={t} value={i}>
                  {t}
                </option>
              ))}
            </select>
            {preset === 4 ? (
              <>
                <input
                  aria-label="自由表达式"
                  className="field"
                  maxLength={160}
                  value={custom}
                  onChange={(e) => edit(e.target.value)}
                />
                <p className="lab-hint">
                  {error || '支持 x、a、b、c、pi、e、sin、cos、tan、ln、sqrt、abs 和 ^。'}
                </p>
              </>
            ) : (
              <MathText text={formulas[preset]} />
            )}
          </>
        )}
        <Slider name="a" min={mode ? 0.3 : -5} max={5} value={a} change={setA} />
        {(mode === 1 || mode === 2 || (!mode && ![2, 3].includes(preset))) && (
          <Slider name="b" min={mode ? 0.3 : -5} max={5} value={b} change={setB} />
        )}
        {!mode && ![2, 3].includes(preset) && <Slider name="c" min={-5} max={5} value={c} change={setC} />}
        {!mode && (
          <>
            <label>
              <input type="checkbox" checked={diff} onChange={() => toggleDerivative(!diff)} />
              叠加一阶导数
            </label>
            <label>
              <input type="checkbox" checked={tangent} onChange={() => toggleTangent(!tangent)} />
              动态切线
            </label>
          </>
        )}
        {(!!mode || tangent) && (
          <Slider
            name={mode ? '曲线上动点 P' : '切点 x₀'}
            min={mode === 2 ? -2 : -6.3}
            max={mode === 2 ? 2 : 6.3}
            step={0.01}
            value={point}
            change={move}
          />
        )}
        {!mode && (
          <>
            <label>
              <input type="checkbox" checked={area} onChange={() => toggleIntegral(!area)} />
              定积分阴影
            </label>
            {area && (
              <>
                <Slider name="下限" value={left} min={-5} max={5} change={setLeft} />
                <Slider name="上限" value={right} min={-5} max={5} change={setRight} />
              </>
            )}
          </>
        )}
        <button className="btn" onClick={() => pan(initial)}>
          复位坐标系
        </button>
        <p className="lab-hint">
          滚轮缩放，拖动画布平移。
          {mode ? '调节动点观察焦点距离。' : '拖动 P 改变切点。数值积分适用于连续函数。'}
        </p>
      </aside>
    </div>
  )
}
