import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  Eraser,
  Grid3X3,
  Minus,
  PenTool,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import {
  SegmentedControl,
  SpatialModal,
  TactileButton,
  type SegmentedControlOption,
} from './design'

type ToolKind = 'pen' | 'line' | 'arrow' | 'eraser'
type InkKey = 'ink' | 'indigo' | 'vermilion' | 'emerald' | 'brass'
type StrokeWeight = 'thin' | 'medium' | 'thick'

interface Stroke {
  tool: ToolKind
  colorKey: InkKey
  width: number
  points: [number, number][]
}

const INK_PALETTE: ReadonlyArray<{
  key: InkKey
  name: string
  paper: string
  night: string
}> = [
  { key: 'ink', name: '碳墨', paper: '#1B1A17', night: '#ECE4D4' },
  { key: 'indigo', name: '靛蓝', paper: '#23486A', night: '#6E9EC9' },
  { key: 'vermilion', name: '朱砂', paper: '#B84A32', night: '#E0785E' },
  { key: 'emerald', name: '松绿', paper: '#2B6E57', night: '#5AB895' },
  { key: 'brass', name: '黄铜', paper: '#B67822', night: '#D8A34F' },
]

const INK_MAP: Record<InkKey, { paper: string; night: string }> = {
  ink: { paper: '#1B1A17', night: '#ECE4D4' },
  indigo: { paper: '#23486A', night: '#6E9EC9' },
  vermilion: { paper: '#B84A32', night: '#E0785E' },
  emerald: { paper: '#2B6E57', night: '#5AB895' },
  brass: { paper: '#B67822', night: '#D8A34F' },
}

const WEIGHT_PX: Record<StrokeWeight, number> = {
  thin: 2,
  medium: 2.8,
  thick: 4.4,
}

const TOOL_OPTIONS: ReadonlyArray<SegmentedControlOption<ToolKind>> = [
  { value: 'arrow', label: '受力箭头', icon: <ArrowUpRight size={13} /> },
  { value: 'line', label: '辅助直线', icon: <Minus size={13} /> },
  { value: 'pen', label: '自由画笔', icon: <PenTool size={13} /> },
  { value: 'eraser', label: '橡皮', icon: <Eraser size={13} /> },
]

const WEIGHT_OPTIONS: ReadonlyArray<SegmentedControlOption<StrokeWeight>> = [
  { value: 'thin', label: '细' },
  { value: 'medium', label: '中' },
  { value: 'thick', label: '粗' },
]

function isNightLampTheme(): boolean {
  if (typeof document === 'undefined') return false
  const t = document.documentElement.dataset.theme
  return t === 'night-lamp' || t === 'aurora'
}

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
  ctx.lineTo(
    x2 - size * Math.cos(angle - Math.PI / 6),
    y2 - size * Math.sin(angle - Math.PI / 6),
  )
  ctx.moveTo(x2, y2)
  ctx.lineTo(
    x2 - size * Math.cos(angle + Math.PI / 6),
    y2 - size * Math.sin(angle + Math.PI / 6),
  )
  ctx.stroke()
}

function paintCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  list: Stroke[],
  draft: Stroke | null,
  showGrid: boolean,
  night: boolean,
) {
  const bg = night ? '#181613' : '#FCF9F2'
  const gridColor = night
    ? 'rgba(236, 228, 212, 0.08)'
    : 'rgba(63, 57, 49, 0.085)'

  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  if (showGrid) {
    ctx.strokeStyle = gridColor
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
    const ink = INK_MAP[st.colorKey] ?? INK_MAP.ink
    ctx.strokeStyle = st.tool === 'eraser' ? bg : night ? ink.night : ink.paper
    ctx.lineWidth = st.tool === 'eraser' ? Math.max(16, st.width * 5) : st.width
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
        drawArrowhead(ctx, x1, y1, x2, y2, Math.max(12, st.width * 4.2))
      }
    }
    ctx.restore()
  }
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
  const [colorKey, setColorKey] = useState<InkKey>('ink')
  const [weight, setWeight] = useState<StrokeWeight>('medium')
  const [showGrid, setShowGrid] = useState(true)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [night, setNight] = useState<boolean>(isNightLampTheme)
  const draftRef = useRef<Stroke | null>(null)
  const drawingRef = useRef(false)
  const strokesRef = useRef<Stroke[]>(strokes)
  strokesRef.current = strokes

  const renderAll = useCallback(
    (list: Stroke[], draft: Stroke | null = null) => {
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      const w = Math.max(300, Math.round(rect.width))
      const h = Math.max(240, Math.round(rect.height))
      if (
        canvas.width !== Math.round(w * dpr) ||
        canvas.height !== Math.round(h * dpr)
      ) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paintCanvas(ctx, w, h, list, draft, showGrid, night)
    },
    [night, showGrid],
  )

  useEffect(() => {
    const observer = new MutationObserver(() => setNight(isNightLampTheme()))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    renderAll(strokes, null)
    const canvas = canvasRef.current
    if (!canvas) return
    const handleResize = () => renderAll(strokesRef.current, draftRef.current)
    window.addEventListener('resize', handleResize)
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(handleResize)
      ro.observe(canvas)
    }
    return () => {
      window.removeEventListener('resize', handleResize)
      ro?.disconnect()
    }
  }, [renderAll, strokes])

  // Keyboard undo (Ctrl/Cmd + Z)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (strokesRef.current.length > 0) {
          e.preventDefault()
          setStrokes((prev) => prev.slice(0, -1))
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  function ptFromEvent(
    e: React.PointerEvent<HTMLCanvasElement>,
  ): [number, number] {
    const rect = e.currentTarget.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    drawingRef.current = true
    const pt = ptFromEvent(e)
    draftRef.current = {
      tool,
      colorKey,
      width: WEIGHT_PX[weight],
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
    // Export on crisp light cotton paper regardless of Night Lamp view so Vision LLMs read every stroke clearly
    const rect = canvas.getBoundingClientRect()
    const w = Math.max(300, Math.round(rect.width))
    const h = Math.max(240, Math.round(rect.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const offscreen = document.createElement('canvas')
    offscreen.width = Math.round(w * dpr)
    offscreen.height = Math.round(h * dpr)
    const ctx = offscreen.getContext('2d')
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paintCanvas(ctx, w, h, strokes, null, showGrid, false)
      onAttach(offscreen.toDataURL('image/png'))
    } else {
      renderAll(strokes, null)
      onAttach(canvas.toDataURL('image/png'))
    }
    onClose()
  }

  return (
    <SpatialModal
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      size="xl"
      sectionMarker="§ 手绘草图"
      title="受力图与几何草图板"
      description="绘制受力分析矢量、几何辅助线或分子结构草图，附入讲堂由 Orrery 识图点评"
      bodyClassName="!p-0"
      footer={
        <div className="w-full flex items-center justify-between gap-3 flex-wrap">
          <span className="text-xs text-[var(--muted)] orrery-tabular">
            已绘制 {strokes.length} 笔 · 支持鼠标或触控笔绘制（Ctrl + Z 撤销）
          </span>
          <div className="flex items-center gap-2">
            <TactileButton
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClose}
            >
              取消
            </TactileButton>
            <TactileButton
              type="button"
              variant="primary"
              size="sm"
              disabled={!strokes.length}
              iconLeft={<Check size={14} />}
              onClick={exportSketch}
            >
              附上草图点评
            </TactileButton>
          </div>
        </div>
      }
    >
      {/* Tactile Editorial Toolbar */}
      <div className="px-4 py-2.5 border-b border-[var(--line)] bg-[var(--surface-2)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 flex-wrap">
          <SegmentedControl
            ariaLabel="绘图工具"
            options={TOOL_OPTIONS}
            value={tool}
            onChange={setTool}
            size="xs"
            tone="indigo"
            layoutId="orrery-pad-tool"
          />

          <SegmentedControl
            ariaLabel="笔画粗细"
            options={WEIGHT_OPTIONS}
            value={weight}
            onChange={setWeight}
            size="xs"
            tone="paper"
            layoutId="orrery-pad-weight"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div
            className="flex items-center gap-1.5 px-2 py-1 rounded-md border border-[var(--line)] bg-[var(--surface)]"
            role="radiogroup"
            aria-label="墨水颜色"
          >
            {INK_PALETTE.map((c) => {
              const activeSwatch = colorKey === c.key && tool !== 'eraser'
              const swatchHex = night ? c.night : c.paper
              return (
                <button
                  key={c.key}
                  type="button"
                  role="radio"
                  aria-checked={activeSwatch}
                  aria-label={c.name}
                  title={c.name}
                  onClick={() => {
                    setColorKey(c.key)
                    if (tool === 'eraser') setTool('pen')
                  }}
                  className="w-5 h-5 rounded-full transition-transform cursor-pointer flex items-center justify-center"
                  style={{
                    background: swatchHex,
                    boxShadow: activeSwatch
                      ? '0 0 0 2px var(--surface), 0 0 0 3.5px var(--brass)'
                      : 'inset 0 0 0 1px rgba(128,128,128,0.28)',
                    transform: activeSwatch ? 'scale(1.12)' : 'scale(1)',
                  }}
                />
              )
            })}
          </div>

          <span className="w-px h-4 bg-[var(--line)]" aria-hidden="true" />

          <TactileButton
            variant="ghost"
            size="xs"
            active={showGrid}
            aria-label="切换方格坐标纸"
            title="切换方格坐标纸"
            iconLeft={<Grid3X3 size={14} />}
            onClick={() => setShowGrid((v) => !v)}
          >
            网格
          </TactileButton>
          <TactileButton
            variant="ghost"
            size="xs"
            disabled={!strokes.length}
            aria-label="撤销上一笔"
            title="撤销上一笔 (Ctrl+Z)"
            iconLeft={<RotateCcw size={14} />}
            onClick={() => setStrokes((prev) => prev.slice(0, -1))}
          >
            撤销
          </TactileButton>
          <TactileButton
            variant="ghost"
            size="xs"
            disabled={!strokes.length}
            aria-label="清空画板"
            title="清空画板"
            className={strokes.length ? '!text-[var(--crimson)]' : ''}
            iconLeft={<Trash2 size={14} />}
            onClick={() => setStrokes([])}
          >
            清空
          </TactileButton>
        </div>
      </div>

      {/* Archival Cotton Paper / Night Lamp Canvas Stage */}
      <div className="p-3.5 bg-[var(--bg)]">
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="w-full h-[380px] max-sm:h-[300px] rounded-xl border border-[var(--line-strong)] touch-none cursor-crosshair block shadow-sm"
        />
      </div>
    </SpatialModal>
  )
}
