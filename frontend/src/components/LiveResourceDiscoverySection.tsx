import { useEffect, useRef, useState } from 'react'
import {
  BookmarkCheck,
  BookmarkPlus,
  Clock,
  ExternalLink,
  Globe,
  RefreshCw,
  Search,
  UserRound,
  Video,
} from 'lucide-react'
import { api, errorMessage } from '../api'
import { SelectField, TactileButton, type SelectFieldOption } from '../design'
import { Empty, ErrorNotice, Loading, useWorkspace } from '../ui'

type DiscoverTopic = {
  subject: string
  topic: string
  reason: string
  source_kind: string
  search_query: string
}

export type DiscoveredResource = {
  title: string
  url: string
  source: string
  kind: 'video' | 'article' | string
  author: string
  duration: string
  snippet: string
  published_at?: string
  subject: string
  topic: string
  reason: string
  search_query: string
  source_type?: string
  is_live?: boolean
}

type DiscoverRecommendedResponse = {
  province_name: string
  exam_region: string
  topics: DiscoverTopic[]
  items: DiscoveredResource[]
}

type DiscoverSearchResponse = {
  query: string
  search_query: string
  subject: string
  items: DiscoveredResource[]
}

type SaveToVaultResponse = {
  already_saved: boolean
  id: string
  title: string
  url: string
}

const SUBJECT_FILTER_OPTIONS: ReadonlyArray<SelectFieldOption> = [
  { value: '', label: '全部学科' },
  { value: 'math', label: '数学' },
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
]

function formatDuration(raw?: string | null): string {
  const s = (raw || '').trim()
  if (!s) return ''
  if (/^\d+$/.test(s)) {
    const total = Number(s)
    const mins = Math.floor(total / 60)
    const secs = total % 60
    return `${mins}:${String(secs).padStart(2, '0')}`
  }
  const parts = s.split(':')
  if (parts.length === 2 && parts.every((p) => /^\d+$/.test(p))) {
    return `${Number(parts[0])}:${String(Number(parts[1])).padStart(2, '0')}`
  }
  if (parts.length === 3 && parts.every((p) => /^\d+$/.test(p))) {
    return `${Number(parts[0])}:${String(Number(parts[1])).padStart(2, '0')}:${String(Number(parts[2])).padStart(2, '0')}`
  }
  return s
}

const SUBJECT_BADGE: Record<string, { label: string; cls: string }> = {
  math: { label: '数学', cls: 'badge blue' },
  physics: { label: '物理', cls: 'badge teal' },
  chemistry: { label: '化学', cls: 'badge amber' },
}

type LastFailedOp =
  | { kind: 'recommended'; refresh: boolean; subject: string }
  | { kind: 'search'; query: string; subject: string }

export function LiveResourceDiscoverySection({
  onSavedToVault,
}: {
  onSavedToVault?: () => void
}) {
  const { notify } = useWorkspace()
  const [searchInput, setSearchInput] = useState('')
  const [searchSubject, setSearchSubject] = useState('')
  const [viewMode, setViewMode] = useState<'recommended' | 'search'>('recommended')
  const [recData, setRecData] = useState<DiscoverRecommendedResponse | null>(null)
  const [searchData, setSearchData] = useState<DiscoverSearchResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const [lastFailedOp, setLastFailedOp] = useState<LastFailedOp | null>(null)
  const [savingUrls, setSavingUrls] = useState<Record<string, boolean>>({})
  const [savedUrls, setSavedUrls] = useState<Record<string, boolean>>({})

  const reqSeqRef = useRef(0)
  const abortCtrlRef = useRef<AbortController | null>(null)

  function beginRequest(): { seq: number; signal: AbortSignal } {
    abortCtrlRef.current?.abort()
    const ctrl = new AbortController()
    abortCtrlRef.current = ctrl
    const seq = ++reqSeqRef.current
    return { seq, signal: ctrl.signal }
  }

  async function loadRecommended(refresh = false, subjectOverride?: string) {
    const activeSubject = subjectOverride !== undefined ? subjectOverride : searchSubject
    const { seq, signal } = beginRequest()
    setSearching(false)
    if (refresh) {
      setRefreshing(true)
      setLoading(false)
    } else if (!recData) {
      setLoading(true)
      setRefreshing(false)
    } else {
      setRefreshing(false)
    }
    setError('')
    setLastFailedOp(null)
    try {
      const { data } = await api.get<DiscoverRecommendedResponse>('/api/discover/recommended', {
        params: {
          refresh,
          subject: activeSubject || undefined,
          limit: 6,
        },
        signal,
      })
      if (seq !== reqSeqRef.current || signal.aborted) return
      setRecData(data)
      setViewMode('recommended')
      setLastFailedOp(null)
      if (refresh) {
        notify('已根据你的学习记录刷新推荐资料')
      }
    } catch (e) {
      if (seq !== reqSeqRef.current || signal.aborted) return
      setError(errorMessage(e))
      setLastFailedOp({ kind: 'recommended', refresh, subject: activeSubject })
    } finally {
      if (seq === reqSeqRef.current) {
        if (abortCtrlRef.current?.signal === signal) {
          abortCtrlRef.current = null
        }
        setLoading(false)
        setRefreshing(false)
      }
    }
  }

  useEffect(() => {
    void loadRecommended(false, '')
    return () => {
      reqSeqRef.current += 1
      abortCtrlRef.current?.abort()
      abortCtrlRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleLiveSearch(explicitQuery?: string, explicitSubject?: string) {
    const q = (explicitQuery ?? searchInput).trim()
    const sub = explicitSubject !== undefined ? explicitSubject : searchSubject
    if (!q) {
      setError('请输入你想查找的知识点或题型关键词。')
      setLastFailedOp(null)
      return
    }
    const { seq, signal } = beginRequest()
    setLoading(false)
    setRefreshing(false)
    setSearching(true)
    setError('')
    setLastFailedOp(null)
    try {
      const { data } = await api.post<DiscoverSearchResponse>(
        '/api/discover/search',
        {
          query: q,
          subject: sub || '',
          limit: 6,
        },
        { signal },
      )
      if (seq !== reqSeqRef.current || signal.aborted) return
      setSearchData(data)
      setViewMode('search')
      setLastFailedOp(null)
    } catch (e) {
      if (seq !== reqSeqRef.current || signal.aborted) return
      setError(errorMessage(e))
      setLastFailedOp({ kind: 'search', query: q, subject: sub })
    } finally {
      if (seq === reqSeqRef.current) {
        if (abortCtrlRef.current?.signal === signal) {
          abortCtrlRef.current = null
        }
        setSearching(false)
      }
    }
  }

  function retryLastFailed() {
    if (!lastFailedOp) {
      void loadRecommended(false)
      return
    }
    if (lastFailedOp.kind === 'search') {
      setSearchInput(lastFailedOp.query)
      setSearchSubject(lastFailedOp.subject)
      void handleLiveSearch(lastFailedOp.query, lastFailedOp.subject)
    } else {
      void loadRecommended(lastFailedOp.refresh, lastFailedOp.subject)
    }
  }

  async function handleSaveToVault(item: DiscoveredResource) {
    if (!item.url || savingUrls[item.url] || savedUrls[item.url]) return
    setSavingUrls((prev) => ({ ...prev, [item.url]: true }))
    try {
      const { data } = await api.post<SaveToVaultResponse>('/api/discover/save-to-vault', {
        title: item.title,
        url: item.url,
        snippet: item.snippet,
        subject: item.subject || null,
        source: item.source,
        reason: item.reason,
        kind: item.kind,
        author: item.author,
        duration: item.duration,
      })
      setSavedUrls((prev) => ({ ...prev, [item.url]: true }))
      notify(data.already_saved ? '该资料已在你的个人资料库中' : '已存入个人资料库')
      if (!data.already_saved) {
        onSavedToVault?.()
      }
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setSavingUrls((prev) => ({ ...prev, [item.url]: false }))
    }
  }

  const displayedItems = viewMode === 'search' ? (searchData?.items ?? []) : (recData?.items ?? [])
  const isBusy = loading || refreshing || searching

  return (
    <section
      className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden"
      aria-label="为你实时发现的学习资料"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 text-[17px] font-semibold tracking-tight text-[var(--ink)]">
              为你实时发现的学习资料
            </h2>
            {recData?.province_name && viewMode === 'recommended' && (
              <span className="badge text-[13px] leading-snug px-2.5 py-0.5">
                {recData.province_name}
                {recData.exam_region ? ` · ${recData.exam_region}` : ''}
              </span>
            )}
          </div>
          <p className="text-[14px] leading-6 text-[var(--muted)] m-0">
            结合你的错题、学习记忆与考区高频考点，实时检索 B 站精讲视频与公开资料，也可直接输入知识点搜索。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {viewMode === 'search' && (
            <TactileButton
              variant="ghost"
              size="sm"
              className="!text-[13.5px]"
              onClick={() => {
                reqSeqRef.current += 1
                abortCtrlRef.current?.abort()
                abortCtrlRef.current = null
                setSearching(false)
                setError('')
                setLastFailedOp(null)
                setViewMode('recommended')
              }}
            >
              返回学习记录推荐
            </TactileButton>
          )}
          <TactileButton
            variant="outline"
            size="sm"
            className="!text-[13.5px]"
            loading={refreshing}
            disabled={searching}
            iconLeft={<RefreshCw size={14} />}
            onClick={() => void loadRecommended(true)}
          >
            根据我的学习记录刷新推荐
          </TactileButton>
        </div>
      </div>

      <div className="p-5 space-y-4">
        <form
          className="flex flex-wrap items-center gap-2.5"
          onSubmit={(e) => {
            e.preventDefault()
            void handleLiveSearch()
          }}
        >
          <div className="relative flex-1 min-w-[240px]">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]"
              aria-hidden="true"
            />
            <input
              aria-label="联网搜资料关键词"
              type="search"
              className="w-full h-[40px] rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] pl-9 pr-3 text-[14.5px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--indigo)] focus:outline-none"
              placeholder="输入想查的知识点或题型，如：电磁感应双杆模型、导数含参讨论、化学平衡图像…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              disabled={searching}
            />
          </div>
          <div className="w-[126px]">
            <SelectField
              size="sm"
              value={searchSubject}
              onChange={setSearchSubject}
              options={SUBJECT_FILTER_OPTIONS}
              disabled={searching}
              ariaLabel="按学科筛选联网资料"
            />
          </div>
          <TactileButton
            type="submit"
            variant="primary"
            size="sm"
            className="!text-[14px] !h-[40px]"
            loading={searching}
            iconLeft={<Globe size={15} />}
          >
            联网搜资料
          </TactileButton>
        </form>

        {viewMode === 'recommended' && !!recData?.topics?.length && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.5px] text-[var(--muted)]">当前关注焦点：</span>
            {recData.topics.map((t) => {
              const badge = SUBJECT_BADGE[t.subject]
              return (
                <button
                  key={`${t.subject}-${t.topic}`}
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-1 text-[13.5px] text-[var(--ink)] hover:border-[var(--indigo)] transition-colors cursor-pointer"
                  title={t.reason}
                  onClick={() => {
                    setSearchInput(t.topic)
                    setSearchSubject(t.subject)
                    void handleLiveSearch(t.topic, t.subject)
                  }}
                >
                  {badge && <span className={badge.cls}>{badge.label}</span>}
                  <span>{t.topic}</span>
                </button>
              )
            })}
          </div>
        )}

        {viewMode === 'search' && searchData && (
          <div className="text-[13.5px] text-[var(--muted)]">
            联网检索「<strong className="text-[var(--ink)]">{searchData.query}</strong>」共找到{' '}
            {searchData.items.length} 条公开学习资料
          </div>
        )}

        {error && <ErrorNotice error={error} retry={lastFailedOp ? retryLastFailed : undefined} />}

        {isBusy && !displayedItems.length ? (
          <Loading />
        ) : !displayedItems.length ? (
          <Empty
            title="暂时没有找到匹配的公开资料"
            description="可以换一个更具体的知识点关键词点击「联网搜资料」，或稍后刷新推荐。"
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {displayedItems.map((item) => {
              const safeUrl = /^https?:\/\//i.test(item.url)
              const isVideo = item.kind === 'video'
              const isBili = isVideo && item.source.includes('哔哩哔哩')
              const sourceBadge = isBili
                ? '哔哩哔哩视频'
                : isVideo
                  ? `${item.source || '教学视频'}`
                  : '网页资料'
              const subjectBadge = SUBJECT_BADGE[item.subject]
              const saved = Boolean(savedUrls[item.url])
              const saving = Boolean(savingUrls[item.url])

              return (
                <article
                  key={item.url}
                  className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[13px] font-medium ' +
                          (isVideo ? 'badge teal' : 'badge blue')
                        }
                      >
                        {isVideo ? <Video size={14} /> : <Globe size={14} />}
                        <span>{sourceBadge}</span>
                      </span>
                      {!isVideo && item.source && item.source !== '网页资料' && (
                        <span className="badge text-[13px]">{item.source}</span>
                      )}
                      {subjectBadge && <span className={subjectBadge.cls}>{subjectBadge.label}</span>}
                      {item.is_live === false && (
                        <span className="badge text-[13px]">权威导航</span>
                      )}
                    </div>

                    <h3 className="m-0 text-[15px] font-semibold leading-snug text-[var(--ink)]">
                      {safeUrl ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:underline text-[var(--ink)]"
                        >
                          {item.title}
                        </a>
                      ) : (
                        item.title
                      )}
                    </h3>

                    {(item.author || item.duration) && (
                      <div className="flex flex-wrap items-center gap-3 text-[13.5px] text-[var(--muted)]">
                        {item.author && (
                          <span className="inline-flex items-center gap-1">
                            <UserRound size={14} />
                            <span>{item.author}</span>
                          </span>
                        )}
                        {item.duration && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Clock size={14} />
                            <span>{formatDuration(item.duration)}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {item.snippet && (
                      <p className="m-0 text-[13.5px] leading-6 text-[var(--ink-2)] line-clamp-2">
                        {item.snippet}
                      </p>
                    )}

                    {item.reason && (
                      <div className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[13.5px] leading-5 text-[var(--ink-2)]">
                        <strong className="font-medium text-[var(--ink)]">推荐依据：</strong>
                        <span>{item.reason}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[var(--line)]">
                    {safeUrl ? (
                      <a
                        className="orrery-btn orrery-btn--ghost orrery-btn--sm !text-[13.5px]"
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>打开原站</span>
                        <ExternalLink size={14} />
                      </a>
                    ) : (
                      <span className="text-[13.5px] text-[var(--muted)]">链接不可用</span>
                    )}
                    <TactileButton
                      variant={saved ? 'outline' : 'primary'}
                      size="sm"
                      className="!text-[13.5px]"
                      disabled={saved || !safeUrl}
                      loading={saving}
                      iconLeft={saved ? <BookmarkCheck size={15} /> : <BookmarkPlus size={15} />}
                      onClick={() => void handleSaveToVault(item)}
                    >
                      {saved ? '已存入个人资料库' : '存入个人资料库'}
                    </TactileButton>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
