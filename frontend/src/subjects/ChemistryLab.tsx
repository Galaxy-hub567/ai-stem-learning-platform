import { useMemo, useState } from 'react'
import Molecule from './Molecule'
import { Tabs, Slider, fmt, useClock } from './controls'
import { MathText } from '../ui'

const blue = 'var(--blue)',
  amber = 'var(--amber)',
  green = 'var(--teal)',
  muted = 'var(--muted)'
function reaction(T: number, P: number, C: number) {
  // Normalized reference equilibrium [NO2] = [N2O4] = 1.
  // An instantaneous compression multiplies both concentrations by P.
  const kf = Math.exp(2200 * (1 / 300 - 1 / T)),
    kr = Math.exp(9040 * (1 / 300 - 1 / T))
  let a = P * C,
    b = P
  const rates = () => [kf * a * a, kr * b]
  const data = [rates()]
  for (let j = 1; j <= 240; j++) {
    for (let k = 0; k < 20; k++) {
      const delta = (kf * a * a - kr * b) / 600
      a -= 2 * delta
      b += delta
    }
    data.push(rates())
  }
  // Solve kf·a² = kr·b, a + 2b = total for the equilibrium endpoint.
  const total = P * (C + 2)
  const equilibrium = (2 * total) / (1 + Math.sqrt(1 + (8 * kf * total) / kr))
  return { data, a: equilibrium, b: (total - equilibrium) / 2 }
}
function Balance() {
  const [t, T] = useState(300),
    [p, P] = useState(1.6),
    [c, C] = useState(1)
  const { data, a, b } = useMemo(() => reaction(t, p, c), [t, p, c])
  const { time, controls, reset } = useClock(10)
  const max = Math.max(1, ...data.flat()) * 1.12
  const Y = (v: number) => 290 - (240 * v) / max
  const direction = data[0][0] - data[0][1]
  const count = Math.max(0, Math.min(data.length, Math.floor((time - 2) * 30) + 1))
  const rate = data[count - 1] || [1, 1]
  return (
    <div className="lab-grid">
      <div className="lab-visual">
        <svg viewBox="0 0 640 350">
          <text x="30" y="30">
            相对速率
          </text>
          <text x="422" y="30" style={{ fill: blue }}>
            ━ 正反应
          </text>
          <text x="524" y="30" style={{ fill: amber }}>
            ┄ 逆反应
          </text>
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}>
              <path d={'M68 ' + (290 - i * 60) + 'H600'} stroke="var(--line)" />
              <text x="59" y={296 - i * 60} textAnchor="end">
                {((max * i) / 4).toFixed(1)}
              </text>
            </g>
          ))}
          <path d="M68 50V290H604M174 50V290" stroke={muted} fill="none" strokeDasharray="5 3" />
          <text x="184" y="66">
            改变条件
          </text>
          {[0, 2, 4, 6, 8, 10].map((n) => (
            <text key={n} x={64 + n * 53} y="315">
              {n}
            </text>
          ))}
          <text x="531" y="340">
            时间 / s
          </text>
          {[0, 1].map((i) => (
            <path
              key={i}
              stroke={i ? amber : blue}
              strokeDasharray={i ? '7 5' : undefined}
              strokeWidth={i ? 3 : 4}
              fill="none"
              d={
                'M68 ' +
                Y(1) +
                'H' +
                (68 + Math.min(time, 2) * 53) +
                data
                  .slice(0, count)
                  .map((d, j) => 'L' + (174 + (424 * j) / 240) + ' ' + Y(d[i]))
                  .join('')
              }
            />
          ))}
        </svg>
        {controls}
        <div className="lab-results">
          <p>
            v正 = {fmt(rate[0])}　v逆 = {fmt(rate[1])}
          </p>
          <b>
            {Math.abs(direction) < 1e-7
              ? '平衡不移动'
              : direction > 0
                ? '正向移动，生成更多 N₂O₄'
                : '逆向移动，生成更多 NO₂'}
          </b>
          　新平衡相对浓度 NO₂ ≈ {fmt(a)}，N₂O₄ ≈ {fmt(b)}
        </div>
      </div>
      <aside className="lab-controls">
        <strong className="lab-wide">2 NO₂ ⇌ N₂O₄　ΔH &lt; 0</strong>
        <Slider
          name="温度 T"
          unit="K"
          min={270}
          max={340}
          step={1}
          value={t}
          change={(v) => {
            T(v)
            reset()
          }}
        />
        <Slider
          name="压强 P / P₀"
          min={0.3}
          max={3}
          value={p}
          change={(v) => {
            P(v)
            reset()
          }}
        />
        <Slider
          name="NO₂ 浓度倍数"
          min={0.3}
          max={3}
          value={c}
          change={(v) => {
            C(v)
            reset()
          }}
        />
        <p className="lab-hint">
          以 300 K 为基准，在第 2 秒瞬间改变条件。压强通过等温压缩或膨胀调节，浓度倍数单独作用于 NO₂。
        </p>
        <MathText text={'$v_+=k_+[\\mathrm{NO_2}]^2$'} />
        <MathText text={'$v_-=k_-[\\mathrm{N_2O_4}]$'} />
        <p className="lab-hint">用归一化速率常数演示勒夏特列原理，升温时逆反应速率常数增幅更大。</p>
      </aside>
    </div>
  )
}
function Cell() {
  const { time, controls } = useClock()
  return (
    <div className="lab-grid">
      <div className="lab-visual">
        <svg viewBox="0 0 640 380">
          <path d="M135 176V50H505V176" stroke={muted} strokeWidth="4" fill="none" />
          <text x="238" y="32">
            电子 e⁻　→　外电路
          </text>
          {[0, 1].map((i) => (
            <g key={i} transform={'translate(' + i * 320 + ' 0)'}>
              <path d="M43 168V330H277V168" fill="none" stroke={muted} strokeWidth="4" />
              <rect x="45" y="211" width="230" height="117" fill={i ? blue : green} opacity=".17" />
              <rect x={i ? 166 : 116} y="126" width="38" height="162" rx="3" fill={i ? amber : muted} />
              <text x={i ? 166 : 49} y="112">
                {i ? 'Cu 正极' : 'Zn 负极'}
              </text>
              <text x="106" y="358">
                {i ? 'CuSO₄' : 'ZnSO₄'}
              </text>
              {Array.from({ length: 5 }, (_, j) => (
                <text
                  key={j}
                  x={i ? 116 + ((time * 11 + 8 * j) % 24) : 158 + ((time * 11 + 7 * j) % 22)}
                  y={235 + j * 18}
                  fontSize="13"
                  style={{ fill: i ? blue : green }}
                >
                  {i ? 'Cu²⁺' : 'Zn²⁺'}
                </text>
              ))}
            </g>
          ))}
          <path
            d="M224 268V154Q224 134 244 134H396Q416 134 416 154V268"
            stroke="var(--surface-2)"
            strokeWidth="36"
            fill="none"
          />
          <path d="M224 268V134H416V268" fill="none" stroke={muted} strokeDasharray="3 6" opacity=".6" />
          <text x="266" y="106">
            KNO₃ 盐桥
          </text>
          {Array.from({ length: 9 }, (_, i) => {
            const d = (time * 81 + i * 58) % 522
            return (
              <circle
                key={i}
                r="6"
                fill={blue}
                cx={135 + Math.max(0, Math.min(370, d - 76))}
                cy={50 + Math.max(0, 76 - d, d - 446)}
              />
            )
          })}
          {[-1, 1].map((sign) => (
            <g key={sign}>
              {[0, 1, 2].map((i) => {
                const d = (time * 41 + i * 78 + (sign > 0 ? 38 : 0)) % 234,
                  x = 320 + sign * Math.min(d, 96),
                  y = 134 + Math.max(0, d - 96)
                return (
                  <g key={i} transform={'translate(' + x + ' ' + y + ')'}>
                    <circle r="16" fill={sign > 0 ? amber : green} />
                    <text textAnchor="middle" y="4" fontSize="12" style={{ fill: 'var(--surface)' }}>
                      {sign > 0 ? 'K⁺' : 'NO₃⁻'}
                    </text>
                  </g>
                )
              })}
            </g>
          ))}
        </svg>
        {controls}
        <div className="lab-results">
          电子经外电路从锌流向铜。盐桥中 NO₃⁻ 移向锌半池，K⁺ 移向铜半池，使两侧溶液保持电中性。
        </div>
      </div>
      <aside className="lab-controls">
        <strong>锌铜原电池</strong>
        <p className="lab-hint">负极氧化，锌片质量减小</p>
        <MathText text={'$\\mathrm{Zn}\\to\\mathrm{Zn}^{2+}+2e^-$'} />
        <p className="lab-hint">正极还原，铜片质量增大</p>
        <MathText text={'$\\mathrm{Cu}^{2+}+2e^-\\to\\mathrm{Cu}$'} />
        <p className="lab-hint">电子只通过外电路，盐桥内由离子传导电流。粒子数量示意迁移方向。</p>
      </aside>
    </div>
  )
}
export default function ChemistryLab() {
  const [index, select] = useState(0)
  return (
    <section className="card lab">
      <Tabs names={['3D 分子与晶胞', '化学平衡', '铜锌原电池']} index={index} select={select} />
      {index === 0 ? <Molecule /> : index === 1 ? <Balance /> : <Cell />}
    </section>
  )
}
