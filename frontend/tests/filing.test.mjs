import assert from 'node:assert/strict'
import test from 'node:test'
import { addFiling } from '../scripts/publish-filing.mjs'

const html = '<html><head></head><body><div id="root"></div></body></html>'

test('registered site title is optional and cannot insert markup', () => {
  const branded = addFiling(html.replace('</head>', '<title>Orrery</title></head>'), '浙ICP备12345678号-2', '数理笔记')
  assert.ok(branded.includes('<title>数理笔记 · Orrery</title>'))
  assert.ok(branded.includes('name="orrery-site" content="数理笔记"'))
  assert.throws(() => addFiling(html, '浙ICP备12345678号-2', '<iframe>'))
  assert.throws(() => addFiling(html, '', '数理笔记'))
})

test('local and unconfigured builds have no fictitious filing', () => {
  assert.equal(addFiling(html, '  '), html)
  assert.equal(addFiling(html), html)
})

test('cloud filing is published to both the welcome page and the non-JavaScript footer', () => {
  const result = addFiling(html, ' 浙ICP备12345678号-2 ')
  assert.ok(result.includes('name="orrery-icp" content="浙ICP备12345678号-2"'))
  assert.ok(result.includes('href="https://beian.miit.gov.cn/"'))
  assert.ok(result.includes('>浙ICP备12345678号-2</a>'))
  assert.throws(() => addFiling(result, '浙ICP备12345678号-2'))
  for (const value of ['<img>', '浙ICP备12345678号-2" onclick="', 'https://example.org']) {
    assert.throws(() => addFiling(html, value))
  }
})
