import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

/**
 * Orrery v5 — Pure Web Audio API + Haptic Tactile Feedback Engine
 *
 * Adapted cleanly for React 18 from MIT `bevel/feedback.ts`.
 * - Opt-in by default (`localStorage('orrery.tactile_sound')`, default `false`).
 * - Synthesizes subtle acoustic study-instrument impulses (zero external audio files).
 * - 100% SSR-safe: never touches `window`, `AudioContext`, or `localStorage` on server.
 */

export const TACTILE_STORAGE_KEY = 'orrery.tactile_sound'

export type TactileSound = 'click' | 'detent' | 'toggle' | 'thunk' | 'none'

export interface TactileFeedbackContextValue {
  enabled: boolean
  setEnabled: (next: boolean) => void
  toggleEnabled: () => void
  click: () => void
  detent: () => void
  toggle: (on?: boolean) => void
  thunk: () => void
  play: (sound: TactileSound) => void
}

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext
}

function readStoredEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(TACTILE_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function writeStoredEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TACTILE_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function tryVibrate(pattern: number | number[]): void {
  if (typeof navigator === 'undefined') return
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern)
    }
  } catch {
    // Ignore unsupported or disallowed vibration calls.
  }
}

const NOOP = () => {}

const DEFAULT_CONTEXT: TactileFeedbackContextValue = {
  enabled: false,
  setEnabled: NOOP,
  toggleEnabled: NOOP,
  click: NOOP,
  detent: NOOP,
  toggle: NOOP,
  thunk: NOOP,
  play: NOOP,
}

const TactileFeedbackContext = createContext<TactileFeedbackContextValue>(DEFAULT_CONTEXT)

export interface TactileFeedbackProviderProps {
  children: React.ReactNode
  defaultEnabled?: boolean
}

export function TactileFeedbackProvider({
  children,
  defaultEnabled = false,
}: TactileFeedbackProviderProps): React.JSX.Element {
  const [enabled, setEnabledState] = useState<boolean>(() => {
    if (typeof window === 'undefined') return defaultEnabled
    try {
      const raw = window.localStorage.getItem(TACTILE_STORAGE_KEY)
      if (raw === 'true') return true
      if (raw === 'false') return false
      return defaultEnabled
    } catch {
      return defaultEnabled
    }
  })

  const audioCtxRef = useRef<AudioContext | null>(null)
  const noiseBufRef = useRef<AudioBuffer | null>(null)
  const lastDetentAtRef = useRef<number>(0)

  const getAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null
    const Ctor =
      window.AudioContext ?? (window as WebkitWindow).webkitAudioContext
    if (!Ctor) return null

    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      try {
        audioCtxRef.current = new Ctor()
      } catch {
        return null
      }
    }
    const ctx = audioCtxRef.current
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {})
    }
    return ctx
  }, [])

  const getNoiseBuffer = useCallback((ctx: AudioContext): AudioBuffer => {
    if (noiseBufRef.current && noiseBufRef.current.sampleRate === ctx.sampleRate) {
      return noiseBufRef.current
    }
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.04))
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.25))
    }
    noiseBufRef.current = buffer
    return buffer
  }, [])

  useEffect(() => {
    return () => {
      const ctx = audioCtxRef.current
      audioCtxRef.current = null
      noiseBufRef.current = null
      if (ctx && ctx.state !== 'closed') {
        ctx.close().catch(() => {})
      }
    }
  }, [])

  // Sync across tabs if user flips the study sound switch elsewhere.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onStorage = (e: StorageEvent) => {
      if (e.key === TACTILE_STORAGE_KEY) {
        setEnabledState(readStoredEnabled())
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next)
    writeStoredEnabled(next)
  }, [])

  const click = useCallback(() => {
    if (!enabled) return
    tryVibrate(6)
    const ctx = getAudioContext()
    if (!ctx) return
    try {
      const now = ctx.currentTime

      // Crisp mechanical brass/wood transient
      const osc = ctx.createOscillator()
      const oscGain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(760, now)
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.018)
      oscGain.gain.setValueAtTime(0.055, now)
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02)
      osc.connect(oscGain)
      oscGain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.022)

      // Subtle filtered impulse air-click
      const src = ctx.createBufferSource()
      src.buffer = getNoiseBuffer(ctx)
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(1900, now)
      filter.Q.setValueAtTime(2.2, now)
      const nGain = ctx.createGain()
      nGain.gain.setValueAtTime(0.032, now)
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.014)
      src.connect(filter)
      filter.connect(nGain)
      nGain.connect(ctx.destination)
      src.start(now)
      src.stop(now + 0.016)
    } catch {
      // Never allow audio synthesis errors to disrupt UI interactions.
    }
  }, [enabled, getAudioContext, getNoiseBuffer])

  const detent = useCallback(() => {
    if (!enabled) return
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
    // Rate-limit rapid slider drags so vernier ticks stay clean and unclipped.
    if (nowMs - lastDetentAtRef.current < 26) return
    lastDetentAtRef.current = nowMs

    tryVibrate(3)
    const ctx = getAudioContext()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(2200, now)
      osc.frequency.exponentialRampToValueAtTime(1150, now + 0.009)
      gain.gain.setValueAtTime(0.034, now)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.011)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.013)
    } catch {
      // Ignore synthesis errors.
    }
  }, [enabled, getAudioContext])

  const toggle = useCallback(
    (on = true) => {
      if (!enabled) return
      tryVibrate(8)
      const ctx = getAudioContext()
      if (!ctx) return
      try {
        const now = ctx.currentTime
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        if (on) {
          osc.frequency.setValueAtTime(490, now)
          osc.frequency.exponentialRampToValueAtTime(760, now + 0.024)
        } else {
          osc.frequency.setValueAtTime(680, now)
          osc.frequency.exponentialRampToValueAtTime(420, now + 0.024)
        }
        gain.gain.setValueAtTime(0.05, now)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.03)
      } catch {
        // Ignore synthesis errors.
      }
    },
    [enabled, getAudioContext],
  )

  const thunk = useCallback(() => {
    if (!enabled) return
    tryVibrate(12)
    const ctx = getAudioContext()
    if (!ctx) return
    try {
      const now = ctx.currentTime

      // Warm low desk-settle resonance
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(185, now)
      osc.frequency.exponentialRampToValueAtTime(68, now + 0.038)
      gain.gain.setValueAtTime(0.085, now)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.044)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.046)

      // Soft muted wood body transient
      const src = ctx.createBufferSource()
      src.buffer = getNoiseBuffer(ctx)
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(650, now)
      const nGain = ctx.createGain()
      nGain.gain.setValueAtTime(0.038, now)
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.024)
      src.connect(filter)
      filter.connect(nGain)
      nGain.connect(ctx.destination)
      src.start(now)
      src.stop(now + 0.028)
    } catch {
      // Ignore synthesis errors.
    }
  }, [enabled, getAudioContext, getNoiseBuffer])

  const play = useCallback(
    (sound: TactileSound) => {
      switch (sound) {
        case 'click':
          click()
          break
        case 'detent':
          detent()
          break
        case 'toggle':
          toggle(true)
          break
        case 'thunk':
          thunk()
          break
        case 'none':
        default:
          break
      }
    },
    [click, detent, toggle, thunk],
  )

  const toggleEnabled = useCallback(() => {
    setEnabledState((prev) => {
      const next = !prev
      writeStoredEnabled(next)
      if (next) {
        // Audible confirmation when opting in.
        const ctx = getAudioContext()
        if (ctx) {
          try {
            const now = ctx.currentTime
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.type = 'sine'
            osc.frequency.setValueAtTime(520, now)
            osc.frequency.exponentialRampToValueAtTime(780, now + 0.028)
            gain.gain.setValueAtTime(0.05, now)
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032)
            osc.connect(gain)
            gain.connect(ctx.destination)
            osc.start(now)
            osc.stop(now + 0.034)
          } catch {
            // Ignore synthesis errors.
          }
        }
      }
      return next
    })
  }, [getAudioContext])

  const value = useMemo<TactileFeedbackContextValue>(
    () => ({
      enabled,
      setEnabled,
      toggleEnabled,
      click,
      detent,
      toggle,
      thunk,
      play,
    }),
    [enabled, setEnabled, toggleEnabled, click, detent, toggle, thunk, play],
  )

  return React.createElement(TactileFeedbackContext.Provider, { value }, children)
}

export function useTactileFeedback(): TactileFeedbackContextValue {
  return useContext(TactileFeedbackContext)
}
