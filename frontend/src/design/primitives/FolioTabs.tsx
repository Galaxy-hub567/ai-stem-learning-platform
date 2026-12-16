import React, { useCallback, useId, useRef } from 'react'
import { motion } from 'motion/react'
import { useTactileFeedback } from '../feedback'
import { SPRING_TAB, TAP_SUBTLE } from '../motion'

export interface FolioTabItem<T extends string = string> {
  id: T
  label: React.ReactNode
  icon?: React.ReactNode
  badge?: React.ReactNode
  title?: string
  ariaLabel?: string
  disabled?: boolean
}

export type FolioTabsVariant = 'underline' | 'pill' | 'rail'
export type FolioTabsAccent = 'vermilion' | 'brass' | 'indigo'
export type FolioTabsSize = 'sm' | 'md'

export interface FolioTabsProps<T extends string = string> {
  items: ReadonlyArray<FolioTabItem<T>>
  value: T
  onChange: (value: T) => void
  layoutId?: string
  orientation?: 'horizontal' | 'vertical'
  variant?: FolioTabsVariant
  accent?: FolioTabsAccent
  size?: FolioTabsSize
  sound?: 'click' | 'toggle' | 'none'
  ariaLabel?: string
  className?: string
  tabClassName?: string
}

const ACCENT_VAR_MAP: Record<FolioTabsAccent, string> = {
  vermilion: 'var(--vermilion)',
  brass: 'var(--brass)',
  indigo: 'var(--indigo)',
}

export function FolioTabs<T extends string = string>({
  items,
  value,
  onChange,
  layoutId,
  orientation = 'horizontal',
  variant = 'underline',
  accent = 'vermilion',
  size = 'md',
  sound = 'toggle',
  ariaLabel,
  className,
  tabClassName,
}: FolioTabsProps<T>): React.JSX.Element {
  const reactId = useId()
  const resolvedLayoutId = layoutId ?? `orrery-folio-tab-${reactId}`
  const resolvedOrientation = variant === 'rail' ? 'vertical' : orientation
  const feedback = useTactileFeedback()
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selectItem = useCallback(
    (item: FolioTabItem<T>) => {
      if (item.disabled || item.id === value) return
      if (sound === 'toggle') {
        feedback.toggle(true)
      } else if (sound === 'click') {
        feedback.click()
      }
      onChange(item.id)
    },
    [feedback, onChange, sound, value],
  )

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
      const enabledIndices = items
        .map((item, idx) => (item.disabled ? -1 : idx))
        .filter((idx) => idx >= 0)

      if (enabledIndices.length <= 1) return

      const prevKey = resolvedOrientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft'
      const nextKey = resolvedOrientation === 'vertical' ? 'ArrowDown' : 'ArrowRight'

      let targetIndex: number | null = null
      const pos = enabledIndices.indexOf(currentIndex)

      if (event.key === nextKey) {
        targetIndex = enabledIndices[(pos + 1) % enabledIndices.length]
      } else if (event.key === prevKey) {
        targetIndex =
          enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]
      } else if (event.key === 'Home') {
        targetIndex = enabledIndices[0]
      } else if (event.key === 'End') {
        targetIndex = enabledIndices[enabledIndices.length - 1]
      }

      if (targetIndex !== null) {
        event.preventDefault()
        const targetItem = items[targetIndex]
        tabRefs.current[targetIndex]?.focus()
        if (targetItem) {
          selectItem(targetItem)
        }
      }
    },
    [items, resolvedOrientation, selectItem],
  )

  const containerClasses = [
    'orrery-tabs',
    `orrery-tabs--${variant}`,
    resolvedOrientation === 'vertical' ? 'orrery-tabs--vertical' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  const accentStyle = {
    '--tab-accent': ACCENT_VAR_MAP[accent],
  } as React.CSSProperties

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation={resolvedOrientation}
      className={containerClasses}
      style={accentStyle}
    >
      {items.map((item, index) => {
        const selected = item.id === value
        const btnClasses = [
          'orrery-tab',
          variant !== 'rail' ? `orrery-tab--${size}` : '',
          tabClassName,
        ]
          .filter(Boolean)
          .join(' ')

        return (
          <motion.button
            key={item.id}
            ref={(el) => {
              tabRefs.current[index] = el
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={item.ariaLabel}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            title={item.title}
            className={btnClasses}
            whileTap={item.disabled ? undefined : TAP_SUBTLE}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => selectItem(item)}
            onKeyDown={(e) => handleKeyDown(e, index)}
          >
            {selected && (
              <motion.span
                layoutId={resolvedLayoutId}
                transition={SPRING_TAB}
                className={`orrery-tab__indicator orrery-tab__indicator--${variant}`}
                aria-hidden="true"
              />
            )}
            <span className="orrery-tab__content">
              {item.icon && <span className="orrery-btn__icon">{item.icon}</span>}
              <span>{item.label}</span>
              {item.badge !== undefined && item.badge !== null && (
                <span className="orrery-tab__badge">{item.badge}</span>
              )}
            </span>
          </motion.button>
        )
      })}
    </div>
  )
}
