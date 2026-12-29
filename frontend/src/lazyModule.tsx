import { lazy, type ComponentType } from 'react'

export function PanelLoading() {
  return (
    <div
      className="fixed right-4 top-4 z-[1000] rounded-md bg-[var(--surface)] px-4 py-2 shadow-md"
      role="status"
    >
      正在加载…
    </div>
  )
}

// React.lazy and the browser both remember failed imports. An explicit reload
// picks up fresh asset URLs after a release without discarding work automatically.
export function lazyModule<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  dismiss?: (props: P) => void,
) {
  return lazy(async () => {
    try {
      return await load()
    } catch (error) {
      console.error('无法加载页面资源', error)
      return {
        default: (props: P) => (
          <div className="offline fixed top-4 inset-x-4 z-[1000] flex-wrap" role="alert">
            <span>页面资源加载失败。请检查网络连接，保存当前内容后刷新页面。</span>
            <button className="btn" onClick={() => window.location.reload()}>刷新页面</button>
            {dismiss && <button className="btn" onClick={() => dismiss(props)}>关闭</button>}
          </div>
        ),
      }
    }
  })
}
