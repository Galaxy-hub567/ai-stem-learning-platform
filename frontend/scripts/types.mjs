import { readFile, writeFile } from 'node:fs/promises'

const spec = JSON.parse(await readFile(new URL('../openapi.json', import.meta.url), 'utf8'))
function typeOf(s) {
  if (s.$ref) return s.$ref.split('/').pop()
  if (s.anyOf) return s.anyOf.map(typeOf).join(' | ')
  if (s.enum) return s.enum.map((value) => JSON.stringify(value)).join(' | ')
  if (s.type === 'array') return 'Array<' + typeOf(s.items) + '>'
  if (s.type === 'object') return 'Record<string, ' + typeOf(s.additionalProperties ?? {}) + '>'
  if (s.type === 'integer') return 'number'
  if (s.format === 'binary') return 'File'
  return s.type ?? 'unknown'
}

const types = Object.entries(spec.components.schemas).map(([name, schema]) => {
  const fields = Object.entries(schema.properties).map(
    ([key, item]) => '  ' + key + (schema.required?.includes(key) ? '' : '?') + ': ' + typeOf(item),
  )
  return 'export interface ' + name + ' {\n' + fields.join('\n') + '\n}'
})
await writeFile(
  new URL('../src/types.ts', import.meta.url),
  '// Generated from openapi.json by npm.cmd run types.\n' + types.join('\n\n') + '\n',
)
