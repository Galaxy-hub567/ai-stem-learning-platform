import React, { useCallback, useRef, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { AnimatePresence, motion } from 'motion/react'
import { useTactileFeedback } from '../feedback'
import { POPOVER_VARIANTS } from '../motion'

export type PopoverSide = 'top' | 'bottom' | 'left' | 'right'
export type PopoverAlign = 'start' | 'center' | 'end'

export interface OriginPopoverProps {
  /** Trigger element (cloned via Base UI `render` if a React element) or trigger label */
  trigger: React.ReactNode
  /** Content rendered inside the origin-aware floating surface */
  children: React.ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  side?: PopoverSide
  align?: PopoverAlign
  sideOffset?: number
  alignOffset?: number
  openOnHover?: boolean
  delay?: number
  closeDelay?: number
  modal?: boolean | 'trap-focus'
  /** Override whether a custom trigger element renders a native `<button>` */
  nativeButton?: boolean
  triggerClassName?: string
  contentClassName?: string
  contentStyle?: React.CSSProperties
  ariaLabel?: string
  sound?: 'click' | 'thunk' | 'none'
}

export function OriginPopover({
  trigger,
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  side = 'bottom',
  align = 'center',
  sideOffset = 8,
  alignOffset = 0,
  openOnHover = false,
  delay = 220,
  closeDelay = 120,
  modal = false,
  nativeButton,
  triggerClassName,
  contentClassName,
  contentStyle,
  ariaLabel,
  sound = 'click',
}: OriginPopoverProps): React.JSX.Element {
  const [uncontrolledOpen, setUncontrolledOpen] = useState<boolean>(defaultOpen)
  const isControlled = controlledOpen !== undefined
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen

  const actionsRef = useRef<Popover.Root.Actions | null>(null)
  const feedback = useTactileFeedback()

  const handleOpenChange = useCallback(
    (nextOpen: boolean, eventDetails: Popover.Root.ChangeEventDetails) => {
      if (!nextOpen) {
        eventDetails.preventUnmountOnClose()
      } else if (sound !== 'none') {
        feedback.play(sound)
      }
      if (!isControlled) {
        setUncontrolledOpen(nextOpen)
      }
      onOpenChange?.(nextOpen)
    },
    [feedback, isControlled, onOpenChange, sound],
  )

  const handleExitComplete = useCallback(() => {
    actionsRef.current?.unmount()
  }, [])

  const isTriggerElement = React.isValidElement(trigger)
  const inferredNativeButton =
    nativeButton ??
    (isTriggerElement
      ? typeof trigger.type === 'string'
        ? trigger.type === 'button'
        : true
      : true)

  const popupClasses = ['orrery-popover', contentClassName]
    .filter(Boolean)
    .join(' ')

  return (
    <Popover.Root
      open={isOpen}
      onOpenChange={handleOpenChange}
      actionsRef={actionsRef}
      modal={modal}
    >
      {isTriggerElement ? (
        <Popover.Trigger
          render={trigger}
          nativeButton={inferredNativeButton}
          openOnHover={openOnHover}
          delay={delay}
          closeDelay={closeDelay}
          className={triggerClassName}
        />
      ) : (
        <Popover.Trigger
          openOnHover={openOnHover}
          delay={delay}
          closeDelay={closeDelay}
          className={triggerClassName}
        >
          {trigger}
        </Popover.Trigger>
      )}

      <AnimatePresence onExitComplete={handleExitComplete}>
        {isOpen && (
          <Popover.Portal keepMounted>
            <Popover.Positioner
              side={side}
              align={align}
              sideOffset={sideOffset}
              alignOffset={alignOffset}
              hidden={false}
              className="orrery-popover-positioner"
            >
              <Popover.Popup
                aria-label={ariaLabel}
                className={popupClasses}
                render={
                  <motion.div
                    variants={POPOVER_VARIANTS}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    style={{
                      transformOrigin: 'var(--transform-origin)',
                      ...contentStyle,
                    }}
                  />
                }
              >
                {children}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </AnimatePresence>
    </Popover.Root>
  )
}
