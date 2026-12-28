// Attribute access and built-in methods (str, list, dict, set, tuple, bytes, int, float).
import { strFormat } from './format'
import {
  asBig,
  asBytes,
  asInt,
  asStr,
  bindArgs,
  decodeBytes,
  encodeStr,
  err,
  exactArgs,
  fromLatin1,
  getItem,
  keyError,
  latin1,
  materialize,
  sliceIndices,
  sortValues,
} from './ops'
import type { Runtime } from './runtime'
import {
  PyBuiltin,
  PyBytes,
  PyClass,
  PyDict,
  PyDictView,
  PyExc,
  PyFunction,
  PyInstance,
  PyIterator,
  PyList,
  PyModule,
  PyObject,
  PySet,
  PySuper,
  PyTuple,
  bindAttr,
  pyEquals,
  reprOf,
  strOf,
  truthy,
  typeName,
  type NativeFn,
  type PyValue,
} from './values'

export const METHOD_NAMES: Record<string, string[]> = {
  str: [
    'capitalize', 'casefold', 'center', 'count', 'encode', 'endswith', 'expandtabs', 'find', 'format', 'index', 'isalnum', 'isalpha',
    'isascii', 'isdecimal', 'isdigit', 'isidentifier', 'islower', 'isnumeric', 'isprintable', 'isspace', 'istitle', 'isupper', 'join',
    'ljust', 'lower', 'lstrip', 'maketrans', 'partition', 'removeprefix', 'removesuffix', 'replace', 'rfind', 'rindex', 'rjust',
    'rpartition', 'rsplit', 'rstrip', 'split', 'splitlines', 'startswith', 'strip', 'swapcase', 'title', 'translate', 'upper', 'zfill',
  ],
  list: ['append', 'clear', 'copy', 'count', 'extend', 'index', 'insert', 'pop', 'remove', 'reverse', 'sort'],
  tuple: ['count', 'index'],
  dict: ['clear', 'copy', 'fromkeys', 'get', 'items', 'keys', 'pop', 'popitem', 'setdefault', 'update', 'values'],
  set: [
    'add', 'clear', 'copy', 'difference', 'difference_update', 'discard', 'intersection', 'intersection_update', 'isdisjoint', 'issubset',
    'issuperset', 'pop', 'remove', 'symmetric_difference', 'union', 'update',
  ],
  bytes: [
    'capitalize', 'center', 'count', 'decode', 'endswith', 'find', 'fromhex', 'hex', 'index', 'isalnum', 'isalpha', 'isdigit', 'islower',
    'isspace', 'isupper', 'join', 'ljust', 'lower', 'lstrip', 'partition', 'removeprefix', 'removesuffix', 'replace', 'rfind', 'rindex',
    'rjust', 'rpartition', 'rsplit', 'rstrip', 'split', 'splitlines', 'startswith', 'strip', 'swapcase', 'title', 'upper', 'zfill',
  ],
  int: ['bit_count', 'bit_length', 'conjugate', 'from_bytes', 'to_bytes'],
  float: ['conjugate', 'is_integer'],
}

/* ------------------------------------------------------------------ */
/* String helpers                                                      */
/* ------------------------------------------------------------------ */

const WS = /\s/

function stripStr(s: string, chars: PyValue | undefined, mode: 'both' | 'left' | 'right', fname: string): string {
  if (chars === undefined || chars === null) {
    if (mode === 'both') return s.trim()
    if (mode === 'left') return s.trimStart()
    return s.trimEnd()
  }
  if (typeof chars !== 'string') err('TypeError', `${fname} arg must be None or str`)
  const set = new Set(chars)
  let start = 0
  let end = s.length
  if (mode !== 'right') while (start < end && set.has(s[start])) start++
  if (mode !== 'left') while (end > start && set.has(s[end - 1])) end--
  return s.slice(start, end)
}

export function splitStr(s: string, sep: string | null, maxsplit: number): string[] {
  if (sep === null) {
    const out: string[] = []
    let i = 0
    while (i < s.length) {
      while (i < s.length && WS.test(s[i])) i++
      if (i >= s.length) break
      if (maxsplit >= 0 && out.length === maxsplit) {
        out.push(s.slice(i))
        return out
      }
      let j = i
      while (j < s.length && !WS.test(s[j])) j++
      out.push(s.slice(i, j))
      i = j
    }
    return out
  }
  if (sep === '') err('ValueError', 'empty separator')
  const parts: string[] = []
  let start = 0
  while (maxsplit < 0 || parts.length < maxsplit) {
    const idx = s.indexOf(sep, start)
    if (idx < 0) break
    parts.push(s.slice(start, idx))
    start = idx + sep.length
  }
  parts.push(s.slice(start))
  return parts
}

function rsplitStr(s: string, sep: string | null, maxsplit: number): string[] {
  if (maxsplit < 0) return splitStr(s, sep, -1)
  const out: string[] = []
  if (sep === null) {
    let end = s.length
    while (end > 0) {
      while (end > 0 && WS.test(s[end - 1])) end--
      if (end === 0) break
      if (out.length === maxsplit) {
        out.push(s.slice(0, end))
        break
      }
      let start = end
      while (start > 0 && !WS.test(s[start - 1])) start--
      out.push(s.slice(start, end))
      end = start
    }
    return out.reverse()
  }
  if (sep === '') err('ValueError', 'empty separator')
  let end = s.length
  while (out.length < maxsplit && end - sep.length >= 0) {
    const idx = s.lastIndexOf(sep, end - sep.length)
    if (idx < 0) break
    out.push(s.slice(idx + sep.length, end))
    end = idx
  }
  out.push(s.slice(0, end))
  return out.reverse()
}

function splitLines(s: string, keepends: boolean): string[] {
  const out: string[] = []
  let i = 0
  let start = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '\n' || c === '\r' || '\v\f\x1c\x1d\x1e\x85\u2028\u2029'.includes(c)) {
      let eol = i + 1
      if (c === '\r' && s[i + 1] === '\n') eol++
      out.push(keepends ? s.slice(start, eol) : s.slice(start, i))
      start = i = eol
    } else i++
  }
  if (start < s.length) out.push(s.slice(start))
  return out
}

function replaceStr(s: string, old: string, neu: string, count: number): string {
  if (old === '') {
    const chars = Array.from(s)
    let out = ''
    let n = 0
    for (let i = 0; i <= chars.length; i++) {
      if (count < 0 || n < count) {
        out += neu
        n++
      }
      if (i < chars.length) out += chars[i]
    }
    return out
  }
  if (count < 0) return s.split(old).join(neu)
  let out = ''
  let pos = 0
  for (let n = 0; n < count; n++) {
    const idx = s.indexOf(old, pos)
    if (idx < 0) break
    out += s.slice(pos, idx) + neu
    pos = idx + old.length
  }
  return out + s.slice(pos)
}

function bounds(len: number, start: PyValue | undefined, end: PyValue | undefined): [number, number] {
  const [st, en] = sliceIndices(len, start ?? null, end ?? null, null)
  return [st, Math.max(st, en)]
}

function countStr(s: string, sub: string, st: number, en: number): number {
  const region = s.slice(st, en)
  if (sub === '') return region.length + 1
  let n = 0
  let pos = region.indexOf(sub)
  while (pos >= 0) {
    n++
    pos = region.indexOf(sub, pos + sub.length)
  }
  return n
}

function titleCase(s: string): string {
  return s.replace(/\p{L}+/gu, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
}

function fillChar(v: PyValue | undefined): string {
  if (v === undefined) return ' '
  if (typeof v !== 'string' || [...v].length !== 1) err('TypeError', 'The fill character must be exactly one character long')
  return v
}

function prefixTest(s: string, prefix: PyValue | undefined, start: PyValue | undefined, end: PyValue | undefined, ends: boolean, fname: string): boolean {
  const [st, en] = bounds(s.length, start, end)
  const region = s.slice(st, en)
  const options = prefix instanceof PyTuple ? prefix.items : [prefix]
  return options.some((p) => {
    if (typeof p !== 'string') err('TypeError', `${fname} first arg must be str or a tuple of str, not ${typeName(p ?? null)}`)
    return ends ? region.endsWith(p) : region.startsWith(p)
  })
}

function makeTrans(args: PyValue[]): PyDict {
  const table = new PyDict()
  if (args.length === 1) {
    const src = args[0]
    if (!(src instanceof PyDict)) err('TypeError', 'if you give only one argument to maketrans it must be a dict')
    for (const [k, v] of src.entries()) table.set(typeof k === 'string' ? BigInt(k.codePointAt(0) ?? 0) : k, v)
    return table
  }
  const x = asStr(args[0], 'maketrans() argument 1')
  const y = asStr(args[1], 'maketrans() argument 2')
  const xs = Array.from(x)
  const ys = Array.from(y)
  if (xs.length !== ys.length) err('ValueError', 'the first two maketrans arguments must have equal length')
  xs.forEach((c, i) => table.set(BigInt(c.codePointAt(0) ?? 0), BigInt(ys[i].codePointAt(0) ?? 0)))
  if (args[2] !== undefined) {
    for (const c of asStr(args[2], 'maketrans() argument 3')) table.set(BigInt(c.codePointAt(0) ?? 0), null)
  }
  return table
}

function translateStr(s: string, table: PyValue): string {
  let out = ''
  for (const ch of s) {
    const code = BigInt(ch.codePointAt(0) ?? 0)
    const v = table instanceof PyDict ? table.get(code) : undefined
    if (v === undefined) out += ch
    else if (v === null) continue
    else if (typeof v === 'bigint') out += String.fromCodePoint(Number(v))
    else if (typeof v === 'string') out += v
    else err('TypeError', 'character mapping must return integer, None or str')
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Per-type method tables                                              */
/* ------------------------------------------------------------------ */

function strMethod(s: string, name: string, rt: Runtime): NativeFn | undefined {
  switch (name) {
    case 'upper':
      return () => s.toUpperCase()
    case 'lower':
    case 'casefold':
      return () => s.toLowerCase()
    case 'strip':
    case 'lstrip':
    case 'rstrip':
      return (a, k) => {
        const [chars] = bindArgs(name, a, k, ['chars'])
        return stripStr(s, chars, name === 'strip' ? 'both' : name === 'lstrip' ? 'left' : 'right', name)
      }
    case 'split':
    case 'rsplit':
      return (a, k) => {
        const [sep, maxsplit] = bindArgs(name, a, k, ['sep', 'maxsplit'])
        const sepStr = sep === undefined || sep === null ? null : asStr(sep, 'sep')
        const max = maxsplit === undefined ? -1 : asInt(maxsplit, 'maxsplit')
        return new PyList(name === 'split' ? splitStr(s, sepStr, max) : rsplitStr(s, sepStr, max))
      }
    case 'splitlines':
      return (a, k) => {
        const [keep] = bindArgs(name, a, k, ['keepends'])
        return new PyList(splitLines(s, keep !== undefined && truthy(keep)))
      }
    case 'join':
      return (a) => {
        exactArgs('join', a, 1)
        return materialize(a[0])
          .map((item, i) => {
            if (typeof item !== 'string') err('TypeError', `sequence item ${i}: expected str instance, ${typeName(item)} found`)
            return item
          })
          .join(s)
      }
    case 'replace':
      return (a, k) => {
        const [old, neu, count] = bindArgs(name, a, k, ['old', 'new', 'count'], 2)
        return replaceStr(s, asStr(old, 'replace() argument 1'), asStr(neu, 'replace() argument 2'), count === undefined ? -1 : asInt(count, 'count'))
      }
    case 'find':
    case 'index':
      return (a) => {
        const [st, en] = bounds(s.length, a[1], a[2])
        const sub = asStr(a[0], `${name}() argument 1`)
        const idx = s.indexOf(sub, st)
        const found = idx >= 0 && idx + sub.length <= en ? idx : -1
        if (found < 0 && name === 'index') err('ValueError', 'substring not found')
        return BigInt(found)
      }
    case 'rfind':
    case 'rindex':
      return (a) => {
        const [st, en] = bounds(s.length, a[1], a[2])
        const sub = asStr(a[0], `${name}() argument 1`)
        const from = en - sub.length
        const idx = from < 0 ? -1 : s.lastIndexOf(sub, from)
        const found = idx >= st ? idx : -1
        if (found < 0 && name === 'rindex') err('ValueError', 'substring not found')
        return BigInt(found)
      }
    case 'count':
      return (a) => {
        const [st, en] = bounds(s.length, a[1], a[2])
        return BigInt(countStr(s, asStr(a[0], 'count() argument 1'), st, en))
      }
    case 'startswith':
    case 'endswith':
      return (a) => prefixTest(s, a[0], a[1], a[2], name === 'endswith', name)
    case 'isdigit':
      return () => /^\p{Nd}+$/u.test(s)
    case 'isdecimal':
      return () => /^\p{Nd}+$/u.test(s)
    case 'isnumeric':
      return () => /^\p{N}+$/u.test(s)
    case 'isalpha':
      return () => /^\p{L}+$/u.test(s)
    case 'isalnum':
      return () => /^[\p{L}\p{N}]+$/u.test(s)
    case 'isspace':
      return () => /^\s+$/.test(s)
    case 'isupper':
      return () => s !== s.toLowerCase() && s === s.toUpperCase()
    case 'islower':
      return () => s !== s.toUpperCase() && s === s.toLowerCase()
    case 'istitle':
      return () => /\p{L}/u.test(s) && titleCase(s) === s
    case 'isidentifier':
      return () => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(s)
    case 'isascii':
      return () => /^[\x00-\x7f]*$/.test(s)
    case 'isprintable':
      return () => !/[\x00-\x1f\x7f]/.test(s)
    case 'title':
      return () => titleCase(s)
    case 'capitalize':
      return () => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()
    case 'swapcase':
      return () => Array.from(s, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('')
    case 'center':
    case 'ljust':
    case 'rjust':
      return (a, k) => {
        const [w, f] = bindArgs(name, a, k, ['width', 'fillchar'], 1)
        const width = asInt(w, 'width')
        const fill = fillChar(f)
        const len = [...s].length
        if (width <= len) return s
        const pad = width - len
        if (name === 'ljust') return s + fill.repeat(pad)
        if (name === 'rjust') return fill.repeat(pad) + s
        const left = Math.floor(pad / 2) + (pad & width & 1)
        return fill.repeat(left) + s + fill.repeat(pad - left)
      }
    case 'zfill':
      return (a) => {
        exactArgs('zfill', a, 1)
        const width = asInt(a[0], 'width')
        const sign = s[0] === '+' || s[0] === '-' ? s[0] : ''
        const body = sign ? s.slice(1) : s
        return s.length >= width ? s : sign + '0'.repeat(width - s.length) + body
      }
    case 'format':
      return (a, k) =>
        strFormat(s, a, k, {
          getAttr: (o, n) => getAttr(o, n, rt),
          getItem,
        })
    case 'encode':
      return (a, k) => {
        const [enc, errors] = bindArgs(name, a, k, ['encoding', 'errors'])
        return new PyBytes(encodeStr(s, enc === undefined ? 'utf-8' : asStr(enc, 'encoding'), errors === undefined ? 'strict' : asStr(errors, 'errors')))
      }
    case 'partition':
    case 'rpartition':
      return (a) => {
        exactArgs(name, a, 1)
        const sep = asStr(a[0], `${name}() argument`)
        if (!sep) err('ValueError', 'empty separator')
        const idx = name === 'partition' ? s.indexOf(sep) : s.lastIndexOf(sep)
        if (idx < 0) return new PyTuple(name === 'partition' ? [s, '', ''] : ['', '', s])
        return new PyTuple([s.slice(0, idx), sep, s.slice(idx + sep.length)])
      }
    case 'removeprefix':
      return (a) => {
        const p = asStr(a[0], 'removeprefix() argument')
        return p && s.startsWith(p) ? s.slice(p.length) : s
      }
    case 'removesuffix':
      return (a) => {
        const p = asStr(a[0], 'removesuffix() argument')
        return p && s.endsWith(p) ? s.slice(0, -p.length) : s
      }
    case 'expandtabs':
      return (a, k) => {
        const [size] = bindArgs(name, a, k, ['tabsize'])
        const tab = size === undefined ? 8 : asInt(size, 'tabsize')
        let col = 0
        let out = ''
        for (const c of s) {
          if (c === '\t') {
            const n = tab > 0 ? tab - (col % tab) : 0
            out += ' '.repeat(n)
            col += n
          } else {
            out += c
            col = c === '\n' || c === '\r' ? 0 : col + 1
          }
        }
        return out
      }
    case 'translate':
      return (a) => {
        exactArgs('translate', a, 1)
        return translateStr(s, a[0])
      }
    case 'maketrans':
      return (a) => makeTrans(a)
  }
  return undefined
}

function listMethod(list: PyList, name: string, rt: Runtime): NativeFn | undefined {
  switch (name) {
    case 'append':
      return (a) => {
        exactArgs('append', a, 1)
        list.items.push(a[0])
        return null
      }
    case 'extend':
      return (a) => {
        exactArgs('extend', a, 1)
        list.items.push(...materialize(a[0]))
        return null
      }
    case 'insert':
      return (a) => {
        exactArgs('insert', a, 2)
        let i = asInt(a[0], 'index')
        if (i < 0) i = Math.max(0, i + list.items.length)
        list.items.splice(Math.min(i, list.items.length), 0, a[1])
        return null
      }
    case 'pop':
      return (a) => {
        if (!list.items.length) err('IndexError', 'pop from empty list')
        let i = a.length ? asInt(a[0], 'index') : -1
        if (i < 0) i += list.items.length
        if (i < 0 || i >= list.items.length) err('IndexError', 'pop index out of range')
        return list.items.splice(i, 1)[0]
      }
    case 'remove':
      return (a) => {
        exactArgs('remove', a, 1)
        const i = list.items.findIndex((x) => pyEquals(x, a[0]))
        if (i < 0) err('ValueError', 'list.remove(x): x not in list')
        list.items.splice(i, 1)
        return null
      }
    case 'index':
      return (a) => {
        const [st, en] = bounds(list.items.length, a[1], a[2])
        for (let i = st; i < en; i++) if (pyEquals(list.items[i], a[0])) return BigInt(i)
        err('ValueError', `${reprOf(a[0])} is not in list`)
      }
    case 'count':
      return (a) => BigInt(list.items.filter((x) => pyEquals(x, a[0])).length)
    case 'sort':
      return (a, k) => {
        if (a.length) err('TypeError', 'sort() takes no positional arguments')
        const [key, reverse] = bindArgs('sort', [], k, ['key', 'reverse'])
        const hasKey = key !== undefined && key !== null
        list.items = sortValues(list.items, (v) => rt.call(key as PyValue, [v]), hasKey, reverse !== undefined && truthy(reverse))
        return null
      }
    case 'reverse':
      return () => {
        list.items.reverse()
        return null
      }
    case 'clear':
      return () => {
        list.items.length = 0
        return null
      }
    case 'copy':
      return () => new PyList(list.items.slice())
  }
  return undefined
}

function tupleMethod(t: PyTuple, name: string): NativeFn | undefined {
  if (name === 'count') return (a) => BigInt(t.items.filter((x) => pyEquals(x, a[0])).length)
  if (name === 'index') {
    return (a) => {
      const i = t.items.findIndex((x) => pyEquals(x, a[0]))
      if (i < 0) err('ValueError', 'tuple.index(x): x not in tuple')
      return BigInt(i)
    }
  }
  return undefined
}

function updateDict(d: PyDict, src: PyValue | undefined, kwargs: Map<string, PyValue>) {
  if (src instanceof PyDict) for (const [k, v] of src.entries()) d.set(k, v)
  else if (src !== undefined && src !== null) {
    materialize(src).forEach((pair, i) => {
      const kv = materialize(pair)
      if (kv.length !== 2) err('ValueError', `dictionary update sequence element #${i} has length ${kv.length}; 2 is required`)
      d.set(kv[0], kv[1])
    })
  }
  for (const [k, v] of kwargs) d.set(k, v)
}

export { updateDict }

function dictMethod(d: PyDict, name: string): NativeFn | undefined {
  switch (name) {
    case 'get':
      return (a) => {
        if (a.length < 1 || a.length > 2) err('TypeError', `get expected 1 to 2 arguments, got ${a.length}`)
        return d.get(a[0]) ?? (a.length > 1 ? a[1] : null)
      }
    case 'keys':
      return () => new PyDictView('dict_keys', d)
    case 'values':
      return () => new PyDictView('dict_values', d)
    case 'items':
      return () => new PyDictView('dict_items', d)
    case 'pop':
      return (a) => {
        const v = d.get(a[0])
        if (v === undefined) {
          if (a.length > 1) return a[1]
          keyError(a[0])
        }
        d.delete(a[0])
        return v
      }
    case 'popitem':
      return () => {
        const entries = d.entries()
        if (!entries.length) err('KeyError', "'popitem(): dictionary is empty'")
        const [k, v] = entries[entries.length - 1]
        d.delete(k)
        return new PyTuple([k, v])
      }
    case 'setdefault':
      return (a) => {
        const v = d.get(a[0])
        if (v !== undefined) return v
        const def = a.length > 1 ? a[1] : null
        d.set(a[0], def)
        return def
      }
    case 'update':
      return (a, k) => {
        updateDict(d, a[0], k)
        return null
      }
    case 'clear':
      return () => {
        d.map.clear()
        return null
      }
    case 'copy':
      return () => {
        const out = new PyDict()
        for (const [k, v] of d.entries()) out.set(k, v)
        return out
      }
    case 'fromkeys':
      return (a) => fromKeys(a)
  }
  return undefined
}

function fromKeys(a: PyValue[]): PyDict {
  const out = new PyDict()
  for (const k of materialize(a[0])) out.set(k, a.length > 1 ? a[1] : null)
  return out
}

function setMethod(s: PySet, name: string): NativeFn | undefined {
  const others = (a: PyValue[]) => a.map((x) => (x instanceof PySet ? x : new PySet(materialize(x))))
  switch (name) {
    case 'add':
      return (a) => {
        exactArgs('add', a, 1)
        s.add(a[0])
        return null
      }
    case 'remove':
      return (a) => {
        if (!s.delete(a[0])) keyError(a[0])
        return null
      }
    case 'discard':
      return (a) => {
        s.delete(a[0])
        return null
      }
    case 'pop':
      return () => {
        const first = s.items()[0]
        if (first === undefined) err('KeyError', "'pop from an empty set'")
        s.delete(first)
        return first
      }
    case 'clear':
      return () => {
        s.map.clear()
        return null
      }
    case 'copy':
      return () => new PySet(s.items())
    case 'union':
      return (a) => new PySet([...s.items(), ...others(a).flatMap((o) => o.items())])
    case 'update':
      return (a) => {
        for (const o of others(a)) for (const x of o.items()) s.add(x)
        return null
      }
    case 'intersection':
      return (a) => new PySet(s.items().filter((x) => others(a).every((o) => o.has(x))))
    case 'intersection_update':
      return (a) => {
        const os = others(a)
        for (const x of s.items()) if (!os.every((o) => o.has(x))) s.delete(x)
        return null
      }
    case 'difference':
      return (a) => new PySet(s.items().filter((x) => !others(a).some((o) => o.has(x))))
    case 'difference_update':
      return (a) => {
        const os = others(a)
        for (const x of s.items()) if (os.some((o) => o.has(x))) s.delete(x)
        return null
      }
    case 'symmetric_difference':
      return (a) => {
        const [o] = others(a)
        return new PySet([...s.items().filter((x) => !o.has(x)), ...o.items().filter((x) => !s.has(x))])
      }
    case 'issubset':
      return (a) => {
        const [o] = others(a)
        return s.items().every((x) => o.has(x))
      }
    case 'issuperset':
      return (a) => {
        const [o] = others(a)
        return o.items().every((x) => s.has(x))
      }
    case 'isdisjoint':
      return (a) => {
        const [o] = others(a)
        return !s.items().some((x) => o.has(x))
      }
  }
  return undefined
}

/** bytes methods reuse the str implementations on a latin-1 view of the data. */
function bytesMethod(b: PyBytes, name: string, rt: Runtime): NativeFn | undefined {
  if (name === 'decode') {
    return (a, k) => {
      const [enc, errors] = bindArgs('decode', a, k, ['encoding', 'errors'])
      return decodeBytes(b.data, enc === undefined ? 'utf-8' : asStr(enc, 'encoding'), errors === undefined ? 'strict' : asStr(errors, 'errors'))
    }
  }
  if (name === 'hex') {
    return (a) => {
      const sep = a[0] === undefined ? '' : asStr(a[0], 'sep')
      return Array.from(b.data, (x) => x.toString(16).padStart(2, '0')).join(sep)
    }
  }
  if (name === 'fromhex') return (a) => fromHex(a[0])
  if (!METHOD_NAMES.bytes.includes(name)) return undefined
  const toL = (v: PyValue): PyValue => {
    if (v instanceof PyBytes) return latin1(v.data)
    if (v instanceof PyTuple) return new PyTuple(v.items.map(toL))
    return v
  }
  const fromL = (v: PyValue): PyValue => {
    if (typeof v === 'string') return new PyBytes(fromLatin1(v))
    if (v instanceof PyList) return new PyList(v.items.map(fromL))
    if (v instanceof PyTuple) return new PyTuple(v.items.map(fromL))
    return v
  }
  if (name === 'join') {
    return (a) => {
      exactArgs('join', a, 1)
      const parts = materialize(a[0]).map((x, i) => {
        if (!(x instanceof PyBytes)) err('TypeError', `sequence item ${i}: expected a bytes-like object, ${typeName(x)} found`)
        return latin1(x.data)
      })
      return new PyBytes(fromLatin1(parts.join(latin1(b.data))))
    }
  }
  const inner = strMethod(latin1(b.data), name, rt)
  if (!inner) return undefined
  return (a, k) => {
    const args = a.map((x) => {
      if (typeof x === 'string' && !['center', 'ljust', 'rjust'].includes(name)) {
        err('TypeError', `a bytes-like object is required, not 'str'`)
      }
      return toL(x)
    })
    return fromL(inner(args, k))
  }
}

export function fromHex(v: PyValue | undefined): PyBytes {
  const s = asStr(v, 'fromhex() argument').replace(/\s+/g, '')
  if (s.length % 2 || /[^0-9a-fA-F]/.test(s)) {
    err('ValueError', 'non-hexadecimal number found in fromhex() arg')
  }
  const out = new Uint8Array(s.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16)
  return new PyBytes(out)
}

function intToBytes(n: bigint, length: number, order: string, signed: boolean): Uint8Array {
  if (n < 0n && !signed) err('OverflowError', "can't convert negative int to unsigned")
  const bits = BigInt(length * 8)
  let v = n
  if (n < 0n) v = (1n << bits) + n
  if (v < 0n || v >= 1n << bits || (signed && (n >= 1n << (bits - 1n) || n < -(1n << (bits - 1n))))) {
    err('OverflowError', 'int too big to convert')
  }
  const out = new Uint8Array(length)
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn)
    v >>= 8n
  }
  return order === 'little' ? out.reverse() : out
}

export function intFromBytes(a: PyValue[], k: Map<string, PyValue>): bigint {
  const [data, order, signed] = bindArgs('from_bytes', a, k, ['bytes', 'byteorder', 'signed'], 1)
  let bytes = data instanceof PyBytes ? data.data : Uint8Array.from(materialize(data as PyValue).map((x) => Number(x)))
  if ((order === undefined ? 'big' : asStr(order, 'byteorder')) === 'little') bytes = bytes.slice().reverse()
  let n = 0n
  for (const x of bytes) n = (n << 8n) | BigInt(x)
  if (signed !== undefined && truthy(signed) && bytes.length && bytes[0] & 0x80) n -= 1n << BigInt(bytes.length * 8)
  return n
}

function intMethod(n: bigint, name: string): NativeFn | undefined {
  switch (name) {
    case 'bit_length':
      return () => BigInt(n === 0n ? 0 : (n < 0n ? -n : n).toString(2).length)
    case 'bit_count':
      return () => BigInt([...(n < 0n ? -n : n).toString(2)].filter((c) => c === '1').length)
    case 'conjugate':
      return () => n
    case 'to_bytes':
      return (a, k) => {
        const [length, order, signed] = bindArgs('to_bytes', a, k, ['length', 'byteorder', 'signed'])
        return new PyBytes(
          intToBytes(
            n,
            length === undefined ? 1 : asInt(length, 'length'),
            order === undefined ? 'big' : asStr(order, 'byteorder'),
            signed !== undefined && truthy(signed),
          ),
        )
      }
    case 'from_bytes':
      return intFromBytes
  }
  return undefined
}

/* ------------------------------------------------------------------ */
/* getattr / setattr                                                   */
/* ------------------------------------------------------------------ */

function methodFor(obj: PyValue, name: string, rt: Runtime): NativeFn | undefined {
  if (typeof obj === 'string') return strMethod(obj, name, rt)
  if (obj instanceof PyList) return listMethod(obj, name, rt)
  if (obj instanceof PyTuple) return tupleMethod(obj, name)
  if (obj instanceof PyDict) return dictMethod(obj, name)
  if (obj instanceof PySet) return setMethod(obj, name)
  if (obj instanceof PyBytes) return bytesMethod(obj, name, rt)
  if (typeof obj === 'bigint' || typeof obj === 'boolean') return intMethod(typeof obj === 'boolean' ? (obj ? 1n : 0n) : obj, name)
  if (typeof obj === 'number') {
    if (name === 'is_integer') return () => Number.isInteger(obj)
    if (name === 'conjugate') return () => obj
  }
  if (obj instanceof PyIterator && name === '__next__') {
    return () => {
      const v = obj.next()
      if (v === undefined) err('StopIteration', '')
      return v
    }
  }
  return undefined
}

function typeAttr(t: string, name: string, rt: Runtime): PyValue | undefined {
  if (name === '__name__') return t
  if (t === 'bytes' && name === 'fromhex') return new PyBuiltin('fromhex', (a) => fromHex(a[0]))
  if (t === 'int' && name === 'from_bytes') return new PyBuiltin('from_bytes', intFromBytes)
  if (t === 'dict' && name === 'fromkeys') return new PyBuiltin('fromkeys', (a) => fromKeys(a))
  if (t === 'str' && name === 'maketrans') return new PyBuiltin('maketrans', (a) => makeTrans(a))
  if (METHOD_NAMES[t]?.includes(name)) {
    return new PyBuiltin(name, (args, kw) => {
      if (!args.length) err('TypeError', `unbound method ${t}.${name}() needs an argument`)
      return rt.call(getAttr(args[0], name, rt), args.slice(1), kw)
    })
  }
  return undefined
}

export function getAttr(obj: PyValue, name: string, rt: Runtime): PyValue {
  if (obj instanceof PyInstance) {
    const v = obj.attrs.get(name)
    if (v !== undefined) return v
    const shared = obj.cls.find(name)
    if (shared !== undefined) return bindAttr(shared, obj)
    if (name === '__class__') return obj.cls
    if (name === '__dict__') {
      const d = new PyDict()
      for (const [k, x] of obj.attrs) d.set(k, x)
      return d
    }
    err('AttributeError', `'${obj.cls.name}' object has no attribute '${name}'`)
  }
  if (obj instanceof PyClass) {
    const v = obj.find(name)
    if (v !== undefined) return bindAttr(v, obj)
    if (name === '__name__') return obj.name
    err('AttributeError', `type object '${obj.name}' has no attribute '${name}'`)
  }
  if (obj instanceof PySuper) {
    const v = obj.self.cls.find(name, obj.owner)
    if (v !== undefined) return bindAttr(v, obj.self)
    const self = obj.self
    if (name === '__init__') return new PyBuiltin(name, (a) => (self instanceof PyExc && (self.args = a), null))
    if (name === '__str__' && self instanceof PyExc) return new PyBuiltin(name, () => strOf(new PyExc(self.type, self.args)))
    err('AttributeError', `'super' object has no attribute '${name}'`)
  }
  if (obj instanceof PyModule) {
    const v = obj.attrs.get(name)
    if (v === undefined) err('AttributeError', `module '${obj.name}' has no attribute '${name}'`)
    return v
  }
  if (obj instanceof PyObject) {
    const v = obj.attrs.get(name)
    if (v === undefined) err('AttributeError', `'${obj.className}' object has no attribute '${name}'`)
    return v
  }
  if (obj instanceof PyExc) {
    if (name === 'args') return new PyTuple(obj.args)
    const own = obj.attrs.get(name)
    if (own !== undefined) return own
    const shared = obj.cls?.find(name)
    if (shared !== undefined) return bindAttr(shared, obj)
  }
  if (obj instanceof PyBuiltin && obj.typeName) {
    const v = typeAttr(obj.typeName, name, rt)
    if (v !== undefined) return v
    err('AttributeError', `type object '${obj.typeName}' has no attribute '${name}'`)
  }
  if (name === '__class__') return rt.typeObject(typeName(obj))
  if (name === '__name__') {
    if (obj instanceof PyFunction) return obj.name
    if (obj instanceof PyBuiltin) return obj.name
  }
  if (name === '__doc__') return null
  const m = methodFor(obj, name, rt)
  if (m) return new PyBuiltin(name, m)
  err('AttributeError', `'${typeName(obj)}' object has no attribute '${name}'`)
}

export function setAttr(obj: PyValue, name: string, value: PyValue): void {
  if (obj instanceof PyInstance) {
    const shared = obj.cls.find(name)
    if (shared instanceof PyObject && shared.className === 'property') {
      const setter = shared.attrs.get('fset')
      if (!setter) err('AttributeError', `property '${name}' of '${obj.cls.name}' object has no setter`)
      obj.cls.rt.call(setter, [obj, value])
    } else obj.attrs.set(name, value)
    return
  }
  if (obj instanceof PyClass) {
    obj.attrs.set(name, value)
    return
  }
  if (obj instanceof PyModule || obj instanceof PyObject || obj instanceof PyExc) {
    obj.attrs.set(name, value)
    return
  }
  if (typeof obj === 'object' && obj !== null && !(obj instanceof PyFunction)) {
    err('AttributeError', `'${typeName(obj)}' object attribute '${name}' is read-only`)
  }
  err('AttributeError', `'${typeName(obj)}' object has no attribute '${name}'`)
}

export function dirOf(obj: PyValue): string[] {
  if (obj instanceof PyInstance) return [...new Set([...obj.attrs.keys(), ...obj.cls.mro().flatMap((c) => [...c.attrs.keys()])])].filter((k) => !k.startsWith('__')).sort()
  if (obj instanceof PyClass) return [...new Set(obj.mro().flatMap((c) => [...c.attrs.keys()]))].filter((k) => !k.startsWith('__')).sort()
  if (obj instanceof PyModule || obj instanceof PyObject) return [...obj.attrs.keys()].filter((k) => !k.startsWith('__')).sort()
  if (obj instanceof PyBuiltin && obj.typeName) return (METHOD_NAMES[obj.typeName] ?? []).slice().sort()
  const t = typeof obj === 'boolean' ? 'int' : typeName(obj)
  return (METHOD_NAMES[t] ?? []).slice().sort()
}

/** Exposed for builtins: bytes conversion helper shared with base64/hashlib. */
export function bytesArg(v: PyValue | undefined, what: string): Uint8Array {
  return asBytes(v, what)
}

export function bigArg(v: PyValue | undefined, what: string): bigint {
  return asBig(v, what)
}
