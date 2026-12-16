import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Eraser, Trash2, Undo2, X } from 'lucide-react'
import { confirmAction, SegmentedControl, TactileButton } from '../design'

const INKS = [
  { id: 'ink', label: '松烟墨', fallback: '#1B1A17' },
  { id: 'indigo', label: '靛蓝笔', fallback: '#23486A' },
  { id: 'vermilion', label: '朱砂笔', fallback: '#B84A32' },
  { id: 'emerald', label: '石绿笔', fallback: '#2B6E57' },
] as const

type InkId = (typeof INKS)[number]['id']
type Tool = InkId | 'eraser'
type StrokeWeight = 'fine' | 'medium'
type Point = [number, number]
type Stroke = { tool: Tool; weight: StrokeWeight; points: Point[] }

const WEIGHT_OPTIONS = [
  { value: 'fine' as const, label: '细' },
  { value: 'medium' as const, label: '中' },
]

export default function Scratchpad({ open, close }: { open: boolean; close: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const history = useRef<Stroke[]>([])
  const pointer = useRef<number>()
  const [tool, choose] = useState<Tool>('ink')
  const [weight, setWeight] = useState<StrokeWeight>('fine')
  const [count, update] = useState(0)

  const resolveInkColor = useCallback((el: HTMLCanvasElement, inkId: InkId): string => {
    const raw = getComputedStyle(el).getPropertyValue('--' + inkId).trim()
    if (raw) return raw
    return INKS.find((item) => item.id === inkId)?.fallback ?? '#1B1A17'
  }, [])

  const draw = useCallback(
    (stroke: Stroke, from = 0) => {
      const el = canvas.current
      const ctx = el?.getContext('2d')
      if (!el || !ctx || !stroke.points.length) return
      const erase = stroke.tool === 'eraser'
      const dpr = window.devicePixelRatio || 1
      ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
      ctx.strokeStyle = erase ? '#000' : resolveInkColor(el, stroke.tool as InkId)
      const baseWidth = erase ? 24 : stroke.weight === 'medium' ? 3.2 : 1.9
      ctx.lineWidth = baseWidth * dpr
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      const points = stroke.points
      ctx.moveTo(points[from][0] * el.width, points[from][1] * el.height)
      for (let i = from; i < points.length; i++) {
        ctx.lineTo(points[i][0] * el.width + 0.01, points[i][1] * el.height)
      }
      ctx.stroke()
    },
    [resolveInkColor],
  )

  const repaint = useCallback(() => {
    const el = canvas.current
    if (!el || !el.clientWidth || !el.clientHeight) return
    const dpr = window.devicePixelRatio || 1
    el.width = Math.round(el.clientWidth * dpr)
    el.height = Math.round(el.clientHeight * dpr)
    history.current.forEach((s) => draw(s))
  }, [draw])

  useLayoutEffect(() => {
    if (!open || !canvas.current) return
    const resize = new ResizeObserver(repaint)
    resize.observe(canvas.current)
    const theme = new MutationObserver(repaint)
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    })
    repaint()
    return () => {
      pointer.current = undefined
      resize.disconnect()
      theme.disconnect()
    }
  }, [open, repaint])

  function extend(e: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current !== e.pointerId) return
    const box = e.currentTarget.getBoundingClientRect()
    const line = history.current.at(-1)
    if (!line || !box.width || !box.height) return
    line.points.push([(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height])
    draw(line, Math.max(0, line.points.length - 2))
  }

  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current !== undefined || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointer.current = e.pointerId
    history.current.push({ tool, weight, points: [] })
    update(history.current.length)
    extend(e)
  }

  function finish(e: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current === e.pointerId) pointer.current = undefined
  }

  function undoStroke() {
    pointer.current = undefined
    history.current.pop()
    update(history.current.length)
    repaint()
  }

  async function clearAll() {
    if (!count) return
    if (count >= 6) {
      const ok = await confirmAction({
        title: '清空当前演算草稿？',
        description: `画布上已有 ${count} 笔演算记录，清空后将无法撤销恢复。`,
        confirmLabel: '确认清空',
        cancelLabel: '保留草稿',
        tone: 'danger',
      })
      if (!ok) return
    }
    pointer.current = undefined
    history.current = []
    update(0)
    repaint()
  }

  if (!open) return null

  return (
    <aside
      className="scratch"
      aria-label="演算草稿板"
      style={{
        background: 'var(--surface)',
        borderColor: 'var(--line-strong)',
        boxShadow: 'var(--shadow-lg)',
      }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] pb-2">
        <div className="flex items-baseline gap-2">
          <span className="orrery-section-num">§</span>
          <h2
            className="m-0 text-[15px] font-semibold tracking-tight text-[var(--ink)]"
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            演算草稿纸
          </h2>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={close}
          aria-label="收起草稿板"
          title="收起草稿板"
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 py-0.5">
        <div className="flex items-center gap-1" role="group" aria-label="墨水颜色">
          {INKS.map((item) => {
            const active = tool === item.id
            return (
              <button
                key={item.id}
                type="button"
                className="icon-btn"
                aria-label={item.label}
                title={item.label}
                aria-pressed={active}
                onClick={() => choose(item.id)}
                style={
                  active
                    ? {
                        outline: '1.5px solid var(--indigo)',
                        background: 'var(--indigo-soft)',
                      }
                    : undefined
                }
              >
                <i
                  style={{
                    background: `var(--${item.id})`,
                    boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--ink) 18%, transparent)',
                  }}
                />
              </button>
            )
          })}
          <button
            type="button"
            className="icon-btn"
            aria-label="橡皮擦"
            title="橡皮擦"
            aria-pressed={tool === 'eraser'}
            onClick={() => choose('eraser')}
          >
            <Eraser size={16} />
          </button>
        </div>

        <span className="h-4 w-px bg-[var(--line)]" aria-hidden="true" />

        <SegmentedControl
          options={WEIGHT_OPTIONS}
          value={weight}
          onChange={setWeight}
          size="xs"
          tone="paper"
          ariaLabel="笔迹粗细"
        />

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            className="icon-btn"
            disabled={!count}
            title="撤销上一笔"
            aria-label="撤销上一笔"
            onClick={undoStroke}
          >
            <Undo2 size={16} />
          </button>
          <TactileButton
            variant="ghost"
            size="xs"
            disabled={!count}
            iconLeft={<Trash2 size={13} />}
            onClick={() => void clearAll()}
          >
            清空
          </TactileButton>
        </div>
      </div>

      <canvas
        ref={canvas}
        aria-label="草稿纸画布"
        onPointerDown={start}
        onPointerMove={extend}
        onPointerUp={finish}
        onLostPointerCapture={finish}
        onPointerCancel={finish}
        style={{
          backgroundColor: 'var(--chart-bg)',
          backgroundImage: 'radial-gradient(var(--chart-grid) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
          border: '1px solid var(--line)',
        }}
      />

      <small className="text-[11.5px] leading-4 text-[var(--muted)]">
        草稿随主题自动重绘，仅在本次作答期间保留，不随试卷提交。
      </small>
    </aside>
  )
}
