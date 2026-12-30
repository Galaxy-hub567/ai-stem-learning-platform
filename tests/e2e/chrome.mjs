// Minimal Chromium DevTools client. No browser download, extensions or personal profile.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

export async function until(label, check, timeout = 12000) {
  const end = Date.now() + timeout
  do {
    const value = await check()
    if (value) return value
    await pause(90)
  } while (Date.now() < end)
  throw new Error('Timeout: ' + label)
}

export async function openChrome(executable, tmp, env) {
  const profile = join(tmp, 'browser')
  // Windows Chromium compares --user-data-dir to the OS default. Resolving
  // that default requires the actual profile paths, even for headless mode.
  const browserEnv = { ...env }
  delete browserEnv.AUTH_SECRET_KEY
  for (const key of ['USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'ProgramFiles(x86)']) {
    if (process.env[key]) browserEnv[key] = process.env[key]
  }
  const chrome = spawn(executable, [
    '--headless=new', '--no-first-run', '--disable-default-apps', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { env: browserEnv, stdio: 'ignore', windowsHide: true })
  const exited = once(chrome, 'exit')
  let socket
  const pending = new Map(), handlers = new Map()
  let serial = 0
  function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++serial
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('CDP timeout: ' + method))
      }, 15000)
      pending.set(id, ({ error, result }) => {
        clearTimeout(timer)
        if (error) reject(new Error(method + ': ' + error.message))
        else resolve(result)
      })
      socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
  }
  try {
    const file = join(profile, 'DevToolsActivePort')
    const [port, path] = await until('Chromium control channel', () => {
      if (chrome.exitCode !== null) throw new Error('Chromium exited during startup')
      if (!existsSync(file)) return
      const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/)
      if (lines[1]) return lines
    }, 25000)
    socket = new WebSocket('ws://127.0.0.1:' + port + path)
    await once(socket, 'open', { signal: AbortSignal.timeout(10000) })
    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(data)
      if (msg.id) {
        pending.get(msg.id)?.(msg)
        pending.delete(msg.id)
      } else handlers.get(msg.sessionId)?.(msg.method, msg.params)
    }
    socket.onclose = () => {
      for (const callback of pending.values()) callback({ error: { message: 'browser closed' } })
      pending.clear()
    }
  } catch (error) {
    chrome.kill()
    await exited.catch(() => {})
    throw error
  }
  return {
    async page() {
      const { browserContextId } = await send('Target.createBrowserContext')
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
      const call = (method, params) => send(method, params, sessionId)
      const page = new Page(call)
      handlers.set(sessionId, (method, params) => page.onEvent(method, params))
      await call('Page.enable')
      await call('Runtime.enable')
      await call('Network.enable')
      await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
      return page
    },
    async close() {
      await send('Browser.close').catch(() => {})
      socket.close()
      if (chrome.exitCode === null) {
        const timeout = setTimeout(() => chrome.kill(), 5000)
        await exited
        clearTimeout(timeout)
      }
    },
  }
}

const quote = JSON.stringify

class Page {
  constructor(call) {
    this.call = call
    this.posts = []
    this.attempts = []
    this.submitResponses = []
    this.lessonRequests = []
    this.studioSearches = []
    this.routes = []
    this.scripts = new Set()
    this.errors = 0
  }

  onEvent(method, params) {
    if (method === 'Fetch.requestPaused') {
      const { requestId, responseStatusCode } = params
      this.submitStatuses.push(responseStatusCode)
      const fail = this.submitStatuses.length === 1 && responseStatusCode === 201
      const reply = fail
        ? this.call('Fetch.failRequest', { requestId, errorReason: 'ConnectionReset' })
        : this.call('Fetch.continueRequest', { requestId })
      reply.catch(() => { this.errors++ })
    }
    if (method === 'Runtime.exceptionThrown') this.errors++
    if (method === 'Network.responseReceived') {
      const { url, status } = params.response
      if (/^\/api\/quizzes\/\d+\/submit$/.test(new URL(url).pathname)) this.submitResponses.push(status)
    }
    if (method === 'Page.navigatedWithinDocument') this.routes.push(params.url)
    if (method === 'Network.requestWillBeSent') {
      const { request, type } = params
      const path = new URL(request.url).pathname
      if (type === 'Script' && path.startsWith('/assets/')) this.scripts.add(path)
      if (request.method === 'POST') this.posts.push(path)
      if (path === '/api/harness/sessions' && request.method === 'POST') {
        this.lessonRequests.push(JSON.parse(request.postData))
      }
      if (path === '/api/quizzes/teacher/page') {
        this.studioSearches.push(new URL(request.url).searchParams)
      }
      if (request.method === 'POST' && /^\/api\/quizzes\/\d+\/submit$/.test(path)) {
        this.attempts.push(JSON.parse(request.postData))
      }
    }
  }

  async dropFirstSubmitResponse() {
    // Stop the first already-committed response before the renderer sees it.
    // A TCP close on a pooled connection can be retried invisibly by Chromium.
    this.submitStatuses = []
    await this.call('Fetch.enable', { patterns: [
      { urlPattern: '*/api/quizzes/*/submit', requestStage: 'Response' },
    ] })
  }

  async attachPng(accept = 'image/*') {
    // No file picker or disk access. Use the page's attachment change handler.
    await this.js(`(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      canvas.getContext('2d').fillRect(10, 20, 36, 14)
      const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), c => c.charCodeAt(0))
      const files = new DataTransfer()
      files.items.add(new File([bytes], 'cart.png', {type:'image/png'}))
      const field = document.querySelector('input[accept="' + ${quote(accept)} + '"]')
      field.files = files.files
      field.dispatchEvent(new Event('change', {bubbles:true}))
    })()`)
  }

  async js(expression) {
    const { result, exceptionDetails } = await this.call('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    })
    if (exceptionDetails) throw new Error('Browser evaluation failed: ' + exceptionDetails.text)
    return result.value
  }

  async go(path) {
    const url = 'http://127.0.0.1:15527' + path
    const old = await this.js('performance.timeOrigin')
    const { errorText } = await this.call('Page.navigate', { url })
    if (errorText) throw new Error('Navigation failed: ' + errorText)
    await until('new document', () => this.js(`performance.timeOrigin !== ${old} && document.readyState === "complete"`))
  }

  async reload() {
    await this.go(await this.js('location.pathname + location.search'))
  }

  text(label) {
    return until(label, () => this.js(`document.body.innerText.includes(${quote(label)})`))
  }

  // Wait for the control to be visible, enabled and unobscured. Use Chromium
  // pointer events so modals, focus and the combobox's pointer handlers run.
  async click(label, css = 'button,a', partial = false, double = false) {
    let last
    const point = await until(label || css, async () => {
      const next = await this.js(`(() => {
      const el = [...document.querySelectorAll(${quote(css)})].find(e => {
        const text = (e.innerText || '').trim()
        return !e.disabled && e.getClientRects().length && (!${quote(label)}
          || e.getAttribute('aria-label') === ${quote(label)}
          || (${partial} ? text.includes(${quote(label)}) : text === ${quote(label)}))
      })
      if (!el) return
      el.scrollIntoView({block:'center', behavior:'instant'})
      const r = el.getBoundingClientRect(), x = r.x+r.width/2, y = r.y+r.height/2
      if (el.contains(document.elementFromPoint(x,y))) return {x,y}
    })()`)
      const stable = last && next && Math.abs(last.x-next.x) < 1 && Math.abs(last.y-next.y) < 1
      last = next
      return stable && next
    })
    await this.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    for (let clickCount = 1; clickCount <= (double ? 2 : 1); clickCount++) {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await this.call('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount })
      }
    }
  }

  async fill(css, value) {
    await until(css, () => this.js(`(() => {
      const el = document.querySelector(${quote(css)})
      if (!el || el.disabled || !el.getClientRects().length) return false
      el.focus()
      el.select()
      return document.activeElement === el
    })()`))
    await this.call('Input.insertText', { text: value })
    await until('input ' + css, () => this.js(`document.querySelector(${quote(css)})?.value === ${quote(value)}`))
  }
}
