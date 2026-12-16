import React, { useCallback, useEffect, useRef } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Drawer } from 'vaul'
import { AnimatePresence, motion } from 'motion/react'
import { X } from 'lucide-react'
import { useTactileFeedback } from '../feedback'
import { BACKDROP_VARIANTS, MODAL_VARIANTS } from '../motion'

export type SpatialModalSize = 'sm' | 'md' | 'lg' | 'xl'

export interface SpatialModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: React.ReactNode
  description?: React.ReactNode
  /** Optional vermilion section index badge, e.g. `§ 02` */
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

export function SpatialModal({
  open,
  onOpenChange,
  title,
  description,
  sectionMarker,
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

  const handleOpenChange = useCallback(
    (nextOpen: boolean, eventDetails: Dialog.Root.ChangeEventDetails) => {
      if (!nextOpen) {
        eventDetails.preventUnmountOnClose()
      }
      onOpenChange(nextOpen)
    },
    [onOpenChange],
  )

  const handleExitComplete = useCallback(() => {
    actionsRef.current?.unmount()
  }, [])

  const hasHeader = Boolean(title || description || sectionMarker || headerExtra || showClose)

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
                      {sectionMarker && (
                        <span className="orrery-section-num">{sectionMarker}</span>
                      )}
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
  sectionMarker,
  footer,
  showClose = true,
  showHandle,
  dismissible = true,
  handleOnly = false,
  snapPoints,
  className,
  bodyClassName,
  children,
}: SpatialDrawerProps): React.JSX.Element {
  const feedback = useTactileFeedback()
  const resolvedShowHandle =
    showHandle ?? (direction === 'bottom' || direction === 'top')
  const hasVisibleHeader = Boolean(title || description || sectionMarker || showClose)

  return (
    <Drawer.Root
      open={open}
      onOpenChange={onOpenChange}
      direction={direction}
      dismissible={dismissible}
      handleOnly={handleOnly}
      snapPoints={snapPoints}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="orrery-drawer-overlay" />
        <Drawer.Content
          className={[
            'orrery-drawer-content',
            `orrery-drawer-content--${direction}`,
            className,
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {resolvedShowHandle && (
            <Drawer.Handle className="orrery-drawer__handle" />
          )}

          {hasVisibleHeader ? (
            <div className="orrery-modal__header">
              <div className="orrery-modal__heading">
                {sectionMarker && (
                  <span className="orrery-section-num">{sectionMarker}</span>
                )}
                {title !== undefined && title !== null ? (
                  <Drawer.Title className="orrery-modal__title">
                    {title}
                  </Drawer.Title>
                ) : (
                  <Drawer.Title className="orrery-sr-only">抽屉面板</Drawer.Title>
                )}
                {description !== undefined && description !== null ? (
                  <Drawer.Description className="orrery-modal__desc">
                    {description}
                  </Drawer.Description>
                ) : (
                  <Drawer.Description className="orrery-sr-only">
                    抽屉详细内容
                  </Drawer.Description>
                )}
              </div>
              {showClose && (
                <Drawer.Close
                  className="orrery-modal__close"
                  aria-label="关闭抽屉"
                  onClick={() => feedback.click()}
                >
                  <X size={16} strokeWidth={1.9} />
                </Drawer.Close>
              )}
            </div>
          ) : (
            <>
              <Drawer.Title className="orrery-sr-only">抽屉面板</Drawer.Title>
              <Drawer.Description className="orrery-sr-only">
                抽屉详细内容
              </Drawer.Description>
            </>
          )}

          <div
            className={['orrery-modal__body', bodyClassName]
              .filter(Boolean)
              .join(' ')}
          >
            {children}
          </div>

          {footer !== undefined && footer !== null && (
            <div className="orrery-modal__footer">{footer}</div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
