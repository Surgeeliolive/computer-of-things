// Runtime values for the sandboxed Python subset.
//   None → null · bool → boolean · int → bigint · float → number · str → string
import type { Expr, Param, Stmt } from './ast'

/** A Python-level exception travelling through the JS interpreter. */
export class PyException extends Error {
  pyType: string
  pyMessage: string
  pyLine?: number
  /** Name of the function the error happened in ('<module>' at top level). */
  pyFrame?: string
  /** The Python exception object, when one exists (raise X(...), except ... as e). */
  pyValue?: PyExc
  constructor(pyType: string, pyMessage = '') {
    super(pyMessage ? `${pyType}: ${pyMessage}` : pyType)
    this.pyType = pyType
    this.pyMessage = pyMessage
  }
}

/** Raised when the sandbox budget (steps/output) runs out. Python code cannot catch it. */
export class SandboxLimitError extends PyException {}

/** Thrown through Python code when input() has no line yet; the caller replays the run once one arrives. */
export class InputRequired extends SandboxLimitError {
  constructor() {
    super('InputRequired', 'waiting for input')
  }
}

export class PyList {
  items: PyValue[]
  constructor(items: PyValue[] = []) {
    this.items = items
  }
}

export class PyTuple {
  items: PyValue[]
  constructor(items: PyValue[] = []) {
    this.items = items
  }
}

export class PyDict {
  map = new Map<string, [PyValue, PyValue]>()
  /** Counter and defaultdict: what a missing key gives. */
  missing?: (key: PyValue) => PyValue
  /** Shown around the braces, such as "Counter". */
  label?: string
  get(key: PyValue): PyValue | undefined {
    return this.map.get(hashKey(key))?.[1]
  }
  set(key: PyValue, value: PyValue) {
    const h = hashKey(key)
    const existing = this.map.get(h)
    if (existing) existing[1] = value
    else this.map.set(h, [key, value])
  }
  has(key: PyValue) {
    return this.map.has(hashKey(key))
  }
  delete(key: PyValue) {
    return this.map.delete(hashKey(key))
  }
  keys(): PyValue[] {
    return [...this.map.values()].map(([k]) => k)
  }
  values(): PyValue[] {
    return [...this.map.values()].map(([, v]) => v)
  }
  entries(): [PyValue, PyValue][] {
    return [...this.map.values()]
  }
}

/** dict.keys() / .values() / .items(): live views over a dict. */
export class PyDictView {
  kind: 'dict_keys' | 'dict_values' | 'dict_items'
  dict: PyDict
  constructor(kind: 'dict_keys' | 'dict_values' | 'dict_items', dict: PyDict) {
    this.kind = kind
    this.dict = dict
  }
  items(): PyValue[] {
    if (this.kind === 'dict_keys') return this.dict.keys()
    if (this.kind === 'dict_values') return this.dict.values()
    return this.dict.entries().map(([k, v]) => new PyTuple([k, v]))
  }
}

export class PySet {
  map = new Map<string, PyValue>()
  constructor(items: Iterable<PyValue> = []) {
    for (const item of items) this.add(item)
  }
  add(item: PyValue) {
    const h = hashKey(item)
    if (!this.map.has(h)) this.map.set(h, item)
  }
  has(item: PyValue) {
    return this.map.has(hashKey(item))
  }
  delete(item: PyValue) {
    return this.map.delete(hashKey(item))
  }
  items(): PyValue[] {
    return [...this.map.values()]
  }
}

export class PyBytes {
  data: Uint8Array
  constructor(data: Uint8Array) {
    this.data = data
  }
}

export class PyRange {
  start: bigint
  stop: bigint
  step: bigint
  constructor(start: bigint, stop: bigint, step: bigint) {
    this.start = start
    this.stop = stop
    this.step = step
  }
  get length(): number {
    const { start, stop, step } = this
    if (step > 0n) return stop > start ? Number((stop - start + step - 1n) / step) : 0
    return start > stop ? Number((start - stop - step - 1n) / -step) : 0
  }
  at(i: number): bigint {
    return this.start + BigInt(i) * this.step
  }
}

/** Lazy one-shot iterators (map, filter, zip, enumerate, generator expressions...). */
export class PyIterator {
  kind: string
  it: Iterator<PyValue>
  constructor(kind: string, it: Iterator<PyValue>) {
    this.kind = kind
    this.it = it
  }
  next(): PyValue | undefined {
    const r = this.it.next()
    return r.done ? undefined : r.value
  }
}

/** What a class needs from the interpreter to run its own methods. */
interface ClassRuntime {
  call(fn: PyValue, args: PyValue[], kwargs?: Map<string, PyValue>): PyValue
}

/** A class the learner wrote. */
export class PyClass {
  name: string
  bases: PyClass[]
  attrs = new Map<string, PyValue>()
  rt: ClassRuntime
  constructor(name: string, bases: PyClass[], rt: ClassRuntime) {
    this.name = name
    this.bases = bases
    this.rt = rt
  }
  /** This class and its parents, in the order Python searches them. */
  mro(): PyClass[] {
    const all = [this as PyClass, ...this.bases.flatMap((b) => b.mro())]
    return all.filter((c, i) => all.lastIndexOf(c) === i)
  }
  find(name: string, after?: PyClass): PyValue | undefined {
    const order = this.mro()
    for (const c of after ? order.slice(order.indexOf(after) + 1) : order) {
      const v = c.attrs.get(name)
      if (v !== undefined) return v
    }
    return undefined
  }
}

export class PyInstance {
  cls: PyClass
  attrs = new Map<string, PyValue>()
  constructor(cls: PyClass) {
    this.cls = cls
  }
}

/** A method together with the object it belongs to. */
export class PyMethod {
  self: PyValue
  fn: PyValue
  constructor(self: PyValue, fn: PyValue) {
    this.self = self
    this.fn = fn
  }
}

/** super(): looks a method up in the parents of the class it was written in. */
export class PySuper {
  self: PyInstance | (PyExc & { cls: PyClass })
  owner: PyClass
  constructor(self: PyInstance | (PyExc & { cls: PyClass }), owner: PyClass) {
    this.self = self
    this.owner = owner
  }
}

/** What `obj.name` gives for something found on the class. */
export function bindAttr(v: PyValue, obj: PyInstance | PyClass | PyExc): PyValue {
  const cls = obj instanceof PyClass ? obj : (obj.cls as PyClass)
  if (v instanceof PyObject) {
    if (v.className === 'staticmethod') return v.attrs.get('fn') as PyValue
    if (v.className === 'classmethod') return new PyMethod(cls, v.attrs.get('fn') as PyValue)
    if (v.className === 'property' && obj !== cls) return cls.rt.call(v.attrs.get('fget') as PyValue, [obj])
  }
  return v instanceof PyFunction && obj !== cls ? new PyMethod(obj, v) : v
}

/** Calls a special method such as __eq__. Gives undefined when the class doesn't have it. */
export function dunder(v: PyValue, name: string, ...args: PyValue[]): PyValue | undefined {
  const cls = v instanceof PyInstance || v instanceof PyExc ? v.cls : undefined
  const f = cls?.find(name)
  return !cls || f === undefined ? undefined : cls.rt.call(bindAttr(f, v as PyInstance | PyExc), args)
}

export class PyFunction {
  /** The class this function was written in, for super(). */
  owner?: PyClass
  gen?: boolean
  name: string
  params: Param[]
  /** Default values, evaluated when the function was defined (undefined = required). */
  defaults: (PyValue | undefined)[]
  body: Stmt[] | Expr
  closure: Scope
  constructor(name: string, params: Param[], defaults: (PyValue | undefined)[], body: Stmt[] | Expr, closure: Scope) {
    this.name = name
    this.params = params
    this.defaults = defaults
    this.body = body
    this.closure = closure
  }
}

export type NativeFn = (args: PyValue[], kwargs: Map<string, PyValue>) => PyValue

export class PyBuiltin {
  name: string
  fn: NativeFn
  /** Set for type objects (int, str, ValueError...) so isinstance()/type() work. */
  typeName?: string
  /** The learner's own class behind an exception type. */
  cls?: PyClass
  constructor(name: string, fn: NativeFn, typeName?: string) {
    this.name = name
    this.fn = fn
    this.typeName = typeName
  }
}

export class PyModule {
  name: string
  attrs: Map<string, PyValue>
  constructor(name: string, attrs: Record<string, PyValue>) {
    this.name = name
    this.attrs = new Map(Object.entries(attrs))
  }
}

/** Plain object with attributes (file handles, hash objects, match objects...). */
export class PyObject {
  className: string
  attrs: Map<string, PyValue>
  constructor(className: string, attrs: Record<string, PyValue>) {
    this.className = className
    this.attrs = new Map(Object.entries(attrs))
  }
}

/** An exception instance, e.g. ValueError("bad input"). */
export class PyExc {
  type: string
  args: PyValue[]
  /** Set for exceptions made from a class in the learner's own program. */
  cls?: PyClass
  attrs = new Map<string, PyValue>()
  constructor(type: string, args: PyValue[]) {
    this.type = type
    this.args = args
  }
}

export type PyValue =
  | null
  | boolean
  | bigint
  | number
  | string
  | PyList
  | PyTuple
  | PyDict
  | PyDictView
  | PySet
  | PyBytes
  | PyRange
  | PyIterator
  | PyFunction
  | PyBuiltin
  | PyModule
  | PyObject
  | PyExc
  | PyClass
  | PyInstance
  | PyMethod
  | PySuper

export class Scope {
  vars = new Map<string, PyValue>()
  /** The body of a class: its functions can't see these names directly. */
  isClass = false
  parent: Scope | null
  globalNames = new Set<string>()
  constructor(parent: Scope | null = null) {
    this.parent = parent
  }
  get globals(): Scope {
    let s: Scope = this
    while (s.parent) s = s.parent
    return s
  }
  lookup(name: string): PyValue | undefined {
    if (this.globalNames.has(name)) return this.globals.vars.get(name)
    let s: Scope | null = this
    while (s) {
      const v = s.vars.get(name)
      if (v !== undefined) return v
      s = s.parent
    }
    return undefined
  }
  nonlocalNames = new Set<string>()
  assign(name: string, value: PyValue) {
    if (this.globalNames.has(name)) this.globals.vars.set(name, value)
    else if (this.nonlocalNames.has(name)) {
      let s = this.parent
      while (s && s.parent && !s.vars.has(name)) s = s.parent
      if (!s || !s.parent) throw new PyException('SyntaxError', `no binding for nonlocal '${name}' found`)
      s.vars.set(name, value)
    } else this.vars.set(name, value)
  }
}

/* ------------------------------------------------------------------ */
/* Exception hierarchy                                                 */
/* ------------------------------------------------------------------ */

export const EXCEPTION_PARENTS: Record<string, string> = {
  BaseException: '',
  Exception: 'BaseException',
  SystemExit: 'BaseException',
  KeyboardInterrupt: 'BaseException',
  ArithmeticError: 'Exception',
  ZeroDivisionError: 'ArithmeticError',
  OverflowError: 'ArithmeticError',
  LookupError: 'Exception',
  IndexError: 'LookupError',
  KeyError: 'LookupError',
  ValueError: 'Exception',
  UnicodeError: 'ValueError',
  UnicodeDecodeError: 'UnicodeError',
  UnicodeEncodeError: 'UnicodeError',
  'binascii.Error': 'ValueError',
  'json.JSONDecodeError': 'ValueError',
  're.error': 'Exception',
  'io.UnsupportedOperation': 'OSError',
  TypeError: 'Exception',
  NameError: 'Exception',
  UnboundLocalError: 'NameError',
  AttributeError: 'Exception',
  RuntimeError: 'Exception',
  RecursionError: 'RuntimeError',
  NotImplementedError: 'RuntimeError',
  StopIteration: 'Exception',
  AssertionError: 'Exception',
  ImportError: 'Exception',
  ModuleNotFoundError: 'ImportError',
  OSError: 'Exception',
  FileNotFoundError: 'OSError',
  PermissionError: 'OSError',
  IsADirectoryError: 'OSError',
  NotADirectoryError: 'OSError',
  FileExistsError: 'OSError',
  TimeoutError: 'OSError',
  EOFError: 'Exception',
  SyntaxError: 'Exception',
  IndentationError: 'SyntaxError',
  MemoryError: 'Exception',
  SystemError: 'Exception',
}

export function isExceptionType(name: string): boolean {
  return name in EXCEPTION_PARENTS
}

/** True when exception type `type` is `ancestor` or derives from it. */
export function excIsSubclass(type: string, ancestor: string): boolean {
  let t: string | undefined = type
  while (t) {
    if (t === ancestor) return true
    t = EXCEPTION_PARENTS[t]
  }
  return false
}

/* ------------------------------------------------------------------ */
/* Type names, truthiness, equality, hashing                           */
/* ------------------------------------------------------------------ */

export function typeName(v: PyValue): string {
  if (v === null) return 'NoneType'
  if (typeof v === 'boolean') return 'bool'
  if (typeof v === 'bigint') return 'int'
  if (typeof v === 'number') return 'float'
  if (typeof v === 'string') return 'str'
  if (v instanceof PyList) return 'list'
  if (v instanceof PyTuple) return 'tuple'
  if (v instanceof PyDict) return v.label ?? 'dict'
  if (v instanceof PyDictView) return v.kind
  if (v instanceof PySet) return 'set'
  if (v instanceof PyBytes) return 'bytes'
  if (v instanceof PyRange) return 'range'
  if (v instanceof PyIterator) return v.kind
  if (v instanceof PyFunction) return 'function'
  if (v instanceof PyBuiltin) return v.typeName ? 'type' : 'builtin_function_or_method'
  if (v instanceof PyModule) return 'module'
  if (v instanceof PyExc) return v.type
  if (v instanceof PyInstance) return v.cls.name
  if (v instanceof PyClass) return 'type'
  if (v instanceof PyMethod) return 'method'
  if (v instanceof PySuper) return 'super'
  return v.className
}

export function truthy(v: PyValue): boolean {
  if (v === null) return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'bigint') return v !== 0n
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') return v.length > 0
  if (v instanceof PyList || v instanceof PyTuple) return v.items.length > 0
  if (v instanceof PyDict) return v.map.size > 0
  if (v instanceof PyDictView) return v.dict.map.size > 0
  if (v instanceof PySet) return v.map.size > 0
  if (v instanceof PyBytes) return v.data.length > 0
  if (v instanceof PyRange) return v.length > 0
  if (v instanceof PyInstance) {
    const r = dunder(v, '__bool__') ?? dunder(v, '__len__')
    return r === undefined ? true : truthy(r)
  }
  return true
}

export function isNumeric(v: PyValue): v is bigint | number | boolean {
  return typeof v === 'bigint' || typeof v === 'number' || typeof v === 'boolean'
}

export function isInt(v: PyValue): v is bigint | boolean {
  return typeof v === 'bigint' || typeof v === 'boolean'
}

export function toBig(v: bigint | boolean): bigint {
  return typeof v === 'boolean' ? (v ? 1n : 0n) : v
}

export function toNum(v: bigint | number | boolean): number {
  return typeof v === 'number' ? v : Number(toBig(v))
}

export function pyEquals(a: PyValue, b: PyValue): boolean {
  if (a === b) return typeof a !== 'number' || !Number.isNaN(a)
  if (a instanceof PyInstance || b instanceof PyInstance) {
    let r = dunder(a, '__eq__', b)
    if (r === undefined) r = dunder(b, '__eq__', a)
    return r === undefined ? false : truthy(r)
  }
  if (isNumeric(a) && isNumeric(b)) {
    if (typeof a === 'number' || typeof b === 'number') return toNum(a) === toNum(b)
    return toBig(a) === toBig(b)
  }
  if (a === null || b === null) return false
  if (typeof a === 'string' || typeof b === 'string') return false
  if ((a instanceof PyList && b instanceof PyList) || (a instanceof PyTuple && b instanceof PyTuple)) {
    return a.items.length === b.items.length && a.items.every((x, i) => pyEquals(x, b.items[i]))
  }
  if (a instanceof PyDict && b instanceof PyDict) {
    if (a.map.size !== b.map.size) return false
    for (const [k, [, v]] of a.map) {
      const other = b.map.get(k)
      if (!other || !pyEquals(v, other[1])) return false
    }
    return true
  }
  if (a instanceof PySet && b instanceof PySet) {
    return a.map.size === b.map.size && [...a.map.keys()].every((k) => b.map.has(k))
  }
  if (a instanceof PyBytes && b instanceof PyBytes) {
    return a.data.length === b.data.length && a.data.every((x, i) => x === b.data[i])
  }
  if (a instanceof PyRange && b instanceof PyRange) {
    if (a.length !== b.length) return false
    return a.length === 0 || (a.start === b.start && (a.length === 1 || a.step === b.step))
  }
  if (a instanceof PyDictView && b instanceof PyDictView && a.kind === 'dict_keys' && b.kind === 'dict_keys') {
    return a.dict.map.size === b.dict.map.size && [...a.dict.map.keys()].every((k) => b.dict.map.has(k))
  }
  return false
}

export function hashKey(v: PyValue): string {
  if (v instanceof PyList || v instanceof PyDict || v instanceof PySet || v instanceof PyDictView) {
    throw new PyException('TypeError', `unhashable type: '${typeName(v)}'`)
  }
  // 1 == 1.0 == True must hash the same, as in Python.
  if (typeof v === 'bigint') return `n:${v}`
  if (typeof v === 'boolean') return v ? 'n:1' : 'n:0'
  if (typeof v === 'number') return Number.isInteger(v) ? `n:${BigInt(v)}` : `f:${v}`
  if (typeof v === 'string') return `s:${v}`
  if (v === null) return 'None'
  if (v instanceof PyTuple) return `t:(${v.items.map(hashKey).join(',')})`
  if (v instanceof PyBytes) return `b:${Array.from(v.data).join(',')}`
  const own = dunder(v, '__hash__')
  if (own !== undefined) return hashKey(own)
  if (v instanceof PyInstance && v.cls.find('__eq__') !== undefined) throw new PyException('TypeError', `unhashable type: '${typeName(v)}'`)
  return `o:${objectId(v)}`
}

const ids = new WeakMap<object, number>()
let nextId = 1
/** Stable identity number for objects (used by id(), hashing of functions, reprs). */
export function objectId(v: object): number {
  let id = ids.get(v)
  if (id === undefined) {
    id = nextId++
    ids.set(v, id)
  }
  return id
}

/* ------------------------------------------------------------------ */
/* repr() and str()                                                    */
/* ------------------------------------------------------------------ */

export function floatRepr(n: number): string {
  if (Number.isNaN(n)) return 'nan'
  if (!Number.isFinite(n)) return n > 0 ? 'inf' : '-inf'
  if (n === 0) return Object.is(n, -0) ? '-0.0' : '0.0'
  const abs = Math.abs(n)
  if (abs >= 1e16 || abs < 1e-4) {
    const [mant, exp] = n.toExponential().split('e')
    const sign = exp.startsWith('-') ? '-' : '+'
    const digits = exp.replace(/^[+-]/, '').padStart(2, '0')
    return `${mant}e${sign}${digits}`
  }
  const s = String(n)
  return s.includes('.') || s.includes('e') ? s : `${s}.0`
}

export function strRepr(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'"
  let out = ''
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\\') out += '\\\\'
    else if (ch === quote) out += `\\${quote}`
    else if (ch === '\n') out += '\\n'
    else if (ch === '\t') out += '\\t'
    else if (ch === '\r') out += '\\r'
    else if (code < 32 || code === 127) out += `\\x${code.toString(16).padStart(2, '0')}`
    else out += ch
  }
  return quote + out + quote
}

export function bytesRepr(data: Uint8Array): string {
  let hasSingle = false
  let hasDouble = false
  for (const b of data) {
    if (b === 0x27) hasSingle = true
    else if (b === 0x22) hasDouble = true
  }
  const quote = hasSingle && !hasDouble ? '"' : "'"
  let out = ''
  for (const b of data) {
    if (b === 0x5c) out += '\\\\'
    else if (String.fromCharCode(b) === quote) out += `\\${quote}`
    else if (b === 0x0a) out += '\\n'
    else if (b === 0x09) out += '\\t'
    else if (b === 0x0d) out += '\\r'
    else if (b >= 32 && b < 127) out += String.fromCharCode(b)
    else out += `\\x${b.toString(16).padStart(2, '0')}`
  }
  return `b${quote}${out}${quote}`
}

function address(v: object): string {
  return `0x7f3a${(0x10000 + objectId(v) * 0x30).toString(16).padStart(8, '0')}`
}

export function reprOf(v: PyValue, seen: Set<object> = new Set()): string {
  if (v === null) return 'None'
  if (typeof v === 'boolean') return v ? 'True' : 'False'
  if (typeof v === 'bigint') return v.toString()
  if (typeof v === 'number') return floatRepr(v)
  if (typeof v === 'string') return strRepr(v)
  if (v instanceof PyList || v instanceof PyDict || v instanceof PySet || v instanceof PyTuple) {
    if (seen.has(v)) return v instanceof PyList ? '[...]' : v instanceof PyDict ? '{...}' : '(...)'
    seen.add(v)
    try {
      if (v instanceof PyList) return `[${v.items.map((x) => reprOf(x, seen)).join(', ')}]`
      if (v instanceof PyTuple) {
        return v.items.length === 1 ? `(${reprOf(v.items[0], seen)},)` : `(${v.items.map((x) => reprOf(x, seen)).join(', ')})`
      }
      if (v instanceof PyDict) {
        if (v.label) return `${v.label}({${v.entries().map(([k, val]) => `${reprOf(k, seen)}: ${reprOf(val, seen)}`).join(', ')}})`
        return `{${v.entries().map(([k, val]) => `${reprOf(k, seen)}: ${reprOf(val, seen)}`).join(', ')}}`
      }
      return v.map.size ? `{${v.items().map((x) => reprOf(x, seen)).join(', ')}}` : 'set()'
    } finally {
      seen.delete(v)
    }
  }
  if (v instanceof PyDictView) return `${v.kind}([${v.items().map((x) => reprOf(x, seen)).join(', ')}])`
  if (v instanceof PyBytes) return bytesRepr(v.data)
  if (v instanceof PyRange) return v.step === 1n ? `range(${v.start}, ${v.stop})` : `range(${v.start}, ${v.stop}, ${v.step})`
  if (v instanceof PyIterator) return `<${v.kind} object at ${address(v)}>`
  if (v instanceof PyFunction) return `<function ${v.name} at ${address(v)}>`
  if (v instanceof PyBuiltin) return v.typeName ? `<class '${v.typeName}'>` : `<built-in function ${v.name}>`
  if (v instanceof PyModule) return `<module '${v.name}'>`
  if (v instanceof PyExc) return `${v.type}(${v.args.map((a) => reprOf(a, seen)).join(', ')})`
  if (v instanceof PyInstance) {
    const own = dunder(v, '__repr__')
    return typeof own === 'string' ? own : `<__main__.${v.cls.name} object at ${address(v)}>`
  }
  if (v instanceof PyClass) return `<class '__main__.${v.name}'>`
  if (v instanceof PyMethod) return `<bound method ${v.fn instanceof PyFunction ? v.fn.name : 'method'} of ${reprOf(v.self, seen)}>`
  if (v instanceof PySuper) return `<super object at ${address(v)}>`
  const customRepr = v.attrs.get('__repr__')
  if (typeof customRepr === 'string') return customRepr
  return `<${v.className} object at ${address(v)}>`
}

export function strOf(v: PyValue): string {
  if (typeof v === 'string') return v
  const own = dunder(v, '__str__')
  if (typeof own === 'string') return own
  if (v instanceof PyExc) {
    if (v.args.length === 0) return ''
    if (v.args.length === 1) return v.type === 'KeyError' ? reprOf(v.args[0]) : strOf(v.args[0])
    return reprOf(new PyTuple(v.args))
  }
  return reprOf(v)
}
