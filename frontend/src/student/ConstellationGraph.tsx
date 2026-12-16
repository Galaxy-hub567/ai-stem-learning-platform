import { useEffect, useRef } from 'react'
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import { select } from 'd3-selection'
import { zoom, zoomIdentity, type ZoomTransform } from 'd3-zoom'
import { plainMathLabel } from '../MathText'

export interface ConstellationNode {
  id: string
  label: string
  statement: string
  subject: 'math' | 'physics' | 'chemistry'
  cluster_id: string
  source_type: string
  chapter_id?: number
  source_ref?: string
  gaokao_weight?: string
  mastery: string
}

export interface ConstellationEdge {
  from: string
  to: string
  chain_id: string
}

export interface ConstellationCluster {
  id: string
  label: string
  subject: 'math' | 'physics' | 'chemistry'
  source_type: string
  members: string[]
}

interface SimNode extends SimulationNodeDatum {
  id: string
  data: ConstellationNode
  anchorX: number
  anchorY: number
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  fromId: string
  toId: string
  chainId: string
}

interface DustStar {
  x: number
  y: number
  r: number
  alpha: number
  speed: number
  phase: number
}

const CLUSTER_HUE: Record<string, [number, number, number]> = {
  math: [245, 196, 81],      // warm gold
  physics: [244, 114, 182],  // nebula rose
  chemistry: [45, 212, 191], // emerald teal
}

export default function ConstellationCanvas({
  nodes,
  edges,
  clusters,
  selectedId,
  searchQuery,
  activeChainId,
  resetSignal,
  onSelect,
}: {
  nodes: ConstellationNode[]
  edges: ConstellationEdge[]
  clusters: ConstellationCluster[]
  selectedId: string | null
  searchQuery: string
  activeChainId: string
  resetSignal: number
  onSelect: (node: ConstellationNode | null) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef({
    width: 900,
    height: 540,
    simNodes: [] as SimNode[],
    simLinks: [] as SimLink[],
    transform: zoomIdentity as ZoomTransform,
    hoveredId: null as string | null,
    selectedId,
    searchQuery,
    activeChainId,
    clusters,
    dirty: true,
  })

  stateRef.current.selectedId = selectedId
  stateRef.current.searchQuery = searchQuery
  stateRef.current.activeChainId = activeChainId
  stateRef.current.clusters = clusters
  stateRef.current.dirty = true

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // Deep-space ambient starfield dust (pure visual backdrop, never fake knowledge nodes)
    const dust: DustStar[] = Array.from({ length: 72 }, (_, i) => ({
      x: ((i * 197.3) % 100) / 100,
      y: ((i * 311.7) % 100) / 100,
      r: 0.6 + (i % 3) * 0.45,
      alpha: 0.12 + (i % 5) * 0.06,
      speed: 0.4 + (i % 4) * 0.25,
      phase: i * 0.85,
    }))

    const syncSize = () => {
      const r = wrap.getBoundingClientRect()
      const w = Math.max(320, Math.floor(r.width))
      const h = Math.max(260, Math.floor(r.height))
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      stateRef.current.width = w
      stateRef.current.height = h
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      stateRef.current.dirty = true
      return { w, h }
    }

    const { w: W, h: H } = syncSize()

    // Assign organic cluster anchors around viewport center
    const clusterAnchors = new Map<string, { x: number; y: number }>()
    const count = Math.max(1, clusters.length)
    clusters.forEach((c, idx) => {
      if (count === 1) {
        clusterAnchors.set(c.id, { x: 0, y: 0 })
      } else {
        const ang = (idx / count) * Math.PI * 2 - Math.PI / 2.6
        const rad = Math.min(W, H) * (count <= 3 ? 0.23 : 0.30)
        clusterAnchors.set(c.id, { x: Math.cos(ang) * rad, y: Math.sin(ang) * rad })
      }
    })

    const simNodes: SimNode[] = nodes.map((n, i) => {
      const anc = clusterAnchors.get(n.cluster_id) || { x: 0, y: 0 }
      const jitter = (i % 7) * 14 - 42
      return {
        id: n.id,
        data: n,
        anchorX: anc.x,
        anchorY: anc.y,
        x: anc.x + Math.cos(i * 1.9) * (34 + Math.abs(jitter)),
        y: anc.y + Math.sin(i * 1.9) * (34 + Math.abs(jitter)),
      }
    })
    const nodeById = new Map(simNodes.map((sn) => [sn.id, sn]))
    const simLinks: SimLink[] = edges
      .filter((e) => nodeById.has(e.from) && nodeById.has(e.to))
      .map((e) => ({ source: e.from, target: e.to, fromId: e.from, toId: e.to, chainId: e.chain_id }))

    stateRef.current.simNodes = simNodes
    stateRef.current.simLinks = simLinks

    const sim = forceSimulation<SimNode>(simNodes)
      .force('link', forceLink<SimNode, SimLink>(simLinks).id((d) => d.id).distance(64).strength(0.58))
      .force('charge', forceManyBody<SimNode>().strength(-110))
      .force('x', forceX<SimNode>((d) => d.anchorX).strength(0.14))
      .force('y', forceY<SimNode>((d) => d.anchorY).strength(0.14))
      .force('collide', forceCollide<SimNode>(22))
      .force('center', forceCenter(0, 0).strength(0.02))

    sim.stop()
    if (simNodes.length > 0) {
      for (let i = 0; i < 140; i++) sim.tick()
      sim.alpha(0.06).restart()
    }
    sim.on('tick', () => {
      stateRef.current.dirty = true
    })

    const sel = select(canvas)
    const zoomBehavior = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.4, 4.2])
      .on('zoom', (ev) => {
        stateRef.current.transform = ev.transform
        stateRef.current.dirty = true
      })

    sel.call(zoomBehavior)
    let initTransform = zoomIdentity.translate(W * 0.5, H * 0.44).scale(1)
    if (simNodes.length > 0) {
      let minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity
      for (const sn of simNodes) {
        const nx = sn.x ?? 0
        const ny = sn.y ?? 0
        if (nx < minX) minX = nx
        if (nx > maxX) maxX = nx
        if (ny < minY) minY = ny
        if (ny > maxY) maxY = ny
      }
      const padX = Math.max(96, W * 0.14)
      const padTop = 64
      const padBottom = Math.min(176, Math.max(128, H * 0.28))
      const spanX = Math.max(180, maxX - minX + 120)
      const spanY = Math.max(140, maxY - minY + 120)
      const availW = Math.max(180, W - padX * 2)
      const availH = Math.max(140, H - padTop - padBottom)
      const fitScale = Math.max(0.52, Math.min(1.02, Math.min(availW / spanX, availH / spanY)))
      const cx = (minX + maxX) * 0.5
      const cy = (minY + maxY) * 0.5
      const targetCenterY = padTop + availH * 0.48
      initTransform = zoomIdentity
        .translate(W * 0.5 - cx * fitScale, targetCenterY - cy * fitScale)
        .scale(fitScale)
    }
    sel.call(zoomBehavior.transform, initTransform)
    stateRef.current.transform = initTransform

    const hitTest = (clientX: number, clientY: number): SimNode | null => {
      const r = canvas.getBoundingClientRect()
      const sx = clientX - r.left
      const sy = clientY - r.top
      const t = stateRef.current.transform
      const wx = (sx - t.x) / t.k
      const wy = (sy - t.y) / t.k
      const pad = 18 / t.k
      let best: SimNode | null = null
      let bestDist = pad * pad
      for (const sn of stateRef.current.simNodes) {
        const dx = (sn.x ?? 0) - wx
        const dy = (sn.y ?? 0) - wy
        const d2 = dx * dx + dy * dy
        if (d2 < bestDist) {
          bestDist = d2
          best = sn
        }
      }
      return best
    }

    const onPointerMove = (e: PointerEvent) => {
      if (stateRef.current.simNodes.length === 0) return
      const hit = hitTest(e.clientX, e.clientY)
      const nextHover = hit?.id ?? null
      if (nextHover !== stateRef.current.hoveredId) {
        stateRef.current.hoveredId = nextHover
        canvas.style.cursor = nextHover ? 'pointer' : 'grab'
        stateRef.current.dirty = true
      }
    }

    const onClick = (e: MouseEvent) => {
      if (stateRef.current.simNodes.length === 0) return
      const hit = hitTest(e.clientX, e.clientY)
      onSelect(hit ? hit.data : null)
    }

    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('click', onClick)

    const ro = new ResizeObserver(() => {
      const prevW = stateRef.current.width
      const prevH = stateRef.current.height
      const { w: nw, h: nh } = syncSize()
      if (prevW > 0 && prevH > 0) {
        const cur = stateRef.current.transform
        const shifted = zoomIdentity.translate(cur.x + (nw - prevW) * 0.5, cur.y + (nh - prevH) * 0.5).scale(cur.k)
        sel.call(zoomBehavior.transform, shifted)
      }
    })
    ro.observe(wrap)

    let raf = 0
    const draw = (now: number) => {
      const isEmpty = stateRef.current.simNodes.length === 0
      if (isEmpty || stateRef.current.dirty) {
        stateRef.current.dirty = false
        const cw = stateRef.current.width
        const ch = stateRef.current.height
        const {
          transform: t,
          simNodes: snodes,
          simLinks: slinks,
          hoveredId,
          selectedId: selId,
          searchQuery: sq,
          activeChainId: chainFilter,
          clusters: cls,
        } = stateRef.current
        const q = sq.trim().toLowerCase()

        ctx.clearRect(0, 0, cw, ch)
        ctx.fillStyle = '#09090b'
        ctx.fillRect(0, 0, cw, ch)

        // Subtle ambient deep-space dust (never pretends to be knowledge nodes)
        const sec = now * 0.001
        for (const d of dust) {
          const twinkle = d.alpha * (0.65 + 0.35 * Math.sin(sec * d.speed + d.phase))
          ctx.fillStyle = `rgba(148, 163, 184, ${twinkle.toFixed(3)})`
          ctx.beginPath()
          ctx.arc(d.x * cw, d.y * ch, d.r, 0, Math.PI * 2)
          ctx.fill()
        }

        if (snodes.length > 0) {
          ctx.save()
          ctx.translate(t.x, t.y)
          ctx.scale(t.k, t.k)

          // 1. Soft radial cluster nebula halos for earned knowledge clusters
          const clusterCenters = new Map<
            string,
            { x: number; y: number; r: number; label: string; rgb: [number, number, number] }
          >()
          for (const cl of cls) {
            const members = cl.members.map((id) => nodeById.get(id)).filter((x): x is SimNode => !!x)
            if (!members.length) continue
            let cx = 0
            let cy = 0
            for (const m of members) {
              cx += m.x ?? 0
              cy += m.y ?? 0
            }
            cx /= members.length
            cy /= members.length
            let maxR = 68
            for (const m of members) {
              const dist = Math.hypot((m.x ?? 0) - cx, (m.y ?? 0) - cy) + 48
              if (dist > maxR) maxR = dist
            }
            const rgb = CLUSTER_HUE[cl.subject] || [129, 140, 248]
            clusterCenters.set(cl.id, { x: cx, y: cy, r: maxR, label: cl.label, rgb })

            const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, maxR * 1.15)
            grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.16)`)
            grad.addColorStop(0.6, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.06)`)
            grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`)
            ctx.fillStyle = grad
            ctx.beginPath()
            ctx.arc(cx, cy, maxR * 1.15, 0, Math.PI * 2)
            ctx.fill()
          }

          // 2. Directed reasoning chain edges (premise -> conclusion)
          for (const l of slinks) {
            const s = l.source as SimNode
            const dst = l.target as SimNode
            if (s.x == null || s.y == null || dst.x == null || dst.y == null) continue
            const isAdj = hoveredId === s.id || hoveredId === dst.id || selId === s.id || selId === dst.id
            const inChain = !chainFilter || l.chainId === chainFilter
            ctx.strokeStyle = isAdj
              ? 'rgba(255,255,255,0.78)'
              : inChain
                ? 'rgba(226,232,240,0.3)'
                : 'rgba(226,232,240,0.06)'
            ctx.lineWidth = (isAdj ? 1.8 : 1.05) / Math.sqrt(t.k)
            ctx.beginPath()
            ctx.moveTo(s.x, s.y)
            ctx.lineTo(dst.x, dst.y)
            ctx.stroke()

            if (inChain) {
              const ang = Math.atan2(dst.y - s.y, dst.x - s.x)
              const mx = s.x + (dst.x - s.x) * 0.72
              const my = s.y + (dst.y - s.y) * 0.72
              const ah = 5 / Math.sqrt(t.k)
              ctx.fillStyle = isAdj ? 'rgba(255,255,255,0.86)' : 'rgba(226,232,240,0.42)'
              ctx.beginPath()
              ctx.moveTo(mx, my)
              ctx.lineTo(mx - ah * Math.cos(ang - 0.45), my - ah * Math.sin(ang - 0.45))
              ctx.lineTo(mx - ah * Math.cos(ang + 0.45), my - ah * Math.sin(ang + 0.45))
              ctx.closePath()
              ctx.fill()
            }
          }

          // Zoom-gated label alpha (or always visible when user has <= 12 earned nodes)
          const nodeLabelAlpha = snodes.length <= 12 ? 0.92 : Math.max(0, Math.min(1, (t.k - 1.1) / 0.55))
          const clusterLabelAlpha = Math.max(0.24, 1 - Math.max(0, (t.k - 1.2) / 0.6))

          // 3. Earned Knowledge Star Nodes
          for (const sn of snodes) {
            if (sn.x == null || sn.y == null) continue
            const isHover = hoveredId === sn.id
            const isSel = selId === sn.id
            const rgb = CLUSTER_HUE[sn.data.subject] || [129, 140, 248]
            const matchesSearch =
              !q ||
              sn.data.label.toLowerCase().includes(q) ||
              sn.data.statement.toLowerCase().includes(q)
            const alpha = q && !matchesSearch ? 0.15 : 1

            const baseR = (isSel ? 6 : isHover ? 5 : 4.2) / Math.sqrt(Math.max(0.6, t.k))

            const halo = ctx.createRadialGradient(sn.x, sn.y, 1, sn.x, sn.y, baseR * (isSel || isHover ? 4.4 : 2.8))
            halo.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${isSel || isHover ? 0.6 : 0.28})`)
            halo.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`)
            ctx.fillStyle = halo
            ctx.beginPath()
            ctx.arc(sn.x, sn.y, baseR * (isSel || isHover ? 4.4 : 2.8), 0, Math.PI * 2)
            ctx.fill()

            ctx.fillStyle = isSel ? '#ffffff' : `rgba(241, 245, 249, ${alpha})`
            ctx.beginPath()
            ctx.arc(sn.x, sn.y, baseR, 0, Math.PI * 2)
            ctx.fill()

            const showLbl = isHover || isSel || (!!q && matchesSearch) || nodeLabelAlpha > 0.05
            if (showLbl) {
              const lblAlpha = isHover || isSel || (!!q && matchesSearch) ? 1 : nodeLabelAlpha * alpha
              ctx.font = `${isSel || isHover ? 600 : 400} ${11.5 / Math.sqrt(t.k)}px Inter, "PingFang SC", sans-serif`
              ctx.textAlign = 'center'
              ctx.fillStyle = `rgba(241, 245, 249, ${lblAlpha})`
              ctx.fillText(plainMathLabel(sn.data.label).slice(0, 16), sn.x, sn.y - baseR - 6 / Math.sqrt(t.k))
            }
          }

          // 4. Cluster Nebula Titles
          for (const cl of clusterCenters.values()) {
            ctx.font = `600 ${13.5 / Math.sqrt(Math.max(0.7, t.k))}px Inter, "PingFang SC", sans-serif`
            ctx.textAlign = 'center'
            ctx.fillStyle = `rgba(${cl.rgb[0]}, ${cl.rgb[1]}, ${cl.rgb[2]}, ${clusterLabelAlpha})`
            ctx.fillText(plainMathLabel(cl.label).slice(0, 20), cl.x, cl.y + cl.r * 0.56)
          }

          ctx.restore()
        }
      }
      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      sim.stop()
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('click', onClick)
      sel.on('.zoom', null)
    }
  }, [nodes, edges, clusters, resetSignal, onSelect])

  return (
    <div ref={wrapRef} className="constellation-canvas-wrap">
      <canvas
        ref={canvasRef}
        className="constellation-canvas"
        aria-label="个人知识星图（由学习与萃取自动生成）"
      />
    </div>
  )
}
