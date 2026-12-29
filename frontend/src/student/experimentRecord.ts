export type Discipline = 'physics' | 'math' | 'chemistry'

export function reading(subject: Discipline, v: number) {
  if (subject === 'physics') {
    const a = v * Math.PI / 180
    return `${v}°，射程 ${(40*Math.sin(2*a)).toFixed(1)} m，最大高度 ${(20*Math.sin(a)**2).toFixed(1)} m`
  }
  if (subject === 'math') {
    return v === 0 ? 'a = 0，驻点不是极值点' : `a = ${v}，极值点的横坐标为 ±${Math.sqrt(v).toFixed(2)}`
  }
  return `${v} MPa，${v > 20 ? '平衡右移' : v < 20 ? '平衡左移' : '平衡不移动'}`
}

const context = {
  physics: '斜抛实验，初速 20 m/s，重力加速度 10 m/s²，落点与抛出点等高，忽略空气阻力。',
  math: '函数 f(x) = x³ − 3ax + 1 的极值实验。',
  chemistry: '合成氨反应 N₂ + 3H₂ ⇌ 2NH₃，分别从 20 MPa 的原平衡出发，恒温改变容器体积。',
}
const ask = {
  physics: '请用水平和竖直方向的运动解释射程与高度的关系。',
  math: '请用导数的符号变化解释驻点与极值点的关系。',
  chemistry: '请从正、逆反应速率解释平衡移动的方向。',
}

export function experimentQuestion(subject: Discipline, v: number, saved?: number) {
  const compare = saved !== undefined && v !== saved ? '对照组：' + reading(subject,saved) + '。' : ''
  return context[subject] + compare + '当前：' + reading(subject,v) + '。' + ask[subject]
}
