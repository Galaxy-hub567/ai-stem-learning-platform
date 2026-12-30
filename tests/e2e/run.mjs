import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { until } from './chrome.mjs'
import { lesson, quiz, request, runSuite, stems } from './fixture.mjs'
import { runIntegration } from './integration.mjs'

const topic = '请给我一条学习路线，结合图中小车举例，' + '从受力分析推导牛顿第二定律的应用。'.repeat(13) + '保留这个结尾。'
const answers = ['速度等于加速度乘时间，得到六米每秒。', '位移等于加速度乘时间平方的一半。']
const feedback = '复核时已补计代入步骤。'
let passed = 0, failed = 0
async function check(name, test) {
  try {
    const evidence = await test()
    passed++
    console.log('PASS', name, JSON.stringify(evidence))
    return true
  } catch (error) {
    failed++
    const frame = error.stack?.split('\n').find(line => /\/e2e\/[^/]+\.mjs:\d+/.test(line))
    console.error('FAIL', name, error.message, frame?.split('/e2e/').pop()?.replace(')', '') ?? '')
    process.exitCode = 1
    return false
  }
}

async function login(browser, role, suffix = '') {
  const username = 'e2e_' + role + suffix
  const password = randomBytes(16).toString('hex')
  const { access_token: token } = await request('/api/auth/register', {
    body: { username, password, role, display_name: role === 'teacher' ? '合成教师' : '合成学生' }, status: 201,
  })
  const page = await browser.page()
  await page.go('/')
  await page.click('登录')
  await page.fill('#welcome-username', username)
  await page.fill('#welcome-password', password)
  await page.click('登录', 'button[type=submit]')
  const path = role === 'teacher' ? '/teacher' : '/learn'
  await until(role + ' login', () => page.js('location.pathname === ' + JSON.stringify(path)))
  return { page, token }
}

async function opening({ state, rows }, student) {
  await student.fill('[aria-label="学习问题"]', topic)
  await student.attachPng()
  await student.text('已附上题目图片')
  await student.click('开始推演')
  await student.text('原题和图片已保留')
  const sessions = () => rows('SELECT id,plan_json,current_node_id FROM learning_sessions')
  const turns = () => rows('SELECT id,role,mode,content_md,widget_json FROM learning_turns ORDER BY id')
  const [session] = sessions()
  const [first, error] = turns()
  assert.equal(error.mode, 'llm_error')
  assert.equal(first.content_md, topic)
  assert.equal(JSON.parse(session.plan_json).nodes?.length || 0, 0)
  const settingsRequested = () => [...student.scripts].some(path => /\/Settings-/.test(path))
  assert.equal(settingsRequested(), false)
  await student.click('配置模型与接口')
  await student.text('模型与连接设置')
  assert.equal(settingsRequested(), true)
  await student.reload()
  await student.text('重试原题')
  assert.equal(state.openings.length, 1)
  state.retryLesson = true
  await student.click('重试原题', 'button', false, true)
  await student.text(lesson)
  await until('lesson stored', () => turns()[1]?.mode === 'live_llm')
  await student.reload()
  await student.text(lesson)
  await student.click('', 'button[title="查看推演步骤"]')
  await student.text('推演路线图')
  assert.equal(await student.js('document.querySelectorAll(".learn-plan-steps").length'), 1)
  const steps = await student.js('[...document.querySelectorAll(".learn-plan-steps li")].map(el => el.innerText.trim())')
  assert.equal(steps.length, 2)
  assert.ok(steps[0].includes('分析受力') && steps[1].includes('确定加速度'))
  assert.equal(await student.js('document.body.innerText.includes("重试原题")'), false)
  assert.equal(student.posts.filter(p => p === '/api/harness/sessions').length, 1)
  assert.equal(student.posts.filter(p => p.endsWith('/stream')).length, 2)
  assert.equal(state.openings.length, 2)
  for (const content of state.openings) {
    assert.ok(content.some(part => part.type === 'text' && part.text.includes(topic)))
    assert.ok(content.some(part => part.image_url?.url === JSON.parse(first.widget_json).image_data_url))
  }
  const [final] = sessions()
  assert.equal(sessions().length, 1)
  assert.equal(final.id, session.id)
  assert.equal(final.current_node_id, 'force')
  assert.deepEqual(JSON.parse(final.plan_json).nodes.map(n => n.id), ['force', 'motion'])
  assert.equal(turns().length, 2)
  assert.deepEqual(turns()[0], first)
  assert.equal(turns()[1].content_md, lesson)
  assert.equal(student.errors, 0)
  return {
    failedStatus: 503, modelRequests: state.openings.length, sessions: 1, turns: 2, routeMaps: 1,
    nodes: steps.length, originalTextAndImage: true, settingsLoadedOnDemand: true,
  }
}

const form = '#tw-create-quiz-form '
async function snapshot(page) {
  return page.js(`(() => {
    const root = document.querySelector('#tw-create-quiz-form')
    const text = label => root.querySelector('[aria-label="' + label + '"]').innerText.trim()
    return {
      inputs: [...root.querySelectorAll('input:not([type=hidden]),textarea')].map(el => el.value),
      subject: text('学科'), province: text('考区'), difficulty: text('难度'),
      version: root.querySelector('[aria-label="提示词版本"] [aria-checked=true]').innerText
    }
  })()`)
}

async function generate({ state, rows }, teacher) {
  await teacher.go('/teacher/studio')
  await teacher.click('AI 出题')
  await teacher.fill(form + 'input[placeholder^="留空"]', quiz.title)
  for (const [label, value] of [['学科', '物理'], ['考区', '广东'], ['难度', '3 级']]) {
    await teacher.click(label, form + 'button')
    await teacher.click(value, '[role=option]', true)
  }
  await teacher.click('v1', form + 'button')
  await teacher.fill('[aria-label="主题或材料正文"]', quiz.topic_text)
  await teacher.fill(form + 'input[max="20"]', '0')
  await teacher.fill(form + 'input[max="10"]', '2')
  await teacher.fill(form + 'input[placeholder^="例如：极值"]', quiz.knowledge_focus)
  const original = await snapshot(teacher)
  assert.equal(original.version, 'v1')
  const tasks = () => rows("SELECT status,payload_json FROM async_tasks WHERE task_type='generate_quiz' ORDER BY created_at")
  await teacher.click('开始生成')
  await teacher.text('恢复表单并确认重发')
  assert.ok(state.quizFailures > 0)
  assert.equal(tasks()[0].status, 'failed')
  assert.equal(rows('SELECT id FROM quizzes').length, 0)
  const payload = JSON.parse(tasks()[0].payload_json)
  for (const [key, value] of Object.entries(quiz)) assert.equal(payload[key], value, key)
  await teacher.reload()
  await teacher.click('恢复表单并确认重发')
  await teacher.text('已恢复上次失败任务的出题参数')
  assert.deepEqual(await snapshot(teacher), original)
  await pause(700)
  assert.equal(tasks().length, 1)
  assert.equal(teacher.posts.filter(p => p === '/api/quizzes/generate').length, 1)
  state.retryQuiz = true
  await teacher.click('确认并重新生成')
  await teacher.text('发布试卷')
  await teacher.click('隐藏答案与解析')
  await teacher.text('显示答案与解析')
  await teacher.click('', '[aria-label^="跳至第 2 题"]')
  await teacher.click('显示答案与解析')
  assert.deepEqual(tasks().map(t => t.status), ['failed', 'succeeded'])
  assert.deepEqual(JSON.parse(tasks()[1].payload_json), payload)
  assert.equal(rows("SELECT id FROM quizzes WHERE status='draft'").length, 1)
  assert.equal(rows('SELECT id FROM questions').length, 2)
  assert.equal(await teacher.js('Object.keys(sessionStorage).filter(k => k.startsWith("orrery.quiz_gen_recovery.")).length'), 0)
  assert.equal(state.quizSuccesses, 1)
  assert.equal(teacher.errors, 0)
  return { upstream503s: state.quizFailures, tasks: ['failed', 'succeeded'], restoredFields: Object.keys(quiz), drafts: 1, questions: 2 }
}

async function backToStudio({ rows }, teacher) {
  const [draft] = rows('SELECT id FROM quizzes')
  assert.equal(await teacher.js('location.search'), '?quiz=' + draft.id)
  await teacher.click('发布试卷')
  await teacher.text('撤回草稿')
  const before = teacher.routes.length
  await teacher.click('返回工坊')
  await teacher.text('AI 出题')
  await teacher.text('撤回')
  await pause(4200) // More than two 1.8 s task polling intervals.
  assert.equal(await teacher.js('location.pathname + location.search'), '/teacher/studio')
  assert.equal(teacher.routes.length - before, 1)
  await teacher.reload()
  await teacher.text('AI 出题')
  await teacher.text('撤回')
  assert.equal(await teacher.js('location.search'), '')
  assert.equal(rows("SELECT id FROM quizzes WHERE status='published'").length, 1)
  return { transitions: 1, observedMs: 4200, stableAfterReload: true }
}

async function resubmit({ rows, state }, student) {
  await student.go('/exams?subject=physics')
  await student.text(quiz.title)
  await student.click('开始作答')
  await student.text(stems[0])
  await student.click('标记存疑')
  await student.click('下一道未答', '.exam-checkpoints button', true)
  await student.text(stems[1])
  await student.click('下一道存疑', '.exam-checkpoints button', true)
  await student.text(stems[0])
  await student.click('取消存疑')
  for (let i = 0; i < 2; i++) {
    await student.text(stems[i])
    await student.fill('[aria-label="简答题答案"]', answers[i])
    if (i === 0) await student.click('下一题')
  }
  const submit = async () => {
    await student.click('交卷评分')
    await student.click('确认交卷')
  }
  await student.dropFirstSubmitResponse()
  await submit()
  await student.text('未能连接服务')
  assert.deepEqual(student.submitStatuses, [201])
  const saved = () => rows('SELECT id,attempt_id,grading_task_id FROM submissions')
  assert.equal(saved().length, 1)
  const [first] = saved()
  assert.ok(first.attempt_id && first.grading_task_id)
  await student.reload()
  await until('both answers restored', () => student.js('document.body.innerText.includes("已答 2/2")'))
  await submit()
  await student.text('测验复盘与错题归因')
  assert.equal(await student.js('location.pathname'), '/exams/review/' + first.id)
  await until('grading complete', () => rows("SELECT id FROM async_tasks WHERE task_type='grade_short' AND status='succeeded'").length)
  assert.deepEqual(student.submitStatuses, [201, 201])
  await student.call('Fetch.disable')
  assert.equal(student.attempts.length, 2)
  assert.deepEqual(student.attempts[0], student.attempts[1])
  assert.ok(student.attempts[1].attempt_id === first.attempt_id)
  assert.deepEqual(saved(), [first])
  assert.deepEqual(rows('SELECT student_answer FROM answers ORDER BY question_id').map(a => a.student_answer), answers)
  assert.deepEqual(rows("SELECT id FROM async_tasks WHERE task_type='grade_short'").map(t => t.id), [first.grading_task_id])
  assert.deepEqual(rows('SELECT wrong_count FROM wrong_questions').map(w => w.wrong_count), [1, 1])
  assert.equal(rows('SELECT total_score FROM submissions')[0].total_score, 4)
  assert.equal(state.grades, 2)
  return { statuses: student.submitStatuses, firstResponseDropped: true, sameAttempt: true, submissions: 1, answers: 2, gradingTasks: 1, mistakesPerQuestion: [1, 1] }
}

async function withdraw({ rows }, teacher, { page: student, token }) {
  const [{ id: quizId }] = rows('SELECT id FROM quizzes')
  const [{ id }] = rows('SELECT id FROM submissions')
  await teacher.click('撤回')
  await teacher.click('确认撤回')
  await teacher.text('试卷已撤回至草稿')
  assert.equal(rows("SELECT id FROM quizzes WHERE status='draft'").length, 1)
  await request('/api/quizzes/' + quizId, { token, status: 403 })
  assert.equal((await request('/api/quizzes', { token })).length, 0)
  const records = await request('/api/submissions/my', { token })
  assert.equal(records.length, 1)
  assert.equal(records[0].submission_id, id)
  const history = async () => {
    await student.go('/exams?subject=physics')
    await student.click('历史测验记录', 'button,[role=tab]', true)
    await student.fill('[aria-label="搜索历史测验"]', '不存在的题目')
    await student.text('0 份答卷')
    await student.click('清除筛选')
    await student.click(quiz.title, '[aria-label="全部历史测验记录"] button', true)
    await student.text('测验复盘与错题归因')
    assert.equal(await student.js('location.pathname'), '/exams/review/' + id)
  }
  await history()
  await student.text(stems[0])
  await student.text(answers[0])
  await teacher.click('历史答卷', 'button', true)
  await teacher.text('（已撤回）')
  await teacher.text(answers[0])
  await teacher.fill('[aria-label="复核分数"]', '4')
  await teacher.fill('textarea[placeholder^="补充点评"]', feedback)
  await teacher.click('保存并复核本卷第 2 题')
  await teacher.text(answers[1])
  await history()
  await student.text('教师复核与评分反馈')
  await student.text(feedback)
  const detail = await request('/api/submissions/' + id, { token })
  assert.equal(detail.total_score, 6)
  assert.equal(detail.answers[0].teacher_override_score, 4)
  assert.deepEqual(detail.answers.map(a => a.stem), stems)
  assert.equal(rows('SELECT id FROM submissions').length, 1)
  assert.equal(teacher.errors + student.errors, 0)
  return { studentQuizStatus: 403, historyEntries: records.length, initialScore: 4, reviewedScore: detail.total_score, feedbackVisible: true }
}

async function welcome({ browser, dist, rows }, guests) {
  const page = await browser.page()
  await page.go('/')
  await page.text('登录')
  await pause(1000)
  const canTry = await page.js('document.body.innerText.includes("免登录先体验")')
  assert.equal(canTry, guests)
  const scripts = [...page.scripts]
  const html = readFileSync(join(dist, 'index.html'), 'utf8')
  assert.equal(scripts.length, 1)
  assert.ok(html.includes(scripts[0]) && /\/index-.*\.js$/.test(scripts[0]))
  const bytes = readFileSync(join(dist, scripts[0]))
  const resources = await page.js(`document.fonts.ready.then(() => {
    const entries = performance.getEntriesByType('resource')
    const measure = pattern => {
      const files = entries.filter(e => pattern.test(new URL(e.name).pathname))
      return { count: files.length, encodedBytes: files.reduce((sum, e) => sum + e.encodedBodySize, 0) }
    }
    return {
      fonts: measure(/\\.(woff2?|ttf|otf)$/i), styles: measure(/\\.css$/i), scripts: measure(/^\\/assets\\/.*\\.js$/i),
      fcpMs: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0),
    }
  })`)
  assert.ok(resources.scripts.encodedBytes > 0 && resources.styles.encodedBytes > 0)
  const result = { guest: guests, coldScripts: scripts, rawBytes: bytes.length, gzipBytes: gzipSync(bytes).length, resources }
  assert.equal(page.errors, 0)
  if (!guests) {
    await request('/api/auth/guest', { body: {}, status: 403 })
    assert.equal(rows('SELECT id FROM users').length, 0)
    return { ...result, guestStatus: 403 }
  }
  await page.click('免登录先体验')
  await until('guest classroom', () => page.js('location.pathname === "/learn" && !!document.querySelector("[aria-label=学习问题]")'))
  assert.ok([...page.scripts].some(p => /\/App-/.test(p)))
  assert.equal(page.posts.filter(p => p === '/api/auth/guest').length, 1)
  assert.equal(rows("SELECT id FROM users WHERE id LIKE 'guest_%' AND role='student'").length, 1)
  assert.equal(page.errors, 0)
  return { ...result, guestAccounts: 1, workspaceLoadedAfterLogin: true }
}

async function sciencePlate(page) {
  await page.text('行星公转')
  const from = page.posts.length
  await page.fill('[aria-label="学习问题"]', '保留这个问题。')
  await page.js('document.querySelector(".plate-scale input").focus()')
  for (const type of ['keyDown', 'keyUp']) {
    await page.call('Input.dispatchKeyEvent', { type, key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
  }
  await page.text('周期约 1033 天')
  await page.click('数学', '.learn-bar-left [role=tab]')
  await page.text('5 片花瓣')
  await page.click('化学', '.learn-bar-left [role=tab]')
  await page.text('键角 109.5°')
  await page.click('物理', '.learn-bar-left [role=tab]')
  await page.text('周期约 1033 天')
  await page.click('用读数提问')
  const prompt = await page.js('document.querySelector("[aria-label=学习问题]").value')
  assert.ok(prompt.startsWith('保留这个问题。\n'))
  assert.ok(prompt.includes('2.00 个天文单位，公转周期约 1033 天'))
  assert.ok(!page.posts.slice(from).includes('/api/harness/sessions'))
  await page.click('还原插图参数')
  await page.text('周期约 365 天')
  assert.equal(page.errors, 0)
  return { independentScales: 3, draftPreserved: true, automaticSubmission: false }
}

async function atlas(page) {
  await page.text('斜抛运动')
  assert.equal(await page.js('document.documentElement.dataset.theme'), 'night-lamp')
  await page.fill('[aria-label="学习问题"]', '为什么高度不一样？')
  await page.click('互动实验', '.atlas-filter button')
  assert.equal(await page.js('document.querySelectorAll(".atlas-cell").length'), 3)
  await page.click('斜抛运动', '.atlas-cell', true)
  await page.click('30°', '.orrery-specimen__preset', true)
  await page.click('记录读数')
  await page.click('60°', '.orrery-specimen__preset', true)
  await page.text('两组读数会一起带入问题')
  await page.click('追加到问题')
  await until('compare readings in draft', () => page.js('document.querySelector("[aria-label=学习问题]").value.includes("60°")'))
  const prompt = await page.js('document.querySelector("[aria-label=学习问题]").value')
  assert.ok(prompt.startsWith('为什么高度不一样？'))
  assert.equal(prompt.match(/34\.6 m/g)?.length, 2)
  assert.equal(page.posts.filter(p => p === '/api/harness/sessions').length, 0)
  await page.click('斜抛运动', '.atlas-cell', true)
  await page.click('重置', '.lab-clear')
  await page.text('45°，射程 40.0 m')
  await page.click('关闭窗口')
  await page.click('自习工具', '.atlas-filter button')
  await page.text('错题重做')
  await page.click('学习笔记', '.atlas-cell', true)
  await page.text('新建笔记')
  await page.js('history.back()')
  await page.text('已恢复未发送的问题')
  assert.equal(await page.js('document.querySelector("[aria-label=学习问题]").value'), prompt)
  await page.click('清空草稿')
  await until('draft cleared', () => page.js('document.querySelector("[aria-label=学习问题]").value === ""'))
  assert.equal(page.errors, 0)
  return { savedDraft: true, readings: 2, automaticRequests: 0 }
}

async function followUp({ rows }, teacher, student) {
  await student.go('/learn')
  await student.click('继续学习', '.atlas-resume', true)
  await student.text(lesson)
  const count = () => rows("SELECT id FROM async_tasks WHERE task_type='generate_quiz'").length
  const before = count()
  await teacher.go('/teacher')
  await teacher.click('针对' + quiz.knowledge_focus + '出题', '.drill-link')
  await teacher.text('AI 自动出题')
  const draft = await snapshot(teacher)
  assert.ok(draft.subject.includes('物理'))
  assert.ok(draft.inputs.includes(quiz.knowledge_focus))
  assert.ok(draft.inputs.some(value => value.includes('巩固练习') && value.includes(quiz.knowledge_focus)))
  await teacher.click('取消', 'button')
  assert.equal(count(), before)
  assert.equal(teacher.errors + student.errors, 0)
  return { resumed: true, subject: quiz.subject, newTasks: 0 }
}

async function gallery(page) {
  await page.go('/explore')
  const count = () => page.js('document.querySelectorAll(\'button[aria-label^="打开实验："]\').length')
  await until('six featured experiments', async () => (await count()) === 6, 25000)
  await page.click('物理', 'button,[role=tab]')
  await until('two physics experiments', async () => (await count()) === 2)
  await page.text('斜面滑块')
  assert.equal(page.errors, 0)
  return { experiments: 6, physics: 2 }
}

async function folio({ page, token }) {
  await page.go('/learn')
  await page.click('最近课堂')
  await page.fill('[aria-label="搜索最近课堂"]', '未出现的主题')
  await page.click('清除搜索')
  await page.click('', '.orrery-session-row')
  await page.text(lesson)
  await page.click('打开最近学习记录')
  await page.fill('[aria-label="搜索最近课堂"]', '物理')
  await page.text('1 / 1')
  await page.go('/subjects/physics')
  await page.click('换成我的题目')
  const input = '#lab-question textarea'
  await page.fill(input, '请保留我原有的条件。')
  const count = page.posts.length
  await page.click('', '#lab-question button.link.text-caption')
  const value = await page.js("document.querySelector('#lab-question textarea').value")
  assert.ok(value.startsWith('请保留我原有的条件。\n') && value.length > 20)
  assert.equal(page.posts.length, count)
  const body = { title: '牛顿力学实验讲义', subject: 'physics', province_code: 'GD', grade_hint: '高一',
    content_text: ['第一章 受力分析','第二章 匀加速运动'].map(t=>t+'\n'+'先选择研究对象，再根据初始条件，求不同时间小车所处的位置与速度。'.repeat(18)).join('\n\n') }
  await request('/api/textbooks/import-text', {token, body, status:201})
  await page.go('/textbooks')
  await page.text(body.title)
  await page.fill('[aria-label="搜索书架"]','找不到的课本')
  await page.click('清除筛选')
  await page.click(body.title, '.shelf-cover', true)
  await page.fill('[aria-label="搜索章节"]', '没有匹配项')
  await page.click('清除搜索')
  await page.click('', '.gpt-chapter-btn')
  await page.go('/knowledge')
  await page.fill('[aria-label="搜索考纲章节"]', '找不到的章节')
  await page.click('清除筛选')
  await page.go('/provinces')
  await page.fill('[aria-label="搜索考区"]', '不存在的考区')
  await page.click('清除搜索和筛选')
  await page.text('考情档案 · 1')
  assert.equal(page.errors,0)
  return { examplePrefilled:true, automaticRequests:0, textbookOpened:true, clearedSearches:4 }
}

async function welcomeDesign({ browser }) {
  const page = await browser.page()
  await page.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.go('/')
  await page.click('切换到深色模式')
  await until('saved theme', () => page.js("localStorage.getItem('study.theme') === 'night-lamp'"))
  await page.reload()
  await page.text('开始使用')
  assert.equal(await page.js('document.documentElement.dataset.theme'), 'night-lamp')
  assert.equal(await page.js('document.documentElement.scrollWidth <= innerWidth'), true)
  await page.click('数学', '.edition-subject', true)
  await page.click('a = 0（无极值）')
  await page.text('并非极值点')
  await page.click('物理', '#welcome-tab-physics', true)
  await page.click('60°（互余同距）')
  await page.text('射程同为 34.6 m')
  await page.click('化学', '#welcome-tab-chemistry', true)
  await page.click('20 MPa（原平衡）')
  await page.text('平衡不发生移动')
  await page.click('关闭窗口')
  await page.click('开始使用')
  await page.text('选择身份和省份')
  assert.equal(page.errors, 0)
  return { width: 390, themePersisted: true, interactiveSubjects: 3, registrationOpened: true }
}

// A tool may call process.exit(0) during startup. Never report an incomplete run as green.
function incompleteRun(code) {
  console.error('INCOMPLETE', JSON.stringify({ passed, failed, code }))
  if (code === 0) process.exitCode = 1
}
process.once('exit', incompleteRun)
await runSuite(async fixture => {
  await check('welcomeOff', () => welcome(fixture, false))
  await check('welcomeDesign', () => welcomeDesign(fixture))
  const student = await login(fixture.browser, 'student')
  await check('sciencePlate', () => sciencePlate(student.page))
  await check('atlas', () => atlas(student.page))
  await check('opening', () => opening(fixture, student.page))
  const instructor = await login(fixture.browser, 'teacher')
  const { page: teacher } = instructor
  if (await check('quizRecovery', () => generate(fixture, teacher)) &&
      await check('returnToStudio', () => backToStudio(fixture, teacher)) &&
      await check('resubmit', () => resubmit(fixture, student.page))) {
    if (await check('withdrawAndReview', () => withdraw(fixture, teacher, student))) {
      await check('followUp', () => followUp(fixture, teacher, student.page))
    }
  } else console.error('SKIP remaining dependent quiz checks')
  await check('gallery', () => gallery(student.page))
  await check('folio', () => folio(student))
  await runIntegration(fixture, check, login, instructor, student)
  await fixture.startApi(true)
  await check('welcomeOn', () => welcome(fixture, true))
})
console.log('Summary', JSON.stringify({ passed, failed }))
process.off('exit', incompleteRun)
if (passed !== 21 || failed !== 0) process.exitCode = 1
