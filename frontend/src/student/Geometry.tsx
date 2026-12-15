import { memo } from 'react'

// Project a Gaussian surface into an oblique coordinate system, drawing from back to front.
const point = (x: number, y: number) => {
  const r2 = x * x + y * y
  const h = Math.exp(-r2 * 0.84) * 117
  return [(262 + (x - y) * 36).toFixed(2), (137 + (x + y) * 12 - h).toFixed(2)].join(',')
}

const rows = Array.from({ length: 33 }, (_, i) => -2 + i / 8)
const mesh = rows.slice(0, -1).map((x, i) => {
  const a = rows.map((y) => point(x, y))
  const b = rows.map((y) => point(x + 1 / 8, y))
  return (
    <g key={i}>
      <polygon
        points={[...a, ...[...b].reverse()].join(' ')}
        fill={i > 15 ? '#e6f3ff' : '#f1f8ff'}
        fillOpacity=".94"
      />
      <path d={'M' + a.join(' L') + ' M' + b.join(' L') + a.map((p, n) => ' M' + p + ' L' + b[n]).join('')} />
    </g>
  )
})
export const Geometry = memo(function Geometry() {
  return (
    <svg className="geometry" viewBox="0 0 500 220" fill="none" aria-hidden="true">
      <defs>
        <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".85" fill="#accded" />
        </pattern>
        <marker id="arrow" markerWidth="7" markerHeight="7" refX="5" refY="3" orient="auto">
          <path d="M0 0L6 3L0 6" stroke="#709bc5" strokeWidth="1" />
        </marker>
      </defs>
      <path d="M55 12H510V212H55z" fill="url(#dots)" opacity=".62" />
      <g stroke="#aecfed" strokeWidth=".8" strokeDasharray="4 4">
        <path d="M46 70l414 138M106 196L471 74M262 4V207" />
        <path d="M97 137l165-55 165 55-165 55z" />
        <ellipse cx="267" cy="107" rx="193" ry="61" transform="rotate(-19 267 107)" />
      </g>
      <g stroke="#4b99df" strokeWidth=".68" strokeLinejoin="round">
        {mesh}
      </g>
      <g stroke="#709bc5" strokeWidth="1" markerEnd="url(#arrow)">
        <path d="M262 185l-29 10M262 185l30 10" />
        <path d="M118 137L70 153M406 137l46 15M262 20V6" />
      </g>
      <path d="M85 166C97 204 219 183 313 150S459 77 449 44" stroke="#276cc2" strokeWidth="1.25" />
      <circle cx="388" cy="119" r="4.7" fill="#177ed8" stroke="white" strokeWidth="1.5" />
      <circle cx="262" cy="20" r="3.3" fill="#177ed8" />
      <g fill="#517ca7" fontFamily="Georgia, serif" fontStyle="italic" fontSize="15">
        <text x="56" y="161">
          y
        </text>
        <text x="460" y="160">
          x
        </text>
        <text x="271" y="16">
          z
        </text>
        <text x="101" y="58">
          f (x, y)
        </text>
      </g>
      <g stroke="#478ed0" strokeWidth="1.2">
        <path d="M154 18v10m-5-5h10M363 184v10m-5-5h10M54 102v8m-4-4h8" />
      </g>
    </svg>
  )
})
