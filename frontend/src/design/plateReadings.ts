export type PlateSubject = 'physics' | 'math' | 'chemistry'

export const instruments = {
  physics: { name: '行星公转', label: '轨道半径', min: 0.5, max: 2, step: 0.01, start: 1, unit: 'AU' },
  math: { name: '玫瑰线', label: '整数 k', min: 2, max: 9, step: 1, start: 5, unit: '' },
  chemistry: { name: '甲烷分子', label: '观察角度', min: 0, max: 360, step: 1, start: 24, unit: '°' },
}

export function observation(subject: PlateSubject, value: number) {
  if (subject === 'physics') {
    const days = Math.round(365.25 * value ** 1.5)
    return {
      value: value.toFixed(2) + ' AU', reading: '周期约 ' + days + ' 天', formula:'T² ∝ r³',
      hint:'绕太阳做圆周运动，半径越大，周期越长。图中尺寸为示意。',
      question:'一颗行星绕太阳做圆周运动，轨道半径为 ' + value.toFixed(2) + ' 个天文单位，公转周期约 ' + days + ' 天。请从万有引力推导这个结果，并解释半径增加一倍后周期会怎样变化。',
    }
  }
  if (subject === 'math') {
    const petals = value % 2 ? value : 2*value
    return {
      value: String(value), reading: petals + ' 片花瓣', formula:'r = cos(kθ)',
      hint:'观察整数 k 取奇数和偶数时，花瓣数量的变化。',
      question:'极坐标曲线 r = cos(' + value + 'θ) 有 ' + petals + ' 片花瓣。请解释负半径表示什么，以及整数 k 的奇偶性如何影响 r = cos(kθ) 的花瓣数。',
    }
  }
  return {
    value: value + '°', reading:'键角 109.5°', formula:'CH₄',
    hint:'旋转正四面体。屏幕上的投影会变，真实键角保持不变。',
    question:'观察甲烷分子时，我把模型转到了 ' + value + '°。为什么画面中的夹角会变化，而真实 H–C–H 键角始终约为 109.5°？请用正四面体和向量解释。',
  }
}
