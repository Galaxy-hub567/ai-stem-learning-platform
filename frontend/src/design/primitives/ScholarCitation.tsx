import React from 'react'
import { motion } from 'motion/react'
import { SPRING_TACTILE, TAP_PRESS } from '../motion'
import { OriginPopover, type PopoverAlign, type PopoverSide } from './OriginPopover'

export type ScholarCitationVariant = 'vermilion' | 'indigo' | 'brass' | 'emerald'

export interface ScholarCitationProps {
  /** Marker text on the inline chip, e.g. `注 1`, `来源 2`, `定理 3` */
  marker?: string
  /** Shorthand index rendered as `注 ${index}` when `marker` is omitted */
  index?: number | string
  /** Archival slip title (rendered in serif) */
  title: string
  /** Source book, theorem, equation, or verification kernel label */
  source?: string
  /** Optional page, section, or coordinate locator badge */
  location?: string
  /** Quotation or scholarly explanation body */
  quote?: React.ReactNode
  /** Optional sepia marginalia footnote below the quote */
  note?: React.ReactNode
  /** Optional rich extra content inside the archival slip */
  children?: React.ReactNode
  variant?: ScholarCitationVariant
  side?: PopoverSide
  align?: PopoverAlign
  openOnHover?: boolean
  className?: string
  slipClassName?: string
}

const CITATION_COLOR_MAP: Record<ScholarCitationVariant, string> = {
  vermilion: 'var(--vermilion)',
  indigo: 'var(--indigo)',
  brass: 'var(--brass)',
  emerald: 'var(--emerald)',
}

export function ScholarCitation({
  marker,
  index,
  title,
  source,
  location,
  quote,
  note,
  children,
  variant = 'vermilion',
  side = 'top',
  align = 'center',
  openOnHover = false,
  className,
  slipClassName,
}: ScholarCitationProps): React.JSX.Element {
  const displayMarker =
    marker ?? (index !== undefined ? `注 ${index}` : '注 1')

  const colorStyle = {
    '--citation-color': CITATION_COLOR_MAP[variant],
  } as React.CSSProperties

  const chip = (
    <motion.button
      type="button"
      className={['orrery-citation-chip', className].filter(Boolean).join(' ')}
      style={colorStyle}
      whileTap={TAP_PRESS}
      transition={SPRING_TACTILE}
      aria-label={`${displayMarker} ${title}`}
    >
      {displayMarker}
    </motion.button>
  )

  return (
    <OriginPopover
      trigger={chip}
      nativeButton
      side={side}
      align={align}
      sideOffset={8}
      openOnHover={openOnHover}
      ariaLabel={title}
      contentClassName={['orrery-citation-slip', slipClassName]
        .filter(Boolean)
        .join(' ')}
      contentStyle={colorStyle}
      sound="click"
    >
      <div className="orrery-citation-slip__rule" aria-hidden="true" />
      <div className="orrery-citation-slip__body">
        <div className="orrery-citation-slip__head">
          <span className="orrery-citation-slip__marker">{displayMarker}</span>
          <h4 className="orrery-citation-slip__title">{title}</h4>
        </div>

        {quote !== undefined && quote !== null && (
          <div className="orrery-citation-slip__quote">{quote}</div>
        )}

        {children}

        {note !== undefined && note !== null && (
          <div className="orrery-marginalia">{note}</div>
        )}

        {(source || location) && (
          <div className="orrery-citation-slip__meta">
            <span>{source ?? ''}</span>
            {location && (
              <span className="orrery-citation-slip__loc">{location}</span>
            )}
          </div>
        )}
      </div>
    </OriginPopover>
  )
}
