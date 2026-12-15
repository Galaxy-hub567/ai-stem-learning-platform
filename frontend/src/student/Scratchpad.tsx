import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Eraser, Trash2, Undo2, X } from 'lucide-react'
const inks = ['ink', 'blue', 'rose'] as const
type Tool = (typeof inks)[number] | 'eraser'
type Point = [number, number]
type Stroke = { tool: Tool; points: Point[] }

export default function Scratchpad({ open, close }: { open: boolean; close: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const history = useRef<Stroke[]>([])
  const pointer = useRef<number>()
  const [tool, choose] = useState<Tool>('ink')
  const [count, update] = useState(0)
  function draw(stroke: Stroke, from = 0) {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const erase = stroke.tool === 'eraser'
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
    ctx.strokeStyle = erase
      ? '#000'
      : getComputedStyle(el)
          .getPropertyValue('--' + stroke.tool)
          .trim()
    ctx.lineWidth = (erase ? 24 : 2.4) * devicePixelRatio
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.beginPath()
    const points = stroke.points
    ctx.moveTo(points[from][0] * el.width, points[from][1] * el.height)
    for (let i = from; i < points.length; i++)
      ctx.lineTo(points[i][0] * el.width + 0.01, points[i][1] * el.height)
    ctx.stroke()
  }
  function repaint() {
    const el = canvas.current
    if (!el || !el.clientWidth) return
    el.width = Math.round(el.clientWidth * devicePixelRatio)
    el.height = Math.round(el.clientHeight * devicePixelRatio)
    history.current.forEach((s) => draw(s))
  }
  useLayoutEffect(() => {
    if (!open) return
    const resize = new ResizeObserver(repaint)
    resize.observe(canvas.current!)
    const theme = new MutationObserver(repaint)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    repaint()
    return () => {
      pointer.current = undefined
      resize.disconnect()
      theme.disconnect()
    }
  }, [open])
  function extend(e: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current !== e.pointerId) return
    const box = e.currentTarget.getBoundingClientRect()
    const line = history.current.at(-1)
    if (!line) return
    line.points.push([(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height])
    draw(line, Math.max(0, line.points.length - 2))
  }
  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current !== undefined || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointer.current = e.pointerId
    history.current.push({ tool, points: [] })
    update(history.current.length)
    extend(e)
  }
  function finish(e: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current === e.pointerId) pointer.current = undefined
  }
  function remove(all = false) {
    pointer.current = undefined
    if (all) history.current = []
    else history.current.pop()
    update(history.current.length)
    repaint()
  }
  if (!open) return null
  return (
    <aside className="scratch" aria-label="演算草稿板">
      <div className="row justify-between">
        <h2>演算草稿板</h2>
        <button className="icon-btn" onClick={close} aria-label="收起草稿板">
          <X />
        </button>
      </div>
      <div className="row !gap-1">
        {inks.map((c, i) => (
          <button
            className="icon-btn"
            aria-label={['墨色笔', '蓝色笔', '红色笔'][i]}
            aria-pressed={tool === c}
            key={c}
            onClick={() => choose(c)}
          >
            <i style={{ background: 'var(--' + c + ')' }} />
          </button>
        ))}
        <button
          className="icon-btn"
          aria-label="橡皮擦"
          title="橡皮擦"
          aria-pressed={tool === 'eraser'}
          onClick={() => choose('eraser')}
        >
          <Eraser />
        </button>
        <button
          className="icon-btn"
          disabled={!count}
          title="撤销"
          aria-label="撤销"
          onClick={() => remove()}
        >
          <Undo2 />
        </button>
        <button className="btn ghost ml-auto" disabled={!count} onClick={() => remove(true)}>
          <Trash2 />
          清空
        </button>
      </div>
      <canvas
        ref={canvas}
        aria-label="草稿纸"
        onPointerDown={start}
        onPointerMove={extend}
        onPointerUp={finish}
        onLostPointerCapture={finish}
        onPointerCancel={finish}
      />
      <small className="muted">草稿仅在本次答题期间保留，不随试卷提交。</small>
    </aside>
  )
}
