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
import { MarkdownMath } from './MarkdownMath'
import { ErrorNotice, Loading, MathText, Modal, useLoad } from './ui'
import type { ResourceDetailOut, ResourceSummaryOut } from './types'

const kinds = {
  lecture: ['讲义', BookText],
  exam_paper: ['历年卷', FileText],
  homework: ['作业', NotebookPen],
  blog: ['博客', FileText],
  video: ['视频', Video],
} as const
const subjects: Record<string, string> = { math: '数学', physics: '物理', chemistry: '化学' }
type Item = Pick<
  ResourceSummaryOut,
  'id' | 'subject' | 'resource_type' | 'title' | 'knowledge_tags' | 'description' | 'source_url' | 'source_origin'
>
export function ResourceList({ items }: { items: Item[] }) {
  const [id, preview] = useState<number>()
  return (
    <>
      <div className="divide-y divide-line">
        {items.map((r) => {
          const [type, Icon] = kinds[r.resource_type as keyof typeof kinds] || kinds.lecture
          return (
            <button type="button" className="resource-row group" key={r.id} onClick={() => preview(r.id)}>
              <span className={'resource-icon ' + r.resource_type}>
                <Icon size={20} />
              </span>
              <span className="flex-1 min-w-0">
                <strong className="group-hover:text-brand">
                  <MathText text={r.title} />
                </strong>
                <span className="mt-1.5 flex flex-wrap items-center gap-2 muted text-xs">
                  {r.source_origin && <span className="badge teal">{r.source_origin}</span>}
                  <MathText
                    text={[subjects[r.subject], type, ...r.knowledge_tags.slice(0, 3)].filter(Boolean).join(' · ')}
                  />
                </span>
              </span>
              {r.source_url ? (
                <ArrowUpRight className="muted" size={17} />
              ) : (
                <ChevronRight className="muted" size={17} />
              )}
            </button>
          )
        })}
      </div>
      {id !== undefined && <ResourcePreview id={id} onClose={() => preview(undefined)} />}
    </>
  )
}

export function ResourcePreview({ id, onClose }: { id: number; onClose: () => void }) {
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
  return (
    <Modal title="学习资料" onClose={onClose} wide>
      {loading && <Loading />}
      <ErrorNotice error={error} retry={reload} />
      {data && (
        <article className="stack">
          <div>
            <h2 className="text-xl">
              <MathText text={data.title} />
            </h2>
            <div className="row mt-3">
              <span className="badge blue">{subjects[data.subject]}</span>
              {data.source_origin && <span className="badge teal">来源：{data.source_origin}</span>}
              {data.knowledge_tags.map((t) => (
                <span key={t} className="badge">
                  <MathText text={t} />
                </span>
              ))}
            </div>
          </div>
          {data.description && <MathText text={data.description} className="muted" />}
          {data.source_url &&
            (/^https?:\/\//i.test(data.source_url) ? (
              <a
                className="btn primary self-start"
                href={data.source_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink />
                打开原文或视频
              </a>
            ) : (
              <ErrorNotice error="该链接地址无效" />
            ))}
          {data.original_filename && (
            <button className="btn self-start" disabled={busy} onClick={save}>
              <Download />
              {busy ? '下载中…' : '下载原文件'}
            </button>
          )}
          <ErrorNotice error={issue} />
          {(data.extracted_text || data.text_preview) && (
            <div className="border-t border-line pt-5">
              <MarkdownMath markdown={data.extracted_text || data.text_preview} />
            </div>
          )}
        </article>
      )}
    </Modal>
  )
}
