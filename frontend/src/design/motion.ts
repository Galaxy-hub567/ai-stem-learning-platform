import { useEffect, useState } from 'react'
import type { TargetAndTransition, Transition, Variants } from 'motion/react'

/**
 * Orrery v5 — Tier 3 Expressive Spatial Motion Presets (Arc / Craft Benchmark)
 *
 * Guardrail: UI springs animate chrome, controls, tabs, slips, and spatial
 * stages ONLY. Scientific curves, RK4 physics trajectories, and Mafs plots
 * always render exact mathematical values with zero artificial overshoot.
 */

/** Snappy physical button press & tactile control response */
export const SPRING_TACTILE: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 24,
  mass: 0.75,
}

/** Elastic gliding ink rule / segmented tab indicator (`layoutId`) */
export const SPRING_TAB: Transition = {
  type: 'spring',
  duration: 0.44,
  bounce: 0.30,
}

/** Origin-aware popovers and scholarly `§` citation slips */
export const SPRING_POPOVER: Transition = {
  type: 'spring',
  duration: 0.36,
  bounce: 0.32,
}

/** Shared-element card-to-stage & modal spatial morph */
export const SPRING_MORPH: Transition = {
  type: 'spring',
  duration: 0.48,
  bounce: 0.24,
}

/** Slide-over drawers and sheets */
export const SPRING_SHEET: Transition = {
  type: 'spring',
  duration: 0.46,
  bounce: 0.22,
}

/** Critically damped edge-pinned slide-over drawer spring (zero edge gap) */
export const SPRING_DRAWER: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 38,
  mass: 0.9,
}

/** Specimen cards and interactive exhibit tiles */
export const SPRING_CARD: Transition = {
  type: 'spring',
  duration: 0.42,
  bounce: 0.28,
}

/** Precision brass diamond slider thumb elasticity */
export const SPRING_THUMB: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 28,
  mass: 0.65,
}

/** Crisp non-overshooting ease-out for backdrops and opacity fades */
export const EASE_OUT_FAST: Transition = {
  duration: 0.16,
  ease: [0.23, 1, 0.32, 1],
}

/** Micro-interaction gesture targets */
export const HOVER_LIFT: TargetAndTransition = {
  y: -1.5,
}

export const TAP_PRESS: TargetAndTransition = {
  scale: 0.935,
  y: 0.5,
}

export const TAP_SUBTLE: TargetAndTransition = {
  scale: 0.96,
}

/** Crisp spatial stage entry / exit states (subtle micro-blur clears on settle) */
export const ENTER_STAGE: TargetAndTransition = {
  opacity: 1,
  y: 0,
  scale: 1,
  filter: 'blur(0px)',
  transition: SPRING_MORPH,
}

export const EXIT_STAGE: TargetAndTransition = {
  opacity: 0,
  y: 6,
  scale: 0.985,
  filter: 'blur(3px)',
  transition: { duration: 0.18, ease: [0.23, 1, 0.32, 1] },
}

export const STAGE_VARIANTS: Variants = {
  initial: {
    opacity: 0,
    y: 8,
    scale: 0.985,
    filter: 'blur(3px)',
  },
  animate: ENTER_STAGE,
  exit: EXIT_STAGE,
}

export const POPOVER_VARIANTS: Variants = {
  initial: {
    opacity: 0,
    scale: 0.92,
    filter: 'blur(4px)',
  },
  animate: {
    opacity: 1,
    scale: 1,
    filter: 'blur(0px)',
    transition: SPRING_POPOVER,
  },
  exit: {
    opacity: 0,
    scale: 0.94,
    filter: 'blur(3px)',
    transition: EASE_OUT_FAST,
  },
}

export const MODAL_VARIANTS: Variants = {
  initial: {
    opacity: 0,
    scale: 0.94,
    y: 10,
    filter: 'blur(4px)',
  },
  animate: {
    opacity: 1,
    scale: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: SPRING_MORPH,
  },
  exit: {
    opacity: 0,
    scale: 0.96,
    y: 6,
    filter: 'blur(3px)',
    transition: EASE_OUT_FAST,
  },
}

export const BACKDROP_VARIANTS: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } },
  exit: { opacity: 0, transition: { duration: 0.15, ease: [0.23, 1, 0.32, 1] } },
}

export const DRAWER_VARIANTS: Record<'right' | 'left' | 'bottom' | 'top', Variants> = {
  right: {
    initial: { x: '100%', opacity: 0.92 },
    animate: { x: 0, opacity: 1, transition: SPRING_DRAWER },
    exit: { x: '100%', opacity: 0.92, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } },
  },
  left: {
    initial: { x: '-100%', opacity: 0.92 },
    animate: { x: 0, opacity: 1, transition: SPRING_DRAWER },
    exit: { x: '-100%', opacity: 0.92, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } },
  },
  bottom: {
    initial: { y: '100%', opacity: 0.92 },
    animate: { y: 0, opacity: 1, transition: SPRING_DRAWER },
    exit: { y: '100%', opacity: 0.92, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } },
  },
  top: {
    initial: { y: '-100%', opacity: 0.92 },
    animate: { y: 0, opacity: 1, transition: SPRING_DRAWER },
    exit: { y: '-100%', opacity: 0.92, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } },
  },
}

/**
 * SSR-safe hover capability detection (`@media (hover: hover) and (pointer: fine)`).
 * Prevents sticky hover lifts on touchscreens while keeping crisp desktop elevation.
 */
export function useHoverCapable(): boolean {
  const [canHover, setCanHover] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false
    }
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)')
    const sync = () => setCanHover(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  return canHover
}
