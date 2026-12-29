import type { PlateSubject } from './plateReadings'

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
