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
