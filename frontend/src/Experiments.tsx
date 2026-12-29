import { useId, useMemo } from 'react'
import { approachEquilibrium, equilibriumSketch } from './equilibriumSketch'

/* ============================================================================
   Interactive High-School STEM Specimen Stage (Pure SVG + React State)
   Zero third-party chart/KaTeX imports; keeps entry JS bundle lean.
   ============================================================================ */

export function MathDerivativeSpecimen({
  paramA,
  onChangeA,
}: {
  paramA: number
  onChangeA: (next: number) => void
}) {
  const sliderId = useId()
  const W = 520
  const H = 224
  const padL = 42
  const padR = 20
  const padT = 18
  const padB = 30
  const xMin = -2.4
  const xMax = 2.4
  const yMin = -4.6
  const yMax = 6.6

  const toX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * (W - padL - padR)
  const toY = (y: number) => padT + ((yMax - y) / (yMax - yMin)) * (H - padT - padB)

  const curvePath = useMemo(() => {
    const pts: string[] = []
    const steps = 96
    for (let i = 0; i <= steps; i += 1) {
      const x = xMin + ((xMax - xMin) * i) / steps
      const y = x * x * x - 3 * paramA * x + 1
      const clampedY = Math.max(yMin - 0.8, Math.min(yMax + 0.8, y))
      pts.push(`${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toY(clampedY).toFixed(1)}`)
    }
    return pts.join(' ')
  }, [paramA])

  const r = Math.sqrt(paramA)
  const hasExtrema = paramA > 0.01
  const maxY = 1 + 2 * paramA * r
  const minY = 1 - 2 * paramA * r

  const xAxisY = toY(0)
  const yAxisX = toX(0)
  const presets = [
    { value: 0, label: 'a = 0（无极值）' },
    { value: 1, label: 'a = 1.0（标准）' },
    { value: 1.6, label: 'a = 1.6（拉开）' },
  ]

  return (
    <div className="orrery-specimen__body">
      <div className="orrery-specimen__formula-bar">
        <div className="orrery-specimen__equation" aria-label="函数与导数表达式">
          <span>
            <i>f</i>(<i>x</i>) = <i>x</i>³ − {paramA === 0 ? '0' : `${(3 * paramA).toFixed(1)}x`} + 1
          </span>
          <span className="orrery-specimen__eq-sep" aria-hidden="true">·</span>
          <span className="orrery-specimen__eq-sub">
            <i>f</i>′(<i>x</i>) = 3(<i>x</i>² − {paramA.toFixed(1)})
          </span>
        </div>
        <span className="orrery-specimen__badge is-math">
          {hasExtrema ? `两驻点 x = ±${r.toFixed(2)}` : 'f′(x) ≥ 0 恒增'}
        </span>
      </div>

      <div className="orrery-specimen__canvas">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="orrery-specimen__svg"
          role="img"
          aria-label={`三次函数 f(x) = x³ − ${(3 * paramA).toFixed(1)}x + 1 图像，当前参数 a 为 ${paramA.toFixed(1)}`}
        >
          {/* Decreasing interval subtle wash when a > 0 */}
          {hasExtrema && (
            <rect
              x={toX(-r)}
              y={padT}
              width={toX(r) - toX(-r)}
              height={H - padT - padB}
              className="orrery-svg-wash-vermilion"
            />
          )}

          {/* Subtle archival grid */}
          {[-2, -1, 1, 2].map((gx) => (
            <line
              key={`gx-${gx}`}
              x1={toX(gx)}
              y1={padT}
              x2={toX(gx)}
              y2={H - padB}
              className="orrery-svg-grid"
            />
          ))}
          {[-2, 2, 4].map((gy) => (
            <line
              key={`gy-${gy}`}
              x1={padL}
              y1={toY(gy)}
              x2={W - padR}
              y2={toY(gy)}
              className="orrery-svg-grid"
            />
          ))}

          {/* Axes */}
          <line x1={padL} y1={xAxisY} x2={W - padR} y2={xAxisY} className="orrery-svg-axis" />
          <line x1={yAxisX} y1={padT} x2={yAxisX} y2={H - padB} className="orrery-svg-axis" />

          {/* Axis ticks */}
          {[-2, -1, 1, 2].map((tx) => (
            <text
              key={`tx-${tx}`}
              x={toX(tx)}
              y={H - 10}
              textAnchor="middle"
              className="orrery-svg-tick"
            >
              {tx}
            </text>
          ))}
          <text x={W - padR + 2} y={xAxisY + 4} className="orrery-svg-axis-label">
            x
          </text>
          <text x={yAxisX + 6} y={padT + 9} className="orrery-svg-axis-label">
            y
          </text>

          {/* Clip curve cleanly inside plot frame */}
          <defs>
            <clipPath id="welcome-math-clip">
              <rect x={padL} y={padT} width={W - padL - padR} height={H - padT - padB} />
            </clipPath>
          </defs>

          <path d={curvePath} clipPath="url(#welcome-math-clip)" className="orrery-svg-curve-math" />

          {/* Extrema markers & horizontal tangent lines */}
          {hasExtrema ? (
            <>
              <line
                x1={toX(-r)}
                y1={toY(maxY)}
                x2={toX(-r)}
                y2={xAxisY}
                className="orrery-svg-guide"
              />
              <line
                x1={toX(-r) - 22}
                y1={toY(maxY)}
                x2={toX(-r) + 22}
                y2={toY(maxY)}
                className="orrery-svg-tangent"
              />
              <circle cx={toX(-r)} cy={toY(maxY)} r={5} className="orrery-svg-dot-accent" />
              <text
                x={Math.max(padL + 4, toX(-r) - 8)}
                y={Math.max(padT + 13, toY(maxY) - 10)}
                textAnchor="end"
                className="orrery-svg-callout"
              >
                极大 {maxY.toFixed(1)}
              </text>

              <line
                x1={toX(r)}
                y1={toY(minY)}
                x2={toX(r)}
                y2={xAxisY}
                className="orrery-svg-guide"
              />
              <line
                x1={toX(r) - 22}
                y1={toY(minY)}
                x2={toX(r) + 22}
                y2={toY(minY)}
                className="orrery-svg-tangent"
              />
              <circle cx={toX(r)} cy={toY(minY)} r={5} className="orrery-svg-dot-math" />
              <text
                x={Math.min(W - padR - 4, toX(r) + 8)}
                y={Math.min(H - padB - 6, toY(minY) + 16)}
                textAnchor="start"
                className="orrery-svg-callout"
              >
                极小 {minY.toFixed(1)}
              </text>

              <text
                x={yAxisX}
                y={H - padB - 9}
                textAnchor="middle"
                className="orrery-svg-zone-label"
              >
                递减区间 (−{r.toFixed(2)}, {r.toFixed(2)})
              </text>
            </>
          ) : (
            <>
              <line
                x1={toX(0) - 28}
                y1={toY(1)}
                x2={toX(0) + 28}
                y2={toY(1)}
                className="orrery-svg-tangent"
              />
              <circle cx={toX(0)} cy={toY(1)} r={5} className="orrery-svg-dot-accent" />
              <text x={toX(0) + 10} y={toY(1) - 8} className="orrery-svg-callout">
                拐点 (0, 1) · 切线斜率为 0
              </text>
            </>
          )}
        </svg>
      </div>

      <div className="orrery-specimen__control">
        <div className="orrery-specimen__control-head">
          <label htmlFor={sliderId} className="orrery-specimen__control-label">
            调节参数 <i>a</i>（观察驻点分裂与极值变化）
          </label>
          <span className="orrery-specimen__control-val">a = {paramA.toFixed(1)}</span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={0}
          max={1.8}
          step={0.1}
          value={paramA}
          onChange={(e) => onChangeA(Number(e.target.value))}
          className="orrery-specimen__range is-math"
          aria-valuetext={`参数 a 等于 ${paramA.toFixed(1)}`}
        />
        <div className="orrery-specimen__presets" role="group" aria-label="数学参数快捷预设">
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              className={
                'orrery-specimen__preset' + (Math.abs(paramA - p.value) < 0.01 ? ' is-active' : '')
              }
              aria-pressed={Math.abs(paramA - p.value) < 0.01}
              onClick={() => onChangeA(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <ol className="orrery-specimen__steps">
        <li>
          <span className="orrery-specimen__step-tag">拆解</span>
          <span>
            求导得 <i>f</i>′(<i>x</i>) = 3(<i>x</i>² − <i>a</i>)，按 <i>a</i> ≤ 0 与 <i>a</i> &gt; 0 分类讨论零点。
          </span>
        </li>
        <li>
          <span className="orrery-specimen__step-tag">结论</span>
          <span>
            {hasExtrema
              ? `在 (−${r.toFixed(2)}, ${r.toFixed(2)}) 内单调递减，极大值 ${maxY.toFixed(2)}，极小值 ${minY.toFixed(2)}。`
              : '此时 f′(x) = 3x² ≥ 0 恒成立，函数在 R 上单调递增，驻点 x = 0 并非极值点。'}
          </span>
        </li>
      </ol>
    </div>
  )
}

export function PhysicsProjectileSpecimen({
  angleDeg,
  onChangeAngle,
}: {
  angleDeg: number
  onChangeAngle: (next: number) => void
}) {
  const sliderId = useId()
  const W = 520
  const H = 224
  const padL = 42
  const padR = 24
  const padT = 18
  const padB = 30
  const v0 = 20
  const g = 10
  const xMax = 44
  const yMax = 21

  const toX = (x: number) => padL + (x / xMax) * (W - padL - padR)
  const toY = (y: number) => H - padB - (y / yMax) * (H - padT - padB)

  const rad = (angleDeg * Math.PI) / 180
  const vx = v0 * Math.cos(rad)
  const vy = v0 * Math.sin(rad)
  const flightT = (2 * vy) / g
  const maxH = (vy * vy) / (2 * g)
  const range = (v0 * v0 * Math.sin(2 * rad)) / g

  const buildArc = (deg: number) => {
    const r = (deg * Math.PI) / 180
    const ux = v0 * Math.cos(r)
    const uy = v0 * Math.sin(r)
    const totalT = (2 * uy) / g
    const pts: string[] = []
    for (let i = 0; i <= 64; i += 1) {
      const t = (totalT * i) / 64
      const x = ux * t
      const y = Math.max(0, uy * t - 0.5 * g * t * t)
      pts.push(`${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toY(y).toFixed(1)}`)
    }
    return pts.join(' ')
  }

  const refPath45 = useMemo(() => buildArc(45), [])
  const currentPath = useMemo(() => buildArc(angleDeg), [angleDeg])

  // Vector arrow from origin (scaled for legibility)
  const vecScale = 4.2
  const ox = toX(0)
  const oy = toY(0)
  const vxEndX = ox + vx * vecScale
  const vyEndY = oy - vy * vecScale

  const presets = [
    { value: 30, label: '30°（低平射）' },
    { value: 45, label: '45°（最大射程）' },
    { value: 60, label: '60°（互余同距）' },
  ]

  const isOptimal = angleDeg === 45
  const isComplementaryPair = angleDeg === 30 || angleDeg === 60

  return (
    <div className="orrery-specimen__body">
      <div className="orrery-specimen__formula-bar">
        <div className="orrery-specimen__equation" aria-label="斜抛公式与初速度">
          <span>
            <i>v</i>₀ = 20 m/s
          </span>
          <span className="orrery-specimen__eq-sep" aria-hidden="true">·</span>
          <span className="orrery-specimen__eq-sub">
            <i>v</i>ₓ = {vx.toFixed(1)} · <i>v</i>ᵧ = {vy.toFixed(1)} m/s
          </span>
        </div>
        <span className="orrery-specimen__badge is-physics">
          射程 R = {range.toFixed(1)} m
        </span>
      </div>

      <div className="orrery-specimen__canvas">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="orrery-specimen__svg"
          role="img"
          aria-label={`斜抛运动轨迹图，初速度 20 米每秒，抛射角 ${angleDeg} 度，最大高度 ${maxH.toFixed(1)} 米，水平射程 ${range.toFixed(1)} 米`}
        >
          {/* Reference grid */}
          {[10, 20, 30, 40].map((gx) => (
            <line
              key={`px-${gx}`}
              x1={toX(gx)}
              y1={padT}
              x2={toX(gx)}
              y2={H - padB}
              className="orrery-svg-grid"
            />
          ))}
          {[5, 10, 15].map((gy) => (
            <line
              key={`py-${gy}`}
              x1={padL}
              y1={toY(gy)}
              x2={W - padR}
              y2={toY(gy)}
              className="orrery-svg-grid"
            />
          ))}

          {/* Ground & vertical axis */}
          <line x1={padL} y1={oy} x2={W - padR} y2={oy} className="orrery-svg-axis" />
          <line x1={ox} y1={padT} x2={ox} y2={oy} className="orrery-svg-axis" />

          {[10, 20, 30, 40].map((tx) => (
            <text
              key={`ptx-${tx}`}
              x={toX(tx)}
              y={H - 10}
              textAnchor="middle"
              className="orrery-svg-tick"
            >
              {tx}m
            </text>
          ))}
          {[5, 10, 15].map((ty) => (
            <text
              key={`pty-${ty}`}
              x={padL - 8}
              y={toY(ty) + 3}
              textAnchor="end"
              className="orrery-svg-tick"
            >
              {ty}
            </text>
          ))}

          {/* 45 deg reference envelope */}
          {!isOptimal && <path d={refPath45} className="orrery-svg-ref-curve" />}

          {/* Velocity component guides at origin */}
          <line x1={ox} y1={oy} x2={vxEndX} y2={oy} className="orrery-svg-vec-sub" />
          <line x1={ox} y1={oy} x2={ox} y2={vyEndY} className="orrery-svg-vec-sub" />
          <line x1={ox} y1={oy} x2={vxEndX} y2={vyEndY} className="orrery-svg-vec-main" />

          {/* Main parabola */}
          <path d={currentPath} className="orrery-svg-curve-physics" />

          {/* Apex marker */}
          <line
            x1={toX(range / 2)}
            y1={toY(maxH)}
            x2={toX(range / 2)}
            y2={oy}
            className="orrery-svg-guide"
          />
          <circle cx={toX(range / 2)} cy={toY(maxH)} r={4.5} className="orrery-svg-dot-accent" />
          <text
            x={toX(range / 2)}
            y={Math.max(padT + 11, toY(maxH) - 9)}
            textAnchor="middle"
            className="orrery-svg-callout"
          >
            H = {maxH.toFixed(1)} m
          </text>

          {/* Landing marker */}
          <circle cx={toX(range)} cy={oy} r={4.5} className="orrery-svg-dot-physics" />
          <text
            x={Math.min(W - padR - 4, toX(range) - 10)}
            y={oy - 14}
            textAnchor="end"
            className="orrery-svg-callout"
          >
            落点 {range.toFixed(1)} m
          </text>
        </svg>
      </div>

      <div className="orrery-specimen__control">
        <div className="orrery-specimen__control-head">
          <label htmlFor={sliderId} className="orrery-specimen__control-label">
            调节抛射角 <i>θ</i>（对比虚线 45° 最大射程）
          </label>
          <span className="orrery-specimen__control-val">
            θ = {angleDeg}° · t = {flightT.toFixed(2)} s
          </span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={15}
          max={75}
          step={5}
          value={angleDeg}
          onChange={(e) => onChangeAngle(Number(e.target.value))}
          className="orrery-specimen__range is-physics"
          aria-valuetext={`抛射角 ${angleDeg} 度`}
        />
        <div className="orrery-specimen__presets" role="group" aria-label="物理抛射角快捷预设">
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              className={'orrery-specimen__preset' + (angleDeg === p.value ? ' is-active' : '')}
              aria-pressed={angleDeg === p.value}
              onClick={() => onChangeAngle(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <ol className="orrery-specimen__steps">
        <li>
          <span className="orrery-specimen__step-tag">分解</span>
          <span>
            同高起落，忽略空气阻力，取 <i>g</i> = 10 m/s²。最大高度 <i>H</i> = <i>v</i>ᵧ²/(2<i>g</i>) = {maxH.toFixed(1)} m。
          </span>
        </li>
        <li>
          <span className="orrery-specimen__step-tag">结论</span>
          <span>
            {isOptimal
              ? 'θ = 45° 时 sin(2θ) = 1，水平射程达到理论最大值 40.0 m（忽略空气阻力）。'
              : isComplementaryPair
                ? `30° 与 60° 互余，sin(2θ) 相等，射程同为 ${range.toFixed(1)} m，最大高度和飞行时间不同。`
                : `当前射程 ${range.toFixed(1)} m；当抛射角趋近 45° 时，水平射程逐渐增大至 40.0 m。`}
          </span>
        </li>
      </ol>
    </div>
  )
}

export function ChemistryEquilibriumSpecimen({
  pressureMpa,
  onChangePressure,
}: {
  pressureMpa: number
  onChangePressure: (next: number) => void
}) {
  const sliderId = useId()
  const W = 520
  const H = 224
  const padL = 44
  const padR = 24
  const padT = 18
  const padB = 30

  const { initial: v0, forward: vFwdJump, reverse: vRevJump, final: vNewEq, direction: shiftDir } =
    equilibriumSketch(pressureMpa)

  const toX = (t: number) => padL + t * (W - padL - padR)
  const toY = (v: number) => H - padB - v * (H - padT - padB)

  const t1 = 0.34
  const t2 = 0.78

  function approachPath(start: number) {
    return Array.from({ length: 25 }, (_, i) => {
      const progress = i / 24
      const x = toX(t1 + (t2 - t1) * progress)
      const y = toY(approachEquilibrium(start, vNewEq, progress))
      return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
    }).join(' ')
  }
  const fwdPath = [
    `M${toX(0).toFixed(1)},${toY(v0).toFixed(1)}`,
    `L${toX(t1).toFixed(1)},${toY(v0).toFixed(1)}`,
    approachPath(vFwdJump),
    `L${toX(1).toFixed(1)},${toY(vNewEq).toFixed(1)}`,
  ].join(' ')

  const revPath = approachPath(vRevJump)

  const presets = [
    { value: 10, label: '10 MPa（减压）' },
    { value: 20, label: '20 MPa（原平衡）' },
    { value: 40, label: '40 MPa（加压）' },
  ]

  return (
    <div className="orrery-specimen__body">
      <div className="orrery-specimen__formula-bar">
        <div className="orrery-specimen__equation" aria-label="合成氨可逆反应式">
          <span>N₂(g) + 3H₂(g) ⇌ 2NH₃(g)</span>
          <span className="orrery-specimen__eq-sep" aria-hidden="true">·</span>
          <span className="orrery-specimen__eq-sub">ΔH &lt; 0</span>
        </div>
        <span className="orrery-specimen__badge is-chemistry">
          {shiftDir === 'forward'
            ? '正向移动 →'
            : shiftDir === 'reverse'
              ? '← 逆向移动'
              : '保持原平衡'}
        </span>
      </div>

      <div className="orrery-specimen__canvas">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="orrery-specimen__svg"
          role="img"
          aria-label={`合成氨反应速率与时间图像，压强 ${pressureMpa} 兆帕，平衡${shiftDir === 'forward' ? '正向移动' : shiftDir === 'reverse' ? '逆向移动' : '不移动'}`}
        >
          {/* Reference grid */}
          {[0.25, 0.5, 0.75].map((gv) => (
            <line
              key={`cv-${gv}`}
              x1={padL}
              y1={toY(gv)}
              x2={W - padR}
              y2={toY(gv)}
              className="orrery-svg-grid"
            />
          ))}

          {/* Axes */}
          <line x1={padL} y1={H - padB} x2={W - padR} y2={H - padB} className="orrery-svg-axis" />
          <line x1={padL} y1={padT} x2={padL} y2={H - padB} className="orrery-svg-axis" />

          <text x={padL - 8} y={padT + 8} textAnchor="end" className="orrery-svg-axis-label">
            v
          </text>
          <text x={W - padR + 2} y={H - padB + 4} className="orrery-svg-axis-label">
            t
          </text>

          {/* t1 and t2 vertical guides */}
          <line x1={toX(t1)} y1={padT} x2={toX(t1)} y2={H - padB} className="orrery-svg-guide" />
          <line x1={toX(t2)} y1={padT} x2={toX(t2)} y2={H - padB} className="orrery-svg-guide" />
          <text x={toX(t1)} y={H - 10} textAnchor="middle" className="orrery-svg-tick">
            {shiftDir === 'none' ? 't₁' : 't₁（变压）'}
          </text>
          <text x={toX(t2)} y={H - 10} textAnchor="middle" className="orrery-svg-tick">
            {shiftDir === 'none' ? 't₂' : 't₂（新平衡）'}
          </text>

          {/* Instantaneous vertical jump connector at t1 */}
          {shiftDir !== 'none' && (
            <line
              x1={toX(t1)}
              y1={toY(v0)}
              x2={toX(t1)}
              y2={toY(vFwdJump)}
              className="orrery-svg-jump"
            />
          )}

          {/* Curves */}
          <path d={revPath} className="orrery-svg-curve-rev" />
          <path d={fwdPath} className="orrery-svg-curve-chem" />

          {/* Initial equilibrium label */}
          <text x={toX(0.16)} y={toY(v0) - 9} textAnchor="middle" className="orrery-svg-callout">
            v(正) = v(逆)
          </text>

          {/* Jump endpoints */}
          <circle cx={toX(t1)} cy={toY(vFwdJump)} r={4.5} className="orrery-svg-dot-chem" />
          {shiftDir !== 'none' && (
            <>
              <circle cx={toX(t1)} cy={toY(vRevJump)} r={4} className="orrery-svg-dot-rev" />
              <text
                x={toX(t1) + 9}
                y={toY(vFwdJump) + (shiftDir === 'forward' ? -7 : 15)}
                className="orrery-svg-callout"
              >
                v′(正)
              </text>
              <text
                x={toX(t1) + 9}
                y={toY(vRevJump) + (shiftDir === 'forward' ? 14 : -7)}
                className="orrery-svg-callout-muted"
              >
                v′(逆)
              </text>
            </>
          )}

          <circle cx={toX(t2)} cy={toY(vNewEq)} r={4.5} className="orrery-svg-dot-accent" />
          <text
            x={toX(0.89)}
            y={toY(vNewEq) - 9}
            textAnchor="middle"
            className="orrery-svg-callout"
          >
            v(正) = v(逆)
          </text>
        </svg>
      </div>

      <div className="orrery-specimen__control">
        <div className="orrery-specimen__control-head">
          <label htmlFor={sliderId} className="orrery-specimen__control-label">
            恒温改变容积（初始压强 20 MPa）
          </label>
          <span className="orrery-specimen__control-val">
            瞬时压强 {pressureMpa} MPa
          </span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={10}
          max={50}
          step={5}
          value={pressureMpa}
          onChange={(e) => onChangePressure(Number(e.target.value))}
          className="orrery-specimen__range is-chemistry"
          aria-valuetext={`体系压强 ${pressureMpa} 兆帕`}
        />
        <div className="orrery-specimen__presets" role="group" aria-label="化学压强快捷预设">
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              className={
                'orrery-specimen__preset' + (pressureMpa === p.value ? ' is-active' : '')
              }
              aria-pressed={pressureMpa === p.value}
              onClick={() => onChangePressure(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <ol className="orrery-specimen__steps">
        <li>
          <span className="orrery-specimen__step-tag">判据</span>
          <span>
            正反应使气体总物质的量减少，压缩有利于生成氨。图中速率仅作定性示意。
          </span>
        </li>
        <li>
          <span className="orrery-specimen__step-tag">结论</span>
          <span>
            {shiftDir === 'forward'
              ? `压强升至 ${pressureMpa} MPa，t₁ 处 v′(正) > v′(逆)，平衡右移，氨气平衡产率提高。`
              : shiftDir === 'reverse'
                ? `压强降至 ${pressureMpa} MPa，t₁ 处 v′(正) < v′(逆)，平衡左移，氨气体积分数降低。`
                : '保持 20 MPa 基准条件不变，正逆反应速率相等，平衡不发生移动。'}
          </span>
        </li>
      </ol>
    </div>
  )
}
