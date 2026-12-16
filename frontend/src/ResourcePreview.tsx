import { useState } from 'react'
import {
  ArrowUpRight,
  BookText,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  NotebookPen,
  Video,
} from 'lucide-react'
import { api, download, errorMessage } from './api'
import { SpatialModal, TactileButton } from './design'
import { MarkdownMath } from './MarkdownMath'
import { ErrorNotice, Loading, MathText, useLoad } from './ui'
import type { ResourceDetailOut, ResourceSummaryOut } from './types'

const kinds = {
  lecture: ['讲义', BookText],
  exam_paper: ['历年卷', FileText],
  homework: ['作业', NotebookPen],
  blog: ['博客', FileText],
  video: ['视频', Video],
} as const

const subjects: Record<string, string> = {
  math: '数学',
  physics: '物理',
  chemistry: '化学',
}

type Item = Pick<
  ResourceSummaryOut,
  | 'id'
  | 'subject'
  | 'resource_type'
  | 'title'
  | 'knowledge_tags'
  | 'description'
  | 'source_url'
  | 'source_origin'
>

export function ResourceList({ items }: { items: Item[] }) {
  const [id, preview] = useState<number>()
  return (
    <>
      <div className="divide-y divide-[var(--line)]">
        {items.map((r) => {
          const [type, Icon] =
            kinds[r.resource_type as keyof typeof kinds] || kinds.lecture
          return (
            <button
              type="button"
              className="resource-row group cursor-pointer rounded-md hover:bg-[var(--surface-2)]/50 transition-colors"
              key={r.id}
              onClick={() => preview(r.id)}
            >
              <span className={'resource-icon ' + r.resource_type}>
                <Icon size={19} />
              </span>
              <span className="flex-1 min-w-0">
                <strong className="text-[var(--ink)] group-hover:text-[var(--indigo)] transition-colors">
                  <MathText text={r.title} />
                </strong>
                <span className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                  {r.source_origin && (
                    <span className="badge teal">{r.source_origin}</span>
                  )}
                  <MathText
                    text={[
                      subjects[r.subject],
                      type,
                      ...r.knowledge_tags.slice(0, 3),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                </span>
              </span>
              {r.source_url ? (
                <ArrowUpRight className="text-[var(--muted)] shrink-0" size={16} />
              ) : (
                <ChevronRight className="text-[var(--muted)] shrink-0" size={16} />
              )}
            </button>
          )
        })}
      </div>
      {id !== undefined && (
        <ResourcePreview id={id} onClose={() => preview(undefined)} />
      )}
    </>
  )
}

export function ResourcePreview({
  id,
  onClose,
}: {
  id: number
  onClose: () => void
}) {
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<ResourceDetailOut>('/api/resources/' + id)).data,
    [id],
  )
  const [issue, setIssue] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!data?.original_filename) return
    setBusy(true)
    setIssue('')
    try {
      await download('/api/resources/' + id + '/download', data.original_filename)
    } catch (e) {
      setIssue(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const kindInfo = data
    ? kinds[data.resource_type as keyof typeof kinds] || kinds.lecture
    : null

  const validSourceUrl =
    data?.source_url && /^https?:\/\//i.test(data.source_url)
      ? data.source_url
      : null

  return (
    <SpatialModal
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      size="lg"
      sectionMarker="§ 研习资料"
      title={data ? <MathText text={data.title} /> : '学习资料'}
      description={
        data
          ? [
              subjects[data.subject],
              kindInfo?.[0],
              data.source_origin ? `来源：${data.source_origin}` : '',
            ]
              .filter(Boolean)
              .join(' · ')
          : undefined
      }
      footer={
        data && (validSourceUrl || data.original_filename) ? (
          <div className="w-full flex items-center justify-end gap-2 flex-wrap">
            {data.original_filename && (
              <TactileButton
                variant="outline"
                size="sm"
                loading={busy}
                iconLeft={<Download size={14} />}
                onClick={() => void save()}
              >
                {busy ? '下载中…' : '下载原文件'}
              </TactileButton>
            )}
            {validSourceUrl && (
              <a
                className="orrery-btn orrery-btn--primary orrery-btn--sm"
                href={validSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} />
                打开原文或视频
              </a>
            )}
          </div>
        ) : undefined
      }
    >
      {loading && <Loading />}
      <ErrorNotice error={error} retry={reload} />
      {data && (
        <article className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {subjects[data.subject] && (
              <span className="badge blue">{subjects[data.subject]}</span>
            )}
            {data.source_origin && (
              <span className="badge teal">来源：{data.source_origin}</span>
            )}
            {data.knowledge_tags.map((t) => (
              <span key={t} className="badge">
                <MathText text={t} />
              </span>
            ))}
          </div>

          {data.description && (
            <p className="text-sm leading-7 text-[var(--ink-2)]">
              <MathText text={data.description} />
            </p>
          )}

          {data.source_url && !validSourceUrl && (
            <ErrorNotice error="该链接地址无效" />
          )}

          {issue && <ErrorNotice error={issue} />}

          {(data.extracted_text || data.text_preview) && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 sm:p-5">
              <MarkdownMath
                markdown={data.extracted_text || data.text_preview}
              />
            </div>
          )}
        </article>
      )}
    </SpatialModal>
  )
}
