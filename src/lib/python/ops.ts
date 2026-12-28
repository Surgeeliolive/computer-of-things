// Operators, indexing, iteration and argument helpers for the sandboxed Python subset.
import { percentFormat } from './format'
import {
  PyBuiltin,
  PyBytes,
  PyDict,
  PyDictView,
  PyExc,
  PyException,
  PyInstance,
  PyIterator,
  PyList,
  PyObject,
  PyRange,
  PySet,
  PyTuple,
  dunder,
  isInt,
  isNumeric,
  pyEquals,
  reprOf,
  toBig,
  toNum,
  typeName,
  type PyValue,
  truthy,
} from './values'

/** Biggest sequence the sandbox will build (keeps a typo like "a" * 10**12 from freezing the app). */
export const MAX_SEQUENCE = 5_000_000

export function err(type: string, message: string): never {
  throw new PyException(type, message)
}

export function keyError(key: PyValue): never {
  const e = new PyException('KeyError', reprOf(key))
  e.pyValue = new PyExc('KeyError', [key])
  throw e
}

function guardSize(n: number) {
  if (n > MAX_SEQUENCE) err('MemoryError', `result too large for the sandbox (${n.toLocaleString('en-US')} items)`)
}

/* ------------------------------------------------------------------ */
/* Strings & bytes                                                     */
/* ------------------------------------------------------------------ */

const SURROGATE = /[\uD800-\uDFFF]/

/** Python indexes strings by code point; only pay for Array.from when a string has astral characters. */
export function strUnits(s: string): string | string[] {
  return SURROGATE.test(s) ? Array.from(s) : s
}

export function strLen(s: string): number {
  return SURROGATE.test(s) ? Array.from(s).length : s.length
}

const encoder = new TextEncoder()

export function latin1(data: Uint8Array): string {
  let out = ''
  for (let i = 0; i < data.length; i += 8192) out += String.fromCharCode(...data.subarray(i, i + 8192))
  return out
}

export function fromLatin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff
  return out
}

function normalizeEncoding(encoding: string): 'utf-8' | 'ascii' | 'latin-1' {
  const e = encoding.toLowerCase().replace(/[_\s]/g, '-')
  if (e === 'utf-8' || e === 'utf8') return 'utf-8'
  if (e === 'ascii' || e === 'us-ascii') return 'ascii'
  if (e === 'latin-1' || e === 'latin1' || e === 'iso-8859-1' || e === 'iso8859-1') return 'latin-1'
  err('LookupError', `unknown encoding: ${encoding}`)
}

export function encodeStr(s: string, encoding = 'utf-8', errors = 'strict'): Uint8Array {
  const enc = normalizeEncoding(encoding)
  if (enc === 'utf-8') return encoder.encode(s)
  const limit = enc === 'ascii' ? 128 : 256
  const out: number[] = []
  let pos = 0
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0
    if (code < limit) out.push(code)
    else if (errors === 'ignore') {
      /* skip */
    } else if (errors === 'replace') out.push(0x3f)
    else {
      err(
        'UnicodeEncodeError',
        `'${enc === 'ascii' ? 'ascii' : 'latin-1'}' codec can't encode character ${reprOf(ch)} in position ${pos}: ordinal not in range(${limit})`,
      )
    }
    pos++
  }
  return new Uint8Array(out)
}

function invalidUtf8(d: Uint8Array): { pos: number; reason: string } | null {
  let i = 0
  while (i < d.length) {
    const b = d[i]
    if (b < 0x80) {
      i++
      continue
    }
    let n: number
    if (b >= 0xc2 && b <= 0xdf) n = 1
    else if (b >= 0xe0 && b <= 0xef) n = 2
    else if (b >= 0xf0 && b <= 0xf4) n = 3
    else return { pos: i, reason: 'invalid start byte' }
    if (i + n >= d.length) return { pos: i, reason: 'unexpected end of data' }
    for (let k = 1; k <= n; k++) if ((d[i + k] & 0xc0) !== 0x80) return { pos: i, reason: 'invalid continuation byte' }
    i += n + 1
  }
  return null
}

export function decodeBytes(data: Uint8Array, encoding = 'utf-8', errors = 'strict'): string {
  const enc = normalizeEncoding(encoding)
  if (enc === 'latin-1') return latin1(data)
  if (enc === 'ascii') {
    let out = ''
    for (let i = 0; i < data.length; i++) {
      const b = data[i]
      if (b < 128) out += String.fromCharCode(b)
      else if (errors === 'replace') out += '\ufffd'
      else if (errors !== 'ignore') {
        err('UnicodeDecodeError', `'ascii' codec can't decode byte 0x${b.toString(16).padStart(2, '0')} in position ${i}: ordinal not in range(128)`)
      }
    }
    return out
  }
  if (errors === 'strict') {
    const bad = invalidUtf8(data)
    if (bad) {
      err('UnicodeDecodeError', `'utf-8' codec can't decode byte 0x${data[bad.pos].toString(16).padStart(2, '0')} in position ${bad.pos}: ${bad.reason}`)
    }
  }
  const text = new TextDecoder('utf-8').decode(data)
  return errors === 'ignore' ? text.replace(/\ufffd/g, '') : text
}

/* ------------------------------------------------------------------ */
/* Argument helpers                                                    */
/* ------------------------------------------------------------------ */

export function bindArgs(
  fname: string,
  args: PyValue[],
  kwargs: Map<string, PyValue>,
  names: string[],
  required = 0,
): (PyValue | undefined)[] {
  if (args.length > names.length) {
    err('TypeError', `${fname}() takes at most ${names.length} argument${names.length === 1 ? '' : 's'} (${args.length} given)`)
  }
  const out: (PyValue | undefined)[] = names.map((_, i) => args[i])
  for (const [k, v] of kwargs) {
    const idx = names.indexOf(k)
    if (idx < 0) err('TypeError', `${fname}() got an unexpected keyword argument '${k}'`)
    if (out[idx] !== undefined) err('TypeError', `${fname}() got multiple values for argument '${k}'`)
    out[idx] = v
  }
  for (let i = 0; i < required; i++) {
    if (out[i] === undefined) {
      err('TypeError', `${fname}() missing required argument '${names[i]}' (pos ${i + 1})`)
    }
  }
  return out
}

export function exactArgs(fname: string, args: PyValue[], n: number) {
  if (args.length !== n) {
    const what = n === 0 ? 'no arguments' : n === 1 ? 'exactly one argument' : `exactly ${n} arguments`
    err('TypeError', `${fname}() takes ${what} (${args.length} given)`)
  }
}

export function asInt(v: PyValue | undefined, what: string): number {
  if (typeof v === 'bigint') return Number(v)
  if (typeof v === 'boolean') return v ? 1 : 0
  err('TypeError', `${what} must be an integer, not ${v === undefined ? 'nothing' : `'${typeName(v)}'`}`)
}

export function asBig(v: PyValue | undefined, what: string): bigint {
  if (typeof v === 'bigint' || typeof v === 'boolean') return toBig(v)
  err('TypeError', `${what} must be an integer, not ${v === undefined ? 'nothing' : `'${typeName(v)}'`}`)
}

export function asStr(v: PyValue | undefined, what: string): string {
  if (typeof v === 'string') return v
  err('TypeError', `${what} must be str, not ${v === undefined ? 'nothing' : typeName(v)}`)
}

export function asFloat(v: PyValue | undefined, what: string): number {
  if (isNumeric(v as PyValue)) return toNum(v as bigint | number | boolean)
  err('TypeError', `${what} must be a real number, not ${v === undefined ? 'nothing' : typeName(v)}`)
}

/** Bytes-like argument (bytes or str for convenience where Python would accept it). */
export function asBytes(v: PyValue | undefined, what: string, allowStr = false): Uint8Array {
  if (v instanceof PyBytes) return v.data
  if (allowStr && typeof v === 'string') {
    for (const ch of v) {
      if ((ch.codePointAt(0) ?? 0) > 127) err('ValueError', 'string argument should contain only ASCII characters')
    }
    return fromLatin1(v)
  }
  err('TypeError', `${what}: a bytes-like object is required, not '${v === undefined ? 'nothing' : typeName(v)}'`)
}

/* ------------------------------------------------------------------ */
/* Iteration                                                           */
/* ------------------------------------------------------------------ */

function* listIter(list: PyList): Generator<PyValue> {
  for (let i = 0; i < list.items.length; i++) yield list.items[i]
}

function* rangeIter(r: PyRange): Generator<PyValue> {
  const { start, stop, step } = r
  if (step > 0n) for (let i = start; i < stop; i += step) yield i
  else for (let i = start; i > stop; i += step) yield i
}

function* bytesIter(b: PyBytes): Generator<PyValue> {
  for (const x of b.data) yield BigInt(x)
}

export function iterate(v: PyValue): Iterator<PyValue> {
  if (v instanceof PyList) return listIter(v)
  if (v instanceof PyTuple) return v.items[Symbol.iterator]()
  if (typeof v === 'string') return v[Symbol.iterator]()
  if (v instanceof PyRange) return rangeIter(v)
  if (v instanceof PyDict) return v.keys()[Symbol.iterator]()
  if (v instanceof PyDictView) return v.items()[Symbol.iterator]()
  if (v instanceof PySet) return v.items()[Symbol.iterator]()
  if (v instanceof PyBytes) return bytesIter(v)
  if (v instanceof PyIterator) return v.it
  if (v instanceof PyInstance) {
    const it = dunder(v, '__iter__')
    if (it instanceof PyInstance) return instanceIter(it)
    if (it !== undefined) return iterate(it)
    if (v.cls.find('__next__') !== undefined) return instanceIter(v)
  }
  if (v instanceof PyObject) {
    const it = v.attrs.get('__iter__')
    if (it instanceof PyBuiltin) return iterate(it.fn([], new Map()))
  }
  err('TypeError', `'${typeName(v)}' object is not iterable`)
}

/** An object with __next__, which ends by raising StopIteration. */
function* instanceIter(it: PyInstance): Generator<PyValue> {
  for (;;) {
    let v: PyValue | undefined
    try {
      v = dunder(it, '__next__')
    } catch (e) {
      if (e instanceof PyException && e.pyType === 'StopIteration') return
      throw e
    }
    if (v === undefined) err('TypeError', `iter() returned non-iterator of type '${typeName(it)}'`)
    yield v
  }
}

/** Collects an iterable into a fresh array (never aliased with the source). */
export function materialize(v: PyValue): PyValue[] {
  if (v instanceof PyList || v instanceof PyTuple) return v.items.slice()
  if (v instanceof PyRange) guardSize(v.length)
  const out: PyValue[] = []
  const it = iterate(v)
  for (let r = it.next(); !r.done; r = it.next()) {
    out.push(r.value)
    if (out.length > MAX_SEQUENCE) guardSize(out.length)
  }
  return out
}

export function pyLen(v: PyValue): number {
  const own = dunder(v, '__len__')
  if (own !== undefined) return asInt(own, '__len__')
  if (typeof v === 'string') return strLen(v)
  if (v instanceof PyList || v instanceof PyTuple) return v.items.length
  if (v instanceof PyDict) return v.map.size
  if (v instanceof PyDictView) return v.dict.map.size
  if (v instanceof PySet) return v.map.size
  if (v instanceof PyBytes) return v.data.length
  if (v instanceof PyRange) return v.length
  if (v instanceof PyObject) {
    const len = v.attrs.get('__len__')
    if (len instanceof PyBuiltin) return Number(len.fn([], new Map()))
  }
  err('TypeError', `object of type '${typeName(v)}' has no len()`)
}

export function contains(container: PyValue, item: PyValue): boolean {
  if (container instanceof PyInstance) {
    const own = dunder(container, '__contains__', item)
    return own === undefined ? materialize(container).some((x) => pyEquals(x, item)) : truthy(own)
  }
  if (typeof container === 'string') {
    if (typeof item !== 'string') err('TypeError', `'in <string>' requires string as left operand, not ${typeName(item)}`)
    return container.includes(item)
  }
  if (container instanceof PyList || container instanceof PyTuple) return container.items.some((x) => pyEquals(x, item))
  if (container instanceof PyDict) return container.has(item)
  if (container instanceof PySet) return container.has(item)
  if (container instanceof PyDictView) {
    if (container.kind === 'dict_keys') return container.dict.has(item)
    return container.items().some((x) => pyEquals(x, item))
  }
  if (container instanceof PyRange) {
    if (!isNumeric(item)) return false
    if (typeof item === 'number' && !Number.isInteger(item)) return false
    const n = typeof item === 'number' ? BigInt(item) : toBig(item)
    const { start, stop, step } = container
    if (step > 0n ? n < start || n >= stop : n > start || n <= stop) return false
    return (n - start) % step === 0n
  }
  if (container instanceof PyBytes) {
    if (isInt(item)) return container.data.includes(Number(toBig(item)))
    if (item instanceof PyBytes) return latin1(container.data).includes(latin1(item.data))
    err('TypeError', `a bytes-like object is required, not '${typeName(item)}'`)
  }
  if (container instanceof PyIterator || container instanceof PyObject) {
    const it = iterate(container)
    for (let r = it.next(); !r.done; r = it.next()) if (pyEquals(r.value, item)) return true
    return false
  }
  err('TypeError', `argument of type '${typeName(container)}' is not iterable`)
}

/* ------------------------------------------------------------------ */
/* Arithmetic & comparison                                             */
/* ------------------------------------------------------------------ */

function bitLength(n: bigint): number {
  return (n < 0n ? -n : n).toString(2).length
}

export function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q
}

export function floorMod(a: bigint, b: bigint): bigint {
  const r = a % b
  return r !== 0n && r < 0n !== b < 0n ? r + b : r
}

function intOp(op: string, a: bigint, b: bigint): PyValue {
  switch (op) {
    case '+':
      return a + b
    case '-':
      return a - b
    case '*':
      if (bitLength(a) + bitLength(b) > 4_000_000) err('MemoryError', 'integer result too large for the sandbox')
      return a * b
    case '/':
      if (b === 0n) err('ZeroDivisionError', 'division by zero')
      return Number(a) / Number(b)
    case '//':
      if (b === 0n) err('ZeroDivisionError', 'integer division or modulo by zero')
      return floorDiv(a, b)
    case '%':
      if (b === 0n) err('ZeroDivisionError', 'integer modulo by zero')
      return floorMod(a, b)
    case '**':
      if (b < 0n) {
        if (a === 0n) err('ZeroDivisionError', '0.0 cannot be raised to a negative power')
        return Math.pow(Number(a), Number(b))
      }
      if (a !== 0n && a !== 1n && a !== -1n && bitLength(a) * Number(b) > 4_000_000) {
        err('MemoryError', 'integer result too large for the sandbox')
      }
      return a ** b
    case '<<':
      if (b < 0n) err('ValueError', 'negative shift count')
      if (a !== 0n && b > 4_000_000n) err('MemoryError', 'integer result too large for the sandbox')
      return a << b
    case '>>':
      if (b < 0n) err('ValueError', 'negative shift count')
      return a >> b
    case '&':
      return a & b
    case '|':
      return a | b
    case '^':
      return a ^ b
    default:
      err('TypeError', `unsupported operand type(s) for ${op}: 'int' and 'int'`)
  }
}

function floatOp(op: string, x: number, y: number, a: PyValue, b: PyValue): PyValue {
  switch (op) {
    case '+':
      return x + y
    case '-':
      return x - y
    case '*':
      return x * y
    case '/':
      if (y === 0) err('ZeroDivisionError', 'float division by zero')
      return x / y
    case '//':
      if (y === 0) err('ZeroDivisionError', 'float floor division by zero')
      return Math.floor(x / y)
    case '%': {
      if (y === 0) err('ZeroDivisionError', 'float modulo')
      const r = x % y
      return r !== 0 && r < 0 !== y < 0 ? r + y : r
    }
    case '**': {
      if (x === 0 && y < 0) err('ZeroDivisionError', '0.0 cannot be raised to a negative power')
      const r = Math.pow(x, y)
      if (Number.isNaN(r) && !Number.isNaN(x) && !Number.isNaN(y)) err('ValueError', 'complex results are not supported in this sandbox')
      if (!Number.isFinite(r) && Number.isFinite(x) && Number.isFinite(y)) err('OverflowError', '(34, \'Numerical result out of range\')')
      return r
    }
    default:
      err('TypeError', `unsupported operand type(s) for ${op}: '${typeName(a)}' and '${typeName(b)}'`)
  }
}

function repeat(seq: PyValue, times: bigint): PyValue {
  const n = times < 0n ? 0 : Number(times)
  if (typeof seq === 'string') {
    guardSize(seq.length * n)
    return seq.repeat(n)
  }
  if (seq instanceof PyList || seq instanceof PyTuple) {
    guardSize(seq.items.length * n)
    const items: PyValue[] = []
    for (let i = 0; i < n; i++) items.push(...seq.items)
    return seq instanceof PyList ? new PyList(items) : new PyTuple(items)
  }
  if (seq instanceof PyBytes) {
    guardSize(seq.data.length * n)
    const out = new Uint8Array(seq.data.length * n)
    for (let i = 0; i < n; i++) out.set(seq.data, i * seq.data.length)
    return new PyBytes(out)
  }
  err('TypeError', `can't multiply sequence by non-int of type '${typeName(seq)}'`)
}

function isSequence(v: PyValue): boolean {
  return typeof v === 'string' || v instanceof PyList || v instanceof PyTuple || v instanceof PyBytes
}

const OPERATOR_METHODS: Record<string, string> = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'truediv', '//': 'floordiv', '%': 'mod', '**': 'pow', '&': 'and', '|': 'or', '^': 'xor', '<<': 'lshift', '>>': 'rshift', '@': 'matmul' }

export function binop(op: string, a: PyValue, b: PyValue): PyValue {
  if (a instanceof PyInstance || b instanceof PyInstance) {
    let own = dunder(a, `__${OPERATOR_METHODS[op]}__`, b)
    if (own === undefined) own = dunder(b, `__r${OPERATOR_METHODS[op]}__`, a)
    if (own !== undefined) return own
  }
  if (isNumeric(a) && isNumeric(b)) {
    if (typeof a === 'number' || typeof b === 'number') return floatOp(op, toNum(a), toNum(b), a, b)
    return intOp(op, toBig(a), toBig(b))
  }
  switch (op) {
    case '+':
      if (typeof a === 'string') {
        if (typeof b === 'string') {
          guardSize(a.length + b.length)
          return a + b
        }
        err('TypeError', `can only concatenate str (not "${typeName(b)}") to str`)
      }
      if (a instanceof PyList) {
        if (b instanceof PyList) return new PyList([...a.items, ...b.items])
        err('TypeError', `can only concatenate list (not "${typeName(b)}") to list`)
      }
      if (a instanceof PyTuple) {
        if (b instanceof PyTuple) return new PyTuple([...a.items, ...b.items])
        err('TypeError', `can only concatenate tuple (not "${typeName(b)}") to tuple`)
      }
      if (a instanceof PyBytes && b instanceof PyBytes) {
        const out = new Uint8Array(a.data.length + b.data.length)
        out.set(a.data)
        out.set(b.data, a.data.length)
        return new PyBytes(out)
      }
      break
    case '*':
      if (isSequence(a)) {
        if (isInt(b)) return repeat(a, toBig(b))
        err('TypeError', `can't multiply sequence by non-int of type '${typeName(b)}'`)
      }
      if (isSequence(b)) {
        if (isInt(a)) return repeat(b, toBig(a))
        err('TypeError', `can't multiply sequence by non-int of type '${typeName(a)}'`)
      }
      break
    case '%':
      if (typeof a === 'string') return percentFormat(a, b)
      break
    case '|':
      if (a instanceof PySet && b instanceof PySet) return new PySet([...a.items(), ...b.items()])
      if (a instanceof PyDict && b instanceof PyDict) {
        const out = new PyDict()
        for (const [k, v] of a.entries()) out.set(k, v)
        for (const [k, v] of b.entries()) out.set(k, v)
        return out
      }
      break
    case '&':
      if (a instanceof PySet && b instanceof PySet) return new PySet(a.items().filter((x) => b.has(x)))
      break
    case '-':
      if (a instanceof PySet && b instanceof PySet) return new PySet(a.items().filter((x) => !b.has(x)))
      break
    case '^':
      if (a instanceof PySet && b instanceof PySet) {
        return new PySet([...a.items().filter((x) => !b.has(x)), ...b.items().filter((x) => !a.has(x))])
      }
      break
  }
  err('TypeError', `unsupported operand type(s) for ${op}: '${typeName(a)}' and '${typeName(b)}'`)
}

export function unaryop(op: string, v: PyValue): PyValue {
  const own = dunder(v, op === '-' ? '__neg__' : op === '+' ? '__pos__' : '__invert__')
  if (own !== undefined) return own
  if (op === '-') {
    if (typeof v === 'number') return -v
    if (isInt(v)) return -toBig(v)
  } else if (op === '+') {
    if (typeof v === 'number') return v
    if (isInt(v)) return toBig(v)
  } else if (op === '~') {
    if (isInt(v)) return ~toBig(v)
  }
  err('TypeError', `bad operand type for unary ${op}: '${typeName(v)}'`)
}

/** Ordering for <, <=, >, >= and sorting. NaN result means "unordered" (every comparison is False). */
export function order(a: PyValue, b: PyValue, op = '<'): number {
  if (a instanceof PyInstance || b instanceof PyInstance) {
    let less = dunder(a, '__lt__', b)
    if (less === undefined) less = dunder(b, '__gt__', a)
    if (less !== undefined) {
      if (truthy(less)) return -1
      return pyEquals(a, b) ? 0 : 1
    }
    let more = dunder(a, '__gt__', b)
    if (more === undefined) more = dunder(b, '__lt__', a)
    if (more !== undefined) return truthy(more) ? 1 : pyEquals(a, b) ? 0 : -1
  }
  if (isNumeric(a) && isNumeric(b)) {
    if (typeof a === 'number' || typeof b === 'number') {
      const x = toNum(a)
      const y = toNum(b)
      return x < y ? -1 : x > y ? 1 : x === y ? 0 : NaN
    }
    const x = toBig(a)
    const y = toBig(b)
    return x < y ? -1 : x > y ? 1 : 0
  }
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
  if ((a instanceof PyList && b instanceof PyList) || (a instanceof PyTuple && b instanceof PyTuple)) {
    const n = Math.min(a.items.length, b.items.length)
    for (let i = 0; i < n; i++) {
      if (!pyEquals(a.items[i], b.items[i])) return order(a.items[i], b.items[i], op)
    }
    return a.items.length - b.items.length
  }
  if (a instanceof PyBytes && b instanceof PyBytes) {
    const x = latin1(a.data)
    const y = latin1(b.data)
    return x < y ? -1 : x > y ? 1 : 0
  }
  if (a instanceof PySet && b instanceof PySet) {
    const aInB = a.items().every((x) => b.has(x))
    const bInA = b.items().every((x) => a.has(x))
    if (aInB && bInA) return 0
    if (aInB) return -1
    if (bInA) return 1
    return NaN
  }
  err('TypeError', `'${op}' not supported between instances of '${typeName(a)}' and '${typeName(b)}'`)
}

function isSame(a: PyValue, b: PyValue): boolean {
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b
  return a === b
}

export function compare(op: string, a: PyValue, b: PyValue): boolean {
  switch (op) {
    case '==':
      return pyEquals(a, b)
    case '!=':
      return !pyEquals(a, b)
    case 'is':
      return isSame(a, b)
    case 'is not':
      return !isSame(a, b)
    case 'in':
      return contains(b, a)
    case 'not in':
      return !contains(b, a)
  }
  const c = order(a, b, op)
  switch (op) {
    case '<':
      return c < 0
    case '<=':
      return c <= 0
    case '>':
      return c > 0
    default:
      return c >= 0
  }
}

/* ------------------------------------------------------------------ */
/* Indexing & slicing                                                  */
/* ------------------------------------------------------------------ */

function indexNumber(key: PyValue, container: string): number {
  if (isInt(key)) return Number(toBig(key))
  if (container === 'str') err('TypeError', `string indices must be integers, not '${typeName(key)}'`)
  err('TypeError', `${container} indices must be integers or slices, not ${typeName(key)}`)
}

function normIndex(i: number, len: number, label: string): number {
  const idx = i < 0 ? i + len : i
  if (idx < 0 || idx >= len) err('IndexError', `${label} index out of range`)
  return idx
}

function sliceInt(v: PyValue): number {
  if (isInt(v)) return Number(toBig(v))
  err('TypeError', 'slice indices must be integers or None or have an __index__ method')
}

/** CPython's PySlice_AdjustIndices: returns [start, stop, step, count]. */
export function sliceIndices(len: number, lo: PyValue, hi: PyValue, stepV: PyValue): [number, number, number, number] {
  const step = stepV === null ? 1 : sliceInt(stepV)
  if (step === 0) err('ValueError', 'slice step cannot be zero')
  const adjust = (v: PyValue, def: number) => {
    if (v === null) return def
    let i = sliceInt(v)
    if (i < 0) {
      i += len
      if (i < 0) i = step < 0 ? -1 : 0
    } else if (i >= len) i = step < 0 ? len - 1 : len
    return i
  }
  const start = adjust(lo, step < 0 ? len - 1 : 0)
  const stop = adjust(hi, step < 0 ? -1 : len)
  let count = 0
  if (step < 0) count = stop < start ? Math.floor((start - stop - 1) / -step) + 1 : 0
  else count = start < stop ? Math.floor((stop - start - 1) / step) + 1 : 0
  return [start, stop, step, count]
}

function pick<T>(src: ArrayLike<T>, lo: PyValue, hi: PyValue, step: PyValue): T[] {
  const [start, , st, count] = sliceIndices(src.length, lo, hi, step)
  const out: T[] = new Array(count)
  for (let i = 0, j = start; i < count; i++, j += st) out[i] = src[j]
  return out
}

export function getSlice(obj: PyValue, lo: PyValue, hi: PyValue, step: PyValue): PyValue {
  if (obj instanceof PyList) return new PyList(pick(obj.items, lo, hi, step))
  if (obj instanceof PyTuple) return new PyTuple(pick(obj.items, lo, hi, step))
  if (typeof obj === 'string') {
    const units = strUnits(obj)
    if (typeof units === 'string' && step === null) {
      const [start, stop] = sliceIndices(units.length, lo, hi, null)
      return stop > start ? units.slice(start, stop) : ''
    }
    return pick(units, lo, hi, step).join('')
  }
  if (obj instanceof PyBytes) return new PyBytes(Uint8Array.from(pick(obj.data, lo, hi, step)))
  if (obj instanceof PyRange) {
    const [start, , st, count] = sliceIndices(obj.length, lo, hi, step)
    const newStart = obj.at(start)
    const newStep = obj.step * BigInt(st)
    return new PyRange(newStart, newStart + newStep * BigInt(count), newStep)
  }
  err('TypeError', `'${typeName(obj)}' object is not subscriptable`)
}

export function setSlice(obj: PyValue, lo: PyValue, hi: PyValue, step: PyValue, value: PyValue) {
  if (!(obj instanceof PyList)) {
    err('TypeError', `'${typeName(obj)}' object does not support item assignment`)
  }
  const items = materialize(value)
  const [start, stop, st, count] = sliceIndices(obj.items.length, lo, hi, step)
  if (st === 1) {
    obj.items.splice(start, Math.max(0, stop - start), ...items)
    return
  }
  if (items.length !== count) {
    err('ValueError', `attempt to assign sequence of size ${items.length} to extended slice of size ${count}`)
  }
  for (let i = 0, j = start; i < count; i++, j += st) obj.items[j] = items[i]
}

export function delSlice(obj: PyValue, lo: PyValue, hi: PyValue, step: PyValue) {
  if (!(obj instanceof PyList)) err('TypeError', `'${typeName(obj)}' object does not support item deletion`)
  const [start, stop, st, count] = sliceIndices(obj.items.length, lo, hi, step)
  if (st === 1) {
    obj.items.splice(start, Math.max(0, stop - start))
    return
  }
  const drop = new Set<number>()
  for (let i = 0, j = start; i < count; i++, j += st) drop.add(j)
  obj.items = obj.items.filter((_, i) => !drop.has(i))
}

export function getItem(obj: PyValue, key: PyValue): PyValue {
  const own = dunder(obj, '__getitem__', key)
  if (own !== undefined) return own
  if (obj instanceof PyList) return obj.items[normIndex(indexNumber(key, 'list'), obj.items.length, 'list')]
  if (obj instanceof PyTuple) return obj.items[normIndex(indexNumber(key, 'tuple'), obj.items.length, 'tuple')]
  if (typeof obj === 'string') {
    const units = strUnits(obj)
    return units[normIndex(indexNumber(key, 'str'), units.length, 'string')]
  }
  if (obj instanceof PyDict) {
    const v = obj.get(key)
    if (v === undefined) return obj.missing ? obj.missing(key) : keyError(key)
    return v
  }
  if (obj instanceof PyBytes) return BigInt(obj.data[normIndex(indexNumber(key, 'byte'), obj.data.length, 'index')])
  if (obj instanceof PyRange) return obj.at(normIndex(indexNumber(key, 'range'), obj.length, 'range object'))
  if (obj instanceof PyObject) {
    const getter = obj.attrs.get('__getitem__')
    if (getter instanceof PyBuiltin) return getter.fn([key], new Map())
  }
  err('TypeError', `'${typeName(obj)}' object is not subscriptable`)
}

export function setItem(obj: PyValue, key: PyValue, value: PyValue) {
  if (dunder(obj, '__setitem__', key, value) !== undefined) return
  if (obj instanceof PyList) {
    obj.items[normIndex(indexNumber(key, 'list'), obj.items.length, 'list assignment')] = value
    return
  }
  if (obj instanceof PyDict) {
    obj.set(key, value)
    return
  }
  err('TypeError', `'${typeName(obj)}' object does not support item assignment`)
}

export function delItem(obj: PyValue, key: PyValue) {
  if (dunder(obj, '__delitem__', key) !== undefined) return
  if (obj instanceof PyList) {
    obj.items.splice(normIndex(indexNumber(key, 'list'), obj.items.length, 'list assignment'), 1)
    return
  }
  if (obj instanceof PyDict) {
    if (!obj.delete(key)) keyError(key)
    return
  }
  err('TypeError', `'${typeName(obj)}' object doesn't support item deletion`)
}

/* ------------------------------------------------------------------ */
/* Sorting                                                             */
/* ------------------------------------------------------------------ */

export function sortValues(items: PyValue[], keyFn: (v: PyValue) => PyValue, hasKey: boolean, reverse: boolean): PyValue[] {
  const keyed = items.map((v) => ({ v, k: hasKey ? keyFn(v) : v }))
  keyed.sort((a, b) => {
    const c = order(a.k, b.k, '<')
    const r = Number.isNaN(c) ? 0 : c
    return reverse ? -r : r
  })
  return keyed.map((x) => x.v)
}
