import { useState, type ReactNode } from 'react'
import { Slider, Tabs, useClock, fmt } from './controls'
import { MathText } from '../ui'

const blue = 'var(--blue)',
  amber = 'var(--amber)',
  green = 'var(--teal)',
  pink = 'var(--rose)',
  muted = 'var(--muted)'
function Arrow({
  x,
  y,
  dx,
  dy,
  label,
  color,
}: {
  x: number
  y: number
  dx: number
  dy: number
  label: string
  color: string
}) {
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI
  if (Math.hypot(dx, dy) < 0.01) return null
  return (
    <g>
      <path d={['M', x, y, 'l', dx, dy].join(' ')} stroke={color} strokeWidth="3" />
      <path
        transform={'translate(' + (x + dx) + ' ' + (y + dy) + ') rotate(' + angle + ')'}
        d="M0 0L-11 -5V5Z"
        fill={color}
      />
      <text x={x + dx + (dx < 0 ? -15 : 7)} y={y + dy + 5} style={{ fill: color }}>
        {label}
      </text>
    </g>
  )
}
function Scene({
  children,
  controls,
  results,
  sliders,
}: {
  children: ReactNode
  controls: ReactNode
  results: ReactNode
  sliders: ReactNode
}) {
  return (
    <div className="lab-grid">
      <div className="lab-visual">
        <svg viewBox="0 0 640 360">
          <defs>
            <pattern id="minor" width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M32 0H0V32" stroke="var(--line)" fill="none" />
            </pattern>
          </defs>
          <rect width="640" height="360" fill="url(#minor)" />
          {children}
        </svg>
        {controls}
        <div className="lab-results">{results}</div>
      </div>
      <aside className="lab-controls">{sliders}</aside>
    </div>
  )
}
function Motion({ flight }: { flight: boolean }) {
  const [angle, tilt] = useState(27),
    [u, launch] = useState(flight ? 7 : 1),
    [mu, friction] = useState(0.2),
    [g, gravity] = useState(9.8)
  const rad = (angle * Math.PI) / 180,
    s = Math.sin(rad),
    c = Math.cos(rad)
  const length = 12,
    height = flight ? 8 : length * s,
    acc = g * (s - mu * c),
    normal = g * c
  const finalSq = u * u + 2 * acc * length
  const end = flight
    ? Math.sqrt((2 * height) / g)
    : finalSq < 0
      ? -u / acc
      : u + Math.sqrt(finalSq) > 0
        ? (2 * length) / (u + Math.sqrt(finalSq))
        : 0
  const { time: t, controls, reset } = useClock(end, false)
  const distance = flight ? u * t : u * t + (acc * t * t) / 2
  const v = flight ? Math.hypot(u, g * t) : Math.max(0, u + acc * t)
  const h = Math.max(0, height - (flight ? (g * t * t) / 2 : distance * s))
  const energy = [(v * v) / 2, g * h, flight ? 0 : mu * normal * distance]
  const scale = flight
    ? Math.min(480 / Math.max(1, u * end), 24)
    : Math.min(455 / (length * c), 160 / (length * s))
  const x = 90 + scale * distance * (flight ? 1 : c),
    y = 272 - h * scale
  const force = finalSq < 0 && t === end ? g * s : mu * normal
  function adjust(set: (v: number) => void) {
    return (value: number) => {
      set(value)
      reset()
    }
  }
  return (
    <Scene
      controls={controls}
      sliders={
        <>
          <strong>{flight ? '平抛运动' : '斜面滑块'} · 质量 1 kg</strong>
          {!flight && (
            <Slider name="倾角 θ" unit="°" value={angle} min={5} max={65} step={1} change={adjust(tilt)} />
          )}
          <Slider name="初速度 v₀" unit="m/s" value={u} min={0} max={15} change={adjust(launch)} />
          {!flight && (
            <Slider name="动摩擦因数 μ" value={mu} min={0} max={1} step={0.01} change={adjust(friction)} />
          )}
          <Slider name="重力加速度 g" unit="m/s²" value={g} min={2} max={15} change={adjust(gravity)} />
          <MathText
            className="lab-wide"
            text={flight ? '$x=v_0t,\\ y=gt^2/2$' : '$a=g(\\sin\\theta-\\mu\\cos\\theta)$'}
          />
          <p className="lab-hint">
            {flight ? '从 8 m 高处水平抛出，忽略空气阻力。' : '斜面长 12 m，设最大静摩擦力与滑动摩擦力相等。'}{' '}
            箭头示意方向，调参后从起点重新计算。
          </p>
        </>
      }
      results={
        <>
          <div className="energy">
            {energy.map((e, i) => (
              <div key={i}>
                {['动能 Eₖ', '势能 Eₚ', '生热 Q'][i]}
                <i
                  style={{
                    width: (e / (g * height + (u * u) / 2)) * 100 + '%',
                    background: [blue, green, amber][i],
                  }}
                />
                <b>{e.toFixed(2)} J</b>
              </div>
            ))}
          </div>
          v = {fmt(v)} m/s　{flight ? '水平位移' : '路程'} {fmt(distance)} m　总能量{' '}
          {fmt(g * height + (u * u) / 2)} J{!flight && finalSq < 0 && t >= end && ' · 已静止'}
        </>
      }
    >
      <path d="M40 290H600" stroke={muted} strokeWidth="2" />
      {flight ? (
        <>
          <path
            d={
              'M90 ' +
              (272 - height * scale) +
              ' Q' +
              (90 + (u * end * scale) / 2) +
              ' ' +
              (272 - height * scale) +
              ' ' +
              (90 + u * end * scale) +
              ' 272'
            }
            stroke={blue}
            strokeDasharray="6 4"
            strokeWidth="2"
            fill="none"
          />
          <circle cx={x} cy={y} r="18" fill={blue} />
          <Arrow x={x} y={y} dx={u * 3} dy={g * t * 3} label="v" color={green} />
        </>
      ) : (
        <>
          <g transform={'translate(90 ' + (272 - height * scale) + ') rotate(' + angle + ')'}>
            <rect
              x="-26"
              y="-18"
              width="52"
              height="36"
              rx="5"
              fill="none"
              stroke={muted}
              strokeDasharray="4 4"
            />
            <path d={'M-26 18H' + (length * scale + 26)} stroke={muted} strokeWidth="4" />
            <rect x={distance * scale - 26} y="-18" width="52" height="36" rx="5" fill={blue} />
          </g>
          <Arrow x={x} y={y} dx={s * normal * 5} dy={-c * normal * 5} color={green} label="N" />
          <Arrow
            x={x}
            y={y}
            dx={force ? -c * (31 + force * 3) : 0}
            dy={force ? -s * (31 + force * 3) : 0}
            color={amber}
            label="f"
          />
          <text x="24" y="34">
            θ = {angle}°　 N = {fmt(normal)} N　 f = {fmt(force)} N
          </text>
        </>
      )}
      <Arrow x={x} y={y} dx={0} dy={g * 4.7} color={pink} label="mg" />
    </Scene>
  )
}
function Collision() {
  const [m, setMass1] = useState(2),
    [n, setMass2] = useState(3),
    [u, setVelocity1] = useState(4),
    [v, setVelocity2] = useState(-2),
    [e, setRestitution] = useState(1)
  const p = m * u + n * v,
    hit = u > v ? 6 / (u - v) : Infinity
  const a = (p - e * n * (u - v)) / (m + n),
    b = (p + e * m * (u - v)) / (m + n)
  const end = isFinite(hit) ? hit + 2 : 3
  const { time: t, controls, reset } = useClock(end, false)
  const x = -3 + u * Math.min(t, hit) + a * Math.max(0, t - hit),
    y = 3 + v * Math.min(t, hit) + b * Math.max(0, t - hit)
  const scale = Math.min(40, 230 / Math.max(1, Math.abs(x), Math.abs(y)))
  const after = t >= hit
  return (
    <Scene
      controls={controls}
      sliders={
        <>
          <strong>一维碰撞 · 光滑轨道</strong>
          {(
            [
              ['质量 m₁', m, setMass1],
              ['质量 m₂', n, setMass2],
              ['速度 v₁', u, setVelocity1],
              ['速度 v₂', v, setVelocity2],
              ['恢复系数 e', e, setRestitution],
            ] as const
          ).map(([name, value, set], i) => (
            <Slider
              name={name}
              key={name}
              value={value}
              min={i < 2 ? 0.5 : i === 4 ? 0 : -8}
              max={i === 4 ? 1 : 8}
              step={i === 4 ? 0.05 : 0.5}
              unit={i < 2 ? 'kg' : i < 4 ? 'm/s' : ''}
              change={(val) => {
                set(val)
                reset()
              }}
            />
          ))}
          <p className="lab-hint">
            {e === 1
              ? '完全弹性碰撞，动能守恒。'
              : e === 0
                ? '完全非弹性碰撞，碰后共速。'
                : '非弹性碰撞，部分动能转化为内能。'}
            向右为正方向，视野随运动缩放。
          </p>
        </>
      }
      results={
        <>
          <p>
            碰前　p = {fmt(p)} kg·m/s　Eₖ = {fmt((m * u * u + n * v * v) / 2)} J
          </p>
          {isFinite(hit) ? (
            <p>
              {after ? '碰后' : '预计碰后'}　p = {fmt(m * a + n * b)} kg·m/s　Eₖ ={' '}
              {fmt((m * a * a + n * b * b) / 2)} J
            </p>
          ) : (
            '两车未靠近，请使 v₁ 大于 v₂。'
          )}
        </>
      }
    >
      <text x="26" y="38">
        {after ? '碰撞后' : isFinite(hit) ? '接近中 · ' + fmt(hit) + ' s 时碰撞' : '无碰撞'}　 v₁ ={' '}
        {fmt(after ? a : u)} m/s　 v₂ = {fmt(after ? b : v)} m/s
      </text>
      <path d="M22 230H618" stroke={muted} strokeWidth="3" />
      {[x, y].map((pos, i) => {
        const speed = i ? (after ? b : v) : after ? a : u
        const cx = 320 + pos * scale + (i ? 32 : -32)
        return (
          <g key={i} transform={'translate(' + cx + ' 0)'}>
            <rect x="-32" y="172" width="64" height="46" rx="6" fill={i ? green : blue} />
            <text textAnchor="middle" y="202" style={{ fill: 'var(--surface)' }}>
              {i ? n : m} kg
            </text>
            {[-19, 19].map((n) => (
              <circle key={n} cx={n} cy="220" r="10" fill={muted} />
            ))}
            <Arrow
              x={0}
              y={i ? 116 : 144}
              dx={Math.sign(speed) * Math.min(Math.abs(speed) * 10, 50)}
              dy={0}
              label=""
              color={i ? green : blue}
            />
          </g>
        )
      })}
    </Scene>
  )
}
function Magnet({ rod }: { rod: boolean }) {
  const [B, field] = useState(1.2),
    [v, speed] = useState(4),
    [ratio, change] = useState(1.5),
    [sign, charge] = useState(1)
  const omega = B * ratio,
    r = v / omega,
    period = (2 * Math.PI) / omega
  const { time: t, controls, reset } = useClock(rod ? 10 / v : Infinity, false)
  const angle = t * omega
  const radius = (130 * r) / (r + 1),
    x = 320 + radius * Math.sin(angle),
    y = 180 + sign * radius * Math.cos(angle)
  const bar = 100 + v * t * 44
  const emf = B * v * 2
  return (
    <Scene
      controls={controls}
      sliders={
        <>
          <strong>{rod ? '导体棒切割磁感线' : '带电粒子圆周运动'}</strong>
          <Slider
            name="磁感应强度 B"
            min={0.2}
            max={3}
            value={B}
            unit="T"
            change={(val) => {
              field(val)
              reset()
            }}
          />
          <Slider
            name="速度 v"
            min={0.5}
            max={10}
            value={v}
            unit="m/s"
            change={(val) => {
              speed(val)
              reset()
            }}
          />
          {!rod && (
            <>
              <Slider
                name="比荷 |q|/m"
                unit="C/kg"
                min={0.2}
                max={4}
                value={ratio}
                change={(val) => {
                  change(val)
                  reset()
                }}
              />
              <select
                className="field"
                aria-label="电荷正负"
                value={sign}
                onChange={(e) => {
                  charge(+e.target.value)
                  reset()
                }}
              >
                <option value={1}>正电荷</option>
                <option value={-1}>负电荷</option>
              </select>
            </>
          )}
          <MathText
            text={
              rod ? '$\\mathcal E=BLv,\\ I=\\mathcal E/R$' : '$R=\\frac{mv}{|q|B},\\ T=\\frac{2\\pi m}{|q|B}$'
            }
          />
          <p className="lab-hint">
            磁场垂直纸面向里。
            {rod
              ? '外力维持导体棒匀速右移，棒长 2 m，总电阻 4 Ω。'
              : '初速度向右，洛伦兹力始终指向圆心。轨迹自动缩放。'}
          </p>
        </>
      }
      results={
        rod ? (
          <>
            感应电动势 {fmt(emf)} V　电流 {fmt(emf / 4)} A　安培力 {fmt((B * 2 * emf) / 4)} N，向左
          </>
        ) : (
          <>
            半径 R = {fmt(r)} m　周期 T = {fmt(period)} s　向心加速度 {fmt(v * omega)} m/s²
          </>
        )
      }
    >
      {Array.from({ length: 60 }, (_, i) => (
        <text key={i} x={34 + (i % 10) * 62} y={40 + Math.floor(i / 10) * 57} opacity=".35">
          ×
        </text>
      ))}
      {rod ? (
        <>
          <path d="M570 74H76V286H570" fill="none" stroke={muted} strokeWidth="5" />
          <rect x="65" y="146" width="22" height="68" fill={amber} />
          <text x="26" y="184">
            R
          </text>
          <rect x={bar - 7} y="59" width="14" height="242" rx="5" fill={blue} />
          <Arrow x={bar} y={180} dx={52} dy={0} label="v" color={green} />
          <Arrow x={bar} y={208} dx={0} dy={-72} label="I" color={amber} />
          <Arrow x={bar} y={180} dx={-58} dy={0} label="F" color={pink} />
        </>
      ) : (
        <>
          <circle cx="320" cy="180" r={radius} stroke={muted} strokeDasharray="5 6" fill="none" />
          <circle
            cx="320"
            cy="180"
            r={radius}
            fill="none"
            stroke={blue}
            strokeWidth="3"
            strokeDasharray={Math.min(angle, 2 * Math.PI) * radius + ' 10000'}
            transform={'translate(320 180) scale(1 ' + -sign + ') rotate(-90) translate(-320 -180)'}
          />
          <circle cx={x} cy={y} r="10" fill={blue} />
          <Arrow
            x={x}
            y={y}
            dx={45 * Math.cos(angle)}
            dy={-sign * 45 * Math.sin(angle)}
            label="v"
            color={green}
          />
          <Arrow x={x} y={y} dx={(320 - x) * 0.72} dy={(180 - y) * 0.72} label="F" color={pink} />
        </>
      )}
    </Scene>
  )
}
export default function PhysicsLab() {
  const [tab, choose] = useState(0)
  return (
    <section className="card lab">
      <Tabs
        names={['斜面滑块', '平抛运动', '一维碰撞', '洛伦兹力', '导体棒切割']}
        index={tab}
        select={choose}
      />
      {tab < 2 ? (
        <Motion key={tab} flight={tab === 1} />
      ) : tab === 2 ? (
        <Collision />
      ) : (
        <Magnet key={tab} rod={tab === 4} />
      )}
    </section>
  )
}
