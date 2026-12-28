// Text tools for scripts and log work (sed, awk, jq, xargs, diff...) and the account commands (sudo, su).
import { absPath, errMessage, posixToJs, splitLines } from './commands'
import { derive, type CmdContext, type CommandFn, type Session } from './context'
import { formatDate } from './dates'
import { patternSource } from './script'
import { modeBits, sizeOf, type VNode } from './vfs'

const READ_ERROR = Symbol('read error')

/** Text of the named files, or what was piped in. Problems are reported and skipped. */
function inputs(ctx: CmdContext, files: string[]): { name: string; text: string }[] | typeof READ_ERROR {
  if (!files.length || (files.length === 1 && files[0] === '-')) {
    const text = ctx.stdin
    if (text === null) {
      ctx.err(`${ctx.name}: no input. Give it a file, or send it text with a pipe:  cat file | ${ctx.name} ...\n`)
      return READ_ERROR
    }
    return [{ name: '-', text }]
  }
  const out: { name: string; text: string }[] = []
  for (const f of files) {
    try {
      out.push({ name: f, text: f === '-' ? (ctx.stdin ?? '') : ctx.session.vfs.readFile(absPath(ctx, f)) })
    } catch (e) {
      ctx.err(`${ctx.name}: ${f}: ${errMessage(e)}\n`)
    }
  }
  return out.length ? out : READ_ERROR
}

/* ------------------------------ sed ------------------------------ */

type Address = { line: number } | { last: true } | { re: RegExp }
interface SedCommand {
  from: Address | null
  to: Address | null
  not: boolean
  name: string
  re?: RegExp
  text: string
  print: boolean
  nth: number
  body?: SedCommand[]
  active: boolean
}

function parseSed(src: string, extended: boolean): SedCommand[] {
  let i = 0
  const until = (d: string): string => {
    let s = ''
    while (i < src.length && src[i] !== d) {
      if (src[i] === '\\' && src[i + 1] === d) {
        s += d
        i += 2
      } else if (src[i] === '\\') {
        s += src.slice(i, i + 2)
        i += 2
      } else s += src[i++]
    }
    if (i >= src.length) throw new Error(`-e expression #1, char ${src.length}: unterminated address regex`)
    i++
    return s
  }
  const address = (): Address | null => {
    const n = /^\d+/.exec(src.slice(i))
    if (n) {
      i += n[0].length
      return { line: Number(n[0]) }
    }
    if (src[i] === '$') {
      i++
      return { last: true }
    }
    if (src[i] === '/' || src[i] === '\\') {
      const d = src[i] === '\\' ? src[++i] : '/'
      i++
      const re = until(d)
      const flag = src[i] === 'I' ? (i++, 'i') : ''
      return { re: new RegExp(posixToJs(re, extended), flag) }
    }
    return null
  }
  const block = (nested: boolean): SedCommand[] => {
    const out: SedCommand[] = []
    for (;;) {
      while (/[\s;]/.test(src[i] ?? '')) i++
      if (i >= src.length) {
        if (nested) throw new Error('-e expression #1, char 0: unmatched `{\'')
        return out
      }
      if (src[i] === '}') {
        i++
        return out
      }
      const from = address()
      let to: Address | null = null
      if (from && src[i] === ',') {
        i++
        to = address()
      }
      while (src[i] === ' ') i++
      const not = src[i] === '!' && !!++i
      while (src[i] === ' ') i++
      const name = src[i++]
      // `0,/x/` starts before the first line, so a match in line 1 already ends the range.
      const active = !!from && 'line' in from && from.line === 0 && !!to && 're' in to
      const c: SedCommand = { from, to, not, name, text: '', print: false, nth: 1, active }
      if (name === '{') c.body = block(true)
      else if (name === 's') {
        const d = src[i++]
        const re = until(d)
        c.text = until(d)
        const flags = /^[gpiI\d]*/.exec(src.slice(i))?.[0] ?? ''
        i += flags.length
        c.re = new RegExp(posixToJs(re, extended), `g${/i/i.test(flags) ? 'i' : ''}`)
        c.print = flags.includes('p')
        c.nth = flags.includes('g') ? 0 : Number(/\d+/.exec(flags)?.[0] ?? 1)
      } else if (name === 'y') {
        const d = src[i++]
        c.text = `${until(d)}\n${until(d)}`
      } else if (name === 'a' || name === 'i' || name === 'c') {
        const rest = /^\\?\s*([^\n]*)/.exec(src.slice(i)) as RegExpExecArray
        i += rest[0].length
        c.text = rest[1]
      } else if (!'pdq=nN'.includes(name ?? ' ')) throw new Error(`-e expression #1, char ${i}: unknown command: \`${name ?? ''}'`)
      out.push(c)
    }
  }
  return block(false)
}

const sed: CommandFn = (ctx) => {
  let quiet = false
  let extended = false
  let inPlace: string | null = null
  const scripts: string[] = []
  const files: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (a === '-n' || a === '--quiet') quiet = true
    else if (a === '-E' || a === '-r') extended = true
    else if (a === '-e') scripts.push(ctx.args[++i] ?? '')
    else if (/^-n[Er]$|^-[Er]n$/.test(a)) quiet = extended = true
    else if (a.startsWith('-i')) inPlace = a.slice(2)
    else if (a.startsWith('--in-place')) inPlace = a.split('=')[1] ?? ''
    else if (a === '-s' || a === '-u') continue
    else if (!scripts.length && !files.length && a !== '-') scripts.push(a)
    else files.push(a)
  }
  if (!scripts.length) {
    ctx.err('Usage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n')
    return 1
  }
  const src = inputs(ctx, files)
  if (src === READ_ERROR) return 2
  const run = (text: string): string => {
    const program = parseSed(scripts.join('\n'), extended)
    const lines = splitLines(text)
    let out = ''
    let n = 0
    let quit = false
    const hit = (a: Address, line: string) => ('line' in a ? a.line === n : 'last' in a ? n === lines.length : a.re.test(line))
    while (n < lines.length && !quit) {
      let line = lines[n++]
      let after = ''
      let deleted = false
      const apply = (cmds: SedCommand[]) => {
        for (const c of cmds) {
          if (deleted || quit) return
          let on = true
          if (c.from && c.to) {
            if (c.active) {
              if (hit(c.to, line) || ('line' in c.to && n >= c.to.line)) c.active = false
            } else if (hit(c.from, line)) c.active = !('line' in c.to && c.to.line <= n)
            else on = false
          } else if (c.from) on = hit(c.from, line)
          if (on === c.not) continue
          switch (c.name) {
            case '{':
              apply(c.body as SedCommand[])
              break
            case 's': {
              let k = 0
              let changed = false
              line = line.replace(c.re as RegExp, (...m) => {
                k++
                if (c.nth !== 0 && k !== c.nth) return m[0]
                changed = true
                let mode = ''
                return c.text.replace(/\\([1-9nt&\\ULE])|&|[^\\&]+|\\(.)/g, (t, e: string | undefined, lit: string | undefined) => {
                  if (e === 'U' || e === 'L' || e === 'E') {
                    mode = e
                    return ''
                  }
                  const v = t === '&' ? m[0] : lit !== undefined ? lit : e === undefined ? t : e === 'n' ? '\n' : e === 't' ? '\t' : e === '&' || e === '\\' ? e : ((m[Number(e)] as string | undefined) ?? '')
                  return mode === 'U' ? v.toUpperCase() : mode === 'L' ? v.toLowerCase() : v
                })
              })
              if (changed && c.print) out += line + '\n'
              break
            }
            case 'y': {
              const [a, b] = c.text.split('\n')
              line = [...line].map((ch) => (a.includes(ch) ? b[a.indexOf(ch)] : ch)).join('')
              break
            }
            case 'p':
              out += line + '\n'
              break
            case 'd':
              deleted = true
              break
            case 'q':
              quit = true
              break
            case '=':
              out += `${n}\n`
              break
            case 'i':
              out += c.text + '\n'
              break
            case 'a':
              after += c.text + '\n'
              break
            case 'c':
              deleted = true
              if (!c.active) out += c.text + '\n'
              break
            case 'n':
              if (!quiet) out += line + '\n'
              if (n < lines.length) line = lines[n++]
              else deleted = true
              break
            case 'N':
              if (n < lines.length) line += '\n' + lines[n++]
          }
        }
      }
      apply(program)
      if (!deleted && !quiet) out += line + '\n'
      out += after
    }
    return out
  }
  try {
    if (inPlace !== null) {
      for (const { name, text } of src) {
        const abs = absPath(ctx, name)
        if (inPlace) ctx.session.vfs.writeFile(abs + inPlace, text)
        ctx.session.vfs.writeFile(abs, run(text))
      }
    } else ctx.out(run(src.map((s) => (s.text && !s.text.endsWith('\n') ? s.text + '\n' : s.text)).join('')))
    return 0
  } catch (e) {
    ctx.err(`sed: ${errMessage(e)}\n`)
    return 1
  }
}

/* ------------------------------ awk ------------------------------ */

type AVal = string | number
type AExpr = (r: Awk) => AVal
type AStmt = (r: Awk) => void
class AwkJump {
  kind: 'next' | 'exit' | 'break' | 'continue' | 'return'
  value: AVal
  constructor(kind: 'next' | 'exit' | 'break' | 'continue' | 'return', value: AVal = 0) {
    this.kind = kind
    this.value = value
  }
}

const isNum = (v: AVal) => typeof v === 'number' || /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/.test(v)
const num = (v: AVal): number => (typeof v === 'number' ? v : parseFloat(/^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(v)?.[0] ?? '0'))
const str = (v: AVal): string => (typeof v === 'string' ? v : Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6))))
/** A value that came from the input compares as a number when it looks like one. */
const truthy = (v: AVal) => (typeof v === 'number' ? v !== 0 : isNum(v) ? num(v) !== 0 : v !== '')

export function sprintf(fmt: string, args: AVal[]): string {
  let k = 0
  return fmt.replace(/%([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d+))?([diouxXeEfgGcs%])/g, (_, flags: string, w: string | undefined, p: string | undefined, c: string) => {
    if (c === '%') return '%'
    const width = w === '*' ? num(args[k++] ?? 0) : Number(w ?? 0)
    const prec = p === '*' ? num(args[k++] ?? 0) : p === undefined ? undefined : Number(p)
    const v = args[k++] ?? ''
    let s: string
    if (c === 's') s = prec === undefined ? str(v) : str(v).slice(0, prec)
    else if (c === 'c') s = typeof v === 'number' ? String.fromCharCode(v) : str(v).charAt(0)
    else {
      const n = num(v)
      if ('diu'.includes(c)) s = String(Math.trunc(n))
      else if (c === 'o') s = Math.trunc(n).toString(8)
      else if (c === 'x') s = Math.trunc(n).toString(16)
      else if (c === 'X') s = Math.trunc(n).toString(16).toUpperCase()
      else if (c === 'e' || c === 'E') s = n.toExponential(prec ?? 6).replace(/e([-+])(\d)$/, 'e$10$2')
      else if (c === 'f') s = n.toFixed(prec ?? 6)
      else s = String(Number(n.toPrecision(prec ?? 6)))
      if (flags.includes('+') && n >= 0) s = `+${s}`
    }
    if (s.length >= width) return s
    if (flags.includes('-')) return s.padEnd(width)
    return flags.includes('0') && c !== 's' ? (s.startsWith('-') ? `-${s.slice(1).padStart(width - 1, '0')}` : s.padStart(width, '0')) : s.padStart(width)
  })
}

class Awk {
  vars: Record<string, AVal> = { FS: ' ', OFS: ' ', ORS: '\n', NR: 0, NF: 0, FNR: 0, RS: '\n', SUBSEP: '\x1c', FILENAME: '', RSTART: 0, RLENGTH: -1 }
  arrays: Record<string, Map<string, AVal>> = {}
  funcs: Record<string, { params: string[]; body: AStmt }> = {}
  fields: string[] = ['']
  out: (s: string) => void = () => {}
  files: Record<string, string> = {}
  ctx!: CmdContext
  lines: string[] = []
  steps = 0

  split(s: string, fs: string): string[] {
    if (fs === ' ') return s.trim() ? s.trim().split(/\s+/) : []
    if (s === '') return []
    return fs.length === 1 && fs !== ' ' ? s.split(fs) : s.split(new RegExp(posixToJs(fs, true)))
  }
  record(line: string) {
    this.fields = [line, ...this.split(line, str(this.vars.FS))]
    this.vars.NF = this.fields.length - 1
  }
  field(n: number): string {
    return this.fields[n] ?? ''
  }
  setField(n: number, v: string) {
    if (n === 0) {
      this.record(v)
      return
    }
    while (this.fields.length <= n) this.fields.push('')
    this.fields[n] = v
    this.vars.NF = this.fields.length - 1
    this.fields[0] = this.fields.slice(1).join(str(this.vars.OFS))
  }
  array(name: string): Map<string, AVal> {
    return (this.arrays[name] ??= new Map())
  }
  tick() {
    if (++this.steps > 2_000_000) throw new Error('stopped: is there an endless loop?')
  }
}

/** Compiles an awk program into closures. */
function parseAwk(src: string): { begin: AStmt[]; end: AStmt[]; rules: { test: ((r: Awk) => boolean) | null; body: AStmt }[]; funcs: Awk['funcs'] } {
  const toks: { t: string; v: string; nl: boolean; sp: boolean }[] = []
  let i = 0
  let nl = false
  let sp = false
  while (i < src.length) {
    const rest = src.slice(i)
    const ws = /^(?:[ \t\r]|\\\n)+|^#[^\n]*/.exec(rest)
    if (ws) {
      i += ws[0].length
      sp = true
      continue
    }
    if (rest[0] === '\n') {
      nl = true
      i++
      continue
    }
    const prev = toks[toks.length - 1]
    const regexOk = !prev || !(prev.t === 'num' || prev.t === 'str' || prev.t === 'name' || prev.v === ')' || prev.v === ']' || prev.v === '$')
    let m = regexOk ? /^\/((?:\\.|\[[^\]]*\]|[^/\\\n])+)\//.exec(rest) : null
    let t = 're'
    if (!m) {
      m = /^"((?:\\.|[^"\\])*)"/.exec(rest)
      t = 'str'
    }
    if (!m) {
      m = /^(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)/.exec(rest)
      t = 'num'
    }
    if (!m) {
      m = /^([A-Za-z_]\w*)/.exec(rest)
      t = 'name'
    }
    if (!m) {
      m = /^(\+\+|--|\+=|-=|\*=|\/=|%=|\^=|==|<=|>=|!=|!~|&&|\|\||>>|[-+*/%^!<>~?:=,;(){}[\]$|])/.exec(rest)
      t = 'op'
    }
    if (!m) throw new Error(`cmd. line:1: ${src.trim()}\nawk: cmd. line:1: ^ syntax error`)
    toks.push({ t, v: t === 'op' ? m[0] : m[1], nl, sp })
    nl = sp = false
    i += m[0].length
  }
  let p = 0
  const fail = (): never => {
    throw new Error(`cmd. line:1: syntax error near \`${toks[p]?.v ?? 'end of program'}'`)
  }
  const is = (v: string) => toks[p]?.t === 'op' && toks[p].v === v
  const kw = (v: string) => toks[p]?.t === 'name' && toks[p].v === v
  const eat = (v: string) => (is(v) ? (p++, true) : false)
  const need = (v: string) => {
    if (!eat(v)) fail()
  }
  const unesc = (s: string) => s.replace(/\\(.)/g, (_, c: string) => ({ n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/' })[c] ?? `\\${c}`)
  const reOf = (e: AExpr & { re?: RegExp }) => (r: Awk) => e.re ?? new RegExp(posixToJs(str(e(r)), true))
  type LValue = AExpr & { set?: (r: Awk, v: AVal) => void; re?: RegExp }

  const args = (): (LValue & { arr?: string })[] => {
    const out: (LValue & { arr?: string })[] = []
    need('(')
    while (!is(')')) {
      const name = toks[p]?.t === 'name' && (toks[p + 1]?.v === ',' || toks[p + 1]?.v === ')') ? toks[p].v : undefined
      const e = expr() as LValue & { arr?: string }
      e.arr = name
      out.push(e)
      if (!eat(',')) break
    }
    need(')')
    return out
  }
  const BUILTINS = new Set(['length', 'substr', 'index', 'split', 'sub', 'gsub', 'match', 'sprintf', 'tolower', 'toupper', 'int', 'sqrt', 'exp', 'log', 'sin', 'cos', 'rand', 'srand', 'system', 'strftime', 'systime', 'close', 'strtonum'])
  const builtin = (name: string): AExpr => {
    if (name === 'length' && !is('(')) return (r) => r.field(0).length
    const a = args()
    const s = (r: Awk, k: number) => str(a[k](r))
    switch (name) {
      case 'length':
        return (r) => (!a.length ? r.field(0).length : a[0].arr && r.arrays[a[0].arr] ? r.arrays[a[0].arr].size : s(r, 0).length)
      case 'substr':
        return (r) => {
          const from = Math.round(num(a[1](r)))
          const end = a[2] ? from + Math.round(num(a[2](r))) : Infinity
          return s(r, 0).slice(Math.max(0, from - 1), Math.max(0, end - 1))
        }
      case 'index':
        return (r) => s(r, 0).indexOf(s(r, 1)) + 1
      case 'split':
        return (r) => {
          const parts = r.split(s(r, 0), a[2] ? (a[2].re ? a[2].re.source : s(r, 2)) : str(r.vars.FS))
          const arr = new Map<string, AVal>()
          parts.forEach((x, k) => arr.set(String(k + 1), x))
          r.arrays[a[1].arr as string] = arr
          return parts.length
        }
      case 'sub':
      case 'gsub':
        return (r) => {
          const re = reOf(a[0])(r)
          let n = 0
          const by = s(r, 1)
          const target = a[2]?.set ? a[2] : null
          const before = target ? str(target(r)) : r.field(0)
          const after = before.replace(new RegExp(re.source, name === 'gsub' ? 'g' : ''), (m) => {
            n++
            return by.replace(/\\&|&/g, (x) => (x === '&' ? m : '&'))
          })
          if (n) {
            if (target?.set) target.set(r, after)
            else r.setField(0, after)
          }
          return n
        }
      case 'match':
        return (r) => {
          const m = reOf(a[1])(r).exec(s(r, 0))
          r.vars.RSTART = m ? m.index + 1 : 0
          r.vars.RLENGTH = m ? m[0].length : -1
          if (m && a[2]?.arr) r.arrays[a[2].arr] = new Map(m.map((g, k) => [String(k), g ?? '']))
          return r.vars.RSTART
        }
      case 'sprintf':
        return (r) => sprintf(s(r, 0), a.slice(1).map((x) => x(r)))
      case 'tolower':
        return (r) => s(r, 0).toLowerCase()
      case 'toupper':
        return (r) => s(r, 0).toUpperCase()
      case 'int':
        return (r) => Math.trunc(num(a[0](r)))
      case 'strtonum':
        return (r) => Number(s(r, 0)) || 0
      case 'rand':
        return () => Math.random()
      case 'srand':
      case 'close':
        return () => 0
      case 'systime':
        return () => Math.floor(Date.now() / 1000)
      case 'strftime':
        return (r) => formatDate(new Date(num(a[1]?.(r) ?? Date.now() / 1000) * 1000), a.length ? s(r, 0) : '%a %b %e %H:%M:%S UTC %Y')
      case 'system':
        return (r) => r.ctx.shell.runLine(s(r, 0), r.ctx.session, (t) => r.out(t))
      default:
        return (r) => (Math as unknown as Record<string, (n: number) => number>)[name](num(a[0](r)))
    }
  }

  const primary = (): LValue => {
    const t = toks[p]
    if (!t) return fail()
    p++
    if (t.t === 'num') return () => Number(t.v)
    if (t.t === 'str') {
      const v = unesc(t.v)
      return () => v
    }
    if (t.t === 're') {
      const re = new RegExp(posixToJs(t.v.replace(/\\\//g, '/'), true))
      const e: LValue = (r) => (re.test(r.field(0)) ? 1 : 0)
      e.re = re
      return e
    }
    if (t.v === '(') {
      const list = [expr()]
      while (eat(',')) list.push(expr())
      need(')')
      if (list.length > 1 && kw('in')) {
        p++
        const name = toks[p++].v
        return (r) => (r.array(name).has(list.map((e) => str(e(r))).join(str(r.vars.SUBSEP))) ? 1 : 0)
      }
      return (r) => list[0](r)
    }
    if (t.v === '$') {
      const e = is('++') || is('--') || is('-') ? unary() : primary()
      const f: LValue = (r) => r.field(num(e(r)))
      f.set = (r, v) => r.setField(num(e(r)), str(v))
      return f
    }
    if (t.v === '-' || t.v === '+' || t.v === '!') {
      const e = unary()
      return t.v === '!' ? (r) => (truthy(e(r)) ? 0 : 1) : (r) => (t.v === '-' ? -num(e(r)) : num(e(r)))
    }
    if (t.v === '++' || t.v === '--') {
      const e = primary()
      return (r) => {
        const v = num(e(r)) + (t.v === '++' ? 1 : -1)
        e.set?.(r, v)
        return v
      }
    }
    if (t.t !== 'name') {
      p--
      return fail()
    }
    if (BUILTINS.has(t.v)) return builtin(t.v)
    if (t.v === 'getline') return (r) => (r.lines.length ? (r.record(r.lines.shift() as string), 1) : 0)
    if (is('(') && !toks[p].sp) {
      const a = args()
      return (r) => {
        const f = r.funcs[t.v]
        if (!f) throw new Error(`cmd. line:1: function \`${t.v}' not defined`)
        const saved = f.params.map((x) => [x, r.vars[x], r.arrays[x]] as const)
        const vals = a.map((e) => (e.arr && r.arrays[e.arr] ? r.arrays[e.arr] : e(r)))
        f.params.forEach((x, k) => {
          delete r.vars[x]
          delete r.arrays[x]
          const v = vals[k]
          if (v instanceof Map) r.arrays[x] = v
          else if (v !== undefined) r.vars[x] = v
        })
        try {
          f.body(r)
          return ''
        } catch (e) {
          if (e instanceof AwkJump && e.kind === 'return') return e.value
          throw e
        } finally {
          for (const [x, v, m] of saved) {
            if (v === undefined) delete r.vars[x]
            else r.vars[x] = v
            if (m === undefined) delete r.arrays[x]
            else r.arrays[x] = m
          }
        }
      }
    }
    if (is('[')) {
      p++
      const keys = [expr()]
      while (eat(',')) keys.push(expr())
      need(']')
      const key = (r: Awk) => keys.map((e) => str(e(r))).join(str(r.vars.SUBSEP))
      const f: LValue = (r) => {
        const a = r.array(t.v)
        const k = key(r)
        if (!a.has(k)) a.set(k, '')
        return a.get(k) as AVal
      }
      f.set = (r, v) => r.array(t.v).set(key(r), v)
      return f
    }
    const f: LValue = (r) => r.vars[t.v] ?? ''
    f.set = (r, v) => {
      r.vars[t.v] = v
      if (t.v === 'NF') r.setField(0, r.fields.slice(1, num(v) + 1).join(str(r.vars.OFS)))
    }
    return f
  }
  const postfix = (): LValue => {
    const e = primary()
    if (e.set && (is('++') || is('--')) && !toks[p].nl) {
      const d = toks[p++].v === '++' ? 1 : -1
      return (r) => {
        const v = num(e(r))
        e.set?.(r, v + d)
        return v
      }
    }
    return e
  }
  const power = (): LValue => {
    const a = postfix()
    if (!is('^')) return a
    p++
    const b = unary()
    return (r) => num(a(r)) ** num(b(r))
  }
  const unary = (): LValue => power()
  const arithmetic = (ops: string[], next: () => LValue): (() => LValue) => () => {
    let a = next()
    while (toks[p]?.t === 'op' && ops.includes(toks[p].v) && !toks[p].nl) {
      const op = toks[p++].v
      const l = a
      const b = next()
      a = (r) => {
        const x = num(l(r))
        const y = num(b(r))
        if ((op === '/' || op === '%') && y === 0) throw new Error('cmd. line:1: (FILENAME=- FNR=1) fatal: division by zero attempted')
        return op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : x % y
      }
    }
    return a
  }
  const mul = arithmetic(['*', '/', '%'], unary)
  const add = arithmetic(['+', '-'], mul)
  const concat = (): LValue => {
    let a = add()
    while (toks[p] && !toks[p].nl && (toks[p].t === 'num' || toks[p].t === 'str' || (toks[p].t === 'name' && toks[p].v !== 'in') || ['$', '(', '!', '-', '++', '--'].includes(toks[p].v)) && !is('!~') && !(is('!') && toks[p + 1]?.v === '~')) {
      const l = a
      const b = add()
      a = (r) => str(l(r)) + str(b(r))
    }
    return a
  }
  let noIn = false
  let noGt = false
  const compare = (): LValue => {
    const a = concat()
    const op = toks[p]?.t === 'op' ? toks[p].v : ''
    if (!['<', '<=', '==', '!=', '>=', '>'].includes(op) || (op === '>' && noGt)) return a
    p++
    const b = concat()
    return (r) => {
      const x = a(r)
      const y = b(r)
      const c = isNum(x) && isNum(y) ? num(x) - num(y) : str(x) < str(y) ? -1 : str(x) > str(y) ? 1 : 0
      return (op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '==' ? c === 0 : op === '!=' ? c !== 0 : op === '>=' ? c >= 0 : c > 0) ? 1 : 0
    }
  }
  const matchLevel = (): LValue => {
    let a = compare()
    while (is('~') || is('!~')) {
      const not = toks[p++].v === '!~'
      const l = a
      const re = reOf(compare())
      a = (r) => (re(r).test(str(l(r))) !== not ? 1 : 0)
    }
    while (!noIn && kw('in')) {
      p++
      const name = toks[p++].v
      const l = a
      a = (r) => (r.array(name).has(str(l(r))) ? 1 : 0)
    }
    return a
  }
  const logic = (): LValue => {
    let a = matchLevel()
    for (;;) {
      if (is('&&')) {
        p++
        const l = a
        const b = matchLevel()
        a = (r) => (truthy(l(r)) && truthy(b(r)) ? 1 : 0)
      } else if (is('||')) {
        p++
        const l = a
        const b = and()
        a = (r) => (truthy(l(r)) || truthy(b(r)) ? 1 : 0)
      } else return a
    }
  }
  const and = (): LValue => {
    let a = matchLevel()
    while (is('&&')) {
      p++
      const l = a
      const b = matchLevel()
      a = (r) => (truthy(l(r)) && truthy(b(r)) ? 1 : 0)
    }
    return a
  }
  const expr = (): LValue => {
    const a = logic()
    if (is('?')) {
      p++
      const yes = expr()
      need(':')
      const no = expr()
      return (r) => (truthy(a(r)) ? yes(r) : no(r))
    }
    if (a.set && toks[p]?.t === 'op' && /^([-+*/%^])?=$/.test(toks[p].v)) {
      const op = toks[p++].v
      const b = expr()
      return (r) => {
        const v = b(r)
        const x = op === '=' ? 0 : num(a(r))
        const y = op === '=' ? v : op === '+=' ? x + num(v) : op === '-=' ? x - num(v) : op === '*=' ? x * num(v) : op === '/=' ? x / num(v) : op === '%=' ? x % num(v) : x ** num(v)
        a.set?.(r, y)
        return y
      }
    }
    return a
  }

  const block = (): AStmt => {
    need('{')
    const body: AStmt[] = []
    while (!is('}')) {
      if (p >= toks.length) fail()
      if (eat(';')) continue
      body.push(stmt())
    }
    p++
    return (r) => {
      for (const s of body) s(r)
    }
  }
  const body = (): AStmt => {
    if (is('{')) return block()
    if (eat(';')) return () => {}
    return stmt()
  }
  const loop = (r: Awk, s: AStmt): boolean => {
    r.tick()
    try {
      s(r)
      return true
    } catch (e) {
      if (e instanceof AwkJump && e.kind === 'continue') return true
      if (e instanceof AwkJump && e.kind === 'break') return false
      throw e
    }
  }
  const stmt = (): AStmt => {
    if (is('{')) return block()
    const t = toks[p]
    if (t.t === 'name') {
      switch (t.v) {
        case 'print':
        case 'printf': {
          p++
          const list: AExpr[] = []
          noGt = true
          const wrapped = is('(') && closesStatement()
          if (wrapped) p++
          if (!(is(';') || is('}') || is('>') || is('>>') || is('|') || is(')') || toks[p] === undefined || (toks[p].nl && !wrapped))) {
            do list.push(expr())
            while (eat(','))
          }
          if (wrapped) need(')')
          noGt = false
          let dest: { op: string; to: AExpr } | null = null
          if (is('>') || is('>>') || is('|')) dest = { op: toks[p++].v, to: concat() }
          const make = (r: Awk) => (t.v === 'printf' ? sprintf(str(list[0](r)), list.slice(1).map((e) => e(r))) : (list.length ? list.map((e) => str(e(r))).join(str(r.vars.OFS)) : r.field(0)) + str(r.vars.ORS))
          return (r) => {
            if (!dest) r.out(make(r))
            else {
              const key = (dest.op === '|' ? '|' : '') + str(dest.to(r))
              if (dest.op === '>>' && r.files[key] === undefined) {
                try {
                  r.files[key] = r.ctx.session.vfs.readFile(absPath(r.ctx, key))
                } catch {
                  r.files[key] = ''
                }
              }
              r.files[key] = (r.files[key] ?? '') + make(r)
            }
          }
        }
        case 'if': {
          p++
          need('(')
          const c = expr()
          need(')')
          const yes = body()
          const save = p
          while (eat(';')) continue
          if (kw('else')) {
            p++
            const no = body()
            return (r) => (truthy(c(r)) ? yes(r) : no(r))
          }
          p = save
          return (r) => {
            if (truthy(c(r))) yes(r)
          }
        }
        case 'while': {
          p++
          need('(')
          const c = expr()
          need(')')
          const b = body()
          return (r) => {
            while (truthy(c(r))) if (!loop(r, b)) break
          }
        }
        case 'do': {
          p++
          const b = body()
          while (eat(';')) continue
          if (!kw('while')) fail()
          p++
          need('(')
          const c = expr()
          need(')')
          return (r) => {
            do if (!loop(r, b)) break
            while (truthy(c(r)))
          }
        }
        case 'for': {
          p++
          need('(')
          if (toks[p]?.t === 'name' && toks[p + 1]?.v === 'in' && toks[p + 3]?.v === ')') {
            const name = toks[p].v
            const arr = toks[p + 2].v
            p += 4
            const b = body()
            return (r) => {
              for (const k of [...r.array(arr).keys()]) {
                r.vars[name] = k
                if (!loop(r, b)) break
              }
            }
          }
          noIn = true
          const init = is(';') ? null : expr()
          noIn = false
          need(';')
          const c = is(';') ? null : expr()
          need(';')
          const step = is(')') ? null : expr()
          need(')')
          const b = body()
          return (r) => {
            init?.(r)
            while (!c || truthy(c(r))) {
              if (!loop(r, b)) break
              step?.(r)
            }
          }
        }
        case 'next':
        case 'break':
        case 'continue': {
          p++
          const kind = t.v
          return () => {
            throw new AwkJump(kind)
          }
        }
        case 'exit':
        case 'return': {
          p++
          const v = is(';') || is('}') || !toks[p] || toks[p].nl ? null : expr()
          const kind = t.v
          return (r) => {
            throw new AwkJump(kind, v ? v(r) : 0)
          }
        }
        case 'delete': {
          p++
          const name = toks[p++].v
          if (!is('[')) return (r) => r.array(name).clear()
          p++
          const keys = [expr()]
          while (eat(',')) keys.push(expr())
          need(']')
          return (r) => {
            r.array(name).delete(keys.map((k) => str(k(r))).join(str(r.vars.SUBSEP)))
          }
        }
      }
    }
    const e = expr()
    return (r) => {
      e(r)
    }
  }
  /** `print (a, b)` groups the list, but `print (a) b` doesn't. */
  const closesStatement = (): boolean => {
    let depth = 0
    for (let k = p; k < toks.length; k++) {
      if (toks[k].v === '(' && toks[k].t === 'op') depth++
      if (toks[k].v === ')' && toks[k].t === 'op' && --depth === 0) {
        const n = toks[k + 1]
        return !n || n.nl || (n.t === 'op' && [';', '}', '>', '>>', '|'].includes(n.v))
      }
    }
    return false
  }

  const out: ReturnType<typeof parseAwk> = { begin: [], end: [], rules: [], funcs: {} }
  while (p < toks.length) {
    if (eat(';')) continue
    if (kw('function') || kw('func')) {
      p++
      const name = toks[p++].v
      need('(')
      const params: string[] = []
      while (!eat(')')) {
        params.push(toks[p++].v)
        eat(',')
      }
      out.funcs[name] = { params, body: block() }
    } else if (kw('BEGIN') || kw('END')) {
      const list = toks[p++].v === 'BEGIN' ? out.begin : out.end
      list.push(block())
    } else {
      let test: ((r: Awk) => boolean) | null = null
      if (!is('{')) {
        const a = expr()
        test = (r) => truthy(a(r))
        if (eat(',')) {
          const b = expr()
          let on = false
          test = (r) => {
            if (!on && !truthy(a(r))) return false
            on = !truthy(b(r))
            return true
          }
        }
      }
      out.rules.push({ test, body: is('{') ? block() : (r) => r.out(r.field(0) + str(r.vars.ORS)) })
    }
  }
  return out
}

const awk: CommandFn = (ctx) => {
  const r = new Awk()
  r.ctx = ctx
  let program: string | null = null
  const files: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    const assign = (s: string) => {
      const eq = s.indexOf('=')
      r.vars[s.slice(0, eq)] = s.slice(eq + 1).replace(/\\t/g, '\t').replace(/\\n/g, '\n')
    }
    if (a === '-F') r.vars.FS = (ctx.args[++i] ?? ' ').replace(/^\\t$|^t$/, '\t')
    else if (a.startsWith('-F')) r.vars.FS = a.slice(2).replace(/^\\t$|^t$/, '\t')
    else if (a === '-v') assign(ctx.args[++i] ?? '')
    else if (a === '-f') program = ctx.session.vfs.readFile(absPath(ctx, ctx.args[++i] ?? ''))
    else if (program === null) program = a
    else if (/^[A-Za-z_]\w*=/.test(a)) assign(a)
    else files.push(a)
  }
  if (program === null) {
    ctx.err("Usage: awk [POSIX or GNU style options] [--] 'program' file ...\n")
    return 1
  }
  let buf = ''
  r.out = (s) => {
    buf += s
  }
  let code = 0
  try {
    const prog = parseAwk(program)
    r.funcs = prog.funcs
    const finish = (f: () => void): boolean => {
      try {
        f()
        return true
      } catch (e) {
        if (!(e instanceof AwkJump) || e.kind !== 'exit') throw e
        code = num(e.value)
        return false
      }
    }
    let go = finish(() => prog.begin.forEach((s) => s(r)))
    if (go && (prog.rules.length || prog.end.length)) {
      const src = inputs(ctx, files)
      if (src === READ_ERROR) return 2
      go = finish(() => {
        for (const { name, text } of src) {
          r.vars.FILENAME = name === '-' ? '' : name
          r.vars.FNR = 0
          r.lines = r.vars.RS === '' ? text.split(/\n\n+/).filter(Boolean) : splitLines(text)
          while (r.lines.length) {
            r.vars.NR = num(r.vars.NR) + 1
            r.vars.FNR = num(r.vars.FNR) + 1
            r.record(r.lines.shift() as string)
            try {
              for (const rule of prog.rules) if (!rule.test || rule.test(r)) rule.body(r)
            } catch (e) {
              if (!(e instanceof AwkJump) || e.kind !== 'next') throw e
            }
          }
        }
      })
    }
    finish(() => prog.end.forEach((s) => s(r)))
    for (const [k, text] of Object.entries(r.files)) {
      if (k === '/dev/stderr') ctx.err(text)
      else if (k[0] !== '|') ctx.session.vfs.writeFile(absPath(ctx, k), text)
    }
    ctx.out(buf)
    for (const [k, text] of Object.entries(r.files)) if (k[0] === '|') pipeInto(ctx, k.slice(1), text)
    return code
  } catch (e) {
    if (buf) ctx.out(buf)
    ctx.err(`awk: ${errMessage(e)}\n`)
    return 2
  }
}

function pipeInto(ctx: CmdContext, line: string, text: string) {
  const tmp = `/tmp/.pipe${text.length}`
  ctx.session.vfs.writeFile(tmp, text)
  ctx.shell.runLine(`cat ${tmp} | ${line}`, ctx.session, (t) => ctx.out(t))
  ctx.session.vfs.remove(tmp, false)
}

/* ------------------------------ jq ------------------------------ */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
type Filter = (v: Json, vars: Record<string, Json>) => Json[]

const jtype = (v: Json) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
const jorder = (v: Json) => ['null', 'boolean', 'number', 'string', 'array', 'object'].indexOf(jtype(v))
function jcompare(a: Json, b: Json): number {
  if (jorder(a) !== jorder(b)) return jorder(a) - jorder(b)
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (jcompare(a[i], b[i])) return jcompare(a[i], b[i])
    return a.length - b.length
  }
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0
  return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0
}
const jtrue = (v: Json) => v !== null && v !== false

function parseJq(src: string): Filter {
  const toks = src.match(/"(?:\\.|[^"\\])*"|\d+(?:\.\d+)?|\.\.|\?\/\/|\/\/|[<>=!]=|\|=|\+=|\$?[A-Za-z_]\w*|\.[A-Za-z_]\w*|@\w+|[-.[\]{}()|,:<>+*/%?;]/g) ?? []
  let p = 0
  const eat = (t: string) => (toks[p] === t ? (p++, true) : false)
  const need = (t: string) => {
    if (!eat(t)) throw new Error(`error: syntax error, unexpected ${toks[p] ?? 'end of file'}, expecting ${t}`)
  }
  const one = (f: Filter, v: Json, e: Record<string, Json>): Json => f(v, e)[0] ?? null
  const text = (tok: string): Filter => {
    const parts: (string | Filter)[] = []
    let raw = tok.slice(1, -1)
    let m: RegExpExecArray | null
    while ((m = /\\\(((?:[^()]|\([^()]*\))*)\)/.exec(raw))) {
      parts.push(JSON.parse(`"${raw.slice(0, m.index)}"`) as string, parseJq(m[1].replace(/\\"/g, '"')))
      raw = raw.slice(m.index + m[0].length)
    }
    parts.push(JSON.parse(`"${raw}"`) as string)
    return (v, e) => [parts.map((x) => (typeof x === 'string' ? x : jtext(one(x, v, e)))).join('')]
  }
  const jtext = (v: Json) => (typeof v === 'string' ? v : JSON.stringify(v))
  const index = (v: Json, k: Json): Json => {
    if (v === null) return null
    if (typeof k === 'number' && Array.isArray(v)) return v[k < 0 ? v.length + k : k] ?? null
    if (typeof k === 'string' && typeof v === 'object' && !Array.isArray(v)) return v[k] ?? null
    throw new Error(`error (at <stdin>:0): Cannot index ${jtype(v)} with ${typeof k === 'string' ? `"${k}"` : jtype(k)}`)
  }
  const values = (v: Json): Json[] => {
    if (v === null || typeof v !== 'object') throw new Error(`error (at <stdin>:0): Cannot iterate over ${jtype(v)}`)
    return Array.isArray(v) ? v : Object.values(v)
  }
  const term = (): Filter => {
    const t = toks[p++]
    let f: Filter
    if (t === undefined) throw new Error('error: syntax error, unexpected end of file')
    if (t === '.') f = toks[p]?.[0] === '"' ? ((k) => (v: Json, e: Record<string, Json>) => [index(v, one(k, v, e))])(text(toks[p++])) : (v) => [v]
    else if (t === '..') {
      const all = (v: Json): Json[] => [v, ...(v !== null && typeof v === 'object' ? values(v).flatMap(all) : [])]
      f = all
    } else if (/^\.[A-Za-z_]/.test(t)) f = (v) => [index(v, t.slice(1))]
    else if (t[0] === '"') f = text(t)
    else if (/^\d/.test(t)) f = () => [Number(t)]
    else if (t === '-') {
      const g = term()
      f = (v, e) => g(v, e).map((x) => -(x as number))
    } else if (t === '(') {
      f = pipe()
      need(')')
    } else if (t === '[') {
      if (eat(']')) f = () => [[]]
      else {
        const g = pipe()
        need(']')
        f = (v, e) => [g(v, e)]
      }
    } else if (t === '{') {
      const rows: [Filter, Filter][] = []
      while (!eat('}')) {
        const k = toks[p++]
        const key: Filter = k === '(' ? pipe() : k[0] === '"' ? text(k) : () => [k.replace(/^\$/, '')]
        if (k === '(') need(')')
        rows.push([key, eat(':') ? alt() : k[0] === '$' ? (_v, e) => [e[k.slice(1)] ?? null] : (v, e) => [index(v, one(key, v, e))]])
        eat(',')
      }
      f = (v, e) => rows.reduce<{ [k: string]: Json }[]>((objs, [k, g]) => objs.flatMap((o) => g(v, e).map((x) => ({ ...o, [String(one(k, v, e))]: x }))), [{}])
    } else if (t === 'if') {
      const arms: [Filter, Filter][] = []
      do {
        const c = pipe()
        need('then')
        arms.push([c, pipe()])
      } while (eat('elif'))
      const no: Filter = eat('else') ? pipe() : (v) => [v]
      need('end')
      f = (v, e) => (arms.find(([c]) => jtrue(one(c, v, e)))?.[1] ?? no)(v, e)
    } else if (t === 'reduce') {
      const g = term()
      need('as')
      const name = toks[p++].slice(1)
      need('(')
      const init = pipe()
      need(';')
      const step = pipe()
      need(')')
      f = (v, e) => [g(v, e).reduce<Json>((acc, x) => one(step, acc, { ...e, [name]: x }), one(init, v, e))]
    } else if (t[0] === '$') f = (_v, e) => [t === '$ENV' ? {} : (e[t.slice(1)] ?? null)]
    else if (t[0] === '@') f = (v) => [formats(t, v)]
    else {
      const a: Filter[] = []
      if (eat('(')) {
        do a.push(pipe())
        while (eat(';'))
        need(')')
      }
      f = call(t, a)
    }
    for (;;) {
      if (toks[p] && /^\.[A-Za-z_]/.test(toks[p])) {
        const g = f
        const k = toks[p++].slice(1)
        f = (v, e) => g(v, e).map((x) => index(x, k))
      } else if (toks[p] === '[' || (toks[p] === '.' && toks[p + 1] === '[')) {
        eat('.')
        p++
        const g = f
        if (eat(']')) f = (v, e) => g(v, e).flatMap(values)
        else {
          const a = toks[p] === ':' ? null : pipe()
          if (eat(':')) {
            const b = toks[p] === ']' ? null : pipe()
            f = (v, e) => g(v, e).map((x) => (x as Json[] | string).slice(a ? (one(a, v, e) as number) : 0, b ? (one(b, v, e) as number) : undefined))
          } else f = (v, e) => g(v, e).flatMap((x) => (a as Filter)(v, e).map((k) => index(x, k)))
          need(']')
        }
      } else if (eat('?')) {
        const g = f
        f = (v, e) => {
          try {
            return g(v, e)
          } catch {
            return []
          }
        }
      } else return f
    }
  }
  const formats = (t: string, v: Json): string => {
    const row = v as Json[]
    if (t === '@csv') return row.map((x) => (typeof x === 'string' ? `"${x.replace(/"/g, '""')}"` : x === null ? '' : String(x))).join(',')
    if (t === '@tsv') return row.map((x) => (x === null ? '' : String(x))).join('\t')
    if (t === '@base64') return btoa(jtext(v))
    if (t === '@base64d') return atob(String(v).replace(/-/g, '+').replace(/_/g, '/'))
    if (t === '@uri') return encodeURIComponent(jtext(v))
    return jtext(v)
  }
  const call = (name: string, a: Filter[]): Filter => {
    const arr = (v: Json) => values(v)
    const by = (v: Json, e: Record<string, Json>) => arr(v).map((x) => ({ x, k: a[0] ? a[0](x, e) : x }))
    const sorted = (v: Json, e: Record<string, Json>) => by(v, e).sort((m, n) => jcompare(m.k, n.k))
    const groups = (v: Json, e: Record<string, Json>) => {
      const out: { k: Json; xs: Json[] }[] = []
      for (const { x, k } of sorted(v, e)) {
        const last = out[out.length - 1]
        if (last && jcompare(last.k, k) === 0) last.xs.push(x)
        else out.push({ k, xs: [x] })
      }
      return out
    }
    const re = (v: Json, e: Record<string, Json>) => new RegExp(String(one(a[0], v, e)), a[1] && String(one(a[1], v, e)).includes('i') ? 'i' : '')
    const has = (v: Json, b: Json): boolean =>
      typeof v === 'string' && typeof b === 'string' ? v.includes(b) : Array.isArray(v) && Array.isArray(b) ? b.every((y) => v.some((x) => has(x, y))) : v !== null && b !== null && typeof v === 'object' && typeof b === 'object' && !Array.isArray(v) && !Array.isArray(b) ? Object.entries(b).every(([k, y]) => k in v && has(v[k], y)) : jcompare(v, b) === 0
    const table: Record<string, Filter> = {
      null: () => [null],
      true: () => [true],
      false: () => [false],
      empty: () => [],
      length: (v) => [v === null ? 0 : typeof v === 'number' ? Math.abs(v) : typeof v === 'string' ? [...v].length : typeof v === 'object' ? values(v).length : 0],
      keys: (v) => [Array.isArray(v) ? v.map((_, i) => i) : Object.keys(v as object).sort()],
      not: (v) => [!jtrue(v)],
      type: (v) => [jtype(v)],
      tostring: (v) => [jtext(v)],
      tonumber: (v) => [Number(v)],
      tojson: (v) => [JSON.stringify(v)],
      fromjson: (v) => [JSON.parse(String(v)) as Json],
      ascii_downcase: (v) => [String(v).toLowerCase()],
      ascii_upcase: (v) => [String(v).toUpperCase()],
      select: (v, e) => a[0](v, e).filter(jtrue).map(() => v),
      map: (v, e) => [arr(v).flatMap((x) => a[0](x, e))],
      sort: (v, e) => [sorted(v, e).map((s) => s.x)],
      sort_by: (v, e) => [sorted(v, e).map((s) => s.x)],
      group_by: (v, e) => [groups(v, e).map((g) => g.xs)],
      unique: (v, e) => [groups(v, e).map((g) => g.xs[0])],
      unique_by: (v, e) => [groups(v, e).map((g) => g.xs[0])],
      min_by: (v, e) => [sorted(v, e)[0]?.x ?? null],
      max_by: (v, e) => [sorted(v, e).pop()?.x ?? null],
      min: (v, e) => [sorted(v, e)[0]?.x ?? null],
      max: (v, e) => [sorted(v, e).pop()?.x ?? null],
      reverse: (v) => [[...(v as Json[])].reverse()],
      add: (v) => [arr(v).reduce<Json>((x, y) => plus(x, y), null)],
      any: (v, e) => [arr(v).some((x) => (a[0] ? jtrue(one(a[0], x, e)) : jtrue(x)))],
      all: (v, e) => [arr(v).every((x) => (a[0] ? jtrue(one(a[0], x, e)) : jtrue(x)))],
      first: (v, e) => (a[0] ? a[0](v, e).slice(0, 1) : [(v as Json[])[0] ?? null]),
      last: (v, e) => (a[0] ? a[0](v, e).slice(-1) : [(v as Json[]).at(-1) ?? null]),
      limit: (v, e) => a[1](v, e).slice(0, one(a[0], v, e) as number),
      flatten: (v) => [(v as unknown[]).flat(Infinity) as Json[]],
      range: (v, e) => Array.from({ length: (one(a[a.length - 1], v, e) as number) - (a[1] ? (one(a[0], v, e) as number) : 0) }, (_, i) => i + (a[1] ? (one(a[0], v, e) as number) : 0)),
      has: (v, e) => [one(a[0], v, e) as string in (v as object)],
      in: (v, e) => [String(v) in (one(a[0], v, e) as object)],
      contains: (v, e) => [has(v, one(a[0], v, e))],
      inside: (v, e) => [has(one(a[0], v, e), v)],
      index: (v, e) => [((i) => (i < 0 ? null : i))((v as string).indexOf(String(one(a[0], v, e))))],
      startswith: (v, e) => [String(v).startsWith(String(one(a[0], v, e)))],
      endswith: (v, e) => [String(v).endsWith(String(one(a[0], v, e)))],
      ltrimstr: (v, e) => [((s, x) => (s.startsWith(x) ? s.slice(x.length) : s))(String(v), String(one(a[0], v, e)))],
      split: (v, e) => [String(v).split(String(one(a[0], v, e)))],
      join: (v, e) => [(v as Json[]).map((x) => (x === null ? '' : jtext(x))).join(String(one(a[0], v, e)))],
      test: (v, e) => [re(v, e).test(String(v))],
      sub: (v, e) => [String(v).replace(re(v, e), String(one(a[1], v, e)))],
      gsub: (v, e) => [String(v).replace(new RegExp(re(v, e).source, 'g'), String(one(a[1], v, e)))],
      to_entries: (v) => [Object.entries(v as object).map(([key, value]) => ({ key, value: value as Json }))],
      from_entries: (v) => [Object.fromEntries((v as { [k: string]: Json }[]).map((x) => [String(x.key ?? x.name), x.value]))],
      with_entries: (v, e) => [Object.fromEntries(Object.entries(v as object).flatMap(([key, value]) => a[0]({ key, value: value as Json }, e) as { [k: string]: Json }[]).map((x) => [String(x.key), x.value]))],
      del: (v, e) => {
        const gone = a[0](v, e)
        return [Array.isArray(v) ? v.filter((x) => !gone.includes(x)) : Object.fromEntries(Object.entries(v as object).filter(([, x]) => !gone.includes(x as Json)))]
      },
      floor: (v) => [Math.floor(v as number)],
      round: (v) => [Math.round(v as number)],
      todate: (v) => [new Date((v as number) * 1000).toISOString().replace('.000', '')],
      fromdate: (v) => [Date.parse(String(v)) / 1000],
    }
    if (!Object.hasOwn(table, name)) throw new Error(`error: ${name}/${a.length} is not defined at <top-level>, line 1`)
    return table[name]
  }
  const plus = (x: Json, y: Json): Json => {
    if (x === null) return y
    if (y === null) return x
    if (Array.isArray(x) && Array.isArray(y)) return [...x, ...y]
    if (typeof x === 'object' && typeof y === 'object') return { ...(x as object), ...(y as object) }
    if (typeof x !== typeof y) throw new Error(`error (at <stdin>:0): ${jtype(x)} (${JSON.stringify(x)}) and ${jtype(y)} (${JSON.stringify(y)}) cannot be added`)
    return (x as number) + (y as number)
  }
  const binary = (ops: Record<string, (x: Json, y: Json) => Json>, next: () => Filter) => (): Filter => {
    let f = next()
    while (toks[p] !== undefined && Object.hasOwn(ops, toks[p])) {
      const op = ops[toks[p++]]
      const a = f
      const b = next()
      f = (v, e) => b(v, e).flatMap((y) => a(v, e).map((x) => op(x, y)))
    }
    return f
  }
  const mul = binary({ '*': (x, y) => (x as number) * (y as number), '/': (x, y) => (typeof x === 'string' ? x.split(String(y)) : (x as number) / (y as number)), '%': (x, y) => (x as number) % (y as number) }, term)
  const add = binary({ '+': plus, '-': (x, y) => (Array.isArray(x) ? x.filter((i) => !(y as Json[]).some((j) => jcompare(i, j) === 0)) : (x as number) - (y as number)) }, mul)
  const cmp = binary({ '==': (x, y) => jcompare(x, y) === 0, '!=': (x, y) => jcompare(x, y) !== 0, '<': (x, y) => jcompare(x, y) < 0, '<=': (x, y) => jcompare(x, y) <= 0, '>': (x, y) => jcompare(x, y) > 0, '>=': (x, y) => jcompare(x, y) >= 0 }, add)
  const and = binary({ and: (x, y) => jtrue(x) && jtrue(y) }, cmp)
  const or = binary({ or: (x, y) => jtrue(x) || jtrue(y) }, and)
  const alt = (): Filter => {
    const a = or()
    if (!eat('//')) return a
    const b = alt()
    return (v, e) => {
      let r: Json[] = []
      try {
        r = a(v, e).filter(jtrue)
      } catch {
        r = []
      }
      return r.length ? r : b(v, e)
    }
  }
  const comma = (): Filter => {
    const list = [alt()]
    while (eat(',')) list.push(alt())
    return list.length === 1 ? list[0] : (v, e) => list.flatMap((f) => f(v, e))
  }
  const pipe = (): Filter => {
    const a = comma()
    if (eat('as')) {
      const name = toks[p++].slice(1)
      need('|')
      const b = pipe()
      return (v, e) => a(v, e).flatMap((x) => b(v, { ...e, [name]: x }))
    }
    if (!eat('|')) return a
    const b = pipe()
    return (v, e) => a(v, e).flatMap((x) => b(x, e))
  }
  const f = pipe()
  if (p < toks.length) throw new Error(`error: syntax error, unexpected ${toks[p]}`)
  return f
}

/** Cuts text with several JSON values after each other, such as the answers of a loop, into single ones. */
function jsonDocs(text: string): { doc: string; line: number }[] {
  const out: { doc: string; line: number }[] = []
  let depth = 0
  let start = -1
  let line = 1
  let startLine = 1
  const end = (i: number) => {
    if (start >= 0) out.push({ doc: text.slice(start, i), line: startLine })
    start = -1
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\n') line++
    if (depth === 0 && /\s/.test(c)) {
      end(i)
      continue
    }
    if (start < 0) {
      start = i
      startLine = line
    }
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
      if (depth === 0) end(i + 1)
    } else if (c === '{' || c === '[') depth++
    else if ((c === '}' || c === ']') && --depth <= 0) {
      depth = 0
      end(i + 1)
    }
  }
  end(text.length)
  return out
}

const jq: CommandFn = (ctx) => {
  let raw = false
  let compact = false
  let slurp = false
  let nothing = false
  let filter: string | null = null
  const vars: Record<string, Json> = {}
  const files: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (a === '--arg') vars[ctx.args[++i] ?? ''] = ctx.args[++i] ?? ''
    else if (a === '--argjson') vars[ctx.args[++i] ?? ''] = JSON.parse(ctx.args[++i] ?? 'null') as Json
    else if (/^-[a-zA-Z]+$/.test(a)) {
      raw ||= a.includes('r')
      compact ||= a.includes('c')
      slurp ||= a.includes('s')
      nothing ||= a.includes('n')
    } else if (a === '--raw-output') raw = true
    else if (filter === null) filter = a
    else files.push(a)
  }
  const src = nothing ? [{ name: '-', text: 'null' }] : inputs(ctx, files)
  if (src === READ_ERROR) return 2
  try {
    const f = parseJq(filter ?? '.')
    let docs: Json[] = src.flatMap(({ text }) => {
      try {
        return [JSON.parse(text) as Json]
      } catch {
        return jsonDocs(text).map(({ doc, line }) => {
          try {
            return JSON.parse(doc) as Json
          } catch {
            throw new Error(`parse error: Invalid literal at line ${line}, column 1`)
          }
        })
      }
    })
    if (slurp) docs = [docs]
    ctx.out(docs.flatMap((d) => f(d, vars)).map((v) => (raw && typeof v === 'string' ? v : JSON.stringify(v, null, compact ? undefined : 2)) + '\n').join(''))
    return 0
  } catch (e) {
    ctx.err(`jq: ${errMessage(e)}\n`)
    return 3
  }
}

/* ------------------------------ small tools ------------------------------ */

const tee: CommandFn = (ctx) => {
  const text = ctx.stdin ?? ''
  let code = 0
  for (const f of ctx.args.filter((a) => !a.startsWith('-'))) {
    try {
      ctx.session.vfs.writeFile(absPath(ctx, f), text, ctx.args.includes('-a'))
    } catch (e) {
      ctx.err(`tee: ${f}: ${errMessage(e)}\n`)
      code = 1
    }
  }
  ctx.out(text)
  return code
}

const xargs: CommandFn = (ctx) => {
  let per = Infinity
  let mark: string | null = null
  let zero = false
  const args = [...ctx.args]
  while (args[0]?.startsWith('-')) {
    const a = args.shift() as string
    if (a === '-n' || a === '-L') per = Number(args.shift())
    else if (/^-[nL]\d+$/.test(a)) per = Number(a.slice(2))
    else if (a === '-I') mark = args.shift() ?? '{}'
    else if (a.startsWith('-I')) mark = a.slice(2)
    else if (a === '-0') zero = true
    else if (a === '-P' || a === '-d') args.shift()
  }
  const text = ctx.stdin ?? ''
  const items = mark !== null ? splitLines(text).map((l) => l.trim()).filter(Boolean) : zero ? text.split('\0').filter(Boolean) : (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'))
  const cmd = args.length ? args : ['echo']
  let code = 0
  if (!items.length) return 0
  const quiet = derive(ctx, { stdin: '', interactive: false })
  if (mark !== null) for (const it of items) code = ctx.shell.runArgs(cmd[0], cmd.slice(1).map((a) => a.split(mark as string).join(it)), quiet, ctx.session) || code
  else for (let i = 0; i < items.length; i += per) code = ctx.shell.runArgs(cmd[0], [...cmd.slice(1), ...items.slice(i, i + per)], quiet, ctx.session) || code
  return code ? 123 : 0
}

/** Longest common subsequence as edit steps. */
function editScript(a: string[], b: string[]): { op: ' ' | '-' | '+'; text: string; i: number; j: number }[] {
  const t = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  const out: { op: ' ' | '-' | '+'; text: string; i: number; j: number }[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) out.push({ op: ' ', text: a[i], i: i++, j: j++ })
    else if (i < a.length && (j >= b.length || t[i + 1][j] >= t[i][j + 1])) out.push({ op: '-', text: a[i], i: i++, j })
    else out.push({ op: '+', text: b[j], i, j: j++ })
  }
  return out
}

/** Unified diff body, shared with the lab's git tool. */
export function unifiedDiff(a: string[], b: string[]): string {
  const steps = editScript(a, b)
  let out = ''
  for (let k = 0; k < steps.length; k++) {
    if (steps[k].op === ' ') continue
    const start = Math.max(0, k - 3)
    let end = k
    for (let m = k; m < steps.length && m - end <= 6; m++) if (steps[m].op !== ' ') end = m
    end = Math.min(steps.length, end + 4)
    const part = steps.slice(start, end)
    const count = (x: string) => part.filter((s) => s.op !== x).length
    const range = (from: number, n: number) => (n === 1 ? `${from + 1}` : `${n ? from + 1 : from},${n}`)
    out += `@@ -${range(part[0].i, count('+'))} +${range(part[0].j, count('-'))} @@\n${part.map((s) => `${s.op}${s.text}\n`).join('')}`
    k = end - 1
  }
  return out
}

const diff: CommandFn = (ctx) => {
  const unified = ctx.args.some((a) => /^-\w*u/.test(a))
  const files = ctx.args.filter((a) => !a.startsWith('-') || a === '-')
  if (files.length !== 2) {
    ctx.err("diff: missing operand after 'diff'\n")
    return 2
  }
  const src = inputs(ctx, files)
  if (src === READ_ERROR || src.length !== 2) return 2
  const [a, b] = src.map((s) => splitLines(s.text))
  if (src[0].text === src[1].text) return 0
  if (ctx.args.includes('-q')) {
    ctx.out(`Files ${files[0]} and ${files[1]} differ\n`)
    return 1
  }
  if (unified) {
    ctx.out(`--- ${files[0]}\n+++ ${files[1]}\n${unifiedDiff(a, b)}`)
    return 1
  }
  const steps = editScript(a, b)
  for (let k = 0; k < steps.length; k++) {
    if (steps[k].op === ' ') continue
    const del: typeof steps = []
    const ins: typeof steps = []
    while (steps[k] && steps[k].op !== ' ') (steps[k].op === '-' ? del : ins).push(steps[k++])
    const span = (from: number, n: number) => (n <= 1 ? String(from + n) : `${from + 1},${from + n}`)
    const at = del[0] ?? ins[0]
    const first = ins[0] ?? del[0]
    ctx.out(`${span(at.i, del.length)}${del.length ? (ins.length ? 'c' : 'd') : 'a'}${span(first.j, ins.length)}\n${del.map((s) => `< ${s.text}\n`).join('')}${del.length && ins.length ? '---\n' : ''}${ins.map((s) => `> ${s.text}\n`).join('')}`)
  }
  return 1
}

const cmp: CommandFn = (ctx) => {
  const files = ctx.args.filter((a) => !a.startsWith('-'))
  const src = inputs(ctx, files)
  if (src === READ_ERROR || src.length !== 2) return 2
  const [a, b] = src.map((s) => s.text)
  if (a === b) return 0
  let i = 0
  while (a[i] === b[i]) i++
  if (i >= Math.min(a.length, b.length)) ctx.err(`cmp: EOF on ${files[a.length < b.length ? 0 : 1]} after byte ${i}\n`)
  else ctx.out(`${files[0]} ${files[1]} differ: byte ${i + 1}, line ${a.slice(0, i).split('\n').length}\n`)
  return 1
}

const comm: CommandFn = (ctx) => {
  const hide = ctx.args.filter((a) => /^-[123]+$/.test(a)).join('')
  const src = inputs(ctx, ctx.args.filter((a) => !/^-[123]+$/.test(a)))
  if (src === READ_ERROR || src.length !== 2) return 1
  const [a, b] = src.map((s) => splitLines(s.text))
  let i = 0
  let j = 0
  const col = (n: number, t: string) => {
    if (!hide.includes(String(n))) ctx.out('\t'.repeat([1, 2, 3].filter((k) => k < n && !hide.includes(String(k))).length) + t + '\n')
  }
  while (i < a.length || j < b.length) {
    if (j >= b.length || (i < a.length && a[i] < b[j])) col(1, a[i++])
    else if (i >= a.length || b[j] < a[i]) col(2, b[j++])
    else {
      col(3, a[i++])
      j++
    }
  }
  return 0
}

const seq: CommandFn = (ctx) => {
  let sep = '\n'
  let pad = false
  const n: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (a === '-s') sep = ctx.args[++i] ?? ''
    else if (a === '-w') pad = true
    else n.push(a)
  }
  const nums = n.map(Number)
  if (!nums.length || nums.some(Number.isNaN)) {
    ctx.err(`seq: ${n.length ? `invalid floating point argument: '${n.find((x) => Number.isNaN(Number(x)))}'` : 'missing operand'}\n`)
    return 1
  }
  const [from, step, to] = nums.length === 1 ? [1, 1, nums[0]] : nums.length === 2 ? [nums[0], 1, nums[1]] : nums
  const count = Math.min(100_000, Math.max(0, Math.floor((to - from) / step + 1e-9) + 1))
  const digits = Math.max(...n.map((x) => (x.split('.')[1] ?? '').length))
  const list = Array.from({ length: count }, (_, i) => (from + i * step).toFixed(digits))
  const width = pad ? Math.max(...list.map((x) => x.length)) : 0
  if (list.length) ctx.out(list.map((x) => x.padStart(width, '0')).join(sep) + '\n')
  return 0
}

const lineTool =
  (f: (lines: string[], ctx: CmdContext) => string[], valued = /^-[wsdvt]$/): CommandFn =>
  (ctx) => {
    const files = ctx.args.filter((a, i) => !a.startsWith('-') && !valued.test(ctx.args[i - 1] ?? ''))
    const src = inputs(ctx, files)
    if (src === READ_ERROR) return 1
    ctx.out(f(src.flatMap((s) => splitLines(s.text)), ctx).map((l) => l + '\n').join(''))
    return 0
  }

const optionValue = (ctx: CmdContext, flag: string, fallback: string) => {
  const i = ctx.args.findIndex((a) => a.startsWith(flag))
  return i < 0 ? fallback : ctx.args[i].length > flag.length ? ctx.args[i].slice(flag.length) : (ctx.args[i + 1] ?? fallback)
}

const paste: CommandFn = (ctx) => {
  const sep = optionValue(ctx, '-d', ctx.args.some((a) => /^-\w*d./.test(a)) ? (ctx.args.find((a) => /^-\w*d./.test(a)) as string).replace(/^-\w*d/, '') : '\t').replace('\\n', '\n').replace('\\t', '\t')
  const src = inputs(ctx, ctx.args.filter((a, i) => (!a.startsWith('-') || a === '-') && ctx.args[i - 1] !== '-d'))
  if (src === READ_ERROR) return 1
  const cols = src.map((s) => splitLines(s.text))
  if (ctx.args.some((a) => /^-\w*s/.test(a))) ctx.out(cols.map((c) => c.join(sep) + '\n').join(''))
  else ctx.out(Array.from({ length: Math.max(...cols.map((c) => c.length)) }, (_, i) => cols.map((c) => c[i] ?? '').join(sep) + '\n').join(''))
  return 0
}

const column = lineTool((lines, ctx) => {
  const sep = optionValue(ctx, '-s', '')
  const rows = lines.map((l) => (sep ? l.split(sep) : l.trim().split(/\s+/)))
  const widths = rows.reduce<number[]>((w, r) => r.map((c, i) => Math.max(w[i] ?? 0, c.length)).concat(w.slice(r.length)), [])
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i] + 2))).join(''))
}, /^-s$/)

const hexdump: CommandFn = (ctx) => {
  const files = ctx.args.filter((a) => !a.startsWith('-'))
  const src = inputs(ctx, files)
  if (src === READ_ERROR) return 1
  const data = src.map((s) => s.text).join('')
  const bytes = [...data].some((c) => c.charCodeAt(0) > 255) ? new TextEncoder().encode(data) : Uint8Array.from(data, (c) => c.charCodeAt(0))
  const hex = (b: number) => b.toString(16).padStart(2, '0')
  let out = ''
  for (let i = 0; i < bytes.length; i += 16) {
    const row = [...bytes.slice(i, i + 16)]
    out += `${i.toString(16).padStart(8, '0')}  ${row.slice(0, 8).map(hex).join(' ').padEnd(23)}  ${row.slice(8).map(hex).join(' ').padEnd(23)}  |${row.map((b) => (b > 31 && b < 127 ? String.fromCharCode(b) : '.')).join('')}|\n`
  }
  ctx.out(out + bytes.length.toString(16).padStart(8, '0') + '\n')
  return 0
}

const stat: CommandFn = (ctx) => {
  const format = ctx.args.find((a) => a.startsWith('--format='))?.slice(9) ?? (ctx.args.includes('-c') ? ctx.args[ctx.args.indexOf('-c') + 1] : null)
  let code = 0
  for (const f of ctx.args.filter((a, i) => !a.startsWith('-') && ctx.args[i - 1] !== '-c')) {
    let node: VNode
    try {
      node = ctx.session.vfs.stat(absPath(ctx, f))
    } catch (e) {
      ctx.err(`stat: cannot statx '${f}': ${errMessage(e)}\n`)
      code = 1
      continue
    }
    const size = sizeOf(node)
    const m = node.mode
    const octal = modeBits(m).toString(8).padStart(3, '0')
    const when = new Date(node.mtime).toISOString().replace('T', ' ').replace('Z', '000000 +0000')
    if (format) ctx.out(format.replace(/%(.)/g, (_, c: string) => ({ a: octal, A: m, n: f, s: String(size), U: node.owner, G: node.group, u: idNumber(ctx.session, 'passwd', node.owner), g: idNumber(ctx.session, 'group', node.group), y: when, Y: String(Math.floor(node.mtime / 1000)), F: node.kind === 'dir' ? 'directory' : 'regular file' })[c] ?? c) + '\n')
    else ctx.out(`  File: ${f}\n  Size: ${size}\tBlocks: ${Math.ceil(size / 512)}\tIO Block: 4096   ${node.kind === 'dir' ? 'directory' : 'regular file'}\nAccess: (${octal.padStart(4, '0')}/${m})  Uid: ( ${idNumber(ctx.session, 'passwd', node.owner).padStart(4)}/${node.owner.padStart(8)})   Gid: ( ${idNumber(ctx.session, 'group', node.group).padStart(4)}/${node.group.padStart(8)})\nModify: ${when}\n`)
  }
  return code
}

/** chown USER[:GROUP] and chgrp GROUP. */
const chown: CommandFn = (ctx) => {
  const [who, ...files] = ctx.args.filter((a) => !a.startsWith('-'))
  const { vfs } = ctx.session
  if (!files.length) {
    ctx.err(who ? `${ctx.name}: missing operand after '${who}'\n` : `${ctx.name}: missing operand\n`)
    return 1
  }
  let [user, group = ''] = ctx.name === 'chgrp' ? ['', who] : who.split(/[:.]/)
  if (user && /:$/.test(who)) group = user
  if (/^\d+$/.test(user)) user = rootFile(ctx.session, '/etc/passwd').split('\n').map((l) => l.split(':')).find((r) => r[2] === user)?.[0] ?? user
  const known = (file: string, name: string) => !name || !rootFile(ctx.session, file) || [file, '/etc/passwd'].some((f) => rootFile(ctx.session, f).split('\n').some((l) => l.startsWith(`${name}:`)))
  if (!known('/etc/passwd', user) || !known('/etc/group', group)) {
    ctx.err(`${ctx.name}: invalid ${known('/etc/passwd', user) ? `group: ‘${group}’` : `user: ‘${user}’`}\n`)
    return 1
  }
  let code = 0
  for (const f of files) {
    try {
      const abs = absPath(ctx, f)
      for (const { node } of ctx.args.some((a) => /^-\w*R/.test(a)) ? vfs.walk(abs) : [{ node: vfs.stat(abs) }]) vfs.chown(node, user, group)
    } catch (e) {
      ctx.err(errMessage(e).startsWith('No such') ? `${ctx.name}: cannot access '${f}': ${errMessage(e)}\n` : `${ctx.name}: changing ${user ? 'ownership' : 'group'} of '${f}': ${errMessage(e)}\n`)
      code = 1
    }
  }
  return code
}

/* ------------------------------ accounts ------------------------------ */

const rootFile = (s: Session, path: string): string => {
  const n = s.vfs.as('root', '/root').lookup(path)
  return n?.kind === 'file' ? n.content : ''
}

function idNumber(s: Session, file: 'passwd' | 'group', name: string): string {
  return rootFile(s, `/etc/${file}`).split('\n').find((l) => l.startsWith(`${name}:`))?.split(':')[2] ?? (name === 'root' ? '0' : '1000')
}

function groupsOf(s: Session, user: string): { name: string; gid: string }[] {
  const pw = rootFile(s, '/etc/passwd').split('\n').find((l) => l.startsWith(`${user}:`))?.split(':')
  const rows = rootFile(s, '/etc/group').split('\n').map((l) => l.split(':')).filter((r) => r.length >= 4)
  const main = pw ? rows.find((r) => r[2] === pw[3]) : undefined
  const gid = pw?.[3] ?? String(user === s.user ? s.uid : 1000)
  return [{ name: main?.[0] ?? user, gid }, ...rows.filter((r) => r !== main && r[3].split(',').includes(user)).map((r) => ({ name: r[0], gid: r[2] }))]
}

const id: CommandFn = (ctx) => {
  const user = ctx.args.find((a) => !a.startsWith('-')) ?? ctx.session.user
  const pw = rootFile(ctx.session, '/etc/passwd').split('\n').find((l) => l.startsWith(`${user}:`))?.split(':')
  if (!pw && user !== ctx.session.user) {
    ctx.err(`id: '${user}': no such user\n`)
    return 1
  }
  const uid = pw?.[2] ?? String(ctx.session.uid)
  const groups = groupsOf(ctx.session, user)
  const how = ctx.args.filter((a) => a.startsWith('-')).join('')
  if (/[ugG]/.test(how)) {
    const named = how.includes('n')
    const one = (g: { gid: string | number; name: string }) => String(named ? g.name : g.gid)
    ctx.out(`${how.includes('u') ? (named ? user : uid) : how.includes('G') ? groups.map(one).join(' ') : one(groups[0])}\n`)
  }
  else ctx.out(`uid=${uid}(${user}) gid=${groups[0].gid}(${groups[0].name}) groups=${groups.map((g) => `${g.gid}(${g.name})`).join(',')}\n`)
  return 0
}

const groups: CommandFn = (ctx) => {
  const user = ctx.args[0] ?? ctx.session.user
  ctx.out(`${ctx.args[0] ? `${user} : ` : ''}${groupsOf(ctx.session, user).map((g) => g.name).join(' ')}\n`)
  return 0
}

const getent: CommandFn = (ctx) => {
  const [db, key] = ctx.args
  const lines = splitLines(rootFile(ctx.session, `/etc/${db ?? ''}`)).filter((l) => !key || l.split(':')[0] === key || l.split(/\s+/).includes(key))
  if (db === 'shadow' && ctx.session.uid !== 0) return 2
  ctx.out(lines.map((l) => l + '\n').join(''))
  return lines.length ? 0 : 2
}

const PATHS = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/usr/local/sbin']

/** Does one of the rules allow this command line for this account? */
function allowedBy(rule: string, user: string, target: string, line: string): { ok: boolean; password: boolean } {
  const m = /^(?:([\w%.-]+) )?\(([^)]*)\)\s*(NOPASSWD:)?\s*(.*)$/.exec(rule)
  if (!m || (m[1] && m[1] !== user)) return { ok: false, password: true }
  const [, , as, free, list] = m
  const who = as.split(':')[0].trim()
  if (who !== 'ALL' && !who.split(',').map((x) => x.trim().replace(/^#/, '')).includes(target)) return { ok: false, password: true }
  const ok = list.split(/,\s*/).some((c) => c === 'ALL' || new RegExp(`^${patternSource(c.trim())}${/\s/.test(c.trim()) ? '' : '(\\s[^]*)?'}$`).test(line))
  return { ok, password: !free }
}

const sudo: CommandFn = (ctx) => {
  const { session, shell } = ctx
  const rules = session.machine.sudo ?? []
  let target = 'root'
  let login = false
  const args = [...ctx.args]
  while (args[0]?.startsWith('-')) {
    const a = args.shift() as string
    if (a === '-u') target = args.shift() ?? 'root'
    else if (a.startsWith('-u')) target = a.slice(2)
    else if (a === '-l') {
      const mine = rules.filter((r) => allowedBy(r.replace(/\)\s*(NOPASSWD:)?.*$/, ') $1 ALL').replace(/\([^)]*\)/, '(ALL)'), session.user, 'root', 'x').ok)
      if (!mine.length) {
        ctx.err(`Sorry, user ${session.user} may not run sudo on ${session.hostname}.\n`)
        return 1
      }
      ctx.out(`Matching Defaults entries for ${session.user} on ${session.hostname}:\n    env_reset, mail_badpass, secure_path=/usr/local/sbin\\:/usr/local/bin\\:/usr/sbin\\:/usr/bin\\:/sbin\\:/bin\n\nUser ${session.user} may run the following commands on ${session.hostname}:\n${mine.map((r) => `    ${r.replace(/^[\w%.-]+ (?=\()/, '')}\n`).join('')}`)
      return 0
    } else if (a === '-i' || a === '-s') login = true
    else if (a === '-k' || a === '-K') {
      session.state.delete('sudo-ok')
      return 0
    }
  }
  while (/^[A-Z_]+=/.test(args[0] ?? '')) args.shift()
  if (!args.length && !login) {
    ctx.err('usage: sudo -h | -K | -k | -V\nusage: sudo [-u user] command\n')
    return 1
  }
  const name = login ? 'bash' : args[0]
  const vfs = session.vfs.as('root', '/root')
  const full = name.includes('/') ? vfs.resolve(name, session.cwd) : `${PATHS.find((d) => vfs.lookup(`${d}/${name}`)) ?? (name === 'su' || shell.isCommand(name) ? '/usr/bin' : '/usr/bin')}/${name}`
  const line = [full, ...args.slice(1)].join(' ')
  const alternatives = name.includes('/') ? [line] : [line, ...PATHS.map((d) => [`${d}/${name}`, ...args.slice(1)].join(' '))]
  const rule = session.uid === 0 ? { ok: true, password: false } : (rules.map((r) => alternatives.map((l) => allowedBy(r, session.user, target, l)).find((x) => x.ok)).find((x) => x) ?? { ok: false, password: true })
  const root = shell.asUser(session, target)
  const run = (): number => {
    if (login) {
      root.cwd = ctx.args.includes('-i') ? root.vfs.home : session.cwd
      return shell.openShell(root) ? 0 : 1
    }
    if (!shell.isCommand(name) && !vfs.lookup(full)) {
      ctx.err(`sudo: ${name}: command not found\n`)
      return 1
    }
    return shell.runArgs(name, args.slice(1), ctx, root)
  }
  if (!rule.ok) {
    ctx.err(rules.some((r) => allowedBy(r.replace(/\)\s*(NOPASSWD:)?.*$/, ') ALL').replace(/\([^)]*\)/, '(ALL)'), session.user, 'root', 'x').ok) ? `Sorry, user ${session.user} is not allowed to execute '${line}' as ${target} on ${session.hostname}.\n` : `${session.user} is not in the sudoers file.\n`)
    return 1
  }
  const secret = session.machine.accounts?.[session.user]?.password ?? session.remote?.host.ssh?.users[session.user]?.password
  if (!rule.password || secret === undefined || session.state.get('sudo-ok') === session.user) return run()
  if (!ctx.interactive) {
    ctx.err('sudo: a terminal is required to read the password\n')
    return 1
  }
  let tries = 0
  const check = (answer: string): number => {
    if (answer === secret) {
      session.state.set('sudo-ok', session.user)
      return run()
    }
    if (++tries >= 3) {
      ctx.err('sudo: 3 incorrect password attempts\n')
      return 1
    }
    return shell.ask(`Sorry, try again.\n[sudo] password for ${session.user}: `, true, check)
  }
  return shell.ask(`[sudo] password for ${session.user}: `, true, check)
}

const su: CommandFn = (ctx) => {
  const { session, shell } = ctx
  const c = ctx.args.indexOf('-c')
  const line = c >= 0 ? ctx.args[c + 1] : null
  const names = ctx.args.filter((a, i) => !a.startsWith('-') && (c < 0 || i !== c + 1))
  const user = names[0] ?? 'root'
  const known = user === 'root' || session.machine.accounts?.[user] || new RegExp(`^${user}:`, 'm').test(rootFile(session, '/etc/passwd'))
  if (!known) {
    ctx.err(`su: user ${user} does not exist or the user entry does not contain all the required fields\n`)
    return 1
  }
  const go = (): number => {
    const s = shell.asUser(session, user)
    if (ctx.args.some((a) => a === '-' || a === '-l' || a === '--login')) s.cwd = s.vfs.lookup(s.vfs.home) ? s.vfs.home : '/'
    if (line !== null) return shell.runLine(line, s, ctx.out)
    return shell.openShell(s) ? 0 : 1
  }
  if (session.uid === 0) return go()
  if (!ctx.interactive) {
    ctx.err('su: must be run from a terminal\n')
    return 1
  }
  return shell.ask('Password: ', true, (answer) => {
    const secret = session.machine.accounts?.[user]?.password ?? session.remote?.host.ssh?.users[user]?.password
    if (secret !== undefined && answer === secret) return go()
    ctx.err('su: Authentication failure\n')
    return 1
  })
}

const ss: CommandFn = (ctx) => {
  const ports = [...(ctx.session.remote ? ctx.session.remote.host.ports : (ctx.net.self?.ports ?? [])), { port: 53, proto: 'tcp' as const, service: 'systemd-resolve', local: true }]
  const old = ctx.name === 'netstat'
  const flags = ctx.args.join('')
  const rows = ports
    .filter((p) => (flags.includes('u') || p.proto === 'tcp') && (flags.includes('t') || p.proto === 'udp' || !flags.includes('u')))
    .map((p) => {
      const at = `${p.local ? '127.0.0.1' : '0.0.0.0'}:${p.port}`
      const who = /p/.test(flags) && ctx.session.uid === 0 ? (old ? `${400 + (p.port % 600)}/${p.service}` : `users:(("${p.service}",pid=${400 + (p.port % 600)},fd=3))`) : old ? '-' : ''
      return old ? `${p.proto.padEnd(5)}      0      0 ${at.padEnd(23)} 0.0.0.0:*               ${(p.proto === 'tcp' ? 'LISTEN' : '').padEnd(11)} ${who}` : `${p.proto.padEnd(5)} ${(p.proto === 'tcp' ? 'LISTEN' : 'UNCONN').padEnd(7)} 0       128     ${at.padEnd(20)} 0.0.0.0:*          ${who}`
    })
  ctx.out((old ? 'Active Internet connections (only servers)\nProto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name\n' : 'Netid State   Recv-Q  Send-Q  Local Address:Port   Peer Address:Port  Process\n') + rows.map((r) => r.trimEnd() + '\n').join(''))
  return 0
}

export const TEXT_COMMANDS: Record<string, CommandFn> = {
  sed,
  awk,
  gawk: awk,
  jq,
  tee,
  xargs,
  diff,
  cmp,
  comm,
  seq,
  paste,
  column,
  tac: lineTool((l) => l.reverse()),
  nl: lineTool((l) => {
    let n = 0
    return l.map((x) => (x ? `${String(++n).padStart(6)}\t${x}` : ''))
  }),
  fold: lineTool((l, ctx) => {
    const w = Number(optionValue(ctx, '-w', '80')) || 80
    return l.flatMap((x) => x.match(new RegExp(`.{1,${w}}`, 'g')) ?? [''])
  }),
  shuf: lineTool((l) => l.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x)),
  basename: (ctx) => {
    const [p, suffix] = ctx.args
    const b = (p ?? '').replace(/\/+$/, '').split('/').pop() ?? ''
    ctx.out((suffix && b.endsWith(suffix) && b !== suffix ? b.slice(0, -suffix.length) : b) + '\n')
    return 0
  },
  dirname: (ctx) => {
    const p = (ctx.args[0] ?? '').replace(/\/+$/, '')
    ctx.out((p.includes('/') ? p.slice(0, p.lastIndexOf('/')) || '/' : '.') + '\n')
    return 0
  },
  realpath: (ctx) => {
    ctx.out(ctx.args.filter((a) => !a.startsWith('-')).map((a) => absPath(ctx, a) + '\n').join(''))
    return 0
  },
  hexdump,
  stat,
  chown,
  chgrp: chown,
  sync: () => 0,
  id,
  groups,
  getent,
  sudo,
  su,
  ss,
  netstat: ss,
}
TEXT_COMMANDS.readlink = TEXT_COMMANDS.realpath
