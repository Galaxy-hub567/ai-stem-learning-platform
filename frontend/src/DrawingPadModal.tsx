import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, Eraser, Grid3X3, Minus, PenTool, RotateCcw, Trash2, X } from 'lucide-react'

type ToolKind = 'pen' | 'line' | 'arrow' | 'eraser'

interface Stroke {
  tool: ToolKind
  color: string
  width: number
  points: [number, number][]
}

const COLORS = [
  { name: '墨黑', hex: '#2c2c2a' },
  { name: '松石绿', hex: '#2d6a5b' },
  { name: '赭陶红', hex: '#c96a42' },
  { name: '黄铜金', hex: '#d49a3a' },
]

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  size: number,
) {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - size * Math.cos(angle - Math.PI / 6), y2 - size * Math.sin(angle - Math.PI / 6))
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - size * Math.cos(angle + Math.PI / 6), y2 - size * Math.sin(angle + Math.PI / 6))
  ctx.stroke()
}

export default function DrawingPadModal({
  onClose,
  onAttach,
}: {
  onClose: () => void
  onAttach: (dataUrl: string) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [tool, setTool] = useState<ToolKind>('arrow')
  const [color, setColor] = useState(COLORS[0].hex)
  const [showGrid, setShowGrid] = useState(true)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const draftRef = useRef<Stroke | null>(null)
  const drawingRef = useRef(false)

  function renderAll(list: Stroke[], draft: Stroke | null = null) {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const rect = canvas.getBoundingClientRect()
    const w = Math.max(300, Math.round(rect.width))
    const h = Math.max(240, Math.round(rect.height))
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    // Always paint warm editorial paper background so exported PNG is crisp for Vision LLMs
    ctx.fillStyle = '#FAF9F5'
    ctx.fillRect(0, 0, w, h)

    if (showGrid) {
      ctx.strokeStyle = 'rgba(44, 44, 42, 0.07)'
      ctx.lineWidth = 1
      const step = 28
      ctx.beginPath()
      for (let x = step; x < w; x += step) {
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }
      for (let y = step; y < h; y += step) {
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
      }
      ctx.stroke()
    }

    const all = draft ? [...list, draft] : list
    for (const st of all) {
      if (st.points.length < 2) continue
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = st.tool === 'eraser' ? '#FAF9F5' : st.color
      ctx.lineWidth = st.tool === 'eraser' ? 18 : st.width
      if (st.tool === 'pen' || st.tool === 'eraser') {
        ctx.beginPath()
        ctx.moveTo(st.points[0][0], st.points[0][1])
        for (let i = 1; i < st.points.length; i++) {
          ctx.lineTo(st.points[i][0], st.points[i][1])
        }
        ctx.stroke()
      } else {
        const [x1, y1] = st.points[0]
        const [x2, y2] = st.points[st.points.length - 1]
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
        ctx.stroke()
        if (st.tool === 'arrow' && Math.hypot(x2 - x1, y2 - y1) > 8) {
          drawArrowhead(ctx, x1, y1, x2, y2, 13)
        }
      }
      ctx.restore()
    }
  }

  useEffect(() => {
    renderAll(strokes, null)
    const onResize = () => renderAll(strokes, draftRef.current)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, showGrid])

  function ptFromEvent(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
    const rect = e.currentTarget.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    drawingRef.current = true
    const pt = ptFromEvent(e)
    draftRef.current = {
      tool,
      color,
      width: tool === 'arrow' || tool === 'line' ? 2.6 : 2.4,
      points: [pt, pt],
    }
    renderAll(strokes, draftRef.current)
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current || !draftRef.current) return
    const pt = ptFromEvent(e)
    if (draftRef.current.tool === 'pen' || draftRef.current.tool === 'eraser') {
      draftRef.current.points.push(pt)
    } else {
      draftRef.current.points = [draftRef.current.points[0], pt]
    }
    renderAll(strokes, draftRef.current)
  }

  function onPointerUp() {
    if (!drawingRef.current || !draftRef.current) return
    drawingRef.current = false
    const finished = draftRef.current
    draftRef.current = null
    setStrokes((prev) => [...prev, finished])
  }

  function exportSketch() {
    const canvas = canvasRef.current
    if (!canvas) return
    renderAll(strokes, null)
    const url = canvas.toDataURL('image/png')
    onAttach(url)
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-3xl rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h3 className="m-0 text-base font-semibold" style={{ fontFamily: 'var(--font-serif)' }}>
              手绘受力图 / 几何辅助线草稿板
            </h3>
            <p className="m-0 text-xs muted">
              画出你的受力分析矢量、辅助线或分子结构草图，一键附入讲堂让 Orrery 识图点评
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭草稿板">
            <X size={16} />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-[var(--line)] bg-[var(--surface-2)] flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                ['arrow', '受力箭头', ArrowUpRight],
                ['line', '辅助直线', Minus],
                ['pen', '自由画笔', PenTool],
                ['eraser', '橡皮', Eraser],
              ] as const
            ).map(([k, lbl, Icon]) => (
              <button
                key={k}
                type="button"
                className={'btn text-xs !py-1.5 !px-2.5 ' + (tool === k ? 'primary' : 'ghost')}
                onClick={() => setTool(k)}
              >
                <Icon size={13} />
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                aria-label={c.name}
                title={c.name}
                onClick={() => {
                  setColor(c.hex)
                  if (tool === 'eraser') setTool('pen')
                }}
                className="w-5 h-5 rounded-full border-2 transition-transform"
                style={{
                  background: c.hex,
                  borderColor: color === c.hex && tool !== 'eraser' ? 'var(--primary)' : 'transparent',
                  transform: color === c.hex && tool !== 'eraser' ? 'scale(1.15)' : 'scale(1)',
                }}
              />
            ))}
            <span className="w-px h-4 bg-[var(--line)] mx-1" />
            <button
              type="button"
              className={'icon-btn !w-7 !h-7' + (showGrid ? ' text-[var(--primary)]' : '')}
              onClick={() => setShowGrid((v) => !v)}
              title="切换方格坐标纸"
            >
              <Grid3X3 size={14} />
            </button>
            <button
              type="button"
              className="icon-btn !w-7 !h-7"
              disabled={!strokes.length}
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              title="撤销上一笔"
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              className="icon-btn !w-7 !h-7"
              disabled={!strokes.length}
              onClick={() => setStrokes([])}
              title="清空画板"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        <div className="p-3 bg-[var(--bg)]">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            className="w-full h-[360px] rounded-xl border border-[var(--line)] touch-none cursor-crosshair block"
          />
        </div>

        <div className="px-4 py-3 border-t border-[var(--line)] flex items-center justify-between gap-3">
          <span className="text-xs muted">
            已绘制 {strokes.length} 笔 · 支持鼠标或触控笔直接绘制受力矢量与几何图形
          </span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn ghost text-xs" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn primary text-xs"
              disabled={!strokes.length}
              onClick={exportSketch}
            >
              <Check size={14} />
              附上草图给 Orrery 点评
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
