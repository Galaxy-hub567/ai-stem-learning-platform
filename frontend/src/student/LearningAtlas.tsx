import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, RotateCcw } from 'lucide-react'
import { ChemistryEquilibriumSpecimen, MathDerivativeSpecimen, PhysicsProjectileSpecimen } from '../Experiments'
import { AtlasCard } from '../design/Engraving'
import { SpatialModal } from '../design'
import { plainMathLabel, useWorkspace, type Workspace } from '../ui'
import { experimentQuestion, reading, type Discipline } from './experimentRecord'

const experiments = [
  { subject: 'physics', instrument: 'quadrant', name: '物理', title: '斜抛运动', description: '初速度相同，哪个角度能抛得最远？', start: 45 },
  { subject: 'math', instrument: 'compass', name: '数学', title: '导数与极值', description: '改变参数，观察两个极值点何时消失。', start: 1 },
  { subject: 'chemistry', instrument: 'flask', name: '化学', title: '合成氨平衡', description: '压缩容器，比较正、逆反应速率的变化。', start: 35 },
] as const

type Lesson = typeof experiments[number]
type Props = {
  recent?: NonNullable<Workspace['history']>['sessions'][number]
  busy: boolean
  topic: string
  subject: Discipline
  onUse: (text: string, subject: Discipline) => void
}

export default function LearningAtlas({ recent, busy, topic, subject, onUse }: Props) {
  const { navigate } = useWorkspace()
  const [lesson, setLesson] = useState<Lesson | null>(null)
  const [values, setValues] = useState({physics: 45, math: 1, chemistry: 35})
  const [records, setRecords] = useState<Partial<Record<Discipline, number>>>({})
  const [mode, setMode] = useState<'all' | 'experiment' | 'practice'>('all')
  const active = lesson?.subject ?? 'physics'
  const value = values[active]
  const saved = records[active]
  const change = (v: number) => setValues(prev => ({ ...prev, [active]: v }))
  const question = experimentQuestion(active, value, saved)
  const combined = topic.trim() ? topic.trimEnd() + '\n\n' + question : question
  const tooLong = combined.length > 2000
  const switchSubject = topic.trim() && active !== subject
  return <>
    <div className="atlas-bar">
      <div role="group" aria-label="学习图录筛选" className="atlas-filter">
        {([['all','全部'],['experiment','互动实验'],['practice','自习工具']] as const).map(([key,label]) =>
          <button type="button" key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>{label}</button>)}
      </div>
      {recent ? <Link className="atlas-resume" to={'/learn/' + recent.id}>
        继续学习 <span>{plainMathLabel(recent.title)}</span><ArrowRight size={16}/>
      </Link> : <Link to="/explore">全部实验 <ArrowRight size={15}/></Link>}
    </div>
    <section aria-label="学习图录" className="atlas-grid">
      {mode !== 'practice' && experiments.map((item,i) =>
        <AtlasCard key={item.subject} {...item} caption={'fig. 0'+(i+1)+' · '+item.name}
          action="做实验" disabled={busy} dialog onClick={() => setLesson(item)} />)}
      {mode !== 'experiment' && <>
        <AtlasCard instrument="books" caption="fig. 04 · 课本" action="按章学" title="课本与章节"
          description="翻到正在学的一节，带着课文提问。" onClick={() => navigate('/textbooks')} />
        <AtlasCard instrument="lens" caption="fig. 05 · 复习" action="再练习" title="错题重做"
          description="先独立重做，再对照上次的答案。" onClick={() => navigate('/me/review?kind=wrong')} />
        <AtlasCard instrument="quill" caption="fig. 06 · 笔记" action="写笔记" title="学习笔记"
          description="记下推导，整理实验里的新发现。" onClick={() => navigate('/me/notes')} />
      </>}
    </section>
    <nav className="atlas-secondary" aria-label="更多学习工具">
      {recent && <Link to="/explore">实验展馆</Link>}<Link to="/me">个人知识图谱</Link><Link to="/me/vault">个人资料库</Link>
    </nav>
    {lesson && <SpatialModal open onOpenChange={open => { if (!open) setLesson(null) }}
      size="lg" title={lesson.title} className="experiment-modal atlas-lab" bodyClassName="experiment-body"
      footer={<div className="lab-actions">
        <button type="button" className="lab-clear" onClick={() => { change(lesson.start); setRecords(r => ({...r,[active]:undefined})) }}>
          <RotateCcw size={14}/>重置
        </button>
        <button type="button" className="btn" disabled={saved === value}
          onClick={() => setRecords(r => ({...r,[active]:value}))}>{saved == null ? '记录读数' : '更新对照'}</button>
        <button type="button" className="btn primary" disabled={busy || tooLong} onClick={() => {
          setLesson(null)
          onUse(combined, active)
        }}>{topic.trim() ? '追加到问题' : '带入提问框'}</button>
      </div>}>
      <section className="orrery-specimen" aria-label="实验操作">
        <div className="orrery-specimen__panel">
          {active === 'physics' && <PhysicsProjectileSpecimen angleDeg={value} onChangeAngle={change}/>}
          {active === 'math' && <MathDerivativeSpecimen paramA={value} onChangeA={change}/>}
          {active === 'chemistry' && <ChemistryEquilibriumSpecimen pressureMpa={value} onChangePressure={change}/>}
        </div>
      </section>
      <div className="lab-compare" aria-live="polite">
        {saved != null && <div><span>对照</span>{reading(active,saved)}</div>}
        <div><span>当前</span>{reading(active,value)}</div>
        <p>{tooLong ? '原问题加上实验记录超过 2000 字。请先精简原问题，读数会保留在本页。'
          : saved === value ? '已记下这组读数。再调一次参数，就能比较两组结果。'
          : saved == null ? '记录一组读数，再调节参数做对照。' : '两组读数会一起带入问题，发送前可以编辑。'}</p>
        {switchSubject && <p>追加后，提问学科会切换至{lesson.name}。</p>}
      </div>
    </SpatialModal>}
  </>
}
