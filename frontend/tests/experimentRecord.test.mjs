import test from 'node:test'
import assert from 'node:assert/strict'
import { reading, experimentQuestion } from '../src/student/experimentRecord.ts'

test('complementary angles give equal range but different heights', () => {
  assert.equal(reading('physics', 30), '30°，射程 34.6 m，最大高度 5.0 m')
  assert.equal(reading('physics', 60), '60°，射程 34.6 m，最大高度 15.0 m')
  assert.equal(reading('physics', 45), '45°，射程 40.0 m，最大高度 10.0 m')
})

test('zero is a valid saved observation and the same reading is not appended twice', () => {
  assert.match(experimentQuestion('math', 1, 0), /对照组：a = 0，驻点不是极值点。当前：a = 1，极值点的横坐标为 ±1.00/)
  assert.doesNotMatch(experimentQuestion('math', 0, 0), /对照组/)
})

test('pressure observations refer to the same equilibrium, with no invented yield', () => {
  assert.match(experimentQuestion('chemistry', 40, 10), /20 MPa.*10 MPa，平衡左移。当前：40 MPa，平衡右移/)
  assert.equal(reading('chemistry', 20), '20 MPa，平衡不移动')
})
