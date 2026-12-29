// Built-in functions and type objects for the sandbox.
import { formatValue } from './format'
import { dirOf, updateDict } from './methods'
import { AVAILABLE_MODULES } from './modules'
import {
  asBig,
  asInt,
  asStr,
  bindArgs,
  binop,
  decodeBytes,
  encodeStr,
  err,
  exactArgs,
  floorDiv,
  floorMod,
  fromLatin1,
  iterate,
  latin1,
  materialize,
  order,
  pyLen,
  sortValues,
} from './ops'
import type { Runtime } from './runtime'
import {
  EXCEPTION_PARENTS,
  PyBuiltin,
  PyBytes,
  PyClass,
  PyDict,
  PyExc,
  PyException,
  PyFunction,
  PyInstance,
  PyIterator,
  PyList,
  PyMethod,
  PyObject,
  PyRange,
  PySet,
  PyTuple,
  dunder,
  excIsSubclass,
  hashKey,
  isExceptionType,
  isInt,
  isNumeric,
  objectId,
  reprOf,
  strOf,
  toBig,
  toNum,
  truthy,
  typeName,
  type NativeFn,
  type PyValue,
} from './values'

export const SANDBOX_HELP = `Computer of Things Python sandbox: a teaching subset of Python 3.12.

Supported: numbers (unlimited-size ints), strings and f-strings, lists, tuples, dicts,
sets, bytes; if/elif/else, for/while (with break, continue and else), def with defaults,
*args and **kwargs, classes with inheritance, generators (yield), decorators, lambda,
comprehensions, try/except/else/finally, raise, assert, with open(...).

Modules: ${AVAILABLE_MODULES.join(', ')}.

Not supported: async, match, and packages you would install with pip.
Tips: dir(x) lists what x can do, type(x) tells you what x is, and input() reads
from text piped in, e.g.  echo 42 | python3 script.py
`

function parseIntStr(original: string, base: number): bigint {
  const invalid = (): never => err('ValueError', `invalid literal for int() with base ${base}: ${reprOf(original)}`)
  if (base !== 0 && (base < 2 || base > 36)) err('ValueError', 'int() base must be >= 2 and <= 36, or 0')
  let s = original.trim()
  let neg = false
  if (s.startsWith('-') || s.startsWith('+')) {
    neg = s[0] === '-'
    s = s.slice(1)
  }
  let b = base
  const prefix = s.slice(0, 2).toLowerCase()
  if ((b === 0 || b === 16) && prefix === '0x') {
    b = 16
    s = s.slice(2)
  } else if ((b === 0 || b === 8) && prefix === '0o') {
    b = 8
    s = s.slice(2)
  } else if ((b === 0 || b === 2) && prefix === '0b') {
    b = 2
    s = s.slice(2)
  } else if (b === 0) {
    b = 10
    if (/^0+[1-9]/.test(s)) invalid()
  }
  if (base !== b && s.startsWith('_')) s = s.slice(1)
  if (!s || s.startsWith('_') || s.endsWith('_') || s.includes('__')) invalid()
  s = s.replace(/_/g, '').toLowerCase()
  const digits = '0123456789abcdefghijklmnopqrstuvwxyz'.slice(0, b)
  let n = 0n
  const B = BigInt(b)
  for (const ch of s) {
    const d = digits.indexOf(ch)
    if (d < 0) invalid()
    n = n * B + BigInt(d)
  }
  return neg ? -n : n
}

function parseFloatStr(original: string): number {
  const s = original.trim().toLowerCase()
  if (/^[+-]?(inf|infinity)$/.test(s)) return s.startsWith('-') ? -Infinity : Infinity
  if (/^[+-]?nan$/.test(s)) return NaN
  if (!/^[+-]?(\d(_?\d)*\.?(\d(_?\d)*)?|\.\d(_?\d)*)(e[+-]?\d(_?\d)*)?$/.test(s)) {
    err('ValueError', `could not convert string to float: ${reprOf(original)}`)
  }
  return Number(s.replace(/_/g, ''))
}

function roundHalfEven(x: number): number {
  const f = Math.floor(x)
  const d = x - f
  if (d > 0.5) return f + 1
  if (d < 0.5) return f
  return f % 2 === 0 ? f : f + 1
}

/** round(x, n) on the exact binary value with ties-to-even, like CPython (2.675 -> 2.67, 0.125 -> 0.12). */
function roundDigits(x: number, n: number): number {
  if (!Number.isFinite(x) || n > 100) return x
  const abs = Math.abs(x)
  if (abs >= 1e21) return x
  let r: number
  if (n < 0) {
    const m = 10 ** -n
    r = roundHalfEven(abs / m) * m
  } else {
    const exact = abs.toFixed(100)
    const dot = exact.indexOf('.')
    const head = exact.slice(0, dot + 1 + n)
    const tail = exact.slice(dot + 1 + n)
    if (/^50*$/.test(tail)) {
      const last = Number(head.replace('.', '').slice(-1))
      r = last % 2 === 0 ? Number(head) : Number(abs.toFixed(n))
    } else r = Number(abs.toFixed(n))
  }
  return x < 0 || Object.is(x, -0) ? -r : r
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod === 0n) err('ValueError', 'pow() 3rd argument cannot be 0')
  const m = mod < 0n ? -mod : mod
  let b = floorMod(base, m)
  let e = exp
  if (e < 0n) {
    b = modInverse(b, m)
    e = -e
  }
  let result = 1n % m
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m
    b = (b * b) % m
    e >>= 1n
  }
  return mod < 0n && result !== 0n ? result + mod : result
}

function modInverse(a: bigint, m: bigint): bigint {
  let [oldR, r] = [floorMod(a, m), m]
  let [oldS, s] = [1n, 0n]
  while (r !== 0n) {
    const q = oldR / r
    ;[oldR, r] = [r, oldR - q * r]
    ;[oldS, s] = [s, oldS - q * s]
  }
  if (oldR !== 1n) err('ValueError', 'base is not invertible for the given modulus')
  return floorMod(oldS, m)
}

function iteratorKind(v: PyValue): string {
  if (v instanceof PyList) return 'list_iterator'
  if (v instanceof PyTuple) return 'tuple_iterator'
  if (typeof v === 'string') return 'str_ascii_iterator'
  if (v instanceof PyRange) return 'range_iterator'
  if (v instanceof PyDict) return 'dict_keyiterator'
  if (v instanceof PySet) return 'set_iterator'
  if (v instanceof PyBytes) return 'bytes_iterator'
  return 'iterator'
}

export function instanceOf(v: PyValue, t: string): boolean {
  const actual = typeName(v)
  if (t === actual || t === 'object') return true
  if (t === 'int' && actual === 'bool') return true
  if (t === 'type' && v instanceof PyBuiltin && v.typeName) return true
  if (isExceptionType(actual) && isExceptionType(t)) return excIsSubclass(actual, t)
  return false
}

function bytesFrom(x: PyValue | undefined, encoding: PyValue | undefined, errors: PyValue | undefined): Uint8Array {
  if (x === undefined) return new Uint8Array()
  if (typeof x === 'string') {
    if (encoding === undefined) err('TypeError', 'string argument without an encoding')
    return encodeStr(x, asStr(encoding, 'encoding'), errors === undefined ? 'strict' : asStr(errors, 'errors'))
  }
  if (isInt(x)) {
    const n = Number(toBig(x))
    if (n < 0) err('ValueError', 'negative count')
    return new Uint8Array(n)
  }
  if (x instanceof PyBytes) return x.data.slice()
  return Uint8Array.from(
    materialize(x).map((v) => {
      if (!isInt(v)) err('TypeError', `'${typeName(v)}' object cannot be interpreted as an integer`)
      const n = Number(toBig(v))
      if (n < 0 || n > 255) err('ValueError', 'bytes must be in range(0, 256)')
      return n
    }),
  )
}

/* ------------------------------------------------------------------ */
/* open()                                                              */
/* ------------------------------------------------------------------ */

function openFile(path: string, mode: string, rt: Runtime): PyObject {
  const host = rt.host
  const kind = mode.replace(/[bt+]/g, '')
  if (kind.length !== 1 || !'rwax'.includes(kind) || /[^rwaxbt+]/.test(mode)) err('ValueError', `invalid mode: '${mode}'`)
  const binary = mode.includes('b')
  const plus = mode.includes('+')
  const denied = (): never => err('PermissionError', `[Errno 13] Permission denied: ${reprOf(path)}`)
  let content = ''
  if (kind === 'r') {
    if (!host.readFile) return denied()
    content = host.readFile(path)
  } else {
    if (!host.writeFile) return denied()
    if (kind === 'x' && host.exists?.(path)) err('FileExistsError', `[Errno 17] File exists: ${reprOf(path)}`)
    host.writeFile(path, '', kind === 'a')
  }
  // Binary files work on a latin-1 view of the UTF-8 bytes so positions count bytes.
  if (binary) content = latin1(encodeStr(content))
  const wrap = (s: string): PyValue => (binary ? new PyBytes(fromLatin1(s)) : s)
  const readable = kind === 'r' || plus
  const writable = kind !== 'r' || plus
  let written = ''
  let pos = 0
  let closed = false
  const file = new PyObject(binary ? '_io.BufferedReader' : '_io.TextIOWrapper', {
    name: path,
    mode,
    closed: false,
    encoding: binary ? null : 'UTF-8',
    __repr__: binary ? `<_io.BufferedReader name=${reprOf(path)}>` : `<_io.TextIOWrapper name=${reprOf(path)} mode=${reprOf(mode)} encoding='UTF-8'>`,
  })
  const check = (want: 'read' | 'write') => {
    if (closed) err('ValueError', 'I/O operation on closed file.')
    if (want === 'read' && !readable) err('io.UnsupportedOperation', 'not readable')
    if (want === 'write' && !writable) err('io.UnsupportedOperation', 'not writable')
  }
  const readLine = (): string => {
    const nl = content.indexOf('\n', pos)
    const end = nl < 0 ? content.length : nl + 1
    const line = content.slice(pos, end)
    pos = end
    return line
  }
  const method = (name: string, f: NativeFn) => file.attrs.set(name, new PyBuiltin(name, f))
  method('read', (a) => {
    check('read')
    const n = a[0] === undefined || a[0] === null ? -1 : asInt(a[0], 'size')
    const out = n < 0 ? content.slice(pos) : content.slice(pos, pos + n)
    pos += out.length
    return wrap(out)
  })
  method('readline', () => {
    check('read')
    return wrap(readLine())
  })
  method('readlines', () => {
    check('read')
    const lines: PyValue[] = []
    while (pos < content.length) lines.push(wrap(readLine()))
    return new PyList(lines)
  })
  method('write', (a) => {
    check('write')
    exactArgs('write', a, 1)
    let text: string
    if (binary) {
      if (!(a[0] instanceof PyBytes)) err('TypeError', `a bytes-like object is required, not '${typeName(a[0])}'`)
      text = decodeBytes(a[0].data, 'utf-8', 'replace')
    } else {
      if (typeof a[0] !== 'string') err('TypeError', `write() argument must be str, not ${typeName(a[0])}`)
      text = a[0]
    }
    if (kind === 'a') host.writeFile?.(path, text, true)
    else {
      written += text
      host.writeFile?.(path, written, false)
    }
    rt.tick()
    return BigInt(binary ? (a[0] as PyBytes).data.length : text.length)
  })
  method('writelines', (a) => {
    for (const line of materialize(a[0])) (file.attrs.get('write') as PyBuiltin).fn([line], new Map())
    return null
  })
  method('seek', (a) => {
    pos = Math.max(0, asInt(a[0], 'offset'))
    return BigInt(pos)
  })
  method('tell', () => BigInt(pos))
  method('flush', () => null)
  method('readable', () => readable)
  method('writable', () => writable)
  method('close', () => {
    closed = true
    file.attrs.set('closed', true)
    return null
  })
  method('__iter__', () => {
    check('read')
    return new PyIterator(
      'lines',
      (function* () {
        while (pos < content.length) yield wrap(readLine())
      })(),
    )
  })
  return file
}

/* ------------------------------------------------------------------ */

export interface BuiltinSet {
  builtins: Map<string, PyValue>
  types: Map<string, PyBuiltin>
}

export function createBuiltins(rt: Runtime): BuiltinSet {
  const builtins = new Map<string, PyValue>()
  const types = new Map<string, PyBuiltin>()
  const def = (name: string, f: NativeFn) => builtins.set(name, new PyBuiltin(name, f))
  const type = (name: string, f: NativeFn) => {
    const t = new PyBuiltin(name, f, name)
    types.set(name, t)
    builtins.set(name, t)
    return t
  }
  const tick = () => rt.tick()

  /* ---------------- types ---------------- */
  type('int', (a, k) => {
    const [x, base] = bindArgs('int', a, k, ['x', 'base'])
    if (x === undefined) return 0n
    if (base !== undefined) {
      const b = asInt(base, 'base')
      if (typeof x === 'string') return parseIntStr(x, b)
      if (x instanceof PyBytes) return parseIntStr(latin1(x.data), b)
      err('TypeError', "int() can't convert non-string with explicit base")
    }
    if (typeof x === 'bigint') return x
    if (typeof x === 'boolean') return x ? 1n : 0n
    if (typeof x === 'number') {
      if (Number.isNaN(x)) err('ValueError', 'cannot convert float NaN to integer')
      if (!Number.isFinite(x)) err('OverflowError', 'cannot convert float infinity to integer')
      return BigInt(Math.trunc(x))
    }
    if (typeof x === 'string') return parseIntStr(x, 10)
    if (x instanceof PyBytes) return parseIntStr(latin1(x.data), 10)
    err('TypeError', `int() argument must be a string, a bytes-like object or a real number, not '${typeName(x)}'`)
  })
  type('float', (a) => {
    const x = a[0]
    if (x === undefined) return 0
    if (isNumeric(x)) return toNum(x)
    if (typeof x === 'string') return parseFloatStr(x)
    err('TypeError', `float() argument must be a string or a real number, not '${typeName(x)}'`)
  })
  type('str', (a, k) => {
    const [x, encoding, errors] = bindArgs('str', a, k, ['object', 'encoding', 'errors'])
    if (x === undefined) return ''
    if (encoding !== undefined && x instanceof PyBytes) {
      return decodeBytes(x.data, asStr(encoding, 'encoding'), errors === undefined ? 'strict' : asStr(errors, 'errors'))
    }
    return strOf(x)
  })
  type('bool', (a) => (a.length ? truthy(a[0]) : false))
  type('list', (a) => new PyList(a.length ? materialize(a[0]) : []))
  type('tuple', (a) => new PyTuple(a.length ? materialize(a[0]) : []))
  type('set', (a) => new PySet(a.length ? materialize(a[0]) : []))
  type('frozenset', (a) => new PySet(a.length ? materialize(a[0]) : []))
  type('dict', (a, k) => {
    const d = new PyDict()
    updateDict(d, a[0], k)
    return d
  })
  type('bytes', (a, k) => {
    const [x, encoding, errors] = bindArgs('bytes', a, k, ['source', 'encoding', 'errors'])
    return new PyBytes(bytesFrom(x, encoding, errors))
  })
  type('range', (a) => {
    if (a.length < 1 || a.length > 3) err('TypeError', `range expected at least 1 argument, got ${a.length}`)
    const ints = a.map((x) => {
      if (!isInt(x)) err('TypeError', `'${typeName(x)}' object cannot be interpreted as an integer`)
      return toBig(x)
    })
    const [start, stop, step] = ints.length === 1 ? [0n, ints[0], 1n] : [ints[0], ints[1], ints[2] ?? 1n]
    if (step === 0n) err('ValueError', 'range() arg 3 must not be zero')
    return new PyRange(start, stop, step)
  })
  type('type', (a) => {
    if (a.length !== 1) err('TypeError', 'type() with 3 arguments (creating classes) is not supported in this sandbox')
    if (a[0] instanceof PyInstance) return a[0].cls
    return rt.typeObject(typeName(a[0]))
  })
  type('object', () => new PyObject('object', {}))
  for (const name of ['NoneType', 'function', 'builtin_function_or_method', 'module']) {
    types.set(name, new PyBuiltin(name, () => err('TypeError', `cannot create '${name}' instances`), name))
  }

  for (const name of Object.keys(EXCEPTION_PARENTS)) {
    if (name.includes('.')) continue
    type(name, (a) => new PyExc(name, a))
  }

  /* ---------------- I/O ---------------- */
  def('print', (a, k) => {
    for (const key of k.keys()) {
      if (!['sep', 'end', 'file', 'flush'].includes(key)) err('TypeError', `'${key}' is an invalid keyword argument for print()`)
    }
    const sep = k.get('sep')
    const end = k.get('end')
    if (sep !== undefined && sep !== null && typeof sep !== 'string') err('TypeError', `sep must be None or a string, not ${typeName(sep)}`)
    if (end !== undefined && end !== null && typeof end !== 'string') err('TypeError', `end must be None or a string, not ${typeName(end)}`)
    const text = a.map(strOf).join(typeof sep === 'string' ? sep : ' ') + (typeof end === 'string' ? end : '\n')
    const file = k.get('file')
    const write = file instanceof PyObject ? file.attrs.get('write') : undefined
    if (write instanceof PyBuiltin) write.fn([text], new Map())
    else rt.write(text)
    return null
  })
  def('input', (a) => {
    if (a.length) rt.write(strOf(a[0]))
    const line = rt.readLine()
    if (line === null) err('EOFError', 'EOF when reading a line')
    return line
  })
  def('open', (a, k) => {
    const [file, mode] = bindArgs('open', a, k, ['file', 'mode', 'buffering', 'encoding', 'errors', 'newline'], 1)
    if (typeof file !== 'string') err('TypeError', `expected str, bytes or os.PathLike object, not ${typeName(file ?? null)}`)
    return openFile(file, mode === undefined ? 'r' : asStr(mode, 'mode'), rt)
  })
  def('help', (a) => {
    if (a.length && a[0] !== null) {
      const names = dirOf(a[0])
      rt.write(names.length ? `${reprOf(a[0])} supports: ${names.join(', ')}\n` : `No extra help for ${reprOf(a[0])} in the sandbox.\n`)
    } else rt.write(SANDBOX_HELP)
    return null
  })
  const exit = (a: PyValue[]) => {
    const code = a[0] ?? null
    const e = new PyException('SystemExit', code === null ? '' : strOf(code))
    e.pyValue = new PyExc('SystemExit', code === null ? [] : [code])
    throw e
  }
  def('exit', exit)
  def('quit', exit)

  /* ---------------- numbers ---------------- */
  def('abs', (a) => {
    exactArgs('abs', a, 1)
    const x = a[0]
    if (typeof x === 'number') return Math.abs(x)
    if (isInt(x)) {
      const n = toBig(x)
      return n < 0n ? -n : n
    }
    err('TypeError', `bad operand type for abs(): '${typeName(x)}'`)
  })
  def('round', (a, k) => {
    const [x, nd] = bindArgs('round', a, k, ['number', 'ndigits'], 1)
    if (nd === undefined || nd === null) {
      if (isInt(x as PyValue)) return toBig(x as bigint | boolean)
      if (typeof x !== 'number') err('TypeError', `type ${typeName(x as PyValue)} doesn't define __round__ method`)
      if (Number.isNaN(x)) err('ValueError', 'cannot convert float NaN to integer')
      if (!Number.isFinite(x)) err('OverflowError', 'cannot convert float infinity to integer')
      return BigInt(roundHalfEven(x))
    }
    const n = asInt(nd, 'ndigits')
    if (isInt(x as PyValue)) {
      const v = toBig(x as bigint | boolean)
      if (n >= 0) return v
      const p = 10n ** BigInt(-n)
      const q = floorDiv(v, p)
      const r = v - q * p
      const twice = r * 2n
      const up = twice > p || (twice === p && q % 2n !== 0n)
      return (up ? q + 1n : q) * p
    }
    if (typeof x !== 'number') err('TypeError', `type ${typeName(x as PyValue)} doesn't define __round__ method`)
    return roundDigits(x, n)
  })
  def('pow', (a, k) => {
    const [base, exp, mod] = bindArgs('pow', a, k, ['base', 'exp', 'mod'], 2)
    if (mod !== undefined && mod !== null) {
      return modPow(asBig(base, 'pow() base'), asBig(exp, 'pow() exponent'), asBig(mod, 'pow() modulus'))
    }
    return binop('**', base as PyValue, exp as PyValue)
  })
  def('divmod', (a) => {
    exactArgs('divmod', a, 2)
    return new PyTuple([binop('//', a[0], a[1]), binop('%', a[0], a[1])])
  })
  const radix = (name: string, base: number, prefix: string) =>
    def(name, (a) => {
      exactArgs(name, a, 1)
      if (!isInt(a[0])) err('TypeError', `'${typeName(a[0])}' object cannot be interpreted as an integer`)
      const n = toBig(a[0])
      return (n < 0n ? '-' : '') + prefix + (n < 0n ? -n : n).toString(base)
    })
  radix('bin', 2, '0b')
  radix('oct', 8, '0o')
  radix('hex', 16, '0x')
  def('chr', (a) => {
    exactArgs('chr', a, 1)
    if (!isInt(a[0])) err('TypeError', `'${typeName(a[0])}' object cannot be interpreted as an integer`)
    const n = Number(toBig(a[0]))
    if (n < 0 || n > 0x10ffff) err('ValueError', 'chr() arg not in range(0x110000)')
    return String.fromCodePoint(n)
  })
  def('ord', (a) => {
    exactArgs('ord', a, 1)
    const x = a[0]
    if (typeof x === 'string') {
      const chars = Array.from(x)
      if (chars.length !== 1) err('TypeError', `ord() expected a character, but string of length ${chars.length} found`)
      return BigInt(chars[0].codePointAt(0) ?? 0)
    }
    if (x instanceof PyBytes) {
      if (x.data.length !== 1) err('TypeError', `ord() expected a character, but string of length ${x.data.length} found`)
      return BigInt(x.data[0])
    }
    err('TypeError', `ord() expected string of length 1, but ${typeName(x)} found`)
  })

  /* ---------------- sequences ---------------- */
  def('len', (a) => {
    exactArgs('len', a, 1)
    return BigInt(pyLen(a[0]))
  })
  def('sum', (a, k) => {
    const [iterable, start] = bindArgs('sum', a, k, ['iterable', 'start'], 1)
    let acc: PyValue = start ?? 0n
    if (typeof acc === 'string') err('TypeError', "sum() can't sum strings [use ''.join(seq) instead]")
    if (acc instanceof PyBytes) err('TypeError', "sum() can't sum bytes [use b''.join(seq) instead]")
    const it = iterate(iterable as PyValue)
    for (let r = it.next(); !r.done; r = it.next()) {
      tick()
      acc = binop('+', acc, r.value)
    }
    return acc
  })
  const extreme = (name: 'min' | 'max', sign: number) =>
    def(name, (a, k) => {
      for (const key of k.keys()) if (key !== 'key' && key !== 'default') err('TypeError', `${name}() got an unexpected keyword argument '${key}'`)
      if (!a.length) err('TypeError', `${name} expected at least 1 argument, got 0`)
      const key = k.get('key')
      const items = a.length === 1 ? materialize(a[0]) : a
      if (!items.length) {
        if (k.has('default')) return k.get('default') as PyValue
        err('ValueError', `${name}() iterable argument is empty`)
      }
      const keyOf = (v: PyValue) => (key !== undefined && key !== null ? rt.call(key, [v]) : v)
      let best = items[0]
      let bestKey = keyOf(best)
      for (let i = 1; i < items.length; i++) {
        tick()
        const kv = keyOf(items[i])
        if (order(kv, bestKey, sign > 0 ? '>' : '<') * sign > 0) {
          best = items[i]
          bestKey = kv
        }
      }
      return best
    })
  extreme('min', -1)
  extreme('max', 1)
  def('sorted', (a, k) => {
    exactArgs('sorted', a, 1)
    const [key, reverse] = bindArgs('sorted', [], k, ['key', 'reverse'])
    const hasKey = key !== undefined && key !== null
    return new PyList(sortValues(materialize(a[0]), (v) => rt.call(key as PyValue, [v]), hasKey, reverse !== undefined && truthy(reverse)))
  })
  def('reversed', (a) => {
    exactArgs('reversed', a, 1)
    const x = a[0]
    if (x instanceof PySet || x instanceof PyIterator) err('TypeError', `'${typeName(x)}' object is not reversible`)
    const items = materialize(x).reverse()
    return new PyIterator(x instanceof PyList ? 'list_reverseiterator' : 'reversed', items[Symbol.iterator]())
  })
  def('enumerate', (a, k) => {
    const [iterable, start] = bindArgs('enumerate', a, k, ['iterable', 'start'], 1)
    const it = iterate(iterable as PyValue)
    let n = start === undefined ? 0n : asBig(start, 'start')
    return new PyIterator(
      'enumerate',
      (function* () {
        for (let r = it.next(); !r.done; r = it.next()) yield new PyTuple([n++, r.value])
      })(),
    )
  })
  def('zip', (a, k) => {
    const strict = truthy(k.get('strict') ?? false)
    const its = a.map(iterate)
    return new PyIterator(
      'zip',
      (function* () {
        if (!its.length) return
        for (;;) {
          const row: PyValue[] = []
          for (const it of its) {
            const r = it.next()
            if (r.done) {
              if (strict && row.length) err('ValueError', `zip() argument ${row.length + 1} is shorter than argument 1`)
              return
            }
            row.push(r.value)
          }
          yield new PyTuple(row)
        }
      })(),
    )
  })
  def('map', (a) => {
    if (a.length < 2) err('TypeError', 'map() must have at least two arguments.')
    const [f, ...rest] = a
    const its = rest.map(iterate)
    return new PyIterator(
      'map',
      (function* () {
        for (;;) {
          const args: PyValue[] = []
          for (const it of its) {
            const r = it.next()
            if (r.done) return
            args.push(r.value)
          }
          yield rt.call(f, args)
        }
      })(),
    )
  })
  def('filter', (a) => {
    exactArgs('filter', a, 2)
    const [f, src] = a
    const it = iterate(src)
    return new PyIterator(
      'filter',
      (function* () {
        for (let r = it.next(); !r.done; r = it.next()) {
          if (f === null ? truthy(r.value) : truthy(rt.call(f, [r.value]))) yield r.value
        }
      })(),
    )
  })
  def('any', (a) => {
    exactArgs('any', a, 1)
    const it = iterate(a[0])
    for (let r = it.next(); !r.done; r = it.next()) {
      tick()
      if (truthy(r.value)) return true
    }
    return false
  })
  def('all', (a) => {
    exactArgs('all', a, 1)
    const it = iterate(a[0])
    for (let r = it.next(); !r.done; r = it.next()) {
      tick()
      if (!truthy(r.value)) return false
    }
    return true
  })
  def('iter', (a) => {
    exactArgs('iter', a, 1)
    if (a[0] instanceof PyIterator) return a[0]
    return new PyIterator(iteratorKind(a[0]), iterate(a[0]))
  })
  def('next', (a) => {
    if (a.length < 1 || a.length > 2) err('TypeError', `next expected at least 1 argument, got ${a.length}`)
    let it = a[0]
    if (it instanceof PyInstance) return dunder(it, '__next__') ?? null
    if (it instanceof PyObject && it.attrs.get('__iter__') instanceof PyBuiltin) {
      it = (it.attrs.get('__iter__') as PyBuiltin).fn([], new Map())
    }
    if (!(it instanceof PyIterator)) err('TypeError', `'${typeName(a[0])}' object is not an iterator`)
    const v = it.next()
    if (v === undefined) {
      if (a.length > 1) return a[1]
      err('StopIteration', '')
    }
    return v
  })

  /* ---------------- objects ---------------- */
  def('repr', (a) => {
    exactArgs('repr', a, 1)
    return reprOf(a[0])
  })
  def('ascii', (a) => {
    exactArgs('ascii', a, 1)
    return reprOf(a[0]).replace(/[^\x00-\x7f]/gu, (c) => {
      const code = c.codePointAt(0) ?? 0
      return code <= 0xff ? `\\x${code.toString(16).padStart(2, '0')}` : code <= 0xffff ? `\\u${code.toString(16).padStart(4, '0')}` : `\\U${code.toString(16).padStart(8, '0')}`
    })
  })
  def('format', (a) => {
    if (a.length < 1 || a.length > 2) err('TypeError', `format expected at most 2 arguments, got ${a.length}`)
    return formatValue(a[0], a.length > 1 ? asStr(a[1], 'format_spec') : '')
  })
  def('hash', (a) => {
    exactArgs('hash', a, 1)
    const x = a[0]
    const key = hashKey(x)
    if (typeof x === 'bigint') return x
    if (typeof x === 'boolean') return x ? 1n : 0n
    if (typeof x === 'number' && Number.isInteger(x)) return BigInt(x)
    let h = 5381
    for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) | 0
    return BigInt(h)
  })
  def('id', (a) => {
    exactArgs('id', a, 1)
    const x = a[0]
    if (typeof x === 'object' && x !== null) return 140_000_000_000_000n + BigInt(objectId(x)) * 16n
    let h = 7
    for (const c of reprOf(x)) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0
    return 9_000_000n + BigInt(h)
  })
  def('isinstance', (a) => {
    exactArgs('isinstance', a, 2)
    const options = a[1] instanceof PyTuple ? a[1].items : [a[1]]
    return options.some((t) => {
      if (t instanceof PyClass) return a[0] instanceof PyInstance && a[0].cls.mro().includes(t)
      if (!(t instanceof PyBuiltin) || !t.typeName) err('TypeError', 'isinstance() arg 2 must be a type, a tuple of types, or a union')
      return instanceOf(a[0], t.typeName)
    })
  })
  def('issubclass', (a) => {
    exactArgs('issubclass', a, 2)
    const cls = a[0]
    if (cls instanceof PyClass) return cls.mro().includes(a[1] as PyClass)
    if (!(cls instanceof PyBuiltin) || !cls.typeName) err('TypeError', 'issubclass() arg 1 must be a class')
    const options = a[1] instanceof PyTuple ? a[1].items : [a[1]]
    return options.some((t) => {
      if (!(t instanceof PyBuiltin) || !t.typeName) err('TypeError', 'issubclass() arg 2 must be a class, a tuple of classes, or a union')
      if (t.typeName === cls.typeName || t.typeName === 'object') return true
      if (t.typeName === 'int' && cls.typeName === 'bool') return true
      return isExceptionType(cls.typeName as string) && excIsSubclass(cls.typeName as string, t.typeName)
    })
  })
  const property = (fget: PyValue, fset: PyValue = null): PyObject => {
    const p = new PyObject('property', { fget, ...(fset ? { fset } : {}) })
    p.attrs.set('setter', new PyBuiltin('setter', (a) => property(fget, a[0])))
    p.attrs.set('getter', new PyBuiltin('getter', (a) => property(a[0], fset)))
    return p
  }
  def('property', (a) => property(a[0], a[1] ?? null))
  def('staticmethod', (a) => new PyObject('staticmethod', { fn: a[0] }))
  def('classmethod', (a) => new PyObject('classmethod', { fn: a[0] }))
  def('callable', (a) => {
    exactArgs('callable', a, 1)
    const f = a[0]
    return f instanceof PyFunction || f instanceof PyBuiltin || f instanceof PyClass || f instanceof PyMethod || (f instanceof PyInstance && f.cls.find('__call__') !== undefined)
  })
  def('getattr', (a) => {
    if (a.length < 2 || a.length > 3) err('TypeError', `getattr expected 2 or 3 arguments, got ${a.length}`)
    try {
      return rt.getAttr(a[0], asStr(a[1], "attribute name"))
    } catch (e) {
      if (a.length > 2 && e instanceof PyException && e.pyType === 'AttributeError') return a[2]
      throw e
    }
  })
  def('hasattr', (a) => {
    exactArgs('hasattr', a, 2)
    try {
      rt.getAttr(a[0], asStr(a[1], 'attribute name'))
      return true
    } catch (e) {
      if (e instanceof PyException && e.pyType === 'AttributeError') return false
      throw e
    }
  })
  def('setattr', (a) => {
    exactArgs('setattr', a, 3)
    rt.setAttr(a[0], asStr(a[1], 'attribute name'), a[2])
    return null
  })
  def('dir', (a) => {
    if (!a.length) return new PyList(rt.globalNames().sort())
    return new PyList(dirOf(a[0]))
  })
  def('__import__', (a) => rt.importModule(asStr(a[0], '__import__() argument')))

  return { builtins, types }
}
