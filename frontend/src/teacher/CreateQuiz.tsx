import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bot,
  ClipboardCopy,
  Download,
  FilePlus2,
  FileSpreadsheet,
  FileUp,
  MessageSquareText,
  RotateCcw,
  WandSparkles,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import {
  FolioTabs,
  ScrollArea,
  SearchCombobox,
  SegmentedControl,
  SpatialModal,
  TactileButton,
  type SearchComboboxOption,
} from '../design'
import { ErrorNotice, plainMathLabel, useLoad } from '../ui'
import type {
  QuizGenerateRequest,
  QuizImportBulkRequest,
  QuizSummaryOut,
  ResourceSummaryOut,
} from '../types'
import { Difficulty, Field, GradeSelect, Provinces, Subjects, useAction } from './shared'
import {
  normalizeRecoveryDraft,
  type QuizRecoveryDraft,
  type RecoveryTaskStatus,
} from './quizRecovery'
import './quizRecovery.css'

type ChapterItem = {
  id: number
  book_name: string
  grade_hint: string
  chapter_no: number
  title: string
}

export const methods = [
  { id: 'ai', label: 'AI 自动出题', icon: Bot },
  { id: 'bulk', label: '批量导入', icon: FileSpreadsheet },
  { id: 'import', label: '辅助导入', icon: MessageSquareText },
  { id: 'manual', label: '手工创建', icon: FilePlus2 },
] as const

type Method = (typeof methods)[number]['id']

export interface CreateQuizRecovery {
  draft: QuizRecoveryDraft
  status: RecoveryTaskStatus
  errorMessage?: string | null
}

interface Props {
  initial: Method
  initialResourceId?: number
  initialSubject?: string
  recovery?: CreateQuizRecovery
  close: () => void
  created: (id: number, status?: string) => void
  queued: (id: string, draft: QuizRecoveryDraft) => void
}

export default function CreateQuiz({
  initial,
  initialResourceId,
  initialSubject,
  recovery,
  close,
  created,
  queued,
}: Props) {
  const recoveredDraft = recovery?.draft
  const [isRecovered, setIsRecovered] = useState(Boolean(recoveredDraft))
  const [recoveredResourceTitle, setRecoveredResourceTitle] = useState(
    () => recoveredDraft?.resource_title ?? '',
  )
  const [copied, setCopied] = useState(false)
  const [mode, setMode] = useState<Method>(recoveredDraft ? 'ai' : initial)
  const [title, setTitle] = useState(() => recoveredDraft?.title ?? '')
  const [subject, setSubject] = useState(() =>
    recoveredDraft
      ? recoveredDraft.subject
      : initialSubject && ['math', 'physics', 'chemistry'].includes(initialSubject)
        ? initialSubject
        : 'math',
  )
  const [province, setProvince] = useState(() => recoveredDraft?.province_code || 'ALL')
  const [resource, setResource] = useState<number | undefined>(() =>
    recoveredDraft
      ? (recoveredDraft.resource_id ?? undefined)
      : initialResourceId && initialResourceId > 0
        ? initialResourceId
        : undefined,
  )
  const [manualCopy, setManualCopy] = useState(false)
  const [topic, setTopic] = useState(() => recoveredDraft?.topic_text ?? '')
  const [focus, setFocus] = useState(() => recoveredDraft?.knowledge_focus ?? '')
  const [mcq, setMcq] = useState(() =>
    recoveredDraft ? String(recoveredDraft.mcq_count) : '3',
  )
  const [short, setShort] = useState(() =>
    recoveredDraft ? String(recoveredDraft.short_count) : '1',
  )
  const [difficulty, setDifficulty] = useState(() => recoveredDraft?.difficulty ?? 2)
  const [version, setVersion] = useState<'v1' | 'v2'>(() => recoveredDraft?.prompt_version ?? 'v2')
  const [prompt, setPrompt] = useState('')
  const [raw, setRaw] = useState('')

  // Bulk import states
  const [bulkFormat, setBulkFormat] = useState<'markdown' | 'csv'>('markdown')
  const [bulkContent, setBulkContent] = useState('')
  const [bulkGrade, setBulkGrade] = useState('高一至高三')
  const [bulkSource, setBulkSource] = useState('')
  const [bulkChapterId, setBulkChapterId] = useState('')
  const [publishNow, setPublishNow] = useState(false)
  const [downloadingTpl, setDownloadingTpl] = useState(false)

  const { busy, error, run, setError } = useAction()

  function clearPrompt() {
    setPrompt('')
    setCopied(false)
  }

  const materials = useLoad(
    async () =>
      (await api.get<ResourceSummaryOut[]>('/api/resources', { params: { subject } })).data.filter(
        (r) => r.text_length > 0,
      ),
    [subject],
  )

  const chapters = useLoad(
    async () =>
      (await api.get<ChapterItem[]>('/api/curriculum/chapters', { params: { subject } })).data,
    [subject],
  )

  const chapterOptions = useMemo<SearchComboboxOption[]>(() => {
    const list: SearchComboboxOption[] = [
      {
        value: '',
        label: '不限定具体章节',
        hint: '综合专题或跨章节测试',
        keywords: ['全部', '通用', '不限'],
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

  const resourceOptions = useMemo<SearchComboboxOption[]>(() => {
    const list: SearchComboboxOption[] = [
      {
        value: '',
        label: '直接输入出题主题或材料正文',
        hint: '不绑定既有资源，手动指定考点与范围',
        keywords: ['主题', '正文', '自定义'],
      },
    ]
    const loaded = materials.data ?? []
    if (resource && materials.loading && !loaded.some((r) => r.id === resource)) {
      list.push({
        value: String(resource),
        label: plainMathLabel(recoveredResourceTitle || `已选教学资料 #${resource}`),
        group: '上次已选教学资源',
        hint: '正在同步资料列表…',
        keywords: [recoveredResourceTitle],
      })
    }
    for (const r of loaded) {
      list.push({
        value: String(r.id),
        label: plainMathLabel(r.title),
        group: '已入库教学资源',
        hint: `${r.text_length.toLocaleString()} 字${r.source_origin ? ' · ' + r.source_origin : ''}`,
        keywords: [r.title, r.source_origin ?? '', ...r.knowledge_tags],
      })
    }
    return list
  }, [materials.data, materials.loading, resource, recoveredResourceTitle])

  const missingSelectedResource = Boolean(
    resource &&
      !materials.loading &&
      !materials.error &&
      materials.data &&
      !materials.data.some((r) => r.id === resource),
  )

  function resetRecoveredForm() {
    setIsRecovered(false)
    setRecoveredResourceTitle('')
    setTitle('')
    setSubject('math')
    setProvince('ALL')
    setResource(undefined)
    setTopic('')
    setFocus('')
    setMcq('3')
    setShort('1')
    setDifficulty(2)
    setVersion('v2')
    clearPrompt()
    setError('')
  }

  const base = {
    title: title.trim(),
    subject: subject as QuizGenerateRequest['subject'],
    province_code: province,
  }

  const generation: QuizGenerateRequest = {
    ...base,
    title: base.title || null,
    resource_id: resource ?? null,
    topic_text: resource ? '' : topic.trim(),
    knowledge_focus: focus.trim(),
    mcq_count: +mcq,
    short_count: +short,
    difficulty,
    prompt_version: version,
  }

  function check() {
    if (!resource && topic.trim().length < 15)
      throw new Error('请选择已有资料，或输入至少 15 个字符的出题主题。')
    if (mcq === '' || short === '' || +mcq + +short < 1) throw new Error('请填写题量，至少生成一道题。')
    if (![+mcq, +short].every(Number.isInteger) || +mcq < 0 || +short < 0 || +mcq > 20 || +short > 10)
      throw new Error('选择题可设 0 至 20 道，简答题可设 0 至 10 道。')
  }

  async function buildPrompt() {
    check()
    const { data } = await api.post<{ combined_prompt: string }>('/api/quizzes/build-prompt', generation)
    setCopied(false)
    setPrompt(data.combined_prompt)
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt)
      setManualCopy(false)
      setCopied(true)
    } catch {
      setManualCopy(true)
      throw new Error('浏览器无法直接访问剪贴板，请在下方选中并复制提示词。')
    }
  }

  async function downloadTemplate(fmt: 'csv' | 'markdown') {
    setDownloadingTpl(true)
    setError('')
    try {
      await download(
        '/api/quizzes/import-template',
        fmt === 'csv' ? 'quiz_bulk_template.csv' : 'quiz_bulk_template.md',
        { format: fmt },
      )
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setDownloadingTpl(false)
    }
  }

  const fileReadSeqRef = useRef(0)

  useEffect(() => {
    return () => {
      fileReadSeqRef.current += 1
    }
  }, [])

  async function loadLocalFile(file?: File) {
    if (!file || busy) return
    const seq = ++fileReadSeqRef.current
    try {
      const text = await file.text()
      if (seq !== fileReadSeqRef.current) return
      if (text.length > 200000) {
        setError('文件内容超过 200,000 字符上限，请拆分后分批导入。')
        return
      }
      setBulkContent(text)
      if (file.name.toLowerCase().endsWith('.csv')) setBulkFormat('csv')
      else if (file.name.toLowerCase().endsWith('.md')) setBulkFormat('markdown')
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 200))
      setError('')
    } catch (e) {
      if (seq !== fileReadSeqRef.current) return
      setError('读取本地文件失败：' + errorMessage(e))
    }
  }

  async function submit() {
    if (mode === 'ai') {
      check()
      const selectedResource = resource
        ? (materials.data ?? []).find((r) => r.id === resource)
        : undefined
      const { data } = await api.post<{ task_id: string }>('/api/quizzes/generate', generation)
      const snapshot = normalizeRecoveryDraft({
        title: base.title,
        subject: base.subject,
        province_code: base.province_code,
        resource_id: resource ?? null,
        resource_title: resource ? (selectedResource?.title ?? recoveredResourceTitle) : '',
        topic_text: resource ? '' : topic.trim(),
        knowledge_focus: focus.trim(),
        mcq_count: +mcq,
        short_count: +short,
        difficulty,
        prompt_version: version,
      })
      queued(
        data.task_id,
        snapshot ?? {
          title: base.title,
          subject: base.subject,
          province_code: base.province_code,
          resource_id: resource ?? null,
          resource_title: resource ? (selectedResource?.title ?? recoveredResourceTitle) : '',
          topic_text: resource ? '' : topic.trim(),
          knowledge_focus: focus.trim(),
          mcq_count: +mcq,
          short_count: +short,
          difficulty,
          prompt_version: version,
        },
      )
      return
    }
    if (!base.title) throw new Error('请填写试卷标题。')
    if (mode === 'bulk') {
      if (bulkContent.trim().length < 20)
        throw new Error('请先载入或粘贴符合标准模板的 CSV / Markdown 试卷内容。')
      const payload: QuizImportBulkRequest = {
        ...base,
        chapter_id: bulkChapterId ? Number(bulkChapterId) : null,
        grade_hint: bulkGrade,
        source_origin: bulkSource.trim() || `批量导入（${bulkFormat.toUpperCase()}）`,
        format: bulkFormat,
        content: bulkContent.trim(),
        publish_immediately: publishNow,
      }
      const { data } = await api.post<QuizSummaryOut>('/api/quizzes/import-bulk', payload)
      created(data.id, data.status)
      return
    }
    if (mode === 'import' && raw.trim().length < 10) throw new Error('请粘贴完整的题目 JSON。')
    const { data } =
      mode === 'manual'
        ? await api.post<QuizSummaryOut>('/api/quizzes', { ...base, status: 'draft', questions: [] })
        : await api.post<QuizSummaryOut>('/api/quizzes/import-json', {
            ...base,
            resource_id: resource ?? null,
            raw_json_text: raw.trim(),
          })
    created(data.id, data.status)
  }

  const submitLabel = busy
    ? mode === 'ai' && isRecovered
      ? '重新提交中…'
      : '处理中…'
    : mode === 'ai'
      ? isRecovered
        ? '确认并重新生成'
        : '开始生成'
      : mode === 'bulk'
        ? publishNow
          ? '解析导入并发布'
          : '解析导入为草稿'
        : mode === 'import'
          ? '校验并导入'
          : '创建空白试卷'

  const submitIcon =
    mode === 'ai' ? (
      isRecovered ? <RotateCcw size={15} /> : <Bot size={15} />
    ) : mode === 'bulk' ? (
      <FileSpreadsheet size={15} />
    ) : mode === 'import' ? (
      <FileUp size={15} />
    ) : (
      <FilePlus2 size={15} />
    )

  return (
    <SpatialModal
      open
      onOpenChange={(next) => {
        if (!next && !busy) close()
      }}
      size="lg"
      title="新建试卷"
      description="支持 AI 自动命题、CSV/Markdown 整卷导入、网页模型 JSON 导入与空白手工编卷。"
      disablePointerDismissal={busy}
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <TactileButton variant="ghost" size="sm" disabled={busy} onClick={close}>
            取消
          </TactileButton>
          <TactileButton
            type="submit"
            form="tw-create-quiz-form"
            variant="primary"
            size="sm"
            loading={busy}
            iconLeft={submitIcon}
          >
            {submitLabel}
          </TactileButton>
        </div>
      }
    >
      <form
        id="tw-create-quiz-form"
        className="teacher-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(submit)
        }}
      >
        <div className="tw-create-methods">
          <FolioTabs<Method>
            variant="underline"
            accent="vermilion"
            size="sm"
            ariaLabel="新建试卷方式"
            value={mode}
            onChange={(next) => {
              if (busy) return
              setMode(next)
              setError('')
            }}
            items={methods.map(({ id, label, icon: Icon }) => ({
              id,
              label,
              icon: <Icon size={14} />,
              disabled: busy,
            }))}
          />
        </div>

        {mode === 'ai' && isRecovered && (
          <div className="tw-recovery-modal-banner" role="status">
            <div className="tw-recovery-modal-banner__copy">
              <div className="tw-recovery-modal-banner__title">
                <RotateCcw size={14} aria-hidden="true" />
                <span>
                  {recovery?.status === 'cancelled'
                    ? '已恢复上次取消任务的出题参数'
                    : '已恢复上次失败任务的出题参数'}
                </span>
              </div>
              <span>
                标题、材料、学科、考区、难度与题量已自动回填；请核对后点击「确认并重新生成」，系统不会自动重试。
              </span>
            </div>
            <div className="tw-recovery-modal-banner__actions">
              <TactileButton
                variant="ghost"
                size="xs"
                disabled={busy}
                onClick={resetRecoveredForm}
              >
                清空恢复内容
              </TactileButton>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
          <Field label="试卷标题">
            <input
              className="field"
              maxLength={200}
              required={mode !== 'ai'}
              disabled={busy}
              placeholder={mode === 'ai' ? '留空将按学科与考点自动命名' : '填写试卷名称'}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                clearPrompt()
              }}
            />
          </Field>
          <Field label="学科" as="div">
            <Subjects
              disabled={busy}
              value={subject}
              change={(s) => {
                setSubject(s)
                setResource(undefined)
                setRecoveredResourceTitle('')
                setBulkChapterId('')
                clearPrompt()
              }}
            />
          </Field>
          <Field label="考区" as="div">
            <Provinces
              disabled={busy}
              value={province}
              change={(s) => {
                setProvince(s)
                clearPrompt()
              }}
            />
          </Field>
        </div>

        {mode === 'bulk' && (
          <div className="teacher-form">
            <div className="tw-callout flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <strong className="text-[13px] text-[var(--ink)]">成套真题 / Excel 表格秒级导入</strong>
                <p className="muted text-caption">
                  支持直接粘贴 Excel 复制的表格（中文表头自动映射）、CSV 或 Markdown 模板，自动解析 LaTeX 公式与采分点。
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <TactileButton
                  variant="outline"
                  size="xs"
                  disabled={busy || downloadingTpl}
                  iconLeft={<Download size={13} />}
                  onClick={() => void downloadTemplate('markdown')}
                >
                  MD 模板
                </TactileButton>
                <TactileButton
                  variant="outline"
                  size="xs"
                  disabled={busy || downloadingTpl}
                  iconLeft={<Download size={13} />}
                  onClick={() => void downloadTemplate('csv')}
                >
                  CSV 模板
                </TactileButton>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="导入格式" as="div">
                <SegmentedControl<'markdown' | 'csv'>
                  size="sm"
                  fullWidth
                  tone="indigo"
                  ariaLabel="导入格式"
                  value={bulkFormat}
                  onChange={setBulkFormat}
                  options={[
                    { value: 'markdown', label: 'Markdown 整卷' },
                    { value: 'csv', label: 'CSV 表格' },
                  ]}
                />
              </Field>
              <Field label="适用年级" as="div">
                <GradeSelect disabled={busy} value={bulkGrade} change={setBulkGrade} />
              </Field>
              <Field label="试卷出处（溯源标识）">
                <input
                  className="field"
                  maxLength={120}
                  disabled={busy}
                  placeholder="例如：2025年新课标 I 卷真题"
                  value={bulkSource}
                  onChange={(e) => setBulkSource(e.target.value)}
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <Field label="关联课标章节（可选）" as="div">
                <SearchCombobox
                  disabled={busy}
                  ariaLabel="关联课标章节"
                  value={bulkChapterId}
                  onChange={setBulkChapterId}
                  options={chapterOptions}
                  placeholder="不限定具体章节"
                  searchPlaceholder="搜索教材册次或章节名…"
                  emptyText="未找到匹配章节"
                />
              </Field>
              <label
                className={
                  'orrery-btn orrery-btn--outline orrery-btn--md ' +
                  (busy ? 'opacity-50 pointer-events-none' : 'cursor-pointer')
                }
              >
                <FileUp size={15} />
                从本地载入 (.md/.csv)
                <input
                  type="file"
                  accept=".md,.csv,.txt"
                  disabled={busy}
                  className="sr-only"
                  onChange={(e) => {
                    void loadLocalFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </label>
            </div>

            <Field label={bulkFormat === 'csv' ? 'CSV 题库正文' : 'Markdown 整卷正文'}>
              <textarea
                rows={8}
                maxLength={200000}
                disabled={busy}
                className="field font-mono text-caption"
                value={bulkContent}
                onChange={(e) => {
                  fileReadSeqRef.current += 1
                  setBulkContent(e.target.value)
                }}
                placeholder={
                  bulkFormat === 'csv'
                    ? 'q_type,stem,option_a,option_b,option_c,option_d,answer,explanation,knowledge_point,difficulty,max_score,rubric'
                    : '1. 题干内容...\nA. 选项A\nB. 选项B\nC. 选项C\nD. 选项D\n【答案】A\n【解析】解题过程...\n【知识点】导数\n【难度】2'
                }
              />
            </Field>

            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--ink-2)]">
              <input
                type="checkbox"
                checked={publishNow}
                disabled={busy}
                onChange={(e) => setPublishNow(e.target.checked)}
              />
              导入成功后立即发布给学生端作答（不勾选则先存为草稿供校订）
            </label>
          </div>
        )}

        {(mode === 'ai' || mode === 'import') && (
          <>
            {mode === 'import' && (
              <div className="tw-callout">
                复制系统生成的结构化提示词到任意外部网页版大模型生成试题，然后将返回的 JSON 粘贴在下方校验入库。
              </div>
            )}

            <div className="teacher-form" onChange={clearPrompt}>
              <Field label="出题材料" as="div">
                <SearchCombobox
                  disabled={busy}
                  ariaLabel="选择出题材料"
                  value={resource ? String(resource) : ''}
                  onChange={(nextVal) => {
                    const nextId = nextVal ? Number(nextVal) : undefined
                    setResource(nextId)
                    if (!nextId) {
                      setRecoveredResourceTitle('')
                    } else {
                      const found = (materials.data ?? []).find((r) => r.id === nextId)
                      if (found) setRecoveredResourceTitle(found.title)
                    }
                    clearPrompt()
                  }}
                  options={resourceOptions}
                  placeholder="直接输入出题主题或材料正文"
                  searchPlaceholder="搜索已入库教学资源标题或标签…"
                  emptyText="暂无匹配的带正文教学资料"
                />
              </Field>

              {materials.error && <ErrorNotice error={materials.error} retry={materials.reload} />}

              {missingSelectedResource && (
                <div className="tw-callout tw-callout--vermilion" role="alert">
                  原选教学资料当前不在本学科资料库中（可能已删除或修改学科），请重新选择教学资料，或切换为「直接输入出题主题或材料正文」。
                </div>
              )}

              {!resource && (
                <textarea
                  className="field"
                  aria-label="主题或材料正文"
                  rows={3}
                  maxLength={20000}
                  disabled={busy}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="例如：考查利用导数判断函数单调性，并求参数的取值范围。至少 15 个字符。"
                />
              )}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="选择题数量">
                  <input
                    type="number"
                    className="field font-mono"
                    min={0}
                    max={20}
                    disabled={busy}
                    value={mcq}
                    onChange={(e) => setMcq(e.target.value)}
                  />
                </Field>
                <Field label="简答题数量">
                  <input
                    type="number"
                    className="field font-mono"
                    min={0}
                    max={10}
                    disabled={busy}
                    value={short}
                    onChange={(e) => setShort(e.target.value)}
                  />
                </Field>
                <Field label="难度梯度" as="div">
                  <Difficulty
                    disabled={busy}
                    value={difficulty}
                    change={(d) => {
                      setDifficulty(d)
                      clearPrompt()
                    }}
                  />
                </Field>
                <Field label="提示词版本" as="div">
                  <SegmentedControl<'v2' | 'v1'>
                    size="sm"
                    fullWidth
                    tone="indigo"
                    ariaLabel="提示词版本"
                    value={version}
                    onChange={(next) => {
                      setVersion(next)
                      clearPrompt()
                    }}
                    options={[
                      { value: 'v2', label: 'v2' },
                      { value: 'v1', label: 'v1' },
                    ]}
                  />
                </Field>
              </div>

              <Field label="重点知识点（可选）">
                <input
                  className="field"
                  maxLength={200}
                  disabled={busy}
                  placeholder="例如：极值与最值、含参分类讨论"
                  value={focus}
                  onChange={(e) => setFocus(e.target.value)}
                />
              </Field>
            </div>
          </>
        )}

        {mode === 'import' && (
          <>
            <div className="row">
              <TactileButton
                variant="outline"
                size="sm"
                disabled={busy}
                iconLeft={<WandSparkles size={14} />}
                onClick={() => void run(buildPrompt)}
              >
                生成提示词
              </TactileButton>
              {prompt && (
                <TactileButton
                  variant="subtle"
                  size="sm"
                  disabled={busy}
                  iconLeft={<ClipboardCopy size={14} />}
                  onClick={() => void run(copyPrompt)}
                >
                  {copied ? '已复制提示词' : '复制提示词'}
                </TactileButton>
              )}
            </div>

            {prompt && (
              <details>
                <summary className="teacher-action cursor-pointer text-caption">查看完整提示词</summary>
                <ScrollArea maxHeight={220} className="mt-2 rounded-md border border-[var(--line)] bg-[var(--surface-2)]">
                  <pre className="p-3 whitespace-pre-wrap break-words font-mono text-caption leading-6 text-[var(--ink-2)]">
                    {prompt}
                  </pre>
                </ScrollArea>
              </details>
            )}

            {prompt && manualCopy && (
              <textarea
                readOnly
                aria-label="手动复制提示词"
                className="field font-mono text-caption"
                rows={4}
                value={prompt}
                onFocus={(e) => e.target.select()}
              />
            )}

            <Field label="导入题目 JSON">
              <textarea
                rows={5}
                disabled={busy}
                className="field font-mono text-caption"
                placeholder='粘贴包含 "questions" 数组的完整模型回复'
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
              />
            </Field>
          </>
        )}

        {error && <ErrorNotice error={error} />}
      </form>
    </SpatialModal>
  )
}
