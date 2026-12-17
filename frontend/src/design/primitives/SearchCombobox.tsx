import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { useTactileFeedback } from '../feedback'
import { POPOVER_VARIANTS } from '../motion'

export interface SearchComboboxOption {
  value: string
  label: string
  group?: string
  hint?: string
  keywords?: string[]
  disabled?: boolean
}

export type SearchComboboxSize = 'sm' | 'md'

export interface SearchComboboxProps {
  value: string
  onChange: (value: string) => void
  options: ReadonlyArray<SearchComboboxOption>
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  ariaLabel?: string
  ariaLabelledBy?: string
  id?: string
  name?: string
  disabled?: boolean
  size?: SearchComboboxSize
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom'
  sound?: 'click' | 'toggle' | 'none'
  className?: string
  popupClassName?: string
}

interface FilteredSection {
  group: string | null
  items: Array<{ option: SearchComboboxOption; flatIndex: number }>
}

function matchesOption(option: SearchComboboxOption, rawQuery: string): boolean {
  const normalized = rawQuery.trim().toLowerCase()
  if (!normalized) return true
  const tokens = normalized.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true

  const haystack = [
    option.label,
    option.value,
    option.group ?? '',
    option.hint ?? '',
    ...(option.keywords ?? []),
  ]
    .join(' ')
    .toLowerCase()

  return tokens.every((token) => haystack.includes(token))
}

function groupFilteredOptions(
  options: ReadonlyArray<SearchComboboxOption>,
): { sections: FilteredSection[]; flat: SearchComboboxOption[] } {
  const ungrouped: SearchComboboxOption[] = []
  const groupMap = new Map<string, SearchComboboxOption[]>()

  for (const opt of options) {
    if (opt.group) {
      const list = groupMap.get(opt.group) ?? []
      list.push(opt)
      groupMap.set(opt.group, list)
    } else {
      ungrouped.push(opt)
    }
  }

  const sections: FilteredSection[] = []
  const flat: SearchComboboxOption[] = []

  if (ungrouped.length > 0) {
    const items = ungrouped.map((option) => {
      const flatIndex = flat.length
      flat.push(option)
      return { option, flatIndex }
    })
    sections.push({ group: null, items })
  }

  for (const [group, list] of groupMap.entries()) {
    const items = list.map((option) => {
      const flatIndex = flat.length
      flat.push(option)
      return { option, flatIndex }
    })
    sections.push({ group, items })
  }

  return { sections, flat }
}

export function SearchCombobox({
  value,
  onChange,
  options,
  placeholder = '请选择…',
  searchPlaceholder = '搜索关键词…',
  emptyText = '未找到匹配项',
  ariaLabel,
  ariaLabelledBy,
  id,
  name,
  disabled = false,
  size = 'md',
  align = 'start',
  side = 'bottom',
  sound = 'click',
  className,
  popupClassName,
}: SearchComboboxProps): React.JSX.Element {
  const reactId = useId()
  const listboxId = `orrery-combobox-list-${reactId}`

  const [open, setOpen] = useState(false)
  const [inputText, setInputText] = useState('')
  const [filterQuery, setFilterQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState<number>(-1)

  const isComposingRef = useRef(false)
  const actionsRef = useRef<Popover.Root.Actions | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const feedback = useTactileFeedback()

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  )

  const { sections, flat } = useMemo(() => {
    const matched = options.filter((opt) => matchesOption(opt, filterQuery))
    return groupFilteredOptions(matched)
  }, [filterQuery, options])

  // Keep activeIndex pointing to selected option (or first enabled option) whenever list changes
  useEffect(() => {
    if (!open) return
    const selectedIdx = flat.findIndex(
      (opt) => opt.value === value && !opt.disabled,
    )
    if (selectedIdx >= 0) {
      setActiveIndex(selectedIdx)
      return
    }
    const firstEnabled = flat.findIndex((opt) => !opt.disabled)
    setActiveIndex(firstEnabled)
  }, [flat, open, value])

  // Focus search box cleanly on open
  useEffect(() => {
    if (!open) return
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [open])

  // Keep keyboard-highlighted item scrolled into view
  useEffect(() => {
    if (!open || activeIndex < 0) return
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open])

  const resetSearch = useCallback(() => {
    isComposingRef.current = false
    setInputText('')
    setFilterQuery('')
  }, [])

  const closePopup = useCallback(
    (restoreFocus = false) => {
      setOpen(false)
      resetSearch()
      if (restoreFocus) {
        window.requestAnimationFrame(() => {
          triggerRef.current?.focus({ preventScroll: true })
        })
      }
    },
    [resetSearch],
  )

  const handleOpenChange = useCallback(
    (nextOpen: boolean, eventDetails: Popover.Root.ChangeEventDetails) => {
      if (disabled && nextOpen) return
      if (!nextOpen) {
        eventDetails.preventUnmountOnClose()
        resetSearch()
      } else if (sound !== 'none') {
        feedback.play(sound)
      }
      setOpen(nextOpen)
    },
    [disabled, feedback, resetSearch, sound],
  )

  const handleExitComplete = useCallback(() => {
    actionsRef.current?.unmount()
  }, [])

  const selectOption = useCallback(
    (opt: SearchComboboxOption) => {
      if (opt.disabled) return
      if (opt.value !== value) {
        if (sound !== 'none') {
          feedback.play(sound)
        }
        onChange(opt.value)
      }
      closePopup(true)
    },
    [closePopup, feedback, onChange, sound, value],
  )

  const moveActive = useCallback(
    (delta: 1 | -1) => {
      if (flat.length === 0) return
      const enabledIndices: number[] = []
      for (let i = 0; i < flat.length; i += 1) {
        if (!flat[i]?.disabled) enabledIndices.push(i)
      }
      if (enabledIndices.length === 0) return
      const currentPos = enabledIndices.indexOf(activeIndex)
      if (currentPos === -1) {
        setActiveIndex(
          delta === 1
            ? enabledIndices[0]!
            : enabledIndices[enabledIndices.length - 1]!,
        )
        return
      }
      const nextPos =
        (currentPos + delta + enabledIndices.length) % enabledIndices.length
      setActiveIndex(enabledIndices[nextPos]!)
    },
    [activeIndex, flat],
  )

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextText = event.target.value
      setInputText(nextText)
      if (!isComposingRef.current) {
        setFilterQuery(nextText)
      }
    },
    [],
  )

  const handleCompositionStart = useCallback(() => {
    isComposingRef.current = true
  }, [])

  const handleCompositionEnd = useCallback(
    (event: React.CompositionEvent<HTMLInputElement>) => {
      isComposingRef.current = false
      const committed = event.currentTarget.value
      setInputText(committed)
      setFilterQuery(committed)
    },
    [],
  )

  const handleSearchKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      // Never intercept keys while Chinese/Japanese/Korean IME is composing
      if (
        isComposingRef.current ||
        event.nativeEvent.isComposing ||
        event.keyCode === 229
      ) {
        return
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault()
        moveActive(1)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        moveActive(-1)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        const target = activeIndex >= 0 ? flat[activeIndex] : undefined
        if (target && !target.disabled) {
          selectOption(target)
        }
      } else if (event.key === 'Escape') {
        event.preventDefault()
        closePopup(true)
      }
    },
    [activeIndex, closePopup, flat, moveActive, selectOption],
  )

  const handleTriggerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return
      if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        if (sound !== 'none') feedback.play(sound)
        setOpen(true)
      }
    },
    [disabled, feedback, open, sound],
  )

  const activeDescendantId =
    open && activeIndex >= 0 && flat[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined

  const triggerClasses = [
    'orrery-select-trigger',
    `orrery-select-trigger--${size}`,
    className,
  ]
    .filter(Boolean)
    .join(' ')

  const popupClasses = ['orrery-combobox-popup', popupClassName]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <Popover.Root
        open={open}
        onOpenChange={handleOpenChange}
        actionsRef={actionsRef}
        modal={false}
      >
        <Popover.Trigger
          ref={triggerRef}
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-haspopup="listbox"
          aria-expanded={open}
          data-placeholder={selectedOption ? undefined : 'true'}
          data-popup-open={open ? '' : undefined}
          className={triggerClasses}
          onKeyDown={handleTriggerKeyDown}
        >
          <span className="orrery-select-trigger__value">
            {selectedOption ? (
              <span className="orrery-select-trigger__text" title={selectedOption.label}>
                {selectedOption.label}
              </span>
            ) : (
              <span className="orrery-select-trigger__placeholder">
                {placeholder}
              </span>
            )}
          </span>
          <span className="orrery-select-trigger__icon" aria-hidden="true">
            <ChevronDown size={size === 'sm' ? 14 : 15} strokeWidth={1.85} />
          </span>
        </Popover.Trigger>

        <AnimatePresence onExitComplete={handleExitComplete}>
          {open && (
            <Popover.Portal keepMounted>
              <Popover.Positioner
                side={side}
                align={align}
                sideOffset={6}
                hidden={false}
                className="orrery-select-positioner"
                data-orrery-floating="true"
              >
                <Popover.Popup
                  initialFocus={false}
                  className={popupClasses}
                  render={
                    <motion.div
                      variants={POPOVER_VARIANTS}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      style={{ transformOrigin: 'var(--transform-origin)' }}
                    />
                  }
                >
                  <div className="orrery-combobox-search">
                    <Search
                      size={14}
                      strokeWidth={1.9}
                      className="orrery-combobox-search__icon"
                      aria-hidden="true"
                    />
                    <input
                      ref={searchInputRef}
                      type="text"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={open}
                      aria-controls={listboxId}
                      aria-activedescendant={activeDescendantId}
                      aria-label={ariaLabel ? `${ariaLabel} 搜索` : searchPlaceholder}
                      value={inputText}
                      onChange={handleSearchChange}
                      onCompositionStart={handleCompositionStart}
                      onCompositionEnd={handleCompositionEnd}
                      onKeyDown={handleSearchKeyDown}
                      placeholder={searchPlaceholder}
                      className="orrery-combobox-search__input"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {inputText && (
                      <button
                        type="button"
                        className="orrery-combobox-search__clear"
                        aria-label="清除搜索关键词"
                        onClick={() => {
                          resetSearch()
                          searchInputRef.current?.focus({ preventScroll: true })
                        }}
                      >
                        <X size={13} strokeWidth={2} />
                      </button>
                    )}
                  </div>

                  <div
                    id={listboxId}
                    role="listbox"
                    aria-label={ariaLabel}
                    className="orrery-select-list orrery-combobox-list"
                    data-scroll-area="true"
                  >
                    {sections.length === 0 ? (
                      <div className="orrery-select-empty" role="status">{emptyText}</div>
                    ) : (
                      sections.map((section, sectionIdx) => (
                        <React.Fragment key={section.group ?? '__ungrouped__'}>
                          {section.group !== null && sectionIdx > 0 && (
                            <div
                              role="separator"
                              className="orrery-select-separator"
                            />
                          )}
                          <div
                            role={section.group ? 'group' : undefined}
                            aria-label={section.group ?? undefined}
                            className="orrery-select-group"
                          >
                            {section.group && (
                              <div className="orrery-select-group-label">
                                {section.group}
                              </div>
                            )}
                            {section.items.map(({ option, flatIndex }) => {
                              const isSelected = option.value === value
                              const isHighlighted = flatIndex === activeIndex
                              return (
                                <button
                                  key={option.value}
                                  ref={(el) => {
                                    optionRefs.current[flatIndex] = el
                                  }}
                                  id={`${listboxId}-opt-${flatIndex}`}
                                  type="button"
                                  role="option"
                                  tabIndex={-1}
                                  aria-selected={isSelected}
                                  disabled={option.disabled}
                                  data-selected={isSelected ? '' : undefined}
                                  data-highlighted={
                                    isHighlighted ? '' : undefined
                                  }
                                  className="orrery-select-item"
                                  onMouseMove={() => {
                                    if (!isHighlighted && !option.disabled) {
                                      setActiveIndex(flatIndex)
                                    }
                                  }}
                                  onMouseDown={(e) => {
                                    // Preserve focus inside combobox while clicking option
                                    e.preventDefault()
                                  }}
                                  onClick={() => selectOption(option)}
                                >
                                  <span className="orrery-select-item__body">
                                    <span className="orrery-select-item__label">
                                      {option.label}
                                    </span>
                                    {option.hint && (
                                      <span className="orrery-select-item__hint">
                                        {option.hint}
                                      </span>
                                    )}
                                  </span>
                                  {isSelected && (
                                    <span
                                      className="orrery-select-item__check"
                                      aria-hidden="true"
                                    >
                                      <Check size={14} strokeWidth={2.2} />
                                    </span>
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        </React.Fragment>
                      ))
                    )}
                  </div>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          )}
        </AnimatePresence>
      </Popover.Root>
    </>
  )
}
