import type { PlateSubject } from './plateReadings'

const tau = Math.PI * 2
const { cos, sin, sqrt } = Math

// The drawing uses a 700 × 380 drafting surface. Cache the textured spheres
// separately so dragging a control only redraws paths and their projections.
export function createPress(canvas: HTMLCanvasElement, dark: boolean) {
  const context = canvas.getContext('2d')
  if (!context) return () => {}
  const ctx = context
  const ink = dark ? '#fff8ee' : '#211b36'
  const paper = dark ? '#0e0d0c' : '#fff'
  const mark = dark ? '#ff622a' : '#5734cf'
  const spheres = new Map<number, HTMLCanvasElement>()
  function sphere(cx: number, cy: number, r: number) {
    if (!spheres.has(r)) {
      const bitmap = document.createElement('canvas')
      bitmap.width = bitmap.height = 4*r + 8
      const brush = bitmap.getContext('2d')!
      brush.setTransform(2,0,0,2,2*r+4,2*r+4)
      brush.beginPath()
      brush.arc(0,0,r,0,tau)
      brush.fillStyle = paper
      brush.fill()
      brush.clip()
      brush.rotate(-.36)
      brush.fillStyle = ink
      brush.beginPath()
      const spacing = r > 70 ? 3.1 : 2.1
      for (let y=-r; y<r; y+=spacing) {
        for (let x=-r; x<r; x+=spacing) {
          const u=x/r, v=y/r, depth=1-u*u-v*v
          if (depth<0) continue
          const z=sqrt(depth)
          const bands = r > 75 ? .049*sin(74*(v+.19*z))+.033*cos(126*(v+.18*z)) : 0
          const light=Math.max(.025,-.38*u-.82*v+.36*z+bands)
          const size=spacing*Math.min(.78,.055+light*.82+.48*(1-z)**3)
          brush.moveTo(x+size,y)
          brush.arc(x,y,size,0,tau)
        }
      }
      brush.fill()
      spheres.set(r,bitmap)
    }
    ctx.drawImage(spheres.get(r)!,cx-r-2,cy-r-2,2*r+4,2*r+4)
  }
  function line(x:number,y:number,u:number,v:number,alpha=.42,color=ink,w=.9) {
    ctx.globalAlpha=alpha
    ctx.strokeStyle=color
    ctx.lineWidth=w
    ctx.beginPath()
    ctx.moveTo(x,y)
    ctx.lineTo(u,v)
    ctx.stroke()
    ctx.globalAlpha=1
  }
  function ring(rx:number,ry:number,tilt=0,alpha=.6,w=1,from=0,to=tau,color=ink) {
    ctx.strokeStyle=color
    ctx.lineWidth=w
    ctx.beginPath()
    ctx.ellipse(0,0,rx,ry,tilt,from,to)
    ctx.globalAlpha=alpha
    ctx.stroke()
    ctx.globalAlpha=1
  }
  function dot(x:number,y:number,r:number,color=mark) {
    ctx.beginPath()
    ctx.arc(x,y,r,0,tau)
    ctx.fillStyle=color
    ctx.fill()
  }
  function backdrop() {
    let seed=934
    const random=()=> (seed=seed*16807%2147483647)/2147483647
    ctx.fillStyle=ink
    for (let i=-24; i<=24; i++) for (let j=-13; j<=13; j++) {
      const f=1-(i/25)**2-(j/14)**2
      if(f<=0)continue
      ctx.globalAlpha=f*(random() > .956 ? .36 : .013+random()*.065)
      ctx.fillRect(i*14-5.5,j*14-5.5,11,11)
    }
    ctx.globalAlpha=1
    for (const [x,y] of [[-304,-78],[-220,132],[217,106],[293,-131],[68,-164],[-147,-131]]) {
      line(x-5,y,x+5,y,.84)
      line(x,y-5,x,y+5,.84)
    }
    ctx.setLineDash([2,5])
    line(-311,0,311,0,.27)
    line(0,-173,0,173,.28)
    ring(156,156,0,.38)
    ctx.setLineDash([])
    for(let i=0;i<120;i++) {
      const a=i*tau/120
      const end=i%5?161:166
      line(157*cos(a),157*sin(a),end*cos(a),end*sin(a),i%5 ? .24 : .65)
    }
  }
  function orbit(radius:number) {
    const tilt=-.36
    // The orbit is circular, shown in oblique projection. The display scale is compressed.
    const major=222+(radius-.5)*57
    const minor=major*.28
    const track=(angle:number)=>{
      const x=major*cos(angle), y=minor*sin(angle)
      return [x*cos(tilt)-y*sin(tilt),x*sin(tilt)+y*cos(tilt)]
    }
    const [x,y]=track(.43)
    const [moonX,moonY]=track(3.43)
    ring(206,66,1.08,.76,.95,Math.PI,tau)
    ring(major,minor,tilt,.9,1.3,Math.PI,tau)
    ring(major-13,minor-4,tilt,.4,.9,Math.PI,tau)
    ring(major+32,minor+16,tilt,.47,.75,Math.PI,tau)
    sphere(moonX,moonY,21)
    sphere(0,0,121)
    for (let i=0;i<3;i++) {
      const [a,b] = [[major,minor],[major-13,minor-4],[major+32,minor+16]][i]
      ring(a,b,tilt,1,3,0,Math.PI,paper)
      ring(a,b,tilt,i ? .59 : 1,i ? .85 : 1.45,0,Math.PI)
    }
    ring(206,66,1.08,1,2.7,0,Math.PI,paper)
    ring(206,66,1.08,.88,.95,0,Math.PI)
    const [px,py]=track(1.34)
    dot(px,py,7)
    sphere(x,y,29)
    line(x,y-31,x,y-56,.9,mark)
    line(x,y-56,x-38,y-56,.9,mark)
    dot(x-38,y-56,3)
    dot(-121,-97,4.6)
  }
  function rose(k:number) {
    // Show the actual polar curve (outer edge) with nested, scaled contours.
    const turns=k%2?Math.PI:tau
    const curve=new Path2D()
    for(let i=0;i<=1500;i++){
      const a=turns*i/1500
      const r=150*cos(k*a)
      curve.lineTo(r*cos(a),r*sin(a))
    }
    ctx.save()
    ctx.rotate(-.32)
    for(let i=0;i<34;i++){
      const f=1-i*.024
      ctx.save()
      ctx.scale(f,f)
      ctx.strokeStyle=ink
      ctx.lineWidth=(i? .78:1.7)/f
      ctx.globalAlpha=1-i*.024
      ctx.stroke(curve)
      ctx.restore()
    }
    line(0,0,219,0,.9,mark,1.4)
    dot(150,0,6)
    ctx.restore()
    dot(0,0,5)
  }
  function molecule(deg:number) {
    const a=deg*tau/360, b=.25
    const atoms=[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]].map(([u,v,w])=>{
      const x=u*cos(a)+w*sin(a), z=w*cos(a)-u*sin(a)
      return [x*93,(v*cos(b)-z*sin(b))*93,(v*sin(b)+z*cos(b))*93]
    }).sort((a,b)=>a[2]-b[2])
    ctx.setLineDash([4,5])
    atoms.forEach(([x,y],i)=>atoms.slice(i+1).forEach(([u,v])=>line(x,y,u,v,.57)))
    ctx.setLineDash([])
    const hydrogen=([x,y,z]:number[])=>{
      line(0,0,x,y,1,paper,10)
      line(0,0,x,y,1,ink,5)
      line(0,0,x,y,1,paper,2)
      sphere(x,y,z>0?32:25)
    }
    atoms.filter(p=>p[2]<0).forEach(hydrogen)
    sphere(0,0,58)
    atoms.filter(p=>p[2]>=0).forEach(hydrogen)
    dot(0,0,7)
  }
  return (subject:PlateSubject,value:number) => {
    ctx.setTransform(2,0,0,2,700,380)
    ctx.clearRect(-350,-190,700,380)
    backdrop()
    if (subject==='physics') orbit(value)
    else if(subject==='math') rose(value)
    else molecule(value)
  }
}
