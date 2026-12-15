import { useLayoutEffect, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'

export function Slider({
  name,
  value,
  min,
  max,
  step = 0.1,
  unit = '',
  change,
}: {
  name: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  change: (v: number) => void
}) {
  return (
    <label className="lab-slider">
      <span>{name}</span>
      <output>
        {Number(value.toFixed(3))} {unit}
      </output>
      <input
        type="range"
        aria-label={name}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  )
}
export function Tabs({
  names,
  index,
  select,
}: {
  names: string[]
  index: number
  select: (i: number) => void
}) {
  return (
    <div className="lab-tabs">
      {names.map((s, i) => (
        <button key={s} aria-pressed={i === index} onClick={() => select(i)}>
          {s}
        </button>
      ))}
    </div>
  )
}

export function useClock(end = Infinity, initial = true) {
  const [time, set] = useState(0),
    [running, run] = useState(initial),
    [slow, slowDown] = useState(false)
  const active = running && time < end
  useLayoutEffect(() => {
    if (!active) return
    let frame = 0,
      previous = performance.now()
    function step(now: number) {
      const dt = Math.max(0, Math.min(0.05, (now - previous) / 1000)) * (slow ? 0.25 : 1)
      previous = now
      set((t) => Math.min(end, t + dt))
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [active, slow, end])
  function reset() {
    set(0)
  }
  return {
    time: Math.min(time, end),
    reset,
    controls: (
      <div className="row playback">
        <button
          className="btn primary"
          onClick={() => {
            if (time >= end) reset()
            run(!active)
          }}
        >
          {active ? <Pause /> : <Play />}
          {active ? '暂停' : time >= end ? '重播' : '播放'}
        </button>
        <button className="btn" aria-pressed={slow} onClick={() => slowDown(!slow)}>
          慢放 ×0.25
        </button>
        <button
          className="btn"
          onClick={() => {
            run(false)
            reset()
          }}
        >
          <RotateCcw />
          重置
        </button>
        <output className="muted ml-auto">{Math.min(time, end).toFixed(2)} s</output>
      </div>
    ),
  }
}
export const fmt = (v: number) => (Number.isFinite(v) ? String(Number(v.toFixed(3))) : '未定义')
