import test from 'node:test'
import assert from 'node:assert/strict'
import { instruments, observation } from '../src/design/plateReadings.ts'

test('圆轨道读数与带入问题的周期、半径一致', () => {
  for (const [radius, days] of [[0.5, 129], [1, 365], [2, 1033]]) {
    const result = observation('physics', radius)
    assert.equal(result.reading, `周期约 ${days} 天`)
    assert.ok(result.question.includes(`${radius.toFixed(2)} 个天文单位，公转周期约 ${days} 天`))
  }
})

test('玫瑰线奇数与偶数阶的花瓣数', () => {
  const { min, max } = instruments.math
  const counts = [4, 3, 8, 5, 12, 7, 16, 9]
  for (let k = min; k <= max; k++) {
    const result = observation('math', k)
    assert.equal(result.reading, counts[k - min] + ' 片花瓣')
    assert.ok(result.question.includes(`cos(${k}θ) 有 ${result.reading}`))
  }
})

test('旋转甲烷的投影不改变四面体键角', () => {
  for (const angle of [0, 24, 90, 180, 360]) {
    const result = observation('chemistry', angle)
    assert.equal(result.reading, '键角 109.5°')
    assert.ok(result.question.includes(`转到了 ${angle}°`))
  }
})
