/** A meridian globe, rendered in the surrounding text colour. */
export default function BrandMark({
  size = 24, className = '', animated = false,
}: { size?: number; className?: string; animated?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor"
      strokeWidth="1.85" className={className + (animated ? ' orrery-mark-pulse' : '')} aria-hidden="true">
      <g transform="rotate(32 16 16)">
        <circle cx="16" cy="16" r="13.6" />
        <ellipse cx="16" cy="16" rx="7.4" ry="13.6" />
        <path d="M16 2.4v27.2M2.4 16h27.2" />
      </g>
    </svg>
  )
}
