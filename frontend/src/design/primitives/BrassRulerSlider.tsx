import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Slider } from '@base-ui/react/slider'
import { motion } from 'motion/react'
import { useTactileFeedback } from '../feedback'
import { SPRING_THUMB, useHoverCapable } from '../motion'

export type BrassRulerSliderAccent = 'brass' | 'indigo' | 'vermilion' | 'emerald'

export interface BrassRulerSliderProps {
  value: number
  min: number
  max: number
  step?: number
  largeStep?: number
  onChange: (value: number) => void
  onValueCommit?: (value: number) => void
  label: React.ReactNode
  ariaLabel?: string
  /** Optional italic serif scientific variable symbol (e.g. `T`, `k`, `B`, `ω`) */
  symbol?: React.ReactNode
  /** Unit appended to readout (e.g. `K`, `×`, `atm`, `m/s`) */
  unit?: string
  /** Fixed decimal places; auto-inferred from `step` when omitted */
  precision?: number
  /** Custom value formatter for display readout */
  formatValue?: (value: number) => string
  /** Number of major ruler intervals across track (default 4 → 5 major ticks) */
  tickCount?: number
  showTicks?: boolean
  showBounds?: boolean
  /** Click the readout to type an exact numeric value (default true) */
  editable?: boolean
  accent?: BrassRulerSliderAccent
  disabled?: boolean
  hint?: React.ReactNode
  className?: string
  id?: string
}

const ACCENT_VAR_MAP: Record<BrassRulerSliderAccent, string> = {
  brass: 'var(--brass)',
  indigo: 'var(--indigo)',
  vermilion: 'var(--vermilion)',
  emerald: 'var(--emerald)',
}

function inferPrecision(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0
  const text = step.toString()
  if (text.includes('e-')) {
    const [, exp] = text.split('e-')
    return Math.min(6, Number.parseInt(exp ?? '0', 10) || 0)
  }
  const dot = text.indexOf('.')
  return dot === -1 ? 0 : Math.min(6, text.length - dot - 1)
}

function clampAndSnap(raw: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, raw))
  if (!Number.isFinite(step) || step <= 0) return clamped
  const stepsFromMin = Math.round((clamped - min) / step)
  const snapped = min + stepsFromMin * step
  const precision = Math.max(inferPrecision(step), inferPrecision(min))
  const fixed = Number(snapped.toFixed(Math.min(8, precision + 2)))
  return Math.min(max, Math.max(min, fixed))
}

export function BrassRulerSlider({
  value,
  min,
  max,
  step = 1,
  largeStep,
  onChange,
  onValueCommit,
  label,
  ariaLabel,
  symbol,
  unit,
  precision,
  formatValue,
  tickCount,
  showTicks = true,
  showBounds = false,
  editable = true,
  accent = 'brass',
  disabled = false,
  hint,
  className,
  id,
}: BrassRulerSliderProps): React.JSX.Element {
  const reactId = useId()
  const labelId = id ? `${id}-label` : `orrery-slider-label-${reactId}`
  const feedback = useTactileFeedback()
  const canHover = useHoverCapable()

  const safeStep = step > 0 && Number.isFinite(step) ? step : 1
  const safeMax = max > min ? max : min + safeStep
  const clampedValue = Math.min(safeMax, Math.max(min, Number.isFinite(value) ? value : min))
  const resolvedPrecision = precision ?? inferPrecision(safeStep)
  const resolvedLargeStep = largeStep ?? Math.min(safeMax - min, safeStep * 10)

  const [isThumbHover, setIsThumbHover] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [draftText, setDraftText] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const lastStepIndexRef = useRef<number>(Math.round((clampedValue - min) / safeStep))

  useEffect(() => {
    lastStepIndexRef.current = Math.round((clampedValue - min) / safeStep)
  }, [clampedValue, min, safeStep])

  const formattedNumber = useMemo(() => {
    if (formatValue) return formatValue(clampedValue)
    return clampedValue.toFixed(resolvedPrecision)
  }, [clampedValue, formatValue, resolvedPrecision])

  const ticks = useMemo(() => {
    if (!showTicks) return []
    const totalDiscreteSteps = (safeMax - min) / safeStep
    const useDiscrete =
      tickCount === undefined &&
      Number.isInteger(Number(totalDiscreteSteps.toFixed(6))) &&
      totalDiscreteSteps >= 2 &&
      totalDiscreteSteps <= 10

    if (useDiscrete) {
      const count = Math.round(totalDiscreteSteps)
      return Array.from({ length: count + 1 }, (_, i) => ({
        pct: (i / count) * 100,
        major: true,
      }))
    }

    const majorIntervals = Math.max(2, Math.min(10, tickCount ?? 4))
    const subDivisions = 4
    const total = majorIntervals * subDivisions
    return Array.from({ length: total + 1 }, (_, i) => ({
      pct: (i / total) * 100,
      major: i % subDivisions === 0,
    }))
  }, [min, safeMax, safeStep, showTicks, tickCount])

  const handleSliderChange = useCallback(
    (nextVal: number) => {
      const snapped = clampAndSnap(nextVal, min, safeMax, safeStep)
      const stepIndex = Math.round((snapped - min) / safeStep)
      if (stepIndex !== lastStepIndexRef.current) {
        lastStepIndexRef.current = stepIndex
        feedback.detent()
      }
      onChange(snapped)
    },
    [feedback, min, onChange, safeMax, safeStep],
  )

  const handleSliderCommit = useCallback(
    (nextVal: number) => {
      const snapped = clampAndSnap(nextVal, min, safeMax, safeStep)
      onValueCommit?.(snapped)
    },
    [min, onValueCommit, safeMax, safeStep],
  )

  const startEditing = useCallback(() => {
    if (!editable || disabled) return
    setDraftText(clampedValue.toFixed(resolvedPrecision))
    setIsEditing(true)
    feedback.click()
  }, [clampedValue, disabled, editable, feedback, resolvedPrecision])

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus()
      inputRef.current.select()
    }
  }, [isEditing])

  const commitDraft = useCallback(() => {
    const parsed = Number.parseFloat(draftText.trim())
    setIsEditing(false)
    if (!Number.isFinite(parsed)) return
    const next = clampAndSnap(parsed, min, safeMax, safeStep)
    if (next !== clampedValue) {
      feedback.click()
      onChange(next)
      onValueCommit?.(next)
    }
  }, [clampedValue, draftText, feedback, min, onChange, onValueCommit, safeMax, safeStep])

  const cancelDraft = useCallback(() => {
    setIsEditing(false)
  }, [])

  const handleInputKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        commitDraft()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        cancelDraft()
      }
    },
    [cancelDraft, commitDraft],
  )

  const accessibleName =
    ariaLabel ?? (typeof label === 'string' ? label : '数值参数滑块')

  const rootStyle = {
    '--slider-accent': ACCENT_VAR_MAP[accent],
  } as React.CSSProperties

  return (
    <div
      className={['orrery-brass-slider', className].filter(Boolean).join(' ')}
      data-disabled={disabled ? 'true' : undefined}
      style={rootStyle}
    >
      <div className="orrery-brass-slider__header">
        <span id={labelId} className="orrery-brass-slider__label">
          {symbol !== undefined && symbol !== null && (
            <span className="orrery-brass-slider__symbol">{symbol}</span>
          )}
          <span>{label}</span>
        </span>

        {isEditing ? (
          <input
            ref={inputRef}
            type="text"
            inputMode="decimal"
            aria-label={`${accessibleName} 精确输入`}
            className="orrery-brass-slider__input"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={handleInputKeyDown}
          />
        ) : (
          <button
            type="button"
            className="orrery-brass-slider__readout"
            data-editable={editable && !disabled ? 'true' : 'false'}
            disabled={disabled || !editable}
            onClick={startEditing}
            title={editable && !disabled ? '点击输入精确数值' : undefined}
            aria-label={
              editable
                ? `${accessibleName} 当前值 ${formattedNumber}${unit ?? ''}，点击编辑`
                : `${accessibleName} 当前值 ${formattedNumber}${unit ?? ''}`
            }
          >
            <span>{formattedNumber}</span>
            {unit && <span className="orrery-brass-slider__unit">{unit}</span>}
          </button>
        )}
      </div>

      <Slider.Root
        id={id}
        value={clampedValue}
        min={min}
        max={safeMax}
        step={safeStep}
        largeStep={resolvedLargeStep}
        disabled={disabled}
        aria-labelledby={labelId}
        onValueChange={handleSliderChange}
        onValueCommitted={handleSliderCommit}
      >
        <Slider.Control
          className="orrery-brass-slider__control"
          onPointerEnter={() => setIsThumbHover(true)}
          onPointerLeave={() => setIsThumbHover(false)}
        >
          <Slider.Track className="orrery-brass-slider__track">
            <Slider.Indicator className="orrery-brass-slider__indicator" />
            {showTicks && ticks.length > 0 && (
              <div className="orrery-brass-slider__ticks" aria-hidden="true">
                {ticks.map((tick, idx) => (
                  <span
                    key={idx}
                    className={
                      tick.major
                        ? 'orrery-brass-slider__tick orrery-brass-slider__tick--major'
                        : 'orrery-brass-slider__tick'
                    }
                    style={{ left: `${tick.pct}%` }}
                  />
                ))}
              </div>
            )}
            <Slider.Thumb
              index={0}
              aria-label={accessibleName}
              getAriaValueText={() => `${formattedNumber}${unit ? ` ${unit}` : ''}`}
              className="orrery-brass-slider__thumb-anchor"
              render={(thumbProps, thumbState) => (
                <div {...thumbProps}>
                  {thumbProps.children}
                  <motion.span
                    aria-hidden="true"
                    className="orrery-brass-slider__diamond"
                    animate={{
                      rotate: 45,
                      scale: thumbState.dragging
                        ? 1.26
                        : isThumbHover && canHover
                          ? 1.12
                          : 1,
                    }}
                    transition={SPRING_THUMB}
                  />
                </div>
              )}
            />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>

      {showBounds && (
        <div className="orrery-brass-slider__bounds" aria-hidden="true">
          <span>
            {min.toFixed(resolvedPrecision)}
            {unit ?? ''}
          </span>
          <span>
            {safeMax.toFixed(resolvedPrecision)}
            {unit ?? ''}
          </span>
        </div>
      )}

      {hint !== undefined && hint !== null && (
        <div className="orrery-brass-slider__hint">{hint}</div>
      )}
    </div>
  )
}
