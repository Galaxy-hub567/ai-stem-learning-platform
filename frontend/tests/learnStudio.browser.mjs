// After npm run build: node tests/learnStudio.browser.mjs [path to Chromium]
// Only the production UI runs. All API responses come from this local fixture.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { openChrome, until } from '../../tests/e2e/chrome.mjs'

const port = 18704
const executable = process.argv[2] || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(p => existsSync(p))
assert.ok(executable, 'Supply the path to Chromium')
const user = { id: 'student_a', role: 'student', display_name: '测试学生', province_code: 'GD', grade: '高三' }
const item = {
  answer_id: 8, question_id: 89, q_type: 'mcq', stem: '原题'.repeat(120) + '题干末尾',
  options: ['甲', '乙', '丙', '末尾选项'], student_answer: 'B', correct_answer: 'A',
  knowledge_point: '函数', explanation: '参考解析', is_correct: false, max_score: 5, score: 0,
}
const lesson = id => ({
  id, title: '测试课堂 ' + id, subject: 'physics', phase: 'teaching', current_node_id: 'x',
  plan: { nodes: [], edges: [] }, turns: [], extracted_at: null,
})
const posts = [], streams = []
let staleAttempt
let create = 'fail', failStream = true
async function mock(req, res) {
  const path = req.url.split('?')[0]
  const json = (data, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
  let body = ''
  for await (const chunk of req) body += chunk
  if (path === '/health') return json({ status: 'ok', allow_demo_auth: true })
  if (path === '/auth/me') return json({ ...user, id: req.headers['x-user-id'] || user.id })
  if (path === '/provinces') return json([{ code: 'GD', name: '广东' }])
  if (path === '/personal/profile') return json({ vault_context_enabled: true })
  if (path === '/vault/stats') return json({ total_items: 1 })
  if (path === '/vault/chunks/c') return json({
    id: 'c', item_id: 'i', item_title: '原题讲义', item_kind: 'note', subject: 'physics', text: '原题材料',
  })
  if (path === '/harness/ocr-exam') return json({
    questions: [
      { index: 1, title: '导数', subject: 'math', question_md: '求函数的导数' },
      { index: 2, title: '过长的题目', subject: 'math', question_md: '题'.repeat(2050) + '末尾选项' },
    ],
  })
  if (path === '/harness/sessions') {
    if (req.method === 'GET') return json([lesson(7)])
    posts.push(JSON.parse(body))
    if (create === 'slow') await pause(1200)
    if (create === 'fail') return json({ detail: '模拟故障' }, 503)
    return json(lesson(create === 'defer' ? 71 : 7), 201)
  }
  if (path === '/harness/sessions/71') return json({
    ...lesson(71), current_node_id: '', evidence: { total_records: 0 },
    turns: [{ id: 1, role: 'user', content_md: posts.at(-1).topic, widget: null, mode: 'user' }],
  })
  if (/^\/harness\/sessions\/\d+$/.test(path)) return json(lesson(Number(path.split('/').at(-1))))
  if (/^\/harness\/sessions\/\d+\/stream$/.test(path)) {
    streams.push(JSON.parse(body))
    if (failStream) return json({ detail: '追问发送失败' }, 503)
    return res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      .end('event: session\ndata: ' + JSON.stringify(lesson(Number(path.split('/')[3]))) + '\n\n')
  }
  if (path === '/submissions/17') return json({
    student_id: user.id, submission_id: 17, subject: 'math',
    answers: [{ ...item, answer_id: 1, question_id: 8, stem: '不是这题' }, item,
      { ...item, answer_id: 9, stem: '长'.repeat(2200) }],
  })
  if (path === '/wrong-questions/15/attempts') {
    staleAttempt = JSON.parse(body)
    return json({ detail: '错答已更新，请重新核对。' }, 409)
  }
  if (path === '/wrong-questions/my') return json({ total: 1, recommended_resources: [], items: [{
    ...item, answer: 'A', subject: 'math', wrong_id: 15, difficulty: 1, wrong_count: 2,
    stem: staleAttempt ? '更新后的题干末尾' : item.stem,
    original_answer: staleAttempt ? 'D' : 'B', source_answer_id: staleAttempt ? 9 : 8,
    last_wrong_at: '2026-12-01T00:00:00Z', mastered: false,
  }] })
  return json([])
}

async function check(page) {
  async function go(path) {
    const stamp = await page.js('performance.timeOrigin')
    await page.call('Page.navigate', { url: 'http://127.0.0.1:' + port + path })
    await until('navigation', () => page.js(`performance.timeOrigin !== ${stamp} && document.readyState === 'complete'`))
  }
  const home = '[aria-label="学习问题"]', chat = '[aria-label="继续追问"]'
  const read = css => page.js(`document.querySelector('${css}')?.value`)
  const upload = async (selector) => {
    await page.js(`(() => {
      const files = new DataTransfer()
      files.items.add(new File(['synthetic'], 'test.png', { type: 'image/png' }))
      const input = document.querySelector('${selector}')
      input.files = files.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
  }
  await go('/learn')
  await page.fill(home, '草稿里的问题')
  await upload('.learn-box input[accept="image/*"]')
  await page.text('已附上题目图片')
  await page.click('继续学习', '.atlas-resume', true)
  await page.fill(chat, '课堂七的问题')
  await upload('.learn-composer input[type=file]')
  await page.text('已附上图片')
  await page.js('history.back()')
  await page.text('已恢复未发送的问题')
  assert.equal(await page.js('!!document.querySelector("img[alt=已粘贴的题目截图]")'), true)
  assert.doesNotMatch(await page.js('JSON.stringify([localStorage,sessionStorage])'), /data:image/)
  await go('/learn')
  await page.text('请重新附图')
  assert.equal(await read(home), '草稿里的问题')
  await go('/learn/8')
  await page.text('测试课堂 8')
  assert.equal(await read(chat), '')
  await go('/learn/7')
  await page.text('已恢复未发送的追问')
  await page.text('请重新附图')
  assert.equal(await read(chat), '课堂七的问题')
  await page.click('发送')
  await page.text('追问发送失败')
  assert.equal(await read(chat), '课堂七的问题')
  failStream = false
  await page.click('发送')
  await until('acknowledged', async () => await read(chat) === '')
  await go('/learn/7')
  await page.text('测试课堂 7')
  assert.equal(await read(chat), '')
  console.log('PASS tab-local drafts, image memory, refresh notice, classroom isolation and SSE acknowledgment')

  await go('/learn?vault_chunk=c&plan_item=p')
  await page.text('原题讲义')
  await page.fill(home, '原来的物理问题')
  await upload('.learn-box input[accept="image/*"]')
  await page.text('已附上题目图片')
  await upload('.learn-box input[accept*="pdf"]')
  await page.click('', '.learn-ocr-item')
  await page.text('打开失败')
  await page.click('化学', '.learn-bar-left button')
  await page.click('先试一题')
  await page.click('重试这道题')
  await page.text('打开失败')
  assert.equal(await read(home), '原来的物理问题')
  create = 'slow'
  await page.click('重试这道题')
  await page.click('取消', '.learn-row-status button')
  await pause(1300)
  assert.equal(await read(home), '原来的物理问题')
  assert.equal(posts.length, 3)
  for (const body of posts) assert.deepEqual(body, {
    topic: '求函数的导数', subject: 'math', mode: 'teach', skip_probe: true, defer_run: true, use_personal_vault: false,
  })
  create = 'fail'
  await page.click('开始推演')
  await until('original question', () => posts.length === 4)
  assert.equal(posts[3].topic, '原来的物理问题')
  assert.equal(posts[3].subject, 'chemistry')
  assert.equal(posts[3].vault_chunk_id, 'c')
  assert.equal(posts[3].plan_item_id, 'p')
  assert.match(posts[3].image_data_url, /^data:image/)
  console.log('PASS two failures, subject change, immutable OCR retries, cancellation and original attachments')

  await go('/learn?review_submission=17&review_answer=8')
  await page.text('模拟故障')
  await pause(200)
  assert.equal(posts.length, 5)
  assert.match(posts[4].topic, /题干末尾[\s\S]*末尾选项[\s\S]*我的作答：B/)
  assert.doesNotMatch(posts[4].topic, /不是这题|草稿里的问题/)
  assert.equal(posts[4].subject, 'math')
  await go('/learn?review_submission=17&review_answer=77&q=错误回退')
  await page.text('找不到对应的作答')
  await go('/learn?review_submission=17&review_answer=9')
  await page.text('超过开课上限')
  assert.match(await read(home), /末尾选项/)
  assert.equal(await page.js('document.querySelector(".learn-go-btn").disabled'), true)
  assert.equal(posts.length, 5)
  await page.fill(home, '精简后的问题')
  await page.click('开始推演')
  await page.text('模拟故障')
  assert.equal(posts[5].topic, '精简后的问题')
  await go('/me/review?kind=wrong')
  await page.click('丙', '.wrong-folio__redo button', true)
  await page.click('核对答案')
  await page.text('更新后的题干末尾')
  assert.equal(staleAttempt.source_answer_id, 8)
  assert.equal(staleAttempt.selected_answer, 'C')
  assert.equal(await page.js('[...document.querySelectorAll("button")].find(b=>b.innerText.includes("核对答案"))?.disabled'), true)
  await page.click('直接看解析')
  await page.text('上次错答')
  await page.click('带着这道错题追问')
  await page.text('模拟故障')
  assert.match(posts[6].topic, /题干末尾[\s\S]*末尾选项/)
  assert.match(posts[6].topic, /上次错答：D/)
  assert.doesNotMatch(posts[6].topic, /我这次重做的答案/)
  assert.equal(await page.js('location.search'), '?review_wrong=15')
  await go('/learn')
  await page.text('已恢复未发送的问题')
  assert.equal(await read(home), '草稿里的问题')
  await page.click('清空草稿')
  await go('/learn')
  await page.text('今天想弄懂什么')
  assert.equal(await read(home), '')
  create = 'success'
  await page.fill(home, '确认提交的问题')
  await page.click('开始推演')
  await until('classroom composer after create', async () => await read(chat) === '')
  assert.equal(await page.js('JSON.stringify(sessionStorage).includes("确认提交的问题")'), false)
  assert.equal(posts.length, 8)
  console.log('PASS exact review, single auto-launch, missing/oversized answers, wrong book, discard and success')

  await page.fill(chat, '仅限甲的追问')
  await page.js('localStorage.setItem("study.user::same-origin", "student_b")')
  await go('/learn/7')
  await page.text('测试课堂 7')
  assert.equal(await read(chat), '')
  await page.fill(chat, '仅限乙的追问')
  await page.js('localStorage.setItem("study.user::same-origin", "student_a"); localStorage.setItem("study.token::same-origin", "synthetic")')
  await go('/learn/7')
  await page.text('已恢复未发送的追问')
  assert.equal(await read(chat), '仅限甲的追问')
  await go('/learn')
  await page.fill(home, '仅限甲的首页草稿')
  await page.click('账户与设置')
  await page.click('退出登录')
  await until('logout', async () => await read(home) === '')
  const storage = await page.js('JSON.stringify(sessionStorage)')
  assert.doesNotMatch(storage, /仅限甲/)
  assert.match(storage, /仅限乙/)
  create = 'defer'
  await go('/learn?q=原有自动开课&subject=math')
  await page.text('测试课堂 71')
  await until('initial run', () => streams.some(s => s.initial_run))
  await pause(300)
  assert.equal(posts.length, 9)
  assert.equal(posts.at(-1).topic, '原有自动开课')
  assert.equal(streams.filter(s => s.initial_run).length, 1)
  await go('/learn')
  await page.fill(home, '返回时应恢复这道物理题')
  await upload('.learn-box input[accept="image/*"]')
  await page.text('已附上题目图片')
  await upload('.learn-box input[accept*="pdf"]')
  await page.click('过长的题目', '.learn-ocr-item', true)
  await page.text('不会替换原问题')
  const correction = '.learn-ocr-card textarea'
  assert.match(await read(correction), /末尾选项$/)
  assert.equal(posts.length, 9)
  await page.fill(correction, '单独缩短的数学题')
  await page.click('打开这道题')
  await page.text('测试课堂 71')
  await until('split opening', () => streams.filter(s => s.initial_run).length === 2)
  assert.equal(posts.length, 10)
  assert.equal(posts.at(-1).topic, '单独缩短的数学题')
  assert.equal(posts.at(-1).image_data_url, undefined)
  assert.equal(streams.at(-1).use_personal_vault, false)
  await page.js('history.back()')
  await page.text('已恢复未发送的问题')
  await page.text('已附上题目图片')
  assert.equal(await read(home), '返回时应恢复这道物理题')
  assert.equal(page.errors, 0)
  console.log('PASS account isolation, scoped logout, single auto-launch, long OCR edit and original draft on return')
}

const web = await preview({
  configFile: false, root: fileURLToPath(new URL('../', import.meta.url)),
  preview: { host: '127.0.0.1', port, strictPort: true },
  plugins: [{ name: 'synthetic-api', configurePreviewServer(server) { server.middlewares.use('/api', mock) } }],
})
const temp = mkdtempSync(join(tmpdir(), 'orrery-learn-test-'))
let chrome, page
try {
  chrome = await openChrome(executable, temp, { TMP: temp, TEMP: temp, SystemRoot: process.env.SystemRoot })
  page = await chrome.page()
  await check(page)
} catch (error) {
  if (page) console.error(await page.js('location.pathname + "\\n" + document.body.innerText.slice(0, 600)'))
  throw error
} finally {
  await chrome?.close()
  await web.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
