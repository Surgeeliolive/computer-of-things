// Everyday tools of admins and analysts: sort, date, du, archives, DNS lookups, calculators, logins, cron tables.
import { absPath, errMessage, joinLines, readInputs, splitLines } from './commands'
import { derive, type CmdContext, type CommandFn } from './context'
import { formatDate, parseDate } from './dates'
import { dnsRecords, isUp, latencyMs, resolveTarget } from './network'
import { sizeOf, type VNode } from './vfs'

/* ------------------------------ sort ------------------------------ */

interface SortKey {
  from: number
  fromChar: number
  to: number
  toChar: number
  how: string
}

const SIZE_UNITS = 'KMGTPE'

function sortValue(s: string, how: string): number {
  const m = /^\s*([-+]?\d*\.?\d+)\s*([KMGTPE])?/i.exec(s)
  if (!m) return how === 'h' || how === 'n' || how === 'g' ? 0 : NaN
  const unit = how === 'h' && m[2] ? SIZE_UNITS.indexOf(m[2].toUpperCase()) + 1 : 0
  return Number(m[1]) * 1024 ** unit
}

function versionCompare(a: string, b: string): number {
  const split = (s: string) => s.match(/\d+|\D+/g) ?? []
  const [x, y] = [split(a), split(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined || y[i] === undefined) return x[i] === undefined ? -1 : 1
    if (x[i] === y[i]) continue
    const [n, m] = [Number(x[i]), Number(y[i])]
    return Number.isNaN(n) || Number.isNaN(m) ? (x[i] < y[i] ? -1 : 1) : n - m
  }
  return 0
}

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

const sort: CommandFn = (ctx) => {
  const letters: Record<string, string> = {
    '--reverse': 'r', '--numeric-sort': 'n', '--unique': 'u', '--ignore-case': 'f', '--human-numeric-sort': 'h', '--version-sort': 'V',
    '--month-sort': 'M', '--key': 'k', '--field-separator': 't', '--output': 'o', '--check': 'c', '--stable': 's', '--random-sort': 'R', '--ignore-leading-blanks': 'b',
  }
  const flags = new Set<string>()
  const keys: SortKey[] = []
  const files: string[] = []
  let sep: string | null = null
  let output: string | null = null
  const usage = (msg: string) => {
    ctx.err(`sort: ${msg}\nTry 'sort --help' for more information.\n`)
    return 2
  }
  const addKey = (spec: string): boolean => {
    const m = /^(\d+)(?:\.(\d+))?([a-zA-Z]*)(?:,(\d+)(?:\.(\d+))?([a-zA-Z]*))?$/.exec(spec)
    if (!m || m[1] === '0') return false
    keys.push({ from: Number(m[1]), fromChar: Number(m[2] ?? 1), to: Number(m[4] ?? 0), toChar: Number(m[5] ?? 0), how: m[3] + (m[6] ?? '') })
    return true
  }
  for (let i = 0; i < ctx.args.length; i++) {
    let a = ctx.args[i]
    if (a === '-' || !a.startsWith('-')) {
      files.push(a)
      continue
    }
    if (a.startsWith('--')) {
      const [name, v] = a.split(/=([^]*)/)
      if (!letters[name]) return usage(`unrecognized option '${a}'`)
      a = `-${letters[name]}${v ?? ''}`
    }
    for (let j = 1; j < a.length; j++) {
      const c = a[j]
      if ('kto'.includes(c)) {
        const v = j + 1 < a.length ? a.slice(j + 1) : ctx.args[++i]
        if (v === undefined) return usage(`option requires an argument -- '${c}'`)
        if (c === 'k' && !addKey(v)) return usage(`invalid number at field start: invalid count at start of '${v}'`)
        if (c === 't') sep = v === '\\t' ? '\t' : v
        if (c === 'o') output = v
        if (c === 't' && sep?.length !== 1) return usage(`multi-character tab '${v}'`)
        break
      }
      if (!'rnufhVMcCsRbgz'.includes(c)) return usage(`invalid option -- '${c}'`)
      flags.add(c)
    }
  }
  const inputs = readInputs(ctx, files)
  if (inputs.length < Math.max(1, files.length)) return 2
  const lines = inputs.flatMap((i) => splitLines(i.text))
  if (flags.has('R')) {
    ctx.out(joinLines(lines.map((l) => [Math.random(), l] as const).sort((a, b) => a[0] - b[0]).map(([, l]) => l)))
    return 0
  }
  const fieldsOf = (line: string) => (sep === null ? (line.match(/\s*\S+/g) ?? []) : line.split(sep))
  const pick = (line: string, k: SortKey): string => {
    const f = fieldsOf(line)
    const last = k.to ? Math.min(k.to, f.length) : f.length
    const parts = f.slice(k.from - 1, last)
    if (!parts.length) return ''
    if (k.to && k.toChar && last === k.to) parts[parts.length - 1] = parts[parts.length - 1].trimStart().slice(0, k.toChar)
    if (sep === null) parts[0] = parts[0].trimStart()
    parts[0] = parts[0].slice(k.fromChar - 1)
    return parts.join(sep ?? '')
  }
  const compare = (a: string, b: string, how: string): number => {
    const kind = /[nhgVM]/.exec(how)?.[0]
    if (kind === 'V') return versionCompare(a, b)
    if (kind === 'M') return MONTH_NAMES.indexOf(a.trim().slice(0, 3).toLowerCase()) - MONTH_NAMES.indexOf(b.trim().slice(0, 3).toLowerCase())
    if (kind) return sortValue(a, kind) - sortValue(b, kind)
    return how.includes('f') ? a.toLowerCase().localeCompare(b.toLowerCase(), 'en') : a.localeCompare(b, 'en')
  }
  const global = [...flags].join('')
  const byKeys = (a: string, b: string): number => {
    if (!keys.length) return compare(a, b, global) * (flags.has('r') ? -1 : 1)
    for (const k of keys) {
      const how = k.how.replace(/b/g, '') || global
      const c = compare(pick(a, k), pick(b, k), how)
      if (c) return how.includes('r') ? -c : c
    }
    return 0
  }
  const full = (a: string, b: string) => byKeys(a, b) || (flags.has('s') || flags.has('u') ? 0 : a.localeCompare(b, 'en') * (flags.has('r') ? -1 : 1))
  if (flags.has('c') || flags.has('C')) {
    const at = lines.findIndex((l, i) => i > 0 && byKeys(lines[i - 1], l) > 0)
    if (at < 0) return 0
    if (flags.has('c')) ctx.err(`sort: ${files[0] ?? '-'}:${at + 1}: disorder: ${lines[at]}\n`)
    return 1
  }
  lines.sort(full)
  const text = joinLines(flags.has('u') ? lines.filter((l, i) => i === 0 || byKeys(lines[i - 1], l) !== 0) : lines)
  if (output === null) ctx.out(text)
  else {
    try {
      ctx.session.vfs.writeFile(absPath(ctx, output), text)
    } catch (e) {
      ctx.err(`sort: open failed: ${output}: ${errMessage(e)}\n`)
      return 2
    }
  }
  return 0
}

/* ------------------------------ date ------------------------------ */

const date: CommandFn = (ctx) => {
  let when = Date.now()
  let format = '%a %b %e %H:%M:%S UTC %Y'
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    const value = (short: string, long: string): string | null => {
      if (a === short || a === long) return ctx.args[++i] ?? ''
      if (a.startsWith(`${long}=`)) return a.slice(long.length + 1)
      return a.startsWith(short) && !a.startsWith('--') ? a.slice(short.length) : null
    }
    if (a.startsWith('+')) {
      format = a.slice(1)
      continue
    }
    if (/^(-u|--utc|--universal)$/.test(a)) continue
    if (a === '-R' || a === '--rfc-email') {
      format = '%a, %d %b %Y %H:%M:%S +0000'
      continue
    }
    if (/^(-I|--iso-8601)/.test(a)) {
      format = /s(econds)?$/.test(a) ? '%Y-%m-%dT%H:%M:%S+00:00' : '%F'
      continue
    }
    const d = value('-d', '--date')
    if (d !== null) {
      const t = parseDate(d)
      if (t === null || Number.isNaN(t)) {
        ctx.err(`date: invalid date ‘${d}’\n`)
        return 1
      }
      when = t
      continue
    }
    const r = value('-r', '--reference')
    if (r !== null) {
      try {
        when = ctx.session.vfs.stat(absPath(ctx, r)).mtime
      } catch (e) {
        ctx.err(`date: ${r}: ${errMessage(e)}\n`)
        return 1
      }
      continue
    }
    ctx.err(/^(-s|--set)/.test(a) || /^\d+$/.test(a) ? 'date: cannot set date: Operation not permitted\n' : a.startsWith('-') ? `date: invalid option '${a}'\nTry 'date --help' for more information.\n` : `date: invalid date ‘${a}’\n`)
    return 1
  }
  ctx.out(formatDate(new Date(when), format) + '\n')
  return 0
}

/* ------------------------------ du ------------------------------ */

const du: CommandFn = (ctx) => {
  const { vfs } = ctx.session
  const letters = new Set<string>()
  let depth = Infinity
  const targets: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    const max = /^(?:--max-depth=|-d)(\d+)$/.exec(a)
    if (max) depth = Number(max[1])
    else if (a === '-d' || a === '--max-depth') depth = Number(ctx.args[++i])
    else if (a.startsWith('--')) {
      const l = { '--summarize': 's', '--human-readable': 'h', '--all': 'a', '--total': 'c', '--bytes': 'b', '--apparent-size': 'A' }[a]
      if (l) letters.add(l)
      else if (!/^--(exclude|threshold)=/.test(a)) {
        ctx.err(`du: unrecognized option '${a}'\nTry 'du --help' for more information.\n`)
        return 1
      }
    } else if (a.startsWith('-') && a.length > 1) for (const c of a.slice(1)) letters.add(c)
    else targets.push(a)
  }
  if (letters.has('s')) depth = 0
  const own = (n: VNode) => (letters.has('b') ? sizeOf(n) : Math.ceil(sizeOf(n) / 4096) * 4096)
  const show = (bytes: number) => {
    if (letters.has('b')) return String(bytes)
    if (letters.has('m')) return String(Math.ceil(bytes / 1048576))
    if (!letters.has('h')) return String(Math.ceil(bytes / 1024))
    let [v, u] = [bytes / 1024, 0]
    while (v >= 1024 && u < SIZE_UNITS.length - 1) [v, u] = [v / 1024, u + 1]
    return (v < 10 && u > 0 ? (Math.ceil(v * 10) / 10).toFixed(1) : String(Math.ceil(v))) + SIZE_UNITS[u]
  }
  let code = 0
  let total = 0
  const visit = (path: string, abs: string, node: VNode, level: number): number => {
    let size = own(node)
    if (node.kind === 'dir') {
      if (vfs.isDenied(abs)) {
        ctx.err(`du: cannot read directory '${path}': Permission denied\n`)
        code = 1
      } else for (const c of node.children.values()) size += visit(`${path.replace(/\/$/, '')}/${c.name}`, `${abs === '/' ? '' : abs}/${c.name}`, c, level + 1)
    }
    if (level === 0 || (level <= depth && (node.kind === 'dir' || letters.has('a')))) ctx.out(`${show(size)}\t${path}\n`)
    return size
  }
  for (const t of targets.length ? targets : ['.']) {
    try {
      const abs = absPath(ctx, t)
      total += visit(t, abs, vfs.stat(abs), 0)
    } catch (e) {
      ctx.err(`du: cannot access '${t}': ${errMessage(e)}\n`)
      code = 1
    }
  }
  if (letters.has('c')) ctx.out(`${show(total)}\ttotal\n`)
  return code
}

/* ------------------------------ archives ------------------------------ */

const PACKED = '\x1f\x8b'
interface Packed {
  path: string
  content: string | null
  mode: string
  mtime: number
}

const toBase64 = (s: string) => {
  let bin = ''
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b)
  return btoa(bin)
}

const packed = (kind: 'gz' | 'tar' | 'zip', data: string | Packed[]) => `${PACKED}${kind}\n${toBase64(JSON.stringify(data))}\n`

function unpack(text: string): { kind: string; data: string | Packed[] } | null {
  const m = /^\x1f\x8b(gz|tar|zip)\n([A-Za-z0-9+/=\s]*)$/.exec(text)
  if (!m) return null
  try {
    return { kind: m[1], data: JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[2].trim()), (c) => c.charCodeAt(0)))) as string | Packed[] }
  } catch {
    return null
  }
}

/** What `gzip -d` or `zcat` shows. */
function gunzipped(text: string): string | null {
  const u = unpack(text)
  return u?.kind === 'gz' && typeof u.data === 'string' ? u.data : null
}

function collect(ctx: CmdContext, base: string, paths: string[], tool: string): Packed[] | null {
  const { vfs } = ctx.session
  const out: Packed[] = []
  for (const p of paths) {
    const abs = vfs.resolve(p, base)
    try {
      for (const { path, node } of vfs.walk(abs)) {
        const shown = (p.replace(/\/+$/, '') + path.slice(abs.length)).replace(/^\/+/, '')
        out.push({ path: shown, content: node.kind === 'file' ? vfs.readFile(path) : null, mode: node.mode, mtime: node.mtime })
      }
    } catch (e) {
      ctx.err(`${tool}: ${p}: Cannot stat: ${errMessage(e)}\n`)
      return null
    }
  }
  return out
}

function extract(ctx: CmdContext, base: string, entries: Packed[]) {
  const { vfs } = ctx.session
  for (const e of entries) {
    const abs = vfs.resolve(e.path.replace(/^\/+/, ''), base)
    const parts = abs.split('/').slice(1, e.content === null ? undefined : -1)
    for (let i = 1; i <= parts.length; i++) {
      const dir = `/${parts.slice(0, i).join('/')}`
      if (!vfs.lookup(dir)) vfs.mkdir(dir)
    }
    if (e.content !== null) vfs.writeFile(abs, e.content)
    const node = vfs.lookup(abs)
    if (node) {
      node.mode = e.mode
      node.mtime = e.mtime
    }
  }
}

const tar: CommandFn = (ctx) => {
  const letters = new Set<string>()
  let file: string | null = null
  let base = ctx.session.cwd
  const paths: string[] = []
  const args = [...ctx.args]
  if (args[0] && !args[0].startsWith('-')) args[0] = `-${args[0]}`
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-C' || a === '--directory') base = absPath(ctx, args[++i] ?? '.')
    else if (a.startsWith('--file=')) file = a.slice(7)
    else if (a.startsWith('--')) letters.add({ '--create': 'c', '--extract': 'x', '--list': 't', '--verbose': 'v', '--gzip': 'z' }[a] ?? '?')
    else if (a.startsWith('-') && a.length > 1) {
      for (const c of a.slice(1)) letters.add(c)
      if (a.includes('f')) file = args[++i] ?? null
    } else paths.push(a)
  }
  const mode = ['c', 'x', 't'].filter((c) => letters.has(c))
  if (mode.length !== 1 || !file) {
    ctx.err(mode.length === 1 ? 'tar: Refusing to read or write archive contents to terminal (missing -f option?)\n' : "tar: You must specify one of the '-Acdtrux', '--delete' or '--test-label' options\n")
    return 2
  }
  const { vfs } = ctx.session
  try {
    if (mode[0] === 'c') {
      const entries = collect(ctx, base, paths, 'tar')
      if (!entries) return 2
      if (!entries.length) {
        ctx.err('tar: Cowardly refusing to create an empty archive\n')
        return 2
      }
      vfs.writeFile(absPath(ctx, file), packed('tar', entries))
      if (letters.has('v')) ctx.out(entries.map((e) => `${e.path}${e.content === null ? '/' : ''}\n`).join(''))
      return 0
    }
    const u = unpack(vfs.readFile(absPath(ctx, file)))
    if (!u || typeof u.data === 'string' || u.kind !== 'tar') {
      ctx.err('tar: This does not look like a tar archive\ntar: Exiting with failure status due to previous errors\n')
      return 2
    }
    const wanted = u.data.filter((e) => !paths.length || paths.some((p) => e.path === p.replace(/\/$/, '') || e.path.startsWith(p.replace(/\/?$/, '/'))))
    if (mode[0] === 't' || letters.has('v')) {
      ctx.out(wanted.map((e) => (mode[0] === 't' && letters.has('v') ? `${e.mode} root/root ${String(e.content?.length ?? 0).padStart(9)} ${formatDate(new Date(e.mtime), '%Y-%m-%d %H:%M')} ` : '') + `${e.path}${e.content === null ? '/' : ''}\n`).join(''))
    }
    if (mode[0] === 'x') extract(ctx, base, wanted)
    return 0
  } catch (e) {
    ctx.err(`tar: ${file}: Cannot open: ${errMessage(e)}\ntar: Error is not recoverable: exiting now\n`)
    return 2
  }
}

const gzip: CommandFn = (ctx) => {
  const letters = ctx.args.filter((a) => a.startsWith('-')).join('')
  const files = ctx.args.filter((a) => !a.startsWith('-'))
  const { vfs } = ctx.session
  const undo = ctx.name === 'gunzip' || /d/.test(letters)
  let code = 0
  for (const f of files) {
    const abs = absPath(ctx, f)
    try {
      const text = vfs.readFile(abs)
      const to = undo ? abs.replace(/\.t?gz$/, (x) => (x === '.tgz' ? '.tar' : '')) : `${abs}.gz`
      const body = undo ? (gunzipped(text) ?? (unpack(text)?.kind === 'tar' ? text : null)) : packed('gz', text)
      if (body === null) {
        ctx.err(`gzip: ${f}: not in gzip format\n`)
        code = 1
        continue
      }
      if (/c/.test(letters)) ctx.out(body)
      else {
        vfs.writeFile(to, body)
        if (!/k/.test(letters)) vfs.remove(abs, false)
      }
    } catch (e) {
      ctx.err(`gzip: ${f}: ${errMessage(e)}\n`)
      code = 1
    }
  }
  return code
}

const zcat: CommandFn = (ctx) => {
  let code = 0
  for (const i of readInputs(ctx, ctx.args.filter((a) => !a.startsWith('-')))) {
    const text = gunzipped(i.text)
    if (text === null && !/^z?cat/.test(i.name) && i.text.startsWith(PACKED)) code = 1
    ctx.out(text ?? i.text)
  }
  return code
}

const zgrep: CommandFn = (ctx) => {
  const words: string[] = []
  const opts: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (/^-[ABCme]$/.test(a)) opts.push(a, ctx.args[++i] ?? '')
    else if (a.startsWith('-')) opts.push(a)
    else words.push(a)
  }
  const pattern = opts.includes('-e') ? [] : [words.shift() ?? '']
  const files = readInputs(ctx, words)
  let hit = false
  for (const f of files) {
    const out = (text: string) => ctx.out(files.length > 1 ? splitLines(text).map((l) => `${f.name}:${l}\n`).join('') : text)
    hit = ctx.shell.runArgs('grep', [...opts, ...pattern], derive(ctx, { stdin: gunzipped(f.text) ?? f.text, out, isTTY: false }), ctx.session) === 0 || hit
  }
  return hit ? 0 : 1
}

const zip: CommandFn = (ctx) => {
  const files = ctx.args.filter((a) => !a.startsWith('-'))
  const [target, ...paths] = files
  if (!target || !paths.length) {
    ctx.err('zip error: Nothing to do!\n')
    return 12
  }
  const entries = collect(ctx, ctx.session.cwd, paths, 'zip')
  if (!entries) return 12
  const keep = ctx.args.some((a) => /^-\w*r/.test(a)) ? entries : entries.filter((e) => paths.includes(e.path))
  try {
    ctx.session.vfs.writeFile(absPath(ctx, /\.\w+$/.test(target) ? target : `${target}.zip`), packed('zip', keep))
  } catch (e) {
    ctx.err(`zip I/O error: ${errMessage(e)}\n`)
    return 15
  }
  ctx.out(keep.map((e) => `  adding: ${e.path}${e.content === null ? '/' : ''} (${e.content ? 'deflated 42%' : 'stored 0%'})\n`).join(''))
  return 0
}

const unzip: CommandFn = (ctx) => {
  let base = ctx.session.cwd
  let list = false
  const files: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    if (ctx.args[i] === '-d') base = absPath(ctx, ctx.args[++i] ?? '.')
    else if (ctx.args[i] === '-l') list = true
    else if (!ctx.args[i].startsWith('-')) files.push(ctx.args[i])
  }
  const [f] = files
  if (!f) {
    ctx.err('Usage: unzip [-l] file[.zip] [-d exdir]\n')
    return 10
  }
  try {
    const u = unpack(ctx.session.vfs.readFile(absPath(ctx, f)))
    if (u?.kind !== 'zip' || typeof u.data === 'string') {
      ctx.err(`Archive:  ${f}\n  End-of-central-directory signature not found.\nunzip:  cannot find zipfile directory in ${f}\n`)
      return 9
    }
    ctx.out(`Archive:  ${f}\n`)
    if (list) {
      const files2 = u.data.map((e) => `${String(e.content?.length ?? 0).padStart(9)}  ${formatDate(new Date(e.mtime), '%Y-%m-%d %H:%M')}   ${e.path}${e.content === null ? '/' : ''}\n`)
      ctx.out(`  Length      Date    Time    Name\n---------  ---------- -----   ----\n${files2.join('')}---------                     -------\n${String(u.data.reduce((n, e) => n + (e.content?.length ?? 0), 0)).padStart(9)}                     ${u.data.length} files\n`)
      return 0
    }
    extract(ctx, base, u.data)
    ctx.out(u.data.map((e) => `  ${e.content === null ? '   creating' : '  inflating'}: ${e.path}${e.content === null ? '/' : ''}\n`).join(''))
    return 0
  } catch (e) {
    ctx.err(`unzip:  cannot find or open ${f}: ${errMessage(e)}\n`)
    return 9
  }
}

/* ------------------------------ DNS and routes ------------------------------ */

const DNS_TYPES = new Set(['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'PTR', 'SRV', 'CAA', 'AXFR', 'ANY', 'DS', 'DNSKEY', 'RRSIG', 'TLSA', 'HINFO'])
/** Kept beside the records of a name: a recorded zone transfer, the lifetime and the signatures (shown with +dnssec). */
const BESIDE = new Set(['AXFR', 'TTL', 'RRSIG'])
const dotted = (name: string) => name.replace(/\.?$/, '.')
const arpa = (ip: string) => `${ip.split('.').reverse().join('.')}.in-addr.arpa`

/** The records an answer section holds, following CNAMEs for address lookups. */
function answers(ctx: CmdContext, name: string, type: string): { name: string; type: string; data: string }[] {
  const out: { name: string; type: string; data: string }[] = []
  let n = name
  for (let hop = 0; hop < 8; hop++) {
    const zone = dnsRecords(ctx.net, ctx.session.hostname, n)
    if (type === 'ANY') return Object.entries(zone).flatMap(([t, list]) => (BESIDE.has(t) ? [] : list.map((data) => ({ name: n, type: t, data }))))
    if (zone[type]?.length) return [...out, ...zone[type].map((data) => ({ name: n, type, data }))]
    if (type === 'CNAME' || !zone.CNAME?.length) return out
    out.push({ name: n, type: 'CNAME', data: zone.CNAME[0] })
    n = zone.CNAME[0].replace(/\.$/, '').toLowerCase()
  }
  return out
}

/** The same command, but looking at the records of the server it asks. */
const askingAt = (ctx: CmdContext, own: Record<string, Record<string, string[]>> | undefined): CmdContext => (own ? Object.create(ctx, { net: { value: { ...ctx.net, dns: { ...ctx.net.dns, ...own } } } }) : ctx)

/** The name servers of every zone on the way down to a name: the root, the top-level domain, and so on. */
function delegations(ctx: CmdContext, name: string): { zone: string; ns: string[] }[] {
  const labels = name.split('.').filter(Boolean)
  const zones = labels.map((_, i) => labels.slice(labels.length - 1 - i).join('.'))
  return ['', ...zones].flatMap((zone, i) => {
    const ns = dnsRecords(ctx.net, ctx.session.hostname, zone || '.').NS ?? (i === 0 ? ['a.root-servers.net.', 'k.root-servers.net.'] : i === 1 ? [`a.nic.${zone}.`, `b.nic.${zone}.`] : [])
    return ns.length ? [{ zone, ns }] : []
  })
}

const dig: CommandFn = (context) => {
  let ctx = context
  let name = ''
  let type = 'A'
  let server: string | null = null
  const plus = new Set<string>()
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (a.startsWith('@')) server = a.slice(1)
    else if (a.startsWith('+')) plus.add(a.slice(1).toLowerCase())
    else if (a === '-x') [name, type] = [arpa(ctx.args[++i] ?? ''), 'PTR']
    else if (a === '-t') type = (ctx.args[++i] ?? 'A').toUpperCase()
    else if (a === '-p') i++
    else if (DNS_TYPES.has(a.toUpperCase()) && (name || ctx.args.length > 1)) type = a.toUpperCase()
    else if (!a.startsWith('-') && a.toUpperCase() !== 'IN') name = a.replace(/\.$/, '').toLowerCase()
  }
  const banner = `; <<>> DiG 9.18.28 <<>> ${ctx.args.join(' ')}\n`
  const at = server ? resolveTarget(ctx.net, ctx.session.hostname, server) : null
  const ip = at?.ip ?? ctx.net.gateway
  if (server && (!at || !isUp(at) || (at.host && !at.host.ports.some((p) => p.port === 53)))) {
    ctx.out(at ? `${banner};; communications error to ${ip}#53: timed out\n;; no servers could be reached\n` : `dig: couldn't get address for '${server}': not found\n`, 400)
    return at ? 9 : 10
  }
  ctx = askingAt(ctx, at?.host?.dns)
  if (!name) [name, type] = ['.', 'NS']
  const known = Object.keys(dnsRecords(ctx.net, ctx.session.hostname, name)).length > 0
  if (type === 'AXFR') {
    const lines = dnsRecords(ctx.net, ctx.session.hostname, name).AXFR
    ctx.out(lines?.length && server ? `\n${banner};; global options: +cmd\n${joinLines(lines)};; Query time: 2 msec\n;; SERVER: ${ip}#53(${ip}) (TCP)\n;; XFR size: ${lines.length} records\n\n` : `\n${banner};; global options: +cmd\n; Transfer failed.\n`, 200)
    return 0
  }
  const found = answers(ctx, name, type)
  if (plus.has('short')) {
    ctx.out(joinLines(found.map((r) => r.data)), 60)
    return 0
  }
  const about = (n: string) => dnsRecords(ctx.net, ctx.session.hostname, n)
  const signed = plus.has('dnssec') ? found.flatMap((r) => (about(r.name).RRSIG ?? []).filter((s) => s.startsWith(`${r.type} `)).map((data) => ({ name: r.name, type: 'RRSIG', data }))) : []
  const width = Math.max(24, ...found.map((r) => dotted(r.name).length + 1))
  const row = (r: { name: string; type: string; data: string }, ttl = about(r.name).TTL?.[0] ?? '300') => `${dotted(r.name).padEnd(width)}${ttl}\tIN\t${r.type}\t${r.data}`
  const rows = [...found, ...signed].map((r) => row(r))
  const chain = delegations(ctx, name)
  const address = (ns: string) => about(ns.replace(/\.$/, '')).A?.[0] ?? ctx.net.hosts.find((h) => dotted(h.hostname) === ns)?.ip ?? (ns === 'a.root-servers.net.' ? '198.41.0.4' : '192.0.2.53')
  if (plus.has('trace')) {
    let from = `${ip}#53(${ip})`
    const part = (lines: string[], ms: number) => ctx.out(`${joinLines(lines)};; Received ${60 + lines.join('').length} bytes from ${from} in ${ms} ms\n\n`, 250)
    ctx.out(`\n${banner};; global options: +cmd\n`)
    chain.forEach(({ zone, ns }, i) => {
      part(ns.map((data) => row({ name: zone, type: 'NS', data }, i ? '172800' : '518400')), i * 9 + 1)
      from = `${address(ns[0])}#53(${ns[0].replace(/\.$/, '')})`
    })
    part(rows, 2)
    return 0
  }
  // Only a name server of the zone itself speaks with authority. All others pass on what they heard.
  const inCharge = server !== null && chain.length > 2 && chain[chain.length - 1].ns.some((ns) => address(ns) === ip)
  const flags = inCharge ? 'qr aa rd' : `qr rd ra${signed.length ? ' ad' : ''}`
  if (plus.has('noall')) {
    ctx.out(plus.has('answer') ? joinLines(rows) : '', 60)
    return 0
  }
  const zone = name.split('.').slice(-2).join('.')
  const soa = dnsRecords(ctx.net, ctx.session.hostname, zone).SOA?.[0] ?? `ns1.${zone}. hostmaster.${zone}. 2026120101 3600 900 604800 300`
  const id = 10000 + ([...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 50000, 7))
  ctx.out(
    `\n${banner};; global options: +cmd\n;; Got answer:\n;; ->>HEADER<<- opcode: QUERY, status: ${known || found.length ? 'NOERROR' : 'NXDOMAIN'}, id: ${id}\n` +
      `;; flags: ${flags}; QUERY: 1, ANSWER: ${rows.length}, AUTHORITY: ${rows.length ? 0 : 1}, ADDITIONAL: 1\n${inCharge ? ';; WARNING: recursion requested but not available\n' : ''}\n;; QUESTION SECTION:\n;${dotted(name).padEnd(width + 7)}IN\t${type}\n\n` +
      (rows.length ? `;; ANSWER SECTION:\n${joinLines(rows)}\n` : `;; AUTHORITY SECTION:\n${dotted(zone).padEnd(width)}300\tIN\tSOA\t${soa}\n\n`) +
      `;; Query time: 2 msec\n;; SERVER: ${ip}#53(${ip}) (UDP)\n;; WHEN: ${formatDate(new Date(), '%a %b %d %H:%M:%S UTC %Y')}\n;; MSG SIZE  rcvd: ${60 + rows.join('').length}\n\n`,
    60,
  )
  return 0
}

const DNS_WORDS: Record<string, string> = { A: 'has address', AAAA: 'has IPv6 address', MX: 'mail is handled by', CNAME: 'is an alias for', NS: 'name server', TXT: 'descriptive text', PTR: 'domain name pointer', SOA: 'has SOA record' }

const host: CommandFn = (context) => {
  let ctx = context
  const t = ctx.args.findIndex((a) => a === '-t')
  const words = ctx.args.filter((a, i) => !a.startsWith('-') && !(t >= 0 && i === t + 1))
  if (!words.length) {
    ctx.err('Usage: host [-aCdilrTvVw] [-c class] [-N ndots] [-t type] [-W time]\n            [-R number] [-m flag] [-p port] hostname [server]\n')
    return 1
  }
  if (words[1]) ctx = askingAt(ctx, resolveTarget(ctx.net, ctx.session.hostname, words[1])?.host?.dns)
  const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(words[0])
  const name = isIp ? arpa(words[0]) : words[0].replace(/\.$/, '').toLowerCase()
  const types = isIp ? ['PTR'] : t >= 0 ? [(ctx.args[t + 1] ?? 'A').toUpperCase()] : ['A', 'AAAA', 'MX']
  const known = Object.keys(dnsRecords(ctx.net, ctx.session.hostname, name)).length > 0
  const rows = types.flatMap((type) => answers(ctx, name, type)).filter((r, i, all) => all.findIndex((x) => x.name === r.name && x.data === r.data) === i)
  if (rows.length) ctx.out(joinLines(rows.map((r) => `${r.name} ${DNS_WORDS[r.type] ?? `has ${r.type} record`} ${r.data}`)), 200)
  else ctx.out(known ? `${words[0]} has no ${types[0]} record\n` : `Host ${words[0]} not found: 3(NXDOMAIN)\n`, 200)
  return rows.length || known ? 0 : 1
}

const nslookup: CommandFn = (context) => {
  let ctx = context
  const type = (ctx.args.map((a) => /^-(?:type|query|q)=(\w+)$/i.exec(a)?.[1]).find(Boolean) ?? 'A').toUpperCase()
  const [name, server] = ctx.args.filter((a) => !a.startsWith('-'))
  if (!name) {
    ctx.err('nslookup: interactive mode is not simulated; use: nslookup <name>\n')
    return 1
  }
  const asked = server ? resolveTarget(ctx.net, ctx.session.hostname, server) : null
  const at = server ? (asked?.ip ?? server) : ctx.net.gateway
  ctx = askingAt(ctx, asked?.host?.dns)
  const header = `Server:\t\t${at}\nAddress:\t${at}#53\n\n`
  const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(name)
  const query = isIp ? arpa(name) : name.replace(/\.$/, '').toLowerCase()
  const rows = answers(ctx, query, isIp ? 'PTR' : type)
  if (!rows.length) {
    ctx.out(`${header}** server can't find ${isIp ? arpa(name) : name}: ${Object.keys(dnsRecords(ctx.net, ctx.session.hostname, query)).length ? 'No answer' : 'NXDOMAIN'}\n\n`, 200)
    return 1
  }
  const line = (r: { name: string; type: string; data: string }) =>
    r.type === 'A' || r.type === 'AAAA' ? `Name:\t${r.name}\nAddress: ${r.data}\n` : r.type === 'PTR' ? `${r.name}\tname = ${r.data}\n` : r.type === 'MX' ? `${r.name}\tmail exchanger = ${r.data}\n` : r.type === 'CNAME' ? `${r.name}\tcanonical name = ${r.data}\n` : r.type === 'NS' ? `${r.name}\tnameserver = ${r.data}\n` : `${r.name}\ttext = ${r.data}\n`
  ctx.out(`${header}${rows.map(line).join('')}\n`, 200)
  return 0
}

const traceroute: CommandFn = (ctx) => {
  const target = ctx.args.filter((a, i) => !a.startsWith('-') && !/^-[mqwpf]$/.test(ctx.args[i - 1] ?? ''))[0]
  if (!target) {
    ctx.err('Usage: traceroute [ -46dFITnreAUDV ] [ -m max_ttl ] host\n')
    return 2
  }
  const r = resolveTarget(ctx.net, ctx.session.hostname, target)
  if (!r) {
    ctx.err(`${target}: Name or service not known\nCannot handle "host" cmdline arg \`${target}' on position 1 (argc 1)\n`)
    return 2
  }
  const near = r.ip.split('.').slice(0, 3).join('.') === ctx.session.ip.split('.').slice(0, 3).join('.') || r.self
  const show = (name: string) => (/\(/.test(name) || !/^[\d.]+$/.test(name) ? name : `${name} (${name})`)
  const end = `${r.hostname ?? r.ip} (${r.ip})`
  const hops = near ? [end] : [`_gateway (${ctx.net.gateway})`, ...(r.host?.hops ?? []).map(show), ...(isUp(r) ? [end] : ['*', '*', '*'])]
  const last = latencyMs(r)
  ctx.out(`traceroute to ${target} (${r.ip}), 30 hops max, 60 byte packets\n`)
  hops.forEach((h, i) => {
    const base = hops.length === 1 ? last : 0.4 + ((last - 0.4) * i) / (hops.length - 1)
    const ms = [0, 1, 2].map((k) => `${Math.max(0.03, base * (1 + (((i * 7 + k * 3) % 5) - 2) / 60)).toFixed(3)} ms`).join('  ')
    ctx.out(`${String(i + 1).padStart(2)}  ${h === '*' ? '* * *' : `${h}  ${ms}`}\n`, 120)
  })
  return 0
}

/* ------------------------------ calculators ------------------------------ */

const expr: CommandFn = (ctx) => {
  const t = [...ctx.args]
  const fail = (m: string): never => {
    throw new Error(m)
  }
  const num = (s: string) => (/^-?\d+$/.test(s) ? BigInt(s) : fail('non-integer argument'))
  const levels = [['|'], ['&'], ['<', '<=', '=', '==', '!=', '>=', '>'], ['+', '-'], ['*', '/', '%'], [':']]
  const atom = (): string => {
    const a = t.shift()
    if (a === undefined) return fail('syntax error: missing argument')
    if (a === '(') {
      const v = level(0)
      if (t.shift() !== ')') fail("syntax error: expecting ')'")
      return v
    }
    if (a === 'length' && t.length) return String([...atom()].length)
    if (a === 'index' && t.length > 1) {
      const [s, set] = [atom(), atom()]
      return String([...s].findIndex((c) => set.includes(c)) + 1)
    }
    if (a === 'substr' && t.length > 2) {
      const [s, from, len] = [atom(), Number(atom()), Number(atom())]
      return s.substr(from - 1, len)
    }
    return a
  }
  const level = (n: number): string => {
    if (n === levels.length) return atom()
    let left = level(n + 1)
    while (t.length && levels[n].includes(t[0])) {
      const op = t.shift() as string
      const right = level(n + 1)
      const both = /^-?\d+$/.test(left) && /^-?\d+$/.test(right)
      const cmp = both ? Number(num(left) - num(right)) : left < right ? -1 : left > right ? 1 : 0
      if (n === 0) left = left !== '' && left !== '0' ? left : right
      else if (n === 1) left = left !== '' && left !== '0' && right !== '' && right !== '0' ? left : '0'
      else if (n === 2) left = { '<': cmp < 0, '<=': cmp <= 0, '=': cmp === 0, '==': cmp === 0, '!=': cmp !== 0, '>=': cmp >= 0, '>': cmp > 0 }[op] ? '1' : '0'
      else if (n === 5) {
        const m = new RegExp(`^(?:${right.replace(/\\([(){}])/g, '$1')})`).exec(left)
        left = m ? (m[1] ?? String(m[0].length)) : /\\\(/.test(right) ? '' : '0'
      } else {
        const [a, b] = [num(left), num(right)]
        if ((op === '/' || op === '%') && b === 0n) fail('division by zero')
        left = String(op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' ? a / b : a % b)
      }
    }
    return left
  }
  try {
    const v = level(0)
    if (t.length) fail(`syntax error: unexpected argument ‘${t[0]}’`)
    ctx.out(v + '\n')
    return v === '' || v === '0' ? 1 : 0
  } catch (e) {
    ctx.err(`expr: ${(e as Error).message}\n`)
    return 2
  }
}

/** A decimal number: v / 10^s. */
interface Dec {
  v: bigint
  s: number
}

const bc: CommandFn = (ctx) => {
  const vars: Record<string, Dec> = { scale: { v: ctx.args.some((a) => /^-\w*l/.test(a)) ? 20n : 0n, s: 0 }, ibase: { v: 10n, s: 0 }, obase: { v: 10n, s: 0 }, last: { v: 0n, s: 0 } }
  const scale = () => Number(vars.scale.v)
  const at = (d: Dec, s: number): bigint => (s >= d.s ? d.v * 10n ** BigInt(s - d.s) : d.v / 10n ** BigInt(d.s - s))
  const show = (d: Dec): string => {
    const base = Number(vars.obase.v)
    if (base !== 10) return (d.v < 0n ? '-' : '') + (at(d, 0) < 0n ? -at(d, 0) : at(d, 0)).toString(base).toUpperCase()
    const neg = d.v < 0n
    const digits = (neg ? -d.v : d.v).toString().padStart(d.s + 1, '0')
    const whole = digits.slice(0, digits.length - d.s)
    const frac = d.s ? `.${digits.slice(-d.s)}` : ''
    return (neg ? '-' : '') + (d.s && whole === '0' ? '' : whole) + frac
  }
  const run = (src: string) => {
    const t = src.match(/\d*\.\d+|[0-9A-F]+\.?|[a-z_]\w*|[<>=!]=|\+\+|--|&&|\|\||[-+*/%^()=<>!,{}]/g) ?? []
    if (t.join('') !== src.replace(/\s+/g, '')) throw new Error('syntax error')
    if (!t.length) return
    const quiet = /^[a-z_]\w*$/.test(t[0] ?? '') && t[1] === '='
    const number = (s: string): Dec => {
      const [w, f = ''] = s.split('.')
      const base = vars.ibase.v
      if (base !== 10n) return { v: [...w].reduce((n, c) => n * base + BigInt(parseInt(c, 16)), 0n), s: 0 }
      return { v: BigInt(w + f || '0'), s: f.length }
    }
    const divide = (a: Dec, b: Dec, s: number): Dec => {
      if (b.v === 0n) throw new Error('Runtime error: Divide by zero')
      return { v: (a.v * 10n ** BigInt(s + b.s)) / (b.v * 10n ** BigInt(a.s)), s }
    }
    const atom = (): Dec => {
      const a = t.shift()
      if (a === undefined) throw new Error('syntax error')
      if (a === '-') {
        const d = power()
        return { v: -d.v, s: d.s }
      }
      if (a === '(') {
        const v = compare()
        if (t.shift() !== ')') throw new Error('syntax error')
        return v
      }
      if (/^[a-z_]/.test(a)) {
        if (t[0] === '(') {
          t.shift()
          const x = compare()
          if (t.shift() !== ')') throw new Error('syntax error')
          if (a === 'length') return { v: BigInt(x.v.toString().replace('-', '').length), s: 0 }
          if (a === 'sqrt') {
            const s = Math.max(scale(), x.s)
            const n = at(x, 2 * s)
            if (n < 0n) throw new Error('Runtime error: Square root of a negative number')
            let r = BigInt(Math.floor(Math.sqrt(Number(n))))
            while (r * r > n) r--
            while ((r + 1n) * (r + 1n) <= n) r++
            return { v: r, s }
          }
          const f = ({ s: Math.sin, c: Math.cos, a: Math.atan, l: Math.log, e: Math.exp } as Record<string, (n: number) => number>)[a]
          if (!f) throw new Error(`Runtime error: Function ${a} not defined`)
          return number(f(Number(show(x))).toFixed(Math.min(15, scale())))
        }
        return vars[a] ?? { v: 0n, s: 0 }
      }
      if (!/^[\d.A-F]/.test(a)) throw new Error('syntax error')
      return number(a)
    }
    const power = (): Dec => {
      const a = atom()
      if (t[0] !== '^') return a
      t.shift()
      const e = at(power(), 0)
      if (e < 0n) return divide({ v: 1n, s: 0 }, { v: a.v ** -e, s: a.s * Number(-e) }, scale())
      const s = Math.min(a.s * Number(e), Math.max(scale(), a.s))
      return { v: at({ v: a.v ** e, s: a.s * Number(e) }, s), s }
    }
    const product = (): Dec => {
      let a = power()
      while (t[0] === '*' || t[0] === '/' || t[0] === '%') {
        const op = t.shift()
        const b = power()
        if (op === '*') {
          const s = Math.min(a.s + b.s, Math.max(scale(), a.s, b.s))
          a = { v: at({ v: a.v * b.v, s: a.s + b.s }, s), s }
        } else if (op === '/') a = divide(a, b, scale())
        else {
          const q = divide(a, b, scale())
          const s = Math.max(a.s, q.s + b.s)
          a = { v: at(a, s) - at({ v: q.v * b.v, s: q.s + b.s }, s), s }
        }
      }
      return a
    }
    const sum = (): Dec => {
      let a = product()
      while (t[0] === '+' || t[0] === '-') {
        const op = t.shift()
        const b = product()
        const s = Math.max(a.s, b.s)
        a = { v: op === '+' ? at(a, s) + at(b, s) : at(a, s) - at(b, s), s }
      }
      return a
    }
    const compare = (): Dec => {
      const a = sum()
      if (!/^([<>]=?|[=!]=)$/.test(t[0] ?? '')) return a
      const op = t.shift() as string
      const b = sum()
      const s = Math.max(a.s, b.s)
      const [x, y] = [at(a, s), at(b, s)]
      return { v: { '<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y, '==': x === y, '!=': x !== y }[op] ? 1n : 0n, s: 0 }
    }
    if (quiet) {
      const [name] = t.splice(0, 2)
      vars[name] = compare()
    } else {
      const v = compare()
      ctx.out(show(v) + '\n')
      vars.last = v
    }
    if (t.length) throw new Error('syntax error')
  }
  for (const i of readInputs(ctx, ctx.args.filter((a) => !a.startsWith('-')))) {
    for (const part of i.text.replace(/#.*$|\/\*[^]*?\*\//gm, '').split(/[\n;]/)) {
      if (/^\s*(quit|halt)\s*$/.test(part)) return 0
      try {
        run(part)
      } catch (e) {
        ctx.err(`(standard_in) 1: ${(e as Error).message}\n`)
      }
    }
  }
  return 0
}

/* ------------------------------ od, join ------------------------------ */

const od: CommandFn = (ctx) => {
  const args = ctx.args.join(' ')
  const files = ctx.args.filter((a, i) => !a.startsWith('-') && !/^-(t|A|N|j|w)$/.test(ctx.args[i - 1] ?? ''))
  const limit = Number(/-N\s*(\d+)/.exec(args)?.[1] ?? Infinity)
  const skip = Number(/-j\s*(\d+)/.exec(args)?.[1] ?? 0)
  const bytes = readInputs(ctx, files).flatMap((i) => Array.from(new TextEncoder().encode(i.text))).slice(skip, skip + limit)
  const how = /-c\b|-t\s*c/.test(args) ? 'c' : /-t\s*x1|-tx1/.test(args) ? 'x1' : /-t\s*u1|-tu1/.test(args) ? 'u1' : /-t\s*d1/.test(args) ? 'u1' : /-x\b/.test(args) ? 'x2' : 'o2'
  const radix = /-A\s*(\w)/.exec(args)?.[1] ?? 'o'
  const offset = (n: number) => (radix === 'n' ? '' : radix === 'x' ? n.toString(16).padStart(6, '0') : radix === 'd' ? String(n).padStart(7, '0') : n.toString(8).padStart(7, '0'))
  const names: Record<number, string> = { 0: '\\0', 7: '\\a', 8: '\\b', 9: '\\t', 10: '\\n', 11: '\\v', 12: '\\f', 13: '\\r' }
  let out = ''
  for (let i = 0; i < bytes.length; i += 16) {
    const row = bytes.slice(i, i + 16)
    let cells: string[]
    if (how === 'c') cells = row.map((b) => ` ${(names[b] ?? (b >= 32 && b < 127 ? String.fromCharCode(b) : b.toString(8).padStart(3, '0'))).padStart(3)}`)
    else if (how === 'x1') cells = row.map((b) => ` ${b.toString(16).padStart(2, '0')}`)
    else if (how === 'u1') cells = row.map((b) => ` ${String(b).padStart(3)}`)
    else {
      cells = []
      for (let j = 0; j < row.length; j += 2) {
        const n = row[j] + (row[j + 1] ?? 0) * 256
        cells.push(` ${how === 'x2' ? n.toString(16).padStart(4, '0') : n.toString(8).padStart(6, '0')}`)
      }
    }
    out += `${offset(skip + i)}${cells.join('')}\n`
  }
  ctx.out(out + (radix === 'n' ? '' : `${offset(skip + bytes.length)}\n`))
  return 0
}

const join: CommandFn = (ctx) => {
  let sep: string | null = null
  let [one, two] = [1, 1]
  const files: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (a === '-t') sep = ctx.args[++i] ?? ' '
    else if (/^-t./.test(a)) sep = a.slice(2)
    else if (a === '-1') one = Number(ctx.args[++i])
    else if (a === '-2') two = Number(ctx.args[++i])
    else if (a === '-j') one = two = Number(ctx.args[++i])
    else files.push(a)
  }
  const [a, b] = readInputs(ctx, files)
  if (files.length !== 2 || !a || !b) {
    if (files.length !== 2) ctx.err("join: missing operand\nTry 'join --help' for more information.\n")
    return 1
  }
  const rows = (text: string) => splitLines(text).map((l) => (sep === null ? l.trim().split(/\s+/) : l.split(sep)))
  const right = rows(b.text)
  const out: string[] = []
  for (const r of rows(a.text)) {
    for (const q of right.filter((x) => x[two - 1] === r[one - 1])) out.push([r[one - 1], ...r.filter((_, i) => i !== one - 1), ...q.filter((_, i) => i !== two - 1)].join(sep ?? ' '))
  }
  ctx.out(joinLines(out))
  return 0
}

/* ------------------------------ logins, cron, watch ------------------------------ */

const rootText = (ctx: CmdContext, path: string): string | null => {
  const n = ctx.session.vfs.as('root', '/root').lookup(path)
  return n?.kind === 'file' ? n.content : null
}

/** `last`, `who` and `w` print what the lab keeps in /var/log/wtmp and /run/utmp, or just the learner. */
const logins: CommandFn = (ctx) => {
  const { user } = ctx.session
  const now = new Date()
  const started = new Date(now.getTime() - 41 * 60_000)
  if (ctx.name === 'last' || ctx.name === 'lastb') {
    const text = rootText(ctx, ctx.name === 'last' ? '/var/log/wtmp' : '/var/log/btmp')
    const lines = splitLines(text ?? `${user.padEnd(8)} pts/0        ${ctx.net.gateway.padEnd(16)} ${formatDate(started, '%a %b %e %H:%M')}   still logged in\n`)
    const n = /-(?:n\s*)?(\d+)/.exec(ctx.args.join(' '))?.[1]
    const who = ctx.args.filter((a, i) => !a.startsWith('-') && ctx.args[i - 1] !== '-n')
    const rows = lines.filter((l) => !who.length || who.some((w) => l.split(/\s+/).slice(0, 2).includes(w)))
    ctx.out(joinLines(n ? rows.slice(0, Number(n)) : rows) + (n ? '' : `\n${ctx.name === 'last' ? 'wtmp' : 'btmp'} begins ${formatDate(new Date(now.getTime() - 23 * 86_400_000), '%a %b %e %H:%M:%S %Y')}\n`))
    return 0
  }
  const utmp = rootText(ctx, '/run/utmp') ?? `${user.padEnd(8)} pts/0        ${formatDate(started, '%Y-%m-%d %H:%M')} (${ctx.net.gateway})\n`
  if (ctx.name === 'who') {
    ctx.out(utmp)
    return 0
  }
  const rows = splitLines(utmp).map((l) => /^(\S+)\s+(\S+)\s+\S+\s+(\S+)(?:\s+\((.*)\))?/.exec(l)).filter((m) => m !== null)
  ctx.out(` ${formatDate(now, '%H:%M:%S')} up 2 days,  3:14,  ${rows.length} user${rows.length === 1 ? '' : 's'},  load average: 0.08, 0.03, 0.01\nUSER     TTY      FROM             LOGIN@   IDLE   JCPU   PCPU WHAT\n${rows.map((m) => `${m[1].padEnd(8)} ${m[2].padEnd(8)} ${(m[4] ?? '-').padEnd(16)} ${m[3].padEnd(8)} 0.00s  0.04s  0.00s -bash\n`).join('')}`)
  return 0
}

const crontab: CommandFn = (ctx) => {
  const u = ctx.args.indexOf('-u')
  const user = u >= 0 ? (ctx.args[u + 1] ?? '') : ctx.session.user
  if (u >= 0 && ctx.session.uid !== 0 && user !== ctx.session.user) {
    ctx.err('must be privileged to use -u\n')
    return 1
  }
  const rest = ctx.args.filter((_, i) => u < 0 || (i !== u && i !== u + 1))
  const path = `/var/spool/cron/crontabs/${user}`
  const text = rootText(ctx, path)
  if (rest.includes('-e')) {
    ctx.err("crontab: full-screen editors aren't simulated here. Write the lines into a file and load it with: crontab file\n")
    return 1
  }
  if (rest.includes('-l') || rest.includes('-r')) {
    if (text === null) {
      ctx.err(`no crontab for ${user}\n`)
      return 1
    }
    if (rest.includes('-l')) ctx.out(text)
    else ctx.session.vfs.as('root', '/root').remove(path, false)
    return 0
  }
  const [input] = readInputs(ctx, rest)
  if (!input) return 1
  const bad = splitLines(input.text).findIndex((l) => l.trim() && !/^\s*(#|\w+\s*=|@(reboot|hourly|daily|weekly|monthly|yearly|annually|midnight)\s+\S|(?:[\d*,/-]+|\w{3})\s+[\d*,/-]+\s+[\d*,/-]+\s+[\w*,/-]+\s+[\w*,/-]+\s+\S)/.test(l))
  if (bad >= 0) {
    ctx.err(`"${input.name}":${bad + 1}: bad minute\nerrors in crontab file, can't install.\n`)
    return 1
  }
  ctx.session.vfs.force(path, input.text, '-rw-------', user)
  return 0
}

const watch: CommandFn = (ctx) => {
  const args = [...ctx.args]
  while (args[0]?.startsWith('-')) if (/^-n$/.test(args.shift() as string)) args.shift()
  if (!args.length) {
    ctx.err('Usage: watch [options] command\n')
    return 1
  }
  ctx.out(`Every 2.0s: ${args.join(' ')}    ${ctx.session.hostname}: ${formatDate(new Date(), '%a %b %e %H:%M:%S %Y')}\n\n`)
  const code = ctx.shell.runLine(args.join(' '), ctx.session, (t) => ctx.out(t))
  ctx.err('\n(simulator) watch ran the command once.\n')
  return code
}

export const ADMIN_COMMANDS: Record<string, CommandFn> = {
  sort,
  date,
  du,
  tar,
  gzip,
  gunzip: gzip,
  zcat,
  zgrep,
  zip,
  unzip,
  dig,
  host,
  nslookup,
  traceroute,
  tracepath: traceroute,
  expr,
  bc,
  od,
  join,
  last: logins,
  lastb: logins,
  who: logins,
  w: logins,
  crontab,
  watch,
}
