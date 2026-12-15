import { memo } from 'react'

// A contour field generated from overlapping peaks, with two orbital tracks.
export const Geometry = memo(function Geometry() {
  return (
    <svg
      className="geometry"
      viewBox="0 0 1160 300"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ridge" x1="0" x2="1">
          <stop stopColor="var(--primary)" stopOpacity="0" />
          <stop offset=".4" stopColor="var(--primary)" />
          <stop offset=".68" stopColor="var(--blue)" />
          <stop offset="1" stopColor="var(--teal)" />
        </linearGradient>
        <radialGradient id="dawn">
          <stop stopColor="var(--blue)" stopOpacity=".44" />
          <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="765" cy="140" rx="425" ry="220" fill="url(#dawn)" />
      {Array.from({ length: 170 }, (_, i) => (
        <circle
          key={i}
          cx={230 + ((i * 109.27) % 930)}
          cy={(i * i * 9.417) % 285}
          r={i % 11 === 0 ? 1.5 : 0.75}
          fill="var(--ink)"
          opacity={0.15 + (i % 7) / 12}
        />
      ))}
      <g stroke="url(#ridge)" strokeWidth=".85">
        {Array.from({ length: 50 }, (_, i) => {
          const points = Array.from({ length: 188 }, (_, j) => {
            const x = j * 5 + 230
            const y =
              213 +
              i * 1.35 +
              Math.sin(x / 84 + i / 13) * 24 -
              (125 - i * 1.4) * Math.exp(-(((x - 738 - i * 3) / 84) ** 2)) -
              62 * Math.exp(-(((x - 1100 + i * 2) / 110) ** 2)) +
              Math.sin(x / 32 - i * 0.048) * 9
            return x + ',' + y.toFixed(1)
          })
          return <polyline key={i} points={points.join(' ')} opacity={0.62 - i * 0.01} />
        })}
      </g>
      <g transform="rotate(-18 794 127)" stroke="var(--blue)" opacity=".6">
        <ellipse cx="794" cy="127" rx="332" ry="73" strokeWidth=".75" />
        <ellipse cx="794" cy="127" rx="376" ry="98" strokeDasharray="3 6" strokeWidth=".75" />
        <circle cx="596" cy="68" r="3" fill="var(--ink)" />
        <circle cx="555" cy="203" r="2" fill="var(--blue)" />
      </g>
    </svg>
  )
})
