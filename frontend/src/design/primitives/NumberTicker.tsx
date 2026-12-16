import React, { useMemo } from 'react'
import NumberFlow, {
  NumberFlowGroup,
  type Format,
  type Trend,
} from '@number-flow/react'

export type { Format as NumberTickerFormat, Trend as NumberTickerTrend }

export interface NumberTickerProps {
  value: number
  format?: Format
  locales?: Intl.LocalesArgument
  prefix?: string
  suffix?: string
  trend?: Trend
  animated?: boolean
  respectMotionPreference?: boolean
  willChange?: boolean
  /** Rendered when `value` is NaN or infinite */
  fallback?: string
  className?: string
  style?: React.CSSProperties
}

function canUseNumberFlow(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof customElements !== 'undefined' &&
    typeof HTMLElement !== 'undefined'
  )
}

function formatStaticNumber(
  value: number,
  locales?: Intl.LocalesArgument,
  format?: Format,
): string {
  try {
    return new Intl.NumberFormat(locales, format).format(value)
  } catch {
    return String(value)
  }
}

/**
 * SSR-safe wrapper around `@number-flow/react`.
 * - In Node SSR / unit tests (`typeof window === 'undefined'`), renders a plain
 *   `tabular-nums` `<span>` with identical `Intl.NumberFormat` output.
 * - In the browser, animates telemetry numerals smoothly with `NumberFlow`
 *   while honoring `prefers-reduced-motion`.
 */
export function NumberTicker({
  value,
  format,
  locales,
  prefix,
  suffix,
  trend,
  animated = true,
  respectMotionPreference = true,
  willChange = false,
  fallback = '—',
  className,
  style,
}: NumberTickerProps): React.JSX.Element {
  const isFiniteVal = Number.isFinite(value)
  const useLiveFlow = isFiniteVal && canUseNumberFlow()

  const mergedClasses = ['orrery-tabular', className].filter(Boolean).join(' ')
  const mergedStyle: React.CSSProperties = {
    fontVariantNumeric: 'tabular-nums',
    ...style,
  }

  const staticFormatted = useMemo(() => {
    if (!isFiniteVal) return fallback
    return `${prefix ?? ''}${formatStaticNumber(value, locales, format)}${suffix ?? ''}`
  }, [fallback, format, isFiniteVal, locales, prefix, suffix, value])

  if (!useLiveFlow) {
    return (
      <span className={mergedClasses} style={mergedStyle}>
        {staticFormatted}
      </span>
    )
  }

  return (
    <NumberFlow
      value={value}
      format={format}
      locales={locales}
      prefix={prefix}
      suffix={suffix}
      trend={trend}
      animated={animated}
      respectMotionPreference={respectMotionPreference}
      willChange={willChange}
      className={mergedClasses}
      style={mergedStyle}
    />
  )
}

export function NumberTickerGroup({
  children,
}: {
  children: React.ReactNode
}): React.JSX.Element {
  if (!canUseNumberFlow()) {
    return <>{children}</>
  }
  return <NumberFlowGroup>{children}</NumberFlowGroup>
}
