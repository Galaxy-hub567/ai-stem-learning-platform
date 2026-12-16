import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react'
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
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom'
import { plainMathLabel } from '../MathText'

export type SubjectKey = 'math' | 'physics' | 'chemistry'
export type MasteryLevel = 'new' | 'learning' | 'mastered'

export interface ConstellationNode {
  id: string
  label: string
  statement: string
  subject: SubjectKey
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
  subject: SubjectKey
  source_type: string
  members: string[]
}

export interface ConstellationCanvasHandle {
  zoomIn: () => void
  zoomOut: () => void
  fitView: () => void
  focusNode: (nodeId: string) => void
}

export function normalizeMastery(raw: string | undefined | null): MasteryLevel {
  const s = (raw || '').trim().toLowerCase()
  if (s === 'mastered' || s === 'verified') return 'mastered'
  if (s === 'learning' || s === 'practicing' || s === 'in_progress') return 'learning'
  return 'new'
}

interface SimNode extends SimulationNodeDatum {
  id: string
  data: ConstellationNode
  masteryLevel: MasteryLevel
  cleanLabel: string
  anchorX: number
  anchorY: number
  degree: number
  subjectRank: number
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  fromId: string
  toId: string
  chainId: string
  hasReverse: boolean
}

interface SectorLayout {
  subject: SubjectKey
  marker: string
  angle: number
  anchorX: number
  anchorY: number
}

interface ArmillaryPalette {
  isDark: boolean
  paperFill: string
  pillBg: string
  pillBorder: string
  ink: string
  inkRgb: [number, number, number]
  mutedRgb: [number, number, number]
  sepiaMajor: string
  sepiaMinor: string
  sepiaTick: string
  sepiaSectorText: string
  brass: string
  brassRgb: [number, number, number]
  edgeNormal: string
  edgeArrowNormal: string
  edgeDim: string
  edgeHighlight: string
  leaderLine: string
  masteredSheen: string
  subjectRgb: Record<SubjectKey, [number, number, number]>
  subjectHex: Record<SubjectKey, string>
}

const SUBJECT_ORDER: readonly SubjectKey[] = ['math', 'physics', 'chemistry']

const SUBJECT_SECTOR_META: Record<SubjectKey, string> = {
  math: '§ 01 数学',
  physics: '§ 02 物理',
  chemistry: '§ 03 化学',
}

function resolvePalette(): ArmillaryPalette {
  const theme = document.documentElement.dataset.theme
  const isDark = theme === 'night-lamp' || theme === 'aurora'

  if (isDark) {
    return {
      isDark: true,
      paperFill: '#161513',
      pillBg: 'rgba(30, 28, 25, 0.94)',
      pillBorder: 'rgba(216, 163, 79, 0.52)',
      ink: '#ECE4D4',
      inkRgb: [236, 228, 212],
      mutedRgb: [168, 155, 134],
      sepiaMajor: 'rgba(186, 168, 140, 0.22)',
      sepiaMinor: 'rgba(186, 168, 140, 0.12)',
      sepiaTick: 'rgba(186, 168, 140, 0.28)',
      sepiaSectorText: 'rgba(200, 185, 160, 0.48)',
      brass: '#D8A34F',
      brassRgb: [216, 163, 79],
      edgeNormal: 'rgba(208, 194, 172, 0.30)',
      edgeArrowNormal: 'rgba(208, 194, 172, 0.52)',
      edgeDim: 'rgba(168, 155, 134, 0.10)',
      edgeHighlight: 'rgba(236, 228, 212, 0.88)',
      leaderLine: 'rgba(186, 168, 140, 0.42)',
      masteredSheen: 'rgba(255, 249, 236, 0.34)',
      subjectRgb: {
        math: [126, 168, 206],      // muted indigo #7EA8CE
        physics: [223, 120, 96],    // warm terracotta #DF7860
        chemistry: [107, 184, 154], // sage #6BB89A
      },
      subjectHex: {
        math: '#7EA8CE',
        physics: '#DF7860',
        chemistry: '#6BB89A',
      },
    }
  }

  return {
    isDark: false,
    paperFill: '#F6F1E7',
    pillBg: 'rgba(252, 249, 242, 0.95)',
    pillBorder: 'rgba(182, 120, 34, 0.48)',
    ink: '#1B1A17',
    inkRgb: [27, 26, 23],
    mutedRgb: [123, 114, 99],
    sepiaMajor: 'rgba(141, 128, 107, 0.22)',
    sepiaMinor: 'rgba(141, 128, 107, 0.13)',
    sepiaTick: 'rgba(141, 128, 107, 0.28)',
    sepiaSectorText: 'rgba(116, 103, 84, 0.56)',
    brass: '#B67822',
    brassRgb: [182, 120, 34],
    edgeNormal: 'rgba(74, 68, 58, 0.30)',
    edgeArrowNormal: 'rgba(74, 68, 58, 0.50)',
    edgeDim: 'rgba(123, 114, 99, 0.11)',
    edgeHighlight: 'rgba(27, 26, 23, 0.86)',
    leaderLine: 'rgba(123, 114, 99, 0.42)',
    masteredSheen: 'rgba(255, 252, 245, 0.44)',
    subjectRgb: {
      math: [35, 72, 106],    // deep indigo #23486A
      physics: [184, 74, 50], // vermilion / terracotta #B84A32
      chemistry: [43, 110, 87], // pine emerald #2B6E57
    },
    subjectHex: {
      math: '#23486A',
      physics: '#B84A32',
      chemistry: '#2B6E57',
    },
  }
}

/** Deterministic FNV-1a hash returning [0, 1) */
function hashUnit(key: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return (h >>> 0) / 4294967296
}

function cleanConceptText(raw: string): string {
  return plainMathLabel(raw)
    .replace(/\bPOE-T\b/gi, '推演')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function truncateLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return text.slice(0, Math.max(4, maxChars - 1)).trimEnd() + '…'
}

interface LabelBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

function boxesOverlap(a: LabelBox, b: LabelBox, padX = 5, padY = 3): boolean {
  return !(
    a.x1 + padX <= b.x0 ||
    a.x0 - padX >= b.x1 ||
    a.y1 + padY <= b.y0 ||
    a.y0 - padY >= b.y1
  )
}

interface ConstellationCanvasProps {
  nodes: ConstellationNode[]
  edges: ConstellationEdge[]
  clusters: ConstellationCluster[]
  selectedId: string | null
  searchQuery: string
  activeChainId: string
  resetSignal?: number
  onSelect: (node: ConstellationNode | null) => void
  onHover?: (node: ConstellationNode | null) => void
}

const ConstellationCanvas = forwardRef<ConstellationCanvasHandle, ConstellationCanvasProps>(
  function ConstellationCanvas(
    {
      nodes,
      edges,
      clusters,
      selectedId,
      searchQuery,
      activeChainId,
      resetSignal = 0,
      onSelect,
      onHover,
    },
    ref,
  ) {
    const wrapRef = useRef<HTMLDivElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const onSelectRef = useRef(onSelect)
    const onHoverRef = useRef(onHover)
    onSelectRef.current = onSelect
    onHoverRef.current = onHover

    const engineRef = useRef<{
      width: number
      height: number
      simNodes: SimNode[]
      simLinks: SimLink[]
      nodeById: Map<string, SimNode>
      neighborMap: Map<string, Set<string>>
      sectors: SectorLayout[]
      armCx: number
      armCy: number
      armRadius: number
      transform: ZoomTransform
      hoveredId: string | null
      selectedId: string | null
      searchQuery: string
      activeChainId: string
      palette: ArmillaryPalette
      zoomBehavior: ZoomBehavior<HTMLCanvasElement, unknown> | null
      fitTransform: () => ZoomTransform
      scheduleDraw: () => void
      animateTo: (target: ZoomTransform, durationMs?: number) => void
      cancelTween: () => void
    }>({
      width: 820,
      height: 540,
      simNodes: [],
      simLinks: [],
      nodeById: new Map(),
      neighborMap: new Map(),
      sectors: [],
      armCx: 0,
      armCy: 0,
      armRadius: 220,
      transform: zoomIdentity,
      hoveredId: null,
      selectedId,
      searchQuery,
      activeChainId,
      palette: resolvePalette(),
      zoomBehavior: null,
      fitTransform: () => zoomIdentity,
      scheduleDraw: () => {},
      animateTo: () => {},
      cancelTween: () => {},
    })

    // Sync lightweight prop changes & schedule a single redraw (zero idle loop)
    useEffect(() => {
      const eng = engineRef.current
      eng.selectedId = selectedId
      eng.searchQuery = searchQuery
      eng.activeChainId = activeChainId
      eng.scheduleDraw()
    }, [selectedId, searchQuery, activeChainId])

    // Imperative camera controls for zoom buttons & inspector node jumps
    useImperativeHandle(
      ref,
      () => ({
        zoomIn() {
          const eng = engineRef.current
          const cur = eng.transform
          const nextK = Math.min(3.8, cur.k * 1.28)
          const cx = eng.width * 0.5
          const cy = eng.height * 0.5
          const wx = (cx - cur.x) / cur.k
          const wy = (cy - cur.y) / cur.k
          const target = zoomIdentity.translate(cx - wx * nextK, cy - wy * nextK).scale(nextK)
          eng.animateTo(target, 220)
        },
        zoomOut() {
          const eng = engineRef.current
          const cur = eng.transform
          const nextK = Math.max(0.42, cur.k / 1.28)
          const cx = eng.width * 0.5
          const cy = eng.height * 0.5
          const wx = (cx - cur.x) / cur.k
          const wy = (cy - cur.y) / cur.k
          const target = zoomIdentity.translate(cx - wx * nextK, cy - wy * nextK).scale(nextK)
          eng.animateTo(target, 220)
        },
        fitView() {
          const eng = engineRef.current
          eng.animateTo(eng.fitTransform(), 280)
        },
        focusNode(nodeId: string) {
          const eng = engineRef.current
          const sn = eng.nodeById.get(nodeId)
          if (!sn || sn.x == null || sn.y == null) return
          const targetK = Math.max(eng.transform.k, 1.22)
          const clampedK = Math.min(2.1, targetK)
          const target = zoomIdentity
            .translate(eng.width * 0.5 - sn.x * clampedK, eng.height * 0.5 - sn.y * clampedK)
            .scale(clampedK)
          eng.animateTo(target, 320)
        },
      }),
      [],
    )

    // Handle legacy resetSignal prop cleanly
    const prevResetRef = useRef(resetSignal)
    useEffect(() => {
      if (resetSignal !== prevResetRef.current) {
        prevResetRef.current = resetSignal
        const eng = engineRef.current
        eng.animateTo(eng.fitTransform(), 260)
      }
    }, [resetSignal])

    // Main layout + canvas lifecycle (re-runs only when graph dataset changes)
    useEffect(() => {
      const wrap = wrapRef.current
      const canvas = canvasRef.current
      if (!wrap || !canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const eng = engineRef.current
      eng.palette = resolvePalette()
      eng.hoveredId = null

      let drawRaf = 0
      let tweenRaf = 0
      let disposed = false

      const syncSize = () => {
        const r = wrap.getBoundingClientRect()
        const w = Math.max(280, Math.floor(r.width))
        const h = Math.max(280, Math.floor(r.height))
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        eng.width = w
        eng.height = h
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        return { w, h }
      }

      const { w: initW, h: initH } = syncSize()

      // ------------------------------------------------------------------
      // 1. Deterministic Subject Sector Anchors & Cluster Sub-Anchors
      // ------------------------------------------------------------------
      const nonEmptySubjects = SUBJECT_ORDER.filter((sub) =>
        nodes.some((n) => n.subject === sub),
      )

      const sectors: SectorLayout[] = []
      const sectorMap = new Map<SubjectKey, SectorLayout>()

      if (nonEmptySubjects.length === 3) {
        // Balanced editorial triangle: Math upper-left/top, Physics lower-left, Chemistry lower-right
        const presets: Array<{ subject: SubjectKey; deg: number }> = [
          { subject: 'math', deg: -98 },
          { subject: 'physics', deg: 146 },
          { subject: 'chemistry', deg: 26 },
        ]
        const rx = 186
        const ry = 148
        for (const p of presets) {
          const rad = (p.deg * Math.PI) / 180
          const sl: SectorLayout = {
            subject: p.subject,
            marker: SUBJECT_SECTOR_META[p.subject],
            angle: rad,
            anchorX: Math.cos(rad) * rx,
            anchorY: Math.sin(rad) * ry,
          }
          sectors.push(sl)
          sectorMap.set(p.subject, sl)
        }
      } else if (nonEmptySubjects.length === 2) {
        const angles = [-162, 18]
        const rx = 174
        const ry = 76
        nonEmptySubjects.forEach((sub, idx) => {
          const rad = (angles[idx] * Math.PI) / 180
          const sl: SectorLayout = {
            subject: sub,
            marker: SUBJECT_SECTOR_META[sub],
            angle: rad,
            anchorX: Math.cos(rad) * rx,
            anchorY: Math.sin(rad) * ry,
          }
          sectors.push(sl)
          sectorMap.set(sub, sl)
        })
      } else if (nonEmptySubjects.length === 1) {
        const sub = nonEmptySubjects[0]
        const sl: SectorLayout = {
          subject: sub,
          marker: SUBJECT_SECTOR_META[sub],
          angle: -Math.PI * 0.5,
          anchorX: 0,
          anchorY: 0,
        }
        sectors.push(sl)
        sectorMap.set(sub, sl)
      }

      // Deterministic cluster sub-anchors within each subject sector
      const clusterAnchors = new Map<string, { x: number; y: number }>()
      const clustersBySubject = new Map<SubjectKey, ConstellationCluster[]>()
      for (const cl of clusters) {
        const list = clustersBySubject.get(cl.subject)
        if (list) list.push(cl)
        else clustersBySubject.set(cl.subject, [cl])
      }

      for (const [sub, list] of clustersBySubject.entries()) {
        const sortedClusters = [...list].sort((a, b) => a.id.localeCompare(b.id))
        const sec = sectorMap.get(sub) ?? { anchorX: 0, anchorY: 0, angle: -Math.PI / 2 }
        const count = sortedClusters.length
        const spreadR = nonEmptySubjects.length === 1 ? 118 : 68

        sortedClusters.forEach((cl, idx) => {
          if (count === 1) {
            clusterAnchors.set(cl.id, { x: sec.anchorX, y: sec.anchorY })
          } else {
            const baseAng = sec.angle + (idx / count) * Math.PI * 2 + (hashUnit(cl.id) - 0.5) * 0.35
            const r = spreadR * (0.85 + hashUnit(cl.id + ':r') * 0.3)
            clusterAnchors.set(cl.id, {
              x: sec.anchorX + Math.cos(baseAng) * r,
              y: sec.anchorY + Math.sin(baseAng) * r * 0.86,
            })
          }
        })
      }

      // Precompute degree & adjacency maps
      const validIds = new Set(nodes.map((n) => n.id))
      const degreeMap = new Map<string, number>()
      const neighborMap = new Map<string, Set<string>>()
      const edgePairSet = new Set<string>()
      for (const n of nodes) {
        degreeMap.set(n.id, 0)
        neighborMap.set(n.id, new Set())
      }
      const validEdges = edges.filter((e) => validIds.has(e.from) && validIds.has(e.to) && e.from !== e.to)
      for (const e of validEdges) {
        degreeMap.set(e.from, (degreeMap.get(e.from) ?? 0) + 1)
        degreeMap.set(e.to, (degreeMap.get(e.to) ?? 0) + 1)
        neighborMap.get(e.from)?.add(e.to)
        neighborMap.get(e.to)?.add(e.from)
        edgePairSet.add(`${e.from}=>${e.to}`)
      }

      // Rank nodes within each subject so every non-empty subject gets top-priority labels
      const subjectRankMap = new Map<string, number>()
      for (const sub of nonEmptySubjects) {
        const subNodes = nodes
          .filter((n) => n.subject === sub)
          .sort((a, b) => {
            const degDiff = (degreeMap.get(b.id) ?? 0) - (degreeMap.get(a.id) ?? 0)
            if (degDiff !== 0) return degDiff
            const mScore = (m: MasteryLevel) => (m === 'mastered' ? 3 : m === 'learning' ? 2 : 1)
            const md = mScore(normalizeMastery(b.mastery)) - mScore(normalizeMastery(a.mastery))
            if (md !== 0) return md
            return a.id.localeCompare(b.id)
          })
        subNodes.forEach((n, idx) => subjectRankMap.set(n.id, idx))
      }

      // Deterministic sorted node initialization around cluster sub-anchors
      const sortedNodes = [...nodes].sort((a, b) => a.id.localeCompare(b.id))
      const clusterIndexCounter = new Map<string, number>()
      const simNodes: SimNode[] = sortedNodes.map((n) => {
        const clusterAnc = clusterAnchors.get(n.cluster_id)
        const sec = sectorMap.get(n.subject)
        const ax = clusterAnc ? clusterAnc.x : sec ? sec.anchorX : 0
        const ay = clusterAnc ? clusterAnc.y : sec ? sec.anchorY : 0
        const localIdx = clusterIndexCounter.get(n.cluster_id) ?? 0
        clusterIndexCounter.set(n.cluster_id, localIdx + 1)

        const theta = localIdx * 2.3999632 + hashUnit(n.id) * 0.6
        const rad = localIdx === 0 ? 12 : 28 + Math.sqrt(localIdx) * 28
        return {
          id: n.id,
          data: n,
          masteryLevel: normalizeMastery(n.mastery),
          cleanLabel: cleanConceptText(n.label),
          anchorX: ax,
          anchorY: ay,
          degree: degreeMap.get(n.id) ?? 0,
          subjectRank: subjectRankMap.get(n.id) ?? 99,
          x: ax + Math.cos(theta) * rad,
          y: ay + Math.sin(theta) * rad * 0.88,
        }
      })

      const nodeById = new Map(simNodes.map((sn) => [sn.id, sn]))
      const simLinks: SimLink[] = validEdges.map((e) => ({
        source: e.from,
        target: e.to,
        fromId: e.from,
        toId: e.to,
        chainId: e.chain_id,
        hasReverse: edgePairSet.has(`${e.to}=>${e.from}`),
      }))

      // ------------------------------------------------------------------
      // 2. Synchronous d3-force Settling (180 ticks, STOPPED — zero idle RAF!)
      // ------------------------------------------------------------------
      const sim = forceSimulation<SimNode>(simNodes)
        .force(
          'link',
          forceLink<SimNode, SimLink>(simLinks)
            .id((d) => d.id)
            .distance(84)
            .strength(0.46),
        )
        .force('charge', forceManyBody<SimNode>().strength(-215).distanceMax(360))
        .force('x', forceX<SimNode>((d) => d.anchorX).strength(0.18))
        .force('y', forceY<SimNode>((d) => d.anchorY).strength(0.18))
        .force('collide', forceCollide<SimNode>(30).iterations(3))
        .force('center', forceCenter(0, 0).strength(0.03))

      sim.stop()
      if (simNodes.length > 0) {
        for (let i = 0; i < 180; i++) {
          sim.tick()
        }
      }

      // Compute settled bounds, centroid & armillary plate geometry
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (const sn of simNodes) {
        const nx = sn.x ?? 0
        const ny = sn.y ?? 0
        if (nx < minX) minX = nx
        if (nx > maxX) maxX = nx
        if (ny < minY) minY = ny
        if (ny > maxY) maxY = ny
      }
      const hasNodes = simNodes.length > 0
      const armCx = hasNodes ? (minX + maxX) * 0.5 : 0
      const armCy = hasNodes ? (minY + maxY) * 0.5 : 0
      let maxDistFromCenter = 155
      for (const sn of simNodes) {
        const d = Math.hypot((sn.x ?? 0) - armCx, (sn.y ?? 0) - armCy)
        if (d > maxDistFromCenter) maxDistFromCenter = d
      }
      const armRadius = hasNodes ? Math.max(190, maxDistFromCenter + 54) : Math.min(initW, initH) * 0.37

      // Refine each sector's engraved rim angle from actual settled subject centroid
      for (const sec of sectors) {
        const subNodes = simNodes.filter((sn) => sn.data.subject === sec.subject)
        if (subNodes.length > 0 && sectors.length > 1) {
          let sx = 0
          let sy = 0
          for (const sn of subNodes) {
            sx += sn.x ?? 0
            sy += sn.y ?? 0
          }
          sx /= subNodes.length
          sy /= subNodes.length
          const dx = sx - armCx
          const dy = sy - armCy
          if (Math.hypot(dx, dy) > 20) {
            sec.angle = Math.atan2(dy, dx)
          }
        }
      }

      const computeFitTransform = (): ZoomTransform => {
        const cw = eng.width
        const ch = eng.height
        if (!hasNodes) {
          return zoomIdentity.translate(cw * 0.5, ch * 0.5).scale(1)
        }
        if (simNodes.length === 1) {
          const only = simNodes[0]
          return zoomIdentity
            .translate(cw * 0.5 - (only.x ?? 0), ch * 0.5 - (only.y ?? 0))
            .scale(1)
        }
        // Include armillary ring diameter + rim sector markers so nothing ever clips at viewport edges
        const armDia = armRadius * 2 + 64
        const spanX = Math.max(240, maxX - minX + 176, armDia)
        const spanY = Math.max(210, maxY - minY + 156, armDia)
        const availW = Math.max(200, cw * 0.9)
        const availH = Math.max(170, ch * 0.88)
        const fitScale = Math.max(0.48, Math.min(1.24, Math.min(availW / spanX, availH / spanY)))
        return zoomIdentity
          .translate(cw * 0.5 - armCx * fitScale, ch * 0.5 - armCy * fitScale)
          .scale(fitScale)
      }

      eng.simNodes = simNodes
      eng.simLinks = simLinks
      eng.nodeById = nodeById
      eng.neighborMap = neighborMap
      eng.sectors = sectors
      eng.armCx = armCx
      eng.armCy = armCy
      eng.armRadius = armRadius
      eng.fitTransform = computeFitTransform

      // ------------------------------------------------------------------
      // 3. Draw Function (Demand-Driven Single Frame — Zero Idle Spinning!)
      // ------------------------------------------------------------------
      const drawFrame = () => {
        drawRaf = 0
        if (disposed) return

        const cw = eng.width
        const ch = eng.height
        const t = eng.transform
        const pal = eng.palette
        const snodes = eng.simNodes
        const slinks = eng.simLinks
        const hovId = eng.hoveredId
        const selId = eng.selectedId
        const chainFilter = eng.activeChainId
        const q = eng.searchQuery.trim().toLowerCase()

        // Clear to 100% transparent so archival cotton paper / charcoal parchment shines directly through
        ctx.clearRect(0, 0, cw, ch)

        // Precompute focus & matching sets
        const focusId = hovId ?? selId
        const focusNeighbors = focusId ? eng.neighborMap.get(focusId) : undefined

        const chainNodeIds = new Set<string>()
        if (chainFilter) {
          for (const l of slinks) {
            if (l.chainId === chainFilter) {
              chainNodeIds.add(l.fromId)
              chainNodeIds.add(l.toId)
            }
          }
        }

        const searchMatchIds = new Set<string>()
        if (q) {
          for (const sn of snodes) {
            if (
              sn.cleanLabel.toLowerCase().includes(q) ||
              sn.data.label.toLowerCase().includes(q) ||
              sn.data.statement.toLowerCase().includes(q)
            ) {
              searchMatchIds.add(sn.id)
            }
          }
        }

        // ================================================================
        // Layer A: Copperplate Armillary Geometry (World Coordinates)
        // ================================================================
        ctx.save()
        ctx.translate(t.x, t.y)
        ctx.scale(t.k, t.k)

        const invK = 1 / t.k
        const R = eng.armRadius
        const acx = eng.armCx
        const acy = eng.armCy

        // 1. Subtle cardinal meridians
        ctx.save()
        ctx.strokeStyle = pal.sepiaMinor
        ctx.lineWidth = 0.8 * invK
        ctx.beginPath()
        ctx.moveTo(acx - R * 1.07, acy)
        ctx.lineTo(acx + R * 1.07, acy)
        ctx.moveTo(acx, acy - R * 1.07)
        ctx.lineTo(acx, acy + R * 1.07)
        ctx.stroke()

        // 2. Tilted ecliptic armillary ellipse (classic celestial instrument motif)
        ctx.save()
        ctx.translate(acx, acy)
        ctx.rotate(-0.31)
        ctx.strokeStyle = pal.sepiaMajor
        ctx.lineWidth = 0.9 * invK
        ctx.setLineDash([4.5 * invK, 4.5 * invK])
        ctx.beginPath()
        ctx.ellipse(0, 0, R * 0.96, R * 0.36, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.restore()

        // 3. Concentric armillary rings (inner dashed, mid hairline, outer double bezel)
        ctx.strokeStyle = pal.sepiaMinor
        ctx.lineWidth = 0.85 * invK
        ctx.setLineDash([3 * invK, 5 * invK])
        ctx.beginPath()
        ctx.arc(acx, acy, R * 0.42, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])

        ctx.strokeStyle = pal.sepiaMajor
        ctx.lineWidth = 0.9 * invK
        ctx.beginPath()
        ctx.arc(acx, acy, R * 0.72, 0, Math.PI * 2)
        ctx.stroke()

        ctx.lineWidth = 1.05 * invK
        ctx.beginPath()
        ctx.arc(acx, acy, R, 0, Math.PI * 2)
        ctx.stroke()

        ctx.strokeStyle = pal.sepiaMinor
        ctx.lineWidth = 0.8 * invK
        ctx.beginPath()
        ctx.arc(acx, acy, R * 1.035, 0, Math.PI * 2)
        ctx.stroke()

        // 4. Degree tick marks along outer graduated bezel (every 5° / 15° / 30°)
        ctx.strokeStyle = pal.sepiaTick
        ctx.beginPath()
        for (let deg = 0; deg < 360; deg += 5) {
          const rad = (deg * Math.PI) / 180
          const isMajor = deg % 30 === 0
          const isMed = deg % 15 === 0
          const tickLen = (isMajor ? 9.5 : isMed ? 6.2 : 3.4) * invK
          const r0 = R
          const r1 = R + tickLen
          ctx.moveTo(acx + Math.cos(rad) * r0, acy + Math.sin(rad) * r0)
          ctx.lineTo(acx + Math.cos(rad) * r1, acy + Math.sin(rad) * r1)
        }
        ctx.lineWidth = 0.85 * invK
        ctx.stroke()

        // 5. Delicate center pivot crosshair
        ctx.strokeStyle = pal.sepiaMajor
        ctx.lineWidth = 0.9 * invK
        ctx.beginPath()
        ctx.arc(acx, acy, 3.2 * invK, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()

        // ================================================================
        // Layer B: Fine Ink Curved Bezier Inference Edges (World Coordinates)
        // ================================================================
        if (snodes.length > 0) {
          const hasFocusDim = Boolean(focusId || chainFilter || q)

          for (const l of slinks) {
            const s = l.source as SimNode
            const dst = l.target as SimNode
            if (s.x == null || s.y == null || dst.x == null || dst.y == null) continue

            const dx = dst.x - s.x
            const dy = dst.y - s.y
            const dist = Math.hypot(dx, dy)
            if (dist < 1) continue

            const isAdjFocus = focusId !== null && (s.id === focusId || dst.id === focusId)
            const inChain = !chainFilter || l.chainId === chainFilter
            const matchesSearch =
              !q || (searchMatchIds.has(s.id) && searchMatchIds.has(dst.id))

            const isHighlighted =
              isAdjFocus ||
              (chainFilter !== '' && inChain) ||
              (q !== '' && matchesSearch)
            const isDimmed = hasFocusDim && !isHighlighted

            // Gentle celestial outward curve from armillary center (or opposite for bidirectional pairs)
            const mx = (s.x + dst.x) * 0.5
            const my = (s.y + dst.y) * 0.5
            let nx = -dy / dist
            let ny = dx / dist
            if (!l.hasReverse) {
              const outDot = (mx - acx) * nx + (my - acy) * ny
              if (outDot < 0) {
                nx = -nx
                ny = -ny
              }
            }
            const bend = Math.min(28, dist * (l.hasReverse ? 0.16 : 0.11))
            const cpx = mx + nx * bend
            const cpy = my + ny * bend

            // Trim edge end cleanly outside target node glyph
            const dstScreenR =
              dst.id === selId ? 8.2 : dst.id === hovId ? 7.2 : 6.0 + Math.min(1.6, dst.degree * 0.25)
            const trimWorld = (dstScreenR + 5.5) * invK
            const uEnd = Math.max(0.45, Math.min(0.94, 1 - trimWorld / Math.max(dist, 1)))
            const oneMinusU = 1 - uEnd
            const ex =
              oneMinusU * oneMinusU * s.x +
              2 * oneMinusU * uEnd * cpx +
              uEnd * uEnd * dst.x
            const ey =
              oneMinusU * oneMinusU * s.y +
              2 * oneMinusU * uEnd * cpy +
              uEnd * uEnd * dst.y

            // Tangent at uEnd for crisp arrowhead orientation
            const txv = 2 * oneMinusU * (cpx - s.x) + 2 * uEnd * (dst.x - cpx)
            const tyv = 2 * oneMinusU * (cpy - s.y) + 2 * uEnd * (dst.y - cpy)
            const arrowAng = Math.atan2(tyv, txv)

            // Subdivided Bezier up to uEnd so curve never passes inside target circle
            const subCpx = s.x + uEnd * (cpx - s.x)
            const subCpy = s.y + uEnd * (cpy - s.y)

            let strokeColor = pal.edgeNormal
            let arrowColor = pal.edgeArrowNormal
            let lineWidth = 1.05 * invK

            if (isAdjFocus) {
              const isSelectedAdj = selId !== null && (s.id === selId || dst.id === selId)
              strokeColor = isSelectedAdj ? pal.brass : pal.edgeHighlight
              arrowColor = strokeColor
              lineWidth = 1.75 * invK
            } else if (chainFilter && inChain) {
              strokeColor = pal.brass
              arrowColor = pal.brass
              lineWidth = 1.5 * invK
            } else if (q && matchesSearch) {
              strokeColor = pal.edgeHighlight
              arrowColor = pal.edgeHighlight
              lineWidth = 1.45 * invK
            } else if (isDimmed) {
              strokeColor = pal.edgeDim
              arrowColor = pal.edgeDim
              lineWidth = 0.85 * invK
            }

            ctx.strokeStyle = strokeColor
            ctx.lineWidth = lineWidth
            ctx.beginPath()
            ctx.moveTo(s.x, s.y)
            ctx.quadraticCurveTo(subCpx, subCpy, ex, ey)
            ctx.stroke()

            // Crisp copperplate directional arrowhead
            if (!isDimmed || !hasFocusDim) {
              const ah = (isHighlighted ? 7.6 : 6.2) * invK
              const spread = 0.42
              ctx.fillStyle = arrowColor
              ctx.beginPath()
              ctx.moveTo(ex, ey)
              ctx.lineTo(ex - ah * Math.cos(arrowAng - spread), ey - ah * Math.sin(arrowAng - spread))
              ctx.lineTo(ex - ah * 0.72 * Math.cos(arrowAng), ey - ah * 0.72 * Math.sin(arrowAng))
              ctx.lineTo(ex - ah * Math.cos(arrowAng + spread), ey - ah * Math.sin(arrowAng + spread))
              ctx.closePath()
              ctx.fill()
            }
          }
        }

        ctx.restore() // Back to crisp screen-space pixels!

        // Subtle subject sector rim markers (§ 01 数学 / § 02 物理 / § 03 化学) in crisp screen-space
        if (eng.sectors.length > 0) {
          ctx.save()
          ctx.font = '600 11.5px "Source Serif 4", "Noto Serif SC", Georgia, serif'
          ctx.fillStyle = pal.sepiaSectorText
          ctx.textBaseline = 'middle'
          for (const sec of eng.sectors) {
            const ang = eng.sectors.length === 1 ? -Math.PI * 0.5 : sec.angle
            const rimWx = acx + Math.cos(ang) * R
            const rimWy = acy + Math.sin(ang) * R
            const rawLx = rimWx * t.k + t.x + Math.cos(ang) * 18
            const rawLy = rimWy * t.k + t.y + Math.sin(ang) * 18
            const cosA = Math.cos(ang)
            const tw = ctx.measureText(sec.marker).width
            let align: CanvasTextAlign = Math.abs(cosA) < 0.28 ? 'center' : cosA > 0 ? 'left' : 'right'
            let lx = rawLx
            const ly = Math.max(16, Math.min(ch - 16, rawLy))
            if (align === 'left' && lx + tw > cw - 12) {
              align = 'right'
              lx = cw - 12
            } else if (align === 'right' && lx - tw < 12) {
              align = 'left'
              lx = 12
            } else if (align === 'center') {
              lx = Math.max(12 + tw * 0.5, Math.min(cw - 12 - tw * 0.5, lx))
            }
            ctx.textAlign = align
            ctx.fillText(sec.marker, lx, ly)
          }
          ctx.restore()
        }

        // ================================================================
        // Layer C: Semantic Mastery Glyphs & Brass Reticles (Screen Space)
        // ================================================================
        if (snodes.length === 0) return

        const hasFocusDim = Boolean(focusId || chainFilter || q)

        interface ScreenNodeEntry {
          sn: SimNode
          sx: number
          sy: number
          r: number
          alpha: number
          isSel: boolean
          isHover: boolean
          isNeighbor: boolean
          isSearchMatch: boolean
          inChain: boolean
        }

        const screenNodes: ScreenNodeEntry[] = []

        for (const sn of snodes) {
          if (sn.x == null || sn.y == null) continue
          const sx = sn.x * t.k + t.x
          const sy = sn.y * t.k + t.y
          const isSel = selId === sn.id
          const isHover = hovId === sn.id
          const isNeighbor = Boolean(focusNeighbors?.has(sn.id))
          const isSearchMatch = q !== '' && searchMatchIds.has(sn.id)
          const inChain = chainFilter !== '' && chainNodeIds.has(sn.id)

          const isProminent = isSel || isHover || isNeighbor || isSearchMatch || inChain
          const alpha = hasFocusDim ? (isProminent ? 1 : 0.24) : 1

          const baseR = 5.8 + Math.min(1.8, sn.degree * 0.28)
          const r = isSel ? baseR + 1.8 : isHover ? baseR + 1.1 : baseR

          screenNodes.push({
            sn,
            sx,
            sy,
            r,
            alpha,
            isSel,
            isHover,
            isNeighbor,
            isSearchMatch,
            inChain,
          })
        }

        // Draw dimmed nodes first, prominent/hovered/selected nodes on top
        const drawOrder = [...screenNodes].sort((a, b) => {
          const rank = (e: ScreenNodeEntry) =>
            (e.isSel ? 4 : 0) + (e.isHover ? 3 : 0) + (e.alpha >= 0.9 ? 1 : 0)
          return rank(a) - rank(b)
        })

        for (const entry of drawOrder) {
          const { sn, sx, sy, r, alpha, isSel, isHover, isSearchMatch } = entry
          if (sx < -40 || sx > cw + 40 || sy < -40 || sy > ch + 40) continue

          const rgb = pal.subjectRgb[sn.data.subject] ?? pal.subjectRgb.math
          const color = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`

          ctx.save()

          // Selected machined brass focus aura + double concentric reticle ring
          if (isSel) {
            const [br, bg, bb] = pal.brassRgb
            const aura = ctx.createRadialGradient(sx, sy, r * 0.8, sx, sy, r + 22)
            aura.addColorStop(0, `rgba(${br}, ${bg}, ${bb}, ${pal.isDark ? 0.24 : 0.17})`)
            aura.addColorStop(1, `rgba(${br}, ${bg}, ${bb}, 0)`)
            ctx.fillStyle = aura
            ctx.beginPath()
            ctx.arc(sx, sy, r + 22, 0, Math.PI * 2)
            ctx.fill()

            // Inner brass ring
            ctx.strokeStyle = pal.brass
            ctx.lineWidth = 1.65
            ctx.beginPath()
            ctx.arc(sx, sy, r + 4.5, 0, Math.PI * 2)
            ctx.stroke()

            // Outer concentric brass reticle with cardinal hairline ticks
            ctx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, 0.62)`
            ctx.lineWidth = 1.05
            ctx.beginPath()
            ctx.arc(sx, sy, r + 9, 0, Math.PI * 2)
            ctx.stroke()

            ctx.beginPath()
            for (let k = 0; k < 4; k++) {
              const a = (k * Math.PI) / 2
              ctx.moveTo(sx + Math.cos(a) * (r + 7.5), sy + Math.sin(a) * (r + 7.5))
              ctx.lineTo(sx + Math.cos(a) * (r + 12.2), sy + Math.sin(a) * (r + 12.2))
            }
            ctx.stroke()
          } else if (isHover) {
            // Subtle hover precision ring
            ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.48)`
            ctx.lineWidth = 1.35
            ctx.beginPath()
            ctx.arc(sx, sy, r + 4.2, 0, Math.PI * 2)
            ctx.stroke()
          } else if (isSearchMatch) {
            const [br, bg, bb] = pal.brassRgb
            ctx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, 0.78)`
            ctx.lineWidth = 1.4
            ctx.beginPath()
            ctx.arc(sx, sy, r + 4.5, 0, Math.PI * 2)
            ctx.stroke()
          }

          // Semantic Mastery Glyph (○ 初识 / ◐ 学习中 / ● 已掌握)
          if (sn.masteryLevel === 'new') {
            // Hollow ink ring on cotton paper fill
            ctx.fillStyle = pal.paperFill
            ctx.beginPath()
            ctx.arc(sx, sy, r, 0, Math.PI * 2)
            ctx.fill()

            ctx.strokeStyle = color
            ctx.lineWidth = isSel || isHover ? 2.2 : 1.85
            ctx.beginPath()
            ctx.arc(sx, sy, r, 0, Math.PI * 2)
            ctx.stroke()
          } else if (sn.masteryLevel === 'learning') {
            // Half-filled ink lunar/circle glyph (◐)
            ctx.fillStyle = pal.paperFill
            ctx.beginPath()
            ctx.arc(sx, sy, r, 0, Math.PI * 2)
            ctx.fill()

            ctx.fillStyle = color
            ctx.beginPath()
            ctx.arc(sx, sy, r, Math.PI * 0.5, Math.PI * 1.5)
            ctx.closePath()
            ctx.fill()

            ctx.strokeStyle = color
            ctx.lineWidth = isSel || isHover ? 2.0 : 1.7
            ctx.beginPath()
            ctx.arc(sx, sy, r, 0, Math.PI * 2)
            ctx.stroke()
          } else {
            // Mastered: solid ink disc with subtle inner sheen
            ctx.fillStyle = color
            ctx.beginPath()
            ctx.arc(sx, sy, r, 0, Math.PI * 2)
            ctx.fill()

            // Crisp paper cutout ring so solid discs never blur into intersecting edges
            ctx.strokeStyle = pal.paperFill
            ctx.lineWidth = 1.2
            ctx.beginPath()
            ctx.arc(sx, sy, r + 0.6, 0, Math.PI * 2)
            ctx.stroke()

            // Delicate inner specular highlight
            ctx.fillStyle = pal.masteredSheen
            ctx.beginPath()
            ctx.arc(sx - r * 0.28, sy - r * 0.28, r * 0.34, 0, Math.PI * 2)
            ctx.fill()
          }

          ctx.restore()
        }

        // ================================================================
        // Layer D: Screen-Space Collision-Free Priority Label Placement
        // ================================================================
        // Reserve small exclusion boxes around every visible node glyph so text never paints over stars
        const nodeGlyphBoxes: Array<{ id: string; box: LabelBox }> = []
        for (const e of screenNodes) {
          const pad = e.r + 3.5
          nodeGlyphBoxes.push({
            id: e.sn.id,
            box: { x0: e.sx - pad, y0: e.sy - pad, x1: e.sx + pad, y1: e.sy + pad },
          })
        }

        // Compute priority score guaranteeing readability across ALL non-empty subjects
        const priorityOf = (e: ScreenNodeEntry): number => {
          let score = 0
          if (e.isSel) score += 10000
          if (e.isHover) score += 9000
          if (e.isSearchMatch) score += 7500
          if (e.isNeighbor) score += 6200
          if (e.inChain) score += 5000
          // Subject coverage boost: ensure top 4 nodes of EVERY active subject are placed first
          if (e.sn.subjectRank < 4) score += 1800 - e.sn.subjectRank * 180
          score += e.sn.degree * 130
          score += e.sn.masteryLevel === 'mastered' ? 80 : e.sn.masteryLevel === 'learning' ? 45 : 15
          score += hashUnit(e.sn.id) * 10
          return score
        }

        const prioritized = [...screenNodes].sort((a, b) => priorityOf(b) - priorityOf(a))
        const placedBoxes: LabelBox[] = []
        const labelHeight = 15

        interface PlacedLabel {
          entry: ScreenNodeEntry
          text: string
          drawX: number
          drawY: number
          align: CanvasTextAlign
          box: LabelBox
          leaderTo?: { x: number; y: number }
          fontWeight: number
          fontSize: number
        }

        const placedLabels: PlacedLabel[] = []

        for (const e of prioritized) {
          // Skip nodes far off-canvas
          if (e.sx < -20 || e.sx > cw + 20 || e.sy < -20 || e.sy > ch + 20) continue
          // Don't waste space on dimmed non-matches during active search/focus unless zoomed way in
          if (hasFocusDim && e.alpha < 0.5 && t.k < 1.35) continue

          const isFocal = e.isSel || e.isHover
          const maxChars = isFocal || t.k >= 1.45 ? 20 : t.k >= 1.05 ? 14 : 12
          const text = truncateLabel(e.sn.cleanLabel, maxChars)
          if (!text) continue

          const fontSize = isFocal ? 12.5 : 11.5
          const fontWeight = isFocal ? 600 : 500
          ctx.font = `${fontWeight} ${fontSize}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`
          const textW = ctx.measureText(text).width
          const boxW = textW + (isFocal ? 12 : 4)
          const boxH = labelHeight + (isFocal ? 4 : 0)

          const r = e.r + (e.isSel ? 10 : e.isHover ? 5 : 2)

          // Candidate cartographic offsets: below, above, right, left, diagonals, then nudged leader slots
          const candidates: Array<{
            drawX: number
            drawY: number
            align: CanvasTextAlign
            box: LabelBox
            leader?: { x: number; y: number }
          }> = [
            // 1. Below center
            {
              drawX: e.sx,
              drawY: e.sy + r + 12,
              align: 'center',
              box: { x0: e.sx - boxW * 0.5, y0: e.sy + r + 4, x1: e.sx + boxW * 0.5, y1: e.sy + r + 4 + boxH },
            },
            // 2. Above center
            {
              drawX: e.sx,
              drawY: e.sy - r - 6,
              align: 'center',
              box: { x0: e.sx - boxW * 0.5, y0: e.sy - r - 2 - boxH, x1: e.sx + boxW * 0.5, y1: e.sy - r - 2 },
            },
            // 3. Right
            {
              drawX: e.sx + r + 7,
              drawY: e.sy + 4,
              align: 'left',
              box: { x0: e.sx + r + 5, y0: e.sy - boxH * 0.5, x1: e.sx + r + 5 + boxW, y1: e.sy + boxH * 0.5 },
            },
            // 4. Left
            {
              drawX: e.sx - r - 7,
              drawY: e.sy + 4,
              align: 'right',
              box: { x0: e.sx - r - 5 - boxW, y0: e.sy - boxH * 0.5, x1: e.sx - r - 5, y1: e.sy + boxH * 0.5 },
            },
            // 5. Lower-right
            {
              drawX: e.sx + r + 6,
              drawY: e.sy + r + 11,
              align: 'left',
              box: { x0: e.sx + r + 4, y0: e.sy + r + 2, x1: e.sx + r + 4 + boxW, y1: e.sy + r + 2 + boxH },
            },
            // 6. Upper-right
            {
              drawX: e.sx + r + 6,
              drawY: e.sy - r - 5,
              align: 'left',
              box: { x0: e.sx + r + 4, y0: e.sy - r - 2 - boxH, x1: e.sx + r + 4 + boxW, y1: e.sy - r - 2 },
            },
            // 7. Lower-left
            {
              drawX: e.sx - r - 6,
              drawY: e.sy + r + 11,
              align: 'right',
              box: { x0: e.sx - r - 4 - boxW, y0: e.sy + r + 2, x1: e.sx - r - 4, y1: e.sy + r + 2 + boxH },
            },
            // 8. Upper-left
            {
              drawX: e.sx - r - 6,
              drawY: e.sy - r - 5,
              align: 'right',
              box: { x0: e.sx - r - 4 - boxW, y0: e.sy - r - 2 - boxH, x1: e.sx - r - 4, y1: e.sy - r - 2 },
            },
            // 9. Nudged lower with delicate leader tick
            {
              drawX: e.sx,
              drawY: e.sy + r + 27,
              align: 'center',
              box: { x0: e.sx - boxW * 0.5, y0: e.sy + r + 19, x1: e.sx + boxW * 0.5, y1: e.sy + r + 19 + boxH },
              leader: { x: e.sx, y: e.sy + r + 18 },
            },
            // 10. Nudged upper with delicate leader tick
            {
              drawX: e.sx,
              drawY: e.sy - r - 21,
              align: 'center',
              box: { x0: e.sx - boxW * 0.5, y0: e.sy - r - 17 - boxH, x1: e.sx + boxW * 0.5, y1: e.sy - r - 17 },
              leader: { x: e.sx, y: e.sy - r - 16 },
            },
            // 11. Nudged right with leader
            {
              drawX: e.sx + r + 22,
              drawY: e.sy + 4,
              align: 'left',
              box: { x0: e.sx + r + 20, y0: e.sy - boxH * 0.5, x1: e.sx + r + 20 + boxW, y1: e.sy + boxH * 0.5 },
              leader: { x: e.sx + r + 18, y: e.sy },
            },
            // 12. Nudged left with leader
            {
              drawX: e.sx - r - 22,
              drawY: e.sy + 4,
              align: 'right',
              box: { x0: e.sx - r - 20 - boxW, y0: e.sy - boxH * 0.5, x1: e.sx - r - 20, y1: e.sy + boxH * 0.5 },
              leader: { x: e.sx - r - 18, y: e.sy },
            },
          ]

          let chosen: (typeof candidates)[number] | null = null
          for (const cand of candidates) {
            // Keep cleanly inside viewport bounds
            if (cand.box.x0 < 8 || cand.box.x1 > cw - 8 || cand.box.y0 < 8 || cand.box.y1 > ch - 8) {
              continue
            }
            // Check against placed labels
            let collides = false
            for (const pb of placedBoxes) {
              if (boxesOverlap(cand.box, pb, 5, 3)) {
                collides = true
                break
              }
            }
            if (collides) continue

            // Check against OTHER node glyphs
            for (const gb of nodeGlyphBoxes) {
              if (gb.id === e.sn.id) continue
              if (boxesOverlap(cand.box, gb.box, 2, 2)) {
                collides = true
                break
              }
            }
            if (!collides) {
              chosen = cand
              break
            }
          }

          // Focal (selected or hovered) node ALWAYS gets a label even in tight clusters
          if (!chosen && isFocal) {
            const fallback = candidates[1] // above center
            const clampedX = Math.max(boxW * 0.5 + 10, Math.min(cw - boxW * 0.5 - 10, fallback.drawX))
            const clampedY = Math.max(boxH + 10, Math.min(ch - 10, fallback.drawY))
            chosen = {
              drawX: clampedX,
              drawY: clampedY,
              align: 'center',
              box: {
                x0: clampedX - boxW * 0.5,
                y0: clampedY - boxH + 3,
                x1: clampedX + boxW * 0.5,
                y1: clampedY + 3,
              },
            }
          }

          if (chosen) {
            placedBoxes.push(chosen.box)
            placedLabels.push({
              entry: e,
              text,
              drawX: chosen.drawX,
              drawY: chosen.drawY,
              align: chosen.align,
              box: chosen.box,
              leaderTo: chosen.leader,
              fontWeight,
              fontSize,
            })
          }
        }

        // Paint non-focal labels first, then focal (hovered / selected) on very top
        const renderLabels = [...placedLabels].sort((a, b) => {
          const af = a.entry.isSel || a.entry.isHover ? 1 : 0
          const bf = b.entry.isSel || b.entry.isHover ? 1 : 0
          return af - bf
        })

        for (const item of renderLabels) {
          const { entry, text, drawX, drawY, align, box, leaderTo, fontWeight, fontSize } = item
          const isFocal = entry.isSel || entry.isHover

          ctx.save()

          // Optional delicate leader tick if nudged outward
          if (leaderTo) {
            const ang = Math.atan2(leaderTo.y - entry.sy, leaderTo.x - entry.sx)
            const startR = entry.r + (entry.isSel ? 10 : 3)
            ctx.strokeStyle = pal.leaderLine
            ctx.lineWidth = 0.85
            ctx.beginPath()
            ctx.moveTo(entry.sx + Math.cos(ang) * startR, entry.sy + Math.sin(ang) * startR)
            ctx.lineTo(leaderTo.x, leaderTo.y)
            ctx.stroke()
          }

          ctx.font = `${fontWeight} ${fontSize}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`
          ctx.textAlign = align
          ctx.textBaseline = 'alphabetic'

          if (isFocal) {
            // Crisp archival backing slip for hovered/selected concept
            const px = box.x0 - 2
            const py = box.y0 - 1
            const pw = box.x1 - box.x0 + 4
            const ph = box.y1 - box.y0 + 2
            const rad = 4
            ctx.fillStyle = pal.pillBg
            ctx.strokeStyle = entry.isSel ? pal.pillBorder : pal.sepiaMajor
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.roundRect(px, py, pw, ph, rad)
            ctx.fill()
            ctx.stroke()

            ctx.fillStyle = pal.ink
            ctx.fillText(text, drawX, drawY)
          } else {
            // Cotton paper halo stroke behind crisp ink text (never obscured by armillary hairlines)
            ctx.lineJoin = 'round'
            ctx.lineWidth = 3.6
            ctx.strokeStyle = pal.paperFill
            ctx.strokeText(text, drawX, drawY)

            const [ir, ig, ib] = pal.inkRgb
            const textAlpha = Math.min(1, entry.alpha * 0.92)
            ctx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${textAlpha})`
            ctx.fillText(text, drawX, drawY)
          }

          ctx.restore()
        }
      }

      const scheduleDraw = () => {
        if (disposed || drawRaf !== 0) return
        drawRaf = requestAnimationFrame(drawFrame)
      }

      const cancelTween = () => {
        if (tweenRaf !== 0) {
          cancelAnimationFrame(tweenRaf)
          tweenRaf = 0
        }
      }

      // ------------------------------------------------------------------
      // 4. d3-zoom Setup + Short-Lived Smooth Camera Tweening
      // ------------------------------------------------------------------
      const sel = select(canvas)
      const zoomBehavior = zoom<HTMLCanvasElement, unknown>()
        .scaleExtent([0.42, 3.8])
        .on('start', (ev) => {
          // User interaction immediately yields any active programmatic camera tween
          if (ev.sourceEvent) cancelTween()
        })
        .on('zoom', (ev) => {
          eng.transform = ev.transform
          scheduleDraw()
        })

      sel.call(zoomBehavior)
      eng.zoomBehavior = zoomBehavior
      eng.scheduleDraw = scheduleDraw
      eng.cancelTween = cancelTween

      eng.animateTo = (target: ZoomTransform, durationMs = 260) => {
        cancelTween()
        const prefersReduced =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
        if (prefersReduced || durationMs <= 0) {
          sel.call(zoomBehavior.transform, target)
          return
        }
        const start = eng.transform
        const t0 = performance.now()
        const step = (now: number) => {
          if (disposed) {
            tweenRaf = 0
            return
          }
          const rawP = Math.min(1, (now - t0) / Math.max(1, durationMs))
          const ease = 1 - Math.pow(1 - rawP, 3)
          const cur = zoomIdentity
            .translate(start.x + (target.x - start.x) * ease, start.y + (target.y - start.y) * ease)
            .scale(start.k + (target.k - start.k) * ease)
          sel.call(zoomBehavior.transform, cur)
          if (rawP < 1) {
            tweenRaf = requestAnimationFrame(step)
          } else {
            tweenRaf = 0
          }
        }
        tweenRaf = requestAnimationFrame(step)
      }

      // Apply initial generous fitTransform & draw once
      const initTransform = computeFitTransform()
      sel.call(zoomBehavior.transform, initTransform)
      eng.transform = initTransform
      scheduleDraw()

      // ------------------------------------------------------------------
      // 5. Pointer Hit-Testing (Hover & Click)
      // ------------------------------------------------------------------
      const hitTest = (clientX: number, clientY: number): SimNode | null => {
        if (eng.simNodes.length === 0) return null
        const r = canvas.getBoundingClientRect()
        const sx = clientX - r.left
        const sy = clientY - r.top
        const t = eng.transform
        const wx = (sx - t.x) / t.k
        const wy = (sy - t.y) / t.k
        const hitRadius = 19 / t.k
        let best: SimNode | null = null
        let bestD2 = hitRadius * hitRadius
        for (const sn of eng.simNodes) {
          const dx = (sn.x ?? 0) - wx
          const dy = (sn.y ?? 0) - wy
          const d2 = dx * dx + dy * dy
          if (d2 < bestD2) {
            bestD2 = d2
            best = sn
          }
        }
        return best
      }

      let downX = 0
      let downY = 0

      const onPointerDown = (e: PointerEvent) => {
        downX = e.clientX
        downY = e.clientY
      }

      const onPointerMove = (e: PointerEvent) => {
        const hit = hitTest(e.clientX, e.clientY)
        const nextHoverId = hit?.id ?? null
        if (nextHoverId !== eng.hoveredId) {
          eng.hoveredId = nextHoverId
          canvas.style.cursor = nextHoverId ? 'pointer' : 'grab'
          onHoverRef.current?.(hit ? hit.data : null)
          scheduleDraw()
        }
      }

      const onPointerLeave = () => {
        if (eng.hoveredId !== null) {
          eng.hoveredId = null
          canvas.style.cursor = 'grab'
          onHoverRef.current?.(null)
          scheduleDraw()
        }
      }

      const onClick = (e: MouseEvent) => {
        if (e.defaultPrevented) return
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return
        const hit = hitTest(e.clientX, e.clientY)
        onSelectRef.current(hit ? hit.data : null)
      }

      canvas.addEventListener('pointerdown', onPointerDown)
      canvas.addEventListener('pointermove', onPointerMove)
      canvas.addEventListener('pointerleave', onPointerLeave)
      canvas.addEventListener('click', onClick)

      // ------------------------------------------------------------------
      // 6. ResizeObserver & Theme MutationObserver (Paper <-> Night Lamp)
      // ------------------------------------------------------------------
      const ro = new ResizeObserver(() => {
        const prevW = eng.width
        const prevH = eng.height
        const { w: nw, h: nh } = syncSize()
        if (prevW > 0 && prevH > 0 && (nw !== prevW || nh !== prevH)) {
          const cur = eng.transform
          const shifted = zoomIdentity
            .translate(cur.x + (nw - prevW) * 0.5, cur.y + (nh - prevH) * 0.5)
            .scale(cur.k)
          sel.call(zoomBehavior.transform, shifted)
        } else {
          scheduleDraw()
        }
      })
      ro.observe(wrap)

      const mo = new MutationObserver(() => {
        eng.palette = resolvePalette()
        scheduleDraw()
      })
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      })

      return () => {
        disposed = true
        if (drawRaf !== 0) cancelAnimationFrame(drawRaf)
        cancelTween()
        ro.disconnect()
        mo.disconnect()
        sim.stop()
        canvas.removeEventListener('pointerdown', onPointerDown)
        canvas.removeEventListener('pointermove', onPointerMove)
        canvas.removeEventListener('pointerleave', onPointerLeave)
        canvas.removeEventListener('click', onClick)
        sel.on('.zoom', null)
      }
    }, [nodes, edges, clusters])

    return (
      <div ref={wrapRef} className="constellation-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="constellation-canvas"
          role="img"
          aria-label="个人知识星图（铜版浑天仪知识关联图谱）"
        />
      </div>
    )
  },
)

export default ConstellationCanvas
