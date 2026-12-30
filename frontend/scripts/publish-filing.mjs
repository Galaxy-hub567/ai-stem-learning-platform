// Only the public site identifier goes into the HTML, never the server's .env.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function addFiling(html, raw = '', siteName = '') {
  const number = raw.trim()
  const name = siteName.trim()
  if (!number && !name) return html
  if (!/^[\u4e00-\u9fff]{1,6}ICP[备证] *\d{5,12}号(?:-\d+)?$/.test(number)) {
    throw new Error('请按管局核准的完整格式填写 ICP_NUMBER，不要输入 HTML 或网址。')
  }
  if (!html.includes('</head>') || !html.includes('</body>') || html.includes('name="orrery-icp"')) {
    throw new Error('需要未写入备案信息的原始首页。')
  }
  if (name) {
    if (!/^[\p{L}\p{N} ·._-]{1,40}$/u.test(name)) throw new Error('网站名称只能包含文字、数字、空格和常用分隔符。')
    html = html.replace('<title>Orrery</title>', `<title>${name} · Orrery</title>`)
      .replace('</head>', `<meta name="orrery-site" content="${name}"></head>`)
  }
  const link = `<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">${number}</a>`
  return html.replace('</head>', `<meta name="orrery-icp" content="${number}"></head>`)
    .replace('</body>', `<noscript><footer>${link}</footer></noscript></body>`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2]
  const html = readFileSync(path, 'utf8')
  const result = addFiling(html, process.env.ICP_NUMBER, process.env.FILING_SITE_NAME)
  if (html !== result) writeFileSync(path, result)
}
