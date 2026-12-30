// Run after npm run build: node tests/examFlow.browser.mjs [path-to-Chromium]
// Production UI, temporary browser profile, synthetic same-origin endpoints only.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { openChrome, until } from '../../tests/e2e/chrome.mjs'

const chrome = process.argv[2] || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(p => existsSync(p))
assert.ok(chrome, 'Provide a Chromium executable')
const root = fileURLToPath(new URL('../', import.meta.url))
assert.ok(existsSync(join(root, 'dist/index.html')), 'Build the frontend first')
const temp = mkdtempSync(join(tmpdir(), 'exam-flow-'))
const port = 18702
const origin = 'http://127.0.0.1:' + port
const base = {
  id: 7, teacher_id: 't1', subject: 'math', title: '合成试卷', status: 'published',
  question_count: 1, province_code: 'ALL', updated_at: '2026-01-01T00:00:00',
}
const q = {
  id: 71, quiz_id: 7, stem: '原题干，请写出理由。', q_type: 'short',
  max_score: 5, difficulty: 2, knowledge_point: '推理', options: [],
}
const detail = {
  submission_id: 42, quiz_title: base.title, status: 'graded', subject: 'math',
  total_score: 0, max_score: 5, accuracy_pct: 0, mode: 'exam', submitted_at: base.updated_at,
  answers: [{ ...q, question_id: q.id, answer_id: 81, student_answer: '原作答',
    score: 0, is_correct: false, correct_answer: '合成参考答案', ai_feedback: '', explanation: '' }],
}
let role = 'student', version = 'v1', questions = [q], submitStatus = 412, getStatus = 200
let deletes = 0
function mock(req, res, next) {
  const path = new URL(req.url, origin).pathname
  if (!path.startsWith('/api/')) return next()
  function send(data, code = 200) {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(data))
  }
  switch (path) {
    case '/api/health': return send({ status: 'ok', allow_demo_auth: true })
    case '/api/auth/me': return send({ id: role === 'teacher' ? 't1' : 's1', role, display_name: '合成账号', province_code: 'ALL' })
    case '/api/provinces': return send([{ code: 'ALL', name: '全国通用' }])
    case '/api/quizzes/7': return getStatus === 200
      ? send({ ...base, quiz_version: version, questions })
      : send({ detail: getStatus === 403 ? '试卷尚未发布，暂时无法打开' : '暂时无法获取新版' }, getStatus)
    case '/api/quizzes/7/questions/71':
      if (req.method !== 'DELETE') return send({}, 405)
      deletes++
      return send({ deleted: true, question_id: 71, quiz_status: 'draft' })
    case '/api/quizzes/7/submit':
      req.resume()
      if (submitStatus === 201) return send(detail, 201)
      if (submitStatus === 409) return send({ detail: '这次测验已交卷，修改后的答案未提交。' }, 409)
      return send({ detail: getStatus === 403 ? '试卷已撤回或已不可用，无法提交。' : '试卷已更新，请重新打开试卷，核对答案后再提交。' }, submitStatus)
    case '/api/submissions/42': return send(detail)
    default: return send([])
  }
}

let web, browser, page
const go = async (path = '/exams/take/7') => {
  const old = await page.js('performance.timeOrigin')
  await page.call('Page.navigate', { url: origin + path })
  await until('navigation', () => page.js(`performance.timeOrigin !== ${old} && document.readyState === "complete"`))
}
const widthCheck = async () => {
  const [width, available] = await page.js('[document.documentElement.scrollWidth, innerWidth]')
  assert.equal(width, available)
  assert.equal(available, 360)
}
const capture = async name => {
  if (!process.env.EXAM_SCREEN_DIR) return
  const { data } = await page.call('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(process.env.EXAM_SCREEN_DIR, name + '.png'), Buffer.from(data, 'base64'))
}
const answer = value => page.fill('[aria-label="简答题答案"]', value)
const submit = async () => {
  await page.click('交卷评分')
  await page.click('确认交卷')
}
const fresh = async () => {
  page = await browser.page()
  await page.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true })
  version = 'v1'
  questions = [q]
  submitStatus = 412
  getStatus = 200
  await go()
  await page.text(q.stem)
}
try {
  process.env.CI = 'true'
  web = await preview({ root, configFile: false, envFile: false, logLevel: 'error',
    plugins: [{ name: 'quiz-fixture', configurePreviewServer(server) { server.middlewares.use(mock) } }],
    preview: { host: '127.0.0.1', port, strictPort: true, open: false },
  })
  browser = await openChrome(chrome, temp, { TEMP: temp, TMP: temp, SystemRoot: process.env.SystemRoot })
  await fresh()
  await answer('旧卷第一行\n' + 'x'.repeat(200))
  version = 'v2'
  questions = [{ ...q, stem: '新题干，题号保持不变。' }]
  await submit()
  await page.text('试卷已更新，答案已保留')
  await page.text('旧卷第一行')
  assert.equal(page.attempts[0].quiz_version, 'v1')
  await widthCheck()
  await capture('exam-conflict')
  await page.click('查看变化')
  await page.text('第 1 题的题干已修改')
  await page.text(questions[0].stem)
  await widthCheck()
  await capture('exam-changes')
  await page.click('返回草稿')
  await page.text(q.stem)
  await go()
  await page.text('旧卷第一行')
  await page.click('开始新版作答')
  await page.text(questions[0].stem)
  assert.equal(await page.js('document.querySelector("textarea").value'), '')
  await answer('新版作答')
  await page.click('查看旧版草稿')
  await page.text('旧卷第一行')
  await page.click('返回新版作答')
  await page.text('新版作答')
  assert.equal(page.attempts.length, 1)
  submitStatus = 409
  await submit()
  await page.text('这次测验已交卷')
  assert.equal(page.attempts[1].quiz_version, 'v2')
  assert.notEqual(page.attempts[0].attempt_id, page.attempts[1].attempt_id)
  assert.equal(page.attempts[1].answers[0].student_answer, '新版作答')
  assert.equal(await page.js('Object.keys(sessionStorage).filter(k => k.startsWith("orrery.exam.v2:")).length'), 1)
  assert.equal(page.errors, 0)
  console.log('PASS 360px change, 412, diff, reload, fresh answers, return to draft, 409 cleanup')

  await fresh()
  await answer('撤回时的草稿')
  getStatus = 403
  await submit()
  await page.text('试卷已撤回')
  await go()
  await page.text('撤回时的草稿')
  await page.text('试卷尚未发布')
  await widthCheck()
  await go('/exams')
  await page.click('本标签页的作答草稿', 'summary', true)
  await page.click(base.title, '.exam-draft-index a')
  await page.text('撤回时的草稿')
  version = 'v3'
  getStatus = 200
  await page.click('重新检查试卷')
  await page.text('学生可见的题目没有变化')
  await page.click('开始新版作答')
  await page.text(q.stem)
  assert.equal(await page.js('document.querySelector("textarea").value'), '')
  assert.equal(page.errors, 0)
  console.log('PASS withdrawal, 403 reload, catalogue recovery and republishing with identical visible questions')

  await fresh()
  version = undefined
  await go()
  await page.text('无法确认试卷版本')
  assert.equal(await page.js('document.querySelector(".exam-question") === null'), true)
  version = 'choices-v1'
  questions = [{ ...q, q_type: 'mcq', options: ['甲选项', '乙选项', '丙选项', '丁选项'] }]
  await page.click('重试')
  await page.click('标记存疑')
  await page.click('乙选项', '.practice-choice', true)
  await go()
  await page.text('取消存疑')
  assert.equal(await page.js('document.querySelector(".practice-choice.picked").innerText.includes("乙选项")'), true)
  version = 'choices-v2'
  await go()
  await page.text('试卷已更新，答案已保留')
  await page.text('乙选项')
  assert.equal(await page.js('document.querySelector(".exam-draft-answer div").textContent'), 'B')
  await widthCheck()
  await page.click('开始新版作答')
  await page.text('标记存疑')
  assert.equal(await page.js('document.querySelector(".practice-choice.picked")'), null)
  assert.equal(page.attempts.length, 0)
  assert.equal(page.errors, 0)
  console.log('PASS missing version blocked, same-version MCQ restore, no carryover after version-only change')

  await fresh()
  await page.js(`Storage.prototype.setItem = function() { throw new DOMException('Full', 'QuotaExceededError') }`)
  await answer('保留在内存的答案')
  await page.text('离开页面后答案可能丢失')
  version = 'v2'
  getStatus = 503
  await submit()
  await page.text('暂时无法获取新版')
  await page.text('浏览器无法暂存')
  await page.text('保留在内存的答案')
  getStatus = 200
  await page.click('重新检查试卷')
  await page.click('开始新版作答')
  await page.click('查看旧版草稿')
  await page.text('保留在内存的答案')
  assert.equal(page.attempts.length, 1)
  assert.equal(page.errors, 0)
  console.log('PASS quota warning and in-memory draft after 412, failed reload and manual retry')

  for (const status of [200, 403]) {
    await fresh()
    await answer('原作答')
    await page.dropFirstSubmitResponse()
    submitStatus = 201
    await submit()
    await page.text('未能连接服务')
    await answer('回包丢失后的编辑')
    version = 'v4'
    getStatus = status
    questions = [{ ...q, id: 88, stem: '全新的题目' }]
    await go()
    await page.text('回包丢失后的编辑')
    await page.click('重试原交卷')
    await page.text('带本题去讲堂追问')
    assert.deepEqual(page.submitStatuses, [201, 201])
    assert.deepEqual(page.attempts[1], page.attempts[0])
    assert.equal(page.attempts[1].answers[0].student_answer, '原作答')
    await page.click('带本题去讲堂追问')
    await until('ID-only review', () => page.js('location.pathname + location.search === "/learn?review_submission=42&review_answer=81"'))
    assert.equal(page.errors, 0)
    console.log('PASS dropped 201 and exact replay after reload with GET', status, 'and ID-only review URL')
  }

  role = 'teacher'
  getStatus = 200
  questions = [{ ...q, rubric: [], answer: '合成参考答案', explanation: '' }]
  await go('/teacher/studio?quiz=7')
  await page.text('正在作答的学生需打开新版重新作答')
  await page.click('编辑')
  await page.text('正在作答的学生将无法提交旧卷')
  await widthCheck()
  await page.click('取消', '.teacher-form button')
  await page.click('删除题目')
  await page.text('重新计算已有答卷的得分和满分')
  await page.text('这是最后一道题')
  await page.text('如果只想停止开放')
  await widthCheck()
  await capture('exam-delete')
  await page.click('取消')
  assert.equal(deletes, 0)
  await page.click('删除题目')
  await page.click('确认删除')
  await page.text('试卷尚无题目')
  assert.equal(deletes, 1)
  questions = [...questions, { ...questions[0], id: 72 }]
  await go('/teacher/studio?quiz=7')
  await page.click('删除题目')
  await page.text('重新计算已有答卷的得分和满分')
  await page.text('如果只想停止开放')
  assert.equal(await page.js('document.body.innerText.includes("这是最后一道题")'), false)
  await page.click('取消')
  assert.equal(deletes, 1)
  assert.equal(page.errors, 0)
  console.log('PASS 360px editor warning, deletion impact on grades, last question, cancel and confirm')
} catch (e) {
  if (page) console.error(await page.js('document.body.innerText.slice(0, 1000)').catch(() => ''))
  throw e
} finally {
  await browser?.close()
  await web?.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
}
