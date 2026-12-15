import { useEffect, useState } from 'react'
import {
  BookOpen,
  ClipboardPaste,
  Download,
  FileText,
  FileUp,
  Link2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Video,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import { Empty, ErrorNotice, Loading, MathText, Modal, PageTitle, useLoad, useWorkspace } from '../ui'
import { ResourcePreview } from '../ResourcePreview'
import type { ResourceSummaryOut as Resource } from '../types'
import { ConfirmDelete, Field, localDate, Provinces, Subjects, subjects, useAction } from './shared'

const kinds: Record<string, string> = {
  lecture: '讲义',
  exam_paper: '历年卷',
  homework: '作业',
  blog: '博客',
  video: '视频',
}
const modes = [
  { id: 'upload', label: '上传文件', icon: FileUp },
  { id: 'text', label: '粘贴文本', icon: ClipboardPaste },
  { id: 'link', label: '录入外链', icon: Link2 },
] as const

function ResourceForm({ item, close, done }: { item?: Resource; close: () => void; done: () => void }) {
  const [mode, setMode] = useState<(typeof modes)[number]['id']>(item?.source_url ? 'link' : 'upload')
  const [file, setFile] = useState<File>()
  const [drag, setDrag] = useState(false)
  const [title, setTitle] = useState(item?.title ?? '')
  const [subject, setSubject] = useState(item?.subject ?? 'math')
  const [province, setProvince] = useState(item?.province_code ?? 'ALL')
  const [kind, setKind] = useState(item?.resource_type ?? 'lecture')
  const [tags, setTags] = useState(item?.knowledge_tags.join('，') ?? '')
  const [desc, setDesc] = useState(item?.description ?? '')
  const [link, setLink] = useState(item?.source_url ?? '')
  const [body, setBody] = useState('')
  const { busy, error, run, setError } = useAction()
  function choose(next?: File) {
    if (!next) return
    if (!/\.(pdf|docx|txt|md)$/i.test(next.name)) {
      setFile(undefined)
      setError('仅支持 TXT、MD、PDF 或 DOCX 文件。')
      return
    }
    setError('')
    if (!title || title === file?.name.replace(/\.[^.]+$/, ''))
      setTitle(next.name.replace(/\.[^.]+$/, '').slice(0, 200))
    setFile(next)
  }
  async function save() {
    if (!title.trim()) throw new Error('请填写资料标题。')
    if (mode === 'link' && !/^https?:\/\//.test(link.trim()))
      throw new Error('请填写以 http:// 或 https:// 开头的链接。')
    const meta = {
      title: title.trim(),
      subject,
      province_code: province,
      description: desc.trim(),
      knowledge_tags: tags
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean),
    }
    if (item) {
      await api.put('/api/resources/' + item.id, {
        ...meta,
        ...(mode === 'link' ? { source_url: link.trim() } : {}),
      })
    } else if (mode === 'upload') {
      if (!file) throw new Error('请选择一个文件。')
      const form = new FormData()
      form.append('file', file)
      Object.entries({ ...meta, knowledge_tags: meta.knowledge_tags.join(','), resource_type: kind }).forEach(
        ([key, value]) => form.append(key, value),
      )
      await api.post('/api/resources/upload', form)
    } else if (mode === 'text') {
      if (body.trim().length < 20) throw new Error('资料正文至少需要 20 个字符。')
      await api.post('/api/resources/text', { ...meta, resource_type: kind, content_text: body.trim() })
    } else {
      await api.post('/api/resources/link', { ...meta, resource_type: kind, source_url: link.trim() })
    }
    done()
  }
  return (
    <Modal title={item ? '编辑资料信息' : '添加教学资源'} onClose={() => !busy && close()}>
      <form
        className="teacher-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(save)
        }}
      >
        {!item && (
          <div className="teacher-tabs">
            {modes.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                disabled={busy}
                aria-pressed={mode === id}
                onClick={() => {
                  setMode(id)
                  if (id === 'link' && mode !== 'link') setKind('blog')
                  if (id !== 'link' && mode === 'link') setKind('lecture')
                  setError('')
                }}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>
        )}
        {!item && mode === 'upload' && (
          <label
            className={
              'relative cursor-pointer flex flex-col items-center gap-2 rounded-lg border border-dashed p-5 text-sm text-center focus-within:ring-2 ' +
              (drag ? 'border-blue-500 bg-blue-50' : 'border-stone-300 bg-stone-50')
            }
            onDragOver={(e) => {
              e.preventDefault()
              setDrag(true)
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDrag(false)
              choose(e.dataTransfer.files[0])
            }}
          >
            <FileUp size={23} color="var(--blue)" />
            <span className="break-all">{file ? file.name : '点击选择文件，或拖放到这里'}</span>
            <span className="muted text-xs">TXT、MD、PDF、DOCX</span>
            <input
              type="file"
              aria-label="选择资料文件"
              className="sr-only"
              accept=".txt,.md,.pdf,.docx"
              onChange={(e) => {
                choose(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </label>
        )}
        <Field label="资料标题">
          <input
            required
            maxLength={200}
            className="field"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：导数与函数的单调性"
          />
        </Field>
        <div className={'grid gap-3 grid-cols-2 ' + (!item ? 'sm:grid-cols-3' : '')}>
          <Field label="学科">
            <Subjects value={subject} change={setSubject} />
          </Field>
          <Field label="考区">
            <Provinces value={province} change={setProvince} />
          </Field>
          {!item && (
            <Field label="资料类型">
              <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(kinds)
                  .filter(([k]) => (k === 'blog' || k === 'video') === (mode === 'link'))
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
            </Field>
          )}
        </div>
        {mode === 'link' && (
          <Field label="资源链接">
            <input
              required
              type="url"
              minLength={8}
              maxLength={500}
              className="field"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://"
            />
          </Field>
        )}
        {!item && mode === 'text' && (
          <Field label="资料正文">
            <textarea
              className="field"
              rows={6}
              required
              minLength={20}
              maxLength={100000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="粘贴讲义、试卷或作业内容，至少 20 个字符"
            />
          </Field>
        )}
        <Field label="知识点">
          <input
            className="field"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="多个知识点用逗号分隔"
          />
        </Field>
        <Field label="简介">
          <textarea
            className="field"
            rows={2}
            maxLength={1000}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="简述适用场景或重点内容（可选）"
          />
        </Field>
        {error && <ErrorNotice error={error} />}
        <div className="row justify-end">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? '保存中…' : item ? '保存修改' : '添加资源'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function ResourceDownload({ id, filename }: { id: number; filename: string }) {
  const { notify } = useWorkspace()
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    try {
      await download('/api/resources/' + id + '/download', filename)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      className="btn ghost"
      title={busy ? '下载中…' : '下载原文件'}
      aria-label={'下载原文件 ' + filename}
      disabled={busy}
      onClick={save}
    >
      <Download size={16} />
    </button>
  )
}

export default function Resources() {
  const { notify, user, provinces } = useWorkspace()
  const [subject, setSubject] = useState('')
  const [province, setProvince] = useState('ALL')
  const [kind, setKind] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [edit, setEdit] = useState<Resource | 'new'>()
  const [preview, setPreview] = useState<number>()
  const [remove, setRemove] = useState<Resource>()
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300)
    return () => clearTimeout(timer)
  }, [query])
  const { data, loading, error, reload } = useLoad(
    async () =>
      (
        await api.get<Resource[]>('/api/resources', {
          params: {
            subject: subject || undefined,
            province_code: province,
            resource_type: kind || undefined,
            q: search || undefined,
          },
        })
      ).data,
    [subject, province, kind, search],
  )
  return (
    <div className="stack">
      <PageTitle title="教学资源库" description="整理讲义、试卷和外链，供学生查阅或用于出题。">
        <button className="btn primary" onClick={() => setEdit('new')}>
          <Plus size={17} />
          添加资源
        </button>
      </PageTitle>
      <section className="card min-w-0">
        <div className="teacher-filters grid grid-cols-3 lg:grid-cols-[minmax(220px,1fr)_repeat(3,minmax(110px,auto))] gap-2 sm:gap-3">
          <label className="relative col-span-3 lg:col-span-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 muted" size={16} />
            <input
              className="field w-full"
              style={{ paddingLeft: 36 }}
              aria-label="搜索资料"
              type="search"
              placeholder="搜索标题、简介或知识点"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <Subjects all value={subject} change={setSubject} />
          <Provinces all value={province} change={setProvince} />
          <select
            className="field"
            aria-label="资料类型"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="">全部类型</option>
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {loading && !data ? (
          <Loading />
        ) : error ? (
          <ErrorNotice error={error} retry={reload} />
        ) : !data?.length ? (
          <Empty title="没有找到资料" description="可调整筛选条件，或添加新的教学资源。" />
        ) : (
          <ul className="teacher-list mt-3">
            {data.map((r) => {
              const Icon =
                r.resource_type === 'video'
                  ? Video
                  : r.resource_type === 'blog'
                    ? Link2
                    : r.resource_type === 'lecture'
                      ? BookOpen
                      : FileText
              return (
                <li key={r.id} className="flex flex-col gap-2 sm:flex-row sm:gap-4 items-start">
                  <span className="hidden sm:grid place-items-center rounded-lg w-10 h-10 shrink-0 bg-stone-100 text-stone-600">
                    <Icon size={20} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <button className="teacher-title" onClick={() => setPreview(r.id)}>
                      <MathText text={r.title} />
                    </button>
                    <div className="text-xs muted mt-2 flex gap-x-3 gap-y-1 flex-wrap">
                      <span>
                        {subjects[r.subject]} · {kinds[r.resource_type]}
                      </span>
                      <span>
                        {provinces.find((p) => p.code === r.province_code)?.name ?? r.province_code}
                      </span>
                      <span>{localDate(r.created_at)}</span>
                    </div>
                    {!!r.knowledge_tags.length && (
                      <div className="flex flex-wrap gap-2 mt-3">
                        {r.knowledge_tags.map((t) => (
                          <span key={t} className="badge">
                            <MathText text={t} />
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="teacher-actions">
                    <button className="btn ghost" onClick={() => setPreview(r.id)}>
                      预览
                    </button>
                    {r.original_filename && <ResourceDownload id={r.id} filename={r.original_filename} />}
                    {r.teacher_id === user.id && (
                      <>
                        <button
                          className="btn ghost"
                          title="编辑资料"
                          aria-label="编辑资料"
                          onClick={() => setEdit(r)}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          className="btn ghost"
                          title="删除资料"
                          aria-label="删除资料"
                          onClick={() => setRemove(r)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
      {edit && (
        <ResourceForm
          item={edit === 'new' ? undefined : edit}
          close={() => setEdit(undefined)}
          done={() => {
            notify(edit === 'new' ? '已添加教学资源' : '资料信息已更新')
            setEdit(undefined)
            reload()
          }}
        />
      )}
      {preview && <ResourcePreview id={preview} onClose={() => setPreview(undefined)} />}
      {remove && (
        <ConfirmDelete
          title="删除教学资源"
          cancel={() => setRemove(undefined)}
          remove={async () => {
            await api.delete('/api/resources/' + remove.id)
            notify('资料已删除')
            setRemove(undefined)
            reload()
          }}
        >
          确定删除《
          <MathText text={remove.title} />
          》吗？上传的原文件也将一并删除，无法恢复。
        </ConfirmDelete>
      )}
    </div>
  )
}
