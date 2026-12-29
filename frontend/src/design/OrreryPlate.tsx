import { useEffect, useRef } from 'react'

// The print is drawn once per theme at a fixed resolution. No clock or animation loop.
export function OrreryPlate({ dark }: { dark: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const ink = dark ? '#fffaf4' : '#191731'
    const ground = dark ? '#0d0c0c' : '#fff'
    const accent = dark ? '#ff632c' : '#5832d8'
    const tau = 2 * Math.PI
    let seed = 1091
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    ctx.setTransform(2, 0, 0, 2, 0, 0)
    ctx.clearRect(0, 0, 760, 484)
    function disc(x: number, y: number, r: number, color: string) {
      ctx!.beginPath()
      ctx!.arc(x, y, r, 0, tau)
      ctx!.fillStyle = color
      ctx!.fill()
    }
    // Polar halftone: vary the dot area with the surface normal and reflected rim.
    function globe(cx: number, cy: number, radius: number, spacing: number) {
      disc(cx, cy, radius, ground)
      ctx!.save()
      ctx!.translate(cx, cy)
      ctx!.rotate(-0.42)
      ctx!.clip()
      ctx!.fillStyle = ink
      ctx!.beginPath()
      for (let j = -radius; j <= radius; j += spacing) {
        for (let i = -radius; i <= radius; i += spacing) {
          const x = i / radius, y = j / radius
          const z2 = 1 - x * x - y * y
          if (z2 < 0) continue
          const z = Math.sqrt(z2)
          const light = Math.max(0, -.24 * x - .87 * y + .36 * z)
          const density = .075 + .73 * light + .37 * (1 - z) ** 3 + .035 * random()
          const size = spacing * Math.min(.77, density)
          ctx!.moveTo(i + size, j)
          ctx!.arc(i, j, size, 0, tau)
        }
      }
      ctx!.fill()
      ctx!.restore()
    }
    // A sparse field of printing squares fading out at the edges.
    for (let i = 0; i < 760; i += 16) for (let j = 0; j < 484; j += 16) {
      const fade = 1 - ((i - 395) / 374) ** 2 - ((j - 241) / 236) ** 2
      if (fade <= 0) continue
      ctx.fillStyle = dark ? '#f6eee7' : '#7967ed'
      ctx.globalAlpha = fade * (random() > .915 ? .33 : .015 + random() * .075)
      ctx.fillRect(i, j, 12.5, 12.5)
    }
    ctx.globalAlpha = 1
    const cx = 404, cy = 227
    function ring(rx: number, ry: number, tilt: number, front: boolean, width: number, color: string) {
      ctx!.beginPath()
      ctx!.ellipse(cx, cy, rx, ry, tilt, front ? 0 : Math.PI, front ? Math.PI : tau)
      ctx!.strokeStyle = color
      ctx!.lineWidth = width
      ctx!.stroke()
    }
    const rings = [[298,74,-.36,1.4],[282,67,-.36,.65],[226,48,-.36,1],[181,174,-.36,.65],[217,75,1.07,.8]]
    for (const [rx,ry,t,w] of rings) ring(rx,ry,t,false,w,ink)
    globe(cx, cy, 135, 3.6)
    for (const [rx,ry,t,w] of rings) {
      ring(rx,ry,t,true,w + 2.5,ground)
      ring(rx,ry,t,true,w,ink)
    }
    globe(168, 343, 30, 2.25)
    globe(600, 126, 22, 1.9)
    disc(527, 249, 10, accent)
    disc(286, 88, 6, accent)
    for (const [x,y] of [[177,145],[614,329],[107,260],[484,37],[697,177],[320,420]]) {
      ctx.fillStyle = ink
      ctx.fillRect(x-5,y,11,1)
      ctx.fillRect(x,y-5,1,11)
    }
  }, [dark])
  return <canvas className="orbit-print" width="1520" height="968" ref={ref} aria-hidden="true" />
}

export type PlateSubject = 'math' | 'physics' | 'chemistry'

export function SubjectPrint({ subject }: { subject: PlateSubject }) {
  const lines = Array.from({ length: 19 }, (_, i) => i - 9)
  return (
    <svg viewBox="0 0 360 148" className="subject-print" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round" transform="translate(180 74)">
        {subject === 'math' && lines.map(i => (
          <g key={i} transform="scale(.86 .86)">
            <path d={`M${-70 + i * 4} ${-19 + i * 6} L${70 + i * 4} ${19 - i * 3}`} />
            <path d={`M${i * 70 / 9 - 36} ${-13.5 + i * 119 / 18} L${i * 70 / 9 + 36} ${13.5 - i * 43 / 18}`} />
          </g>
        ))}
        {subject === 'physics' && <g transform="rotate(-30)">
          {lines.map(i => <ellipse key={i} rx="33" ry="43" cx={i * 5} transform={`rotate(${i * 4} ${i * 5} 0)`} />)}
          <circle r="7" fill="currentColor"/><path d="M-97 0H97" strokeDasharray="3 4"/>
        </g>}
        {subject === 'chemistry' && <g>
          {[0,60,120,180,240,300].map(a => <g key={a} transform={`rotate(${a})`}>
            <path d="M0 -56L48.5 -28 0 0Z M0 -56L-24.25 -14 24.25 -14Z"/>
            <circle cy="-56" r="4" fill="currentColor"/><circle cx="24.25" cy="-14" r="2.7" fill="currentColor"/>
          </g>)}
        </g>}
      </g>
    </svg>
  )
}
