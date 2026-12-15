import { useState } from 'react'
import {
  Bot,
  ChevronDown,
  ClipboardCopy,
  FilePlus2,
  FileUp,
  MessageSquareText,
  WandSparkles,
} from 'lucide-react'
import { api } from '../api'
import { ErrorNotice, MathText, Modal, useLoad } from '../ui'
import type { QuizGenerateRequest, QuizSummaryOut, ResourceSummaryOut } from '../types'
import { Difficulty, Field, Provinces, Subjects, useAction } from './shared'

export const methods = [
  { id: 'ai', label: 'AI 自动出题', icon: Bot },
  { id: 'import', label: '网页版辅助导入', icon: MessageSquareText },
  { id: 'manual', label: '手工创建', icon: FilePlus2 },
] as const
type Method = (typeof methods)[number]['id']
interface Props {
  initial: Method
  close: () => void
  created: (id: number) => void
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
  const { busy, error, run, setError } = useAction()
  const materials = useLoad(
    async () =>
      (await api.get<ResourceSummaryOut[]>('/api/resources', { params: { subject } })).data.filter(
        (r) => r.text_length > 0,
      ),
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
  async function submit() {
    if (mode === 'ai') {
      check()
      const { data } = await api.post<{ task_id: string }>('/api/quizzes/generate', generation)
      queued(data.task_id)
      return
    }
    if (!base.title) throw new Error('请填写试卷标题。')
    if (mode === 'import' && raw.trim().length < 10) throw new Error('请粘贴完整的题目 JSON。')
    const { data } =
      mode === 'manual'
        ? await api.post<QuizSummaryOut>('/api/quizzes', { ...base, status: 'draft', questions: [] })
        : await api.post<QuizSummaryOut>('/api/quizzes/import-json', {
            ...base,
            resource_id: resource ?? null,
            raw_json_text: raw.trim(),
          })
    created(data.id)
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
        <div className="grid grid-cols-2 sm:grid-cols-[2fr_1fr_1fr] gap-3">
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
        {mode !== 'manual' && (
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
                  <div className="border border-[var(--line)] rounded-lg max-h-48 overflow-y-auto">
                    {[{ id: 0, title: '输入主题或材料正文' }, ...(materials.data ?? [])].map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="block w-full text-left px-3 py-2 hover:bg-stone-50"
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
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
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
        <div className="row justify-end teacher-rule">
          <button className="btn" type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="btn primary" disabled={busy}>
            {mode === 'ai' ? (
              <Bot size={16} />
            ) : mode === 'import' ? (
              <FileUp size={16} />
            ) : (
              <FilePlus2 size={16} />
            )}
            {busy
              ? '处理中…'
              : mode === 'ai'
                ? '开始生成'
                : mode === 'import'
                  ? '校验并导入'
                  : '创建空白试卷'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
