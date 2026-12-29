import { useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { ArrowRight, BookOpen, Crop, FilePlus2, ImagePlus, ScanLine, ScanText, Target, X } from 'lucide-react'
import { api, errorMessage } from '../api'
import { ErrorNotice, MathText, useLoad, useWorkspace } from '../ui'
import type { SolveImageRequest, SolveImageResponse, StudyNoteCreate, StudyNoteOut } from '../types'
import { confirmAction, ScrollArea, SegmentedControl, SpatialModal, TactileButton } from '../design'
import { Engraving } from '../design/Engraving'
import { getOverview } from './curriculum'
import ModelSwitcher from '../ModelSwitcher'
import DynamicSimPlayer from '../DynamicSimPlayer'
import Adaptive from './Adaptive'
import { subjects, useInitialSubject } from './Practice'
import './snap.css'
import './examFolio.css'

type Subject = NonNullable<SolveImageRequest['subject']>
const samples = {
  math: ['数学导数', '已知 $f(x)=e^x-ax-1$，讨论函数的单调性，并求 $a>0$ 时的最小值。'],
  physics: [
    '物理电磁感应',
    '光滑水平导轨间距为 $L$，左端接电阻 $R$，处于竖直匀强磁场 $B$ 中。质量为 $m$、电阻为 $R$ 的导体棒以初速度 $v_0$ 滑入磁场。求导体棒停下前的位移和定值电阻产生的焦耳热。',
  ],
  chemistry: [
    '化学平衡 K',
    '向 $2\\,\\mathrm{L}$ 恒容密闭容器加入 $2\\,\\mathrm{mol}$ 二氧化硫和 $1\\,\\mathrm{mol}$ 氧气，发生反应 $2\\mathrm{SO_2}+\\mathrm{O_2}\\rightleftharpoons 2\\mathrm{SO_3}$。平衡时二氧化硫转化率为 $80\\%$，求浓度平衡常数 $K$。',
  ],
}
function asMarkdown(r: SolveImageResponse) {
  return [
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
const fullCrop = { left: 0, top: 0, right: 100, bottom: 100 }
const edges = [
  ['left', '左'], ['top', '上'], ['right', '右'], ['bottom', '下'],
] as const

function CropImage({ src, close, apply }: {
  src: string
  close: () => void
  apply: (value: string) => void
}) {
  const imageRef = useRef<HTMLImageElement>(null)
  const start = useRef<{ x: number; y: number }>()
  const [crop, setCrop] = useState(fullCrop)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const w = crop.right - crop.left
  const h = crop.bottom - crop.top

  function point(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const percent = (value: number) => Math.round(Math.min(100, Math.max(0, value * 100)))
    return { x: percent((event.clientX - rect.left) / rect.width), y: percent((event.clientY - rect.top) / rect.height) }
  }

  function finish() {
    const img = imageRef.current
    if (!img || !loaded || w <= 0 || h <= 0) return
    if (w === 100 && h === 100) return apply(src)
    const canvas = document.createElement('canvas')
    const sw = img.naturalWidth * w / 100
    const sh = img.naturalHeight * h / 100
    const scale = Math.min(1, 3000 / Math.max(sw, sh))
    canvas.width = Math.max(1, Math.round(sw * scale))
    canvas.height = Math.max(1, Math.round(sh * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return setError('无法裁剪，请改用原图。')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, img.naturalWidth * crop.left / 100, img.naturalHeight * crop.top / 100,
      sw, sh, 0, 0, canvas.width, canvas.height)
    const cropped = canvas.toDataURL('image/jpeg', 0.94)
    if (cropped.length > 8_000_000) return setError('图片仍然过大，请缩小裁剪区域。')
    apply(cropped)
  }

  return (
    <SpatialModal open onOpenChange={(open) => { if (!open) close() }} size="lg" title="裁剪题图"
      description="拖动框选一道题，或按百分比微调四条边的位置。请保留图示和全部条件。">
      <div className="snap-crop">
        <div className="snap-crop-stage"
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return
            e.currentTarget.setPointerCapture(e.pointerId)
            start.current = point(e)
          }}
          onPointerMove={(e) => {
            if (!start.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            const a = start.current
            const b = point(e)
            setCrop({ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y),
              right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) })
          }}
          onLostPointerCapture={() => { start.current = undefined }}
        >
          <img src={src} ref={imageRef} draggable={false} alt="待裁剪的原图" onLoad={() => setLoaded(true)}
            onError={() => setError('图片无法打开，请重新上传。')} />
          <div style={{ left: crop.left + '%', top: crop.top + '%', width: w + '%', height: h + '%' }} />
        </div>
        <div className="snap-crop-fields">
          {edges.map(([key, label]) => (
            <label key={key}>{label}边 %
              <input type="number" className="field" min={0} max={100} value={crop[key]}
                onChange={(e) => setCrop({ ...crop, [key]: Math.min(100, Math.max(0, Number(e.target.value))) })} />
            </label>
          ))}
        </div>
        <ErrorNotice error={w <= 0 || h <= 0 ? '请框选有效的矩形区域。' : error} />
        <div className="row justify-end">
          <button className="link mr-auto" onClick={() => { setCrop(fullCrop); setError('') }}>重置选区</button>
          <TactileButton onClick={close}>取消</TactileButton>
          <TactileButton variant="primary" onClick={finish} disabled={!loaded || w <= 0 || h <= 0}>应用裁剪</TactileButton>
        </div>
      </div>
    </SpatialModal>
  )
}

export default function SnapSolve() {
  const { pathname } = useLocation()
  const adaptive = pathname === '/adaptive'
  const { navigate, settings } = useWorkspace()
  const [, setParams] = useSearchParams()
  const subject = (useInitialSubject() || 'math') as Subject
  const choose = (s: Subject) => setParams({ subject: s }, { replace: true })
  const [image, preview] = useState('')
  const [original, setOriginal] = useState('')
  const [cropping, setCropping] = useState(false)
  function clearImage() {
    setOriginal('')
    preview('')
    setCropping(false)
  }
  const [problem, write] = useState('')
  const [hint, guide] = useState('')
  const [busy, wait] = useState('')
  const [error, fail] = useState('')
  const [solution, show] = useState<{ subject: Subject; data: SolveImageResponse }>()
  const result = solution?.subject === subject ? solution.data : undefined
  const input = useRef<HTMLInputElement>(null)
  const reader = useRef<FileReader>()
  const output = useRef<HTMLElement>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      reader.current?.abort()
    }
  }, [])
  const overview = useLoad(async () => (adaptive ? undefined : await getOverview()), [adaptive])
  const chapter = overview.data?.chapters.find((c) => c.id === result?.recommended_chapter_id)
  function reset() {
    show(undefined)
    fail('')
  }
  function upload(file?: File) {
    if (!file || busy || reader.current?.readyState === FileReader.LOADING) return
    reset()
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      fail('请使用 PNG、JPEG 或 WebP 格式的图片。')
      return
    }
    const fr = new FileReader()
    reader.current = fr
    wait('读取中')
    fr.onload = () => {
      setOriginal(String(fr.result))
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
      if (adaptive || cropping || e.defaultPrevented || document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')) return
      const file = Array.from(e.clipboardData?.files || []).find((f) => f.type.startsWith('image/'))
      if (file) {
        e.preventDefault()
        upload(file)
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [busy, adaptive, cropping])
  async function useSample(s: Subject) {
    if (busy) return
    if (image || problem.trim() || hint.trim()) {
      const ok = await confirmAction({
        title: '用例题替换当前题目？',
        description: '替换会清空当前题图、题干和解题要求。例题填入后可以编辑。',
        confirmLabel: '填入例题', cancelLabel: '保留原题',
      })
      if (!ok) return
    }
    choose(s)
    write(samples[s][1])
    clearImage()
    guide('')
    reset()
    requestAnimationFrame(() => {
      const field = document.getElementById('snap-problem')
      field?.focus({ preventScroll: true })
      field?.scrollIntoView({ block: 'center' })
    })
  }
  const tooLarge = image.length > 8_000_000
  async function solve() {
    if (busy || tooLarge) return
    wait('解析中…')
    reset()
    try {
      const body: SolveImageRequest = {
        image_data_url: image || null,
        problem_text: problem.trim(),
        subject,
        hint,
      }
      const { data } = await api.post<SolveImageResponse>('/api/copilot/solve-image', body)
      show({ subject, data })
      if (output.current && output.current.getBoundingClientRect().top > window.innerHeight * 0.55)
        requestAnimationFrame(() => output.current?.scrollIntoView({ block: 'start' }))
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait('')
    }
  }
  async function save() {
    if (!result || result.mode === 'demo_engine' || busy) return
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
  const demo = result?.mode === 'demo_engine'
  const recognized = !demo && image && result?.recognized_stem.trim()
  const stem = recognized && recognized !== '已识别上传题目图片' ? recognized : problem.trim()
  function openLesson(variant = false) {
    if (!stem) return
    const q = variant ? '请保留这道题的核心考点，改变一个条件，出一道变式题。先只给题目，等我作答后再讲解。\n' + stem : stem
    navigate('/learn?' + new URLSearchParams({ q, subject }).toString())
  }

  return (
    <div className="stack snap-workspace">
      <header className="row justify-between">
        <h1>识题与巩固</h1>
        <div className="row">
          <SegmentedControl
            ariaLabel="练习方式"
            value={adaptive ? 'adaptive' : 'snap'}
            onChange={(next) => navigate('/' + next + '?subject=' + subject)}
            options={[
              { value: 'snap', label: '拍照识题', icon: <ScanLine size={14} />, disabled: !!busy },
              { value: 'adaptive', label: '自适应练习', icon: <Target size={14} />, disabled: !!busy },
            ]}
          />
          <ModelSwitcher align="down" compact />
        </div>
      </header>
      {adaptive ? <Adaptive embedded /> : (
        <div className="solver">
          <fieldset disabled={!!busy} className="snap-input">
            <div className="row justify-between">
              <h2 className="section-title">题目与条件</h2>
              <SegmentedControl<Subject>
                ariaLabel="题目学科"
                size="xs"
                value={subject}
                options={(Object.keys(samples) as Subject[]).map((value) => ({ value, label: subjects[value] }))}
                onChange={(s) => { choose(s); reset() }}
              />
            </div>
            <input hidden ref={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => {
              upload(e.target.files?.[0])
              e.target.value = ''
            }} />
            <div className="dropbox" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
              e.preventDefault()
              upload(e.dataTransfer.files[0])
            }}>
              <button className="drop-target" onClick={() => input.current?.click()}
                aria-label={image ? '更换题图' : '上传题图'}>
                {image ? <img src={image} alt="待解析题图" /> : (
                  <>
                    <ImagePlus size={30} />
                    <strong>上传题图或拖到这里</strong>
                    <span>按 Ctrl + V 或 ⌘ + V 粘贴截图</span>
                    <small>支持 PNG、JPEG、WebP，大图可先裁剪</small>
                  </>
                )}
              </button>
              {image && (
                <div className="row snap-image-actions">
                  <button className="link" onClick={() => setCropping(true)}><Crop size={14} />裁剪题图</button>
                  {image !== original && (
                    <button className="link" onClick={() => { preview(original); reset() }}>还原原图</button>
                  )}
                  <button className="link ml-auto" onClick={() => { clearImage(); reset() }}><X size={14} />移除图片</button>
                </div>
              )}
            </div>
            {tooLarge && <p role="alert" className="snap-size-note">题图超过上传限制。请裁剪到题目区域，或换一张较小的图片。</p>}
            <label className="snap-label">
              题干或补充条件
              <textarea id="snap-problem" rows={4} maxLength={4000} className="field w-full" aria-label="题目文本"
                placeholder="可直接输入题目，或补全图中看不清的数值和条件。支持 LaTeX 公式。"
                value={problem} onChange={(e) => { write(e.target.value); reset() }} />
            </label>
            <label className="snap-label">
              解题要求（选填）
              <input className="field w-full" maxLength={500} aria-label="解题提示" placeholder="例如，试着用两种方法求解"
                value={hint} onChange={(e) => { guide(e.target.value); reset() }} />
            </label>
            <div className="row justify-between">
              <TactileButton variant="primary" size="md" iconLeft={<ScanText size={15} />}
                disabled={!!busy || tooLarge || (!image && !problem.trim())} onClick={() => void solve()}>
                {busy && busy !== '转存中…' ? busy : '开始分步解析'}
              </TactileButton>
              {!result && problem.trim() && (
                <button className="link text-sm" onClick={() => openLesson()}>带本题去提问讲解 <ArrowRight size={14} /></button>
              )}
            </div>
            <ErrorNotice error={error} />
          </fieldset>

          <section ref={output} className="solution" aria-label="分步解析与练习">
            <div className="row justify-between">
              <h2 className="section-title">分步解析</h2>
              {result && !demo && (
                <TactileButton variant="outline" size="xs" disabled={!!busy} onClick={() => void save()}
                  iconLeft={<FilePlus2 size={14} />}>{busy || '存为笔记'}</TactileButton>
              )}
            </div>
            {!result ? (
              <div className="snap-starters">
                {busy ? (
                  <p role="status" className="row muted"><ScanLine size={18} />{busy}</p>
                ) : (
                  <>
                    <p className="muted">提交题目后，可在这里核对题干、逐步推导，再练一道变式。</p>
                    <h3>选一道例题，填入后可编辑</h3>
                    {(Object.keys(samples) as Subject[]).map((s) => (
                      <button className="snap-sample" key={s} onClick={() => void useSample(s)}>
                        <span className="sample-plate"><Engraving instrument={s === 'math' ? 'compass' : s === 'physics' ? 'quadrant' : 'flask'} /></span>
                        <strong>{samples[s][0]} <ArrowRight size={14} /></strong>
                        <span><MathText text={samples[s][1]} /></span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            ) : (
              <>
                {demo && (
                  <div className="demo-tip" role="status">
                    <strong>演示模式</strong>
                    <p>下方是固定例题，未解析你提交的题目。示例不能转存为笔记。</p>
                    <button className="link" onClick={() => settings('model')}>设置识题模型</button>
                  </div>
                )}
                <div className="snap-followup">
                  {stem ? (
                    <>
                      <TactileButton variant="primary" onClick={() => openLesson()} iconRight={<ArrowRight size={14} />}>
                        带本题去提问讲解
                      </TactileButton>
                      <button className="link" onClick={() => openLesson(true)}>练一道变式</button>
                    </>
                  ) : (
                    <p className="muted text-sm">请先补充文字题干，再带去提问讲解。</p>
                  )}
                  {demo && stem && <small>带入的是你输入的文字，图片不会随题发送。</small>}
                </div>
                <ScrollArea className="snap-results" ariaLabel="解题步骤">
                  <h3>{demo ? '示例题干' : '识别题干'}</h3>
                  <MathText text={demo ? samples[subject][1] : result.recognized_stem} />
                  <ol>
                    {result.steps.map((step, i) => (
                      <li key={i}><b>{i + 1}</b><MathText text={step} /></li>
                    ))}
                  </ol>
                  <div className="answer">
                    <strong>最终结论</strong>
                    <p><MathText text={result.final_answer} /></p>
                  </div>
                  {!!result.knowledge_points.length && (
                    <>
                      <h3>核心考点</h3>
                      <div className="row">
                        {result.knowledge_points.map((t, i) => (
                          <span key={i} className="badge blue"><MathText text={t} /></span>
                        ))}
                      </div>
                    </>
                  )}
                  {!!result.pitfalls.length && <h3>易错提醒</h3>}
                  {result.pitfalls.map((p, i) => <p key={i} className="mb-2"><MathText text={p} /></p>)}
                  {!demo && (
                    <DynamicSimPlayer
                      key={result.recognized_stem.slice(0, 48)}
                      subject={subject}
                      chapterTitle={result.recommended_chapter_title}
                      problemText={stem}
                      explanationMd={result.steps.join('\n')}
                      compactTriggerLabel="动态演示本题并导出视频"
                    />
                  )}
                  <div className="row mt-5">
                    {chapter?.handbook_resource_id && (
                      <button className="link" onClick={() => navigate('/notes?handbook=' + chapter.handbook_resource_id)}>
                        <BookOpen size={15} />精读 · {chapter.title}
                      </button>
                    )}
                    <button className="link" onClick={() => navigate('/adaptive?subject=' + subject)}>
                      继续自适应练习 <ArrowRight size={15} />
                    </button>
                  </div>
                </ScrollArea>
              </>
            )}
          </section>
          {cropping && original && (
            <CropImage src={original} close={() => setCropping(false)} apply={(value) => {
              preview(value)
              setCropping(false)
              reset()
            }} />
          )}
        </div>
      )}
    </div>
  )
}
