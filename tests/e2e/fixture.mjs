import { randomBytes } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { openChrome, until } from './chrome.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const apiUrl = 'http://127.0.0.1:18527'
const frontend = join(root, 'frontend')
export const lesson = '先画出受力图，再判断合力的方向。'
export const quiz = {
  title: '合成力学练习', subject: 'physics', province_code: 'GD',
  topic_text: '请围绕匀加速直线运动出题，分别考查速度与位移的计算。',
  knowledge_focus: '速度与位移', difficulty: 3, mcq_count: 0, short_count: 2, prompt_version: 'v1',
}
export const stems = [
  '小车从静止开始做匀加速直线运动，每秒速度增加两米每秒，求三秒末的速度。',
  '小车从静止开始做匀加速直线运动，每秒速度增加两米每秒，求前三秒内的位移。',
]
const plan = {
  lesson_md: lesson,
  plan: { nodes: [{ id: 'force', title: '分析受力' }, { id: 'motion', title: '确定加速度' }] },
  check_card: { question: '合力方向与加速度方向一致吗？', options: ['一致', '不一致'], correct_id: 'a' },
}
export const questions = stems.map((stem, i) => ({
  q_type: 'short', stem, max_score: 5, knowledge_point: quiz.knowledge_focus, difficulty: 3,
  rubric: [{ step: '写出公式', points: 2 }, { step: '代入求解', points: 3 }],
  answer: i ? '9 米' : '6 米每秒', explanation: i ? '位移为加速度乘时间平方的一半。' : '速度为加速度乘时间。',
}))

const probe = {
  intro_md: '先判断小车的运动。',
  probe: { question: '合力向右时加速度指向哪里？', correct_id: 'a',
    options: [{ id: 'a', label: '水平向右' }, { id: 'b', label: '水平向左' }, { id: 'c', label: '竖直向下' }] },
}

// Hold the first lesson after a diagnostic answer open. A lost cancel signal
// yields a valid late lesson, so we can detect both wasted work and late writes.
function slowLesson(res, trace) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const chunk = content => res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + '\n\n')
  chunk('{')
  trace.started = Date.now()
  const heartbeat = setInterval(() => chunk(' '), 100)
  const finish = setTimeout(() => {
    trace.completed = true
    chunk(JSON.stringify(plan).slice(1))
    res.end('data: [DONE]\n\n')
  }, 4000)
  res.on('close', () => {
    clearInterval(heartbeat)
    clearTimeout(finish)
    trace.closed = Date.now()
  })
}

function fakeModel(state) {
  return createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') return res.writeHead(404).end()
    let body = ''
    for await (const chunk of req.setEncoding('utf8')) body += chunk
    const { messages, stream, model } = JSON.parse(body)
    const reply = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    const fail = () => reply(503, { error: { message: 'Synthetic outage', type: 'server_error' } })
    if (model !== 'synthetic') return fail()
    if (stream) {
      state.openings.push(messages.at(-1).content)
      if (state.slowLesson) return slowLesson(res, state.slowLesson)
      if (!state.retryLesson) return fail()
      await pause(300) // Double click while generation is in flight.
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const delta = { content: JSON.stringify(body.includes('intro_md') ? probe : plan) }
      res.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta }] }) + '\n\ndata: [DONE]\n\n')
      return
    }
    const grading = body.includes('total_score')
    if (grading && state.failGrade) {
      state.gradeFailures++
      return fail()
    }
    if (grading) state.grades++
    else if (!state.retryQuiz) {
      state.quizFailures++
      return fail()
    } else state.quizSuccesses++
    const result = grading ? { total_score: 2, feedback: '已列出公式，需补全代入步骤。' } : { questions }
    reply(200, { choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(result) } }] })
  })
}

// Only intercept the split-paper case. All other API calls use the real server.
function splitFaults(state) {
  return {
    name: 'synthetic-split-outage',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const fault = state.split
        if (!fault || req.method !== 'POST') return next()
        const json = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
        if (req.url === '/api/harness/ocr-exam') {
          req.resume()
          return json(200, { questions: [fault.row], engine: 'synthetic' })
        }
        if (req.url !== '/api/harness/sessions' || fault.allowOriginal) return next()
        req.resume()
        if (fault.hold) {
          res.on('close', () => { fault.cancelled = true })
          return
        }
        fault.failures++
        json(503, { detail: '合成开课故障' })
      })
    },
  }
}

async function listen(server, port) {
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
}

export async function request(path, { token, body, status = 200, method = body ? 'POST' : 'GET' } = {}) {
  const response = await fetch(apiUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(5000),
  })
  if (response.status !== status) throw new Error(path + ' expected ' + status + ', got ' + response.status)
  return response.json()
}

export async function runSuite(test) {
  const python = process.argv[2] || 'python'
  const chrome = process.argv[3] || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(path => path && existsSync(path))
  if (!chrome || !existsSync(chrome)) throw new Error('Supply the local Chromium path as argument 2.')
  const temp = mkdtempSync(join(tmpdir(), 'zhixu-e2e-'))
  const env = { TMP: temp, TEMP: temp, HOME: temp, USERPROFILE: temp, AUTH_SECRET_KEY: randomBytes(32).toString('hex') }
  for (const key of ['SystemRoot', 'WINDIR', 'COMSPEC', 'PATH', 'PATHEXT', 'LANG', 'SystemDrive']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  const state = { openings: [], quizFailures: 0, quizSuccesses: 0, grades: 0, gradeFailures: 0 }
  const model = fakeModel(state)
  const children = new Set()
  let web, browser, db, api, worker

  function start(role, guests = false) {
    const proc = spawn(python, ['-I', '-B', '-X', 'utf8', join(root, 'tests/e2e/backend.py'), role, temp, String(guests)], {
      cwd: temp, env, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    })
    children.add(proc)
    proc.on('error', () => { proc.failed = true })
    proc.stdout.setEncoding('utf8').on('data', data => {
      if (data.includes('E2E_IMPORT_OK')) proc.imported = true
      if (data.includes('Ready and polling')) proc.ready = true
    })
    return proc
  }

  async function stop(proc) {
    if (proc.exitCode === null && !proc.failed) {
      const exited = once(proc, 'exit')
      proc.stdin.end()
      const timeout = setTimeout(() => proc.kill(), 8000)
      await exited
      clearTimeout(timeout)
    }
    children.delete(proc)
  }

  async function startWorker() {
    worker = start('worker')
    await until('real Worker', () => {
      if (worker.failed || worker.exitCode !== null) throw new Error('Worker failed to start')
      return worker.imported && worker.ready
    }, 30000)
  }

  async function startApi(guests) {
    if (api) await stop(api)
    api = start('api', guests)
    await until('isolated API', async () => {
      if (api.failed || api.exitCode !== null) throw new Error('API failed to start')
      if (!api.imported) return
      const health = await request('/api/health').catch(() => null)
      if (!health) return
      if (health.portable_data_dir !== temp || health.database !== 'sqlite' || health.allow_guest_login !== guests) {
        throw new Error('Health check failed isolation or guest configuration')
      }
      return true
    }, 30000)
  }

  try {
    writeFileSync(join(temp, '.e2e'), '')
    const baseline = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
    console.log('Baseline', baseline)
    console.log('START local model and port checks')
    await listen(model, 18528)
    for (const port of [18527, 15527]) {
      const probe = createServer()
      await listen(probe, port)
      await new Promise(resolve => probe.close(resolve))
    }
    process.chdir(frontend)
    process.env.CI = 'true' // A closed stdin must not stop Vite preview or skip the cleanup below.
    for (const key of Object.keys(process.env)) if (key.startsWith('VITE_')) delete process.env[key]
    console.log('START frontend build')
    const vite = await import('../../frontend/node_modules/vite/dist/node/index.js')
    const config = { root: frontend, envFile: false, logLevel: 'error', build: { outDir: join(temp, 'dist') } }
    await vite.build(config)
    const proxy = { target: apiUrl, changeOrigin: true }
    console.log('START preview and isolated API')
    web = await vite.preview({ ...config, plugins: [splitFaults(state)], preview: {
      host: '127.0.0.1', port: 15527, strictPort: true, open: false,
      proxy: { '/api': proxy, '/downloads/': { target: apiUrl } },
    } })
    await startApi(false)
    db = new DatabaseSync(join(temp, 'acceptance.sqlite'), { readOnly: true })
    const rows = (sql, ...values) => db.prepare(sql).all(...values)
    console.log('START background worker')
    await startWorker()
    console.log('START Chromium')
    browser = await openChrome(chrome, temp, env)
    await test({ state, rows, browser, startApi, startWorker, stopWorker: () => stop(worker), dist: config.build.outDir })
  } finally {
    const cleanup = await Promise.allSettled([
      browser?.close(), ...[...children].map(stop), web?.close(),
    ])
    model.closeAllConnections()
    model.close()
    db?.close()
    rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
    for (const result of cleanup) if (result.status === 'rejected') throw result.reason
  }
}
