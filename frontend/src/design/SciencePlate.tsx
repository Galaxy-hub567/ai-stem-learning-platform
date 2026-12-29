import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { createPress } from './drawPlate'
import { instruments, observation, type PlateSubject } from './plateReadings'
import './science.css'

type Props = {
  subject?: PlateSubject
  onAsk?: (prompt:string) => void
  busy?: boolean
}

const order = Object.keys(instruments) as PlateSubject[]

export function SciencePlate({ subject, onAsk, busy }: Props) {
  const [index, setIndex] = useState(0)
  const current = subject ?? order[index]
  const [values,setValues] = useState({ physics:instruments.physics.start, math:instruments.math.start, chemistry:instruments.chemistry.start })
  const input = instruments[current]
  const value = values[current]
  const result = observation(current,value)
  const canvas = useRef<HTMLCanvasElement>(null)
  const press = useRef<ReturnType<typeof createPress>>()
  const drag = useRef<{x:number; start:number} | null>(null)
  const [theme,setTheme] = useState(document.documentElement.dataset.theme)
  useEffect(()=>{
    const update = () => setTheme(document.documentElement.dataset.theme)
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    if (canvas.current) press.current=createPress(canvas.current,theme==='night-lamp')
  },[theme])
  useEffect(()=>{
    press.current?.(current,value)
  },[current,value,theme])
  function adjust(next:number) {
    const rounded = Math.round(next/input.step)*input.step
    setValues(prev=>({...prev,[current]:Math.min(input.max, Math.max(input.min, rounded))}))
  }
  const name = input.label + (input.unit==='AU' ? '（天文单位）' : '')
  return <figure className="science-plate" aria-label={input.name+'互动图'}>
    <div className="plate-sheet">
      <canvas ref={canvas} width="1400" height="760" aria-hidden="true"
        onPointerDown={e=>{
          if (!e.isPrimary || e.button!==0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current={x:e.clientX,start:value}
        }}
        onLostPointerCapture={()=>{drag.current=null}}
        onPointerMove={e=>{
          if(!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          const delta=(e.clientX-drag.current.x)/e.currentTarget.clientWidth
          adjust(drag.current.start+delta*(input.max-input.min)*1.6)
        }}/>
      <span className="plate-equation">{result.formula}</span>
      <span className="plate-index">fig. {String(order.indexOf(current)+1).padStart(2,'0')}</span>
    </div>
    <figcaption>
      <div className="plate-line">
        <strong>{input.name}</strong>
        <output aria-live="polite">{result.reading}</output>
        {!subject && <div className="plate-arrows">
          <button aria-label="上一幅科学插图" onClick={()=>setIndex((index+order.length-1)%order.length)}><ChevronLeft size={17}/></button>
          <button aria-label="下一幅科学插图" onClick={()=>setIndex((index+1)%order.length)}><ChevronRight size={17}/></button>
        </div>}
        {onAsk && <button className="plate-ask" disabled={busy} onClick={()=>onAsk(result.question)}>用读数提问 <ArrowUpRight size={15}/></button>}
      </div>
      <div className="plate-scale">
        <span>{input.label}</span>
        <input type="range" min={input.min} max={input.max} step={input.step} value={value}
          aria-label={name} aria-valuetext={result.value} onChange={e=>adjust(e.target.valueAsNumber)} />
        <span>{result.value}</span>
        <button aria-label="还原插图参数" disabled={value===input.start} onClick={()=>adjust(input.start)}><RotateCcw size={14}/></button>
      </div>
      <p>{result.hint}</p>
    </figcaption>
  </figure>
}
