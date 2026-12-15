import { useLayoutEffect, useRef } from 'react'
import { init, type EChartsCoreOption, use } from 'echarts/core'
import { TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

use([CanvasRenderer, TooltipComponent])

export function palette() {
  const css = getComputedStyle(document.documentElement)
  const get = (key: string) => css.getPropertyValue('--' + key).trim()
  const surface = get('surface'),
    ink = get('ink'),
    line = get('line')
  return {
    surface,
    ink,
    line,
    soft: get('surface-2'),
    blue: get('blue'),
    teal: get('teal'),
    rose: get('rose'),
    amber: get('amber'),
    muted: get('muted'),
    primary: get('primary'),
    dark: document.documentElement.dataset.theme === 'aurora',
    tooltip: {
      confine: true,
      renderMode: 'richText',
      backgroundColor: surface,
      borderColor: line,
      textStyle: { color: ink, fontSize: 13, lineHeight: 22 },
      padding: 12,
    },
  }
}
export function usePlot(
  build: (width: number, height: number) => EChartsCoreOption,
  click?: (id: string) => void,
) {
  const target = useRef<HTMLDivElement>(null)
  const action = useRef(click)
  action.current = click
  useLayoutEffect(() => {
    const el = target.current!
    let plot: ReturnType<typeof init> | undefined
    const draw = () => {
      if (!el.clientWidth || !el.clientHeight) return
      if (!plot) {
        plot = init(el)
        plot.on('click', (e) => {
          const id = (e.data as { id?: string } | undefined)?.id || e.name
          if (id) action.current?.(id)
        })
      } else if (plot.getWidth() !== el.clientWidth || plot.getHeight() !== el.clientHeight) plot.resize()
      plot.setOption(build(el.clientWidth, el.clientHeight), true)
    }
    const observer = new ResizeObserver(() => {
      if (plot?.getWidth() !== el.clientWidth || plot?.getHeight() !== el.clientHeight) draw()
    })
    const theme = new MutationObserver(draw)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    observer.observe(el)
    draw()
    return () => {
      observer.disconnect()
      theme.disconnect()
      plot?.dispose()
    }
  }, [build])
  return target
}
