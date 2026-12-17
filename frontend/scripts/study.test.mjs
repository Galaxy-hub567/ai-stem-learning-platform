// Run from frontend with node --test scripts/study.test.mjs. No API or browser needed.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => vite.close())
const { parseCurve, derivative, integral } = await vite.ssrLoadModule('/src/subjects/expression.ts')
const { MarkdownMath, stableMarkdown } = await vite.ssrLoadModule('/src/MarkdownMath.tsx')
const render = (markdown, streaming = false) =>
  renderToStaticMarkup(createElement(MarkdownMath, { markdown, streaming }))

test('implicit coefficients, powers, numerical slope and signed area', () => {
  const sine = parseCurve('a sin(bx+c)', 1.5, 1, 0)
  assert.ok(Math.abs(sine(Math.PI / 2) - 1.5) < 1e-10)
  assert.ok(Math.abs(derivative(sine, 0.7) - 1.5 * Math.cos(0.7)) < 1e-8)
  assert.ok(Math.abs(integral(sine, Math.PI, 0) + 3) < 1e-9)
  assert.equal(parseCurve('ax^3+bx^2+cx', 2, 1, -3)(2), 14)
  assert.equal(parseCurve('-x^2', 1, 1, 1)(3), -9)
  assert.ok(Number.isNaN(derivative(Math.abs, 0)))
  assert.throws(() => parseCurve('unknown(x)', 1, 1, 1))
})

test('table delimiters inside a formula do not create extra columns', () => {
  const html = render(
    '| 物理量 | 公式 |\n| --- | --- |\n| 电荷量 | $q=n\\frac{|\\Delta\\Phi|}{R_{\\text{总}}}$ |',
  )
  assert.equal(html.match(/<td>/g)?.length, 2)
  assert.match(html, /class="katex"/)
  assert.doesNotMatch(html, /katex-error|公式格式有误/)
})

test('SSE prefixes hold back incomplete formulas, bold spans and Markdown table headers', () => {
  const line = '解法 $\\frac{1}{2}x$'
  for (let n = 4; n < line.length; ++n) assert.equal(stableMarkdown(line.slice(0, n)), '解法 ')
  assert.match(render(line, true), /class="katex"/)
  assert.equal(stableMarkdown('解法 **下一步'), '解法 ')
  assert.equal(stableMarkdown('解法 \\[a+b'), '解法 ')
  assert.doesNotMatch(render('| 项目 | 公式 |\n| --', true), /项目|\|/)
  assert.match(render('$$\nx^2+1\n$$'), /katex-display/)
})

test('split UTF-8, combined events, errors and missing SSE terminator', async () => {
  const { readLecture } = await vite.ssrLoadModule('/src/lecture.ts')
  const stream = (text) =>
    new ReadableStream({
      start(controller) {
        const bytes = new TextEncoder().encode(text)
        for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.subarray(i, i + 3))
        controller.close()
      },
    })
  const events = []
  await readLecture(
    stream(
      'data: {"delta":"学科","mode":"live_llm"}\r\n\r\ndata: {"delta":"公式","mode":"live_llm"}\n\ndata: {"done":true}',
    ),
    (delta, mode) => events.push([delta, mode]),
  )
  assert.deepEqual(events, [
    ['学科', 'live_llm'],
    ['公式', 'live_llm'],
  ])
  await assert.rejects(
    readLecture(stream('data: {"error":"模型不可用"}\n\n'), () => {}),
    /模型不可用/,
  )
  await assert.rejects(
    readLecture(stream('data: {"delta":"开始"}\n\n'), () => {}),
    /连接中断/,
  )
})

test('the initial plot contains a curve, derivative, tangent and closed integral path', async () => {
  const { default: MathLab } = await vite.ssrLoadModule('/src/subjects/MathLab.tsx')
  const html = renderToStaticMarkup(createElement(MathLab))
  const lines = Array.from(html.matchAll(/<path d="([^"]+)"/g), m => m[1]).filter(d => d.length > 100)
  assert.equal(lines.length, 4)
  for (const path of lines) assert.match(path, /^M[-.0-9 ,MLZ]+$/)
  assert.ok(lines.some(d => d.endsWith('Z')))
})

test('MathText eliminates raw LaTeX leaks across bare formulas, Chinese subscripts, and double escapes', async () => {
  const { MathText, plainMathLabel } = await vite.ssrLoadModule('/src/MathText.tsx')
  const renderMath = (text) => renderToStaticMarkup(createElement(MathText, { text }))
  const visibleProse = (html) => html.replace(/<span class="katex[\s\S]*?<\/span><\/span><\/span>/g, '').replace(/<annotation[\s\S]*?<\/annotation>/g, '')

  const cases = [
    '含参导数 f(x)=a·e^x−x² 零点与极值',
    '对数函数 ln(x)−ax+1 切线放缩实验',
    '含参函数 f(x)=a*e^x - x^2 的单调性与极值点讨论',
    '直线运动的位移为 $\\Delta x=x_{末}-x_{初}$，平均速度 $\\bar v=\\frac{\\Delta x}{\\Delta t}$。',
    '无美元符号裸公式：R = \\frac{mv}{qB} 且 \\Delta H < 0，倾角 \\theta = 30\\degree',
    '裸花括号下标与幂：位移 x_{末} 与 10^{-5} 还有 e^{0.5x}',
    '双反斜杠转义：\\\\(x^2 + 1\\\\) 与 $\\\\frac{1}{2}$ 以及裸 \\\\Delta x',
    '化学宏支持：$\\ce{N2} + 3\\ce{H2} \\rightleftharpoons 2\\ce{NH3}$',
  ]
  for (const text of cases) {
    const html = renderMath(text)
    const stripped = visibleProse(html)
    assert.match(html, /class="katex"/, `Expected KaTeX output for: ${text}`)
    assert.doesNotMatch(html, /katex-error|公式格式有误/, `KaTeX error leaked for: ${text}`)
    assert.doesNotMatch(
      stripped,
      /\\frac|\\Delta|\\theta|\\degree|\\ce\{|\\\\\(|e\^x|e\^\{|x\^2|10\^\{|x_\{/,
      `Raw LaTeX leaked into visible prose for: ${text}\nStripped: ${stripped}`,
    )
  }

  // Multi-line double-escaped display block in MarkdownMath
  const blockHtml = render('\\\\[\n\\frac{a+b}{2} \\ge \\sqrt{ab}\n\\\\]')
  assert.match(blockHtml, /katex-display/)
  assert.doesNotMatch(blockHtml, /katex-error/)

  // plainMathLabel for native <option>, document.title, and Canvas labels
  assert.equal(plainMathLabel('含参导数 $f(x)=a\\cdot e^x - x^2$ 零点与极值'), '含参导数 f(x)=a·eˣ - x² 零点与极值')
  assert.equal(plainMathLabel('平均速度 $\\bar v=\\frac{\\Delta x}{\\Delta t}$'), '平均速度 v̄=Δx/Δt')
  assert.doesNotMatch(plainMathLabel('$\\Delta x=x_{末}-x_{初}$'), /[\$\\{}]/)

  // Ensure URLs and backtick identifiers are NOT mangled
  const safeHtml = renderMath('访问 https://example.com/test_url?x=a^2 或 `user_id` 与 `f(x)=e^x`')
  assert.doesNotMatch(safeHtml, /class="katex"/)
  assert.match(safeHtml, /https:\/\/example\.com\/test_url\?x=a\^2/)
})

test('multi-tab per-server token isolation, legacy purge, and real Axios/SSE/lecture dispatch', async () => {
  const backing = new Map()
  const prevStorage = globalThis.localStorage
  const prevFetch = globalThis.fetch
  globalThis.localStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
    clear: () => backing.clear(),
  }
  try {
    const apiMod = await vite.ssrLoadModule('/src/api.ts')
    const sseMod = await vite.ssrLoadModule('/src/sseClient.ts')
    const lectureMod = await vite.ssrLoadModule('/src/lecture.ts')

    // 1) Legacy unscoped `study.token` of unknown provenance is purged and NEVER migrated or sent;
    //    unauthenticated empty user sends NO fake student_a header.
    apiMod.setServerUrl('')
    apiMod.selectUser('')
    globalThis.localStorage.setItem('study.token', 'legacy-unknown-server-jwt')
    assert.equal(apiMod.getAuthToken(), null)
    assert.equal(globalThis.localStorage.getItem('study.token'), null)
    assert.deepEqual(apiMod.identityHeaders(), {})
    assert.deepEqual(apiMod.identityHeaders('student_a'), { 'X-User-Id': 'student_a' })

    // 2) Tab A signs into same-origin local server
    apiMod.setAuthToken('local-secret-jwt')
    assert.equal(apiMod.getActiveBaseUrl(), '')
    assert.deepEqual(apiMod.identityHeaders(), { Authorization: 'Bearer local-secret-jwt' })

    // 3) Simulate Tab B switching localStorage server URL and logging into a remote cloud server
    globalThis.localStorage.setItem('orrery.server_url', 'https://cloud.example.com')
    apiMod.setAuthToken('cloud-secret-jwt', 'https://cloud.example.com')

    // Tab A is still pinned to '' (same-origin) and MUST NOT read or send Tab B's cloud JWT
    assert.equal(apiMod.getActiveBaseUrl(), '')
    assert.equal(apiMod.getAuthToken(), 'local-secret-jwt')
    assert.deepEqual(apiMod.identityHeaders(), { Authorization: 'Bearer local-secret-jwt' })

    // 4) Real Axios request interceptor sends ONLY Tab A's scoped token to Tab A's pinned server
    let capturedAxios = null
    await apiMod.api.get('/api/auth/me', {
      adapter: async (config) => {
        capturedAxios = {
          baseURL: config.baseURL,
          auth: config.headers?.get ? config.headers.get('Authorization') : config.headers?.Authorization,
        }
        return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config }
      },
    })
    assert.equal(capturedAxios.baseURL, '')
    assert.equal(capturedAxios.auth, 'Bearer local-secret-jwt')

    // 5) Real postSSE & streamLecture stay pinned to Tab A's server and ONLY send Tab A's token
    const capturedFetches = []
    globalThis.fetch = async (url, init) => {
      capturedFetches.push({ url: String(url), auth: init?.headers?.Authorization })
      const payload = String(url).includes('explain-stream')
        ? 'data: {"delta":"ok","mode":"live_llm"}\n\ndata: {"done":true}\n\n'
        : 'event: done\ndata: {"ok":true}\n\n'
      return new Response(payload, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    }
    await sseMod.postSSE('/api/harness/sessions/1/turn/stream', { content: 'hi' }, { onEvent: () => {} })
    await lectureMod.streamLecture(1, { chapter_index: 0 }, new AbortController().signal, () => {})
    assert.deepEqual(capturedFetches, [
      { url: '/api/harness/sessions/1/turn/stream', auth: 'Bearer local-secret-jwt' },
      { url: '/api/textbooks/1/explain-stream', auth: 'Bearer local-secret-jwt' },
    ])

    // 6) When Tab A explicitly switches to the cloud server, it reads ONLY the cloud token
    apiMod.setServerUrl('https://cloud.example.com')
    assert.equal(apiMod.getActiveBaseUrl(), 'https://cloud.example.com')
    assert.deepEqual(apiMod.identityHeaders(), { Authorization: 'Bearer cloud-secret-jwt' })

    // Switching to a third server with no token never reuses cloud/local tokens OR previous X-User-Id
    apiMod.selectUser('student_a')
    apiMod.setServerUrl('https://school2.example.com')
    assert.equal(apiMod.getAuthToken(), null)
    assert.deepEqual(apiMod.identityHeaders(), {})
    assert.deepEqual(apiMod.identityHeaders('student_a'), { 'X-User-Id': 'student_a' })

    // Reset back cleanly
    apiMod.setServerUrl('')
  } finally {
    globalThis.fetch = prevFetch
    if (prevStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prevStorage
  }
})
