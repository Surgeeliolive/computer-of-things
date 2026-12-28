// The shell language beyond single command lines: if, for, while, case, functions, [[ ]], (( )),
// here-documents and ${...}. Plain command lines still go through parser.ts.

export class ScriptError extends Error {}
/** More lines are needed before this can run (an open quote, a loop without `done`). */
export class Incomplete extends ScriptError {
  constructor() {
    super('syntax error: unexpected end of file')
  }
}

export class LoopControl {
  kind: 'break' | 'continue'
  levels: number
  constructor(kind: 'break' | 'continue', levels: number) {
    this.kind = kind
    this.levels = levels
  }
}
export class ReturnSignal {
  code: number
  constructor(code: number) {
    this.code = code
  }
}
export class ExitSignal extends ReturnSignal {}

type Compound =
  | { k: 'group'; sub: boolean; body: Item[] }
  | { k: 'if'; arms: { cond: Item[]; body: Item[] }[]; orelse: Item[] }
  | { k: 'for'; name: string; words: string | null; body: Item[] }
  | { k: 'cfor'; head: string[]; body: Item[] }
  | { k: 'while'; until: boolean; cond: Item[]; body: Item[] }
  | { k: 'case'; word: string; arms: { patterns: string[]; body: Item[] }[] }
  | { k: 'func'; name: string; body: Part }
  | { k: 'test'; text: string }
  | { k: 'arith'; text: string }
  | { k: 'array'; name: string; append: boolean; text: string }

export type Part = { k: 'cmd'; text: string } | (Compound & { tail: string })
export interface Item {
  op: ';' | '&&' | '||'
  not: boolean
  parts: Part[]
}

export interface HereDoc {
  text: string
  /** `<<'EOF'` keeps $variables as they are. */
  literal: boolean
}
export interface Program {
  items: Item[]
  docs: HereDoc[]
}

/** Marks a redirect whose text is in Program.docs. */
export const DOC_MARK = '\u0003'

const ASSIGN_ARRAY = /^([A-Za-z_]\w*)(\+?)=$/

/** Does this text use anything parser.ts can't handle on its own? */
export function needsScript(text: string): boolean {
  return (
    text.includes('\n') ||
    /(^|[;&|({!]|\bdo|\bthen|\belse)\s*(if|for|while|until|case|function|\[\[|\(\(|\(|\{|!)(\s|\(|$)/.test(text) ||
    /(^|[\s;])\(\(/.test(text) ||
    /(^|[;&|({!]|\bdo|\bthen|\belse)\s*\((?=[^\s()])/.test(text) ||
    /\w\s*\(\)\s*[{(]/.test(text) ||
    /<<(?!<)|[A-Za-z_]\w*\+?=\(/.test(text)
  )
}

/** Is a quote or $( still open at the end of the text? */
export function quoteOpen(text: string): boolean {
  let i = 0
  try {
    while (i < text.length) {
      if (text[i] === '#' && (i === 0 || /[\s;&|(]/.test(text[i - 1]))) while (i < text.length && text[i] !== '\n') i++
      else i = skipPiece(text, i)
    }
  } catch {
    return true
  }
  return false
}

/* ------------------------------ scanning ------------------------------ */

/** Index just after the quoted or $(...) piece that starts at i. */
export function skipPiece(src: string, i: number): number {
  const c = src[i]
  if (c === '\\') return i + 2
  if (c === "'" || c === '`') {
    const e = src.indexOf(c, i + 1)
    if (e < 0) throw new Incomplete()
    return e + 1
  }
  if (c === '"') {
    i++
    while (i < src.length && src[i] !== '"') i = src[i] === '\\' || src[i] === '$' || src[i] === '`' ? skipPiece(src, i) : i + 1
    if (i >= src.length) throw new Incomplete()
    return i + 1
  }
  if (c === '$' && src[i + 1] === "'") {
    i += 2
    while (i < src.length && src[i] !== "'") i += src[i] === '\\' ? 2 : 1
    if (i >= src.length) throw new Incomplete()
    return i + 1
  }
  if (c === '$' && src[i + 1] === '(') return skipBrackets(src, i + 1, '(', ')')
  if (c === '$' && src[i + 1] === '{') return skipBrackets(src, i + 1, '{', '}')
  return i + 1
}

function skipBrackets(src: string, i: number, open: string, close: string): number {
  let depth = 0
  while (i < src.length) {
    const c = src[i]
    if (c === open) {
      depth++
      i++
    } else if (c === close) {
      i++
      if (--depth === 0) return i
    } else if ('\'"`\\$'.includes(c)) i = skipPiece(src, i)
    else i++
  }
  throw new Incomplete()
}

interface Tok {
  t: 'word' | 'op' | 'nl' | 'redir' | 'test' | 'arith' | 'array'
  s: string
  a: number
  b: number
}

function scan(src: string) {
  const toks: Tok[] = []
  const docs: HereDoc[] = []
  const edits: [number, number, string][] = []
  const waiting: { word: string; literal: boolean; tabs: boolean; index: number }[] = []
  let i = 0
  const readWord = () => {
    while (i < src.length && !/[\s;|&()<>]/.test(src[i])) i = '\'"`\\$'.includes(src[i]) ? skipPiece(src, i) : i + 1
  }
  while (i < src.length) {
    const c = src[i]
    if (c === ' ' || c === '\t' || c === '\r') {
      i++
      continue
    }
    if (c === '\\' && src[i + 1] === '\n') {
      i += 2
      continue
    }
    if (c === '\\' && i + 1 >= src.length) throw new Incomplete()
    if (c === '#') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    const a = i
    if (c === '\n') {
      i++
      toks.push({ t: 'nl', s: '\n', a, b: i })
      for (const w of waiting.splice(0)) {
        const lines: string[] = []
        for (;;) {
          if (i >= src.length) throw new Incomplete()
          const end = src.indexOf('\n', i)
          let line = src.slice(i, end < 0 ? src.length : end)
          i = end < 0 ? src.length : end + 1
          if (w.tabs) line = line.replace(/^\t+/, '')
          if (line === w.word) break
          lines.push(line)
        }
        docs[w.index] = { text: lines.map((l) => l + '\n').join(''), literal: w.literal }
      }
      continue
    }
    const r = /^\d*(<<<|<<-|<<|&>>|&>|>>|>&|>|<)/.exec(src.slice(i, i + 8))
    if (r && (/^[<>&]/.test(r[0]) || toks.length === 0 || toks[toks.length - 1].b < i)) {
      i += r[0].length
      while (src[i] === ' ' || src[i] === '\t') i++
      const from = i
      readWord()
      if (r[1] === '<<' || r[1] === '<<-') {
        const raw = src.slice(from, i)
        const index = docs.push({ text: '', literal: false }) - 1
        waiting.push({ word: raw.replace(/['"\\]/g, ''), literal: /['"\\]/.test(raw), tabs: r[1] === '<<-', index })
        edits.push([a, i, `< ${DOC_MARK}${index}`])
      }
      toks.push({ t: 'redir', s: src.slice(a, i), a, b: i })
      continue
    }
    const two = src.slice(i, i + 2)
    if (two === '&&' || two === '||' || two === ';;') {
      i += 2
      toks.push({ t: 'op', s: two, a, b: i })
      continue
    }
    if (two === '((') {
      i = skipBrackets(src, i, '(', ')')
      toks.push({ t: 'arith', s: src.slice(a + 2, i - 2), a, b: i })
      continue
    }
    if (';|&()'.includes(c)) {
      i++
      toks.push({ t: 'op', s: c, a, b: i })
      continue
    }
    if (two === '[[' && /\s/.test(src[i + 2] ?? '')) {
      i += 2
      while (i < src.length && !(src.startsWith(']]', i) && /\s/.test(src[i - 1]))) i = '\'"`\\$'.includes(src[i]) ? skipPiece(src, i) : i + 1
      if (i >= src.length) throw new Incomplete()
      i += 2
      toks.push({ t: 'test', s: src.slice(a + 2, i - 2), a, b: i })
      continue
    }
    readWord()
    if (src[i] === '(' && ASSIGN_ARRAY.test(src.slice(a, i))) {
      i = skipBrackets(src, i, '(', ')')
      toks.push({ t: 'array', s: src.slice(a, i), a, b: i })
    } else toks.push({ t: 'word', s: src.slice(a, i), a, b: i })
  }
  if (waiting.length) throw new Incomplete()
  return { toks, docs, edits }
}

/* ------------------------------ parsing ------------------------------ */

const CLOSERS = new Set(['then', 'elif', 'else', 'fi', 'do', 'done', 'esac', '}', 'in'])

export function parseScript(src: string): Program {
  const { toks, docs, edits } = scan(src)
  let pos = 0
  const peek = (): Tok | undefined => toks[pos]
  const isWord = (s: string) => peek()?.t === 'word' && peek()?.s === s
  const isOp = (s: string) => peek()?.t === 'op' && peek()?.s === s
  const bad = (t = peek()): never => {
    if (!t) throw new Incomplete()
    throw new ScriptError(`syntax error near unexpected token \`${t.t === 'nl' ? 'newline' : t.s}'`)
  }
  const expect = (s: string) => {
    if (!isWord(s) && !isOp(s)) bad()
    pos++
  }
  const text = (a: number, b: number) => {
    let out = ''
    let from = a
    for (const [x, y, t] of edits) {
      if (x < a || y > b) continue
      out += src.slice(from, x) + t
      from = y
    }
    return (out + src.slice(from, b)).replace(/\\\n/g, ' ')
  }
  const skipLines = () => {
    while (peek()?.t === 'nl' || isOp(';')) pos++
  }
  const tail = () => {
    const from = pos
    while (peek()?.t === 'redir') pos++
    return pos > from ? text(toks[from].a, toks[pos - 1].b) : ''
  }

  const list = (stop: string[]): Item[] => {
    const items: Item[] = []
    let op: Item['op'] = ';'
    for (;;) {
      skipLines()
      const t = peek()
      if (!t) {
        if (stop.length || op !== ';') throw new Incomplete()
        return items
      }
      if ((t.t === 'word' || t.t === 'op') && stop.includes(t.s)) return items
      let not = false
      while (isWord('!')) {
        not = !not
        pos++
      }
      const parts = [part()]
      while (isOp('|')) {
        pos++
        while (peek()?.t === 'nl') pos++
        if (!peek()) throw new Incomplete()
        parts.push(part())
      }
      items.push({ op, not, parts })
      if (isOp('&&') || isOp('||')) {
        op = toks[pos].s as Item['op']
        pos++
        continue
      }
      op = ';'
      if (isOp('&')) pos++
      else if (peek() && peek()?.t !== 'nl' && !isOp(';') && !stop.includes((peek() as Tok).s)) bad()
    }
  }

  const part = (): Part => {
    const t = peek()
    if (!t) return bad()
    if (t.t === 'test' || t.t === 'arith') {
      pos++
      return { k: t.t, text: t.s, tail: tail() }
    }
    if (t.t === 'array') {
      pos++
      const eq = t.s.indexOf('=(')
      return { k: 'array', name: t.s.slice(0, eq).replace('+', ''), append: t.s[eq - 1] === '+', text: t.s.slice(eq + 2, -1), tail: '' }
    }
    if (isOp('(')) {
      pos++
      const body = list([')'])
      expect(')')
      return { k: 'group', sub: true, body, tail: tail() }
    }
    if (t.t === 'word') {
      switch (t.s) {
        case '{': {
          pos++
          const body = list(['}'])
          expect('}')
          return { k: 'group', sub: false, body, tail: tail() }
        }
        case 'if': {
          const arms: { cond: Item[]; body: Item[] }[] = []
          let orelse: Item[] = []
          do {
            pos++
            const cond = list(['then'])
            expect('then')
            arms.push({ cond, body: list(['elif', 'else', 'fi']) })
          } while (isWord('elif'))
          if (isWord('else')) {
            pos++
            orelse = list(['fi'])
          }
          expect('fi')
          return { k: 'if', arms, orelse, tail: tail() }
        }
        case 'while':
        case 'until': {
          pos++
          const cond = list(['do'])
          expect('do')
          const body = list(['done'])
          expect('done')
          return { k: 'while', until: t.s === 'until', cond, body, tail: tail() }
        }
        case 'for': {
          pos++
          const head = peek()
          if (!head) return bad()
          pos++
          let words: string | null = null
          if (head.t !== 'arith') {
            if (head.t !== 'word') bad(head)
            while (peek()?.t === 'nl') pos++
            if (isWord('in')) {
              pos++
              const from = pos
              while (peek() && peek()?.t !== 'nl' && !isOp(';')) pos++
              words = pos > from ? text(toks[from].a, toks[pos - 1].b) : ''
            }
          }
          skipLines()
          expect('do')
          const body = list(['done'])
          expect('done')
          if (head.t === 'arith') return { k: 'cfor', head: head.s.split(';'), body, tail: tail() }
          return { k: 'for', name: head.s, words, body, tail: tail() }
        }
        case 'case': {
          pos++
          const word = peek()
          if (!word) return bad()
          pos++
          skipLines()
          expect('in')
          const arms: { patterns: string[]; body: Item[] }[] = []
          for (;;) {
            skipLines()
            if (isWord('esac')) break
            if (isOp('(')) pos++
            const patterns: string[] = []
            for (;;) {
              const p = peek()
              if (p?.t !== 'word') return bad()
              patterns.push(p.s)
              pos++
              if (!isOp('|')) break
              pos++
            }
            expect(')')
            arms.push({ patterns, body: list([';;', 'esac']) })
            if (isOp(';;')) pos++
          }
          expect('esac')
          return { k: 'case', word: word.s, arms, tail: tail() }
        }
        case 'function':
          pos++
          break
      }
      if (CLOSERS.has(t.s) && t.s !== 'in') bad()
      const name = peek() as Tok
      if (t.s === 'function' || (toks[pos + 1]?.s === '(' && toks[pos + 2]?.s === ')')) {
        pos++
        if (isOp('(')) {
          pos++
          expect(')')
        }
        while (peek()?.t === 'nl') pos++
        return { k: 'func', name: name.s, body: part(), tail: '' }
      }
      const arr = toks[pos + 1]
      if (/^(local|declare|readonly|typeset)$/.test(t.s) && arr?.t === 'array') {
        pos++
        return part()
      }
    }
    const from = pos
    while (peek() && ['word', 'redir', 'array'].includes((peek() as Tok).t)) pos++
    if (pos === from) bad()
    return { k: 'cmd', text: text(toks[from].a, toks[pos - 1].b) }
  }

  const items = list([])
  if (pos < toks.length) bad()
  return { items, docs }
}

/* ------------------------------ arithmetic ------------------------------ */

const LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<=', '>=', '<', '>'], ['<<', '>>'], ['+', '-'], ['*', '/', '%'], ['**']]

/** $(( )) with bash's rules: whole numbers only, variables without $, assignments allowed. */
export function arith(src: string, env: Record<string, string>): number {
  const toks = src.match(/0[xX][0-9a-fA-F]+|\d+#\w+|\d+|[A-Za-z_]\w*(?:\[[^\]]*\])?|\*\*|<<=?|>>=?|&&|\|\||[-+*/%&|^=!<>]=|\+\+|--|[-+*/%<>()!~&|^=?:,]/g) ?? []
  let p = 0
  const fail = (): never => {
    throw new ScriptError(`${src.trim()}: syntax error: operand expected (error token is "${toks[p] ?? src.trim()}")`)
  }
  const num = (t: string): number => {
    const based = /^(\d+)#(\w+)$/.exec(t)
    if (based) return parseInt(based[2], Number(based[1]))
    return /^0[xX]/.test(t) ? parseInt(t, 16) : /^0\d/.test(t) ? parseInt(t, 8) : Number(t)
  }
  const key = (name: string): string => {
    const m = /^(\w+)\[(.*)\]$/.exec(name)
    return m ? `${m[1]}[${/^\D/.test(m[2]) && env[m[2]] !== undefined ? env[m[2]] : m[2]}]` : name
  }
  const value = (name: string): number => {
    const v = (env[key(name)] ?? env[`${name}[0]`] ?? '').trim()
    return !v ? 0 : /^-?\w+$/.test(v) && /^-?\d/.test(v) ? (v[0] === '-' ? -num(v.slice(1)) : num(v)) : v === name ? 0 : arith(v, env)
  }
  const isName = (t: string | undefined) => !!t && /^[A-Za-z_]/.test(t)
  const unary = (): number => {
    const t = toks[p]
    if (t === undefined) return fail()
    p++
    if (t === '(') {
      const v = comma()
      if (toks[p++] !== ')') fail()
      return v
    }
    if (t === '-') return -unary()
    if (t === '+') return unary()
    if (t === '!') return unary() ? 0 : 1
    if (t === '~') return ~unary()
    if ((t === '++' || t === '--') && isName(toks[p])) {
      const name = toks[p++]
      const v = value(name) + (t === '++' ? 1 : -1)
      env[key(name)] = String(v)
      return v
    }
    if (isName(t)) {
      const v = value(t)
      if (toks[p] === '++' || toks[p] === '--') env[key(t)] = String(v + (toks[p++] === '++' ? 1 : -1))
      return v
    }
    if (/^\d/.test(t)) return num(t)
    p--
    return fail()
  }
  const apply = (op: string, a: number, b: number): number => {
    switch (op) {
      case '||':
        return a || b ? 1 : 0
      case '&&':
        return a && b ? 1 : 0
      case '|':
        return Number(BigInt(a) | BigInt(b))
      case '^':
        return Number(BigInt(a) ^ BigInt(b))
      case '&':
        return Number(BigInt(a) & BigInt(b))
      case '==':
        return a === b ? 1 : 0
      case '!=':
        return a !== b ? 1 : 0
      case '<':
        return a < b ? 1 : 0
      case '>':
        return a > b ? 1 : 0
      case '<=':
        return a <= b ? 1 : 0
      case '>=':
        return a >= b ? 1 : 0
      case '<<':
        return a * 2 ** b
      case '>>':
        return Math.floor(a / 2 ** b)
      case '+':
        return a + b
      case '-':
        return a - b
      case '*':
        return a * b
      case '**':
        return a ** b
      default:
        if (b === 0) throw new ScriptError(`${src.trim()}: division by 0 (error token is "${toks[p - 1]}")`)
        return op === '/' ? Math.trunc(a / b) : a % b
    }
  }
  const binary = (level: number): number => {
    if (level === LEVELS.length) return unary()
    let a = binary(level + 1)
    while (LEVELS[level].includes(toks[p] as string)) {
      const op = toks[p++] as string
      a = apply(op, a, binary(level === LEVELS.length - 1 ? level : level + 1))
    }
    return a
  }
  const assign = (): number => {
    const op = toks[p + 1]
    if (isName(toks[p]) && op && /^([-+*/%&|^]|<<|>>)?=$/.test(op)) {
      const name = toks[p] as string
      p += 2
      const right = assign()
      const v = op === '=' ? right : apply(op.slice(0, -1), value(name), right)
      env[key(name)] = String(v)
      return v
    }
    const cond = binary(0)
    if (toks[p] !== '?') return cond
    p++
    const yes = assign()
    if (toks[p++] !== ':') fail()
    const no = assign()
    return cond ? yes : no
  }
  const comma = (): number => {
    let v = assign()
    while (toks[p] === ',') {
      p++
      v = assign()
    }
    return v
  }
  if (!toks.length) return 0
  const v = comma()
  if (p < toks.length) fail()
  return v
}

/* ------------------------------ ${...} and tests ------------------------------ */

/** A shell pattern (* ? [abc]) as a regular expression source. */
export function patternSource(pattern: string): string {
  let out = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*') out += '[^]*'
    else if (c === '?') out += '[^]'
    else if (c === '[' && pattern.indexOf(']', i + 2) > 0) {
      const e = pattern.indexOf(']', i + 2)
      out += `[${pattern.slice(i + 1, e).replace(/^!/, '^').replace(/\\/g, '\\\\').replace(/\[:(\w+):\]?/g, (_, n: string) => ({ digit: '0-9', alpha: 'A-Za-z', alnum: 'A-Za-z0-9', upper: 'A-Z', lower: 'a-z', space: '\\s' })[n] ?? '')}]`
      i = pattern.startsWith(':]]', e - 1) ? e + 1 : e
    } else if (c === '\\' && i + 1 < pattern.length) out += pattern[++i].replace(/[^\w]/, '\\$&')
    else out += c.replace(/[.*+?^${}()|[\]\\/]/, '\\$&')
  }
  return out
}

export const matchesPattern = (text: string, pattern: string) => new RegExp(`^${patternSource(pattern)}$`).test(text)

/** Joins the elements of "$@" and "${array[@]}" until the word is split. */
export const ELEMENT = '\u0002'

export function arrayEntries(env: Record<string, string>, name: string): [string, string][] {
  const out: [string, string][] = []
  for (const k of Object.keys(env)) if (k.startsWith(`${name}[`)) out.push([k.slice(name.length + 1, -1), env[k]])
  if (!out.length && env[name] !== undefined) out.push(['0', env[name]])
  return out
}

/** What ${expr} stands for. `sub` expands $variables inside the expression itself. */
export function parameter(expr: string, env: Record<string, string>, sub: (text: string) => string): string {
  const get = (name: string): string | undefined => {
    if (name === '@' || name === '*') return env['@']
    const m = /^(\w+)\[(.*)\]$/.exec(name)
    if (!m) return env[name] ?? env[`${name}[0]`]
    if (m[2] === '@' || m[2] === '*') return arrayEntries(env, m[1]).map(([, v]) => v).join(m[2] === '@' ? ELEMENT : ' ')
    const i = sub(m[2])
    const direct = env[`${m[1]}[${i}]`]
    if (direct !== undefined) return direct
    const list = arrayEntries(env, m[1])
    try {
      const n = arith(i, env)
      return n < 0 ? list[list.length + n]?.[1] : env[`${m[1]}[${n}]`]
    } catch {
      return undefined
    }
  }
  const NAME = String.raw`(\w+(?:\[[^\]]*\])?|[@*?#$!])`
  let m = /^#(\w+)\[[@*]\]$/.exec(expr)
  if (m) return String(arrayEntries(env, m[1]).length)
  if (expr === '#@' || expr === '#*' || expr === '#') return env['#'] ?? '0'
  m = new RegExp(`^#${NAME}$`).exec(expr)
  if (m) return String([...(get(m[1]) ?? '')].length)
  m = /^!(\w+)\[[@*]\]$/.exec(expr)
  if (m) return arrayEntries(env, m[1]).map(([k]) => k).join(ELEMENT)
  m = /^!(\w+)$/.exec(expr)
  if (m) return get(get(m[1]) ?? '') ?? ''
  m = new RegExp(`^${NAME}([^]*)$`).exec(expr)
  if (!m) throw new ScriptError(`\${${expr}}: bad substitution`)
  const [, name, rest] = m
  const v = get(name)
  if (!rest) return v ?? ''
  const op = /^(:?[-=+?])([^]*)$/.exec(rest)
  if (op) {
    const empty = op[1][0] === ':' ? !v : v === undefined
    const word = () => sub(op[2]).replace(/^(["'])([^]*)\1$/, '$2')
    switch (op[1].slice(-1)) {
      case '-':
        return empty ? word() : (v as string)
      case '=':
        if (empty) env[name] = word()
        return env[name]
      case '+':
        return empty ? '' : word()
      default:
        if (empty) throw new ScriptError(`${name}: ${word() || 'parameter null or not set'}`)
        return v as string
    }
  }
  const each = (f: (s: string) => string) => (v ?? '').split(ELEMENT).map(f).join(ELEMENT)
  const trim = /^(##?|%%?)([^]*)$/.exec(rest)
  if (trim) {
    const src = patternSource(sub(trim[2]).replace(/^(["'])([^]*)\1$/, '$2'))
    return each((s) => {
      const cuts = trim[1][0] === '#' ? Array.from({ length: s.length + 1 }, (_, i) => i) : Array.from({ length: s.length + 1 }, (_, i) => s.length - i)
      if (trim[1].length === 2) cuts.reverse()
      const re = new RegExp(`^${src}$`)
      for (const i of cuts) {
        if (trim[1][0] === '#' && re.test(s.slice(0, i))) return s.slice(i)
        if (trim[1][0] === '%' && re.test(s.slice(i))) return s.slice(0, i)
      }
      return s
    })
  }
  const repl = /^\/([/#%]?)((?:\\.|[^/])+)(?:\/([^]*))?$/.exec(rest)
  if (repl) {
    const src = patternSource(sub(repl[2]).replace(/^(["'])([^]*)\1$/, '$2')).replace(/\[\^\]\*/g, '[^]*')
    const re = new RegExp(`${repl[1] === '#' ? '^' : ''}${src}${repl[1] === '%' ? '$' : ''}`, repl[1] === '/' ? 'g' : '')
    const by = sub(repl[3] ?? '').replace(/^(["'])([^]*)\1$/, '$2')
    return each((s) => s.replace(re, () => by))
  }
  const part = /^:([^:]+)(?::([^]+))?$/.exec(rest)
  if (part) {
    const from = arith(sub(part[1]), env)
    const list = (v ?? '').includes(ELEMENT) ? (v ?? '').split(ELEMENT) : null
    const all: string | string[] = list ?? v ?? ''
    const start = from < 0 ? all.length + from : from
    const len = part[2] === undefined ? undefined : arith(sub(part[2]), env)
    const cut = all.slice(start, len === undefined ? undefined : len < 0 ? len : start + len)
    return typeof cut === 'string' ? cut : cut.join(ELEMENT)
  }
  if (rest === '^^') return each((s) => s.toUpperCase())
  if (rest === ',,') return each((s) => s.toLowerCase())
  if (rest === '^') return each((s) => s.charAt(0).toUpperCase() + s.slice(1))
  if (rest === ',') return each((s) => s.charAt(0).toLowerCase() + s.slice(1))
  throw new ScriptError(`\${${expr}}: bad substitution`)
}

export interface FileInfo {
  kind: 'file' | 'dir'
  size: number
  readable: boolean
  writable: boolean
  executable: boolean
  suid: boolean
  mtime: number
}

/** [ ... ], test ... and [[ ... ]]. `double` turns on patterns and =~. */
export function evalTest(args: string[], stat: (path: string) => FileInfo | null, double: boolean, env: Record<string, string>): boolean {
  let p = 0
  const int = (s: string): number => {
    if (double) return arith(s || '0', env)
    if (!/^\s*[-+]?\d+\s*$/.test(s)) throw new ScriptError(`[: ${s}: integer expression expected`)
    return Number(s)
  }
  const BINARY: Record<string, (a: string, b: string) => boolean> = {
    '=': (a, b) => (double ? matchesPattern(a, b) : a === b),
    '==': (a, b) => (double ? matchesPattern(a, b) : a === b),
    '!=': (a, b) => (double ? !matchesPattern(a, b) : a !== b),
    '<': (a, b) => a < b,
    '>': (a, b) => a > b,
    '=~': (a, b) => {
      const m = new RegExp(b.replace(/\[\[:(\w+):\]/g, (_, n: string) => `[${({ digit: '0-9', alpha: 'A-Za-z', alnum: 'A-Za-z0-9', space: '\\s' } as Record<string, string>)[n] ?? ''}`)).exec(a)
      m?.forEach((g, i) => (env[`BASH_REMATCH[${i}]`] = g ?? ''))
      return m !== null
    },
    '-eq': (a, b) => int(a) === int(b),
    '-ne': (a, b) => int(a) !== int(b),
    '-lt': (a, b) => int(a) < int(b),
    '-le': (a, b) => int(a) <= int(b),
    '-gt': (a, b) => int(a) > int(b),
    '-ge': (a, b) => int(a) >= int(b),
    '-nt': (a, b) => (stat(a)?.mtime ?? 0) > (stat(b)?.mtime ?? 0),
    '-ot': (a, b) => (stat(a)?.mtime ?? 0) < (stat(b)?.mtime ?? 0),
  }
  const UNARY: Record<string, (a: string) => boolean> = {
    '-z': (a) => a === '',
    '-n': (a) => a !== '',
    '-v': (a) => env[a] !== undefined,
    '-e': (a) => stat(a) !== null,
    '-a': (a) => stat(a) !== null,
    '-f': (a) => stat(a)?.kind === 'file',
    '-d': (a) => stat(a)?.kind === 'dir',
    '-s': (a) => (stat(a)?.size ?? 0) > 0,
    '-r': (a) => stat(a)?.readable ?? false,
    '-w': (a) => stat(a)?.writable ?? false,
    '-x': (a) => stat(a)?.executable ?? false,
    '-u': (a) => stat(a)?.suid ?? false,
    '-L': () => false,
    '-h': () => false,
    '-t': () => true,
  }
  const primary = (): boolean => {
    const a = args[p]
    if (a === undefined) return false
    if (a === '!' && p + 1 < args.length) {
      p++
      return !primary()
    }
    if (a === '(' && args.indexOf(')', p) > 0) {
      p++
      const v = or()
      p++
      return v
    }
    const op = args[p + 1]
    if (op !== undefined && BINARY[op] && p + 2 < args.length) {
      p += 3
      return BINARY[op](a, args[p - 1])
    }
    if (UNARY[a] && p + 1 < args.length) {
      p += 2
      return UNARY[a](args[p - 1])
    }
    p++
    return a !== ''
  }
  const and = (): boolean => {
    let v = primary()
    while (args[p] === '-a' || args[p] === '&&') {
      p++
      const r = primary()
      v = v && r
    }
    return v
  }
  const or = (): boolean => {
    let v = and()
    while (args[p] === '-o' || args[p] === '||') {
      p++
      const r = and()
      v = v || r
    }
    return v
  }
  const v = or()
  if (p < args.length) throw new ScriptError(double ? `conditional binary operator expected` : `[: too many arguments`)
  return v
}

/* ------------------------------ running ------------------------------ */

export interface Stdin {
  text: string
}
export interface Io {
  out(text: string, delay?: number): void
  err(text: string, delay?: number): void
  stdin: Stdin | null
  /** `out` isn't the screen but a pipe or a file. */
  piped?: boolean
}

/** What the runner needs from the shell. */
export interface ScriptHost {
  env: Record<string, string>
  functions: Record<string, { body: Part; docs: HereDoc[] }>
  /** Runs one pipeline of plain commands. */
  exec(text: string, io: Io, last: boolean): number
  /** Expands text into words, with splitting and file patterns. */
  words(text: string, io: Io): string[]
  /** Expands text into a single string. */
  word(text: string, io: Io): string
  /** Fills in $variables and nothing else, for arithmetic. */
  plain(text: string, io: Io): string
  redirect(tail: string, io: Io): { io: Io; close(): void } | null
  stat(path: string): FileInfo | null
  step(): void
  /** Runs `body` so that cd and variables don't leak out. */
  subshell(body: () => number): number
}

export function runItems(items: Item[], host: ScriptHost, io: Io, last = false, guarded = false): number {
  let code = Number(host.env['?'] ?? 0)
  items.forEach((item, i) => {
    if (i > 0 || item.op !== ';') {
      if (item.op === '&&' && code !== 0) return
      if (item.op === '||' && code === 0) return
    }
    host.step()
    code = runPipe(item.parts, host, io, last && i === items.length - 1)
    if (item.not) code = code === 0 ? 1 : 0
    host.env['?'] = String(code)
    const tested = item.not || guarded || (items[i + 1] !== undefined && items[i + 1].op !== ';')
    if (code !== 0 && host.env['-']?.includes('e') && !tested) throw new ExitSignal(code)
  })
  return code
}

function runPipe(parts: Part[], host: ScriptHost, io: Io, last: boolean): number {
  if (parts.every((p) => p.k === 'cmd')) return host.exec(parts.map((p) => (p as { text: string }).text).join(' | '), io, last)
  let stdin = io.stdin
  let code = 0
  parts.forEach((p, i) => {
    const end = i === parts.length - 1
    let buf = ''
    const mine: Io = { out: end ? io.out : (t) => (buf += t), err: io.err, stdin, piped: io.piped || !end }
    code = p.k === 'cmd' ? host.exec(p.text, mine, false) : runCompound(p, host, mine)
    stdin = { text: buf }
  })
  return code
}

export function runCompound(p: Part, host: ScriptHost, io: Io): number {
  if (p.k === 'cmd') return host.exec(p.text, io, false)
  if (!p.tail) return compound(p, host, io)
  const r = host.redirect(p.tail, io)
  if (!r) return 1
  try {
    return compound(p, host, r.io)
  } finally {
    r.close()
  }
}

/** Runs a loop body. Tells the loop whether to stop. */
function loopBody(body: Item[], host: ScriptHost, io: Io): { code: number; stop: boolean } {
  try {
    return { code: runItems(body, host, io), stop: false }
  } catch (e) {
    if (!(e instanceof LoopControl)) throw e
    if (e.levels > 1) throw new LoopControl(e.kind, e.levels - 1)
    return { code: 0, stop: e.kind === 'break' }
  }
}

function compound(p: Compound, host: ScriptHost, io: Io): number {
  switch (p.k) {
    case 'group':
      return p.sub ? host.subshell(() => runItems(p.body, host, io)) : runItems(p.body, host, io)
    case 'if':
      for (const arm of p.arms) if (runItems(arm.cond, host, io, false, true) === 0) return arm.body.length ? runItems(arm.body, host, io) : 0
      return p.orelse.length ? runItems(p.orelse, host, io) : 0
    case 'for': {
      let code = 0
      const list = p.words === null ? (host.env['@'] ? host.env['@'].split(ELEMENT) : []) : host.words(p.words, io)
      for (const w of list) {
        host.step()
        host.env[p.name] = w
        const r = loopBody(p.body, host, io)
        code = r.code
        if (r.stop) break
      }
      return code
    }
    case 'cfor': {
      let code = 0
      const [init, cond, step] = p.head
      arith(host.plain(init ?? '', io), host.env)
      while (!cond?.trim() || arith(host.plain(cond, io), host.env) !== 0) {
        host.step()
        const r = loopBody(p.body, host, io)
        code = r.code
        if (r.stop) break
        arith(host.plain(step ?? '', io), host.env)
      }
      return code
    }
    case 'while': {
      let code = 0
      while ((runItems(p.cond, host, io, false, true) === 0) !== p.until) {
        host.step()
        const r = loopBody(p.body, host, io)
        code = r.code
        if (r.stop) break
      }
      return code
    }
    case 'case': {
      const word = host.word(p.word, io)
      for (const arm of p.arms) {
        if (arm.patterns.some((x) => matchesPattern(word, host.word(x.replace(/(["'])([^]*?)\1/g, (_, _q, s: string) => s.replace(/[*?[\]]/g, '\\\\$&')).replace(/^#/, '\\#'), io)))) {
          return arm.body.length ? runItems(arm.body, host, io) : 0
        }
      }
      return 0
    }
    case 'func':
      host.functions[p.name] = { body: p.body, docs: [] }
      return 0
    case 'test': {
      const raw = p.text.match(/(?:"(?:\\[^]|[^"\\])*"|'[^']*'|\$\((?:[^()]|\([^()]*\))*\)|\$\{[^}]*\}|\\[^]|[^\s"'\\])+/g) ?? []
      let regex = false
      const args = raw.map((w) => {
        if (/^(&&|\|\||[()!<>]|-\w+|==?|!=)$/.test(w)) return w
        if (w === '=~') {
          regex = true
          return w
        }
        const plain = regex && !/["']/.test(w) ? w.replace(/\\/g, '\\\\') : w
        regex = false
        return host.word(plain, io)
      })
      return evalTest(args, (path) => host.stat(path), true, host.env) ? 0 : 1
    }
    case 'arith':
      return arith(host.plain(p.text, io), host.env) !== 0 ? 0 : 1
    case 'array': {
      const env = host.env
      if (!p.append) {
        for (const [k] of arrayEntries(env, p.name)) delete env[`${p.name}[${k}]`]
        delete env[p.name]
      }
      const keyed = [...p.text.matchAll(/\[([^\]]+)\]=("[^"]*"|'[^']*'|\S+)/g)]
      if (keyed.length) for (const [, k, v] of keyed) env[`${p.name}[${host.word(k, io)}]`] = host.word(v, io)
      else {
        let next = arrayEntries(env, p.name).reduce((n, [k]) => Math.max(n, Number(k) + 1 || 0), 0)
        for (const w of host.words(p.text.replace(/\n/g, ' '), io)) env[`${p.name}[${next++}]`] = w
      }
      return 0
    }
  }
}
