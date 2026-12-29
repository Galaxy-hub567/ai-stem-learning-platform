// Run after npm run build. Optionally pass a second build's dist directory instead.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const dist = process.argv[2] ?? fileURLToPath(new URL('../dist/', import.meta.url))
const html = readFileSync(join(dist, 'index.html'), 'utf8')
const scripts = new Set()
for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
  if (/^<link/i.test(tag) && !/\brel=["']modulepreload["']/i.test(tag)) continue
  const file = tag.match(/\b(?:src|href)=["']\/?([^"'?#]+\.js)(?:[?#][^"']*)?["']/i)?.[1]
  if (file) scripts.add(file)
}
if (!scripts.size) throw new Error('No entry scripts in dist/index.html')

let total = 0
let gzip = 0
for (const file of scripts) {
  const bytes = readFileSync(join(dist, file))
  const compressed = gzipSync(bytes).length
  total += bytes.length
  gzip += compressed
  console.log(`${file}  ${bytes.length} B  gzip ${compressed} B`)
}
console.log(`HTML entry JS (${scripts.size})  ${total} B  gzip ${gzip} B`)
