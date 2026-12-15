import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  BookOpen,
  Bot,
  Check,
  ClipboardPaste,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Globe,
  Globe2,
  Link2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import {
  Empty,
  ErrorNotice,
  Loading,
  MathText,
  Modal,
  PageTitle,
  TaskProgress,
  useLoad,
  useWorkspace,
} from '../ui'
import { ResourcePreview } from '../ResourcePreview'
import type {
  ResourceAIGuideRequest,
  ResourceFetchUrlRequest,
  ResourceSummaryOut as Resource,
} from '../types'
import { ConfirmDelete, Field, localDate, Provinces, Subjects, subjects, useAction } from './shared'

type ChapterItem = {
  id: number
  subject: string
  book_name: string
  grade_hint: string
  chapter_no: number
  title: string
}

type OpenDirectoryItem = {
  id: string
  title: string
  platform: string
  category: string
  resource_type: 'blog' | 'video'
  subject: 'math' | 'physics' | 'chemistry'
  province_code: string
  knowledge_tags: string[]
  description: string
  source_url: string
  usage_tip: string
}

const kinds: Record<string, string> = {
  lecture: '讲义',
  exam_paper: '历年卷',
  homework: '作业',
  blog: '博客',
  video: '视频',
}
const modes = [
  { id: 'upload', label: '上传文件', icon: FileUp },
  { id: 'fetch_url', label: '网页一键抓取', icon: Globe },
  { id: 'ai_guide', label: 'AI 生成讲义', icon: Sparkles },
  { id: 'text', label: '粘贴文本', icon: ClipboardPaste },
  { id: 'link', label: '录入外链', icon: Link2 },
] as const

function ResourceForm({
  item,
  close,
  done,
  onGuideQueued,
}: {
  item?: Resource
  close: () => void
  done: () => void
  onGuideQueued: (taskId: string) => void
}) {
  const [mode, setMode] = useState<(typeof modes)[number]['id']>(item?.source_url ? 'link' : 'upload')
  const [file, setFile] = useState<File>()
  const [drag, setDrag] = useState(false)
  const [title, setTitle] = useState(item?.title ?? '')
  const [subject, setSubject] = useState(item?.subject ?? 'math')
  const [province, setProvince] = useState(item?.province_code ?? 'ALL')
  const [chapterId, setChapterId] = useState<string>(item?.chapter_id ? String(item.chapter_id) : '')
  const [kind, setKind] = useState(item?.resource_type ?? 'lecture')
  const [tags, setTags] = useState(item?.knowledge_tags.join('，') ?? '')
  const [desc, setDesc] = useState(item?.description ?? '')
  const [link, setLink] = useState(item?.source_url ?? '')
  const [body, setBody] = useState('')
  const [extraNotes, setExtraNotes] = useState('')
  const { busy, error, run, setError } = useAction()

  const chapters = useLoad(
    async () =>
      (await api.get<ChapterItem[]>('/api/curriculum/chapters', { params: { subject } })).data,
    [subject],
  )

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
    if (mode === 'ai_guide' && !item) {
      const payload: ResourceAIGuideRequest = {
        subject: subject as ResourceAIGuideRequest['subject'],
        province_code: province,
        chapter_id: chapterId ? Number(chapterId) : null,
        title: title.trim() || null,
        extra_notes: extraNotes.trim(),
      }
      const { data } = await api.post<{ task_id: string }>('/api/resources/ai-generate-guide', payload)
      onGuideQueued(data.task_id)
      return
    }

    if (mode === 'fetch_url' && !item) {
      if (!/^https?:\/\//i.test(link.trim()))
        throw new Error('请填写以 http:// 或 https:// 开头的公开教学网页 URL。')
      const payload: ResourceFetchUrlRequest = {
        url: link.trim(),
        title: title.trim() || null,
        resource_type: (['lecture', 'exam_paper', 'homework', 'blog'].includes(kind)
          ? kind
          : 'blog') as ResourceFetchUrlRequest['resource_type'],
        subject: subject as ResourceFetchUrlRequest['subject'],
        province_code: province,
        chapter_id: chapterId ? Number(chapterId) : null,
        knowledge_tags: tags
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
        description: desc.trim(),
      }
      await api.post('/api/resources/fetch-url', payload)
      done()
      return
    }

    if (!title.trim()) throw new Error('请填写资料标题。')
    if (mode === 'link' && !/^https?:\/\//i.test(link.trim()))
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
      await api.post('/api/resources/text', {
        ...meta,
        chapter_id: chapterId ? Number(chapterId) : null,
        resource_type: kind,
        content_text: body.trim(),
      })
    } else {
      await api.post('/api/resources/link', {
        ...meta,
        chapter_id: chapterId ? Number(chapterId) : null,
        resource_type: kind,
        source_url: link.trim(),
      })
    }
    done()
  }

  return (
    <Modal wide title={item ? '编辑资料信息' : '多通道添加教学资源'} onClose={() => !busy && close()}>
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
                  if (id === 'link') setKind('blog')
                  else if (id === 'fetch_url') setKind('blog')
                  else setKind('lecture')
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
              'relative flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed p-5 text-center text-sm focus-within:ring-2 ' +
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
            <span className="muted text-xs">支持 TXT、MD、PDF、DOCX，上传后自动提取全文用于 AI 出题</span>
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

        {!item && mode === 'fetch_url' && (
          <div className="rounded-lg bg-paper p-3.5 text-xs leading-6 muted">
            输入任意公开教学博客、知识百科或历年题解网页 URL，后端自动安全抓取并清洗正文入库（已拦截内网与非法协议），抓取后可直接用于“AI
            出题”。
          </div>
        )}

        {!item && mode === 'ai_guide' && (
          <div className="rounded-lg bg-blue-50 p-3.5 text-xs leading-6 text-ink">
            <strong className="text-brand">零手头资料按考纲生成讲义：</strong>
            选择目标省份考情与新课标教材章节，后台 Worker
            将调用你配置的大模型自动撰写含公式、典型例题与易错提醒的 Markdown 高考专题讲义。
          </div>
        )}

        {(mode === 'link' || mode === 'fetch_url') && (
          <Field label={mode === 'fetch_url' ? '待抓取的公开网页 URL' : '资源外链地址'}>
            <input
              required
              type="url"
              minLength={mode === 'fetch_url' ? 10 : 8}
              maxLength={mode === 'fetch_url' ? 600 : 500}
              className="field"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://..."
            />
          </Field>
        )}

        <Field label={mode === 'fetch_url' || mode === 'ai_guide' ? '资料标题（留空可自动生成）' : '资料标题'}>
          <input
            required={mode !== 'fetch_url' && mode !== 'ai_guide'}
            maxLength={200}
            className="field"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              mode === 'ai_guide'
                ? '留空将按“省份 + 章节”自动命名'
                : mode === 'fetch_url'
                  ? '留空将自动提取网页标题'
                  : '例如：导数与函数的单调性'
            }
          />
        </Field>

        <div className={'grid grid-cols-2 gap-3 ' + (!item && mode !== 'ai_guide' ? 'sm:grid-cols-3' : '')}>
          <Field label="学科">
            <Subjects
              value={subject}
              change={(s) => {
                setSubject(s)
                setChapterId('')
              }}
            />
          </Field>
          <Field label="目标考区">
            <Provinces value={province} change={setProvince} />
          </Field>
          {!item && mode !== 'ai_guide' && (
            <Field label="资料类型">
              <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(kinds)
                  .filter(([k]) => {
                    if (mode === 'link') return k === 'blog' || k === 'video'
                    if (mode === 'fetch_url') return k !== 'video'
                    return k !== 'blog' && k !== 'video'
                  })
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
            </Field>
          )}
        </div>

        {!item && mode !== 'upload' && (
          <Field label="关联教材章节（30 章新课标）">
            <select className="field" value={chapterId} onChange={(e) => setChapterId(e.target.value)}>
              <option value="">不限定具体章节（通用专题）</option>
              {(chapters.data ?? []).map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.book_name} · 第 {ch.chapter_no} 章 {ch.title}（{ch.grade_hint}）
                </option>
              ))}
            </select>
          </Field>
        )}

        {!item && mode === 'ai_guide' && (
          <Field label="额外教研要求（可选）">
            <textarea
              className="field"
              rows={3}
              maxLength={1000}
              value={extraNotes}
              onChange={(e) => setExtraNotes(e.target.value)}
              placeholder="例如：侧重基础薄弱生提分，补充 2 道含参分类讨论典型例题与避坑口诀"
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

        {mode !== 'ai_guide' && (
          <>
            <Field label="知识点标签">
              <input
                className="field"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="多个知识点用逗号分隔，例如：导数，函数单调性，含参讨论"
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
          </>
        )}

        {error && <ErrorNotice error={error} />}
        <div className="row justify-end">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="btn primary" disabled={busy}>
            {mode === 'ai_guide' && <Bot size={16} />}
            {busy
              ? mode === 'fetch_url'
                ? '抓取解析中…'
                : '提交中…'
              : item
                ? '保存修改'
                : mode === 'fetch_url'
                  ? '一键抓取入库'
                  : mode === 'ai_guide'
                    ? '提交 AI 生成讲义'
                    : '添加资源'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function OpenDirectoryPicker({ close, onImported }: { close: () => void; onImported: () => void }) {
  const { notify } = useWorkspace()
  const [subject, setSubject] = useState('')
  const [importingIds, setImportingIds] = useState<string[]>([])
  const [importedUrls, setImportedUrls] = useState<string[]>([])
  const [error, setError] = useState('')

  const existing = useLoad(
    async () =>
      (await api.get<Resource[]>('/api/resources', { params: { province_code: 'ALL' } })).data
        .map((r) => r.source_url)
        .filter((u): u is string => Boolean(u)),
    [],
  )

  const dir = useLoad(
    async () =>
      (
        await api.get<OpenDirectoryItem[]>('/api/resources/open-directory', {
          params: { subject: subject || undefined },
        })
      ).data,
    [subject],
  )

  const existingSet = new Set([...(existing.data ?? []), ...importedUrls])

  async function importItem(item: OpenDirectoryItem) {
    if (importingIds.includes(item.id) || existingSet.has(item.source_url)) return
    setImportingIds((prev) => [...prev, item.id])
    setError('')
    try {
      await api.post('/api/resources/link', {
        title: item.title,
        resource_type: item.resource_type === 'video' ? 'video' : 'blog',
        subject: item.subject,
        province_code: item.province_code,
        source_origin: item.platform,
        knowledge_tags: item.knowledge_tags,
        description: item.description,
        source_url: item.source_url,
      })
      setImportedUrls((prev) => [...prev, item.source_url])
      const shortTitle = item.title.length > 18 ? item.title.slice(0, 18) + '…' : item.title
      notify(`已收录《${shortTitle}》到本校资源库`)
      onImported()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setImportingIds((prev) => prev.filter((id) => id !== item.id))
    }
  }

  return (
    <Modal wide title="从权威公开资源库一键收录" onClose={close}>
      <div className="stack">
        <div className="row justify-between">
          <p className="muted text-xs">
            精选国家中小学智慧教育平台、人教社、B 站名师专题与公开真题检索，点击即可纳入本校资源库供学生同步学习。
          </p>
          <Subjects all value={subject} change={setSubject} />
        </div>
        {error && <ErrorNotice error={error} />}
        {dir.loading && !dir.data && <Loading />}
        {dir.error && <ErrorNotice error={dir.error} retry={dir.reload} />}
        {dir.data && !dir.data.length && (
          <Empty title="暂无可收录的公开资源" description="请切换学科查看其他权威免费公开平台与名师课程。" />
        )}
        <div className="space-y-3">
          {(dir.data ?? []).map((item) => {
            const added = existingSet.has(item.source_url)
            const busyItem = importingIds.includes(item.id)
            return (
              <div
                key={item.id}
                className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="row gap-1.5">
                    <span className="badge teal">{item.platform}</span>
                    <span className="badge blue">{item.category}</span>
                    <span className="badge">{subjects[item.subject]}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                  <p className="muted text-xs leading-5">{item.description}</p>
                </div>
                <div className="row shrink-0 gap-2">
                  {/^https?:\/\//i.test(item.source_url) && (
                    <a
                      className="btn ghost text-xs"
                      href={item.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      原站
                      <ExternalLink size={13} />
                    </a>
                  )}
                  <button
                    type="button"
                    className={added ? 'btn' : 'btn primary'}
                    disabled={added || busyItem}
                    onClick={() => void importItem(item)}
                  >
                    {added ? (
                      <>
                        <Check size={14} />
                        已收录
                      </>
                    ) : busyItem ? (
                      '收录中…'
                    ) : (
                      '一键收录'
                    )}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>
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
  const { navigate, notify, user, provinces } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const [subject, setSubject] = useState('')
  const [province, setProvince] = useState('ALL')
  const [kind, setKind] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [edit, setEdit] = useState<Resource | 'new'>()
  const [openPicker, setOpenPicker] = useState(false)
  const [guideTaskId, setGuideTaskId] = useState('')
  const [preview, setPreview] = useState<number | undefined>(() => {
    const p = Number(params.get('preview'))
    return Number.isInteger(p) && p > 0 ? p : undefined
  })
  const [remove, setRemove] = useState<Resource>()
  useEffect(() => {
    const p = Number(params.get('preview'))
    if (Number.isInteger(p) && p > 0) setPreview(p)
  }, [params])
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
      <PageTitle
        title="AI 课本与资源"
        description="支持上传文件、公开网页一键抓取、AI 按考纲生成讲义、权威平台一键收录，全部可溯源并直连 AI 出题。"
      >
        <button className="btn primary" onClick={() => navigate('/textbooks')}>
          AI 课本精讲与导入
        </button>
        <button className="btn" onClick={() => setOpenPicker(true)}>
          <Globe2 size={16} />
          权威库一键收录
        </button>
        <button className="btn primary" onClick={() => setEdit('new')}>
          <Plus size={17} />
          添加 / 抓取 / AI 生成
        </button>
      </PageTitle>

      {guideTaskId && (
        <section className="card stack">
          <div className="row justify-between">
            <h2 className="section-title">AI 专题讲义生成进度</h2>
            <button
              className="btn ghost"
              onClick={() => setGuideTaskId('')}
              aria-label="隐藏进度"
            >
              <X size={16} />
            </button>
          </div>
          <TaskProgress
            id={guideTaskId}
            onSuccess={(task) => {
              notify('AI 专题讲义已生成并入库')
              reload()
              const rid = Number(task.result?.resource_id)
              if (rid) setPreview(rid)
            }}
          />
        </section>
      )}

      <section className="card min-w-0">
        <div className="teacher-filters grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-[minmax(220px,1fr)_repeat(3,minmax(110px,auto))]">
          <label className="relative col-span-3 lg:col-span-1">
            <Search className="muted absolute left-3 top-1/2 -translate-y-1/2" size={16} />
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
          <Empty title="没有找到资料" description="可调整筛选条件，或点击上方按钮上传/抓取/AI 生成资料。" />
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
                <li key={r.id} className="flex flex-col items-start gap-2 sm:flex-row sm:gap-4">
                  <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-lg bg-stone-100 text-stone-600 sm:grid">
                    <Icon size={20} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <button className="teacher-title" onClick={() => setPreview(r.id)}>
                      <MathText text={r.title} />
                    </button>
                    <div className="muted mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                      {r.source_origin && <span className="badge teal">{r.source_origin}</span>}
                      <span>
                        {subjects[r.subject]} · {kinds[r.resource_type]}
                      </span>
                      <span>
                        {provinces.find((p) => p.code === r.province_code)?.name ?? r.province_code}
                      </span>
                      <span>{localDate(r.created_at)}</span>
                    </div>
                    {!!r.knowledge_tags.length && (
                      <div className="mt-3 flex flex-wrap gap-2">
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
          onGuideQueued={(tid) => {
            setEdit(undefined)
            setGuideTaskId(tid)
            notify('已提交 AI 专题讲义生成任务')
          }}
        />
      )}
      {openPicker && <OpenDirectoryPicker close={() => setOpenPicker(false)} onImported={reload} />}
      {preview && (
        <ResourcePreview
          id={preview}
          onClose={() => {
            setPreview(undefined)
            if (params.has('preview')) {
              const next = new URLSearchParams(params)
              next.delete('preview')
              setParams(next, { replace: true })
            }
          }}
        />
      )}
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
