import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { until } from './chrome.mjs'
import { lesson, questions, request } from './fixture.mjs'

const original = {
  q_type: 'mcq', answer: 'A', knowledge_point: '惯性与匀速运动',
  stem: '一辆小车水平向右匀速运动。' + '忽略空气阻力，轨道光滑，每隔一秒记录一次位置。'.repeat(10) +
    '只考虑水平方向，撤去所有外力后，小车接下来如何运动？',
  options: ['保持原速度向右运动', '立即停在撤力位置', '逐渐向左加速', '向右减速直到停下'],
  explanation: '合外力为零时，速度保持不变。', max_score: 5,
}
const editedStem = '小车已静止且合力为零，它会怎样运动？'
const publish = (teacher, title, items) => request('/api/quizzes', {
  token: teacher.token, status: 201, body: { title, subject: 'physics', questions: items, status: 'published' },
})
const submit = async page => {
  await page.click('交卷评分')
  await page.click('确认交卷')
}

async function versionConflict({ rows }, teacher, { page, token }) {
  const { id } = await publish(teacher, '发布版本验证卷', [original])
  const read = () => request('/api/quizzes/' + id, { token })
  const old = await read()
  assert.ok(old.quiz_version && !('answer' in old.questions[0]))
  const from = page.submitResponses.length
  await page.go('/exams/take/' + id)
  await page.click(original.options[0], 'button.practice-choice', true)
  await page.click('标记存疑')
  const editor = teacher.page
  await editor.go('/teacher/studio?quiz=' + id)
  await editor.text('正在作答的学生需打开新版重新作答')
  await editor.click('编辑', '[title="编辑题目"]')
  await editor.text('正在作答的学生将无法提交旧卷')
  await editor.fill('textarea[placeholder^="输入题干"]', editedStem)
  await editor.click('B', '[aria-label="正确答案"] [role=radio]')
  await editor.click('保存题目')
  await editor.text('题目已保存')
  const latest = await read()
  assert.notEqual(latest.quiz_version, old.quiz_version)
  assert.equal(latest.questions[0].stem, editedStem)
  assert.equal((await request('/api/quizzes/' + id, { token: teacher.token })).questions[0].answer, 'B')
  await submit(page)
  await page.text('试卷已更新，答案已保留')
  assert.deepEqual(page.submitResponses.slice(from), [412])
  const attempt = page.attempts.at(-1)
  assert.equal(attempt.quiz_version, old.quiz_version)
  assert.equal(attempt.answers[0].student_answer, 'A')
  assert.equal(rows('SELECT id FROM submissions WHERE quiz_id=?', id).length, 0)
  await page.reload()
  await page.text('试卷已更新，答案已保留')
  await page.text('作答草稿（只读）')
  const draft = () => page.js('document.querySelector("[aria-label=只读作答草稿]")?.innerText')
  assert.ok((await draft()).includes(original.stem) && (await draft()).includes('存疑'))
  assert.equal(await page.js('document.querySelector(".exam-draft-answer div").innerText'), 'A')
  await page.click('查看变化')
  await page.text(editedStem)
  await page.click('返回草稿')
  assert.ok((await draft()).includes(original.stem))
  await page.click('开始新版作答')
  await page.text('已答 0/1')
  assert.equal(await page.js('document.querySelectorAll(".practice-choice.picked").length'), 0)
  await page.click(original.options[1], 'button.practice-choice', true)
  await submit(page)
  await page.text('测验复盘与错题归因')
  assert.deepEqual(page.submitResponses.slice(from), [412, 201])
  assert.notEqual(page.attempts.at(-1).attempt_id, attempt.attempt_id)
  assert.equal(page.attempts.at(-1).quiz_version, latest.quiz_version)
  assert.deepEqual(rows('SELECT total_score FROM submissions WHERE quiz_id=?', id).map(r => r.total_score), [5])
  assert.equal(editor.errors + page.errors, 0)
  return { statuses: [412, 201], restoredChoiceAndFlag: true, newDraftEmpty: true, submissions: 1, score: 5 }
}

async function reviewSnapshots({ rows }, teacher, { page, token }) {
  const { id } = await publish(teacher, '复盘快照验证卷', [original])
  await page.go('/exams/take/' + id)
  await page.click(original.options[1], 'button.practice-choice', true)
  await submit(page)
  await page.text('测验复盘与错题归因')
  const [{ id: submissionId }] = rows('SELECT id FROM submissions WHERE quiz_id=?', id)
  const [{ question_id }] = rows('SELECT question_id FROM answers WHERE submission_id=?', submissionId)
  const path = '/api/quizzes/' + id
  await request(path + '/withdraw', { token: teacher.token, body: {} })
  await request(path + '/questions/' + question_id, { token: teacher.token, method: 'PUT', body: {
    stem: editedStem, options: ['新版甲', '新版乙', '新版丙', '新版丁'], answer: 'B',
    knowledge_point: '新版考点', explanation: '新版解析',
  } })
  await request(path, { token, status: 403 })
  await page.reload()
  await page.text(original.stem)
  const verify = async (button, expected) => {
    const count = page.lessonRequests.length
    await page.click(button)
    await until('review classroom', () => page.js('/^\\/learn\\/\\d+$/.test(location.pathname)'))
    await page.text(lesson)
    assert.equal(page.lessonRequests.length, count + 1)
    const { topic, subject } = page.lessonRequests.at(-1)
    assert.equal(subject, 'physics')
    const lines = topic.split('\n')
    for (const line of ['题干：' + original.stem, '考点：' + original.knowledge_point,
      ...original.options.map((option, i) => 'ABCD'[i] + '. ' + option), '参考答案：A', ...expected]) {
      assert.ok(lines.includes(line), 'missing original field ' + line.slice(0, 6))
    }
    assert.ok(topic.includes(original.explanation) && !topic.includes('新版') && !topic.includes(editedStem))
    const session = await page.js('Number(location.pathname.split("/").pop())')
    const turns = rows("SELECT content_md FROM learning_turns WHERE session_id=? AND role='user'", session)
    assert.equal(turns.length, 1)
    assert.ok(turns[0].content_md === topic, 'classroom did not store the complete review')
  }
  await verify('带本题去讲堂追问', ['我的作答：B', '得分：0/5'])
  await page.go('/me/review?kind=wrong')
  await page.click(original.knowledge_point, '.wrong-index-row__body', true)
  await page.text(original.stem)
  await page.click(original.options[2], 'button.practice-choice', true)
  await verify('带着这道错题追问', ['上次错答：B', '我这次重做的答案：C'])
  assert.equal(page.errors, 0)
  return { withdrawn: true, stemChars: original.stem.length, classrooms: 2, optionsEach: 4, original: 'B', redo: 'C', correct: 'A' }
}

async function pendingGrades(fixture, teacher, { page, token }) {
  const { state, startWorker, stopWorker, rows } = fixture
  const { id } = await publish(teacher, '待批统计验证卷', questions)
  const paper = await request('/api/quizzes/' + id, { token })
  const override = (answerId, override_score) => request('/api/answers/' + answerId + '/override', {
    token: teacher.token, method: 'PUT', body: { override_score },
  })
  const checkStats = async (pending, failed, average) => {
    const student = await request('/api/stats/student', { token })
    const staff = await request('/api/stats/teacher', { token: teacher.token })
    const summary = staff.quiz_summaries.find(s => s.quiz_id === id)
    const graded = Number(average !== null)
    for (const stats of [student, staff, summary]) {
      assert.deepEqual([stats.total_submissions, stats.graded_submissions, stats.pending_submissions, stats.failed_submissions],
        [1, graded, pending, failed])
    }
    assert.equal(student.average_accuracy_pct, average)
    assert.equal(summary.avg_accuracy_pct, average)
    assert.equal(student.score_trend.length, graded)
    assert.equal(student.graded_questions, 1 + graded)
    assert.equal(staff.graded_questions, 1 + graded)
    assert.equal(staff.pending_short_review_count, 1 - graded)
    assert.deepEqual(staff.high_error_knowledge_points.map(k => [k.total, k.wrong]), [[1 + graded, Number(average === 50)]])
    assert.deepEqual(student.knowledge_radar.map(k => [k.total_questions, k.mastery_rate]), [[1 + graded, average ?? 100]])
    if (!graded) {
      assert.equal(student.total_wrong_questions, 0)
      assert.deepEqual(student.weak_knowledge_points, [])
    }
  }
  await stopWorker()
  let submission
  try {
    submission = await request('/api/quizzes/' + id + '/submit', { token, status: 201, body: {
      quiz_version: paper.quiz_version,
      answers: paper.questions.map(q => ({ question_id: q.id, student_answer: '列式求解，代入数据。' })),
    } })
    await override(submission.answers[0].answer_id, 5)
    await checkStats(1, 0, null)
    await page.go('/exams/review/' + submission.submission_id)
    await page.text('简答题待批改，最终成绩待定')
    await page.text('查看未批题（1）')
    await teacher.page.go('/teacher')
    await teacher.page.text('1 道简答题未评分')
    await teacher.page.text('暂无已出分答卷')
  } finally {
    state.failGrade = true
    try {
      await startWorker()
      if (submission) await until('grading failure recorded', () =>
        rows('SELECT status FROM submissions WHERE id=?', submission.submission_id)[0].status === 'grading_failed')
    } finally {
      state.failGrade = false
    }
  }
  assert.ok(state.gradeFailures > 0)
  await checkStats(0, 1, null)
  await page.reload()
  await page.text('自动批改失败，已保留作答')
  await page.text('查看未批题（1）')
  const second = submission.answers[1].answer_id
  for (const score of [0, 0, 5]) {
    await override(second, score)
    await checkStats(0, 0, score === 0 ? 50 : 100)
  }
  await page.reload()
  await page.text('无失分错题')
  assert.equal(teacher.page.errors + page.errors, 0)
  return { pendingMean: null, failedMean: null, gradedSamplesBeforeReview: 1, wrongBeforeReview: 0, reviewedMeans: [50, 50, 100] }
}

async function splitOutage({ state, rows }, page) {
  const topic = '请分析原图中小车的水平受力。'
  const row = { index: 1, subject: 'math', title: '函数求导', question_md: '函数的图像在极值点处一定有水平切线吗？', formulas: [] }
  const fault = state.split = { row, failures: 0 }
  const start = page.lessonRequests.length
  const before = rows('SELECT COUNT(*) AS n FROM learning_sessions')[0].n
  const picture = () => page.js('document.querySelector("img[alt=已粘贴的题目截图]")?.src')
  const checkEditor = async (image, subject) => {
    assert.equal(await page.js('document.querySelector("[aria-label=学习问题]").value'), topic)
    assert.ok(await picture() === image, 'editor image changed')
    assert.equal(await page.js('document.querySelector(".learn-bar-left [aria-selected=true]").innerText.trim()'), subject)
  }
  try {
    await page.go('/learn')
    await page.fill('[aria-label=学习问题]', topic)
    await page.attachPng()
    await page.text('已附上题目图片')
    const image = await picture()
    assert.ok(image.startsWith('data:image/'))
    await page.attachPng('.pdf,image/*')
    await page.click('函数求导', '.learn-ocr-item', true)
    await page.text('打开失败 · 合成开课故障')
    await checkEditor(image, '物理')
    await page.click('化学', '.learn-bar-left [role=tab]')
    await page.click('先试一题')
    await page.click('重试这道题')
    await until('two split 503s', () => fault.failures === 2)
    await page.text('打开失败 · 合成开课故障')
    await checkEditor(image, '化学')
    fault.hold = true
    await page.click('重试这道题')
    await page.click('取消', '.learn-row-status button')
    await until('split request cancelled', () => fault.cancelled)
    await page.click('物理', '.learn-bar-left [role=tab]')
    await page.click('先试一题')
    await checkEditor(image, '物理')
    const attempts = page.lessonRequests.slice(start)
    assert.equal(attempts.length, 3)
    for (const request of attempts) {
      assert.deepEqual(Object.keys(request).sort(), ['defer_run', 'mode', 'skip_probe', 'subject', 'topic', 'use_personal_vault'])
      assert.deepEqual(request, { topic: row.question_md, subject: 'math', mode: 'teach', skip_probe: true,
        defer_run: true, use_personal_vault: false })
    }
    assert.equal(rows('SELECT COUNT(*) AS n FROM learning_sessions')[0].n, before)
    fault.allowOriginal = true
    await page.click('开始推演')
    await page.text(lesson)
    assert.equal(page.lessonRequests.length, start + 4)
    const sent = page.lessonRequests.at(-1)
    assert.equal(sent.topic, topic)
    assert.equal(sent.subject, 'physics')
    assert.ok(sent.image_data_url === image, 'original image missing from final request')
    assert.equal(rows('SELECT COUNT(*) AS n FROM learning_sessions')[0].n, before + 1)
    assert.equal(page.errors, 0)
    return { split503s: fault.failures, cancelled: 1, unrelatedImages: 0, originalSentIntact: true }
  } finally {
    delete state.split
  }
}

async function stopAfterProbe({ state, rows }, page) {
  await page.go('/learn?subject=physics')
  await page.fill('[aria-label=学习问题]', '先考查我对合力与加速度方向的理解。')
  await page.click('先试一题')
  await page.click('开始推演')
  await page.click('水平向右', 'button.learn-opt', true)
  const session = await page.js('Number(location.pathname.split("/").pop())')
  const turns = () => rows('SELECT role,widget_json FROM learning_turns WHERE session_id=? ORDER BY id', session)
  const trace = state.slowLesson = { completed: false }
  try {
    await page.click('提交并继续')
    await until('first lesson streaming after probe', () => trace.started)
    assert.ok(!trace.closed, 'upstream already closed before stop')
    await page.click('停止生成')
    await page.text('已停止当前推演')
    await until('slow upstream closed', () => trace.closed, 8000)
    await pause(700)
    const history = turns()
    const saved = rows('SELECT phase,plan_json FROM learning_sessions WHERE id=?', session)[0]
    const result = {
      upstreamCancelled: !trace.completed, turns: history.length, phase: saved.phase,
      answerPreserved: JSON.parse(history[1].widget_json).answered?.choice_id === 'a' && history[2]?.role === 'user',
      nodes: JSON.parse(saved.plan_json).nodes?.length || 0,
    }
    assert.deepEqual(result, { upstreamCancelled: true, turns: 3, phase: 'probing', answerPreserved: true, nodes: 0 })
    assert.equal(page.errors, 0)
    return { ...result, modelStreamMs: trace.closed - trace.started }
  } finally {
    delete state.slowLesson
  }
}

async function repeatedLab(teacher, { page, token }) {
  const room = await request('/api/classrooms', { token: teacher.token, status: 201,
    body: { name: '合成实验班', subject: 'physics' } })
  await request('/api/classrooms/join', { token, body: { invite_code: room.invite_code } })
  const gallery = await request('/api/shares/gallery', { token })
  const { slug } = gallery.items.find(item => item.subject === 'physics')
  const base = '/api/classrooms/' + room.id
  const fork = '/api/shares/' + slug + '/fork'
  const assign = title => request(base + '/assignments', {
    token: teacher.token, status: 201, body: { title, share_slug: slug },
  })
  const progress = async () => {
    const { assignments } = await request(base + '/heatmap', { token: teacher.token })
    return assignments.sort((a, b) => a.id - b.id).map(a => [a.ever_forked_students, a.forked_students,
      a.interacted_students, a.observed_students, a.transfer_passed_students])
  }
  const unseen = [1, 0, 0, 0, 0], opened = [1, 1, 0, 0, 0]
  await request(fork, { token, status: 201, body: {} })
  const first = await assign('第一次实验任务')
  assert.deepEqual(await progress(), [unseen])
  await request(fork, { token, status: 403, body: { assignment_id: first.id, classroom_id: room.id + 1 } })
  await page.go('/me/classes')
  await page.text('曾复刻此实验 · 本次未打开')
  await page.click('打开实验', 'article button')
  const resumed = await until('first assignment classroom', () => page.js('location.pathname.match(/^\\/learn\\/\\d+$/)?.[0]'))
  assert.deepEqual(await progress(), [opened])
  await assign('第二次实验任务')
  assert.deepEqual(await progress(), [opened, unseen])
  await page.go('/me/classes')
  await page.text('第二次实验任务')
  const labels = await page.js('Array.from(document.querySelectorAll("article")).map(a => a.innerText)')
  assert.ok(labels.some(text => text.includes('第一次实验任务') && text.includes('本次已打开') && text.includes('继续实验')))
  assert.ok(labels.some(text => text.includes('第二次实验任务') && text.includes('本次未打开') && text.includes('打开实验')))
  await teacher.page.go('/teacher/classes')
  await teacher.page.text('第二次实验任务')
  for (const [title, count] of [['第一次实验任务', 1], ['第二次实验任务', 0]]) {
    const text = await teacher.page.js('document.querySelector(' + JSON.stringify('[aria-label="撤回实验 ' + title + '"]') +
      ')?.parentElement.parentElement.parentElement.innerText.replace(/\\s/g,"")')
    assert.ok(text?.includes('本次已打开' + count + '/1人') && text.includes('已提交观察0人') && text.includes('迁移通过0人'),
      'teacher progress for ' + title)
  }
  await page.click('继续实验', 'article button')
  await until('resume the first copy', () => page.js('location.pathname === ' + JSON.stringify(resumed)))
  assert.equal(page.posts.filter(p => p === fork).length, 1)
  assert.deepEqual(await progress(), [opened, unseen])
  assert.equal(teacher.page.errors + page.errors, 0)
  return { priorCopy: true, wrongClass: 403, opened: [1, 0], observed: [0, 0], transferPassed: [0, 0], resumed: true }
}

async function studioPaging({ page, token }) {
  const expected = []
  for (let i = 1; i <= 41; i++) {
    const title = '分页验收卷' + String(i).padStart(2, '0')
    const { id } = await request('/api/quizzes', { token, status: 201, body: { title, subject: 'physics' } })
    expected.unshift(id)
  }
  await page.go('/teacher/studio')
  const visible = () => page.js('Array.from(document.querySelectorAll("button[data-paper]"), b => Number(b.dataset.paper))')
  const turn = async n => {
    await page.text('第 ' + n + ' / 3 页 · 共 41 份')
    const ids = await visible()
    assert.deepEqual(ids, expected.slice((n - 1) * 20, n * 20))
    assert.equal(page.studioSearches.at(-1).get('page'), String(n))
    return ids
  }
  await turn(1)
  const input = '[aria-label="筛选试卷标题"]'
  await page.fill(input, '分页验收卷01')
  await page.text('匹配 1 份试卷')
  assert.deepEqual(await visible(), expected.slice(-1))
  assert.equal(page.studioSearches.at(-1).get('q'), '分页验收卷01')
  await page.click('清除筛选')
  await page.fill(input, '分页验收卷')
  await page.text('匹配 41 份试卷')
  await turn(1)
  await page.click('下一页')
  const second = await turn(2)
  const button = 'button[data-paper="' + second[12] + '"]'
  await page.click('', button)
  await page.click('返回工坊')
  await turn(2)
  assert.equal(await page.js('document.querySelector("[aria-label=筛选试卷标题]").value'), '分页验收卷')
  await until('same paper focused and visible', () => page.js(`(() => {
    const el = document.querySelector(${JSON.stringify(button)})
    const r = el.getBoundingClientRect()
    return el === document.activeElement && r.top >= 0 && r.bottom <= innerHeight
  })()`))
  await page.click('下一页')
  await turn(3)
  await page.click('上一页')
  await turn(2)
  assert.equal(page.errors, 0)
  return { pages: [20, 20, 1], distinct: 41, crossPageMatches: 1, restoredPage: 2, restoredFocus: true }
}

async function narrowWorkspace(teacher, student) {
  const views = []
  for (const [page, path, ready, control] of [
    [student, '/learn', '今天想弄懂什么', '[aria-label=学习问题]'],
    [student, '/exams', '历史测验记录', '.exam-library [role=tab]'],
    [teacher, '/teacher/studio', 'AI 出题', '[aria-label=筛选试卷标题]'],
  ]) {
    try {
      await page.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
      await page.go(path)
      await page.text(ready)
      await page.js('document.fonts.ready.then(() => true)')
      const measurement = await page.js(`(() => {
        const el = [...document.querySelectorAll(${JSON.stringify(control)})].find(e => e.getClientRects().length)
        const r = el?.getBoundingClientRect()
        return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
          controlFits: !!r && r.left >= -1 && r.right <= innerWidth + 1 }
      })()`)
      views.push({ path, ...measurement })
    } finally {
      await page.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    }
  }
  assert.ok(views.every(v => v.width === 390 && v.scrollWidth <= 390 && v.controlFits), JSON.stringify(views))
  return views
}

export async function runIntegration(fixture, check, login, teacher, student) {
  fixture.state.retryLesson = true
  await check('versionConflict', () => versionConflict(fixture, teacher, student))
  await check('reviewSnapshots', () => reviewSnapshots(fixture, teacher, student))
  const assessor = await login(fixture.browser, 'teacher', '_stats')
  const learner = await login(fixture.browser, 'student', '_stats')
  await check('pendingGrades', () => pendingGrades(fixture, assessor, learner))
  await check('splitOutage', () => splitOutage(fixture, student.page))
  await check('repeatedLab', () => repeatedLab(teacher, student))
  await check('stopAfterProbe', () => stopAfterProbe(fixture, student.page))
  await check('studioPaging', async () => studioPaging(await login(fixture.browser, 'teacher', '_pages')))
  await check('narrowWorkspace', () => narrowWorkspace(teacher.page, student.page))
}
