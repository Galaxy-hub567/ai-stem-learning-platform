import { useEffect, useRef } from 'react'
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'
import { select } from 'd3-selection'
import { zoom, zoomIdentity, type ZoomTransform } from 'd3-zoom'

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
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef({
    simNodes: [] as SimNode[],
    simLinks: [] as SimLink[],
    transform: zoomIdentity as ZoomTransform,
    hoveredId: null as string | null,
    selectedId,
    searchQuery,
    activeChainId,
    clusters,
    dirty: true,
    dragging: null as SimNode | null,
  })

  stateRef.current.selectedId = selectedId
  stateRef.current.searchQuery = searchQuery
  stateRef.current.activeChainId = activeChainId
  stateRef.current.clusters = clusters
  stateRef.current.dirty = true

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const rect = canvas.parentElement?.getBoundingClientRect()
    const W = Math.max(480, rect?.width || 900)
    const H = Math.max(400, rect?.height || 620)

    // Assign organic cluster anchors around viewport center
    const clusterAnchors = new Map<string, { x: number; y: number }>()
    const count = Math.max(1, clusters.length)
    clusters.forEach((c, idx) => {
      if (count === 1) {
        clusterAnchors.set(c.id, { x: 0, y: 0 })
      } else {
        const ang = (idx / count) * Math.PI * 2 - Math.PI / 2.6
        const rad = Math.min(W, H) * (count <= 3 ? 0.25 : 0.32)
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
        x: anc.x + Math.cos(i * 1.9) * (35 + Math.abs(jitter)),
        y: anc.y + Math.sin(i * 1.9) * (35 + Math.abs(jitter)),
      }
    })
    const nodeById = new Map(simNodes.map((sn) => [sn.id, sn]))
    const simLinks: SimLink[] = edges
      .filter((e) => nodeById.has(e.from) && nodeById.has(e.to))
      .map((e) => ({ source: e.from, target: e.to, fromId: e.from, toId: e.to, chainId: e.chain_id }))

    stateRef.current.simNodes = simNodes
    stateRef.current.simLinks = simLinks

    const sim = forceSimulation<SimNode>(simNodes)
      .force('link', forceLink<SimNode, SimLink>(simLinks).id((d) => d.id).distance(56).strength(0.55))
      .force('charge', forceManyBody<SimNode>().strength(-92))
      .force('x', forceX<SimNode>((d) => d.anchorX).strength(0.14))
      .force('y', forceY<SimNode>((d) => d.anchorY).strength(0.14))
      .force('collide', forceCollide<SimNode>(18))
      .force('center', forceCenter(0, 0).strength(0.02))

    // Pre-settle physics cleanly so the graph opens calm instead of exploding
    sim.stop()
    for (let i = 0; i < 140; i++) sim.tick()
    sim.alpha(0.08).restart()
    sim.on('tick', () => {
      stateRef.current.dirty = true
    })

    // Setup d3-zoom camera centered in canvas
    const sel = select(canvas)
    const zoomBehavior = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.38, 4.2])
      .on('zoom', (ev) => {
        stateRef.current.transform = ev.transform
        stateRef.current.dirty = true
      })

    sel.call(zoomBehavior)
    const initTransform = zoomIdentity.translate(W * 0.5, H * 0.46).scale(1)
    sel.call(zoomBehavior.transform, initTransform)
    stateRef.current.transform = initTransform

    const hitTest = (clientX: number, clientY: number): SimNode | null => {
      const r = canvas.getBoundingClientRect()
      const sx = clientX - r.left
      const sy = clientY - r.top
      const t = stateRef.current.transform
      const wx = (sx - t.x) / t.k
      const wy = (sy - t.y) / t.k
      const pad = 16 / t.k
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
      const hit = hitTest(e.clientX, e.clientY)
      const nextHover = hit?.id ?? null
      if (nextHover !== stateRef.current.hoveredId) {
        stateRef.current.hoveredId = nextHover
        canvas.style.cursor = nextHover ? 'pointer' : 'grab'
        stateRef.current.dirty = true
      }
    }

    const onClick = (e: MouseEvent) => {
      const hit = hitTest(e.clientX, e.clientY)
      onSelect(hit ? hit.data : null)
    }

    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('click', onClick)

    let raf = 0
    const resize = () => {
      const r = canvas.parentElement?.getBoundingClientRect()
      const w = Math.max(480, r?.width || 900)
      const h = Math.max(400, r?.height || 620)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      stateRef.current.dirty = true
    }
    resize()
    window.addEventListener('resize', resize)

    const draw = () => {
      if (stateRef.current.dirty) {
        stateRef.current.dirty = false
        const r = canvas.getBoundingClientRect()
        const cw = r.width || 900
        const ch = r.height || 620
        const { transform: t, simNodes: snodes, simLinks: slinks, hoveredId, selectedId: selId, searchQuery: sq, activeChainId: chainFilter, clusters: cls } = stateRef.current
        const q = sq.trim().toLowerCase()

        // Pure obsidian canvas background (matches LearnHarness)
        ctx.fillStyle = '#09090b'
        ctx.fillRect(0, 0, cw, ch)

        ctx.save()
        ctx.translate(t.x, t.y)
        ctx.scale(t.k, t.k)

        // 1. Soft radial cluster nebula halos (LearnHarness hull/cluster feel)
        const clusterCenters = new Map<string, { x: number; y: number; r: number; label: string; rgb: [number, number, number]; isPersonal: boolean }>()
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
          let maxR = 64
          for (const m of members) {
            const dist = Math.hypot((m.x ?? 0) - cx, (m.y ?? 0) - cy) + 48
            if (dist > maxR) maxR = dist
          }
          const rgb = cl.source_type !== 'curriculum' ? [129, 140, 248] as [number, number, number] : (CLUSTER_HUE[cl.subject] || [56, 189, 248])
          clusterCenters.set(cl.id, { x: cx, y: cy, r: maxR, label: cl.label, rgb, isPersonal: cl.source_type !== 'curriculum' })

          const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, maxR * 1.15)
          grad.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.15)`)
          grad.addColorStop(0.6, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.06)`)
          grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`)
          ctx.fillStyle = grad
          ctx.beginPath()
          ctx.arc(cx, cy, maxR * 1.15, 0, Math.PI * 2)
          ctx.fill()
        }

        // 2. Directed reasoning chain edges
        for (const l of slinks) {
          const s = l.source as SimNode
          const dst = l.target as SimNode
          if (s.x == null || s.y == null || dst.x == null || dst.y == null) continue
          const isAdj = hoveredId === s.id || hoveredId === dst.id || selId === s.id || selId === dst.id
          const inChain = !chainFilter || l.chainId === chainFilter
          ctx.strokeStyle = isAdj
            ? 'rgba(255,255,255,0.72)'
            : inChain
              ? 'rgba(226,232,240,0.24)'
              : 'rgba(226,232,240,0.06)'
          ctx.lineWidth = (isAdj ? 1.8 : 1.0) / Math.sqrt(t.k)
          ctx.beginPath()
          ctx.moveTo(s.x, s.y)
          ctx.lineTo(dst.x, dst.y)
          ctx.stroke()

          // Tiny directional arrowhead at 72% along edge
          if (inChain) {
            const ang = Math.atan2(dst.y - s.y, dst.x - s.x)
            const mx = s.x + (dst.x - s.x) * 0.72
            const my = s.y + (dst.y - s.y) * 0.72
            const ah = 4.5 / Math.sqrt(t.k)
            ctx.fillStyle = isAdj ? 'rgba(255,255,255,0.8)' : 'rgba(226,232,240,0.34)'
            ctx.beginPath()
            ctx.moveTo(mx, my)
            ctx.lineTo(mx - ah * Math.cos(ang - 0.45), my - ah * Math.sin(ang - 0.45))
            ctx.lineTo(mx - ah * Math.cos(ang + 0.45), my - ah * Math.sin(ang + 0.45))
            ctx.closePath()
            ctx.fill()
          }
        }

        // Zoom-gated label alpha (LearnHarness Obsidian fade!)
        const nodeLabelAlpha = Math.max(0, Math.min(1, (t.k - 1.15) / 0.55))
        const clusterLabelAlpha = Math.max(0.18, 1 - nodeLabelAlpha * 0.85)

        // 3. Pinpoint star nodes
        for (const sn of snodes) {
          if (sn.x == null || sn.y == null) continue
          const isHover = hoveredId === sn.id
          const isSel = selId === sn.id
          const isPersonal = sn.data.source_type !== 'curriculum'
          const rgb = isPersonal ? [129, 140, 248] : (CLUSTER_HUE[sn.data.subject] || [56, 189, 248])
          const matchesSearch = !q || sn.data.label.toLowerCase().includes(q) || sn.data.statement.toLowerCase().includes(q)
          const alpha = q && !matchesSearch ? 0.14 : 1

          const baseR = (isSel ? 5.6 : isHover ? 4.8 : isPersonal ? 4.0 : 3.1) / Math.sqrt(Math.max(0.6, t.k))

          if (isSel || isHover || (q && matchesSearch)) {
            const halo = ctx.createRadialGradient(sn.x, sn.y, 1, sn.x, sn.y, baseR * 4.2)
            halo.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.55)`)
            halo.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`)
            ctx.fillStyle = halo
            ctx.beginPath()
            ctx.arc(sn.x, sn.y, baseR * 4.2, 0, Math.PI * 2)
            ctx.fill()
          }

          ctx.fillStyle = isSel
            ? '#ffffff'
            : isPersonal
              ? `rgba(165, 180, 252, ${alpha})`
              : `rgba(241, 245, 249, ${alpha * 0.92})`
          ctx.beginPath()
          ctx.arc(sn.x, sn.y, baseR, 0, Math.PI * 2)
          ctx.fill()

          // Node label (shown when zoomed in, hovered, selected, or matched search)
          const showLbl = isHover || isSel || (!!q && matchesSearch) || nodeLabelAlpha > 0.05
          if (showLbl) {
            const lblAlpha = isHover || isSel || (!!q && matchesSearch) ? 1 : nodeLabelAlpha * alpha
            ctx.font = `${isSel || isHover ? 600 : 400} ${11.5 / Math.sqrt(t.k)}px Inter, "PingFang SC", sans-serif`
            ctx.textAlign = 'center'
            ctx.fillStyle = `rgba(241, 245, 249, ${lblAlpha})`
            ctx.fillText(sn.data.label.slice(0, 14), sn.x, sn.y - baseR - 5 / Math.sqrt(t.k))
          }
        }

        // 4. Cluster Nebula Titles (Obsidian fade-out when zoomed into individual nodes)
        for (const cl of clusterCenters.values()) {
          ctx.font = `600 ${14 / Math.sqrt(Math.max(0.7, t.k))}px Inter, "PingFang SC", sans-serif`
          ctx.textAlign = 'center'
          ctx.fillStyle = `rgba(${cl.rgb[0]}, ${cl.rgb[1]}, ${cl.rgb[2]}, ${clusterLabelAlpha})`
          ctx.fillText(cl.label, cl.x, cl.y)
        }

        ctx.restore()
      }
      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      sim.stop()
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('click', onClick)
      window.removeEventListener('resize', resize)
      sel.on('.zoom', null)
    }
  }, [nodes, edges, clusters, resetSignal, onSelect])

  return (
    <canvas
      ref={canvasRef}
      className="constellation-canvas"
      aria-label="单 Canvas2D 60fps 链式网状星图"
    />
  )
}
