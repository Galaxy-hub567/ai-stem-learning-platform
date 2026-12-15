// A small expression grammar. No dynamic code execution or object access.
type Curve = (x: number) => number
const functions: Record<string, Curve> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sqrt: Math.sqrt,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
  abs: Math.abs,
}
export function parseCurve(source: string, a: number, b: number, c: number): Curve {
  const input = source
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/^(f\(x\)|y)=/, '')
    .replace(/\\(sin|cos|tan|ln|exp)/g, '$1')
    .replace(/[×·]/g, '*')
    .replace(/π/g, 'pi')
    .replace(/−/g, '-')
  const tokens =
    input.match(/(?:\d+\.?\d*|\.\d+)|arcsin|arccos|arctan|sin|cos|tan|sqrt|ln|log|exp|abs|pi|./g) ?? []
  if (tokens.length > 150) throw Error('表达式过长')
  let i = 0
  const next = () => tokens[i] || ''
  const vars: Record<string, number> = { a, b, c, e: Math.E, pi: Math.PI }
  function atom(): Curve {
    const token = tokens[i++]
    if (token === 'x') return (x) => x
    if (Object.hasOwn(vars, token)) return () => vars[token]
    if (Number.isFinite(Number(token))) return () => Number(token)
    if (token === '(' || Object.hasOwn(functions, token)) {
      if (token !== '(' && tokens[i++] !== '(') throw Error('函数参数请放入括号')
      const inside = sum()
      if (tokens[i++] !== ')') throw Error('缺少右括号')
      return token === '(' ? inside : (x) => functions[token](inside(x))
    }
    throw Error('请检查运算符、括号和变量')
  }
  function power(): Curve {
    if (next() === '-' || next() === '+') {
      const sign = tokens[i++] === '-' ? -1 : 1,
        operand = power()
      return (x) => sign * operand(x)
    }
    const base = atom()
    if (next() !== '^') return base
    i++
    const exponent = power()
    return (x) => base(x) ** exponent(x)
  }
  function product() {
    let result = power()
    while (next() && ![')', '+', '-'].includes(next())) {
      const left = result,
        op = next()
      if (op === '*' || op === '/') i++
      const right = power()
      result = op === '/' ? (x) => left(x) / right(x) : (x) => left(x) * right(x)
    }
    return result
  }
  function sum() {
    let result = product()
    while (next() === '+' || next() === '-') {
      const left = result,
        sign = tokens[i++] === '+' ? 1 : -1,
        right = product()
      result = (x) => left(x) + sign * right(x)
    }
    return result
  }
  const fn = sum()
  if (i !== tokens.length) throw Error('请检查括号是否配对')
  return fn
}

export function derivative(f: Curve, x: number) {
  const h = 1e-5 * Math.max(1, Math.abs(x))
  const left = (f(x) - f(x - h)) / h,
    right = (f(x + h) - f(x)) / h
  if (Math.abs(left - right) > 0.005 * (1 + Math.abs(left) + Math.abs(right))) return NaN
  return (f(x + h) - f(x - h)) / (2 * h)
}
export function integral(f: Curve, l: number, r: number) {
  const dx = (r - l) / 512
  let sum = 0
  for (let i = 0; i <= 512; i++) sum += f(l + i * dx) * (i === 0 || i === 512 ? 1 : i % 2 ? 4 : 2)
  return (sum * dx) / 3
}
