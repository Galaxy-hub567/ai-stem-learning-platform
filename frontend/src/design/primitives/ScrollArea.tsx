import React, {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'

export type ScrollAreaOrientation = 'vertical' | 'horizontal' | 'both'

export interface ScrollAreaProps {
  children: React.ReactNode
  maxHeight?: number | string
  orientation?: ScrollAreaOrientation
  /** Apply subtle edge fade masks when content overflows (default true) */
  fadeMasks?: boolean
  className?: string
  viewportClassName?: string
  style?: React.CSSProperties
  viewportStyle?: React.CSSProperties
  ariaLabel?: string
  role?: React.AriaRole
}

interface OverflowEdges {
  top: boolean
  bottom: boolean
  left: boolean
  right: boolean
}

const INITIAL_EDGES: OverflowEdges = {
  top: false,
  bottom: false,
  left: false,
  right: false,
}

export const ScrollArea = forwardRef<HTMLDivElement, ScrollAreaProps>(
  function ScrollArea(
    {
      children,
      maxHeight,
      orientation = 'vertical',
      fadeMasks = true,
      className,
      viewportClassName,
      style,
      viewportStyle,
      ariaLabel,
      role,
    },
    forwardedRef,
  ) {
    const innerRef = useRef<HTMLDivElement | null>(null)
    const rafRef = useRef<number | null>(null)
    const [edges, setEdges] = useState<OverflowEdges>(INITIAL_EDGES)

    const setViewportRef = useCallback(
      (node: HTMLDivElement | null) => {
        innerRef.current = node
        if (typeof forwardedRef === 'function') {
          forwardedRef(node)
        } else if (forwardedRef) {
          forwardedRef.current = node
        }
      },
      [forwardedRef],
    )

    const measure = useCallback(() => {
      const el = innerRef.current
      if (!el || !fadeMasks) {
        setEdges((prev) =>
          prev.top || prev.bottom || prev.left || prev.right
            ? INITIAL_EDGES
            : prev,
        )
        return
      }

      const eps = 2
      const checkY = orientation === 'vertical' || orientation === 'both'
      const checkX = orientation === 'horizontal' || orientation === 'both'

      const nextTop = checkY && el.scrollTop > eps
      const nextBottom =
        checkY && el.scrollTop + el.clientHeight < el.scrollHeight - eps
      const nextLeft = checkX && el.scrollLeft > eps
      const nextRight =
        checkX && el.scrollLeft + el.clientWidth < el.scrollWidth - eps

      setEdges((prev) => {
        if (
          prev.top === nextTop &&
          prev.bottom === nextBottom &&
          prev.left === nextLeft &&
          prev.right === nextRight
        ) {
          return prev
        }
        return {
          top: nextTop,
          bottom: nextBottom,
          left: nextLeft,
          right: nextRight,
        }
      })
    }, [fadeMasks, orientation])

    const scheduleMeasure = useCallback(() => {
      if (typeof window === 'undefined') return
      if (rafRef.current !== null) return
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null
        measure()
      })
    }, [measure])

    useEffect(() => {
      measure()
      const el = innerRef.current
      if (!el || !fadeMasks || typeof ResizeObserver === 'undefined') return

      const observer = new ResizeObserver(scheduleMeasure)
      observer.observe(el)
      if (el.firstElementChild) {
        observer.observe(el.firstElementChild)
      }
      return () => {
        observer.disconnect()
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current)
          rafRef.current = null
        }
      }
    }, [children, fadeMasks, measure, scheduleMeasure])

    const resolvedMaxHeight =
      typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight

    const rootClasses = ['orrery-scroll-area', className]
      .filter(Boolean)
      .join(' ')

    const viewportClasses = [
      'orrery-scroll-area__viewport',
      `orrery-scroll-area__viewport--${orientation}`,
      fadeMasks ? 'orrery-scroll-area__viewport--masked' : '',
      viewportClassName,
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <div className={rootClasses} style={style}>
        <div
          ref={setViewportRef}
          role={role}
          aria-label={ariaLabel}
          data-scroll-area="true"
          data-fade-top={edges.top ? 'true' : undefined}
          data-fade-bottom={edges.bottom ? 'true' : undefined}
          data-fade-left={edges.left ? 'true' : undefined}
          data-fade-right={edges.right ? 'true' : undefined}
          className={viewportClasses}
          style={{
            maxHeight: resolvedMaxHeight,
            ...viewportStyle,
          }}
          onScroll={fadeMasks ? scheduleMeasure : undefined}
        >
          {children}
        </div>
      </div>
    )
  },
)
