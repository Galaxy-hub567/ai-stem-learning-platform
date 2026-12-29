import { useId, type ReactNode, type PointerEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import './atlas.css'

export type Instrument = keyof typeof prints
const series = (n: number, fn: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => fn(i))

function Quadrant() {
  return <>
    <g className="etch-guide">
      <path d="M26 157H278M65 174V15M65 145Q170 -87 275 145M65 145L223 26M170 26V160M269 160V115"/>
      {series(9, i => <circle key={i} cx={65+26*i} cy={145-460*(i/8)*(1-i/8)} r="1.6"/>)}
    </g>
    <g transform="translate(76 143)">
      <path className="etch-fill" d="M-5 4V-113A113 113 0 0 1 113 4ZM9-91V-9H91A91 91 0 0 0 9-91Z" fillRule="evenodd"/>
      {[95,105,109].map(r=><path key={r} d={`M0 -${r} A${r} ${r} 0 0 1 ${r} 0`}/>)}
      {series(91,i=><path key={i} transform={`rotate(${i})`} d={`M0 -108v${i%10===0?12:i%5===0?8:4}`}/>)}
      <path d="M0-110V0H110M6-70A70 70 0 0 1 70-6M0 0L62-62M0 0L36-84M0 0L84-36"/>
      <g transform="rotate(-36)">
        <path className="etch-fill" d="M-24-6H149V6H-24ZM-30-9H-19V9H-30ZM149-10H157V10H149Z"/>
        {series(5,i=><path key={i} d={`M-18 ${i*1.9-4}H148`}/>)}
        <path d="M-22-8V8M-26-8V8M153-10V10M28-9V8M126-9V9"/>
        <circle className="etch-fill" r="10"/><circle r="6"/><circle className="etch-mark" r="2.4"/>
      </g>
      <path d="M-19 6H126L130 11H-23ZM-12 12L-16 20H3L8 12M98 12L94 20H113L118 12M-20 8H128"/>
    </g>
    <circle className="etch-mark" cx="170" cy="30" r="3"/>
  </>
}

function CompassPlate() {
  return <>
    <g className="etch-guide">
      <path d="M31 152H262M35 119L235 44M65 38L253 160M156 14V178M56 93H251"/>
      <circle cx="119" cy="109" r="58"/><circle cx="179" cy="109" r="58"/>
      <path d="M119 109L149 59L179 109ZM99 166L232 166M99 162V170M232 162V170"/>
    </g>
    <ellipse cx="151" cy="148" rx="83" ry="18" opacity=".65"/>
    <ellipse cx="151" cy="148" rx="77" ry="15" strokeDasharray="2 4"/>
    <g transform="translate(155 38) rotate(6)">
      <rect className="etch-fill" x="-5" y="-25" width="10" height="20" rx="2"/>
      {series(6,i=><path key={i} d={`M-5 ${-22+i*2}h10`}/>)}
      {[-1,1].map(s=><g key={s} transform={`scale(${s} 1) rotate(-28)`}>
        <path className="etch-fill" d="M-6 0L-4 99L-2 112L0 130L3 111L5 98L7 0Z"/>
        <path d="M-2 8L-1 105M1 13L2 105M4 14L4 86M-4 99H5M-3 107H4"/>
        {series(10,i=><path key={i} d={`M-4 ${85+i*1.4}h9`}/>)}
        <circle className="etch-fill" cy="58" r="6"/><circle cy="58" r="3"/>
      </g>)}
      <path className="etch-fill" d="M-43 49H45V53H-43ZM-4 43H4V59H-4Z"/>
      {series(40,i=><path key={i} d={`M${2*i-40} 49l2 4`}/>)}
      <circle r="14" className="etch-fill"/><circle r="11"/><circle r="6"/><path d="M-4 3L4-3"/>
    </g>
    <circle className="etch-mark" cx="204" cy="158" r="3.1"/>
  </>
}

function Retort() {
  return <>
    <g className="etch-guide"><path d="M43 164H259M150 13V178M76 23H222M65 58H251M216 14V174M50 120H267"/><circle cx="150" cy="114" r="56"/></g>
    <path d="M80 25H85V160H80ZM70 163H227L234 169H64ZM72 166H224M74 50H138V55H74ZM78 47H88V59H78ZM94 50L102 43H134"/>
    <path className="etch-fill" d="M137 27V71A46 46 0 1 0 163 71V27Z"/>
    <ellipse cx="150" cy="27" rx="16" ry="4"/><ellipse cx="150" cy="25" rx="16" ry="4"/>
    <path d="M141 31V74C100 88 96 144 143 158M159 31V74C202 88 204 146 155 158M146 37V65M153 30V74"/>
    <ellipse cx="150" cy="115" rx="45" ry="7"/>
    {series(16,i=><path key={i} d={`M${150-Math.sqrt(1950-(i*2.55+3)**2)} ${118+i*2.55}q${Math.sqrt(1950-(i*2.55+3)**2)} 12 ${2*Math.sqrt(1950-(i*2.55+3)**2)} 0`} opacity=".65"/>)}
    {series(7,i=><path key={i} d={`M${110+i*2.4} 101q${-13+i} 25 ${8+i} 42`} opacity=".7"/>)}
    <path d="M149 21V13H212Q228 13 228 29V127M153 21V17H212Q224 17 224 29V127M207 93L213 160H241L247 93M209 116H245M213 155H241"/>
    {series(7,i=><path key={i} d={`M217 ${40+i*7}c-16 -8 35 -8 18 0l-18 7`}/>)}
    <g><circle cx="146" cy="87" r="3"/><circle cx="164" cy="106" r="4"/><circle cx="134" cy="102" r="2"/><circle cx="156" cy="96" r="2"/></g>
    <circle className="etch-mark" cx="151" cy="106" r="3.5"/>
  </>
}

function Books(){
  return <>
    <g className="etch-guide"><path d="M61 32V159M155 16V171M249 48V155M42 126L163 169L268 116M46 62L150 16L264 61"/></g>
    {[2,1,0].map(i=><g key={i} transform={`translate(${[1,6,-5][i]} ${i*31+4}) rotate(${[0,-4,2][i]} 150 90)`}>
      <path className="etch-fill" d="M58 52L147 19L241 48V54Q234 63 240 74V79L154 113L59 83Q44 77 50 61Z"/>
      <path d="M58 52L155 80L241 48M155 80Q143 92 154 113M60 57L155 85L240 53M152 107L240 74M52 77L152 107M59 55Q47 68 58 78"/>
      {series(9,j=><path key={j} d={`M${151+(j-4)**2/5} ${87+2.1*j}l84 -32`} opacity=".66"/>)}
      {[10,14,77,81].map(x=><path key={x} d={`M${59+x} ${57+x*.29}q-9 9 -2 22`}/>)}
      <path d="M86 70L122 81L120 91L83 80ZM77 44L155 68L218 46L146 25Z"/>
    </g>)}
    <path className="etch-mark" d="M189 81l10-4 13 15-6-1-3 6Z"/>
  </>
}

function Lens(){
  return <>
    <g className="etch-guide"><path d="M36 88H262M128 8V176M47 151L211 25M52 19H219V153H52Z"/><circle cx="128" cy="84" r="73"/></g>
    <g transform="translate(128 84) rotate(36)">
      <path className="etch-fill" d="M53-8H77L82-11H124Q139 0 124 11H82L77 8H53Z"/>
      {series(9,i=><path key={i} d={`M80 ${i*2-8}q30 2 46 0`}/>)}
      {[63,67,74,79,83,120,124].map(i=><path key={i} d={`M${i} -10q-4 10 0 20`}/>)}
      {[62,60,55,51].map(r=><circle r={r} key={r} />)}
      {series(72,i=><path key={i} transform={`rotate(${i*5})`} d="M0-59l2 4"/>)}
    </g>
    <path d="M84 109L111 72L136 94L163 51M84 117H165M95 46A49 49 0 0 1 154 42M98 50A44 44 0 0 1 139 40"/>
    <circle cx="111" cy="72" r="4" className="etch-fill"/><circle cx="136" cy="94" r="4" className="etch-mark"/>
  </>
}

function Quill(){
  return <>
    <g className="etch-guide"><path d="M34 158H253M108 31V176M55 121H220M82 162L218 22"/><circle cx="158" cy="87" r="75"/></g>
    <path className="etch-fill" d="M86 117H130V127L143 137V158Q107 171 73 158V137L86 127Z"/>
    <ellipse cx="108" cy="117" rx="22" ry="5"/><ellipse cx="108" cy="122" rx="22" ry="5"/>
    <path d="M74 137Q108 149 143 137M74 154Q108 165 143 154M87 128Q108 137 130 128"/>
    {series(17,i=><path key={i} d={`M${77+i*3.9} ${139+Math.sin(i/16*Math.PI)*5}v15`}/>)}
    <g transform="translate(108 119) rotate(-39)">
      <path className="etch-fill" d="M16 0Q54 -34 87 -26L83-20Q119 -22 146 -7Q119 22 94 19L102 14Q62 30 16 0Z"/>
      {series(28,i=><path key={i} d={`M${20+4*i} 0q6 -10 ${13+i*.3} ${-4-Math.sin(i/28*Math.PI)*19} M${20+4*i} 1q10 9 21 ${Math.sin(i/28*Math.PI)*17-2}`} opacity=".8"/>)}
      <path d="M0 0Q93 3 144-7M0 3Q86 6 139-5"/>
    </g>
    <circle className="etch-mark" cx="107" cy="118" r="3.2"/>
  </>
}

function Globe() {
  return <g transform="translate(148 80)">
    <path className="etch-guide" d="M-115 0H115M0-76V100M-91-53H88M-97 56H80M-87-68V75M86-68V75"/>
    <path d="M0 71v10m-6-10v10l-28 7h73L6 81v-10M-37 89v4h79v-4M-20 85H20"/>
    <g transform="rotate(23)">
      <circle r="72"/><circle r="68"/><circle r="60"/>
      {series(72,i=><path key={i} transform={'rotate('+i*5+')'} d={i%3?'M0-72v2':'M0-72v4'}/>)}
      {series(5,i=><ellipse key={i} rx={60*Math.sin((i+1)*Math.PI/12)} ry="60"/>)}
      {series(9,i=><ellipse key={i} cy={(i-4)*12} rx={Math.sqrt(3600-144*(i-4)**2)} ry={Math.abs(i-4)*1.5+.3}/>)}
      <path d="M0-79V79M-85 0H85"/>
      <circle cy="-61" r="3" className="etch-mark"/><circle cx="42" cy="12" r="3" className="etch-mark"/>
    </g>
  </g>
}

function Orrery() {
  return <g transform="translate(149 85)">
    <path className="etch-guide" d="M-140 0H140M0-78V91M-110-56H110V52H-110ZM-117 60L120-63"/>
    <path d="M-5 9V62L-32 74H32L5 62V9M-35 75V80H35V75M-11 66H11M-17 69H17"/>
    <g transform="rotate(-17)">
      {series(5,i=><ellipse key={i} rx={30+i*21} ry={10+i*8}/>)}
      <ellipse rx="118" ry="45"/>
      {series(60,i=><path key={i} transform={'scale(1 .38) rotate('+i*6+')'} d="M0-118v4"/>)}
      <path d="M-72 0H94M-65 27L65-27M-32-41L32 41"/>
      {[[72,0,9],[-65,27,7],[31,40,5],[-93,-24,4]].map(([cx,cy,r])=>
        <g key={cx} transform={'translate('+cx+' '+cy+')'}><circle r={r} className="etch-fill"/><ellipse rx={r*.54} ry={r}/></g>)}
      <circle r="15" className="etch-fill"/>
      {series(6,i=><ellipse key={i} rx={2+i*2} ry="15"/>)}
      <circle cx="65" cy="-27" r="4" className="etch-mark"/>
    </g>
  </g>
}

const prints = {quadrant: Quadrant, compass: CompassPlate, flask: Retort, books: Books, lens: Lens, quill: Quill, globe: Globe, orrery: Orrery}

export function Engraving({ instrument }: { instrument: Instrument }) {
  const Figure = prints[instrument]
  return <svg aria-hidden="true" viewBox="0 0 300 184" className="engraving" fill="none" stroke="currentColor" strokeWidth=".86" strokeLinejoin="round" strokeLinecap="round">
    <Figure/>
  </svg>
}

// The cursor is local to the illustration. It never moves the button or captures a click.
function locate(event: PointerEvent<HTMLButtonElement>) {
  if (event.pointerType === 'touch') return
  const el = event.currentTarget
  const r = el.getBoundingClientRect()
  el.style.setProperty('--px', (event.clientX-r.left)+'px')
  el.style.setProperty('--py', (event.clientY-r.top)+'px')
}

export function AtlasCard({ instrument, caption, title, description, action, onClick, disabled, dialog }: {
  instrument: Instrument; caption: string; title: string; description: string; action: string
  onClick: () => void; disabled?: boolean; dialog?: boolean
}) {
  const label = useId()
  const detail = useId()
  return <button type="button" onPointerMove={locate} className="atlas-cell" onClick={onClick} disabled={disabled}
    aria-labelledby={label} aria-describedby={detail} aria-haspopup={dialog ? 'dialog' : undefined}>
    <span className="atlas-art"><Engraving instrument={instrument}/></span>
    <span className="atlas-index"><span>{caption}</span><span>// {action}</span></span>
    <span className="atlas-title" id={label}>{title}<ArrowRight size={19} strokeWidth={1.4}/></span>
    <span className="atlas-copy" id={detail}>{description}</span>
  </button>
}
