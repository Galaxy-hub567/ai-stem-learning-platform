import { useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { ArrowRight, BookOpen, FilePlus2, ImagePlus, ScanLine, Sparkles, Target, X } from 'lucide-react'
import { api, errorMessage } from '../api'
import { ErrorNotice, MathText, useLoad, useWorkspace } from '../ui'
import type { SolveImageRequest, SolveImageResponse, StudyNoteCreate, StudyNoteOut } from '../types'
import { getOverview } from './curriculum'
import ModelSwitcher from '../ModelSwitcher'
import DynamicSimPlayer from '../DynamicSimPlayer'
import Adaptive from './Adaptive'
import { subjects, useInitialSubject } from './Practice'
import './snap.css'

type Subject = NonNullable<SolveImageRequest['subject']>
const samples = {
  math: ['数学导数', '已知 $f(x)=e^x-ax-1$，讨论函数的单调性，并求 $a>0$ 时的最小值。'],
  physics: [
    '物理电磁双杆',
    '光滑平行水平导轨间距为 $L$，处于竖直匀强磁场 $B$ 中。两根电阻均为 $R$ 的导体棒中一根固定，另一根质量为 $m$，以初速度 $v_0$ 滑入磁场。求移动棒停下前的位移和固定棒产生的焦耳热。',
  ],
  chemistry: [
    '化学平衡 K',
    '向 $2\\,\\mathrm{L}$ 恒容密闭容器加入 $2\\,\\mathrm{mol}$ 二氧化硫和 $1\\,\\mathrm{mol}$ 氧气，发生反应 $2\\mathrm{SO_2}+\\mathrm{O_2}\\rightleftharpoons 2\\mathrm{SO_3}$。平衡时二氧化硫转化率为 $80\\%$，求浓度平衡常数 $K$。',
  ],
}
function asMarkdown(r: SolveImageResponse) {
  return [
    r.mode === 'demo_engine' ? '> 内置演示引擎 · 学科示例推导' : '',
    '## 题干',
    r.recognized_stem,
    '## 分步推导',
    ...r.steps,
    '## 最终结论',
    r.final_answer,
    '## 核心考点',
    r.knowledge_points.join('、'),
    '## 避坑提醒',
    ...r.pitfalls.map((p) => '- ' + p),
  ].join('\n\n')
}
export default function SnapSolve() {
  const { pathname } = useLocation()
  const adaptive = pathname === '/adaptive'
  const { navigate, settings } = useWorkspace()
  const [, setParams] = useSearchParams()
  const subject = (useInitialSubject() || 'math') as Subject
  const choose = (s: Subject) => setParams({ subject: s }, { replace: true })
  const [image, preview] = useState('')
  const [problem, write] = useState('')
  const [hint, guide] = useState('')
  const [busy, wait] = useState('')
  const [error, fail] = useState('')
  const [result, show] = useState<SolveImageResponse>()
  const input = useRef<HTMLInputElement>(null)
  const reader = useRef<FileReader>()
  const output = useRef<HTMLDivElement>(null)
  const here = useRef(true)
  useEffect(
    () => () => {
      here.current = false
      reader.current?.abort()
    },
    [],
  )
  const overview = useLoad(async () => (adaptive ? undefined : await getOverview()), [adaptive])
  const chapter = overview.data?.chapters.find((c) => c.id === result?.recommended_chapter_id)
  function reset() {
    show(undefined)
    fail('')
  }
  function upload(file?: File) {
    if (!file || busy || reader.current?.readyState === FileReader.LOADING) return
    reset()
    preview('')
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type) || file.size > 5999900) {
      fail('请使用小于 6 MB 的 PNG、JPEG 或 WebP 图片。')
      return
    }
    const fr = new FileReader()
    reader.current = fr
    wait('读取中')
    fr.onload = () => {
      preview(String(fr.result))
      wait('')
    }
    fr.onerror = () => {
      fail('图片读取失败，请重新选择。')
      wait('')
    }
    fr.readAsDataURL(file)
  }
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (adaptive || e.defaultPrevented || document.querySelector('dialog[open]')) return
      const file = Array.from(e.clipboardData?.files || []).find((f) => f.type.startsWith('image/'))
      if (file) {
        e.preventDefault()
        upload(file)
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [busy, adaptive])
  async function solve(s = subject, text = problem, img = image, extra = hint) {
    if (busy) return
    wait('解析中…')
    reset()
    try {
      const body: SolveImageRequest = {
        image_data_url: img || null,
        problem_text: text.trim(),
        subject: s,
        hint: extra,
      }
      const { data } = await api.post<SolveImageResponse>('/api/copilot/solve-image', body)
      // Demo steps are fixed per subject, even when the API echoes a custom stem.
      if (data.mode === 'demo_engine' && text.trim() && text.trim() !== samples[s][1])
        data.recognized_stem = samples[s][1]
      show(data)
      if (window.innerWidth < 1050) requestAnimationFrame(() => output.current?.scrollIntoView())
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait('')
    }
  }
  async function save() {
    if (!result || busy) return
    wait('转存中…')
    fail('')
    try {
      const body: StudyNoteCreate = {
        title: subjects[subject] + '识题 · ' + (result.recommended_chapter_title || '分步推导'),
        subject,
        chapter_id: result.recommended_chapter_id,
        content_md: asMarkdown(result),
        tags: result.knowledge_points,
      }
      const { data } = await api.post<StudyNoteOut>('/api/notes', body)
      if (here.current && location.pathname === '/snap') navigate('/notes?note=' + data.id)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait('')
    }
  }
  return (
    <div className="stack">
      <div className="row justify-between">
        <h1>AI 识题与刷题</h1>
        <div className="row">
          <ModelSwitcher align="down" compact />
          <div className="subjects snap-tabs">
          <button aria-pressed={!adaptive} onClick={() => navigate('/snap?subject=' + subject)}>
            <ScanLine size={16} />
            拍照 / 截图识题
          </button>
          <button
            disabled={!!busy}
            aria-pressed={adaptive}
            onClick={() => navigate('/adaptive?subject=' + subject)}
          >
            <Target size={16} />
            Level 1~3 自适应冲刺
          </button>
        </div>
        </div>
      </div>
      {adaptive ? (
        <Adaptive />
      ) : (
        <div className="solver">
          <fieldset disabled={!!busy} className="card stack">
            <div className="row justify-between">
              <h2 className="section-title">输入题目</h2>
              <div className="subjects">
                {(Object.keys(samples) as Subject[]).map((s) => (
                  <button
                    key={s}
                    aria-pressed={subject === s}
                    onClick={() => {
                      choose(s)
                      reset()
                    }}
                  >
                    {subjects[s]}
                  </button>
                ))}
              </div>
            </div>
            <input
              hidden
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                upload(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <div
              className="dropbox"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                upload(e.dataTransfer.files[0])
              }}
            >
              <button className="drop-target" onClick={() => input.current?.click()}>
                {image ? (
                  <img src={image} alt="上传题目缩略图" />
                ) : (
                  <>
                    <ImagePlus size={38} />
                    <strong>点击上传或拖入题目图片</strong>
                    <span>Ctrl + V 粘贴截图，也可以直接输入题目</span>
                    <small>PNG、JPEG、WebP · 6 MB 以内</small>
                  </>
                )}
              </button>
              {image && (
                <button
                  className="icon-btn"
                  aria-label="移除图片"
                  onClick={() => {
                    preview('')
                    reset()
                  }}
                >
                  <X />
                </button>
              )}
            </div>
            <textarea
              rows={4}
              maxLength={4000}
              className="field w-full"
              aria-label="题目文本"
              placeholder="输入题目或补充图片中的条件，支持 LaTeX 公式"
              value={problem}
              onChange={(e) => {
                write(e.target.value)
                reset()
              }}
            />
            <input
              className="field"
              maxLength={500}
              aria-label="解题提示"
              placeholder="可选提示，例如用两种方法求解"
              value={hint}
              onChange={(e) => {
                guide(e.target.value)
                reset()
              }}
            />
            <button className="btn primary" disabled={!image && !problem.trim()} onClick={() => solve()}>
              <Sparkles />
              {busy || '开始分步解析'}
            </button>
            <div>
              <h3 className="muted text-xs mb-2">一键体验示例题</h3>
              <div className="row">
                {(Object.keys(samples) as Subject[]).map((s) => (
                  <button
                    className="chip"
                    key={s}
                    onClick={() => {
                      choose(s)
                      write(samples[s][1])
                      preview('')
                      guide('')
                      void solve(s, samples[s][1], '', '')
                    }}
                  >
                    {samples[s][0]}
                  </button>
                ))}
              </div>
            </div>
            <ErrorNotice error={error} />
          </fieldset>
          <div ref={output} className="card solution">
            {!result ? (
              <div className="solve-empty">
                <ScanLine size={56} />
                <h2 className="section-title">{busy || '从一张题图到完整推导'}</h2>
                <p className="muted">解析后查看题干、推导、结论和易错点。</p>
                <button className="link text-xs" onClick={() => settings('model')}>
                  接入多模态模型识别图片，未配置时展示样例
                  <ArrowRight size={14} />
                </button>
              </div>
            ) : (
              <>
                <div className="row justify-between">
                  <h2 className="section-title">分步解析</h2>
                  <button className="badge blue" onClick={() => settings('model')}>
                    {result.mode === 'demo_engine' ? '内置演示引擎' : '实时多模态模型'}
                  </button>
                </div>
                {result.mode === 'demo_engine' && (
                  <p className="demo-tip">
                    以下为固定学科示例，未实际识别图片。自定义题目请接入多模态模型后重试。
                  </p>
                )}
                <h3>{result.mode === 'demo_engine' ? '示例题干' : '识别题干'}</h3>
                <MathText text={result.recognized_stem} />
                <ol>
                  {result.steps.map((step, i) => (
                    <li key={i}>
                      <b>{i + 1}</b>
                      <MathText text={step} />
                    </li>
                  ))}
                </ol>
                <div className="answer">
                  <strong>最终结论</strong>
                  <p>
                    <MathText text={result.final_answer} />
                  </p>
                </div>
                <h3>核心考点</h3>
                <div className="row">
                  {result.knowledge_points.map((t, i) => (
                    <span key={i} className="badge blue">
                      <MathText text={t} />
                    </span>
                  ))}
                </div>
                <h3>避坑提醒</h3>
                {result.pitfalls.map((p, i) => (
                  <p key={i} className="mb-2">
                    <MathText text={p} />
                  </p>
                ))}
                <DynamicSimPlayer
                  key={result.recognized_stem.slice(0, 48)}
                  subject={subject}
                  chapterTitle={result.recommended_chapter_title}
                  problemText={problem.trim() || result.recognized_stem}
                  explanationMd={result.steps.join('\n')}
                  compactTriggerLabel="动态绘制本题运动/变化过程 & 导出讲解视频"
                />
                <div className="row mt-5">
                  <button className="btn primary" disabled={!!busy} onClick={save}>
                    <FilePlus2 />
                    转存为个人笔记
                  </button>
                  {chapter?.handbook_resource_id && (
                    <button
                      className="btn"
                      onClick={() => navigate('/notes?handbook=' + chapter.handbook_resource_id)}
                    >
                      <BookOpen />
                      精读 · {chapter.title}
                    </button>
                  )}
                  <button className="link" onClick={() => navigate('/adaptive?subject=' + subject)}>
                    继续自适应刷题
                    <ArrowRight size={15} />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
