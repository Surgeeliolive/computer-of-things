// Filesystem and text-processing commands for the simulated terminal.
import { md5, sha1, sha256, toHex } from '../python/hash'
import { color } from './ansi'
import { parseFlags, usageError, type CmdContext, type CommandFn } from './context'
import { parseDate } from './dates'
import { VfsError, globToRegExp, modeBits, modeString, sizeOf, type VNode } from './vfs'

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const utf8 = new TextEncoder()

export function absPath(ctx: CmdContext, p: string): string {
  return ctx.session.vfs.resolve(p, ctx.session.cwd)
}

export function errMessage(e: unknown): string {
  return e instanceof VfsError ? e.message : String(e)
}

function flagsOrUsage(ctx: CmdContext, spec: Parameters<typeof parseFlags>[1], args = ctx.args) {
  const parsed = parseFlags(args, spec)
  if ('error' in parsed) {
    usageError(ctx, parsed.error)
    return null
  }
  return parsed
}

/** Text inputs for filters: named files (or "-") or stdin. Errors are printed; null entries are skipped. */
export function readInputs(ctx: CmdContext, files: string[]): { name: string; text: string }[] {
  if (!files.length) return [{ name: '-', text: ctx.stdin ?? '' }]
  const out: { name: string; text: string }[] = []
  for (const f of files) {
    if (f === '-') {
      out.push({ name: '-', text: ctx.stdin ?? '' })
      continue
    }
    try {
      out.push({ name: f, text: ctx.session.vfs.readFile(absPath(ctx, f)) })
    } catch (e) {
      ctx.err(`${ctx.name}: ${f}: ${errMessage(e)}\n`)
    }
  }
  return out
}

/** Splits text into lines, dropping the empty string after a final newline. */
export function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

export const joinLines = (lines: string[]) => (lines.length ? lines.join('\n') + '\n' : '')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const two = (n: number) => String(n).padStart(2, '0')

function lsDate(ms: number): string {
  const d = new Date(ms)
  const month = MONTHS[d.getUTCMonth()]
  const day = String(d.getUTCDate()).padStart(2, ' ')
  const recent = Math.abs(Date.now() - ms) < 182 * 86_400_000
  return recent ? `${month} ${day} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : `${month} ${day}  ${d.getUTCFullYear()}`
}

export function dateString(d = new Date()): string {
  return `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, ' ')} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} UTC ${d.getUTCFullYear()}`
}

function humanSize(n: number): string {
  if (n < 1024) return String(n)
  const units = ['K', 'M', 'G', 'T']
  let v = n
  let u = -1
  do {
    v /= 1024
    u++
  } while (v >= 1024 && u < units.length - 1)
  return v < 10 ? `${Math.ceil(v * 10) / 10}${units[u]}`.replace(/^(\d+)([KMGT])$/, '$1.0$2') : `${Math.ceil(v)}${units[u]}`
}

const isExec = (node: VNode) => node.kind === 'file' && /[xs]/.test(node.mode[3])

function paint(ctx: CmdContext, name: string, node: VNode): string {
  if (!ctx.isTTY) return name
  if (node.kind === 'dir') return color.boldBlue(name)
  if (isExec(node)) return color.boldGreen(name)
  return name
}

const classify = (node: VNode) => (node.kind === 'dir' ? '/' : isExec(node) ? '*' : '')

/** Lays names out in columns (filled top-to-bottom, like ls). `widths` are visible lengths. */
export function columns(items: { plain: string; shown: string }[], width: number): string {
  if (!items.length) return ''
  for (let cols = Math.min(items.length, Math.max(1, Math.floor(width / 3))); cols >= 1; cols--) {
    const rows = Math.ceil(items.length / cols)
    const colWidths: number[] = []
    for (let c = 0; c < cols; c++) {
      let w = 0
      for (let r = 0; r < rows; r++) {
        const item = items[c * rows + r]
        if (item) w = Math.max(w, item.plain.length)
      }
      colWidths.push(w)
    }
    const used = colWidths.filter((w) => w > 0)
    const total = used.reduce((a, b) => a + b, 0) + 2 * (used.length - 1)
    if (total > width && cols > 1) continue
    const lines: string[] = []
    for (let r = 0; r < rows; r++) {
      let line = ''
      for (let c = 0; c < cols; c++) {
        const item = items[c * rows + r]
        if (!item) continue
        const next = items[(c + 1) * rows + r]
        line += item.shown + (next ? ' '.repeat(colWidths[c] - item.plain.length + 2) : '')
      }
      lines.push(line)
    }
    return lines.join('\n') + '\n'
  }
  return items.map((i) => i.shown).join('\n') + '\n'
}

const sortKey = (name: string) => name.replace(/^\.+/, '').toLowerCase()
function byName(a: string, b: string): number {
  if (a === '.' || a === '..' || b === '.' || b === '..') return a === b ? 0 : a === '.' ? -1 : b === '.' ? 1 : a === '..' ? -1 : 1
  const ka = sortKey(a)
  const kb = sortKey(b)
  return ka < kb ? -1 : ka > kb ? 1 : a < b ? -1 : a > b ? 1 : 0
}

/* ------------------------------------------------------------------ */
/* ls                                                                  */
/* ------------------------------------------------------------------ */

interface Entry {
  name: string
  node: VNode
}

const ls: CommandFn = (ctx) => {
  const p = flagsOrUsage(
    ctx,
    {
      bool: 'laAhR1FdrtSi',
      long: { '--all': 'a', '--almost-all': 'A', '--human-readable': 'h', '--recursive': 'R', '--classify': 'F', '--directory': 'd', '--reverse': 'r' },
    },
    ctx.args.filter((a) => !a.startsWith('--color')),
  )
  if (!p) return 2
  const { flags, rest } = p
  const vfs = ctx.session.vfs
  const long = flags.has('l')
  let code = 0

  const order = (entries: Entry[]) => {
    entries.sort((a, b) => (flags.has('S') ? sizeOf(b.node) - sizeOf(a.node) : flags.has('t') ? b.node.mtime - a.node.mtime : 0) || byName(a.name, b.name))
    if (flags.has('r')) entries.reverse()
    return entries
  }

  const render = (entries: Entry[], withTotal: boolean): string => {
    if (!long) {
      const items = entries.map((e) => {
        const suffix = flags.has('F') ? classify(e.node) : ''
        return { plain: e.name + suffix, shown: paint(ctx, e.name, e.node) + suffix }
      })
      if (!ctx.isTTY || flags.has('1')) return items.map((i) => i.shown).join('\n') + (items.length ? '\n' : '')
      return columns(items, ctx.shell.columns)
    }
    const rows = entries.map((e) => {
      const n = e.node
      const links = n.kind === 'dir' ? 2 + [...n.children.values()].filter((c) => c.kind === 'dir').length : 1
      const size = sizeOf(n)
      return {
        mode: n.mode,
        links: String(links),
        owner: n.owner,
        group: n.group,
        size: flags.has('h') ? humanSize(size) : String(size),
        date: lsDate(n.mtime),
        name: paint(ctx, e.name, n) + (flags.has('F') ? classify(n) : ''),
        blocks: n.kind === 'dir' ? 4 : Math.ceil(size / 4096) * 4,
      }
    })
    const w = (k: 'links' | 'owner' | 'group' | 'size') => Math.max(0, ...rows.map((r) => r[k].length))
    const [wl, wo, wg, ws] = [w('links'), w('owner'), w('group'), w('size')]
    const lines = rows.map(
      (r) => `${r.mode} ${r.links.padStart(wl)} ${r.owner.padEnd(wo)} ${r.group.padEnd(wg)} ${r.size.padStart(ws)} ${r.date} ${r.name}`,
    )
    const total = rows.reduce((a, r) => a + r.blocks, 0)
    return (withTotal ? `total ${flags.has('h') ? humanSize(total * 1024) : total}\n` : '') + (lines.length ? lines.join('\n') + '\n' : '')
  }

  const listDir = (label: string, abs: string): { text: string; subdirs: [string, string][] } | null => {
    let children: VNode[]
    try {
      children = vfs.listDir(abs)
    } catch (e) {
      ctx.err(`ls: cannot open directory '${label}': ${errMessage(e)}\n`)
      code = 2
      return null
    }
    const entries: Entry[] = children.filter((c) => flags.has('a') || flags.has('A') || !c.name.startsWith('.')).map((c) => ({ name: c.name, node: c }))
    if (flags.has('a')) {
      entries.push({ name: '.', node: vfs.lookup(abs) as VNode })
      const parent = abs === '/' ? '/' : abs.slice(0, abs.lastIndexOf('/')) || '/'
      entries.push({ name: '..', node: vfs.lookup(parent) as VNode })
    }
    order(entries)
    const subdirs: [string, string][] = entries
      .filter((e) => e.node.kind === 'dir' && e.name !== '.' && e.name !== '..')
      .map((e) => [label === '/' ? `/${e.name}` : `${label}/${e.name}`, abs === '/' ? `/${e.name}` : `${abs}/${e.name}`])
    return { text: render(entries, true), subdirs }
  }

  const targets = rest.length ? rest : ['.']
  const files: Entry[] = []
  const dirs: [string, string][] = []
  for (const t of targets) {
    const abs = absPath(ctx, t)
    let node: VNode
    try {
      node = vfs.stat(abs)
    } catch (e) {
      ctx.err(`ls: cannot access '${t}': ${errMessage(e)}\n`)
      code = 2
      continue
    }
    if (node.kind === 'dir' && !flags.has('d')) dirs.push([t, abs])
    else files.push({ name: t, node })
  }
  const sections: string[] = []
  if (files.length) sections.push(render(order(files), false))
  const showHeaders = targets.length > 1 || flags.has('R') || files.length > 0
  const queue = dirs.sort((a, b) => byName(a[0], b[0]))
  while (queue.length) {
    const [label, abs] = queue.shift() as [string, string]
    const listing = listDir(label, abs)
    if (!listing) continue
    sections.push((showHeaders ? `${label}:\n` : '') + listing.text)
    if (flags.has('R')) queue.unshift(...listing.subdirs)
  }
  ctx.out(sections.join('\n'))
  return code
}

/* ------------------------------------------------------------------ */
/* Simple information commands                                         */
/* ------------------------------------------------------------------ */

const pwd: CommandFn = (ctx) => {
  ctx.out(ctx.session.cwd + '\n')
  return 0
}

const cd: CommandFn = (ctx) => {
  const s = ctx.session
  if (ctx.args.length > 1) {
    ctx.err('bash: cd: too many arguments\n')
    return 1
  }
  let target = ctx.args[0] ?? s.vfs.home
  if (target === '-') {
    target = s.oldPwd
    ctx.out(target + '\n')
  }
  const abs = absPath(ctx, target)
  let node: VNode
  try {
    node = s.vfs.stat(abs)
  } catch (e) {
    ctx.err(`bash: cd: ${ctx.args[0] ?? target}: ${errMessage(e)}\n`)
    return 1
  }
  if (node.kind !== 'dir') {
    ctx.err(`bash: cd: ${ctx.args[0]}: Not a directory\n`)
    return 1
  }
  if (!s.vfs.may(node, 'x') || (s.vfs.isDenied(abs) && s.vfs.may(node, 'r'))) {
    ctx.err(`bash: cd: ${ctx.args[0]}: Permission denied\n`)
    return 1
  }
  s.oldPwd = s.cwd
  s.cwd = abs
  s.env.OLDPWD = s.oldPwd
  s.env.PWD = abs
  return 0
}

const whoami: CommandFn = (ctx) => {
  ctx.out(ctx.session.user + '\n')
  return 0
}

const hostname: CommandFn = (ctx) => {
  ctx.out((ctx.args[0] === '-I' || ctx.args[0] === '-i' ? ctx.session.ip : ctx.session.hostname) + '\n')
  return 0
}

const uname: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'asnrvmpio', long: { '--all': 'a', '--kernel-name': 's', '--nodename': 'n', '--kernel-release': 'r', '--machine': 'm' } })
  if (!p) return 2
  const s = ctx.session
  const parts: Record<string, string> = {
    s: 'Linux',
    n: s.hostname,
    r: s.kernel,
    v: '#1 SMP PREEMPT_DYNAMIC',
    m: 'x86_64',
    o: 'GNU/Linux',
  }
  const f = p.flags
  if (f.has('a')) {
    ctx.out(`${parts.s} ${parts.n} ${parts.r} ${parts.v} ${parts.m} ${parts.m} ${parts.m} ${parts.o}\n`)
    return 0
  }
  const picked = ['s', 'n', 'r', 'v', 'm', 'o'].filter((k) => f.has(k))
  ctx.out((picked.length ? picked.map((k) => parts[k]) : [parts.s]).join(' ') + '\n')
  return 0
}

const uptime: CommandFn = (ctx) => {
  const d = new Date()
  ctx.out(` ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} up 3 days,  4:12,  1 user,  load average: 0.08, 0.03, 0.01\n`)
  return 0
}

const free: CommandFn = (ctx) => {
  const human = ctx.args.includes('-h') || ctx.args.includes('--human')
  ctx.out(
    human
      ? '               total        used        free      shared  buff/cache   available\nMem:           7.7Gi       2.1Gi       3.9Gi       156Mi       1.9Gi       5.3Gi\nSwap:          2.0Gi          0B       2.0Gi\n'
      : '               total        used        free      shared  buff/cache   available\nMem:         8039976     2201384     4089472      159744     2003320     5560112\nSwap:        2097148           0     2097148\n',
  )
  return 0
}

const df: CommandFn = (ctx) => {
  const human = ctx.args.includes('-h')
  ctx.out(
    human
      ? 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1        40G   12G   26G  32% /\ntmpfs           3.9G     0  3.9G   0% /dev/shm\n/dev/sda15      105M  6.1M   99M   6% /boot/efi\n'
      : 'Filesystem     1K-blocks     Used Available Use% Mounted on\n/dev/sda1       41152736 12485120  26564180  32% /\ntmpfs            4019988        0   4019988   0% /dev/shm\n/dev/sda15        106858     6186    100673   6% /boot/efi\n',
  )
  return 0
}

const lscpu: CommandFn = (ctx) => {
  ctx.out(
    [
      'Architecture:             x86_64',
      '  CPU op-mode(s):         32-bit, 64-bit',
      '  Address sizes:          46 bits physical, 48 bits virtual',
      '  Byte Order:             Little Endian',
      'CPU(s):                   4',
      '  On-line CPU(s) list:    0-3',
      'Vendor ID:                GenuineIntel',
      '  Model name:             Intel(R) Xeon(R) CPU (simulated) @ 2.60GHz',
      '    Thread(s) per core:   2',
      '    Core(s) per socket:   2',
      '    Socket(s):            1',
      'Caches (sum of all):',
      '  L1d:                    64 KiB (2 instances)',
      '  L1i:                    64 KiB (2 instances)',
      '  L2:                     2 MiB (2 instances)',
      '  L3:                     32 MiB (1 instance)',
      '',
    ].join('\n'),
  )
  return 0
}

const nproc: CommandFn = (ctx) => {
  ctx.out('4\n')
  return 0
}

const ps: CommandFn = (ctx) => {
  const aux = ctx.args.some((a) => /a|x|e/.test(a))
  if (aux) {
    ctx.out(
      [
        'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND',
        'root           1  0.0  0.1 167752 11904 ?        Ss   09:12   0:02 /sbin/init',
        'root         412  0.0  0.0  15420  9012 ?        Ss   09:12   0:00 sshd: /usr/sbin/sshd -D',
        'syslog       501  0.0  0.0 222404  5888 ?        Ssl  09:12   0:00 /usr/sbin/rsyslogd -n',
        `${ctx.session.user.padEnd(8)}    1337  0.0  0.0   8788  5444 pts/0    Ss   09:14   0:00 -bash`,
        `${ctx.session.user.padEnd(8)}    1402  0.0  0.0  10072  3412 pts/0    R+   09:20   0:00 ps ${ctx.args.join(' ')}`,
        '',
      ].join('\n'),
    )
    return 0
  }
  ctx.out('    PID TTY          TIME CMD\n   1337 pts/0    00:00:00 bash\n   1402 pts/0    00:00:00 ps\n')
  return 0
}

const history: CommandFn = (ctx) => {
  const list = ctx.shell.history
  if (ctx.args[0] === '-c') {
    list.length = 0
    return 0
  }
  const n = ctx.args[0] && /^\d+$/.test(ctx.args[0]) ? Number(ctx.args[0]) : list.length
  const start = Math.max(0, list.length - n)
  ctx.out(list.slice(start).map((cmd, i) => `${String(start + i + 1).padStart(5)}  ${cmd}`).join('\n') + (list.length ? '\n' : ''))
  return 0
}

const env: CommandFn = (ctx) => {
  const e = ctx.session.env
  if (ctx.name === 'printenv' && ctx.args.length) {
    const missing = ctx.args.filter((k) => e[k] === undefined)
    ctx.out(ctx.args.filter((k) => e[k] !== undefined).map((k) => e[k] + '\n').join(''))
    return missing.length ? 1 : 0
  }
  const args = [...ctx.args]
  const extra: [string, string][] = []
  while (/^[A-Za-z_]\w*=/.test(args[0] ?? '')) {
    const a = args.shift() as string
    extra.push([a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)])
  }
  if (args.length) {
    const s = { ...ctx.session, env: { ...e, ...Object.fromEntries(extra) }, exports: new Set([...ctx.session.exports, ...extra.map(([k]) => k)]) }
    return ctx.shell.runArgs(args[0], args.slice(1), ctx, s)
  }
  ctx.out(joinLines([...exported(ctx), ...extra].map(([k, v]) => `${k}=${v}`)))
  return 0
}

/** The variables that programs started from here get to see. */
const exported = (ctx: CmdContext): [string, string][] => [...ctx.session.exports].filter((k) => ctx.session.env[k] !== undefined).map((k) => [k, ctx.session.env[k]])

const exportCmd: CommandFn = (ctx) => {
  if (!ctx.args.length || ctx.args[0] === '-p') {
    ctx.out(joinLines(exported(ctx).map(([k, v]) => `declare -x ${k}="${v}"`)))
    return 0
  }
  for (const a of ctx.args) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/s.exec(a)
    if (!m) {
      ctx.err(`bash: export: \`${a}': not a valid identifier\n`)
      return 1
    }
    if (m[2] !== undefined) ctx.session.env[m[1]] = m[2]
    ctx.session.exports.add(m[1])
  }
  return 0
}

const unset: CommandFn = (ctx) => {
  const { env, exports, functions } = ctx.session
  for (const a of ctx.args) {
    if (a === '-f' || a === '-v') continue
    if (ctx.args[0] !== '-v') delete functions[a]
    delete env[a]
    exports.delete(a)
    for (const k of Object.keys(env)) if (k.startsWith(`${a}[`)) delete env[k]
  }
  return 0
}

const alias: CommandFn = (ctx) => {
  ctx.out(Object.entries(ctx.shell.aliases).map(([k, v]) => `alias ${k}='${v}'`).join('\n') + '\n')
  return 0
}

const trueCmd: CommandFn = () => 0
const falseCmd: CommandFn = () => 1

const sleep: CommandFn = (ctx) => {
  const n = Number((ctx.args[0] ?? '').replace(/s$/, ''))
  if (!ctx.args[0] || !Number.isFinite(n) || n < 0) {
    ctx.err(`sleep: ${ctx.args[0] ? `invalid time interval '${ctx.args[0]}'` : 'missing operand'}\nTry 'sleep --help' for more information.\n`)
    return 1
  }
  ctx.out('', Math.min(n, 5) * 1000)
  return 0
}

const which: CommandFn = (ctx) => {
  let code = 0
  const builtins = new Set(['cd', 'export', 'unset', 'alias', 'history', 'exit', 'logout', 'pwd', 'echo', 'type', 'help', 'true', 'false'])
  for (const name of ctx.args.filter((a) => !a.startsWith('-'))) {
    if (ctx.shell.isCommand(name) && (!builtins.has(name) || ['pwd', 'echo', 'true', 'false'].includes(name))) ctx.out(`/usr/bin/${name}\n`)
    else code = 1
  }
  return code
}

/* ------------------------------------------------------------------ */
/* echo / printf                                                       */
/* ------------------------------------------------------------------ */

function unescape(s: string): string {
  return s.replace(/\\(0[0-7]{0,3}|x[0-9a-fA-F]{1,2}|[\\abefnrtv])/g, (_, e: string) => {
    if (e[0] === '0') return String.fromCharCode(parseInt(e.slice(1) || '0', 8))
    if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16))
    return ({ '\\': '\\', a: '\x07', b: '\b', e: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' } as Record<string, string>)[e]
  })
}

const echo: CommandFn = (ctx) => {
  const args = [...ctx.args]
  let newline = true
  let escapes = false
  while (args.length && /^-[neE]+$/.test(args[0])) {
    const f = args.shift() as string
    if (f.includes('n')) newline = false
    if (f.includes('e')) escapes = true
    if (f.includes('E')) escapes = false
  }
  const text = args.join(' ')
  ctx.out((escapes ? unescape(text) : text) + (newline ? '\n' : ''))
  return 0
}

const printf: CommandFn = (ctx) => {
  if (!ctx.args.length) {
    ctx.err('printf: usage: printf [-v var] format [arguments]\n')
    return 2
  }
  const [format, ...args] = ctx.args
  let out = ''
  let i = 0
  do {
    let consumed = false
    out += unescape(format).replace(/%([-+ 0#]*)(\d*)(?:\.(\d+))?([sdifxXoc%])/g, (_m, flags: string, width: string, prec: string | undefined, conv: string) => {
      if (conv === '%') return '%'
      consumed = true
      const raw = args[i++] ?? ''
      let s: string
      switch (conv) {
        case 'd':
        case 'i':
          s = String(Math.trunc(Number(raw) || 0))
          break
        case 'f':
          s = (Number(raw) || 0).toFixed(prec === undefined ? 6 : Number(prec))
          break
        case 'x':
          s = (Math.trunc(Number(raw)) || 0).toString(16)
          break
        case 'X':
          s = (Math.trunc(Number(raw)) || 0).toString(16).toUpperCase()
          break
        case 'o':
          s = (Math.trunc(Number(raw)) || 0).toString(8)
          break
        case 'c':
          s = raw.slice(0, 1)
          break
        default:
          s = prec === undefined ? raw : raw.slice(0, Number(prec))
      }
      const w = Number(width || 0)
      if (s.length < w) s = flags.includes('-') ? s.padEnd(w) : s.padStart(w, flags.includes('0') && conv !== 's' ? '0' : ' ')
      return s
    })
    if (!consumed) break
  } while (i < args.length)
  ctx.out(out)
  return 0
}

/* ------------------------------------------------------------------ */
/* cat / head / tail / wc                                              */
/* ------------------------------------------------------------------ */

export const cat: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'nbsAETv', long: { '--number': 'n', '--number-nonblank': 'b', '--squeeze-blank': 's', '--show-ends': 'E' } })
  if (!p) return 2
  const inputs = readInputs(ctx, p.rest)
  let text = inputs.map((i) => i.text).join('')
  if (p.flags.has('n') || p.flags.has('b') || p.flags.has('E')) {
    let n = 0
    const trailing = text.endsWith('\n')
    text = splitLines(text)
      .map((line) => {
        const shown = p.flags.has('E') ? line + '$' : line
        if (p.flags.has('b') && line === '') return shown
        if (p.flags.has('n') || p.flags.has('b')) return `${String(++n).padStart(6)}\t${shown}`
        return shown
      })
      .join('\n')
    if (trailing) text += '\n'
  }
  ctx.out(text)
  return inputs.length === Math.max(1, p.rest.length) ? 0 : 1
}

function headTail(ctx: CmdContext, head: boolean): number {
  const args = ctx.args.flatMap((a, i) => (/^-\d+$/.test(a) && !/^(-[nc]|--lines|--bytes)$/.test(ctx.args[i - 1] ?? '') ? ['-n', a.slice(1)] : [a]))
  const p = flagsOrUsage(ctx, { bool: 'qvf', value: 'nc', long: { '--lines': 'n', '--bytes': 'c', '--quiet': 'q', '--verbose': 'v' } }, args)
  if (!p) return 2
  const spec = p.values.get('n') ?? '10'
  const fromStart = !head && spec.startsWith('+')
  const count = Number(spec.replace(/^[+-]/, ''))
  const negative = spec.startsWith('-')
  if (!Number.isInteger(count)) {
    ctx.err(`${ctx.name}: invalid number of lines: '${spec}'\n`)
    return 1
  }
  const inputs = readInputs(ctx, p.rest)
  const parts: string[] = []
  for (const input of inputs) {
    let body: string
    if (p.values.has('c')) {
      const bytes = Number(p.values.get('c'))
      body = head ? input.text.slice(0, bytes) : /^\+/.test(p.values.get('c') ?? '') ? input.text.slice(bytes - 1) : input.text.slice(-Math.abs(bytes))
    } else {
      const lines = splitLines(input.text)
      let picked: string[]
      if (head) picked = negative ? lines.slice(0, Math.max(0, lines.length - count)) : lines.slice(0, count)
      else picked = fromStart ? lines.slice(Math.max(0, count - 1)) : count === 0 ? [] : lines.slice(-count)
      body = joinLines(picked)
    }
    const header = (inputs.length > 1 && !p.flags.has('q')) || p.flags.has('v') ? `==> ${input.name === '-' ? 'standard input' : input.name} <==\n` : ''
    parts.push(header + body)
  }
  ctx.out(parts.join('\n'))
  return inputs.length === Math.max(1, p.rest.length) ? 0 : 1
}

const head: CommandFn = (ctx) => headTail(ctx, true)
const tail: CommandFn = (ctx) => headTail(ctx, false)

const wc: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'lwcmL', long: { '--lines': 'l', '--words': 'w', '--bytes': 'c', '--chars': 'm' } })
  if (!p) return 2
  const picked = ['l', 'w', 'm', 'c'].filter((k) => p.flags.has(k))
  const keys = picked.length ? picked : ['l', 'w', 'c']
  const inputs = readInputs(ctx, p.rest)
  const rows = inputs.map((i) => {
    const counts: Record<string, number> = {
      l: (i.text.match(/\n/g) ?? []).length,
      w: i.text.split(/\s+/).filter(Boolean).length,
      c: utf8.encode(i.text).length,
      m: [...i.text].length,
    }
    return { name: i.name === '-' ? '' : i.name, values: keys.map((k) => counts[k]) }
  })
  if (rows.length > 1) rows.push({ name: 'total', values: keys.map((_, j) => rows.reduce((a, r) => a + r.values[j], 0)) })
  const single = keys.length === 1 && rows.length === 1
  const width = single ? 0 : p.rest.length === 0 ? 7 : Math.max(...rows.flatMap((r) => r.values.map((v) => String(v).length)))
  ctx.out(rows.map((r) => (r.values.map((v) => String(v).padStart(width)).join(' ') + (r.name ? ` ${r.name}` : '')) + '\n').join(''))
  return inputs.length === Math.max(1, p.rest.length) ? 0 : 1
}

/* ------------------------------------------------------------------ */
/* grep                                                                */
/* ------------------------------------------------------------------ */

const POSIX_CLASSES: Record<string, string> = {
  alpha: 'a-zA-Z',
  digit: '0-9',
  alnum: 'a-zA-Z0-9',
  upper: 'A-Z',
  lower: 'a-z',
  space: '\\s',
  blank: ' \\t',
  punct: '!-\\/:-@\\[-`{-~',
  xdigit: '0-9A-Fa-f',
  word: '\\w',
}

/** Copies a bracket expression starting at p[i] === '[' and returns [jsText, nextIndex]. */
function bracket(p: string, i: number): [string, number] {
  let j = i + 1
  let out = '['
  if (p[j] === '^') {
    out += '^'
    j++
  }
  if (p[j] === ']') {
    out += '\\]'
    j++
  }
  while (j < p.length && p[j] !== ']') {
    const cls = /^\[:(\w+):\]/.exec(p.slice(j))
    if (cls && POSIX_CLASSES[cls[1]]) {
      out += POSIX_CLASSES[cls[1]]
      j += cls[0].length
      continue
    }
    if (p[j] === '\\') out += '\\\\'
    else out += p[j]
    j++
  }
  if (j >= p.length) throw new Error('Unmatched [, [^, [:, [., or [=')
  return [out + ']', j + 1]
}

/** Converts a POSIX basic (BRE) or extended (ERE) regex into a JavaScript regex source. */
export function posixToJs(p: string, extended: boolean): string {
  let out = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '\\' && i + 1 < p.length) {
      const n = p[++i]
      if (n === '<' || n === '>') out += '\\b'
      else if (!extended && '(){}|+?'.includes(n)) out += n
      else out += '\\' + n
      continue
    }
    if (c === '[') {
      const [text, next] = bracket(p, i)
      out += text
      i = next - 1
      continue
    }
    if (!extended && '(){}|+?'.includes(c)) {
      out += '\\' + c
      continue
    }
    if (extended && c === '{' && !/^\{\d+(,\d*)?\}/.test(p.slice(i))) {
      out += '\\{'
      continue
    }
    if (extended && c === '}' && !/\{\d+(,\d*)?$/.test(p.slice(0, i))) {
      out += '\\}'
      continue
    }
    out += c
  }
  return out
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const grep: CommandFn = (ctx) => {
  const patterns: string[] = []
  const own = ctx.args.filter((a) => !/^--(color|include|exclude|exclude-dir)\b/.test(a)).map((a) => (/^-\d+$/.test(a) ? `-C${a.slice(1)}` : a))
  for (let i = own.length - 1; i >= 0; i--) if (own[i] === '-e' && own[i + 1] !== undefined) patterns.unshift(...own.splice(i, 2).slice(1))
  const only = (kind: string) => ctx.args.filter((a) => a.startsWith(`--${kind}=`)).map((a) => globToRegExp(a.slice(kind.length + 3)))
  const [include, exclude] = [only('include'), only('exclude')]
  const p = flagsOrUsage(ctx, {
    bool: 'invcrRlLowEFPHhqsxa',
    value: 'eABCmf',
    long: {
      '--ignore-case': 'i',
      '--line-number': 'n',
      '--invert-match': 'v',
      '--count': 'c',
      '--recursive': 'r',
      '--files-with-matches': 'l',
      '--only-matching': 'o',
      '--word-regexp': 'w',
      '--extended-regexp': 'E',
      '--fixed-strings': 'F',
      '--quiet': 'q',
      '--silent': 'q',
      '--no-messages': 's',
      '--with-filename': 'H',
      '--no-filename': 'h',
      '--regexp': 'e',
      '--perl-regexp': 'P',
      '--after-context': 'A',
      '--before-context': 'B',
      '--context': 'C',
      '--max-count': 'm',
      '--file': 'f',
    },
  }, own)
  if (!p) return 2
  const f = p.flags
  const rest = [...p.rest]
  if (p.values.has('e')) patterns.push(p.values.get('e') as string)
  if (p.values.has('f')) {
    const list = readInputs(ctx, [p.values.get('f') as string])
    if (!list.length) return 2
    patterns.push(...splitLines(list[0].text))
  }
  if (!patterns.length && rest.length && !p.values.has('f')) patterns.push(rest.shift() as string)
  if (!patterns.length) {
    ctx.err("Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n")
    return 2
  }
  let re: RegExp
  try {
    let source = patterns.map((x) => (f.has('F') ? escapeRegExp(x) : f.has('P') ? x.replace(/^\(\?i\)/, '').replace(/^([^]*?)\\K/, '(?<=$1)') : posixToJs(x, f.has('E')))).join('|')
    if (f.has('w')) source = `(?<![\\w])(?:${source})(?![\\w])`
    if (f.has('x')) source = `^(?:${source})$`
    re = new RegExp(source, f.has('i') || (f.has('P') && /^\(\?i\)/.test(patterns[0])) ? 'gi' : 'g')
  } catch (e) {
    ctx.err(`grep: ${e instanceof Error && /Unmatched/.test(e.message) ? e.message : 'Invalid regular expression'}\n`)
    return 2
  }
  const recursive = f.has('r') || f.has('R')
  const vfs = ctx.session.vfs
  let errors = false
  const fail = (msg: string) => {
    errors = true
    if (!f.has('s')) ctx.err(`grep: ${msg}\n`)
  }

  // Collect inputs.
  const inputs: { name: string; text: string }[] = []
  const targets = rest.length ? rest : recursive ? ['.'] : []
  if (!targets.length) inputs.push({ name: '(standard input)', text: ctx.stdin ?? '' })
  for (const t of targets) {
    if (t === '-') {
      inputs.push({ name: '(standard input)', text: ctx.stdin ?? '' })
      continue
    }
    const abs = absPath(ctx, t)
    let node: VNode
    try {
      node = vfs.stat(abs)
    } catch (e) {
      fail(`${t}: ${errMessage(e)}`)
      continue
    }
    if (node.kind === 'dir') {
      if (!recursive) {
        fail(`${t}: Is a directory`)
        continue
      }
      for (const { path, node: n } of vfs.walk(abs)) {
        const shown = t === '.' && !rest.length ? path.slice(abs === '/' ? 1 : abs.length + 1) : t.replace(/\/$/, '') + path.slice(abs.length)
        if (n.kind === 'dir') {
          if (vfs.isDenied(path)) fail(`${shown}: Permission denied`)
          continue
        }
        if ((include.length && !include.some((g) => g.test(n.name))) || exclude.some((g) => g.test(n.name))) continue
        try {
          inputs.push({ name: shown, text: vfs.readFile(path) })
        } catch (e) {
          fail(`${shown}: ${errMessage(e)}`)
        }
      }
      continue
    }
    try {
      inputs.push({ name: t, text: vfs.readFile(abs) })
    } catch (e) {
      fail(`${t}: ${errMessage(e)}`)
    }
  }

  const showName = f.has('H') || (!f.has('h') && (targets.length > 1 || recursive))
  const tty = ctx.isTTY
  const sep = tty ? color.cyan(':') : ':'
  const nameOf = (n: string) => (tty ? color.magenta(n) : n)
  const highlight = (line: string) => (tty && !f.has('v') ? line.replace(re, (m) => (m ? `\x1b[01;31m${m}\x1b[0m` : m)) : line)
  let matchedAny = false
  const out: string[] = []
  for (const input of inputs) {
    if (/^ELF (?!Header)/.test(input.text) || input.text.includes('\u0000')) {
      re.lastIndex = 0
      if (re.test(input.text)) {
        matchedAny = true
        out.push(`grep: ${input.name}: binary file matches`)
      }
      continue
    }
    let count = 0
    const lines = splitLines(input.text)
    const around = Number(p.values.get('C') ?? 0)
    const [before, after] = [Number(p.values.get('B') ?? around), Number(p.values.get('A') ?? around)]
    const most = Number(p.values.get('m') ?? Infinity)
    let shownTo = -1
    const context = (from: number, to: number) => {
      for (let k = Math.max(from, shownTo + 1); k <= to && k < lines.length; k++) {
        out.push((showName ? nameOf(input.name) + (tty ? color.cyan('-') : '-') : '') + (f.has('n') ? `${k + 1}-` : '') + lines[k])
        shownTo = k
      }
    }
    for (let i = 0; i < lines.length && count < most; i++) {
      re.lastIndex = 0
      const hit = re.test(lines[i]) !== f.has('v')
      if (!hit) continue
      count++
      matchedAny = true
      if (f.has('q')) return 0
      if (f.has('l')) break
      if (f.has('c')) continue
      const prefix = (showName ? nameOf(input.name) + sep : '') + (f.has('n') ? (tty ? color.green(String(i + 1)) : String(i + 1)) + sep : '')
      if (f.has('o') && !f.has('v')) {
        re.lastIndex = 0
        for (const m of lines[i].matchAll(re)) if (m[0]) out.push(prefix + (tty ? `\x1b[01;31m${m[0]}\x1b[0m` : m[0]))
      } else {
        if ((before || after) && out.length && i - before > shownTo + 1) out.push('--')
        context(i - before, i - 1)
        out.push(prefix + highlight(lines[i]))
        shownTo = i
        if (after) {
          let next = i + 1
          while (next < lines.length && next <= i + after && ((re.lastIndex = 0), re.test(lines[next]) === f.has('v'))) next++
          context(i + 1, next - 1)
        }
      }
    }
    if (f.has('l') && count) out.push(nameOf(input.name))
    if (f.has('L') && !count) out.push(nameOf(input.name))
    if (f.has('c')) out.push((showName ? nameOf(input.name) + sep : '') + count)
  }
  ctx.out(joinLines(out))
  if (errors && !(f.has('q') && matchedAny)) return 2
  return matchedAny ? 0 : 1
}

/* ------------------------------------------------------------------ */
/* find / tree / file                                                  */
/* ------------------------------------------------------------------ */

function globMatch(pattern: string, name: string, ignoreCase = false): boolean {
  const source = pattern
    .replace(/[.+^${}()|\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${source}$`, ignoreCase ? 'i' : '').test(name)
}

const find: CommandFn = (ctx) => {
  const args = [...ctx.args]
  const starts: string[] = []
  while (args.length && !args[0].startsWith('-') && args[0] !== '!' && args[0] !== '(') starts.push(args.shift() as string)
  if (!starts.length) starts.push('.')
  const tests: ((path: string, node: VNode, depth: number) => boolean)[] = []
  let maxDepth = Infinity
  let minDepth = 0
  let negateNext = false
  let remove = false
  const runs: { words: string[]; once: boolean }[] = []
  const add = (t: (path: string, node: VNode, depth: number) => boolean) => {
    const neg = negateNext
    negateNext = false
    tests.push(neg ? (a, b, c) => !t(a, b, c) : t)
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const v = args[i + 1]
    const need = () => {
      if (v === undefined) throw new Error(`missing argument to \`${a}'`)
      i++
      return v
    }
    try {
      switch (a) {
        case '!':
        case '-not':
          negateNext = true
          break
        case '-name': {
          const pat = need()
          add((path) => globMatch(pat, path.slice(path.lastIndexOf('/') + 1)))
          break
        }
        case '-iname': {
          const pat = need()
          add((path) => globMatch(pat, path.slice(path.lastIndexOf('/') + 1), true))
          break
        }
        case '-path':
        case '-wholename': {
          const pat = need()
          add((path) => globMatch(pat, path))
          break
        }
        case '-type': {
          const t = need()
          if (t !== 'f' && t !== 'd') throw new Error(`Unknown argument to -type: ${t}`)
          add((_p, node) => (t === 'f' ? node.kind === 'file' : node.kind === 'dir'))
          break
        }
        case '-maxdepth':
          maxDepth = Number(need())
          break
        case '-mindepth':
          minDepth = Number(need())
          break
        case '-empty':
          add((_p, node) => (node.kind === 'file' ? node.content === '' : node.children.size === 0))
          break
        case '-user': {
          const u = need()
          add((_p, node) => node.owner === u)
          break
        }
        case '-group': {
          const g = need()
          add((_p, node) => node.group === g)
          break
        }
        case '-readable':
        case '-writable':
        case '-executable':
          add((_p, node) => ctx.session.vfs.may(node, a === '-readable' ? 'r' : a === '-writable' ? 'w' : 'x'))
          break
        case '-perm': {
          const want = need()
          const plain = want.replace(/^[-/]/, '')
          let bits = /^[0-7]+$/.test(plain) ? parseInt(plain, 8) : 0
          if (!/^[0-7]+$/.test(plain)) {
            for (const part of plain.split(',')) {
              const m = /^([ugoa]*)[+=]([rwxst]+)$/.exec(part)
              if (!m) throw new Error(`invalid mode '${want}'`)
              for (const who of !m[1] || m[1].includes('a') ? 'ugo' : m[1]) {
                for (const c of m[2]) {
                  const at = 'ugo'.indexOf(who)
                  if (c === 't') bits |= 0o1000
                  else if (c === 's') bits |= who === 'u' ? 0o4000 : who === 'g' ? 0o2000 : 0
                  else bits |= { r: 4, w: 2, x: 1 }[c as 'r']! << (3 * (2 - at))
                }
              }
            }
          }
          add((_p, node) => {
            const have = modeBits(node.mode)
            return want[0] === '-' ? (have & bits) === bits : want[0] === '/' ? (have & bits) !== 0 : have === bits
          })
          break
        }
        case '-size': {
          const m = /^([-+]?)(\d+)([ckMG]?)$/.exec(need())
          if (!m) throw new Error(`invalid argument to -size`)
          const unit = { c: 1, k: 1024, M: 1024 ** 2, G: 1024 ** 3 }[m[3]] ?? 512
          add((_p, node) => {
            const n = Math.ceil(sizeOf(node) / unit)
            return m[1] === '+' ? n > Number(m[2]) : m[1] === '-' ? n < Number(m[2]) : n === Number(m[2])
          })
          break
        }
        case '-mtime':
        case '-mmin':
        case '-atime':
        case '-ctime': {
          const m = /^([-+]?)(\d+)$/.exec(need())
          if (!m) throw new Error(`invalid argument to \`${a}'`)
          const unit = a === '-mmin' ? 60_000 : 86_400_000
          add((_p, node) => {
            const n = Math.floor((Date.now() - node.mtime) / unit)
            return m[1] === '+' ? n > Number(m[2]) : m[1] === '-' ? n < Number(m[2]) : n === Number(m[2])
          })
          break
        }
        case '-newer':
        case '-newermt': {
          const w = need()
          const than = a === '-newer' ? ctx.session.vfs.stat(absPath(ctx, w)).mtime : parseDate(w)
          if (than === null) throw new Error(`I cannot figure out how to interpret '${w}' as a date or time`)
          add((_p, node) => node.mtime > than)
          break
        }
        case '-print':
          break
        case '-delete':
          remove = true
          break
        case '-exec':
        case '-execdir': {
          const end = args.findIndex((x, k) => k > i && (x === ';' || x === '+'))
          if (end < 0) throw new Error(`missing argument to \`${a}'`)
          runs.push({ words: args.slice(i + 1, end), once: args[end] === '+' })
          i = end
          break
        }
        default:
          throw new Error(`unknown predicate \`${a}'`)
      }
    } catch (e) {
      ctx.err(`find: ${(e as Error).message}\n`)
      return 1
    }
  }
  const vfs = ctx.session.vfs
  const out: string[] = []
  let code = 0
  const visit = (abs: string, shown: string, node: VNode, depth: number) => {
    if (depth >= minDepth && tests.every((t) => t(shown, node, depth))) out.push(shown)
    if (node.kind !== 'dir' || depth >= maxDepth) return
    if (vfs.isDenied(abs)) {
      ctx.out(joinLines(out.splice(0)))
      ctx.err(`find: '${shown}': Permission denied\n`)
      code = 1
      return
    }
    for (const child of [...node.children.values()].sort((a, b) => byName(a.name, b.name))) {
      visit(abs === '/' ? `/${child.name}` : `${abs}/${child.name}`, shown.endsWith('/') ? shown + child.name : `${shown}/${child.name}`, child, depth + 1)
    }
  }
  for (const s of starts) {
    const abs = absPath(ctx, s)
    try {
      visit(abs, s, vfs.stat(abs), 0)
    } catch (e) {
      ctx.err(`find: '${s}': ${errMessage(e)}\n`)
      code = 1
    }
  }
  if (remove) {
    for (const p of out.reverse()) {
      try {
        vfs.remove(absPath(ctx, p), true)
      } catch (e) {
        ctx.err(`find: cannot delete '${p}': ${errMessage(e)}\n`)
        code = 1
      }
    }
    return code
  }
  if (!runs.length) ctx.out(joinLines(out))
  const fill = (words: string[], files: string[]) => words.flatMap((w) => (w === '{}' ? files : [w.replaceAll('{}', files.join(' '))]))
  for (const p of runs.some((r) => !r.once) ? out : []) {
    for (const r of runs) {
      if (r.once) continue
      const [name, ...rest] = fill(r.words, [p])
      if (ctx.shell.runArgs(name, rest, ctx, ctx.session) !== 0) break
    }
  }
  for (const r of runs.filter((x) => x.once && out.length)) {
    const [name, ...rest] = fill(r.words, out)
    ctx.shell.runArgs(name, rest, ctx, ctx.session)
  }
  return code
}

const tree: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'adf', value: 'L' })
  if (!p) return 2
  const vfs = ctx.session.vfs
  const all = p.flags.has('a')
  const dirsOnly = p.flags.has('d')
  const maxLevel = p.values.has('L') ? Number(p.values.get('L')) : Infinity
  const lines: string[] = []
  let dirs = 0
  let files = 0
  const walk = (abs: string, prefix: string, level: number) => {
    if (vfs.isDenied(abs)) return false
    const node = vfs.lookup(abs)
    if (!node || node.kind !== 'dir') return true
    const kids = [...node.children.values()].filter((c) => (all || !c.name.startsWith('.')) && (!dirsOnly || c.kind === 'dir')).sort((a, b) => byName(a.name, b.name))
    kids.forEach((child, i) => {
      const last = i === kids.length - 1
      const childAbs = abs === '/' ? `/${child.name}` : `${abs}/${child.name}`
      let label = paint(ctx, child.name, child)
      if (child.kind === 'dir') {
        dirs++
        if (vfs.isDenied(childAbs)) label += '  [error opening dir]'
      } else files++
      lines.push(prefix + (last ? '└── ' : '├── ') + label)
      if (child.kind === 'dir' && level < maxLevel) walk(childAbs, prefix + (last ? '    ' : '│   '), level + 1)
    })
    return true
  }
  const targets = p.rest.length ? p.rest : ['.']
  for (const t of targets) {
    const abs = absPath(ctx, t)
    const node = vfs.lookup(abs)
    if (!node) {
      lines.push(`${t}  [error opening dir]`)
      continue
    }
    lines.push(node.kind === 'dir' ? (ctx.isTTY ? color.boldBlue(t) : t) : t)
    if (node.kind === 'dir' && !walk(abs, '', 1)) lines[lines.length - 1] += '  [error opening dir]'
  }
  lines.push('', `${dirs} director${dirs === 1 ? 'y' : 'ies'}${dirsOnly ? '' : `, ${files} file${files === 1 ? '' : 's'}`}`)
  ctx.out(joinLines(lines))
  return 0
}

export function describeFile(name: string, content: string): string {
  if (content === '') return 'empty'
  if (content.startsWith('\x1f\x8bzip')) return 'Zip archive data, at least v2.0 to extract'
  if (content.startsWith('\x1f\x8b')) return 'gzip compressed data, from Unix'
  if (content.startsWith('ELF') || content.startsWith('\x7fELF')) {
    return 'ELF 64-bit LSB pie executable, x86-64, version 1 (SYSV), dynamically linked, interpreter /lib64/ld-linux-x86-64.so.2, for GNU/Linux 3.2.0, stripped'
  }
  const ascii = /^[\x09\x0a\x0d\x20-\x7e]*$/.test(content)
  const enc = ascii ? 'ASCII text' : 'Unicode text, UTF-8 text'
  const first = content.split('\n', 1)[0]
  if (/^#!.*python/.test(first) || (name.endsWith('.py') && !first.startsWith('#!'))) return `Python script, ${enc} executable`
  if (/^#!.*\b(ba)?sh\b/.test(first)) return `Bourne-Again shell script, ${enc} executable`
  if (/^\s*<(!DOCTYPE html|html)/i.test(content)) return `HTML document, ${enc}`
  if (/^\s*[[{]/.test(content)) {
    try {
      JSON.parse(content)
      return 'JSON text data'
    } catch {
      /* not JSON */
    }
  }
  return enc
}

const file: CommandFn = (ctx) => {
  if (!ctx.args.length) {
    ctx.err('Usage: file [-bchikLlNnprsSvzZ0] [--apple] [--extension] [--mime-encoding]\n            [--mime-type] [-e <testname>] [-F <separator>]  [-f <namefile>]\n            [-m <magicfiles>] [-P <parameter=value>] [--exclude-quiet]\n            <file> ...\n')
    return 1
  }
  const vfs = ctx.session.vfs
  const width = Math.max(...ctx.args.map((a) => a.length)) + 1
  for (const a of ctx.args) {
    const label = `${a}:`.padEnd(width + 1)
    const abs = absPath(ctx, a)
    const node = vfs.lookup(abs)
    if (!node || vfs.isDenied(abs.slice(0, abs.lastIndexOf('/')) || '/')) {
      ctx.out(`${label}cannot open \`${a}' (No such file or directory)\n`)
      continue
    }
    if (node.kind === 'dir') {
      ctx.out(`${label}directory\n`)
      continue
    }
    if (vfs.isDenied(abs)) {
      ctx.out(`${label}regular file, no read permission\n`)
      continue
    }
    ctx.out(`${label}${describeFile(node.name, node.content)}\n`)
  }
  return 0
}

/* ------------------------------------------------------------------ */
/* touch / mkdir / rm / cp / mv / chmod                                */
/* ------------------------------------------------------------------ */

const touch: CommandFn = (ctx) => {
  if (!ctx.args.length) {
    ctx.err("touch: missing file operand\nTry 'touch --help' for more information.\n")
    return 1
  }
  let code = 0
  const vfs = ctx.session.vfs
  for (const a of ctx.args.filter((x) => !x.startsWith('-'))) {
    const abs = absPath(ctx, a)
    try {
      if (vfs.lookup(abs)) vfs.touch(abs)
      else vfs.writeFile(abs, '')
    } catch (e) {
      ctx.err(`touch: cannot touch '${a}': ${errMessage(e)}\n`)
      code = 1
    }
  }
  return code
}

const mkdir: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'pv', long: { '--parents': 'p', '--verbose': 'v' } })
  if (!p) return 2
  if (!p.rest.length) {
    ctx.err("mkdir: missing operand\nTry 'mkdir --help' for more information.\n")
    return 1
  }
  const vfs = ctx.session.vfs
  let code = 0
  for (const a of p.rest) {
    const abs = absPath(ctx, a)
    try {
      if (p.flags.has('p')) {
        let cur = ''
        for (const part of abs.split('/').filter(Boolean)) {
          cur += '/' + part
          const existing = vfs.lookup(cur)
          if (existing?.kind === 'dir') continue
          if (existing) throw new VfsError('EEXIST')
          vfs.mkdir(cur)
          if (p.flags.has('v')) ctx.out(`mkdir: created directory '${cur}'\n`)
        }
      } else {
        vfs.mkdir(abs)
        if (p.flags.has('v')) ctx.out(`mkdir: created directory '${a}'\n`)
      }
    } catch (e) {
      ctx.err(`mkdir: cannot create directory ‘${a}’: ${errMessage(e)}\n`)
      code = 1
    }
  }
  return code
}

const rm: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'rRfiv', long: { '--recursive': 'r', '--force': 'f', '--verbose': 'v' } }, ctx.args.filter((a) => a !== '--no-preserve-root'))
  if (!p) return 2
  const recursive = p.flags.has('r') || p.flags.has('R')
  if (!p.rest.length) {
    if (p.flags.has('f')) return 0
    ctx.err("rm: missing operand\nTry 'rm --help' for more information.\n")
    return 1
  }
  const vfs = ctx.session.vfs
  let code = 0
  for (const a of p.rest) {
    const abs = absPath(ctx, a)
    if (abs === '/' && recursive) {
      ctx.err("rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n")
      code = 1
      continue
    }
    if (/(^|\/)\.\.?$/.test(a)) {
      ctx.err(`rm: refusing to remove '.' or '..' directory: skipping '${a}'\n`)
      code = 1
      continue
    }
    const node = vfs.lookup(abs)
    if (!node) {
      if (!p.flags.has('f')) {
        ctx.err(`rm: cannot remove '${a}': No such file or directory\n`)
        code = 1
      }
      continue
    }
    if (node.kind === 'dir' && !recursive) {
      ctx.err(`rm: cannot remove '${a}': Is a directory\n`)
      code = 1
      continue
    }
    try {
      vfs.remove(abs, recursive)
      if (p.flags.has('v')) ctx.out(node.kind === 'dir' ? `removed directory '${a}'\n` : `removed '${a}'\n`)
    } catch (e) {
      ctx.err(`rm: cannot remove '${a}': ${errMessage(e)}\n`)
      code = 1
    }
  }
  return code
}

function copyTree(ctx: CmdContext, from: string, to: string) {
  const vfs = ctx.session.vfs
  const node = vfs.stat(from)
  if (node.kind === 'file') {
    const old = vfs.lookup(to)
    vfs.writeFile(to, vfs.readFile(from))
    const copy = vfs.lookup(to)
    if (!old && copy) copy.mode = '-' + modeString(modeBits(node.mode) & 0o777 & ~vfs.mask)
    return
  }
  if (vfs.isDenied(from)) throw new VfsError('EACCES')
  if (!vfs.lookup(to)) vfs.mkdir(to)
  for (const child of node.children.values()) copyTree(ctx, `${from === '/' ? '' : from}/${child.name}`, `${to}/${child.name}`)
}

function copyOrMove(ctx: CmdContext, move: boolean): number {
  const p = flagsOrUsage(ctx, { bool: 'rRfivn', long: { '--recursive': 'r', '--force': 'f', '--verbose': 'v' } })
  if (!p) return 2
  const name = ctx.name
  if (p.rest.length < 2) {
    ctx.err(p.rest.length ? `${name}: missing destination file operand after '${p.rest[0]}'\nTry '${name} --help' for more information.\n` : `${name}: missing file operand\nTry '${name} --help' for more information.\n`)
    return 1
  }
  const vfs = ctx.session.vfs
  const sources = p.rest.slice(0, -1)
  const dest = p.rest[p.rest.length - 1]
  const destAbs = absPath(ctx, dest)
  const destNode = vfs.lookup(destAbs)
  if (sources.length > 1 && destNode?.kind !== 'dir') {
    ctx.err(`${name}: target '${dest}' is not a directory\n`)
    return 1
  }
  let code = 0
  for (const src of sources) {
    const srcAbs = absPath(ctx, src)
    let node: VNode
    try {
      node = vfs.stat(srcAbs)
    } catch (e) {
      ctx.err(`${name}: cannot stat '${src}': ${errMessage(e)}\n`)
      code = 1
      continue
    }
    if (!move && node.kind === 'dir' && !(p.flags.has('r') || p.flags.has('R'))) {
      ctx.err(`cp: -r not specified; omitting directory '${src}'\n`)
      code = 1
      continue
    }
    const target = destNode?.kind === 'dir' ? `${destAbs === '/' ? '' : destAbs}/${node.name}` : destAbs
    if (target === srcAbs || target.startsWith(srcAbs + '/')) {
      ctx.err(`${name}: cannot ${move ? 'move' : 'copy'} '${src}' to a subdirectory of itself, '${dest}'\n`)
      code = 1
      continue
    }
    try {
      if (move) vfs.move(srcAbs, target)
      else copyTree(ctx, srcAbs, target)
      if (p.flags.has('v')) ctx.out(`${move ? 'renamed ' : ''}'${src}' -> '${target}'\n`)
    } catch (e) {
      const verb = move ? `cannot move '${src}' to '${dest}'` : node.kind === 'dir' ? `cannot create directory '${dest}'` : `cannot create regular file '${dest}'`
      ctx.err(`${name}: ${verb}: ${errMessage(e)}\n`)
      code = 1
    }
  }
  return code
}

const cp: CommandFn = (ctx) => copyOrMove(ctx, false)
const mv: CommandFn = (ctx) => copyOrMove(ctx, true)

export function applyMode(mode: string, spec: string): string | null {
  let bits = modeBits(mode)
  if (/^[0-7]{3,4}$/.test(spec)) bits = parseInt(spec, 8)
  else {
    for (const clause of spec.split(',')) {
      const m = /^([ugoa]*)([+\-=])([rwxXst]*)$/.exec(clause)
      if (!m) return null
      for (const w of new Set((m[1] || 'a').replace('a', 'ugo'))) {
        const shift = 6 - 3 * 'ugo'.indexOf(w)
        if (m[2] === '=') bits &= ~(7 << shift)
        for (const perm of m[3]) {
          const bit = perm === 's' ? (w === 'u' ? 0o4000 : w === 'g' ? 0o2000 : 0) : perm === 't' ? 0o1000 : (1 << 'xwr'.indexOf(perm.toLowerCase())) << shift
          bits = m[2] === '-' ? bits & ~bit : bits | bit
        }
      }
    }
  }
  return mode[0] + modeString(bits)
}

const chmod: CommandFn = (ctx) => {
  const args = ctx.args.filter((a) => a !== '-R' && a !== '-v')
  if (args.length < 2) {
    ctx.err(args.length ? `chmod: missing operand after '${args[0]}'\nTry 'chmod --help' for more information.\n` : "chmod: missing operand\nTry 'chmod --help' for more information.\n")
    return 1
  }
  const [spec, ...targets] = args
  const vfs = ctx.session.vfs
  let code = 0
  for (const t of targets) {
    const abs = absPath(ctx, t)
    let node: VNode
    try {
      node = vfs.stat(abs)
    } catch (e) {
      ctx.err(`chmod: cannot access '${t}': ${errMessage(e)}\n`)
      code = 1
      continue
    }
    const next = applyMode(node.mode, spec)
    if (!next) {
      ctx.err(`chmod: invalid mode: ‘${spec}’\nTry 'chmod --help' for more information.\n`)
      return 1
    }
    try {
      vfs.chmod(abs, next)
    } catch (e) {
      ctx.err(`chmod: changing permissions of '${t}': ${errMessage(e)}\n`)
      code = 1
    }
  }
  return code
}

/* ------------------------------------------------------------------ */
/* Text filters                                                        */
/* ------------------------------------------------------------------ */

function toBinary(text: string): string {
  return Array.from(utf8.encode(text), (b) => String.fromCharCode(b)).join('')
}

function fromBinary(bin: string): string {
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder('utf-8').decode(bytes)
}

const base64: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'di', value: 'w', long: { '--decode': 'd', '--wrap': 'w', '--ignore-garbage': 'i' } })
  if (!p) return 2
  const [input] = readInputs(ctx, p.rest.slice(0, 1))
  if (!input) return 1
  if (p.flags.has('d')) {
    let clean = input.text.replace(/\s/g, '')
    if (p.flags.has('i')) clean = clean.replace(/[^A-Za-z0-9+/=]/g, '')
    const valid = /^[A-Za-z0-9+/]*={0,2}$/.test(clean)
    const body = clean.replace(/=+$/, '')
    const usable = body.slice(0, body.length - (body.length % 4 === 1 ? 1 : 0))
    let decoded = ''
    try {
      const padded = usable + '='.repeat((4 - (usable.length % 4)) % 4)
      decoded = fromBinary(atob(valid ? padded : padded.replace(/[^A-Za-z0-9+/=]/g, '')))
    } catch {
      decoded = ''
    }
    ctx.out(decoded)
    if (!valid || clean.length % 4 !== 0) {
      ctx.err('base64: invalid input\n')
      return 1
    }
    return 0
  }
  const encoded = btoa(toBinary(input.text))
  const wrap = p.values.has('w') ? Number(p.values.get('w')) : 76
  const lines = wrap > 0 ? encoded.match(new RegExp(`.{1,${wrap}}`, 'g')) ?? [] : [encoded]
  ctx.out(lines.join('\n') + '\n')
  return 0
}

const uniq: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'cdui', long: { '--count': 'c', '--repeated': 'd', '--unique': 'u', '--ignore-case': 'i' } })
  if (!p) return 2
  const lines = readInputs(ctx, p.rest.slice(0, 1)).flatMap((i) => splitLines(i.text))
  const groups: { line: string; count: number }[] = []
  for (const line of lines) {
    const last = groups[groups.length - 1]
    if (last && (p.flags.has('i') ? last.line.toLowerCase() === line.toLowerCase() : last.line === line)) last.count++
    else groups.push({ line, count: 1 })
  }
  const kept = groups.filter((g) => (p.flags.has('d') ? g.count > 1 : p.flags.has('u') ? g.count === 1 : true))
  ctx.out(joinLines(kept.map((g) => (p.flags.has('c') ? `${String(g.count).padStart(7)} ${g.line}` : g.line))))
  return 0
}

function parseList(spec: string): ((n: number) => boolean) | null {
  const parts = spec.split(',').map((part) => {
    const m = /^(\d*)-(\d*)$/.exec(part)
    if (m) {
      const lo = m[1] ? Number(m[1]) : 1
      const hi = m[2] ? Number(m[2]) : Infinity
      return (n: number) => n >= lo && n <= hi
    }
    if (/^\d+$/.test(part)) return (n: number) => n === Number(part)
    return null
  })
  if (parts.some((p) => p === null)) return null
  return (n) => parts.some((p) => (p as (n: number) => boolean)(n))
}

const cut: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'sv', value: 'dfcbo', long: { '--delimiter': 'd', '--fields': 'f', '--characters': 'c', '--bytes': 'b', '--complement': 'v', '--output-delimiter': 'o' } })
  if (!p) return 2
  const fieldSpec = p.values.get('f')
  const charSpec = p.values.get('c') ?? p.values.get('b')
  if (!fieldSpec && !charSpec) {
    ctx.err("cut: you must specify a list of bytes, characters, or fields\nTry 'cut --help' for more information.\n")
    return 1
  }
  const listed = parseList((fieldSpec ?? charSpec) as string)
  const pick = (n: number) => listed!(n) !== p.flags.has('v')
  if (!listed) {
    ctx.err(`cut: invalid field value '${fieldSpec ?? charSpec}'\n`)
    return 1
  }
  const delim = p.values.get('d') ?? '\t'
  if (delim.length !== 1) {
    ctx.err('cut: the delimiter must be a single character\n')
    return 1
  }
  const lines = readInputs(ctx, p.rest).flatMap((i) => splitLines(i.text))
  const out: string[] = []
  for (const line of lines) {
    if (charSpec) {
      out.push([...line].filter((_, i) => pick(i + 1)).join(''))
      continue
    }
    if (!line.includes(delim)) {
      if (!p.flags.has('s')) out.push(line)
      continue
    }
    out.push(line.split(delim).filter((_, i) => pick(i + 1)).join(p.values.get('o') ?? delim))
  }
  ctx.out(joinLines(out))
  return 0
}

function expandSet(set: string): string[] {
  const classes: Record<string, string> = {
    lower: 'abcdefghijklmnopqrstuvwxyz',
    upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    digit: '0123456789',
    space: ' \t\n\r\f\v',
    blank: ' \t',
  }
  classes.alpha = classes.lower + classes.upper
  classes.alnum = classes.alpha + classes.digit
  const s = unescape(set.replace(/\[:(\w+):\]/g, (m, name: string) => classes[name] ?? m))
  const chars = [...s]
  const out: string[] = []
  for (let i = 0; i < chars.length; i++) {
    if (chars[i + 1] === '-' && chars[i + 2] !== undefined) {
      const a = chars[i].codePointAt(0) as number
      const b = chars[i + 2].codePointAt(0) as number
      for (let c = a; c <= b; c++) out.push(String.fromCodePoint(c))
      i += 2
    } else out.push(chars[i])
  }
  return out
}

const tr: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'dsc', long: { '--delete': 'd', '--squeeze-repeats': 's' } })
  if (!p) return 2
  const [s1, s2] = p.rest
  if (s1 === undefined || (!p.flags.has('d') && s2 === undefined && !p.flags.has('s'))) {
    ctx.err(s1 === undefined ? "tr: missing operand\nTry 'tr --help' for more information.\n" : `tr: missing operand after '${s1}'\nTwo strings must be given when translating.\nTry 'tr --help' for more information.\n`)
    return 1
  }
  const from = expandSet(s1)
  const text = ctx.stdin ?? ''
  let out: string
  if (p.flags.has('d')) {
    const del = new Set(from)
    out = [...text].filter((c) => !del.has(c)).join('')
  } else if (s2 !== undefined) {
    const to = expandSet(s2)
    const map = new Map<string, string>()
    from.forEach((c, i) => map.set(c, to[Math.min(i, to.length - 1)] ?? ''))
    out = [...text].map((c) => map.get(c) ?? c).join('')
  } else out = text
  if (p.flags.has('s')) {
    const squeeze = new Set(s2 !== undefined && !p.flags.has('d') ? expandSet(s2) : from)
    out = [...out].filter((c, i, arr) => !(i > 0 && c === arr[i - 1] && squeeze.has(c))).join('')
  }
  ctx.out(out)
  return 0
}

const rev: CommandFn = (ctx) => {
  const inputs = readInputs(ctx, ctx.args)
  ctx.out(joinLines(inputs.flatMap((i) => splitLines(i.text)).map((l) => [...l].reverse().join(''))))
  return 0
}

const xxd: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'prsu', value: 'lc' })
  if (!p) return 2
  const [input] = readInputs(ctx, p.rest.slice(0, 1))
  if (!input) return 2
  if (p.flags.has('r')) {
    const hex = input.text.replace(/^[0-9a-f]+:\s*/gim, (m) => (p.flags.has('p') ? m : '')).replace(/\s{2,}.*$/gm, (m) => (p.flags.has('p') ? m : ''))
    const clean = hex.replace(/[^0-9a-fA-F]/g, '')
    const bytes = new Uint8Array(Math.floor(clean.length / 2))
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
    ctx.out(new TextDecoder('utf-8').decode(bytes))
    return 0
  }
  let bytes = utf8.encode(input.text)
  if (p.values.has('l')) bytes = bytes.slice(0, Number(p.values.get('l')))
  const hex = (b: number) => b.toString(16).padStart(2, '0')
  if (p.flags.has('p')) {
    const all = Array.from(bytes, hex).join('')
    ctx.out((all.match(/.{1,60}/g) ?? []).join('\n') + (all ? '\n' : ''))
    return 0
  }
  const cols = p.values.has('c') ? Number(p.values.get('c')) : 16
  const lines: string[] = []
  for (let off = 0; off < bytes.length; off += cols) {
    const chunk = bytes.slice(off, off + cols)
    const groups: string[] = []
    for (let i = 0; i < chunk.length; i += 2) groups.push(Array.from(chunk.slice(i, i + 2), hex).join(''))
    const hexPart = groups.join(' ').padEnd(Math.ceil(cols / 2) * 5 - 1)
    const ascii = Array.from(chunk, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('')
    lines.push(`${off.toString(16).padStart(8, '0')}: ${hexPart}  ${ascii}`)
  }
  ctx.out(joinLines(lines))
  return 0
}

const strings: CommandFn = (ctx) => {
  const p = flagsOrUsage(ctx, { bool: 'a', value: 'n' })
  if (!p) return 2
  const min = Number(p.values.get('n') ?? 4)
  const out: string[] = []
  for (const input of readInputs(ctx, p.rest)) {
    for (const m of input.text.matchAll(new RegExp(`[\\x20-\\x7e\\t]{${min},}`, 'g'))) out.push(m[0])
  }
  ctx.out(joinLines(out))
  return 0
}

function hashCommand(fn: (data: Uint8Array) => Uint8Array): CommandFn {
  return (ctx) => {
    const files = ctx.args.filter((a) => !a.startsWith('-') || a === '-')
    const inputs = readInputs(ctx, files)
    if (ctx.args.some((a) => /^(-\w*c\w*|--check)$/.test(a))) {
      const quiet = ctx.args.some((a) => a === '--quiet' || a === '--status')
      let [bad, missing, seen] = [0, 0, 0]
      for (const line of inputs.flatMap((i) => splitLines(i.text))) {
        const m = /^\\?([0-9a-fA-F]{32,128}) [ *]?(.+)$/.exec(line)
        if (!m) continue
        seen++
        try {
          const ok = toHex(fn(utf8.encode(ctx.session.vfs.readFile(absPath(ctx, m[2]))))) === m[1].toLowerCase()
          if (!ok) bad++
          if (!ok || !quiet) ctx.out(`${m[2]}: ${ok ? 'OK' : 'FAILED'}\n`)
        } catch (e) {
          missing++
          ctx.err(`${ctx.name}: ${m[2]}: ${errMessage(e)}\n`)
          ctx.out(`${m[2]}: FAILED open or read\n`)
        }
      }
      if (!seen) ctx.err(`${ctx.name}: ${files[0] ?? '-'}: no properly formatted checksum lines found\n`)
      if (missing) ctx.err(`${ctx.name}: WARNING: ${missing} listed file${missing === 1 ? '' : 's'} could not be read\n`)
      if (bad) ctx.err(`${ctx.name}: WARNING: ${bad} computed checksum${bad === 1 ? '' : 's'} did NOT match\n`)
      return seen && !bad && !missing ? 0 : 1
    }
    ctx.out(inputs.map((i) => `${toHex(fn(utf8.encode(i.text)))}  ${i.name}\n`).join(''))
    return inputs.length === Math.max(1, files.length) ? 0 : 1
  }
}

/* ------------------------------------------------------------------ */
/* Friendly stand-ins for things the simulator does not do             */
/* ------------------------------------------------------------------ */

const editor: CommandFn = (ctx) => {
  ctx.err(
    `${ctx.name}: full-screen editors aren't simulated here.\n` +
      `  • Write small files with:  echo 'text' > file.txt   (or >> to append)\n` +
      `  • Write Python in the Code tab, then click "Save to lab".\n`,
  )
  return 1
}

const apt: CommandFn = (ctx) => {
  if (!ctx.args.length || ['list', 'search', 'show'].includes(ctx.args[0])) {
    ctx.out('Listing... Done\n')
    return 0
  }
  if (ctx.session.uid === 0) {
    ctx.out('Reading package lists... Done\nBuilding dependency tree... Done\n')
    ctx.err("(simulator) This lab has no internet access, so packages can't be downloaded or changed.\n")
    return 100
  }
  ctx.err(
    'E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)\n' +
      'E: Unable to acquire the dpkg frontend lock (/var/lib/dpkg/lock-frontend), are you root?\n',
  )
  return 100
}

const pip: CommandFn = (ctx) => {
  if (ctx.args[0] === 'list' || ctx.args[0] === 'freeze') {
    ctx.out('Package    Version\n---------- -------\npip        24.0\n')
    return 0
  }
  ctx.err("error: this lab has no internet access, so packages can't be installed.\nThe Python sandbox ships with: math, random, time, string, base64, binascii, hashlib, json, os, sys, itertools, functools, re, secrets.\n")
  return 1
}

export const FILE_COMMANDS: Record<string, CommandFn> = {
  ls,
  pwd,
  cd,
  whoami,
  hostname,
  uname,
  uptime,
  free,
  df,
  lscpu,
  nproc,
  ps,
  history,
  env,
  printenv: env,
  export: exportCmd,
  unset,
  alias,
  true: trueCmd,
  false: falseCmd,
  sleep,
  which,
  echo,
  printf,
  cat,
  head,
  tail,
  wc,
  grep,
  find,
  tree,
  file,
  touch,
  mkdir,
  rm,
  cp,
  mv,
  chmod,
  base64,
  uniq,
  cut,
  tr,
  rev,
  xxd,
  strings,
  md5sum: hashCommand(md5),
  sha1sum: hashCommand(sha1),
  sha256sum: hashCommand(sha256),
  nano: editor,
  vim: editor,
  vi: editor,
  apt,
  'apt-get': apt,
  pip,
  pip3: pip,
}
