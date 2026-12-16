import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { AnimatePresence, motion } from 'motion/react'
import { AlertTriangle, HelpCircle } from 'lucide-react'
import { useTactileFeedback } from '../feedback'
import { BACKDROP_VARIANTS, MODAL_VARIANTS } from '../motion'
import { TactileButton } from './TactileButton'

export type ConfirmDialogTone = 'default' | 'danger'

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: React.ReactNode
  description?: React.ReactNode
  confirmLabel?: string
  cancelLabel?: string
  tone?: ConfirmDialogTone
  loading?: boolean
  icon?: React.ReactNode
  onConfirm: () => void | Promise<void>
  onCancel?: () => void
  className?: string
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'default',
  loading = false,
  icon,
  onConfirm,
  onCancel,
  className,
}: ConfirmDialogProps): React.JSX.Element {
  const actionsRef = useRef<AlertDialog.Root.Actions | null>(null)
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null)
  const feedback = useTactileFeedback()
  const wasOpenRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)

  const busy = loading || submitting

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      feedback.thunk()
    }
    wasOpenRef.current = open
    if (!open) {
      setSubmitting(false)
    }
  }, [feedback, open])

  const handleCancel = useCallback(() => {
    if (busy) return
    feedback.click()
    onCancel?.()
    onOpenChange(false)
  }, [busy, feedback, onCancel, onOpenChange])

  const handleConfirm = useCallback(async () => {
    if (busy) return
    feedback.click()
    try {
      const result = onConfirm()
      if (result && typeof (result as Promise<void>).then === 'function') {
        setSubmitting(true)
        await result
      }
      onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }, [busy, feedback, onConfirm, onOpenChange])

  const handleOpenChange = useCallback(
    (nextOpen: boolean, eventDetails: AlertDialog.Root.ChangeEventDetails) => {
      if (!nextOpen) {
        if (busy) {
          eventDetails.cancel()
          return
        }
        eventDetails.preventUnmountOnClose()
        onCancel?.()
      }
      onOpenChange(nextOpen)
    },
    [busy, onCancel, onOpenChange],
  )

  const handleExitComplete = useCallback(() => {
    actionsRef.current?.unmount()
  }, [])

  const handlePopupKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        return
      }
      if (event.key === 'Enter' && !busy) {
        const target = event.target as HTMLElement | null
        // Let buttons handle their own native Enter activation (especially Cancel!)
        if (target && target.closest('button, a, input, textarea, select')) {
          return
        }
        event.preventDefault()
        void handleConfirm()
      }
    },
    [busy, handleConfirm],
  )

  const resolvedIcon =
    icon ??
    (tone === 'danger' ? (
      <AlertTriangle size={18} strokeWidth={2} />
    ) : (
      <HelpCircle size={18} strokeWidth={1.9} />
    ))

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={handleOpenChange}
      actionsRef={actionsRef}
    >
      <AnimatePresence onExitComplete={handleExitComplete}>
        {open && (
          <AlertDialog.Portal keepMounted>
            <AlertDialog.Backdrop
              forceRender
              className="orrery-confirm-backdrop"
              data-orrery-floating="true"
              data-orrery-confirm-dialog="true"
              render={
                <motion.div
                  variants={BACKDROP_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                />
              }
            />
            <AlertDialog.Viewport
              className="orrery-confirm-viewport"
              data-orrery-floating="true"
              data-orrery-confirm-dialog="true"
            >
              <AlertDialog.Popup
                initialFocus={confirmBtnRef}
                finalFocus
                onKeyDown={handlePopupKeyDown}
                className={[
                  'orrery-confirm-popup',
                  `orrery-confirm-popup--${tone}`,
                  className,
                ]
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
                <div className="orrery-confirm-popup__rule" aria-hidden="true" />
                <div className="orrery-confirm-popup__body">
                  <div
                    className={`orrery-confirm-popup__icon orrery-confirm-popup__icon--${tone}`}
                    aria-hidden="true"
                  >
                    {resolvedIcon}
                  </div>
                  <div className="orrery-confirm-popup__copy">
                    <AlertDialog.Title className="orrery-confirm-popup__title">
                      {title}
                    </AlertDialog.Title>
                    {description !== undefined && description !== null && (
                      <AlertDialog.Description className="orrery-confirm-popup__desc">
                        {description}
                      </AlertDialog.Description>
                    )}
                  </div>
                </div>

                <div className="orrery-confirm-popup__footer">
                  <TactileButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={handleCancel}
                  >
                    {cancelLabel}
                  </TactileButton>
                  <TactileButton
                    ref={confirmBtnRef}
                    type="button"
                    variant={tone === 'danger' ? 'danger' : 'primary'}
                    size="sm"
                    loading={busy}
                    onClick={() => void handleConfirm()}
                  >
                    {confirmLabel}
                  </TactileButton>
                </div>
              </AlertDialog.Popup>
            </AlertDialog.Viewport>
          </AlertDialog.Portal>
        )}
      </AnimatePresence>
    </AlertDialog.Root>
  )
}

/* ==========================================================================
   Global Imperative confirmAction() + <ConfirmDialogHost />
   Works seamlessly whether App.tsx mounts <ConfirmDialogHost /> OR not
   (falls back to a single lazily mounted dedicated portal root).
   ========================================================================== */

export interface ConfirmActionOptions {
  title: React.ReactNode
  description?: React.ReactNode
  confirmLabel?: string
  cancelLabel?: string
  tone?: ConfirmDialogTone
  icon?: React.ReactNode
}

interface QueuedConfirm {
  id: number
  options: ConfirmActionOptions
  resolve: (accepted: boolean) => void
  opener: HTMLElement | null
}

let nextRequestId = 1
let nextHostId = 1
let activeHostId: number | null = null
let lazyHostRoot: Root | null = null
let lazyHostEl: HTMLDivElement | null = null
const hostIds = new Set<number>()
const queue: QueuedConfirm[] = []
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function registerHost(id: number): () => void {
  hostIds.add(id)
  if (activeHostId === null) {
    activeHostId = id
  }
  emitChange()
  return () => {
    hostIds.delete(id)
    if (activeHostId === id) {
      const next = hostIds.values().next().value
      activeHostId = next !== undefined ? next : null
    }
    emitChange()
  }
}

function ensureLazyHost(): void {
  if (hostIds.size > 0 || typeof document === 'undefined') return
  if (!lazyHostEl) {
    lazyHostEl = document.createElement('div')
    lazyHostEl.setAttribute('data-orrery-confirm-lazy-host', 'true')
    document.body.appendChild(lazyHostEl)
    lazyHostRoot = createRoot(lazyHostEl)
    lazyHostRoot.render(React.createElement(ConfirmDialogHost))
  }
}

function settleCurrent(accepted: boolean): void {
  const finished = queue.shift()
  if (!finished) return
  finished.resolve(accepted)
  emitChange()

  // Ensure focus returns reliably to the element that triggered confirmAction
  if (finished.opener && document.contains(finished.opener)) {
    window.requestAnimationFrame(() => {
      if (
        document.activeElement === document.body ||
        document.activeElement === null
      ) {
        finished.opener?.focus({ preventScroll: true })
      }
    })
  }
}

/**
 * Imperatively prompt the user for confirmation with Style C archival styling.
 * Drop-in async replacement for `window.confirm(...)`.
 *
 * Accepts either a plain string or a structured `ConfirmActionOptions` object.
 */
export function confirmAction(
  input: ConfirmActionOptions | string,
): Promise<boolean> {
  if (typeof window === 'undefined') {
    return Promise.resolve(false)
  }

  const options: ConfirmActionOptions =
    typeof input === 'string' ? { title: input } : input

  const opener =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null

  return new Promise<boolean>((resolve) => {
    queue.push({
      id: nextRequestId++,
      options,
      resolve,
      opener,
    })
    ensureLazyHost()
    emitChange()
  })
}

export function ConfirmDialogHost(): React.JSX.Element | null {
  const hostIdRef = useRef<number | null>(null)
  if (hostIdRef.current === null) {
    hostIdRef.current = nextHostId++
  }

  const settledRef = useRef<number | null>(null)
  const lastOptionsRef = useRef<ConfirmActionOptions | null>(null)
  const [, forceUpdate] = useState(0)

  useEffect(() => {
    const id = hostIdRef.current!
    const onStoreChange = () => forceUpdate((n) => n + 1)
    listeners.add(onStoreChange)
    const unregister = registerHost(id)
    return () => {
      listeners.delete(onStoreChange)
      unregister()
    }
  }, [])

  const isActiveHost = activeHostId === hostIdRef.current
  const current = isActiveHost ? (queue[0] ?? null) : null
  if (current) {
    lastOptionsRef.current = current.options
  }
  const displayOptions = current?.options ?? lastOptionsRef.current

  const handleConfirm = useCallback(() => {
    if (!current || settledRef.current === current.id) return
    settledRef.current = current.id
    settleCurrent(true)
  }, [current])

  const handleCancel = useCallback(() => {
    if (!current || settledRef.current === current.id) return
    settledRef.current = current.id
    settleCurrent(false)
  }, [current])

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen && current && settledRef.current !== current.id) {
        settledRef.current = current.id
        settleCurrent(false)
      }
    },
    [current],
  )

  if (!isActiveHost) {
    return null
  }

  return (
    <ConfirmDialog
      open={current !== null}
      onOpenChange={handleOpenChange}
      title={displayOptions?.title ?? ''}
      description={displayOptions?.description}
      confirmLabel={displayOptions?.confirmLabel}
      cancelLabel={displayOptions?.cancelLabel}
      tone={displayOptions?.tone ?? 'default'}
      icon={displayOptions?.icon}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  )
}
