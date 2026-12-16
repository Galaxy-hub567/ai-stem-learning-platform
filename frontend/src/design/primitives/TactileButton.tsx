import React, { forwardRef, useCallback } from 'react'
import { motion, type HTMLMotionProps } from 'motion/react'
import { useTactileFeedback } from '../feedback'
import { HOVER_LIFT, SPRING_TACTILE, TAP_PRESS, useHoverCapable } from '../motion'

export type TactileButtonVariant =
  | 'primary'
  | 'vermilion'
  | 'danger'
  | 'brass'
  | 'outline'
  | 'ghost'
  | 'subtle'

export type TactileButtonSize = 'xs' | 'sm' | 'md'

export type TactileButtonSound = 'click' | 'toggle' | 'thunk' | 'none'

export interface TactileButtonProps
  extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: TactileButtonVariant
  size?: TactileButtonSize
  sound?: TactileButtonSound
  active?: boolean
  loading?: boolean
  iconLeft?: React.ReactNode
  iconRight?: React.ReactNode
  children?: React.ReactNode
}

export const TactileButton = forwardRef<HTMLButtonElement, TactileButtonProps>(
  function TactileButton(
    {
      variant = 'outline',
      size = 'sm',
      sound = 'click',
      active = false,
      loading = false,
      disabled = false,
      type = 'button',
      iconLeft,
      iconRight,
      className,
      onPointerDown,
      onKeyDown,
      whileHover,
      whileTap,
      transition,
      children,
      ...rest
    },
    ref,
  ) {
    const feedback = useTactileFeedback()
    const canHover = useHoverCapable()
    const isDisabled = disabled || loading

    const handlePointerDown = useCallback(
      (event: React.PointerEvent<HTMLButtonElement>) => {
        if (!isDisabled && event.button === 0 && sound !== 'none') {
          feedback.play(sound)
        }
        onPointerDown?.(event)
      },
      [feedback, isDisabled, onPointerDown, sound],
    )

    const handleKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLButtonElement>) => {
        if (
          !isDisabled &&
          sound !== 'none' &&
          !event.repeat &&
          (event.key === 'Enter' || event.key === ' ')
        ) {
          feedback.play(sound)
        }
        onKeyDown?.(event)
      },
      [feedback, isDisabled, onKeyDown, sound],
    )

    const classes = [
      'orrery-btn',
      `orrery-btn--${variant}`,
      `orrery-btn--${size}`,
      className,
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <motion.button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        data-active={active ? 'true' : undefined}
        className={classes}
        whileHover={isDisabled || !canHover ? undefined : (whileHover ?? HOVER_LIFT)}
        whileTap={isDisabled ? undefined : (whileTap ?? TAP_PRESS)}
        transition={transition ?? SPRING_TACTILE}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
        {...rest}
      >
        {loading ? (
          <span className="orrery-btn__spinner" aria-hidden="true" />
        ) : (
          iconLeft && <span className="orrery-btn__icon">{iconLeft}</span>
        )}
        {children}
        {!loading && iconRight && (
          <span className="orrery-btn__icon">{iconRight}</span>
        )}
      </motion.button>
    )
  },
)
