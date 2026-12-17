import React, { useCallback, useEffect, useRef } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { AnimatePresence, motion } from 'motion/react'
import { X } from 'lucide-react'
import { useTactileFeedback } from '../feedback'
import { BACKDROP_VARIANTS, DRAWER_VARIANTS, MODAL_VARIANTS } from '../motion'

export type SpatialModalSize = 'sm' | 'md' | 'lg' | 'xl'

export interface SpatialModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: React.ReactNode
  description?: React.ReactNode
  /** Legacy optional section label prop (kept for backwards compatibility; no longer rendered) */
  sectionMarker?: string
  headerExtra?: React.ReactNode
  footer?: React.ReactNode
  size?: SpatialModalSize
  showClose?: boolean
  disablePointerDismissal?: boolean
  /** Play warm `thunk` sound when opening (default true) */
  sound?: boolean
  className?: string
  bodyClassName?: string
  ariaLabel?: string
  children: React.ReactNode
}

function isBlockedByConfirmDialog(eventDetails: Dialog.Root.ChangeEventDetails): boolean {
  if (typeof document === 'undefined') return false
  const target = (eventDetails.event as Event | undefined)?.target
  if (target instanceof Element && target.closest('[data-orrery-confirm-dialog="true"]')) {
    return true
  }
  return Boolean(document.querySelector('[data-orrery-confirm-dialog="true"]'))
}

export function SpatialModal({
  open,
  onOpenChange,
  title,
  description,
  sectionMarker: _sectionMarker,
  headerExtra,
  footer,
  size = 'md',
  showClose = true,
  disablePointerDismissal = false,
  sound = true,
  className,
  bodyClassName,
  ariaLabel,
  children,
}: SpatialModalProps): React.JSX.Element {
  const actionsRef = useRef<Dialog.Root.Actions | null>(null)
  const feedback = useTactileFeedback()
  const wasOpenRef = useRef<boolean>(false)

  useEffect(() => {
    if (open && !wasOpenRef.current && sound) {
      feedback.thunk()
    }
    wasOpenRef.current = open
  }, [feedback, open, sound])

  useEffect(() => {
    if (!open || disablePointerDismissal) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      if (
        typeof document !== 'undefined' &&
        (document.querySelector('[data-orrery-confirm-dialog="true"]') ||
          document.querySelector('[role="listbox"]'))
      ) {
        return
      }
      e.preventDefault()
      onOpenChange(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [disablePointerDismissal, onOpenChange, open])

  const handleOpenChange = useCallback(
    (nextOpen: boolean, eventDetails: Dialog.Root.ChangeEventDetails) => {
      if (!nextOpen) {
        if (isBlockedByConfirmDialog(eventDetails)) {
          eventDetails.cancel()
          return
        }
        eventDetails.preventUnmountOnClose()
      }
      onOpenChange(nextOpen)
    },
    [onOpenChange],
  )

  const handleExitComplete = useCallback(() => {
    actionsRef.current?.unmount()
  }, [])

  const hasHeader = Boolean(title || description || headerExtra || showClose)

  return (
    <Dialog.Root
      open={open}
      onOpenChange={handleOpenChange}
      actionsRef={actionsRef}
      disablePointerDismissal={disablePointerDismissal}
    >
      <AnimatePresence onExitComplete={handleExitComplete}>
        {open && (
          <Dialog.Portal keepMounted>
            <Dialog.Backdrop
              forceRender
              className="orrery-modal-backdrop"
              render={
                <motion.div
                  variants={BACKDROP_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                />
              }
            />
            <Dialog.Viewport className="orrery-modal-viewport">
              <Dialog.Popup
                aria-label={ariaLabel}
                className={['orrery-modal', `orrery-modal--${size}`, className]
                  .filter(Boolean)
                  .join(' ')}
                render={
                  <motion.div
                    variants={MODAL_VARIANTS}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  />
                }
              >
                {hasHeader && (
                  <div className="orrery-modal__header">
                    <div className="orrery-modal__heading">
                      {title !== undefined && title !== null && (
                        <Dialog.Title className="orrery-modal__title">
                          {title}
                        </Dialog.Title>
                      )}
                      {description !== undefined && description !== null && (
                        <Dialog.Description className="orrery-modal__desc">
                          {description}
                        </Dialog.Description>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.45rem',
                        flexShrink: 0,
                      }}
                    >
                      {headerExtra}
                      {showClose && (
                        <Dialog.Close
                          className="orrery-modal__close"
                          aria-label="关闭窗口"
                          onClick={() => feedback.click()}
                        >
                          <X size={16} strokeWidth={1.9} />
                        </Dialog.Close>
                      )}
                    </div>
                  </div>
                )}

                <div
                  data-scroll-area="true"
                  className={['orrery-modal__body', bodyClassName]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {children}
                </div>

                {footer !== undefined && footer !== null && (
                  <div className="orrery-modal__footer">{footer}</div>
                )}
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  )
}

export type SpatialDrawerDirection = 'bottom' | 'right' | 'left' | 'top'

export interface SpatialDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  direction?: SpatialDrawerDirection
  title?: React.ReactNode
  description?: React.ReactNode
  sectionMarker?: string
  footer?: React.ReactNode
  showClose?: boolean
  showHandle?: boolean
  dismissible?: boolean
  handleOnly?: boolean
  snapPoints?: (number | string)[]
  className?: string
  bodyClassName?: string
  children: React.ReactNode
}

export function SpatialDrawer({
  open,
  onOpenChange,
  direction = 'bottom',
  title,
  description,
  sectionMarker: _sectionMarker,
  footer,
  showClose = true,
  showHandle,
  dismissible = true,
  className,
  bodyClassName,
  children,
}: SpatialDrawerProps): React.JSX.Element {
  const actionsRef = useRef<Dialog.Root.Actions | null>(null)
  const feedback = useTactileFeedback()
  const wasOpenRef = useRef<boolean>(false)

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      feedback.thunk()
    }
    wasOpenRef.current = open
  }, [feedback, open])

  const handleOpenChange = useCallback(
    (nextOpen: boolean, eventDetails: Dialog.Root.ChangeEventDetails) => {
      if (!nextOpen) {
        if (!dismissible && eventDetails.reason !== 'close-press' && eventDetails.reason !== 'imperative-action') {
          eventDetails.cancel()
          return
        }
        if (isBlockedByConfirmDialog(eventDetails)) {
          eventDetails.cancel()
          return
        }
        eventDetails.preventUnmountOnClose()
      }
      onOpenChange(nextOpen)
    },
    [dismissible, onOpenChange],
  )

  const handleExitComplete = useCallback(() => {
    actionsRef.current?.unmount()
  }, [])

  const resolvedShowHandle =
    showHandle ?? (direction === 'bottom' || direction === 'top')
  const hasVisibleHeader = Boolean(title || description || showClose)

  return (
    <Dialog.Root
      open={open}
      onOpenChange={handleOpenChange}
      actionsRef={actionsRef}
      disablePointerDismissal={!dismissible}
    >
      <AnimatePresence onExitComplete={handleExitComplete}>
        {open && (
          <Dialog.Portal keepMounted>
            <Dialog.Backdrop
              forceRender
              className="orrery-drawer-overlay"
              render={
                <motion.div
                  variants={BACKDROP_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                />
              }
            />
            <Dialog.Viewport className="orrery-drawer-viewport">
              <Dialog.Popup
                className={[
                  'orrery-drawer-content',
                  `orrery-drawer-content--${direction}`,
                  className,
                ]
                  .filter(Boolean)
                  .join(' ')}
                render={
                  <motion.div
                    variants={DRAWER_VARIANTS[direction]}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  />
                }
              >
                {resolvedShowHandle && (
                  <div className="orrery-drawer__handle" aria-hidden="true" />
                )}

                {hasVisibleHeader ? (
                  <div className="orrery-modal__header">
                    <div className="orrery-modal__heading">
                      {title !== undefined && title !== null ? (
                        <Dialog.Title className="orrery-modal__title">
                          {title}
                        </Dialog.Title>
                      ) : (
                        <Dialog.Title className="orrery-sr-only">抽屉面板</Dialog.Title>
                      )}
                      {description !== undefined && description !== null ? (
                        <Dialog.Description className="orrery-modal__desc">
                          {description}
                        </Dialog.Description>
                      ) : (
                        <Dialog.Description className="orrery-sr-only">
                          抽屉详细内容
                        </Dialog.Description>
                      )}
                    </div>
                    {showClose && (
                      <Dialog.Close
                        className="orrery-modal__close"
                        aria-label="关闭抽屉"
                        onClick={() => feedback.click()}
                      >
                        <X size={16} strokeWidth={1.9} />
                      </Dialog.Close>
                    )}
                  </div>
                ) : (
                  <>
                    <Dialog.Title className="orrery-sr-only">抽屉面板</Dialog.Title>
                    <Dialog.Description className="orrery-sr-only">
                      抽屉详细内容
                    </Dialog.Description>
                  </>
                )}

                <div
                  data-scroll-area="true"
                  className={['orrery-modal__body', bodyClassName]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {children}
                </div>

                {footer !== undefined && footer !== null && (
                  <div className="orrery-modal__footer">{footer}</div>
                )}
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  )
}
