import { FolioFigure } from './design/FolioFigure'
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  type ReactNode,
} from 'react'
import { Ban, CheckCircle2, CircleAlert, LoaderCircle, RefreshCw, Settings2 } from 'lucide-react'
import { api, errorMessage } from './api'
import { SpatialDrawer, SpatialModal } from './design'
import { isActiveTaskStatus, isModelConfigError } from './taskStatus'
import type { AsyncTaskOut, UserOut, ProvinceOut } from './types'
import type { LearnDrafts, LearnSubject } from './student/learnDraft'
import { MathText, plainMathLabel } from './MathText'
export { MathText, plainMathLabel }

export interface StudyWorkspace {
  drafts: LearnDrafts
  wrongReview?: { id: number; subject: LearnSubject; topic: string }
}

export interface Workspace {
  study?: StudyWorkspace
  user: UserOut
  provinces: ProvinceOut[]
  navigate: (path: string) => void
  notify: (message: string, tone?: 'ok' | 'error') => void
  history?: { sessions: { id: number; title: string; subject: string }[]; open: () => void }
  offline: boolean
  settings: (kind: 'province' | 'model' | 'tasks' | 'server') => void
}
const _g = globalThis as { __orreryWorkspaceContext?: ReturnType<typeof createContext<Workspace | null>> }
export const WorkspaceContext =
  _g.__orreryWorkspaceContext ?? (_g.__orreryWorkspaceContext = createContext<Workspace | null>(null))
export function useWorkspace() {
  const value = useContext(WorkspaceContext)
  if (!value) throw new Error('工作区尚未加载')
  return value
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [revision, refresh] = useState(0)
  const [state, set] = useState<{ data?: T; error: string; loading: boolean }>({ loading: true, error: '' })
  const reload = useCallback(() => refresh((v) => v + 1), [])
  const previous = useRef(deps)
  const offline = useContext(WorkspaceContext)?.offline
  const changed = deps.length !== previous.current.length || deps.some((d, i) => !Object.is(d, previous.current[i]))
  const initial = { loading: true, error: '' }
  useEffect(() => {
    let current = true
    previous.current = deps
    set((s) => (changed ? initial : { ...s, ...initial }))
    load()
      .then((data) => {
        if (current) set({ data, loading: false, error: '' })
      })
      .catch((e) => {
        if (current) set((s) => ({ ...s, loading: false, error: errorMessage(e) }))
      })
    return () => {
      current = false
    }
  }, [...deps, revision])
  useEffect(() => {
    if (!offline && state.error && !changed) reload()
  }, [offline])
  // A change of record must never expose the old result, even before the effect runs.
  return { ...state, ...(changed && { ...initial, data: undefined }), reload }
}

export function PageTitle({
  title,
  description,
  children,
  as = 'h1',
}: {
  title: string
  description?: string
  children?: ReactNode
  as?: 'h1' | 'h2'
}) {
  const Heading = as
  return (
    <div className="page-title row justify-between">
      <div>
        <Heading className={as === 'h2' ? 'text-xl font-semibold tracking-tight' : undefined}>
          <MathText text={title} />
        </Heading>
        {description && (
          <p className="muted mt-1.5">
            <MathText text={description} />
          </p>
        )}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  )
}

export function Modal({
  title,
  onClose,
  children,
  wide,
  drawer,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
  drawer?: boolean
}) {
  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) onClose()
    },
    [onClose],
  )

  if (drawer) {
    return (
      <SpatialDrawer
        open
        onOpenChange={handleOpenChange}
        direction="right"
        title={<MathText text={title} />}
        className={wide ? 'orrery-drawer-content--wide' : 'orrery-drawer-content--legacy'}
        bodyClassName="modal-body"
      >
        {children}
      </SpatialDrawer>
    )
  }

  return (
    <SpatialModal
      open
      onOpenChange={handleOpenChange}
      title={<MathText text={title} />}
      size={wide ? 'lg' : 'md'}
      className={wide ? 'orrery-modal--wide' : undefined}
      bodyClassName="modal-body"
    >
      {children}
    </SpatialModal>
  )
}

export function Empty({ title, description, motif = 'pages' }: {
  title: string
  description?: string
  motif?: 'pages' | 'ruler' | 'wave' | 'lens'
}) {
  return (
    <div className="empty-state">
      <FolioFigure instrument={({ pages:'books', ruler:'compass', wave:'orrery', lens:'lens' } as const)[motif]} />
      <strong>{title}</strong>
      {description && <span>{description}</span>}
    </div>
  )
}
export function Loading() {
  return (
    <div role="status" className="muted flex items-center justify-center gap-2 py-12">
      <LoaderCircle size={18} className="animate-spin" />
      加载中…
    </div>
  )
}
export function DashboardSkeleton({ teacher = false }: { teacher?: boolean }) {
  return (
    <div className="stack" role="status">
      <span className="sr-only">正在加载统计数据…</span>
      <div className={teacher ? 'grid sm:grid-cols-3 gap-4' : 'metrics'} aria-hidden="true">
        {Array.from({ length: teacher ? 3 : 4 }, (_, i) => (
          <div key={i} className={teacher ? 'card' : 'card metric'}>
            {!teacher && <div className="skeleton metric-icon" />}
            <div className="flex-1">
              <div className="skeleton h-3 w-2/3 max-w-24" />
              <div className={teacher ? 'skeleton mt-5 h-10 w-16' : 'skeleton mt-3 h-8 w-3/4 max-w-20'} />
            </div>
          </div>
        ))}
      </div>
      <div className={teacher ? '' : 'data-grid'} aria-hidden="true">
        {Array.from({ length: teacher ? 1 : 2 }, (_, i) => (
          <div className="card" key={i}>
            <div className="skeleton h-5 w-32 mb-5" />
            <div className="skeleton h-52" />
          </div>
        ))}
      </div>
    </div>
  )
}
export function ErrorNotice({ error, retry }: { error: unknown; retry?: () => void }) {
  const offline = useContext(WorkspaceContext)?.offline
  if (!error || (offline && retry)) return null
  return (
    <div className="error-notice" role="alert">
      <CircleAlert size={17} />
      <div className="flex-1 min-w-0 whitespace-pre-wrap">{errorMessage(error)}</div>
      {retry && (
        <button type="button" className="btn" onClick={retry}>
          <RefreshCw />
          重试
        </button>
      )}
    </div>
  )
}

type TaskProps = {
  hideFailure?: boolean
  id: string
  onSuccess?: (task: AsyncTaskOut) => void
  onFailure?: (task: AsyncTaskOut) => void
}
export function TaskProgress(props: TaskProps) {
  return <PollTask key={props.id} {...props} />
}
const KNOWN_REGIONS = ['新课标 I 卷', '新课标 II 卷', '自主命题'] as const

export function ProvinceOptions({
  provinces,
  allValue = 'ALL',
  allLabel = '全部考区',
  includeAll = true,
}: {
  provinces: ProvinceOut[]
  allValue?: string
  allLabel?: string
  includeAll?: boolean
}) {
  const nonAll = provinces.filter((p) => p.code !== 'ALL')
  const matched = new Set<string>()
  const groups = KNOWN_REGIONS.map((region) => {
    const items = nonAll.filter((p) => p.exam_region === region)
    items.forEach((p) => matched.add(p.code))
    return { label: region as string, items }
  }).filter((g) => g.items.length > 0)
  const others = nonAll.filter((p) => !matched.has(p.code))
  if (others.length > 0) groups.push({ label: '其他考区', items: others })
  return (
    <>
      {includeAll && <option value={allValue}>{allLabel}</option>}
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.items.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  )
}

function PollTask({ id, onSuccess, onFailure, hideFailure }: TaskProps) {
  const workspace = useContext(WorkspaceContext)
  const [task, setTask] = useState<AsyncTaskOut>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [slow, setSlow] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [cancelling, setCancelling] = useState(false)
  // Polling and cancellation can both observe the same terminal result.
  const settled = useRef(false)
  const mounted = useRef(false)
  const callbacks = useRef({ onSuccess, onFailure })
  callbacks.current = { onSuccess, onFailure }
  function acceptResult(data: AsyncTaskOut) {
    if (!mounted.current || settled.current) return
    setTask(data)
    setError('')
    if (isActiveTaskStatus(data.status)) return
    settled.current = true
    if (data.status === 'succeeded') callbacks.current.onSuccess?.(data)
    else callbacks.current.onFailure?.(data)
  }
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!id) return
    setElapsedSec(0)
    const startedAt = Date.now()
    const tick = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    }, 1000)
    return () => clearInterval(tick)
  }, [id, attempt])
  useEffect(() => {
    if (!id) return
    let alive = true
    let timer: number
    const wait = window.setTimeout(() => {
      if (alive) setSlow(true)
    }, 30000)
    async function poll() {
      if (!alive || settled.current) return
      try {
        const { data } = await api.get<AsyncTaskOut>('/api/tasks/' + encodeURIComponent(id))
        if (!alive || settled.current) return
        acceptResult(data)
        if (settled.current) clearTimeout(wait)
        else timer = window.setTimeout(poll, 1800)
      } catch (e) {
        if (alive && !settled.current) setError(errorMessage(e))
      }
    }
    void poll()
    return () => {
      alive = false
      clearTimeout(timer)
      clearTimeout(wait)
    }
  }, [id, attempt])
  async function handleCancel() {
    if (!id || cancelling || settled.current) return
    setCancelling(true)
    try {
      const { data } = await api.post<AsyncTaskOut>('/api/tasks/' + encodeURIComponent(id) + '/cancel')
      if (!mounted.current || settled.current) return
      if (data.status === 'cancelled') workspace?.notify('后台任务已取消')
      acceptResult(data)
    } catch (e) {
      if (mounted.current && !settled.current) setError(errorMessage(e))
    } finally {
      setCancelling(false)
    }
  }
  if (!id) return null
  if (error)
    return (
      <ErrorNotice
        error={error}
        retry={() => {
          setError('')
          retry((a) => a + 1)
        }}
      />
    )
  if (task?.status === 'cancelled') {
    if (hideFailure) return null
    return (
      <div className="row muted text-[13px]" role="status">
        <Ban size={15} className="shrink-0" />
        <span>任务已取消 · 可关闭此卡片或随时重新发起</span>
      </div>
    )
  }
  if (task?.status === 'failed') {
    if (hideFailure) return null
    const msg = task.error_msg || '请检查模型配置后重试。'
    const needsKey = isModelConfigError(msg)
    return (
      <div className="space-y-2">
        <ErrorNotice error={'任务失败 · ' + msg} />
        {needsKey && workspace && (
          <button
            type="button"
            className="btn"
            onClick={() => workspace.settings('model')}
          >
            <Settings2 size={15} />
            前往模型设置配置 API Key
          </button>
        )}
      </div>
    )
  }
  if (task?.status === 'succeeded')
    return (
      <div className="row text-mastery" role="status">
        <CheckCircle2 size={17} />
        任务已完成
      </div>
    )
  return (
    <div role="status" className="task-progress">
      <div className="row justify-between">
        <div className="row">
          <LoaderCircle size={16} className="animate-spin" />
          <span>
            {task?.status === 'running' ? '正在处理' : '任务排队中'}
            {elapsedSec > 0 ? ` · 已等待 ${elapsedSec} 秒` : ''}
          </span>
        </div>
        <button
          type="button"
          className="link text-[13px] text-[var(--crimson)]"
          disabled={cancelling}
          onClick={() => void handleCancel()}
        >
          {cancelling ? '取消中…' : '取消任务'}
        </button>
      </div>
      <progress aria-label="任务进度" />
      {slow && <p className="muted">处理时间较长，可在任务中心查看进度或随时取消。</p>}
    </div>
  )
}
