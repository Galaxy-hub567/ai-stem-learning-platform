// node scripts/measure-fonts.mjs [current dist] [baseline dist]
// Each sample uses a fresh Chrome context. Serve only static assets and synthetic API replies.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { openChrome, until } from '../../tests/e2e/chrome.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, '.vite', 'font-measure')
const chrome = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(existsSync)
if (!chrome || !existsSync(chrome)) throw new Error('Set CHROME_PATH to a Chromium executable.')
const runs = Number(process.env.FONT_RUNS || 3)
assert(Number.isInteger(runs) && runs > 0)
const builds = { current: resolve(process.argv[2] || join(root, 'dist')) }
if (process.argv[3]) builds.before = resolve(process.argv[3])
const port = 18707 // Single origin for both the preview and the synthetic API.
const origin = 'http://127.0.0.1:' + port
let offline = false

function syntheticApi(req, res, next) {
  if (offline) return req.socket.destroy() // Includes requests from the service worker.
  if (!req.url.startsWith('/api/')) return next()
  const path = req.url.split('?')[0]
  if (path === '/api/auth/me' && !req.headers.authorization) res.statusCode = 401
  const data = {
    '/api/health': { status: 'ok', mode: 'local', allow_guest_login: false },
    '/api/provinces': [{ code: 'GD', name: '广东省' }],
    '/api/auth/me': { id: 'fixture', username: 'fixture', role: 'student', display_name: '合成学生', province_code: 'GD' },
    '/api/quizzes': [{ id: 1, subject: 'math', question_count: 1, title: '斜率与极值 $f(x)=\\frac{x^2}{2}+\\sqrt{3}$' }],
    '/api/downloads/manifest': { items: [] },
  }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(data[path] ?? []))
}

// Installed before navigation so even the loading message and the first swap are observed.
function observe(theme) {
  localStorage.setItem('study.theme', theme)
  window.metrics = { shifts: [] }
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      if (!entry.hadRecentInput) window.metrics.shifts.push([entry.startTime, entry.value])
    }
  }).observe({ type: 'layout-shift', buffered: true })
  new PerformanceObserver(list => {
    window.metrics.lcp = list.getEntries().at(-1).startTime
  }).observe({ type: 'largest-contentful-paint', buffered: true })
}

async function measure() {
  const find = selector => document.querySelector(selector)
  const lines = selector => {
    const walker = document.createTreeWalker(find(selector), NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    const rows = new Map()
    while (walker.nextNode()) {
      const node = walker.currentNode
      for (let i = 0; i < node.length; i++) {
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const y = Math.round(range.getBoundingClientRect().top)
        rows.set(y, (rows.get(y) || '') + node.data[i])
      }
    }
    return [...rows.values()]
  }
  await document.fonts.ready
  await new Promise(resolve => setTimeout(resolve, 1000))
  const assets = performance.getEntriesByType('resource').filter(e => e.name.startsWith(location.origin + '/assets/'))
  const files = assets.map(e => ({ name: e.name.split('/').at(-1), bytes: e.encodedBodySize }))
  const total = re => files.filter(f => re.test(f.name)).reduce((sum, f) => sum + f.bytes, 0)
  const fonts = /\.(woff2?|ttf|otf)$/i
  return {
    ...window.metrics, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
    browser: navigator.userAgent,
    fontCount: files.filter(f => fonts.test(f.name)).length, fontBytes: total(fonts),
    lastFontMs: Math.round(Math.max(...assets.filter(e => fonts.test(e.name)).map(e => e.responseEnd))),
    js: total(/\.js$/), css: total(/\.css$/), files,
    theme: document.documentElement.dataset.theme,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    heading: lines('.edition-intro h1'), intro: lines('.edition-intro p'), hint: lines('.science-plate figcaption p'),
    ctaTop: find('.orrery-welcome__primary-cta').getBoundingClientRect().top,
    plateTop: find('.science-plate').getBoundingClientRect().top,
  }
}

async function platformFonts(page, selector) {
  const { root } = await page.call('DOM.getDocument')
  const { nodeId } = await page.call('DOM.querySelector', { nodeId: root.nodeId, selector })
  const { fonts } = await page.call('CSS.getPlatformFontsForNode', { nodeId })
  return fonts
}

async function navigate(page, path) {
  const old = await page.js('performance.timeOrigin')
  if (path) await page.call('Page.navigate', { url: origin + path })
  else await page.call('Page.reload')
  await until('new document', () => page.js(`performance.timeOrigin !== ${old} && document.readyState === "complete"`))
}

async function sample(browser, build, run, width, height, theme) {
  const page = await browser.page()
  try {
    await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width === 390 })
    await page.call('Page.addScriptToEvaluateOnNewDocument', { source: '(' + observe + ')(' + JSON.stringify(theme) + ')' })
    await navigate(page, '/')
    await page.text('开始使用')
    const filing = await page.js(`(() => {
      const number = document.querySelector('meta[name="orrery-icp"]')?.content
      const a = document.querySelector('.edition-footer .edition-filing')
      const r = a?.getBoundingClientRect()
      return number ? a?.textContent === number && a.href === 'https://beian.miit.gov.cn/'
        && r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth : !a
    })()`)
    assert.equal(filing, true, 'filing number, official link and footer layout')
    const m = await page.js('(' + measure + ')()')
    await page.call('DOM.enable')
    await page.call('CSS.enable')
    m.headingFonts = await platformFonts(page, '.edition-intro h1')
    const name = [build, width, theme].join('-')
    console.log(name, run, m.fontCount, m.fontBytes, m.js, m.css, m.fcp, m.lcp, m.lastFontMs, m.shifts)
    assert.equal(m.theme, theme)
    assert.equal(m.overflow, 0)
    assert.deepEqual(m.heading, ['把公式变成', '看得见的实验。'])
    assert(m.fcp && m.lcp && m.fontBytes && m.js && m.css)
    assert(m.files.some(f => f.name.startsWith('inter-latin-') && f.bytes > 0))
    assert(m.files.some(f => f.name.startsWith('jetbrains-mono-latin-') && f.bytes > 0))
    assert(!m.files.some(f => /wenkai|katex/i.test(f.name)))
    assert.equal(m.intro.length, 2)
    assert.equal(page.errors, 0)
    if (run === 1) {
      const { data } = await page.call('Page.captureScreenshot')
      writeFileSync(join(output, name + '.png'), Buffer.from(data, 'base64'))
    }
    return { build, run, width, height, ...m }
  } finally {
    await page.call('Page.close')
  }
}

async function checkReading(browser) {
  const page = await browser.page()
  const heading = '.exam-library h3 .math-text'
  const fonts = async selector => {
    await page.js('document.fonts.ready.then(() => true)')
    return (await platformFonts(page, selector)).map(font => font.familyName)
  }
  async function toggle(mode) {
    if (!await page.js('!!document.querySelector(".orrery-account-pop__item")')) {
      await page.click('账户与设置')
    }
    await page.click('阅读字体', '.orrery-account-pop__item', true)
    await until(mode, () => page.js(`document.documentElement.dataset.font === "${mode}"
      && localStorage.getItem("study.font") === "${mode}"`))
  }
  try {
    await page.call('DOM.enable')
    await page.call('CSS.enable')
    const { identifier } = await page.call('Page.addScriptToEvaluateOnNewDocument', {
      source: 'localStorage.setItem("study.token::same-origin", "fixture")',
    })
    await navigate(page, '/exams')
    await page.text('斜率与极值')
    console.log('Exam', await fonts(heading), await fonts('.katex .mathnormal'))
    assert.match(String(await fonts('.katex .mathnormal')), /KaTeX/)
    assert.doesNotMatch(String(await fonts(heading)), /WenKai/i)
    // Check the packaged per-glyph fallback without uninstalling local Chinese fonts.
    const fallback = await page.js(`(() => {
      const el = document.createElement('span')
      el.id = 'glyph-check'
      el.textContent = '氘氚羟醛焓熵龘'
      const families = getComputedStyle(document.documentElement).getPropertyValue('--font-cjk').split(',')
      document.documentElement.style.setProperty('--font-cjk', families.at(-1))
      document.body.append(el)
      return getComputedStyle(el).fontFamily
    })()`)
    assert.match(fallback, /Noto Sans SC Variable/)
    assert.match(String(await fonts('#glyph-check')), /Noto Sans SC/)
    const glyphs = await platformFonts(page, '#glyph-check')
    assert(glyphs.every(font => font.isCustomFont))
    assert.equal(glyphs.reduce((n, font) => n + font.glyphCount, 0), 7)
    await page.js(`document.getElementById('glyph-check').remove()
      document.documentElement.style.removeProperty('--font-cjk')`)
    await page.call('Network.setBlockedURLs', { urls: ['*lxgwwenkaigbscreen*.css*'] })
    await toggle('wenkai')
    await until('missing stylesheet', () => page.js(`performance.getEntriesByType('resource')
      .some(e => /wenkai.*css/.test(e.name)) && !document.querySelector('link[data-font="wenkai"]')`))
    assert.doesNotMatch(String(await fonts(heading)), /WenKai/i)
    await toggle('sans')
    await page.call('Network.setBlockedURLs', { urls: [] })
    await toggle('wenkai')
    await until('WenKai applied', async () => /WenKai/i.test(String(await fonts(heading))))
    assert.match(String(await fonts('.katex .mathnormal')), /KaTeX/)
    console.log('WenKai', await fonts(heading))
    await navigate(page)
    await page.text('斜率与极值')
    await until('saved preference', async () => /WenKai/i.test(String(await fonts(heading))))
    await toggle('sans')
    assert.doesNotMatch(String(await fonts(heading)), /WenKai/i)
    await toggle('wenkai')
    assert.equal(await page.js(`document.querySelectorAll('link[data-font="wenkai"]').length`), 1)
    await page.call('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    await page.js('localStorage.removeItem("study.token::same-origin")')
    await navigate(page, '/')
    await page.text('开始使用')
    await until('WenKai heading', async () => /WenKai/i.test(String(await fonts('.edition-intro h1'))))
    // Probe for cache writes by URL. Only the real reload below sends matching Vary headers.
    await until('shell and fonts cached', () => page.js(`(async () => {
      const assets = performance.getEntriesByType('resource').filter(e => e.name.includes('/assets/'))
      return navigator.serviceWorker.controller && assets.length && (await Promise.all(
        assets.map(e => caches.match(e.name, { ignoreVary: true })))).every(Boolean)
    })()`))
    offline = true
    await page.call('Network.setCacheDisabled', { cacheDisabled: true })
    await navigate(page)
    await page.text('后端服务未连接')
    await page.js(`document.querySelector('.offline').insertAdjacentHTML('afterend', '<h1>把公式变成</h1>')`)
    assert.match(String(await fonts('h1')), /WenKai/i)
    console.log('PASS bundled CJK, KaTeX, failed CSS retry, saved preference, cached offline reading')
    assert.equal(page.errors, 0)
  } finally {
    offline = false
    await page.call('Page.close')
  }
}

const temp = mkdtempSync(join(tmpdir(), 'orrery-fonts-'))
const results = []
let browser
try {
  mkdirSync(output, { recursive: true })
  process.env.CI = 'true'
  browser = await openChrome(chrome, temp, { TEMP: temp, TMP: temp, HOME: temp, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH })
  for (let run = 1; run <= runs; run++) {
    const order = Object.keys(builds)
    if (run % 2) order.reverse()
    for (const build of order) {
      const server = await preview({
        root, configFile: false, envFile: false, logLevel: 'error', build: { outDir: builds[build] },
        preview: { host: '127.0.0.1', port, strictPort: true, open: false },
        plugins: [{ name: 'synthetic-api', configurePreviewServer({ middlewares }) { middlewares.use(syntheticApi) } }],
      })
      try {
        for (const [width, height] of [[1440, 1000], [390, 844]]) {
          for (const theme of ['paper', 'night-lamp']) {
            results.push(await sample(browser, build, run, width, height, theme))
          }
        }
        if (run === runs && build === 'current') await checkReading(browser)
      } finally {
        await server.close()
      }
    }
  }
  writeFileSync(join(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log('Evidence:', output)
  for (const old of results.filter(row => row.build === 'before')) {
    const now = results.find(row => row.build === 'current' && row.run === old.run
      && row.width === old.width && row.theme === old.theme)
    assert.deepEqual(now.intro, old.intro)
    assert.deepEqual(now.hint, old.hint)
    assert(Math.abs(now.plateTop - old.plateTop) < 1 && Math.abs(now.ctaTop - old.ctaTop) < 1)
    // Without installed CJK faces the bundled fallback may still need all the shards.
    assert(now.fontBytes <= old.fontBytes)
    if (now.headingFonts.every(font => !font.isCustomFont)) assert(now.fontBytes < old.fontBytes)
  }
} finally {
  await browser?.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
}
