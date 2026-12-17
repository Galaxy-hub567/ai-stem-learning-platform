import React, { useCallback, useMemo, useRef, useState } from 'react'
import { Select } from '@base-ui/react/select'
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronDown } from 'lucide-react'
import { useTactileFeedback } from '../feedback'
import { POPOVER_VARIANTS } from '../motion'

export interface SelectFieldOption {
  value: string
  label: string
  group?: string
  hint?: string
  disabled?: boolean
}

export type SelectFieldSize = 'sm' | 'md'

export interface SelectFieldProps {
  value: string
  onChange: (value: string) => void
  options: ReadonlyArray<SelectFieldOption>
  placeholder?: string
  ariaLabel?: string
  ariaLabelledBy?: string
  id?: string
  name?: string
  disabled?: boolean
  size?: SelectFieldSize
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom'
  sound?: 'click' | 'toggle' | 'none'
  className?: string
  popupClassName?: string
}

interface OptionSection {
  group: string | null
  items: SelectFieldOption[]
}

function groupOptions(options: ReadonlyArray<SelectFieldOption>): OptionSection[] {
  const ungrouped: SelectFieldOption[] = []
  const groupMap = new Map<string, SelectFieldOption[]>()

  for (const option of options) {
    if (option.group) {
      const list = groupMap.get(option.group) ?? []
      list.push(option)
      groupMap.set(option.group, list)
    } else {
      ungrouped.push(option)
    }
  }

  const sections: OptionSection[] = []
  if (ungrouped.length > 0) {
    sections.push({ group: null, items: ungrouped })
  }
  for (const [group, items] of groupMap.entries()) {
    sections.push({ group, items })
  }
  return sections
}

export function SelectField({
  value,
  onChange,
  options,
  placeholder = '请选择…',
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
}: SelectFieldProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const actionsRef = useRef<Select.Root.Actions | null>(null)
  const feedback = useTactileFeedback()

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  )

  const sections = useMemo(() => groupOptions(options), [options])

  const itemsMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const opt of options) {
      map[opt.value] = opt.label
    }
    return map
  }, [options])

  const handleOpenChange = useCallback(
    (nextOpen: boolean, eventDetails: Select.Root.OpenChangeEventDetails) => {
      if (!nextOpen) {
        eventDetails.preventUnmountOnClose()
      } else if (sound !== 'none') {
        feedback.play(sound)
      }
      setOpen(nextOpen)
    },
    [feedback, sound],
  )

  const handleValueChange = useCallback(
    (nextValue: string | null) => {
      if (nextValue === null || nextValue === undefined) return
      if (nextValue !== value) {
        if (sound !== 'none') {
          feedback.play(sound)
        }
        onChange(nextValue)
      }
    },
    [feedback, onChange, sound, value],
  )

  const handleExitComplete = useCallback(() => {
    actionsRef.current?.unmount()
  }, [])

  const triggerClasses = [
    'orrery-select-trigger',
    `orrery-select-trigger--${size}`,
    className,
  ]
    .filter(Boolean)
    .join(' ')

  const popupClasses = ['orrery-select-popup', popupClassName]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <Select.Root<string>
        value={selectedOption ? value : null}
        onValueChange={handleValueChange}
        open={open}
        onOpenChange={handleOpenChange}
        actionsRef={actionsRef}
        items={itemsMap}
        disabled={disabled}
        modal={false}
      >
        <Select.Trigger
          id={id}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          data-placeholder={selectedOption ? undefined : 'true'}
          className={triggerClasses}
        >
          <Select.Value className="orrery-select-trigger__value">
            {() =>
              selectedOption ? (
                <span className="orrery-select-trigger__text" title={selectedOption.label}>
                  {selectedOption.label}
                </span>
              ) : (
                <span className="orrery-select-trigger__placeholder">
                  {placeholder}
                </span>
              )
            }
          </Select.Value>
          <Select.Icon className="orrery-select-trigger__icon" aria-hidden="true">
            <ChevronDown size={size === 'sm' ? 14 : 15} strokeWidth={1.85} />
          </Select.Icon>
        </Select.Trigger>

        <AnimatePresence onExitComplete={handleExitComplete}>
          {open && (
            <Select.Portal>
              <Select.Positioner
                side={side}
                align={align}
                sideOffset={6}
                alignItemWithTrigger={false}
                hidden={false}
                className="orrery-select-positioner"
                data-orrery-floating="true"
              >
                <Select.Popup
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
                  <Select.List
                    className="orrery-select-list"
                    data-scroll-area="true"
                  >
                    {sections.length === 0 ? (
                      <div className="orrery-select-empty">暂无可选项</div>
                    ) : (
                      sections.map((section, sectionIdx) => {
                        const renderOption = (opt: SelectFieldOption) => (
                          <Select.Item
                            key={opt.value}
                            value={opt.value}
                            label={opt.label}
                            disabled={opt.disabled}
                            className="orrery-select-item"
                          >
                            <span className="orrery-select-item__body">
                              <Select.ItemText className="orrery-select-item__label">
                                {opt.label}
                              </Select.ItemText>
                              {opt.hint && (
                                <span className="orrery-select-item__hint">
                                  {opt.hint}
                                </span>
                              )}
                            </span>
                            <Select.ItemIndicator className="orrery-select-item__check">
                              <Check size={14} strokeWidth={2.2} />
                            </Select.ItemIndicator>
                          </Select.Item>
                        )

                        if (section.group === null) {
                          return (
                            <React.Fragment key="__ungrouped__">
                              {section.items.map(renderOption)}
                            </React.Fragment>
                          )
                        }

                        return (
                          <React.Fragment key={section.group}>
                            {sectionIdx > 0 && (
                              <Select.Separator className="orrery-select-separator" />
                            )}
                            <Select.Group className="orrery-select-group">
                              <Select.GroupLabel className="orrery-select-group-label">
                                {section.group}
                              </Select.GroupLabel>
                              {section.items.map(renderOption)}
                            </Select.Group>
                          </React.Fragment>
                        )
                      })
                    )}
                  </Select.List>
                </Select.Popup>
              </Select.Positioner>
            </Select.Portal>
          )}
        </AnimatePresence>
      </Select.Root>
    </>
  )
}
