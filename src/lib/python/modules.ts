// Importable modules for the sandbox: math, random, time, string, base64, binascii, hashlib,
// json, os, sys, itertools, functools, re and secrets.
import { HASHES, crc32, toHex } from './hash'
import {
  asBig,
  asBytes,
  asFloat,
  asInt,
  asStr,
  err,
  fromLatin1,
  iterate,
  latin1,
  materialize,
} from './ops'
import type { Runtime } from './runtime'
import {
  PyBuiltin,
  PyBytes,
  PyDict,
  PyException,
  PyExc,
  PyIterator,
  PyList,
  PyModule,
  PyObject,
  PyTuple,
  floatRepr,
  isNumeric,
  strOf,
  strRepr,
  toBig,
  toNum,
  truthy,
  typeName,
  type NativeFn,
  type PyValue,
} from './values'

export const AVAILABLE_MODULES = [
  'math', 'random', 'time', 'string', 'base64', 'binascii', 'hashlib', 'json', 'os', 'sys', 'itertools', 'functools', 're', 'secrets',
]

const fn = (name: string, f: NativeFn) => new PyBuiltin(name, f)

function excType(name: string): PyBuiltin {
  return new PyBuiltin(name, (a) => new PyExc(name, a), name)
}

/* ------------------------------------------------------------------ */
/* math                                                                */
/* ------------------------------------------------------------------ */

function toIntegral(x: number, op: (n: number) => number): bigint {
  if (Number.isNaN(x)) err('ValueError', 'cannot convert float NaN to integer')
  if (!Number.isFinite(x)) err('OverflowError', 'cannot convert float infinity to integer')
  return BigInt(op(x))
}

function isqrt(n: bigint): bigint {
  if (n < 0n) err('ValueError', 'isqrt() argument must be nonnegative')
  if (n < 2n) return n
  let x = BigInt(Math.floor(Math.sqrt(Number(n))))
  while (x * x > n) x--
  while ((x + 1n) * (x + 1n) <= n) x++
  return x
}

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a
  b = b < 0n ? -b : b
  while (b) [a, b] = [b, a % b]
  return a
}

function mathModule(): PyModule {
  const real = (name: string, f: (x: number) => number, domain?: (x: number) => boolean) =>
    fn(name, (a) => {
      const x = asFloat(a[0], `${name}() argument`)
      if (domain && !domain(x)) err('ValueError', 'math domain error')
      return f(x)
    })
  return new PyModule('math', {
    pi: Math.PI,
    e: Math.E,
    tau: Math.PI * 2,
    inf: Infinity,
    nan: NaN,
    sqrt: real('sqrt', Math.sqrt, (x) => x >= 0),
    exp: real('exp', Math.exp),
    sin: real('sin', Math.sin),
    cos: real('cos', Math.cos),
    tan: real('tan', Math.tan),
    asin: real('asin', Math.asin, (x) => x >= -1 && x <= 1),
    acos: real('acos', Math.acos, (x) => x >= -1 && x <= 1),
    atan: real('atan', Math.atan),
    fabs: real('fabs', Math.abs),
    log2: real('log2', Math.log2, (x) => x > 0),
    log10: real('log10', Math.log10, (x) => x > 0),
    degrees: real('degrees', (x) => (x * 180) / Math.PI),
    radians: real('radians', (x) => (x * Math.PI) / 180),
    atan2: fn('atan2', (a) => Math.atan2(asFloat(a[0], 'y'), asFloat(a[1], 'x'))),
    hypot: fn('hypot', (a) => Math.hypot(...a.map((x) => asFloat(x, 'hypot() argument')))),
    pow: fn('pow', (a) => Math.pow(asFloat(a[0], 'x'), asFloat(a[1], 'y'))),
    copysign: fn('copysign', (a) => {
      const x = Math.abs(asFloat(a[0], 'x'))
      const y = asFloat(a[1], 'y')
      return y < 0 || Object.is(y, -0) ? -x : x
    }),
    log: fn('log', (a) => {
      const x = asFloat(a[0], 'log() argument')
      if (x <= 0) err('ValueError', 'math domain error')
      if (a.length > 1) {
        const base = asFloat(a[1], 'base')
        if (base <= 0 || base === 1) err('ValueError', 'math domain error')
        return Math.log(x) / Math.log(base)
      }
      return Math.log(x)
    }),
    floor: fn('floor', (a) => (typeof a[0] === 'bigint' ? a[0] : toIntegral(asFloat(a[0], 'floor() argument'), Math.floor))),
    ceil: fn('ceil', (a) => (typeof a[0] === 'bigint' ? a[0] : toIntegral(asFloat(a[0], 'ceil() argument'), Math.ceil))),
    trunc: fn('trunc', (a) => (typeof a[0] === 'bigint' ? a[0] : toIntegral(asFloat(a[0], 'trunc() argument'), Math.trunc))),
    isnan: fn('isnan', (a) => Number.isNaN(asFloat(a[0], 'x'))),
    isinf: fn('isinf', (a) => {
      const x = asFloat(a[0], 'x')
      return !Number.isFinite(x) && !Number.isNaN(x)
    }),
    isfinite: fn('isfinite', (a) => Number.isFinite(asFloat(a[0], 'x'))),
    isclose: fn('isclose', (a, k) => {
      const x = asFloat(a[0], 'a')
      const y = asFloat(a[1], 'b')
      const rel = k.has('rel_tol') ? asFloat(k.get('rel_tol'), 'rel_tol') : 1e-9
      const abs = k.has('abs_tol') ? asFloat(k.get('abs_tol'), 'abs_tol') : 0
      return x === y || Math.abs(x - y) <= Math.max(rel * Math.max(Math.abs(x), Math.abs(y)), abs)
    }),
    factorial: fn('factorial', (a) => {
      const n = asBig(a[0], 'factorial() argument')
      if (n < 0n) err('ValueError', 'factorial() not defined for negative values')
      if (n > 5000n) err('MemoryError', 'factorial too large for the sandbox')
      let r = 1n
      for (let i = 2n; i <= n; i++) r *= i
      return r
    }),
    gcd: fn('gcd', (a) => a.reduce<bigint>((acc, x) => gcd(acc, asBig(x, 'gcd() argument')), 0n)),
    lcm: fn('lcm', (a) =>
      a.reduce<bigint>((acc, x) => {
        const n = asBig(x, 'lcm() argument')
        if (acc === 0n || n === 0n) return 0n
        const r = (acc * n) / gcd(acc, n)
        return r < 0n ? -r : r
      }, 1n),
    ),
    isqrt: fn('isqrt', (a) => isqrt(asBig(a[0], 'isqrt() argument'))),
    comb: fn('comb', (a) => {
      const n = asBig(a[0], 'n')
      let k = asBig(a[1], 'k')
      if (n < 0n || k < 0n) err('ValueError', 'n and k must be non-negative integers')
      if (k > n) return 0n
      if (k > n - k) k = n - k
      let r = 1n
      for (let i = 1n; i <= k; i++) r = (r * (n - k + i)) / i
      return r
    }),
    perm: fn('perm', (a) => {
      const n = asBig(a[0], 'n')
      const k = a.length > 1 && a[1] !== null ? asBig(a[1], 'k') : n
      if (k > n) return 0n
      let r = 1n
      for (let i = 0n; i < k; i++) r *= n - i
      return r
    }),
    prod: fn('prod', (a, k) => {
      let acc: PyValue = k.get('start') ?? 1n
      for (const x of materialize(a[0])) {
        acc = isNumeric(acc) && isNumeric(x) && typeof acc !== 'number' && typeof x !== 'number' ? toBig(acc) * toBig(x) : toNum(acc as number) * toNum(x as number)
      }
      return acc
    }),
    fsum: fn('fsum', (a) => materialize(a[0]).reduce<number>((s, x) => s + asFloat(x, 'fsum() item'), 0)),
  })
}

/* ------------------------------------------------------------------ */
/* random & secrets                                                    */
/* ------------------------------------------------------------------ */

function mulberry32(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function seedFrom(v: PyValue): number {
  const text = v === null ? String(Date.now()) : strOf(v)
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

function randBelow(n: bigint, rng: () => number): bigint {
  if (n <= 0n) err('ValueError', 'empty range for randrange()')
  if (n <= 2n ** 52n) return BigInt(Math.floor(rng() * Number(n)))
  let r = 0n
  const bits = n.toString(2).length
  do {
    r = 0n
    for (let i = 0; i < bits; i += 30) r = (r << 30n) | BigInt(Math.floor(rng() * 2 ** 30))
    r &= (1n << BigInt(bits)) - 1n
  } while (r >= n)
  return r
}

function randomFunctions(rng: () => number): Record<string, PyValue> {
  const range = (a: PyValue[]): bigint => {
    const start = a.length > 1 ? asBig(a[0], 'start') : 0n
    const stop = a.length > 1 ? asBig(a[1], 'stop') : asBig(a[0], 'stop')
    const step = a.length > 2 ? asBig(a[2], 'step') : 1n
    if (step === 0n) err('ValueError', 'zero step for randrange()')
    const width = stop - start
    const n = step > 0n ? (width + step - 1n) / step : (width + step + 1n) / step
    if (n <= 0n) err('ValueError', `empty range for randrange() (${start}, ${stop}, ${width})`)
    return start + step * randBelow(n, rng)
  }
  return {
    random: fn('random', () => rng()),
    randint: fn('randint', (a) => {
      const lo = asBig(a[0], 'a')
      const hi = asBig(a[1], 'b')
      if (hi < lo) err('ValueError', `empty range for randrange() (${lo}, ${hi + 1n}, ${hi + 1n - lo})`)
      return lo + randBelow(hi - lo + 1n, rng)
    }),
    randrange: fn('randrange', range),
    uniform: fn('uniform', (a) => {
      const lo = asFloat(a[0], 'a')
      const hi = asFloat(a[1], 'b')
      return lo + (hi - lo) * rng()
    }),
    choice: fn('choice', (a) => {
      const items = materialize(a[0])
      if (!items.length) err('IndexError', 'Cannot choose from an empty sequence')
      return items[Math.floor(rng() * items.length)]
    }),
    choices: fn('choices', (a, k) => {
      const items = materialize(a[0])
      const count = k.has('k') ? asInt(k.get('k'), 'k') : 1
      if (!items.length) err('IndexError', 'Cannot choose from an empty sequence')
      return new PyList(Array.from({ length: count }, () => items[Math.floor(rng() * items.length)]))
    }),
    shuffle: fn('shuffle', (a) => {
      const list = a[0]
      if (!(list instanceof PyList)) err('TypeError', `'${typeName(list ?? null)}' object does not support item assignment`)
      for (let i = list.items.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        ;[list.items[i], list.items[j]] = [list.items[j], list.items[i]]
      }
      return null
    }),
    sample: fn('sample', (a, k) => {
      const items = materialize(a[0])
      const count = asInt(a[1] ?? k.get('k'), 'k')
      if (count < 0 || count > items.length) err('ValueError', 'Sample larger than population or is negative')
      const pool = items.slice()
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        ;[pool[i], pool[j]] = [pool[j], pool[i]]
      }
      return new PyList(pool.slice(0, count))
    }),
    getrandbits: fn('getrandbits', (a) => randBelow(1n << asBig(a[0], 'k'), rng)),
  }
}

function randomModule(seed?: number): PyModule {
  let rng = mulberry32(seed ?? seedFrom(null) ^ Math.floor(Math.random() * 2 ** 32))
  const mod = new PyModule('random', randomFunctions(() => rng()))
  mod.attrs.set(
    'seed',
    fn('seed', (a) => {
      rng = mulberry32(seedFrom(a[0] ?? null))
      return null
    }),
  )
  return mod
}

function cryptoRandom(): number {
  const buf = new Uint32Array(2)
  globalThis.crypto.getRandomValues(buf)
  return (buf[0] * 2 ** 21 + (buf[1] >>> 11)) / 2 ** 53
}

function secretsModule(): PyModule {
  const bytes = (n: number) => {
    const out = new Uint8Array(n)
    globalThis.crypto.getRandomValues(out)
    return out
  }
  const nbytes = (a: PyValue[]) => (a[0] === undefined || a[0] === null ? 32 : asInt(a[0], 'nbytes'))
  return new PyModule('secrets', {
    token_bytes: fn('token_bytes', (a) => new PyBytes(bytes(nbytes(a)))),
    token_hex: fn('token_hex', (a) => toHex(bytes(nbytes(a)))),
    token_urlsafe: fn('token_urlsafe', (a) => b64encode(bytes(nbytes(a)), B64_URL).replace(/=+$/, '')),
    randbelow: fn('randbelow', (a) => randBelow(asBig(a[0], 'exclusive_upper_bound'), cryptoRandom)),
    choice: randomFunctions(cryptoRandom).choice,
    compare_digest: fn('compare_digest', (a) => strOf(a[0]) === strOf(a[1])),
  })
}

/* ------------------------------------------------------------------ */
/* base64 / binascii                                                   */
/* ------------------------------------------------------------------ */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function b64encode(data: Uint8Array, alphabet = B64): string {
  let out = ''
  for (let i = 0; i < data.length; i += 3) {
    const n = (data[i] << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0)
    out += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63]
    out += i + 1 < data.length ? alphabet[(n >> 6) & 63] : '='
    out += i + 2 < data.length ? alphabet[n & 63] : '='
  }
  return out
}

function binasciiError(message: string): never {
  const e = new PyException('binascii.Error', message)
  e.pyValue = new PyExc('binascii.Error', [message])
  throw e
}

export function b64decode(text: string, alphabet = B64, validate = false): Uint8Array {
  const lookup = new Map([...alphabet].map((c, i) => [c, i]))
  let data = ''
  let pads = 0
  for (const c of text) {
    if (lookup.has(c)) {
      if (pads && validate) binasciiError('Discontinuous padding (not supported)')
      data += c
    } else if (c === '=') pads++
    else if (validate) binasciiError('Only base64 data is allowed')
  }
  const rem = data.length % 4
  if (rem === 1) {
    binasciiError(`Invalid base64-encoded string: number of data characters (${data.length}) cannot be 1 more than a multiple of 4`)
  }
  if (rem && pads < 4 - rem) binasciiError('Incorrect padding')
  const out = new Uint8Array(Math.floor((data.length * 3) / 4))
  let buf = 0
  let bits = 0
  let o = 0
  for (const c of data) {
    buf = ((buf << 6) | (lookup.get(c) ?? 0)) & 0xffffff
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[o++] = (buf >> bits) & 0xff
    }
  }
  return out.slice(0, o)
}

function b32encode(data: Uint8Array): string {
  let out = ''
  let buf = 0
  let bits = 0
  for (const byte of data) {
    buf = ((buf << 8) | byte) & 0xffff
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += B32[(buf >> bits) & 31]
    }
  }
  if (bits) out += B32[(buf << (5 - bits)) & 31]
  while (out.length % 8) out += '='
  return out
}

function b32decode(text: string, casefold: boolean): Uint8Array {
  let s = casefold ? text.toUpperCase() : text
  if (s.length % 8) binasciiError('Incorrect padding')
  s = s.replace(/=+$/, '')
  const out: number[] = []
  let buf = 0
  let bits = 0
  for (const c of s) {
    const v = B32.indexOf(c)
    if (v < 0) binasciiError('Non-base32 digit found')
    buf = ((buf << 5) | v) & 0xffff
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out.push((buf >> bits) & 0xff)
    }
  }
  return new Uint8Array(out)
}

function dataArg(v: PyValue | undefined, what: string): Uint8Array {
  return asBytes(v, what, true)
}

function base64Module(): PyModule {
  const enc = (alphabet: string) => (a: PyValue[]) => new PyBytes(fromLatin1(b64encode(asBytes(a[0], 'argument'), alphabet)))
  const dec = (alphabet: string) => (a: PyValue[], k: Map<string, PyValue>) =>
    new PyBytes(b64decode(latin1(dataArg(a[0], 'argument')), alphabet, truthy(k.get('validate') ?? false)))
  return new PyModule('base64', {
    b64encode: fn('b64encode', enc(B64)),
    b64decode: fn('b64decode', dec(B64)),
    standard_b64encode: fn('standard_b64encode', enc(B64)),
    standard_b64decode: fn('standard_b64decode', dec(B64)),
    urlsafe_b64encode: fn('urlsafe_b64encode', enc(B64_URL)),
    urlsafe_b64decode: fn('urlsafe_b64decode', dec(B64_URL)),
    b32encode: fn('b32encode', (a) => new PyBytes(fromLatin1(b32encode(asBytes(a[0], 'argument'))))),
    b32decode: fn('b32decode', (a, k) => new PyBytes(b32decode(latin1(dataArg(a[0], 'argument')), truthy(a[1] ?? k.get('casefold') ?? false)))),
    b16encode: fn('b16encode', (a) => new PyBytes(fromLatin1(toHex(asBytes(a[0], 'argument')).toUpperCase()))),
    b16decode: fn('b16decode', (a, k) => {
      let s = latin1(dataArg(a[0], 'argument'))
      if (truthy(a[1] ?? k.get('casefold') ?? false)) s = s.toUpperCase()
      if (s.length % 2) binasciiError('Odd-length string')
      if (/[^0-9A-F]/.test(s)) binasciiError('Non-base16 digit found')
      return new PyBytes(Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16)))
    }),
    binascii: new PyModule('binascii', {}),
  })
}

function binasciiModule(): PyModule {
  const hexlify = fn('hexlify', (a) => new PyBytes(fromLatin1(toHex(asBytes(a[0], 'argument')))))
  const unhexlify = fn('unhexlify', (a) => {
    const s = latin1(dataArg(a[0], 'argument'))
    if (s.length % 2) binasciiError('Odd-length string')
    if (/[^0-9a-fA-F]/.test(s)) binasciiError('Non-hexadecimal digit found')
    return new PyBytes(Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16)))
  })
  return new PyModule('binascii', {
    hexlify,
    unhexlify,
    b2a_hex: hexlify,
    a2b_hex: unhexlify,
    b2a_base64: fn('b2a_base64', (a) => new PyBytes(fromLatin1(b64encode(asBytes(a[0], 'argument')) + '\n'))),
    a2b_base64: fn('a2b_base64', (a) => new PyBytes(b64decode(latin1(dataArg(a[0], 'argument'))))),
    crc32: fn('crc32', (a) => BigInt(crc32(asBytes(a[0], 'argument'), a[1] === undefined ? 0 : asInt(a[1], 'crc')))),
    Error: excType('binascii.Error'),
  })
}

/* ------------------------------------------------------------------ */
/* hashlib                                                             */
/* ------------------------------------------------------------------ */

function hashInput(v: PyValue | undefined): Uint8Array {
  if (v === undefined) return new Uint8Array()
  if (typeof v === 'string') err('TypeError', 'Strings must be encoded before hashing')
  if (v instanceof PyBytes) return v.data
  err('TypeError', `object supporting the buffer API required`)
}

function hashObject(algo: string, initial: Uint8Array): PyObject {
  const spec = HASHES[algo]
  let data = initial
  const obj = new PyObject('_hashlib.HASH', {
    name: algo,
    digest_size: BigInt(spec.size),
    block_size: BigInt(spec.block),
    __repr__: `<${algo} _hashlib.HASH object @ 0x7f3a0c1d2e40>`,
  })
  obj.attrs.set(
    'update',
    fn('update', (a) => {
      const more = hashInput(a[0])
      const merged = new Uint8Array(data.length + more.length)
      merged.set(data)
      merged.set(more, data.length)
      data = merged
      return null
    }),
  )
  obj.attrs.set('digest', fn('digest', () => new PyBytes(spec.fn(data))))
  obj.attrs.set('hexdigest', fn('hexdigest', () => toHex(spec.fn(data))))
  obj.attrs.set('copy', fn('copy', () => hashObject(algo, data)))
  return obj
}

function hashlibModule(): PyModule {
  const attrs: Record<string, PyValue> = {
    algorithms_available: new PyList(Object.keys(HASHES)),
    algorithms_guaranteed: new PyList(Object.keys(HASHES)),
    new: fn('new', (a) => {
      const name = asStr(a[0], 'name').toLowerCase()
      if (!HASHES[name]) err('ValueError', `unsupported hash type ${name} (the sandbox has md5, sha1 and sha256)`)
      return hashObject(name, hashInput(a[1]))
    }),
  }
  for (const algo of Object.keys(HASHES)) attrs[algo] = fn(algo, (a) => hashObject(algo, hashInput(a[0])))
  return new PyModule('hashlib', attrs)
}

/* ------------------------------------------------------------------ */
/* json                                                                */
/* ------------------------------------------------------------------ */

function jsonString(s: string): string {
  return JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}

function jsonDump(v: PyValue, indent: string | null, sortKeys: boolean, level: number): string {
  if (v === null) return 'null'
  if (v === true) return 'true'
  if (v === false) return 'false'
  if (typeof v === 'bigint') return v.toString()
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'NaN'
    if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity'
    return floatRepr(v)
  }
  if (typeof v === 'string') return jsonString(v)
  const nl = indent === null ? '' : '\n' + indent.repeat(level + 1)
  const close = indent === null ? '' : '\n' + indent.repeat(level)
  const sep = indent === null ? ', ' : ','
  if (v instanceof PyList || v instanceof PyTuple) {
    if (!v.items.length) return '[]'
    return '[' + nl + v.items.map((x) => jsonDump(x, indent, sortKeys, level + 1)).join(sep + nl) + close + ']'
  }
  if (v instanceof PyDict) {
    if (!v.map.size) return '{}'
    let entries = v.entries().map(([k, val]): [string, PyValue] => {
      let key: string
      if (typeof k === 'string') key = k
      else if (k === null) key = 'null'
      else if (typeof k === 'boolean') key = k ? 'true' : 'false'
      else if (typeof k === 'bigint' || typeof k === 'number') key = typeof k === 'number' ? floatRepr(k) : k.toString()
      else err('TypeError', `keys must be str, int, float, bool or None, not ${typeName(k)}`)
      return [key, val]
    })
    if (sortKeys) entries = entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return '{' + nl + entries.map(([k, val]) => `${jsonString(k)}: ${jsonDump(val, indent, sortKeys, level + 1)}`).join(sep + nl) + close + '}'
  }
  err('TypeError', `Object of type ${typeName(v)} is not JSON serializable`)
}

function fromJson(v: unknown): PyValue {
  if (v === null) return null
  if (typeof v === 'boolean' || typeof v === 'string') return v
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER ? BigInt(v) : v
  if (Array.isArray(v)) return new PyList(v.map(fromJson))
  const d = new PyDict()
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) d.set(k, fromJson(val))
  return d
}

function jsonModule(): PyModule {
  /** Calls read() or write() of an open file. */
  const onFile = (file: PyValue, name: 'read' | 'write', args: PyValue[]): PyValue => {
    const method = file instanceof PyObject ? file.attrs.get(name) : undefined
    if (!(method instanceof PyBuiltin)) return err('AttributeError', `'${typeName(file)}' object has no attribute '${name}'`)
    return method.fn(args, new Map())
  }
  const json: PyModule = new PyModule('json', {
    load: fn('load', (a, k) => (json.attrs.get('loads') as PyBuiltin).fn([onFile(a[0], 'read', [])], k)),
    dump: fn('dump', (a, k) => {
      if (a.length !== 2) err('TypeError', "dump() missing 1 required positional argument: 'fp'")
      onFile(a[1], 'write', [(json.attrs.get('dumps') as PyBuiltin).fn([a[0]], k)])
      return null
    }),
    dumps: fn('dumps', (a, k) => {
      if (a.length !== 1) err('TypeError', `dumps() takes 1 positional argument but ${a.length} were given`)
      const indent = k.get('indent')
      const ind = indent === undefined || indent === null ? null : typeof indent === 'string' ? indent : ' '.repeat(asInt(indent, 'indent'))
      const sortKeys = k.get('sort_keys')
      return jsonDump(a[0], ind, sortKeys !== undefined && truthy(sortKeys), 0)
    }),
    loads: fn('loads', (a) => {
      const text = a[0] instanceof PyBytes ? latin1(a[0].data) : asStr(a[0], 'the JSON object')
      try {
        return fromJson(JSON.parse(text))
      } catch (e) {
        if (e instanceof PyException) throw e
        const ex = new PyException('json.JSONDecodeError', `Expecting value: ${(e as Error).message}`)
        throw ex
      }
    }),
    JSONDecodeError: excType('json.JSONDecodeError'),
  })
  return json
}

/* ------------------------------------------------------------------ */
/* os / sys / time / string                                            */
/* ------------------------------------------------------------------ */

function normPath(path: string): string {
  const abs = path.startsWith('/')
  const parts: string[] = []
  for (const p of path.split('/')) {
    if (!p || p === '.') continue
    if (p === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop()
      else if (!abs) parts.push('..')
    } else parts.push(p)
  }
  const joined = parts.join('/')
  return abs ? '/' + joined : joined || '.'
}

function osModule(rt: Runtime): PyModule {
  const host = rt.host
  const cwd = () => host.cwd ?? '/'
  const absPath = (p: string) => normPath(p.startsWith('/') ? p : `${cwd()}/${p}`)
  const path = new PyModule('posixpath', {
    sep: '/',
    join: fn('join', (a) => {
      let out = ''
      for (const part of a.map((x) => asStr(x, 'join() argument'))) {
        if (part.startsWith('/')) out = part
        else if (!out || out.endsWith('/')) out += part
        else out += '/' + part
      }
      return out
    }),
    exists: fn('exists', (a) => host.exists?.(asStr(a[0], 'path')) ?? false),
    isdir: fn('isdir', (a) => host.isDir?.(asStr(a[0], 'path')) ?? false),
    isfile: fn('isfile', (a) => {
      const p = asStr(a[0], 'path')
      return (host.exists?.(p) ?? false) && !(host.isDir?.(p) ?? false)
    }),
    basename: fn('basename', (a) => asStr(a[0], 'path').split('/').pop() ?? ''),
    dirname: fn('dirname', (a) => {
      const p = asStr(a[0], 'path')
      const i = p.lastIndexOf('/')
      return i < 0 ? '' : i === 0 ? '/' : p.slice(0, i)
    }),
    abspath: fn('abspath', (a) => absPath(asStr(a[0], 'path'))),
    normpath: fn('normpath', (a) => normPath(asStr(a[0], 'path'))),
    expanduser: fn('expanduser', (a) => asStr(a[0], 'path').replace(/^~(?=\/|$)/, host.env?.HOME ?? '/home/student')),
    splitext: fn('splitext', (a) => {
      const p = asStr(a[0], 'path')
      const base = p.slice(p.lastIndexOf('/') + 1)
      const dot = base.lastIndexOf('.')
      if (dot <= 0) return new PyTuple([p, ''])
      const cut = p.length - (base.length - dot)
      return new PyTuple([p.slice(0, cut), p.slice(cut)])
    }),
  })
  const environ = new PyDict()
  for (const [k, v] of Object.entries(host.env ?? {})) environ.set(k, v)
  return new PyModule('os', {
    name: 'posix',
    sep: '/',
    linesep: '\n',
    path,
    environ,
    getcwd: fn('getcwd', () => cwd()),
    remove: fn('remove', (a) => {
      host.remove?.(asStr(a[0], 'path'))
      return null
    }),
    makedirs: fn('makedirs', (a) => {
      host.makeDirs?.(asStr(a[0], 'path'))
      return null
    }),
    chmod: fn('chmod', (a) => {
      host.chmod?.(asStr(a[0], 'path'), Number(a[1]))
      return null
    }),
    getenv: fn('getenv', (a) => environ.get(asStr(a[0], 'key')) ?? (a.length > 1 ? a[1] : null)),
    getlogin: fn('getlogin', () => host.env?.USER ?? 'student'),
    getpid: fn('getpid', () => 4242n),
    listdir: fn('listdir', (a) => {
      if (!host.listDir) err('PermissionError', '[Errno 1] Operation not permitted')
      return new PyList(host.listDir(a[0] === undefined ? '.' : asStr(a[0], 'path')))
    }),
    system: fn('system', () =>
      err('PermissionError', 'os.system() is disabled in the sandbox: run shell commands in the terminal instead'),
    ),
    popen: fn('popen', () => err('PermissionError', 'os.popen() is disabled in the sandbox: run shell commands in the terminal instead')),
  })
}

function sysModule(rt: Runtime): PyModule {
  const stream = (name: string) =>
    new PyObject('_io.TextIOWrapper', {
      name: `<${name}>`,
      write: fn('write', (a) => {
        const s = asStr(a[0], 'write() argument')
        rt.write(s)
        return BigInt(s.length)
      }),
      flush: fn('flush', () => null),
    })
  return new PyModule('sys', {
    argv: new PyList(rt.host.argv ?? ['']),
    version: '3.12.3 (Computer of Things sandbox)',
    version_info: new PyTuple([3n, 12n, 3n, 'final', 0n]),
    platform: 'linux',
    byteorder: 'little',
    maxsize: 2n ** 63n - 1n,
    path: new PyList(['', '/usr/lib/python3.12']),
    stdout: stream('stdout'),
    stderr: stream('stderr'),
    exit: fn('exit', (a) => {
      const code = a[0] ?? null
      const e = new PyException('SystemExit', code === null ? '' : strOf(code))
      e.pyValue = new PyExc('SystemExit', code === null ? [] : [code])
      throw e
    }),
    getrecursionlimit: fn('getrecursionlimit', () => 400n),
    setrecursionlimit: fn('setrecursionlimit', () => null),
  })
}

function timeModule(): PyModule {
  const pad = (n: number) => String(n).padStart(2, '0')
  return new PyModule('time', {
    time: fn('time', () => Date.now() / 1000),
    time_ns: fn('time_ns', () => BigInt(Date.now()) * 1_000_000n),
    perf_counter: fn('perf_counter', () => performance.now() / 1000),
    monotonic: fn('monotonic', () => performance.now() / 1000),
    sleep: fn('sleep', (a) => {
      asFloat(a[0], 'sleep() argument')
      return null
    }),
    ctime: fn('ctime', () => new Date().toString().slice(0, 24)),
    strftime: fn('strftime', (a) => {
      const d = new Date()
      return asStr(a[0], 'format').replace(/%([YmdHMSyjpaAbB%])/g, (_, c: string) => {
        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
        const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
        switch (c) {
          case 'Y': return String(d.getFullYear())
          case 'y': return pad(d.getFullYear() % 100)
          case 'm': return pad(d.getMonth() + 1)
          case 'd': return pad(d.getDate())
          case 'H': return pad(d.getHours())
          case 'M': return pad(d.getMinutes())
          case 'S': return pad(d.getSeconds())
          case 'p': return d.getHours() < 12 ? 'AM' : 'PM'
          case 'a': return days[d.getDay()].slice(0, 3)
          case 'A': return days[d.getDay()]
          case 'b': return months[d.getMonth()].slice(0, 3)
          case 'B': return months[d.getMonth()]
          case 'j': return String(Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400000)).padStart(3, '0')
          default: return '%'
        }
      })
    }),
  })
}

function stringModule(): PyModule {
  const lower = 'abcdefghijklmnopqrstuvwxyz'
  const upper = lower.toUpperCase()
  const punctuation = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'
  return new PyModule('string', {
    ascii_lowercase: lower,
    ascii_uppercase: upper,
    ascii_letters: lower + upper,
    digits: '0123456789',
    hexdigits: '0123456789abcdefABCDEF',
    octdigits: '01234567',
    punctuation,
    whitespace: ' \t\n\r\x0b\x0c',
    printable: '0123456789' + lower + upper + punctuation + ' \t\n\r\x0b\x0c',
  })
}

/* ------------------------------------------------------------------ */
/* itertools / functools                                               */
/* ------------------------------------------------------------------ */

function itertoolsModule(rt: Runtime): PyModule {
  const it = (kind: string, gen: Generator<PyValue>) => new PyIterator(kind, gen)
  return new PyModule('itertools', {
    product: fn('product', (a, k) => {
      const repeat = k.has('repeat') ? asInt(k.get('repeat'), 'repeat') : 1
      const base = a.map(materialize)
      const pools: PyValue[][] = []
      for (let r = 0; r < repeat; r++) pools.push(...base)
      return it(
        'itertools.product',
        (function* () {
          if (pools.some((p) => p.length === 0)) return
          const idx = pools.map(() => 0)
          for (;;) {
            rt.tick()
            yield new PyTuple(idx.map((i, p) => pools[p][i]))
            let p = pools.length - 1
            while (p >= 0) {
              idx[p]++
              if (idx[p] < pools[p].length) break
              idx[p] = 0
              p--
            }
            if (p < 0) return
          }
        })(),
      )
    }),
    permutations: fn('permutations', (a) => {
      const pool = materialize(a[0])
      const r = a[1] === undefined || a[1] === null ? pool.length : asInt(a[1], 'r')
      return it(
        'itertools.permutations',
        (function* perm(prefix: number[]): Generator<PyValue> {
          if (prefix.length === r) {
            rt.tick()
            yield new PyTuple(prefix.map((i) => pool[i]))
            return
          }
          for (let i = 0; i < pool.length; i++) if (!prefix.includes(i)) yield* perm([...prefix, i])
        })([]),
      )
    }),
    combinations: fn('combinations', (a) => {
      const pool = materialize(a[0])
      const r = asInt(a[1], 'r')
      return it(
        'itertools.combinations',
        (function* comb(start: number, picked: number[]): Generator<PyValue> {
          if (picked.length === r) {
            rt.tick()
            yield new PyTuple(picked.map((i) => pool[i]))
            return
          }
          for (let i = start; i < pool.length; i++) yield* comb(i + 1, [...picked, i])
        })(0, []),
      )
    }),
    chain: fn('chain', (a) =>
      it(
        'itertools.chain',
        (function* () {
          for (const src of a) {
            const inner = iterate(src)
            for (let r = inner.next(); !r.done; r = inner.next()) yield r.value
          }
        })(),
      ),
    ),
    count: fn('count', (a) => {
      const start = a[0] ?? 0n
      const step = a[1] ?? 1n
      return it(
        'itertools.count',
        (function* () {
          let n: PyValue = start
          for (;;) {
            rt.tick()
            yield n
            n = typeof n === 'number' || typeof step === 'number' ? toNum(n as number) + toNum(step as number) : toBig(n as bigint) + toBig(step as bigint)
          }
        })(),
      )
    }),
    cycle: fn('cycle', (a) => {
      const items = materialize(a[0])
      return it(
        'itertools.cycle',
        (function* () {
          if (!items.length) return
          for (;;) {
            for (const x of items) {
              rt.tick()
              yield x
            }
          }
        })(),
      )
    }),
    repeat: fn('repeat', (a) =>
      it(
        'itertools.repeat',
        (function* () {
          const times = a[1] === undefined ? Infinity : asInt(a[1], 'times')
          for (let i = 0; i < times; i++) {
            rt.tick()
            yield a[0]
          }
        })(),
      ),
    ),
    islice: fn('islice', (a) => {
      const src = iterate(a[0])
      const start = a.length > 2 ? (a[1] === null ? 0 : asInt(a[1], 'start')) : 0
      const stopV = a.length > 2 ? a[2] : a[1]
      const stop = stopV === null || stopV === undefined ? Infinity : asInt(stopV, 'stop')
      const step = a.length > 3 && a[3] !== null ? asInt(a[3], 'step') : 1
      return it(
        'itertools.islice',
        (function* () {
          let i = 0
          let next = start
          for (let r = src.next(); !r.done && i < stop; r = src.next(), i++) {
            if (i === next) {
              yield r.value
              next += step
            }
          }
        })(),
      )
    }),
  })
}

function functoolsModule(rt: Runtime): PyModule {
  return new PyModule('functools', {
    reduce: fn('reduce', (a) => {
      const items = materialize(a[1])
      let acc: PyValue
      if (a.length > 2) acc = a[2]
      else {
        if (!items.length) err('TypeError', 'reduce() of empty iterable with no initial value')
        acc = items.shift() as PyValue
      }
      for (const x of items) acc = rt.call(a[0], [acc, x])
      return acc
    }),
    partial: fn('partial', (a, k) => {
      const [target, ...bound] = a
      return fn('partial', (more, moreK) => rt.call(target, [...bound, ...more], new Map([...k, ...moreK])))
    }),
  })
}

/* ------------------------------------------------------------------ */
/* re                                                                  */
/* ------------------------------------------------------------------ */

const RE_FLAGS = { I: 2, IGNORECASE: 2, M: 8, MULTILINE: 8, S: 16, DOTALL: 16, X: 64, VERBOSE: 64, A: 256, ASCII: 256 }

interface Compiled {
  pattern: string
  flags: number
  groups: number
  names: string[]
  search: RegExp
  sticky: RegExp
  full: RegExp
}

function reError(message: string): never {
  const e = new PyException('re.error', message)
  e.pyValue = new PyExc('re.error', [message])
  throw e
}

function stripVerbose(src: string): string {
  let out = ''
  let inClass = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') {
      out += c + (src[i + 1] ?? '')
      i++
      continue
    }
    if (inClass) {
      if (c === ']') inClass = false
      out += c
      continue
    }
    if (c === '[') {
      inClass = true
      out += c
      continue
    }
    if (/\s/.test(c)) continue
    if (c === '#') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    out += c
  }
  return out
}

const reCache = new Map<string, Compiled>()

function compileRe(pattern: string, flags: number): Compiled {
  const cacheKey = `${flags}:${pattern}`
  const hit = reCache.get(cacheKey)
  if (hit) return hit
  let src = pattern
  let f = flags
  const inline = /^\(\?([aiLmsux]+)\)/.exec(src)
  if (inline) {
    src = src.slice(inline[0].length)
    for (const c of inline[1]) f |= c === 'i' ? 2 : c === 'm' ? 8 : c === 's' ? 16 : c === 'x' ? 64 : 0
  }
  if (f & 64) src = stripVerbose(src)
  src = src
    .replace(/\(\?#[^)]*\)/g, '')
    .replace(/\(\?P<([A-Za-z_]\w*)>/g, '(?<$1>')
    .replace(/\(\?P=([A-Za-z_]\w*)\)/g, '\\k<$1>')
    .replace(/\\A/g, '(?<![\\s\\S])')
    .replace(/\\Z/g, '(?![\\s\\S])')
  const jsFlags = (f & 2 ? 'i' : '') + (f & 8 ? 'm' : '') + (f & 16 ? 's' : '')
  let compiled: Compiled
  try {
    const search = new RegExp(src, jsFlags + 'gd')
    const groups = new RegExp(`${src}|`).exec('')?.length ?? 1
    const names = [...src.matchAll(/\(\?<([A-Za-z_]\w*)>/g)].map((m) => m[1])
    compiled = {
      pattern,
      flags: f,
      groups: groups - 1,
      names,
      search,
      sticky: new RegExp(src, jsFlags + 'yd'),
      full: new RegExp(`(?:${src})(?![\\s\\S])`, jsFlags + 'yd'),
    }
  } catch (e) {
    reError((e as Error).message.replace(/^Invalid regular expression: /, ''))
  }
  if (reCache.size > 200) reCache.clear()
  reCache.set(cacheKey, compiled)
  return compiled
}

function patternArg(v: PyValue | undefined, flags: PyValue | undefined): Compiled {
  if (v instanceof PyObject && v.className === 're.Pattern') {
    return compileRe(strOf(v.attrs.get('pattern') ?? ''), Number(v.attrs.get('flags') ?? 0n))
  }
  return compileRe(asStr(v, 'pattern'), flags === undefined ? 0 : asInt(flags, 'flags'))
}

function matchObject(c: Compiled, m: RegExpExecArray, input: string): PyObject {
  const groupIndex = (g: PyValue | undefined): number => {
    if (g === undefined) return 0
    if (typeof g === 'string') {
      const i = c.names.indexOf(g)
      if (i < 0) err('IndexError', 'no such group')
      return namedGroupNumber(c, g)
    }
    const i = asInt(g, 'group')
    if (i < 0 || i > c.groups) err('IndexError', 'no such group')
    return i
  }
  const group = (i: number): PyValue => m[i] ?? null
  const span = (i: number): [number, number] => {
    const ind = m.indices?.[i]
    return ind ? [ind[0], ind[1]] : [-1, -1]
  }
  const start = m.index
  const obj = new PyObject('re.Match', {
    string: input,
    pos: 0n,
    lastindex: c.groups ? BigInt([...m].slice(1).reduce((last, g, i) => (g !== undefined ? i + 1 : last), 0)) || null : null,
    __repr__: `<re.Match object; span=(${start}, ${start + m[0].length}), match=${strRepr(m[0])}>`,
  })
  obj.attrs.set(
    'group',
    fn('group', (a) => {
      if (a.length <= 1) return group(groupIndex(a[0]))
      return new PyTuple(a.map((g) => group(groupIndex(g))))
    }),
  )
  obj.attrs.set('__getitem__', fn('__getitem__', (a) => group(groupIndex(a[0]))))
  obj.attrs.set(
    'groups',
    fn('groups', (a, k) => {
      const def = a[0] ?? k.get('default') ?? null
      return new PyTuple(Array.from({ length: c.groups }, (_, i) => m[i + 1] ?? def))
    }),
  )
  obj.attrs.set(
    'groupdict',
    fn('groupdict', (a) => {
      const d = new PyDict()
      for (const name of c.names) d.set(name, m.groups?.[name] ?? a[0] ?? null)
      return d
    }),
  )
  obj.attrs.set('start', fn('start', (a) => BigInt(span(groupIndex(a[0]))[0])))
  obj.attrs.set('end', fn('end', (a) => BigInt(span(groupIndex(a[0]))[1])))
  obj.attrs.set(
    'span',
    fn('span', (a) => {
      const [s, e] = span(groupIndex(a[0]))
      return new PyTuple([BigInt(s), BigInt(e)])
    }),
  )
  return obj
}

function namedGroupNumber(c: Compiled, name: string): number {
  // Count capturing groups before the named one in the JS source.
  const src = c.search.source
  const at = src.indexOf(`(?<${name}>`)
  let count = 0
  for (let i = 0; i < at; i++) {
    if (src[i] === '\\') {
      i++
      continue
    }
    if (src[i] === '(' && (src[i + 1] !== '?' || (src[i + 2] === '<' && src[i + 3] !== '=' && src[i + 3] !== '!'))) count++
  }
  return count + 1
}

function* allMatches(c: Compiled, s: string): Generator<RegExpExecArray> {
  const re = c.search
  re.lastIndex = 0
  for (;;) {
    const m = re.exec(s)
    if (!m) return
    yield m
    if (m[0] === '') re.lastIndex++
    if (re.lastIndex > s.length) return
  }
}

function expandTemplate(template: string, m: RegExpExecArray, c: Compiled): string {
  return template.replace(/\\(g<([^>]+)>|\d{1,2}|[ntr\\])/g, (all, spec: string, gname: string | undefined) => {
    if (gname !== undefined) {
      const idx = /^\d+$/.test(gname) ? Number(gname) : c.names.includes(gname) ? namedGroupNumber(c, gname) : -1
      if (idx < 0 || idx > c.groups) reError(`invalid group reference ${gname}`)
      return m[idx] ?? ''
    }
    if (/^\d/.test(spec)) {
      const idx = Number(spec)
      if (idx > c.groups) reError(`invalid group reference ${idx}`)
      return m[idx] ?? ''
    }
    return spec === 'n' ? '\n' : spec === 't' ? '\t' : spec === 'r' ? '\r' : spec === '\\' ? '\\' : all
  })
}

function reModule(rt: Runtime): PyModule {
  const exec = (mode: 'search' | 'match' | 'fullmatch') => (a: PyValue[], k: Map<string, PyValue>) => {
    const c = patternArg(a[0], a[2] ?? k.get('flags'))
    const s = asStr(a[1], 'string')
    const re = mode === 'search' ? c.search : mode === 'match' ? c.sticky : c.full
    re.lastIndex = 0
    const m = re.exec(s)
    return m ? matchObject(c, m, s) : null
  }
  const findall = (a: PyValue[], k: Map<string, PyValue>) => {
    const c = patternArg(a[0], a[2] ?? k.get('flags'))
    const s = asStr(a[1], 'string')
    const out: PyValue[] = []
    for (const m of allMatches(c, s)) {
      rt.tick()
      if (c.groups === 0) out.push(m[0])
      else if (c.groups === 1) out.push(m[1] ?? '')
      else out.push(new PyTuple([...m].slice(1).map((g) => g ?? '')))
    }
    return new PyList(out)
  }
  const finditer = (a: PyValue[], k: Map<string, PyValue>) => {
    const c = patternArg(a[0], a[2] ?? k.get('flags'))
    const s = asStr(a[1], 'string')
    return new PyIterator(
      'callable_iterator',
      (function* () {
        for (const m of allMatches(c, s)) yield matchObject(c, m, s)
      })(),
    )
  }
  const subn = (a: PyValue[], k: Map<string, PyValue>): [string, number] => {
    const c = patternArg(a[0], a[4] ?? k.get('flags'))
    const repl = a[1]
    const s = asStr(a[2], 'string')
    const count = a[3] !== undefined ? asInt(a[3], 'count') : k.has('count') ? asInt(k.get('count'), 'count') : 0
    let out = ''
    let last = 0
    let n = 0
    for (const m of allMatches(c, s)) {
      if (count && n >= count) break
      rt.tick()
      out += s.slice(last, m.index)
      if (typeof repl === 'string') out += expandTemplate(repl, m, c)
      else out += asStr(rt.call(repl, [matchObject(c, m, s)]), 'replacement')
      last = m.index + m[0].length
      n++
    }
    return [out + s.slice(last), n]
  }
  const split = (a: PyValue[], k: Map<string, PyValue>) => {
    const c = patternArg(a[0], a[3] ?? k.get('flags'))
    const s = asStr(a[1], 'string')
    const max = a[2] !== undefined ? asInt(a[2], 'maxsplit') : k.has('maxsplit') ? asInt(k.get('maxsplit'), 'maxsplit') : 0
    const out: PyValue[] = []
    let last = 0
    let n = 0
    for (const m of allMatches(c, s)) {
      if (max && n >= max) break
      if (m[0] === '' && m.index === last && m.index !== 0 && m.index === s.length) break
      out.push(s.slice(last, m.index))
      for (let g = 1; g <= c.groups; g++) out.push(m[g] ?? null)
      last = m.index + m[0].length
      n++
    }
    out.push(s.slice(last))
    return new PyList(out)
  }
  const compile = fn('compile', (a, k) => {
    const c = patternArg(a[0], a[1] ?? k.get('flags'))
    const pattern = new PyObject('re.Pattern', {
      pattern: c.pattern,
      flags: BigInt(c.flags),
      groups: BigInt(c.groups),
      __repr__: `re.compile(${strRepr(c.pattern)})`,
    })
    // Pattern methods take (string, ...) and reuse the module functions with this pattern.
    const method = (f: (args: PyValue[], kw: Map<string, PyValue>) => PyValue) =>
      (args: PyValue[], kw: Map<string, PyValue>) => f([pattern, args[0]], kw)
    pattern.attrs.set('search', fn('search', method(exec('search'))))
    pattern.attrs.set('match', fn('match', method(exec('match'))))
    pattern.attrs.set('fullmatch', fn('fullmatch', method(exec('fullmatch'))))
    pattern.attrs.set('findall', fn('findall', method(findall)))
    pattern.attrs.set('finditer', fn('finditer', method(finditer)))
    pattern.attrs.set('sub', fn('sub', (args, kw) => subn([pattern, ...args], kw)[0]))
    pattern.attrs.set(
      'subn',
      fn('subn', (args, kw) => {
        const [text, n] = subn([pattern, ...args], kw)
        return new PyTuple([text, BigInt(n)])
      }),
    )
    pattern.attrs.set('split', fn('split', (args, kw) => split([pattern, ...args], kw)))
    return pattern
  })
  const attrs: Record<string, PyValue> = {
    compile,
    search: fn('search', exec('search')),
    match: fn('match', exec('match')),
    fullmatch: fn('fullmatch', exec('fullmatch')),
    findall: fn('findall', findall),
    finditer: fn('finditer', finditer),
    sub: fn('sub', (a, k) => subn(a, k)[0]),
    subn: fn('subn', (a, k) => {
      const [text, n] = subn(a, k)
      return new PyTuple([text, BigInt(n)])
    }),
    split: fn('split', split),
    escape: fn('escape', (a) => asStr(a[0], 'pattern').replace(/[()[\]{}?*+\-|^$\\.&~# \t\n\r\v\f]/g, '\\$&')),
    error: excType('re.error'),
  }
  for (const [k, v] of Object.entries(RE_FLAGS)) attrs[k] = BigInt(v)
  return new PyModule('re', attrs)
}

/* ------------------------------------------------------------------ */

export function createModule(name: string, rt: Runtime): PyModule | undefined {
  switch (name) {
    case 'math':
      return mathModule()
    case 'random':
      return randomModule(rt.randomSeed)
    case 'secrets':
      return secretsModule()
    case 'time':
      return timeModule()
    case 'string':
      return stringModule()
    case 'base64':
      return base64Module()
    case 'binascii':
      return binasciiModule()
    case 'hashlib':
      return hashlibModule()
    case 'json':
      return jsonModule()
    case 'os':
      return osModule(rt)
    case 'os.path':
      return osModule(rt).attrs.get('path') as PyModule
    case 'sys':
      return sysModule(rt)
    case 'itertools':
      return itertoolsModule(rt)
    case 'functools':
      return functoolsModule(rt)
    case 're':
      return reModule(rt)
  }
  return undefined
}

/** Used by tests and the shell's `python -c` path to sanity-check module coverage. */
export function describeModules(): string {
  return AVAILABLE_MODULES.join(', ')
}
