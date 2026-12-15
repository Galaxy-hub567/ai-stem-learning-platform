import { useState } from 'react'
import {
  Bot,
  ChevronDown,
  ClipboardCopy,
  Download,
  FilePlus2,
  FileSpreadsheet,
  FileUp,
  MessageSquareText,
  WandSparkles,
} from 'lucide-react'
import { api, download, errorMessage } from '../api'
import { ErrorNotice, MathText, Modal, useLoad } from '../ui'
import type {
  QuizGenerateRequest,
  QuizImportBulkRequest,
  QuizSummaryOut,
  ResourceSummaryOut,
} from '../types'
import { Difficulty, Field, Provinces, Subjects, useAction } from './shared'

type ChapterItem = {
  id: number
  book_name: string
  grade_hint: string
  chapter_no: number
  title: string
}

export const methods = [
  { id: 'ai', label: 'AI 自动出题', icon: Bot },
  { id: 'bulk', label: '批量导入 CSV/MD', icon: FileSpreadsheet },
  { id: 'import', label: '网页版辅助导入', icon: MessageSquareText },
  { id: 'manual', label: '手工创建', icon: FilePlus2 },
] as const
type Method = (typeof methods)[number]['id']
interface Props {
  initial: Method
  close: () => void
  created: (id: number, status?: string) => void
  queued: (id: string) => void
}

export default function CreateQuiz({ initial, close, created, queued }: Props) {
  const [copied, setCopied] = useState(false)
  const [mode, setMode] = useState<Method>(initial)
  const [title, setTitle] = useState('')
  const [subject, setSubject] = useState('math')
  const [province, setProvince] = useState('ALL')
  const [resource, setResource] = useState<number>()
  const [selecting, setSelecting] = useState(false)
  const [manualCopy, setManualCopy] = useState(false)
  const [topic, setTopic] = useState('')
  const [focus, setFocus] = useState('')
  const [mcq, setMcq] = useState('3')
  const [short, setShort] = useState('1')
  const [difficulty, setDifficulty] = useState(2)
  const [version, setVersion] = useState<'v1' | 'v2'>('v2')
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
  async function loadLocalFile(file?: File) {
    if (!file || busy) return
    try {
      const text = await file.text()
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
      setError('读取本地文件失败：' + errorMessage(e))
    }
  }
  async function submit() {
    if (mode === 'ai') {
      check()
      const { data } = await api.post<{ task_id: string }>('/api/quizzes/generate', generation)
      queued(data.task_id)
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
  return (
    <Modal title="新建试卷" wide onClose={() => !busy && close()}>
      <form
        className="teacher-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(submit)
        }}
      >
        <div className="teacher-tabs">
          {methods.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              disabled={busy}
              aria-pressed={mode === id}
              onClick={() => {
                setMode(id)
                setError('')
              }}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
          <div className="col-span-2 sm:col-span-1">
            <Field label="试卷标题">
              <input
                className="field"
                maxLength={200}
                required={mode !== 'ai'}
                placeholder={mode === 'ai' ? '留空可自动命名' : '填写试卷名称'}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
          </div>
          <Field label="学科">
            <Subjects
              value={subject}
              change={(s) => {
                setSubject(s)
                setResource(undefined)
                setBulkChapterId('')
                setPrompt('')
              }}
            />
          </Field>
          <Field label="考区">
            <Provinces
              value={province}
              change={(s) => {
                setProvince(s)
                setPrompt('')
              }}
            />
          </Field>
        </div>

        {mode === 'bulk' && (
          <div className="teacher-form">
            <div className="row justify-between rounded-lg bg-paper p-3.5">
              <div className="space-y-1">
                <strong className="text-sm">成套真题 / 作业秒级导入</strong>
                <p className="muted text-xs">
                  下载标准 Markdown 或 CSV 模板整理题目，支持 LaTeX 公式、采分点 rubric 与难度等级自动解析。
                </p>
              </div>
              <div className="row gap-2">
                <button
                  type="button"
                  className="btn text-xs"
                  disabled={busy || downloadingTpl}
                  onClick={() => void downloadTemplate('markdown')}
                >
                  <Download size={14} />
                  MD 模板
                </button>
                <button
                  type="button"
                  className="btn text-xs"
                  disabled={busy || downloadingTpl}
                  onClick={() => void downloadTemplate('csv')}
                >
                  <Download size={14} />
                  CSV 模板
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="导入格式">
                <select
                  className="field"
                  value={bulkFormat}
                  onChange={(e) => setBulkFormat(e.target.value === 'csv' ? 'csv' : 'markdown')}
                >
                  <option value="markdown">Markdown 整卷格式（推荐）</option>
                  <option value="csv">CSV 表格题库格式</option>
                </select>
              </Field>
              <Field label="适用年级">
                <select className="field" value={bulkGrade} onChange={(e) => setBulkGrade(e.target.value)}>
                  <option value="高一至高三">高一至高三</option>
                  <option value="高一">高一</option>
                  <option value="高二">高二</option>
                  <option value="高三">高三</option>
                </select>
              </Field>
              <Field label="试卷出处（溯源标识）">
                <input
                  className="field"
                  maxLength={120}
                  placeholder="例如：2025年新课标 I 卷真题"
                  value={bulkSource}
                  onChange={(e) => setBulkSource(e.target.value)}
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <Field label="关联课标章节（可选）">
                <select
                  className="field"
                  value={bulkChapterId}
                  onChange={(e) => setBulkChapterId(e.target.value)}
                >
                  <option value="">不限定具体章节</option>
                  {(chapters.data ?? []).map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.book_name} · 第 {ch.chapter_no} 章 {ch.title}
                    </option>
                  ))}
                </select>
              </Field>
              <label className={'btn ' + (busy ? 'opacity-50 pointer-events-none' : 'cursor-pointer')}>
                <FileUp size={15} />
                从本地文件载入 (.md/.csv)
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
                className="field font-mono text-xs"
                value={bulkContent}
                onChange={(e) => setBulkContent(e.target.value)}
                placeholder={
                  bulkFormat === 'csv'
                    ? 'q_type,stem,option_a,option_b,option_c,option_d,answer,explanation,knowledge_point,difficulty,max_score,rubric'
                    : '1. 题干内容...\nA. 选项A\nB. 选项B\nC. 选项C\nD. 选项D\n【答案】A\n【解析】解题过程...\n【知识点】导数\n【难度】2'
                }
              />
            </Field>

            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={publishNow}
                onChange={(e) => setPublishNow(e.target.checked)}
              />
              导入成功后立即发布给学生端作答（不勾选则先存为草稿供校订）
            </label>
          </div>
        )}

        {(mode === 'ai' || mode === 'import') && (
          <>
            {mode === 'import' && (
              <p className="muted text-sm">复制提示词到网页版模型生成题目，或直接在下方粘贴已有的 JSON。</p>
            )}
            <div className="teacher-form" onChange={() => setPrompt('')}>
              <div className="teacher-field">
                <span>出题材料</span>
                <button
                  type="button"
                  aria-expanded={selecting}
                  className="field flex items-center justify-between gap-2 text-left"
                  onClick={() => setSelecting(!selecting)}
                >
                  <MathText
                    text={materials.data?.find((r) => r.id === resource)?.title || '输入主题或材料正文'}
                  />
                  <ChevronDown size={16} />
                </button>
                {selecting && (
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--line)]">
                    {[{ id: 0, title: '输入主题或材料正文' }, ...(materials.data ?? [])].map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="block w-full px-3 py-2 text-left hover:bg-stone-50"
                        onClick={() => {
                          setResource(r.id || undefined)
                          setPrompt('')
                          setSelecting(false)
                        }}
                      >
                        <MathText text={r.title} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {materials.error && <ErrorNotice error={materials.error} retry={materials.reload} />}
              {!resource && (
                <textarea
                  className="field"
                  aria-label="主题或材料正文"
                  rows={3}
                  maxLength={20000}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="例如：考查利用导数判断函数单调性，并求参数的取值范围。至少 15 个字符。"
                />
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="选择题数量">
                  <input
                    type="number"
                    className="field"
                    min={0}
                    max={20}
                    value={mcq}
                    onChange={(e) => setMcq(e.target.value)}
                  />
                </Field>
                <Field label="简答题数量">
                  <input
                    type="number"
                    className="field"
                    min={0}
                    max={10}
                    value={short}
                    onChange={(e) => setShort(e.target.value)}
                  />
                </Field>
                <Field label="难度">
                  <Difficulty value={difficulty} change={setDifficulty} />
                </Field>
                <Field label="提示词版本">
                  <select
                    className="field"
                    value={version}
                    onChange={(e) => setVersion(e.target.value === 'v1' ? 'v1' : 'v2')}
                  >
                    <option value="v2">v2</option>
                    <option value="v1">v1</option>
                  </select>
                </Field>
              </div>
              <Field label="重点知识点">
                <input
                  className="field"
                  maxLength={200}
                  placeholder="可选，例如极值与最值"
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
              <button className="btn" disabled={busy} type="button" onClick={() => run(buildPrompt)}>
                <WandSparkles size={16} />
                生成提示词
              </button>
              {prompt && (
                <button className="btn" disabled={busy} type="button" onClick={() => run(copyPrompt)}>
                  <ClipboardCopy size={16} />
                  {copied ? '已复制提示词' : '复制提示词'}
                </button>
              )}
            </div>
            {prompt && (
              <details>
                <summary className="teacher-action cursor-pointer">查看完整提示词</summary>
                <pre className="teacher-inset mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs leading-6">
                  {prompt}
                </pre>
              </details>
            )}
            {prompt && manualCopy && (
              <textarea
                readOnly
                aria-label="手动复制提示词"
                className="field"
                rows={4}
                value={prompt}
                onFocus={(e) => e.target.select()}
              />
            )}
            <Field label="导入题目 JSON">
              <textarea
                rows={5}
                className="field font-mono"
                placeholder='粘贴包含 "questions" 数组的完整模型回复'
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
              />
            </Field>
          </>
        )}
        {error && <ErrorNotice error={error} />}
        <div className="row teacher-rule justify-end">
          <button className="btn" type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="btn primary" disabled={busy}>
            {mode === 'ai' ? (
              <Bot size={16} />
            ) : mode === 'bulk' ? (
              <FileSpreadsheet size={16} />
            ) : mode === 'import' ? (
              <FileUp size={16} />
            ) : (
              <FilePlus2 size={16} />
            )}
            {busy
              ? '处理中…'
              : mode === 'ai'
                ? '开始生成'
                : mode === 'bulk'
                  ? publishNow
                    ? '解析导入并发布'
                    : '解析导入为草稿'
                  : mode === 'import'
                    ? '校验并导入'
                    : '创建空白试卷'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
