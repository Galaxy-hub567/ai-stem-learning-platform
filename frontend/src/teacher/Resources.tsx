import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FolioFigure } from '../design/FolioFigure'
import {
  BookOpen,
  FilePenLine,
  Check,
  ClipboardPaste,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  Globe,
  Globe2,
  Link2,
  Pencil,
  Plus,
  Search,
  LibraryBig,
  Trash2,
  Video,
  X,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import { LiveResourceDiscoverySection } from '../components/LiveResourceDiscoverySection'
import {
  confirmAction,
  FolioTabs,
  SearchCombobox,
  SelectField,
  SpatialDrawer,
  SpatialModal,
  TactileButton,
  type SearchComboboxOption,
  type SelectFieldOption,
} from '../design'
import { MarkdownMath } from '../MarkdownMath'
import {
  Empty,
  ErrorNotice,
  Loading,
  MathText,
  TaskProgress,
  useLoad,
  useWorkspace,
} from '../ui'
import type {
  ResourceAIGuideRequest,
  ResourceDetailOut,
  ResourceFetchUrlRequest,
  ResourceSummaryOut as Resource,
} from '../types'
import {
  compactDate,
  Field,
  localDate,
  Provinces,
  Subjects,
  SubjectTag,
  useAction,
} from './shared'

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
  { id: 'ai_guide', label: 'AI 生成讲义', icon: LibraryBig },
  { id: 'text', label: '粘贴文本', icon: ClipboardPaste },
  { id: 'link', label: '录入外链', icon: Link2 },
] as const

type IngestionMode = (typeof modes)[number]['id']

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
  const [mode, setMode] = useState<IngestionMode>(item?.source_url ? 'link' : 'upload')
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

  const kindOptions = useMemo<SelectFieldOption[]>(() => {
    return Object.entries(kinds)
      .filter(([k]) => {
        if (mode === 'link') return k === 'blog' || k === 'video'
        if (mode === 'fetch_url') return k !== 'video'
        return k !== 'blog' && k !== 'video'
      })
      .map(([value, label]) => ({ value, label }))
  }, [mode])

  const chapterOptions = useMemo<SearchComboboxOption[]>(() => {
    const list: SearchComboboxOption[] = [
      {
        value: '',
        label: '不限定具体章节（通用专题）',
        hint: '适用于跨章节综合讲义或复习资料',
        keywords: ['通用', '不限', '全部'],
      },
    ]
    for (const ch of chapters.data ?? []) {
      list.push({
        value: String(ch.id),
        label: `第 ${ch.chapter_no} 章 ${ch.title}`,
        group: ch.book_name,
        hint: ch.grade_hint || undefined,
        keywords: [ch.book_name, ch.grade_hint, `第${ch.chapter_no}章`],
      })
    }
    return list
  }, [chapters.data])

  function choose(next?: File) {
    if (!next) return
    if (!/\.(pdf|docx|pptx|txt|md|markdown|png|jpg|jpeg|webp|bmp|c|h|cpp|py|java|js|ts|tex|csv)$/i.test(next.name)) {
      setFile(undefined)
      setError('支持 PDF（含扫描版）、DOCX、PPTX、TXT/MD/代码文件及常见图片格式。')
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
      await api.post('/api/resources/upload', form, { timeout: 0 })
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

  const submitLabel = busy
    ? mode === 'fetch_url'
      ? '抓取解析中…'
      : '提交中…'
    : item
      ? '保存修改'
      : mode === 'fetch_url'
        ? '一键抓取入库'
        : mode === 'ai_guide'
          ? '提交 AI 生成讲义'
          : '添加资源'

  return (
    <SpatialModal
      open
      onOpenChange={(next) => {
        if (!next && !busy) close()
      }}
      size="lg"
      sectionMarker={item ? '编辑资料' : '多通道入库'}
      title={item ? '编辑资料信息' : '多通道添加教学资源'}
      description={
        item
          ? '更新资料标题、所属学科、目标考区、知识点标签与简介。'
          : '支持上传本地文件、抓取公开教学网页、AI 按新课标生成讲义、粘贴正文与录入外链。'
      }
      disablePointerDismissal={busy}
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <TactileButton variant="ghost" size="sm" disabled={busy} onClick={close}>
            取消
          </TactileButton>
          <TactileButton
            type="submit"
            form="tw-resource-form"
            variant="primary"
            size="sm"
            loading={busy}
            iconLeft={mode === 'ai_guide' ? <BookOpen size={14} /> : undefined}
          >
            {submitLabel}
          </TactileButton>
        </div>
      }
    >
      <form
        id="tw-resource-form"
        className="teacher-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(save)
        }}
      >
        {!item && (
          <div className="overflow-x-auto -mx-1 px-1" data-scroll-area="true">
            <FolioTabs<IngestionMode>
              variant="underline"
              accent="vermilion"
              size="sm"
              ariaLabel="教学资源录入方式"
              value={mode}
              onChange={(next) => {
                if (busy) return
                setMode(next)
                if (next === 'link' || next === 'fetch_url') setKind('blog')
                else setKind('lecture')
                setError('')
              }}
              items={modes.map(({ id, label, icon: Icon }) => ({
                id,
                label,
                icon: <Icon size={14} />,
                disabled: busy,
              }))}
            />
          </div>
        )}

        {!item && mode === 'upload' && (
          <label
            className="tw-dropzone"
            data-drag={drag ? 'true' : undefined}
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
            <span className="tw-dropzone__icon" aria-hidden="true">
              <FileUp size={19} />
            </span>
            <span className="font-medium break-all">
              {file ? file.name : '点击选择本地文件，或直接拖放到此处'}
            </span>
            <span className="muted text-caption">
              支持 PDF（含扫描版自动 OCR）、DOCX、PPTX、TXT/MD/代码与图片；入库后自动抽取全文供 AI 调用
            </span>
            <input
              type="file"
              aria-label="选择资料文件"
              className="sr-only"
              disabled={busy}
              accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp,.bmp,.c,.h,.cpp,.py,.java,.js,.ts,.tex,.csv"
              onChange={(e) => {
                choose(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </label>
        )}

        {!item && mode === 'fetch_url' && (
          <div className="tw-callout">
            输入任意公开教学博客、知识百科或历年题解网页 URL，后端将自动安全抓取并清洗正文入库（已拦截内网与非法协议），完成后可直接直连「AI
            出题」。
          </div>
        )}

        {!item && mode === 'ai_guide' && (
          <div className="tw-callout tw-callout--brass">
            <strong className="text-[var(--ink)]">零手头资料按考纲生成专题讲义：</strong>
            选定目标考区与新课标教材章节，后台 Worker 将调用已配置的大模型生成含 LaTeX 公式、典型例题与易错提醒的 Markdown 讲义。
          </div>
        )}

        {(mode === 'link' || mode === 'fetch_url') && (
          <Field label={mode === 'fetch_url' ? '待抓取的公开网页 URL' : '资源外链地址'}>
            <input
              required
              type="url"
              disabled={busy}
              minLength={mode === 'fetch_url' ? 10 : 8}
              maxLength={mode === 'fetch_url' ? 600 : 500}
              className="field font-mono text-[13px]"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://..."
            />
          </Field>
        )}

        <Field
          label={
            mode === 'fetch_url' || mode === 'ai_guide' ? '资料标题（留空可自动生成）' : '资料标题'
          }
        >
          <input
            required={mode !== 'fetch_url' && mode !== 'ai_guide'}
            maxLength={200}
            disabled={busy}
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

        <div
          className={
            'grid grid-cols-1 gap-3 sm:grid-cols-2 ' +
            (!item && mode !== 'ai_guide' ? 'md:grid-cols-3' : '')
          }
        >
          <Field label="学科" as="div">
            <Subjects
              disabled={busy}
              value={subject}
              change={(s) => {
                setSubject(s)
                setChapterId('')
              }}
            />
          </Field>
          <Field label="目标考区" as="div">
            <Provinces disabled={busy} value={province} change={setProvince} />
          </Field>
          {!item && mode !== 'ai_guide' && (
            <Field label="资料类型" as="div">
              <SelectField
                ariaLabel="资料类型"
                disabled={busy}
                value={kind}
                onChange={setKind}
                options={kindOptions}
              />
            </Field>
          )}
        </div>

        {!item && mode !== 'upload' && (
          <Field label="关联教材章节（30 章新课标）" as="div">
            <SearchCombobox
              disabled={busy}
              ariaLabel="关联教材章节"
              value={chapterId}
              onChange={setChapterId}
              options={chapterOptions}
              placeholder="不限定具体章节（通用专题）"
              searchPlaceholder="搜索教材册次或章节名…"
              emptyText="未找到匹配章节"
            />
          </Field>
        )}

        {!item && mode === 'ai_guide' && (
          <Field label="额外教研要求（可选）">
            <textarea
              className="field"
              rows={3}
              disabled={busy}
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
              disabled={busy}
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
                disabled={busy}
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="多个知识点用逗号分隔，例如：导数，函数单调性，含参讨论"
              />
            </Field>
            <Field label="简介（可选）">
              <textarea
                className="field"
                rows={2}
                disabled={busy}
                maxLength={1000}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="简述适用场景或核心考点"
              />
            </Field>
          </>
        )}

        {error && <ErrorNotice error={error} />}
      </form>
    </SpatialModal>
  )
}

function OpenDirectoryPicker({
  open,
  close,
  onImported,
}: {
  open: boolean
  close: () => void
  onImported: () => void
}) {
  const { notify } = useWorkspace()
  const [subject, setSubject] = useState('')
  const [importingIds, setImportingIds] = useState<string[]>([])
  const [importedUrls, setImportedUrls] = useState<string[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setError('')
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        return
      }
      if (document.querySelector('[role="listbox"], [data-orrery-confirm-dialog="true"]')) {
        return
      }
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, close])

  const existing = useLoad(
    async () =>
      open
        ? (await api.get<Resource[]>('/api/resources', { params: { province_code: 'ALL' } })).data
            .map((r) => r.source_url)
            .filter((u): u is string => Boolean(u))
        : [],
    [open],
  )

  const dir = useLoad(
    async () =>
      open
        ? (
            await api.get<OpenDirectoryItem[]>('/api/resources/open-directory', {
              params: { subject: subject || undefined },
            })
          ).data
        : undefined,
    [open, subject],
  )

  const existingSet = useMemo(
    () => new Set([...(existing.data ?? []), ...importedUrls]),
    [existing.data, importedUrls],
  )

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
    <SpatialModal
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
      size="lg"
      sectionMarker="权威收录"
      title="权威公开资源库一键收录"
      description="精选国家中小学智慧教育平台、人教社、名师专题与公开真题库，收录后立即同步给学生端。"
      headerExtra={
        <div className="w-[120px]">
          <Subjects all size="sm" value={subject} change={setSubject} />
        </div>
      }
    >
      <div className="space-y-3">
        {error && <ErrorNotice error={error} />}
        {dir.loading && !dir.data && <Loading />}
        {dir.error && <ErrorNotice error={dir.error} retry={dir.reload} />}
        {dir.data && !dir.data.length && (
          <Empty title="暂无可收录的公开资源" description="请切换学科查看其他权威免费公开平台与名师课程。" />
        )}
        <div className="space-y-2.5">
          {(dir.data ?? []).map((item) => {
            const added = existingSet.has(item.source_url)
            const busyItem = importingIds.includes(item.id)
            return (
              <div key={item.id} className="tw-dir-row">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="badge teal">{item.platform}</span>
                    <span className="badge blue">{item.category}</span>
                    <SubjectTag subject={item.subject} />
                  </div>
                  <h3 className="text-[13.5px] font-semibold text-[var(--ink)]">{item.title}</h3>
                  <p className="muted text-caption leading-5">{item.description}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {/^https?:\/\//i.test(item.source_url) && (
                    <a
                      className="orrery-btn orrery-btn--ghost orrery-btn--xs"
                      href={item.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      原站
                      <ExternalLink size={12} />
                    </a>
                  )}
                  <TactileButton
                    variant={added ? 'outline' : 'primary'}
                    size="xs"
                    disabled={added}
                    loading={busyItem}
                    iconLeft={added ? <Check size={13} /> : undefined}
                    onClick={() => void importItem(item)}
                  >
                    {added ? '已收录' : busyItem ? '收录中…' : '一键收录'}
                  </TactileButton>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </SpatialModal>
  )
}

function ResourcePreviewDrawer({
  id,
  onClose,
  onEdit,
  onCreateQuiz,
}: {
  id: number
  onClose: () => void
  onEdit: (resource: Resource) => void
  onCreateQuiz: (resource: ResourceDetailOut) => void
}) {
  const { provinces, notify, user } = useWorkspace()
  const { data, loading, error, reload } = useLoad(
    async () => (await api.get<ResourceDetailOut>('/api/resources/' + id)).data,
    [id],
  )
  const [downloading, setDownloading] = useState(false)
  const canEditItem = Boolean(data && data.teacher_id === user.id)
  const hasQuizText = Boolean(
    data && (data.text_length > 0 || (data.extracted_text && data.extracted_text.trim().length > 0)),
  )

  const provinceLabel = useMemo(() => {
    if (!data) return ''
    return (
      provinces.find((p) => p.code === data.province_code)?.name ??
      (data.province_code === 'ALL' ? '全国通用' : data.province_code)
    )
  }, [data, provinces])

  async function handleDownload() {
    if (!data?.original_filename) return
    setDownloading(true)
    try {
      await download('/api/resources/' + id + '/download', data.original_filename)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <SpatialDrawer
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      direction="right"
      sectionMarker="资源阅览"
      title={data ? <MathText text={data.title} /> : '加载资料详情…'}
      description={
        data
          ? `${kinds[data.resource_type] ?? data.resource_type} · ${provinceLabel} · 收录于 ${localDate(data.created_at)}`
          : undefined
      }
      className="orrery-drawer-content--wide"
      footer={
        data ? (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex items-center gap-2">
              {canEditItem && (
                <TactileButton
                  variant="outline"
                  size="sm"
                  iconLeft={<Pencil size={14} />}
                  onClick={() => onEdit(data)}
                >
                  编辑信息
                </TactileButton>
              )}
              {data.original_filename && (
                <TactileButton
                  variant="outline"
                  size="sm"
                  loading={downloading}
                  iconLeft={<Download size={14} />}
                  onClick={() => void handleDownload()}
                >
                  {downloading ? '下载中…' : '下载原文件'}
                </TactileButton>
              )}
            </div>
            <div className="flex items-center gap-2">
              {data.source_url && /^https?:\/\//i.test(data.source_url) && (
                <a
                  className="orrery-btn orrery-btn--outline orrery-btn--sm"
                  href={data.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={14} />
                  打开原站
                </a>
              )}
              <TactileButton
                variant="primary"
                size="sm"
                disabled={!hasQuizText}
                title={hasQuizText ? '携带该资源前往 AI 自动出题' : '该资源尚未提取正文文本，暂不支持直接 AI 出题'}
                iconLeft={<FilePenLine size={14} />}
                onClick={() => onCreateQuiz(data)}
              >
                以此 AI 出题
              </TactileButton>
            </div>
          </div>
        ) : undefined
      }
    >
      {loading && !data ? (
        <Loading />
      ) : error ? (
        <ErrorNotice error={error} retry={reload} />
      ) : (
        data && (
          <article className="space-y-4">
            <div className="flex flex-wrap items-center gap-1.5">
              <SubjectTag subject={data.subject} />
              <span className="badge">{kinds[data.resource_type] ?? data.resource_type}</span>
              {data.source_origin && <span className="badge teal">来源：{data.source_origin}</span>}
              {data.text_length > 0 && (
                <span className="badge font-mono">{data.text_length.toLocaleString()} 字</span>
              )}
              {data.knowledge_tags.map((t) => (
                <span key={t} className="badge">
                  <MathText text={t} />
                </span>
              ))}
            </div>

            {data.description && (
              <div className="tw-callout">
                <MathText text={data.description} />
              </div>
            )}

            {data.source_url && !/^https?:\/\//i.test(data.source_url) && (
              <ErrorNotice error="该资源的外链协议无效，已被安全拦截。" />
            )}

            {data.extracted_text || data.text_preview ? (
              <div className="pt-4 border-t border-[var(--line)]">
                <MarkdownMath markdown={data.extracted_text || data.text_preview} />
              </div>
            ) : (
              <Empty
                title="暂无可预览的正文内容"
                description={
                  data.source_url
                    ? '该条目为外部网页或视频资源，请点击下方「打开原站」浏览。'
                    : '原文件未提取到文本正文，可点击「下载原文件」本地查看。'
                }
              />
            )}
          </article>
        )
      )}
    </SpatialDrawer>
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
    <TactileButton
      variant="ghost"
      size="xs"
      title={busy ? '下载中…' : '下载原文件'}
      aria-label={'下载原文件 ' + filename}
      loading={busy}
      onClick={() => void save()}
    >
      <Download size={14} />
    </TactileButton>
  )
}

const FILTER_KIND_OPTIONS: SelectFieldOption[] = [
  { value: '', label: '全部类型' },
  ...Object.entries(kinds).map(([value, label]) => ({ value, label })),
]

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
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [preview, setPreview] = useState<number | undefined>(() => {
    const p = Number(params.get('preview'))
    return Number.isInteger(p) && p > 0 ? p : undefined
  })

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

  const provinceName = useMemo(() => {
    const map = new Map(provinces.map((p) => [p.code, p.name]))
    return (code: string) => map.get(code) ?? (code === 'ALL' ? '全国通用' : code)
  }, [provinces])

  function closePreview() {
    setPreview(undefined)
    if (params.has('preview')) {
      const next = new URLSearchParams(params)
      next.delete('preview')
      setParams(next, { replace: true })
    }
  }

  async function handleDeleteResource(r: Resource) {
    const ok = await confirmAction({
      title: '删除教学资源',
      description: (
        <>
          确定删除《<MathText text={r.title} />》吗？上传的原文件与抽取正文都将一并永久删除，无法恢复。
        </>
      ),
      confirmLabel: '确认删除',
      cancelLabel: '取消',
      tone: 'danger',
      icon: <Trash2 size={17} strokeWidth={1.9} />,
    })
    if (!ok) return
    setDeletingId(r.id)
    try {
      await api.delete('/api/resources/' + r.id)
      if (preview === r.id) closePreview()
      notify('资料已删除')
      reload()
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="tw-page tw-folio tw-resources">
      <header className="tw-masthead">
        <FolioFigure instrument="books" />
        <div className="tw-masthead__copy">
          <div className="tw-masthead__kicker">
            <span className="orrery-section-num">教研资料库</span>
          </div>
          <h1 className="tw-masthead__title">课本与资源</h1>
          <p className="tw-masthead__desc">
            点击标题阅览讲义，选择知识点查找相关资料。
          </p>
        </div>
        <div className="tw-masthead__actions">
          <TactileButton
            variant="outline"
            size="sm"
            iconLeft={<BookOpen size={14} />}
            onClick={() => navigate('/textbooks')}
          >
            课本精讲
          </TactileButton>
          <TactileButton
            variant="outline"
            size="sm"
            iconLeft={<Globe2 size={14} />}
            onClick={() => setOpenPicker(true)}
          >
            权威库收录
          </TactileButton>
          <TactileButton
            variant="primary"
            size="sm"
            iconLeft={<Plus size={15} />}
            onClick={() => setEdit('new')}
          >
            添加资料
          </TactileButton>
        </div>
      </header>

      {guideTaskId && (
        <section className="tw-panel">
          <div className="tw-panel__header">
            <div className="tw-section-head__title-row">
              <span className="orrery-section-num">队列</span>
              <h2 className="tw-section-head__title">AI 专题讲义生成进度</h2>
            </div>
            <TactileButton
              variant="ghost"
              size="xs"
              onClick={() => setGuideTaskId('')}
              aria-label="隐藏进度"
            >
              <X size={15} />
            </TactileButton>
          </div>
          <div className="tw-panel__body">
            <TaskProgress
              id={guideTaskId}
              onSuccess={(task) => {
                notify('AI 专题讲义已生成并入库')
                reload()
                const rid = Number(task.result?.resource_id)
                if (rid) setPreview(rid)
              }}
            />
          </div>
        </section>
      )}

      <LiveResourceDiscoverySection />

      <section className="tw-panel">
        <div className="tw-toolbar">
          <div className="tw-toolbar__controls">
            <div className="tw-search-input">
              <Search size={14} className="tw-search-input__icon" />
              <input
                aria-label="搜索资料"
                type="search"
                placeholder="搜索标题、简介或知识点…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="tw-filter-chip">
              <Subjects all size="sm" value={subject} change={setSubject} />
            </div>
            <div className="tw-filter-chip--wide">
              <Provinces all size="sm" value={province} change={setProvince} />
            </div>
            <div className="tw-filter-chip">
              <SelectField
                size="sm"
                ariaLabel="资料类型"
                value={kind}
                onChange={setKind}
                options={FILTER_KIND_OPTIONS}
              />
            </div>
          </div>
        </div>
        <div className="tw-filter-result">
          <span role="status">{loading || query.trim() !== search ? '正在筛选…' : `共 ${data?.length ?? 0} 条资源`}</span>
          {(query || kind || subject || province !== 'ALL') && (
            <button type="button" onClick={() => {
              setQuery('')
              setSearch('')
              setKind('')
              setSubject('')
              setProvince('ALL')
            }}>清除筛选</button>
          )}
        </div>
        {loading && !data ? (
          <Loading />
        ) : error ? (
          <div className="p-4">
            <ErrorNotice error={error} retry={reload} />
          </div>
        ) : !data?.length ? (
          <div className="p-4">
            <Empty
              title="没有找到匹配的教学资源"
              description="可调整筛选条件，或点击右上角按钮上传文件、抓取网页或 AI 生成讲义。"
            />
          </div>
        ) : (
          <div className="tw-table-wrap" data-scroll-area="true">
            <table className="tw-table">
              <thead>
                <tr>
                  <th>资料名称与知识点</th>
                  <th>类型 · 来源</th>
                  <th>学科 · 考区</th>
                  <th>入库日期</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.map((r) => {
                  const Icon =
                    r.resource_type === 'video'
                      ? Video
                      : r.resource_type === 'blog'
                        ? Link2
                        : r.resource_type === 'lecture'
                          ? BookOpen
                          : FileText
                  const visibleTags = r.knowledge_tags.slice(0, 3)
                  const extraTagCount = r.knowledge_tags.length - visibleTags.length
                  return (
                    <tr key={r.id}>
                      <td className="max-w-[420px]">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span className="tw-resource-icon mt-0.5 hidden sm:inline-flex" aria-hidden="true">
                            <Icon size={15} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              className="teacher-title"
                              onClick={() => setPreview(r.id)}
                            >
                              <MathText text={r.title} />
                            </button>
                            {!!visibleTags.length && (
                              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                                {visibleTags.map((t) => (
                                  <button key={t} type="button" className="tw-keyword"
                                    aria-label={'搜索知识点 ' + t}
                                    onClick={() => { setQuery(t); setSearch(t.trim()) }}>
                                    <MathText text={t} />
                                  </button>
                                ))}
                                {extraTagCount > 0 && (
                                  <span className="text-caption muted font-mono">+{extraTagCount}</span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="badge">{kinds[r.resource_type] ?? r.resource_type}</span>
                          {r.source_origin && (
                            <span className="badge teal text-caption">{r.source_origin}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="flex items-center gap-2 flex-wrap">
                          <SubjectTag subject={r.subject} />
                          <span className="text-caption muted">{provinceName(r.province_code)}</span>
                        </div>
                      </td>
                      <td className="font-mono text-caption muted whitespace-nowrap">
                        {compactDate(r.created_at)}
                      </td>
                      <td>
                        <div className="teacher-actions">
                          <TactileButton
                            variant="ghost"
                            size="xs"
                            iconLeft={<Eye size={13} />}
                            onClick={() => setPreview(r.id)}
                          >
                            阅览
                          </TactileButton>
                          {r.original_filename && (
                            <ResourceDownload id={r.id} filename={r.original_filename} />
                          )}
                          {r.teacher_id === user.id && (
                            <>
                              <TactileButton
                                variant="ghost"
                                size="xs"
                                title="编辑资料"
                                aria-label="编辑资料"
                                onClick={() => setEdit(r)}
                              >
                                <Pencil size={14} />
                              </TactileButton>
                              <TactileButton
                                variant="ghost"
                                size="xs"
                                loading={deletingId === r.id}
                                title="删除资料"
                                aria-label="删除资料"
                                onClick={() => void handleDeleteResource(r)}
                              >
                                <Trash2 size={14} />
                              </TactileButton>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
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

      <OpenDirectoryPicker
        open={openPicker}
        close={() => setOpenPicker(false)}
        onImported={reload}
      />

      {preview && (
        <ResourcePreviewDrawer
          id={preview}
          onClose={closePreview}
          onEdit={(target) => {
            closePreview()
            setEdit(target)
          }}
          onCreateQuiz={(target) => {
            closePreview()
            const q = new URLSearchParams({
              create: 'ai',
              resource: String(target.id),
              subject: target.subject,
            })
            navigate('/teacher/studio?' + q.toString())
          }}
        />
      )}
    </div>
  )
}
