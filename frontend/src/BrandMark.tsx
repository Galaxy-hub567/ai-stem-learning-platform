import { useId } from 'react'

/**
 * Official brand mark for Orrery — "The Quiet Orbit"
 * Co-designed & selected via Gemini × GPT-6.3 Astra multimodal jury (9.33/10).
 *
 * Geometry (1024 × 1024 Bauhaus grid):
 *   - Outer open circular frame (Pine-Jade #2D6A5B / #4FA389 dark)
 *   - Tilted -45° Keplerian orbital ellipse (Terracotta-Sienna #C96A42 / #DE8058 dark)
 *   - Topologically linked alternating over-under negative-space weave via true SVG masks
 *   - Poised periapsis planet on the major axis (Warm Brass Gold #D49A3A / #E6B152 dark)
 *
 * Reads simultaneously as an abstract "O", a mechanical orrery, and scientific inquiry.
 */
export default function BrandMark({
  size = 24,
  className = '',
  animated = false,
}: {
  size?: number
  className?: string
  animated?: boolean
}) {
  const uid = useId().replace(/:/g, '')
  const jadeMaskId = `orrery-jade-mask-${uid}`
  const terraMaskId = `orrery-terra-mask-${uid}`
  // Optical thickening for tiny 16–22px sizes so strokes & negative-space gaps stay razor-sharp
  const isCompact = size <= 22
  const sw = isCompact ? 76 : 68
  const gapSw = isCompact ? 156 : 140
  const planetR = isCompact ? 80 : 76
  const planetCutR = isCompact ? 124 : 116

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className + (animated ? ' orrery-mark-pulse' : '')}
      aria-hidden="true"
    >
      <defs>
        {/* Punch upper-left crossing (~8:15) so Terracotta passes cleanly OVER Pine-Jade */}
        <mask id={jadeMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
          <rect width="1024" height="1024" fill="white" />
          <path
            d="M 119.0 449.4 A 416 186 0 0 1 353.7 353.2"
            transform="rotate(-45 496 528)"
            stroke="black"
            strokeWidth={gapSw}
            strokeLinecap="butt"
          />
        </mask>

        {/* Punch lower crossing (~6:45) so Pine-Jade passes OVER Terracotta + clear radial halo around Brass planet */}
        <mask id={terraMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
          <rect width="1024" height="1024" fill="white" />
          <path
            d="M 500.1 851.8 A 340 340 0 0 1 284.5 764.7"
            stroke="black"
            strokeWidth={gapSw}
            strokeLinecap="butt"
          />
          <circle cx="790" cy="234" r={planetCutR} fill="black" />
        </mask>
      </defs>

      {/* Outer open circular orbit (270° counter-clockwise from 12 o'clock to 3 o'clock) */}
      <path
        d="M 512 172 A 340 340 0 1 0 852 512"
        stroke="var(--orrery-jade, #2D6A5B)"
        strokeWidth={sw}
        strokeLinecap="butt"
        mask={`url(#${jadeMaskId})`}
      />

      {/* Tilted -45° Keplerian elliptical orbit */}
      <ellipse
        cx="496"
        cy="528"
        rx="416"
        ry="186"
        transform="rotate(-45 496 528)"
        stroke="var(--orrery-terra, #C96A42)"
        strokeWidth={sw}
        mask={`url(#${terraMaskId})`}
      />

      {/* Poised Brass Gold planet aligned on the major axis at the periapsis opening */}
      <circle cx="790" cy="234" r={planetR} fill="var(--orrery-brass, #D49A3A)" />
    </svg>
  )
}
