import assert from 'node:assert/strict'
import test from 'node:test'
import { approachEquilibrium, equilibriumSketch } from '../src/equilibriumSketch.ts'

test('unchanged pressure keeps both rates constant throughout the sketch', () => {
  const { initial, forward, reverse, final, direction } = equilibriumSketch(20)
  assert.equal(direction, 'none')
  for (const rate of [forward, reverse, final]) {
    assert.equal(rate, initial)
    for (let i = 0; i <= 24; i++) {
      assert.equal(approachEquilibrium(rate, final, i / 24), initial)
    }
  }
})

test('compression and expansion move rates in the right order without crossing', () => {
  for (const pressure of [10, 15, 25, 30, 35, 40, 45, 50]) {
    const { initial, forward, reverse, final, direction } = equilibriumSketch(pressure)
    const sign = Math.sign(pressure - 20)
    assert.equal(direction, sign > 0 ? 'forward' : 'reverse')
    assert.ok((reverse - initial) * sign > 0)
    assert.ok((forward - reverse) * sign > 0)
    let gap = Infinity
    for (let i = 0; i <= 24; i++) {
      const a = approachEquilibrium(forward, final, i / 24)
      const b = approachEquilibrium(reverse, final, i / 24)
      const nextGap = (a - b) * sign
      assert.ok(nextGap < gap)
      if (i < 24) assert.ok(nextGap > 0)
      else assert.equal(a, b)
      gap = nextGap
    }
  }
})
