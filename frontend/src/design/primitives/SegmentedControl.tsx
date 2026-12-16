import React, { useCallback, useId, useRef } from 'react'
import { motion } from 'motion/react'
import { useTactileFeedback } from '../feedback'
import { SPRING_TAB, TAP_SUBTLE } from '../motion'

export interface SegmentedControlOption<T extends string = string> {
  value: T
  label: React.ReactNode
  icon?: React.ReactNode
  badge?: React.ReactNode
  disabled?: boolean
  title?: string
  ariaLabel?: string
}

export type SegmentedControlSize = 'xs' | 'sm' | 'md'
export type SegmentedControlTone = 'paper' | 'indigo' | 'vermilion' | 'brass'

export interface SegmentedControlProps<T extends string = string> {
  options: ReadonlyArray<SegmentedControlOption<T>>
  value: T
  onChange: (value: T) => void
  layoutId?: string
  size?: SegmentedControlSize
  tone?: SegmentedControlTone
  fullWidth?: boolean
  ariaLabel?: string
  name?: string
  sound?: 'toggle' | 'click' | 'none'
  className?: string
}

export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  layoutId,
  size = 'sm',
  tone = 'paper',
  fullWidth = false,
  ariaLabel,
  name,
  sound = 'toggle',
  className,
}: SegmentedControlProps<T>): React.JSX.Element {
  const reactId = useId()
  const resolvedLayoutId = layoutId ?? `orrery-segmented-${reactId}`
  const feedback = useTactileFeedback()
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selectOption = useCallback(
    (option: SegmentedControlOption<T>) => {
      if (option.disabled || option.value === value) return
      if (sound === 'toggle') {
        feedback.toggle(true)
      } else if (sound === 'click') {
        feedback.click()
      }
      onChange(option.value)
    },
    [feedback, onChange, sound, value],
  )

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
      const enabledIndices = options
        .map((opt, idx) => (opt.disabled ? -1 : idx))
        .filter((idx) => idx >= 0)

      if (enabledIndices.length <= 1) return
      const pos = enabledIndices.indexOf(currentIndex)
      let targetIndex: number | null = null

      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        targetIndex = enabledIndices[(pos + 1) % enabledIndices.length]!
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        targetIndex =
          enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]!
      } else if (event.key === 'Home') {
        targetIndex = enabledIndices[0]!
      } else if (event.key === 'End') {
        targetIndex = enabledIndices[enabledIndices.length - 1]!
      }

      if (targetIndex !== null) {
        event.preventDefault()
        const targetOpt = options[targetIndex]
        itemRefs.current[targetIndex]?.focus()
        if (targetOpt) {
          selectOption(targetOpt)
        }
      }
    },
    [options, selectOption],
  )

  const hasSelectedInOptions = options.some((opt) => opt.value === value)

  const containerClasses = [
    'orrery-segmented',
    `orrery-segmented--${size}`,
    `orrery-segmented--tone-${tone}`,
    fullWidth ? 'orrery-segmented--full' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={containerClasses}
    >
      {name && <input type="hidden" name={name} value={value} />}
      {options.map((option, index) => {
        const selected = option.value === value
        const focusable = selected || (!hasSelectedInOptions && index === 0)

        return (
          <motion.button
            key={option.value}
            ref={(el) => {
              itemRefs.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.ariaLabel}
            tabIndex={focusable ? 0 : -1}
            disabled={option.disabled}
            title={option.title}
            data-selected={selected ? 'true' : undefined}
            className="orrery-segmented__item"
            whileTap={option.disabled ? undefined : TAP_SUBTLE}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => selectOption(option)}
            onKeyDown={(e) => handleKeyDown(e, index)}
          >
            {selected && (
              <motion.span
                layoutId={resolvedLayoutId}
                transition={SPRING_TAB}
                className="orrery-segmented__thumb"
                aria-hidden="true"
              />
            )}
            <span className="orrery-segmented__label">
              {option.icon && (
                <span className="orrery-btn__icon" aria-hidden="true">
                  {option.icon}
                </span>
              )}
              <span>{option.label}</span>
              {option.badge !== undefined && option.badge !== null && (
                <span className="orrery-segmented__badge">{option.badge}</span>
              )}
            </span>
          </motion.button>
        )
      })}
    </div>
  )
}
