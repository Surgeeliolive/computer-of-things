// format() mini-language, str.format() and printf-style % formatting.
import { PyDict, PyException, PyTuple, floatRepr, reprOf, strOf, toBig, typeName, type PyValue } from './values'

interface Spec {
  fill: string
  align: '' | '<' | '>' | '=' | '^'
  sign: '' | '+' | '-' | ' '
  alt: boolean
  zero: boolean
  width: number
  grouping: '' | ',' | '_'
  precision: number | null
  type: string
}

const SPEC_RE = /^(?:([\s\S])?([<>=^]))?([+\- ])?(z)?(#)?(0)?(\d+)?([,_])?(?:\.(\d+))?([bcdeEfFgGnosxX%])?$/

function parseSpec(spec: string): Spec {
  const m = SPEC_RE.exec(spec)
  if (!m) throw new PyException('ValueError', `Invalid format specifier '${spec}'`)
  return {
    fill: m[1] ?? '',
    align: (m[2] ?? '') as Spec['align'],
    sign: (m[3] ?? '') as Spec['sign'],
    alt: !!m[5],
    zero: !!m[6],
    width: m[7] ? Number(m[7]) : 0,
    grouping: (m[8] ?? '') as Spec['grouping'],
    precision: m[9] !== undefined ? Number(m[9]) : null,
    type: m[10] ?? '',
  }
}

function applyWidth(prefix: string, body: string, s: Spec, defaultAlign: '<' | '>'): string {
  let fill = s.fill
  let align: string = s.align
  if (s.zero && !align) {
    fill = '0'
    align = '='
  }
  if (!fill) fill = ' '
  if (!align) align = defaultAlign
  const len = [...prefix].length + [...body].length
  if (s.width <= len) return prefix + body
  const n = s.width - len
  switch (align) {
    case '<':
      return prefix + body + fill.repeat(n)
    case '^': {
      const left = Math.floor(n / 2)
      return fill.repeat(left) + prefix + body + fill.repeat(n - left)
    }
    case '=':
      return prefix + fill.repeat(n) + body
    default:
      return fill.repeat(n) + prefix + body
  }
}

function group(digits: string, size: number, sep: string): string {
  let out = ''
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % size === 0) out += sep
    out += digits[i]
  }
  return out
}

function signOf(neg: boolean, s: Spec): string {
  if (neg) return '-'
  if (s.sign === '+') return '+'
  if (s.sign === ' ') return ' '
  return ''
}

function fixExponent(text: string): string {
  return text.replace(/e([+-])(\d)$/, 'e$10$2')
}

function stripZeros(text: string): string {
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}

function toFixed(abs: number, digits: number): string {
  if (abs >= 1e21) return BigInt(Math.round(abs)).toString() + (digits > 0 ? '.' + '0'.repeat(digits) : '')
  return abs.toFixed(Math.min(digits, 100))
}

function gFormat(abs: number, precision: number, alt: boolean, noneType: boolean): string {
  const p = precision === 0 ? 1 : precision
  const exp = abs === 0 ? 0 : Number(abs.toExponential(p - 1).split('e')[1])
  const limit = noneType ? p - 1 : p
  if (exp >= -4 && exp < limit) {
    let r = toFixed(abs, Math.max(0, p - 1 - exp))
    if (!alt) r = stripZeros(r)
    if (noneType && !r.includes('.')) r += '.0'
    return r
  }
  const [mant, e] = abs.toExponential(p - 1).split('e')
  return fixExponent(`${alt ? mant : stripZeros(mant)}e${e.startsWith('-') ? e : '+' + e.replace('+', '')}`)
}

function formatInt(n: bigint, s: Spec): string {
  const t = s.type || 'd'
  if ('eEfFgG%'.includes(t)) return formatFloat(Number(n), s)
  if (s.precision !== null) throw new PyException('ValueError', 'Precision not allowed in integer format specifier')
  if (t === 'c') return applyWidth('', String.fromCodePoint(Number(n)), s, '<')
  const neg = n < 0n
  const abs = neg ? -n : n
  let digits: string
  let prefix = ''
  switch (t) {
    case 'd':
    case 'n':
      digits = abs.toString()
      break
    case 'b':
      digits = abs.toString(2)
      if (s.alt) prefix = '0b'
      break
    case 'o':
      digits = abs.toString(8)
      if (s.alt) prefix = '0o'
      break
    case 'x':
      digits = abs.toString(16)
      if (s.alt) prefix = '0x'
      break
    case 'X':
      digits = abs.toString(16).toUpperCase()
      if (s.alt) prefix = '0X'
      break
    default:
      throw new PyException('ValueError', `Unknown format code '${t}' for object of type 'int'`)
  }
  if (s.grouping) digits = group(digits, t === 'd' || t === 'n' ? 3 : 4, s.grouping)
  return applyWidth(signOf(neg, s) + prefix, digits, s, '>')
}

function formatFloat(x: number, s: Spec): string {
  const t = s.type
  const neg = x < 0 || Object.is(x, -0)
  const abs = Math.abs(x)
  let body: string
  if (!Number.isFinite(abs)) {
    body = Number.isNaN(abs) ? 'nan' : 'inf'
    if (t === '%') body += '%'
  } else {
    switch (t) {
      case 'f':
      case 'F':
        body = toFixed(abs, s.precision ?? 6)
        if (s.alt && !body.includes('.')) body += '.'
        break
      case 'e':
      case 'E':
        body = fixExponent(abs.toExponential(Math.min(s.precision ?? 6, 100)))
        break
      case 'g':
      case 'G':
      case 'n':
        body = gFormat(abs, s.precision ?? 6, s.alt, false)
        break
      case '%':
        body = toFixed(abs * 100, s.precision ?? 6) + '%'
        break
      case '':
        body = s.precision === null ? floatRepr(abs) : gFormat(abs, s.precision, s.alt, true)
        break
      default:
        throw new PyException('ValueError', `Unknown format code '${t}' for object of type 'float'`)
    }
  }
  if (t === 'F' || t === 'E' || t === 'G') body = body.toUpperCase()
  if (s.grouping) {
    const dot = body.search(/[.eE%]/)
    const intPart = dot < 0 ? body : body.slice(0, dot)
    if (/^\d+$/.test(intPart)) body = group(intPart, 3, s.grouping) + (dot < 0 ? '' : body.slice(dot))
  }
  return applyWidth(signOf(neg, s), body, s, '>')
}

function formatStr(v: string, s: Spec): string {
  if (s.type && s.type !== 's') throw new PyException('ValueError', `Unknown format code '${s.type}' for object of type 'str'`)
  if (s.sign) throw new PyException('ValueError', 'Sign not allowed in string format specifier')
  const body = s.precision !== null ? [...v].slice(0, s.precision).join('') : v
  return applyWidth('', body, s, '<')
}

/** format(value, spec) */
export function formatValue(v: PyValue, spec: string): string {
  if (spec === '') return strOf(v)
  const s = parseSpec(spec)
  if (typeof v === 'bigint' || typeof v === 'boolean') return formatInt(toBig(v), s)
  if (typeof v === 'number') return formatFloat(v, s)
  if (typeof v === 'string') return formatStr(v, s)
  throw new PyException('TypeError', `unsupported format string passed to ${typeName(v)}.__format__`)
}

export interface FormatHooks {
  getAttr(obj: PyValue, name: string): PyValue
  getItem(obj: PyValue, key: PyValue): PyValue
}

/** str.format(*args, **kwargs) */
export function strFormat(fmt: string, args: PyValue[], kwargs: Map<string, PyValue>, hooks: FormatHooks): string {
  let out = ''
  let auto = 0
  for (let i = 0; i < fmt.length; i++) {
    const c = fmt[i]
    if (c === '}') {
      if (fmt[i + 1] === '}') {
        out += '}'
        i++
        continue
      }
      throw new PyException('ValueError', "Single '}' encountered in format string")
    }
    if (c !== '{') {
      out += c
      continue
    }
    if (fmt[i + 1] === '{') {
      out += '{'
      i++
      continue
    }
    let depth = 1
    let j = i + 1
    for (; j < fmt.length; j++) {
      if (fmt[j] === '{') depth++
      else if (fmt[j] === '}' && --depth === 0) break
    }
    if (depth !== 0) throw new PyException('ValueError', "Single '{' encountered in format string")
    const field = fmt.slice(i + 1, j)
    i = j

    let name = field
    let spec = ''
    let conv = ''
    const colon = field.indexOf(':')
    if (colon >= 0) {
      name = field.slice(0, colon)
      spec = field.slice(colon + 1)
    }
    const bang = name.indexOf('!')
    if (bang >= 0) {
      conv = name.slice(bang + 1)
      name = name.slice(0, bang)
    }
    const head = /^[^.[]*/.exec(name)?.[0] ?? ''
    let value: PyValue
    if (head === '') {
      if (auto >= args.length) throw new PyException('IndexError', `Replacement index ${auto} out of range for positional args tuple`)
      value = args[auto++]
    } else if (/^\d+$/.test(head)) {
      const idx = Number(head)
      if (idx >= args.length) throw new PyException('IndexError', `Replacement index ${idx} out of range for positional args tuple`)
      value = args[idx]
    } else {
      const kw = kwargs.get(head)
      if (kw === undefined) throw new PyException('KeyError', reprOf(head))
      value = kw
    }
    let rest = name.slice(head.length)
    while (rest) {
      const attr = /^\.(\w+)/.exec(rest)
      if (attr) {
        value = hooks.getAttr(value, attr[1])
        rest = rest.slice(attr[0].length)
        continue
      }
      const item = /^\[([^\]]+)\]/.exec(rest)
      if (item) {
        value = hooks.getItem(value, /^\d+$/.test(item[1]) ? BigInt(item[1]) : item[1])
        rest = rest.slice(item[0].length)
        continue
      }
      throw new PyException('ValueError', 'Only \'.\' or \'[\' may follow \']\' in format field specifier')
    }
    if (conv === 'r' || conv === 'a') value = reprOf(value)
    else if (conv === 's') value = strOf(value)
    else if (conv) throw new PyException('ValueError', `Unknown conversion specifier ${conv}`)
    if (spec.includes('{')) spec = strFormat(spec, args, kwargs, hooks)
    out += formatValue(value, spec)
  }
  return out
}

/** printf-style: "%s is %d years" % (name, age) */
export function percentFormat(fmt: string, arg: PyValue): string {
  const values = arg instanceof PyTuple ? arg.items : [arg]
  const mapping = arg instanceof PyDict ? arg : null
  let index = 0
  const nextValue = (): PyValue => {
    if (index >= values.length) throw new PyException('TypeError', 'not enough arguments for format string')
    return values[index++]
  }
  const re = /%(?:\(([^)]*)\))?([#0\- +]*)(\*|\d+)?(?:\.(\*|\d+))?([diouxXeEfFgGcrsa%])/g
  let out = ''
  let last = 0
  let usedMapping = false
  for (let m = re.exec(fmt); m; m = re.exec(fmt)) {
    out += fmt.slice(last, m.index)
    last = re.lastIndex
    const [, key, flags, widthRaw, precRaw, type] = m
    if (type === '%') {
      out += '%'
      continue
    }
    let value: PyValue
    if (key !== undefined) {
      if (!mapping) throw new PyException('TypeError', 'format requires a mapping')
      const v = mapping.get(key)
      if (v === undefined) throw new PyException('KeyError', reprOf(key))
      value = v
      usedMapping = true
    } else {
      value = nextValue()
    }
    const width = widthRaw === '*' ? Number(nextValue()) : widthRaw ? Number(widthRaw) : 0
    const precision = precRaw === '*' ? Number(nextValue()) : precRaw !== undefined ? Number(precRaw) : null
    const spec: Spec = {
      fill: flags.includes('0') && !flags.includes('-') && !'sr'.includes(type) ? '0' : ' ',
      align: flags.includes('-') ? '<' : flags.includes('0') && !'sr'.includes(type) ? '=' : '>',
      sign: flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '',
      alt: flags.includes('#'),
      zero: false,
      width,
      grouping: '',
      precision: null,
      type: '',
    }
    switch (type) {
      case 's':
      case 'r':
      case 'a': {
        let text = type === 's' ? strOf(value) : reprOf(value)
        if (precision !== null) text = text.slice(0, precision)
        out += applyWidth('', text, spec, '>')
        break
      }
      case 'd':
      case 'i':
      case 'u': {
        let n: bigint
        if (typeof value === 'bigint' || typeof value === 'boolean') n = toBig(value)
        else if (typeof value === 'number') n = BigInt(Math.trunc(value))
        else throw new PyException('TypeError', `%${type} format: a real number is required, not ${typeName(value)}`)
        out += formatInt(n, { ...spec, type: 'd' })
        break
      }
      case 'x':
      case 'X':
      case 'o': {
        if (typeof value !== 'bigint' && typeof value !== 'boolean') {
          throw new PyException('TypeError', `%${type} format: an integer is required, not ${typeName(value)}`)
        }
        out += formatInt(toBig(value), { ...spec, type })
        break
      }
      case 'c': {
        const ch = typeof value === 'string' ? value : String.fromCodePoint(Number(value))
        out += applyWidth('', ch, spec, '>')
        break
      }
      default: {
        if (typeof value !== 'number' && typeof value !== 'bigint' && typeof value !== 'boolean') {
          throw new PyException('TypeError', `must be real number, not ${typeName(value)}`)
        }
        const x = typeof value === 'number' ? value : Number(toBig(value))
        out += formatFloat(x, { ...spec, type, precision: precision ?? 6 })
      }
    }
  }
  out += fmt.slice(last)
  if (!usedMapping && !mapping && index < values.length) {
    throw new PyException('TypeError', 'not all arguments converted during string formatting')
  }
  return out
}
