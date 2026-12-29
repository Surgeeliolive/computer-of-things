// The simulated Linux shell: sessions (local + SSH), pipelines, redirects, prompts, Python and tab completion.
import type { HostSpec, LabSpec, MachineSpec, NetworkSpec } from '../../types/content'
import { InteractiveScript, PythonRepl, REPL_BANNER, runPythonScript, type PyHost } from '../python'
import { PyException } from '../python/values'
import { color } from './ansi'
import { FILE_COMMANDS, absPath, cat, errMessage, splitLines } from './commands'
import { derive, type CmdContext, type CommandFn, type Line, type Session, type ShellApi, type ShellEvent } from './context'
import { MANUAL, helpText, manPage, usageText } from './manual'
import { ADMIN_COMMANDS } from './admincommands'
import { NET_COMMANDS } from './netcommands'
import { isUp, resolveTarget, sshFingerprint, type Resolved } from './network'
import { ParseError, parse, tokenize, type Expander, type Pipeline, type Word } from './parser'
import {
  DOC_MARK,
  ELEMENT,
  ExitSignal,
  Incomplete,
  LoopControl,
  ReturnSignal,
  ScriptError,
  arith,
  evalTest,
  needsScript,
  quoteOpen,
  parameter,
  parseScript,
  runCompound,
  runItems,
  skipPiece,
  type HereDoc,
  type Io,
  type Program,
  type ScriptHost,
  type Stdin,
} from './script'
import { TEXT_COMMANDS } from './textcommands'
import { Vfs, VfsError, globToRegExp, modeString } from './vfs'

export interface Chunk {
  text: string
  /** Milliseconds to wait before showing this chunk (slow commands such as ping and nmap). */
  delay: number
}

export interface ShellResult {
  chunks: Chunk[]
  /** The screen was cleared (clear / Ctrl+L); drop the scrollback before showing chunks. */
  clear: boolean
  events: ShellEvent[]
}

export interface Completion {
  line: string
  /** Shown under the prompt when the completion is ambiguous. */
  candidates: string[]
}

interface SshAttempt {
  user: string
  target: string
  resolved: Resolved
  host: HostSpec
  command: string | null
  args: string[]
  cwd: string
}

type Mode =
  | { kind: 'shell' }
  | { kind: 'ask'; masked: boolean; name: string; args: string[]; cwd: string; done: (answer: string) => number }
  | { kind: 'line'; line: Line; name: string; args: string[]; cwd: string }
  | { kind: 'ssh-confirm'; ssh: SshAttempt }
  | { kind: 'ssh-password'; ssh: SshAttempt; tries: number }
  | { kind: 'python'; repl: PythonRepl }
  | { kind: 'script'; script: InteractiveScript; event: Omit<Extract<ShellEvent, { type: 'command' }>, 'code'> }

const BUILTIN_NAMES = new Set(['cd', 'export', 'unset', 'alias', 'history', 'exit', 'logout', 'type', 'help'])

const PY_ERRNO: Record<string, [string, number]> = {
  ENOENT: ['FileNotFoundError', 2],
  EACCES: ['PermissionError', 13],
  EISDIR: ['IsADirectoryError', 21],
  ENOTDIR: ['NotADirectoryError', 20],
  EEXIST: ['FileExistsError', 17],
  EPERM: ['PermissionError', 1],
  ENOTEMPTY: ['OSError', 39],
  EINVAL: ['OSError', 22],
}

/** Variables are expanded when each command runs (so `false; echo $?` sees the new status), not at parse time. */
const VAR_MARK = '\u0000'
const LATE: Expander = (expr, quoted) => `${VAR_MARK}${quoted ? '"' : ''}${expr}${VAR_MARK}`
const VAR_RE = /\u0000("?)([^\u0000]*)\u0000/g
/** Where the value of an unquoted $variable is split into separate words. */
const SPLIT = '\u0001'
/** Commands a script or a line may run before the sandbox steps in. */
const MAX_COMMANDS = 20_000

/** Two spellings of the same command line: quotes and extra spaces don't matter. */
const plainLine = (s: string) => s.replace(/["'\\]/g, '').replace(/\s+/g, ' ').trim()
const cannedTables = new WeakMap<object, { lines: Map<string, string>; names: Set<string> }>()
/** A PowerShell command (Get-Service, Where-Object) or variable. */
const CMDLET = /(?:^|[\s|({;=])([A-Z][a-z]+-[A-Z][A-Za-z]+)|^\s*(\$[A-Za-z_][\w:]*)/i
/** A script file started by its name: .\Clean-Up.ps1 */
const PS_SCRIPT = /^\s*(?:\.[\\/])?([\w.-]+\.ps1)\b/i
/** Two spellings of the same PowerShell line: capitals don't matter either. */
const windowsLine = (s: string) => plainLine(s.replace(/^\s*\.[\\/]/, '.')).toLowerCase()

function cannedFor(machine: MachineSpec) {
  const table = machine.commands
  if (!table) return null
  let t = cannedTables.get(table)
  if (!t) {
    const key = (k: string) => (machine.windows ? windowsLine(k) : plainLine(k))
    t = { lines: new Map(Object.entries(table).map(([k, v]) => [key(k), v])), names: new Set(Object.keys(table).map((k) => k.trim().split(/\s+/)[0])) }
    cannedTables.set(table, t)
  }
  return t
}

/** The next line of the input, or null at its end. */
function takeLine(input: Stdin): string | null {
  if (!input.text) return null
  const end = input.text.indexOf('\n')
  const line = end < 0 ? input.text : input.text.slice(0, end)
  input.text = end < 0 ? '' : input.text.slice(end + 1)
  return line
}

/** {a,b} and {1..5}, one level at a time. */
function expandBraces(word: string): string[] {
  const m = /^([^]*?)\{([^{}]*)\}([^]*)$/.exec(word)
  if (!m) return [word]
  const range = /^(-?\d+|[a-z])\.\.(-?\d+|[a-z])(?:\.\.(\d+))?$/i.exec(m[2])
  let parts: string[]
  if (range) {
    const letters = /[a-z]/i.test(range[1])
    const from = letters ? range[1].charCodeAt(0) : Number(range[1])
    const to = letters ? range[2].charCodeAt(0) : Number(range[2])
    const step = Math.max(1, Number(range[3] ?? 1))
    const width = /^-?0\d/.test(range[1]) ? range[1].length : 0
    parts = Array.from({ length: Math.min(10_000, Math.floor(Math.abs(to - from) / step) + 1) }, (_, i) => {
      const n = from + (to < from ? -i : i) * step
      return letters ? String.fromCharCode(n) : String(n).padStart(width, '0')
    })
  } else if (m[2].includes(',')) parts = m[2].split(',')
  else return expandBraces(m[3]).map((r) => `${m[1]}{${m[2]}}${r}`)
  return parts.flatMap((p) => expandBraces(m[1] + p + m[3]))
}

/** Edit distance where swapping two neighbouring letters counts as one slip, since that's how people mistype. */
function typoDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1)
    }
  }
  return dp[a.length][b.length]
}

/** The command a typo most likely stood for. Scrambled letters (`sl`) beat replaced ones. */
function closestCommand(typed: string, commands: string[]): string | undefined {
  const letters = (s: string) => [...s].sort().join('')
  const cost = (c: string) => typoDistance(c, typed) + (letters(c) === letters(typed) ? 0 : 0.5)
  const limit = typed.length > 4 ? 2.5 : 1.5
  return commands
    .filter((c) => c.length > 1 && cost(c) <= limit)
    .sort((a, b) => cost(a) - cost(b))[0]
}

export class Shell implements ShellApi {
  readonly lab: LabSpec
  readonly history: string[] = []
  private pyHistory: string[] = []
  columns = 100
  aliases: Record<string, string> = { ll: 'ls -alF', la: 'ls -A', l: 'ls -CF' }
  private sessions: Session[]
  private mode: Mode = { kind: 'shell' }
  private result: ShellResult = { chunks: [], clear: false, events: [] }
  private commands: Record<string, CommandFn>
  /** Files of the other machines, kept while the lab is open. */
  private machines = new Map<string, { vfs: Vfs; state: Map<string, string> }>()
  /** Lines of an unfinished loop, function or here-document. */
  private unfinished = ''
  private steps = 0
  /** The running command owns the terminal, so it may open a shell or ask something. */
  private tty = false
  /** The output goes into a pipe, a file or $(...), so nothing may add colours to it. */
  private piped = false
  private docs: HereDoc[] = []
  private stdin: Stdin | null = null
  /** The command being run, for events that are only sent once a question is answered. */
  private running = { name: '', args: [] as string[], cwd: '' }

  constructor(lab: LabSpec) {
    this.lab = lab
    const vfs = new Vfs(lab.filesystem, { user: lab.user, home: lab.home, denied: lab.denied, modes: lab.modes, owners: lab.owners, sizes: lab.sizes, ages: lab.ages })
    const env = this.baseEnv(lab.user, lab.home, lab.hostname)
    this.sessions = [
      {
        vfs,
        hostname: lab.hostname,
        user: lab.user,
        uid: 1000,
        ip: lab.network.localIp,
        kernel: '6.8.0-cot',
        cwd: lab.home,
        oldPwd: lab.home,
        env,
        exports: new Set(Object.keys(env)),
        functions: {},
        machine: lab,
        state: new Map(),
        remote: null,
      },
    ]
    this.commands = {
      ...FILE_COMMANDS,
      ...TEXT_COMMANDS,
      ...NET_COMMANDS,
      ...ADMIN_COMMANDS,
      ...this.builtins(),
      less: cat,
      more: cat,
      help: (ctx) => {
        ctx.out(helpText())
        return 0
      },
      man: (ctx) => this.man(ctx),
      clear: () => {
        this.clearScreen()
        return 0
      },
      reset: () => {
        this.clearScreen()
        return 0
      },
      exit: (ctx) => this.exit(ctx),
      logout: (ctx) => this.exit(ctx),
      python: (ctx) => this.python(ctx),
      python3: (ctx) => this.python(ctx),
      ssh: (ctx) => this.ssh(ctx),
      type: (ctx) => this.typeCmd(ctx),
    }
  }

  private baseEnv(user: string, home: string, hostname: string): Record<string, string> {
    return {
      HOME: home,
      USER: user,
      LOGNAME: user,
      SHELL: '/bin/bash',
      PATH: '/usr/local/bin:/usr/bin:/bin',
      PWD: home,
      OLDPWD: home,
      LANG: 'en_US.UTF-8',
      TERM: 'xterm-256color',
      HOSTNAME: hostname,
      '?': '0',
    }
  }

  /* ------------------------------ state for the UI ------------------------------ */

  get session(): Session {
    return this.sessions[this.sessions.length - 1]
  }

  /** The remote host while an SSH session is open. */
  get remoteHost(): string | null {
    const s = this.session
    return s.remote ? `${s.user}@${s.hostname}` : null
  }

  /** Text drawn before the cursor. Empty when a program printed its own prompt (input(), passwords). */
  get prompt(): string {
    switch (this.mode.kind) {
      case 'shell': {
        if (this.unfinished) return '> '
        const s = this.session
        if (s.machine.windows) return `PS C:${s.vfs.display(s.cwd).replace(/^~/, `/Users/${s.user}`).replace(/\//g, '\\')}> `
        return `${color.boldGreen(`${s.user}@${s.hostname}`)}:${color.boldBlue(s.vfs.display(s.cwd))}${s.uid === 0 ? '#' : '$'} `
      }
      case 'python':
        return this.mode.repl.prompt
      default:
        return ''
    }
  }

  /** Typed characters are hidden (password prompts). */
  get masked(): boolean {
    return this.mode.kind === 'ssh-password' || (this.mode.kind === 'ask' && this.mode.masked)
  }

  /** How the Tab key behaves: complete shell words, indent Python, or nothing. */
  get inputKind(): 'shell' | 'python' | 'text' {
    if (this.mode.kind === 'shell') return 'shell'
    if (this.mode.kind === 'python' && !this.mode.repl.waitingForInput) return 'python'
    return 'text'
  }

  /** History for ↑/↓ in the current mode. */
  getHistory(): string[] {
    if (this.mode.kind === 'shell') return this.history
    if (this.mode.kind === 'python') return this.pyHistory
    return []
  }

  banner(): string {
    return this.lab.motd ?? ''
  }

  commandNames(): string[] {
    const { machine, functions } = this.session
    return [...new Set([...Object.keys(this.commands), ...Object.keys(this.aliases), ...Object.keys(machine.tools ?? {}), ...Object.keys(functions), ...(cannedFor(machine)?.names ?? [])])].filter((n) => /^[\w.+-]+$/.test(n)).sort()
  }

  isCommand(name: string): boolean {
    const { machine, functions } = this.session
    return name in this.commands || name in functions || (machine.tools ? name in machine.tools : false) || (cannedFor(machine)?.names.has(name) ?? false)
  }

  clearScreen() {
    this.result.clear = true
    this.result.chunks = []
  }

  emit(event: ShellEvent) {
    this.result.events.push(event)
  }

  private term = (text: string, delay = 0) => {
    if (!text && !delay) return
    this.result.chunks.push({ text, delay })
  }

  private begin(): ShellResult {
    this.result = { chunks: [], clear: false, events: [] }
    return this.result
  }

  /* ------------------------------ input entry points ------------------------------ */

  submit(line: string): ShellResult {
    const result = this.begin()
    const mode = this.mode
    switch (mode.kind) {
      case 'shell': {
        if (line.trim() && this.history[this.history.length - 1] !== line) this.history.push(line)
        if (this.history.length > 500) this.history.splice(0, this.history.length - 500)
        this.type(line)
        break
      }
      case 'ask': {
        this.term('\n')
        this.mode = { kind: 'shell' }
        const from = this.session
        this.tty = true
        this.running = { name: mode.name, args: mode.args, cwd: mode.cwd }
        const code = mode.done(line)
        this.tty = false
        from.env['?'] = String(code)
        if ((this.mode as Mode).kind !== 'ask') this.emitCommand(mode.name, mode.args, mode.cwd, code, from)
        break
      }
      case 'line': {
        const answer = mode.line.send(line + '\n')
        if (answer !== null) this.term(answer)
        else this.hangUp(mode)
        break
      }
      case 'python': {
        if (line.trim() && !mode.repl.waitingForInput && this.pyHistory[this.pyHistory.length - 1] !== line) this.pyHistory.push(line)
        if (mode.repl.push(line) === 'exit') this.mode = { kind: 'shell' }
        break
      }
      case 'script':
        this.finishScript(mode, mode.script.provide(line))
        break
      case 'ssh-confirm':
        this.sshConfirm(mode.ssh, line)
        break
      case 'ssh-password':
        this.sshPassword(mode, line)
        break
    }
    return result
  }

  /** Ctrl+C */
  interrupt(): ShellResult {
    const result = this.begin()
    const mode = this.mode
    switch (mode.kind) {
      case 'shell':
        this.unfinished = ''
        this.session.env['?'] = '130'
        break
      case 'line':
        this.hangUp(mode)
        break
      case 'ask':
        this.term('\n')
        this.mode = { kind: 'shell' }
        this.session.env['?'] = '130'
        break
      case 'python':
        if (mode.repl.waitingForInput) mode.repl.cancel()
        else {
          mode.repl.cancel()
          this.term('KeyboardInterrupt\n')
        }
        break
      case 'script':
        this.finishScript(mode, mode.script.interrupt())
        break
      case 'ssh-confirm':
      case 'ssh-password':
        this.term('\n')
        this.mode = { kind: 'shell' }
        this.session.env['?'] = '130'
        this.emitCommand('ssh', mode.ssh.args, mode.ssh.cwd, 130)
        break
    }
    return result
  }

  /** Ctrl+D on an empty line. */
  eof(): ShellResult {
    const result = this.begin()
    const mode = this.mode
    switch (mode.kind) {
      case 'shell':
        this.unfinished = ''
        this.execLine('exit', this.session, this.term, true)
        break
      case 'line':
        this.hangUp(mode)
        break
      case 'python':
        if (mode.repl.waitingForInput) {
          if (mode.repl.endOfInput() === 'exit') this.mode = { kind: 'shell' }
        } else {
          this.term('\n')
          this.mode = { kind: 'shell' }
        }
        break
      case 'script':
        this.finishScript(mode, mode.script.endOfInput())
        break
      default:
        return this.interrupt()
    }
    return result
  }

  /* ------------------------------ execution ------------------------------ */

  runLine(line: string, session: Session, out: (text: string, delay?: number) => void): number {
    return this.execLine(line, session, (t, d = 0) => out(t, d), false)
  }

  /** One line typed at the prompt: finishes open loops first, then lets cron catch up. */
  private type(line: string) {
    const text = this.unfinished ? `${this.unfinished}\n${line}` : line
    this.unfinished = ''
    const quote = quoteOpen(text)
    if (/(^|[^\\])\\$/.test(line) || quote || needsScript(text)) {
      try {
        parseScript(text)
      } catch (e) {
        if (e instanceof Incomplete) {
          this.unfinished = text
          if (quote && !text.includes('<<') && !text.includes('\n')) this.term('(simulator) A quote or bracket is still open. Finish it on the next line, or press Ctrl+C to start again.\n')
          return
        }
      }
    }
    this.steps = 0
    this.docs = []
    this.stdin = null
    const session = this.session
    try {
      this.execLine(text, session, this.term, true)
    } catch (e) {
      if (!(e instanceof LoopControl || e instanceof ReturnSignal)) throw e
      if (e instanceof ReturnSignal && !(e instanceof ExitSignal)) this.term("bash: return: can only `return' from a function or sourced script\n")
    }
    const jobs = this.session.machine.cron
    if (!jobs) return
    const events = this.result.events.length
    const root = this.asUser(this.session, 'root')
    root.cwd = '/root'
    for (const job of jobs) {
      try {
        this.execLine(job, root, () => {}, false)
      } catch (e) {
        if (!(e instanceof LoopControl || e instanceof ReturnSignal)) throw e
      }
    }
    this.result.events.length = events
  }

  private hangUp(mode: Extract<Mode, { kind: 'line' }>) {
    this.term('\n')
    this.mode = { kind: 'shell' }
    this.session.env['?'] = '0'
    this.emitCommand(mode.name, mode.args, mode.cwd, 0)
  }

  private step() {
    if (++this.steps > MAX_COMMANDS) {
      this.steps = 0
      throw new ScriptError(`the sandbox stopped this after ${MAX_COMMANDS.toLocaleString('en-US')} commands. Is there an endless loop?`)
    }
  }

  /** Prints the recorded output for a command line, if the lab has it. */
  private canned(line: string, session: Session, out: (text: string) => void): number | null {
    const { machine } = session
    const known = cannedFor(machine)
    const hit = known?.lines.get(machine.windows ? windowsLine(line) : plainLine(line))
    if (hit === undefined) {
      const script = PS_SCRIPT.exec(line)
      if (!known || !machine.windows || !(script || CMDLET.test(line))) return null
      // Not a line this lab has: show the ones that start the same way.
      const m = script ?? CMDLET.exec(line)!
      const first = m[1] ?? m[2]
      const all = Object.keys(machine.commands ?? {})
      const close = all.filter((l) => l.toLowerCase().includes(first.toLowerCase()))
      out(color.gray(`(simulator) This practice PowerShell knows the lines from the task text. ${close.length ? `With ${first}:` : 'Try:'}\n${(close.length ? close : all).slice(0, 12).map((l) => `  ${l}\n`).join('')}`))
      return 1
    }
    const m = /^\[exit (\d+)\]\n?/.exec(hit)
    out(m ? hit.slice(m[0].length) : hit)
    return m ? Number(m[1]) : 0
  }

  private execScript(program: Program, session: Session, io: Io, last: boolean): number {
    const docs = this.docs
    this.docs = program.docs
    try {
      return runItems(program.items, this.scriptHost(session), io, last)
    } finally {
      this.docs = docs
    }
  }

  private scriptHost(session: Session): ScriptHost {
    const docs = this.docs
    const withDocs = <T>(f: () => T): T => {
      const before = this.docs
      this.docs = docs
      try {
        return f()
      } finally {
        this.docs = before
      }
    }
    return {
      env: session.env,
      functions: session.functions,
      exec: (text, io, last) => withDocs(() => this.piping(!!io.piped, () => this.execLine(text, session, io.out, last, io.err, io.stdin, true))),
      words: (text, io) =>
        this.expandWords(
          tokenize(text, LATE, session.vfs.home).flatMap((t) => (t.type === 'word' ? [t.word] : [])),
          session,
          io,
        ),
      word: (text, io) => this.expandWord(text, session, io),
      plain: (text, io) => this.expandText(text, session, io),
      redirect: (tail, io) => withDocs(() => this.redirect(tail, session, io)),
      stat: (path) => this.stat(path, session),
      step: () => this.step(),
      subshell: (body) => {
        const { cwd, oldPwd } = session
        const env = { ...session.env }
        try {
          return body()
        } catch (e) {
          if (e instanceof ExitSignal) return e.code
          throw e
        } finally {
          session.cwd = cwd
          session.oldPwd = oldPwd
          for (const k of Object.keys(session.env)) delete session.env[k]
          Object.assign(session.env, env)
        }
      },
    }
  }

  private stat(path: string, session: Session) {
    const abs = session.vfs.resolve(path, session.cwd)
    let node
    try {
      node = session.vfs.stat(abs)
    } catch {
      return null
    }
    const denied = session.vfs.isDenied(abs)
    return {
      kind: node.kind,
      size: node.kind === 'file' ? node.content.length : 4096,
      readable: !denied,
      writable: session.vfs.may(node, 'w'),
      executable: session.vfs.may(node, 'x'),
      suid: node.mode[3] === 's',
      mtime: node.mtime,
    }
  }

  /** Files and strings attached to a loop or a group: `done < list.txt > out.txt`. */
  private redirect(tail: string, session: Session, io: Io): { io: Io; close(): void } | null {
    const [item] = parse(`: ${tail}`, LATE, session.vfs.home)
    const files = new Map<string, string>()
    const next: Io = { ...io }
    for (const r of item.pipeline.commands[0].redirects) {
      const target = r.target.startsWith(DOC_MARK) ? r.target : this.expandMarks(r.target, session, io)
      if (r.op === '<' || r.op === '<<<') {
        const text = r.op === '<<<' ? `${target}\n` : this.readRedirect(target, session, io)
        if (text === null) return null
        next.stdin = { text }
        continue
      }
      if (r.op === '2>&1') {
        next.err = next.out
        continue
      }
      if (r.op === '>&2') {
        next.out = next.err
        continue
      }
      const abs = session.vfs.resolve(target, session.cwd)
      const sink = (t: string) => {
        if (target !== '/dev/null') files.set(abs, (files.get(abs) ?? '') + t)
      }
      if (target !== '/dev/null') {
        try {
          session.vfs.writeFile(abs, '', r.op.endsWith('>>'))
        } catch (e) {
          io.err(`bash: ${target}: ${errMessage(e)}\n`)
          return null
        }
      }
      if (r.op.startsWith('2')) next.err = sink
      else {
        next.out = sink
        next.piped = true
      }
      if (r.op.startsWith('&')) next.err = sink
    }
    return {
      io: next,
      close: () => {
        for (const [abs, text] of files) session.vfs.writeFile(abs, text, true)
      },
    }
  }

  private readRedirect(target: string, session: Session, io: Io): string | null {
    if (target.startsWith(DOC_MARK)) {
      const doc = this.docs[Number(target.slice(1))]
      return doc.literal ? doc.text : this.expandText(doc.text, session, io)
    }
    if (target === '/dev/null') return ''
    try {
      return session.vfs.readFile(session.vfs.resolve(target, session.cwd))
    } catch (e) {
      io.err(`bash: ${target}: ${errMessage(e)}\n`)
      return null
    }
  }

  private piping<T>(on: boolean, run: () => T): T {
    const before = this.piped
    this.piped = before || on
    try {
      return run()
    } finally {
      this.piped = before
    }
  }

  private execLine(
    line: string,
    session: Session,
    term: (text: string, delay?: number) => void,
    interactive: boolean,
    err: (text: string, delay?: number) => void = term,
    stdin: Stdin | null = null,
    plain = false,
  ): number {
    try {
      return this.execText(line, session, term, interactive, err, stdin, plain)
    } catch (e) {
      if (!(e instanceof ScriptError)) throw e
      err(`bash: ${e.message}\n`)
      session.env['?'] = '2'
      return 2
    }
  }

  /** `plain`: the script parser has already been over this, so it holds no loops or groups (quoted text may look like one). */
  private execText(line: string, session: Session, term: (text: string, delay?: number) => void, interactive: boolean, err: (text: string, delay?: number) => void, stdin: Stdin | null, plain: boolean): number {
    const before = session.cwd
    const known = this.canned(line, session, (t) => term(t))
    if (known !== null) {
      const [name, ...args] = line.trim().split(/\s+/)
      session.env['?'] = String(known)
      this.emitCommand(name, args, before, known, session)
      return known
    }
    if (!plain && needsScript(line)) return this.execScript(parseScript(line), session, { out: term, err, stdin }, interactive)
    if (/^\s*COT\{[^}]*\}\s*$/.test(line)) {
      term(`${color.yellow('That looks like a flag!')} Paste it into the answer box next to the question, not into the terminal.\n`)
      session.env['?'] = '127'
      return 127
    }
    let items
    try {
      items = parse(line, LATE, session.vfs.home)
    } catch (e) {
      if (!(e instanceof ParseError)) throw e
      err(`bash: ${e.message}\n`)
      session.env['?'] = '2'
      return 2
    }
    let code = Number(session.env['?'] ?? 0)
    const front = this.session
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.op === '&&' && code !== 0) continue
      if (item.op === '||' && code === 0) continue
      this.step()
      code = this.execPipeline(item.pipeline, session, term, interactive && i === items.length - 1, err, stdin)
      session.env['?'] = String(code)
      if (this.mode.kind !== 'shell' || this.session !== front) break
    }
    return code
  }

  /** What $expr stands for right now. */
  private expandExpr(expr: string, session: Session, io: Io): string {
    const env = session.env
    if (expr.startsWith('((') && expr.endsWith('))')) return String(arith(this.expandText(expr.slice(2, -2), session, io), env))
    if (expr.startsWith('(')) {
      let text = ''
      const inner = expr.slice(1, -1)
      const file = /^\s*<\s*(\S+)\s*$/.exec(inner)
      if (file) text = this.readRedirect(this.expandWord(file[1], session, io), session, io) ?? ''
      else {
        const code = this.piping(true, () => this.scriptHost(session).subshell(() => this.execLine(inner, session, (t) => (text += t), false, io.err, io.stdin)))
        env['?'] = String(code)
      }
      return text.replace(/\n+$/, '')
    }
    if (expr.startsWith('{')) return parameter(expr.slice(1, -1), env, (t) => this.expandText(t, session, io))
    if (expr === '*') return (env['@'] ?? '').split(ELEMENT).join(' ')
    if (expr === '$') return String(1337 + this.sessions.length)
    if (expr === '#') return env['#'] ?? '0'
    const v = env[expr] ?? env[`${expr}[0]`]
    if (v === undefined && env['-']?.includes('u') && /^\w+$/.test(expr)) throw new ScriptError(`${expr}: unbound variable`)
    if (v === undefined && expr === 'RANDOM') return String(Math.floor(Math.random() * 32768))
    if (v === undefined && expr === 'SECONDS') return '0'
    return v ?? ''
  }

  private expandMarks(text: string, session: Session, io: Io): string {
    return text.replace(VAR_RE, (_m, _q, expr: string) => this.expandExpr(expr, session, io)).split(ELEMENT).join(' ')
  }

  /** $variables and $(commands) in running text, where quotes mean nothing. */
  private expandText(text: string, session: Session, io: Io): string {
    let out = ''
    for (let i = 0; i < text.length; ) {
      if (text[i] === '\\' && '$`\\'.includes(text[i + 1] ?? ' ')) {
        out += text[i + 1]
        i += 2
        continue
      }
      const name = text[i] === '$' ? /^\$(\w+|[?@*#$!])/.exec(text.slice(i))?.[1] : undefined
      if (name !== undefined) {
        const id = /^\d/.test(name) ? name[0] : name
        out += this.expandExpr(id, session, io)
        i += 1 + id.length
      } else if (text[i] === '`' || (text[i] === '$' && /[({]/.test(text[i + 1] ?? ''))) {
        const end = skipPiece(text, i)
        out += this.expandExpr(text[i] === '`' ? `(${text.slice(i + 1, end - 1)})` : text.slice(i + 1, end), session, io)
        i = end
      } else out += text[i++]
    }
    return out
  }

  private expandWord(raw: string, session: Session, io: Io): string {
    return tokenize(raw, LATE, session.vfs.home)
      .map((t) => (t.type === 'word' ? this.expandMarks(t.word.text, session, io) : t.op))
      .join(' ')
  }

  private expandWords(words: Word[], session: Session, io: Io): string[] {
    const out: string[] = []
    for (const w of words) {
      let glob = w.glob
      let texts = [w.text]
      if (w.text.includes(VAR_MARK)) {
        if (/^[A-Za-z_]\w*(\[[^\]]*\])?\+?=/.test(w.text)) texts = [this.expandMarks(w.text, session, io)]
        else if ((w.text === `${VAR_MARK}"@${VAR_MARK}` || /^\u0000"\{\w+\[@\]\}\u0000$/.test(w.text)) && this.expandExpr(w.text.slice(2, -1), session, io) === '') texts = []
        else {
          const text = w.text.replace(VAR_RE, (_m, q: string, expr: string) => {
            const v = this.expandExpr(expr, session, io)
            if (q) return v
            if (/[*?]/.test(v)) glob = true
            return v.replace(/[ \t\n]+/g, SPLIT)
          })
          texts = text.split(/[\u0001\u0002]/)
          if (!w.quoted) texts = texts.filter(Boolean)
        }
      }
      const braces = !w.quoted && /\{[^{}]*(,|\.\.)[^{}]*\}/.test(w.text) ? texts.flatMap(expandBraces) : texts
      for (const text of braces) {
        const matches = glob ? this.glob(text, session) : []
        if (matches.length) out.push(...matches)
        else out.push(text)
      }
    }
    return out
  }

  /** Expands * and ? against the virtual filesystem (no match: the pattern stays as typed, like bash). */
  private glob(pattern: string, session: Session): string[] {
    const vfs = session.vfs
    const absolute = pattern.startsWith('/')
    const parts = pattern.split('/').filter((p, i) => p !== '' || i === 0)
    let paths: string[] = [absolute ? '/' : '']
    for (const part of parts) {
      if (part === '') continue
      const next: string[] = []
      for (const base of paths) {
        const join = (name: string) => (base === '' ? name : base === '/' ? `/${name}` : `${base}/${name}`)
        if (!/[*?]/.test(part)) {
          next.push(join(part))
          continue
        }
        const dirAbs = vfs.resolve(base || '.', session.cwd)
        let names: string[] = []
        try {
          names = vfs.listDir(dirAbs).map((n) => n.name)
        } catch {
          names = []
        }
        const re = globToRegExp(part)
        for (const n of names) if (re.test(n) && (part.startsWith('.') || !n.startsWith('.'))) next.push(join(n))
      }
      paths = next
    }
    return paths.filter((p) => p && vfs.lookup(vfs.resolve(p, session.cwd))).sort()
  }

  private netFor(session: Session): NetworkSpec {
    const net = this.lab.network
    const outside = (h: HostSpec): HostSpec => (h.ports.some((p) => p.local) ? { ...h, ports: h.ports.filter((p) => !p.local) } : h)
    if (!session.remote) return net.hosts.some((h) => h.internal || h.ports.some((p) => p.local)) ? { ...net, hosts: net.hosts.filter((h) => !h.internal).map(outside) } : net
    return {
      localIp: session.ip,
      gateway: net.gateway,
      self: net.hosts.find((h) => h.ip === session.ip),
      hosts: [
        ...net.hosts.filter((h) => h.ip !== session.ip).map(outside),
        { ip: net.localIp, hostname: this.lab.hostname, os: 'Linux', latencyMs: session.remote.host.latencyMs, ports: [] },
      ],
    }
  }

  private execPipeline(pipeline: Pipeline, session: Session, term: (text: string, delay?: number) => void, interactiveAllowed: boolean, onErr: (text: string, delay?: number) => void = term, shared: Stdin | null = null): number {
    const cmds = pipeline.commands
    let input: string | null = null
    let carryDelay = 0
    let code = 0
    for (let i = 0; i < cmds.length; i++) {
      const cmd = cmds[i]
      const last = i === cmds.length - 1
      const io: Io = { out: term, err: onErr, stdin: shared }
      let words = this.expandWords(cmd.words, session, io)
      const assigns: [string, string][] = []
      while (words.length && /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/.test(words[0])) {
        const w = words.shift() as string
        const eq = w.indexOf('=')
        const add = w[eq - 1] === '+'
        const name = w.slice(0, add ? eq - 1 : eq)
        assigns.push([name, add ? (session.env[name] ?? '') + w.slice(eq + 1) : w.slice(eq + 1)])
      }
      if (words.length && this.aliases[words[0]]) words = [...this.aliases[words[0]].split(' '), ...words.slice(1)]

      type Target = { kind: 'term' } | { kind: 'pipe' } | { kind: 'file'; abs: string; label: string } | { kind: 'null' } | { kind: 'err' }
      let stdout: Target = last ? { kind: 'term' } : { kind: 'pipe' }
      let stderr: Target = { kind: 'err' }
      let stdin = input
      let redirectFailed = false
      for (const r of cmd.redirects) {
        if (r.op === '2>&1') {
          stderr = stdout
          continue
        }
        if (r.op === '>&2') {
          stdout = stderr
          continue
        }
        if (r.op === '<<<') {
          stdin = `${this.expandMarks(r.target, session, io)}\n`
          continue
        }
        const target = r.target.startsWith(DOC_MARK) ? r.target : (this.expandWords([{ text: r.target, glob: /[*?]/.test(r.target), quoted: false }], session, io)[0] ?? r.target)
        if (r.op === '<') {
          stdin = this.readRedirect(target, session, io)
          if (stdin === null) redirectFailed = true
          continue
        }
        let t: Target
        if (target === '/dev/null') t = { kind: 'null' }
        else {
          const abs = session.vfs.resolve(target, session.cwd)
          try {
            if (r.op === '>' || r.op === '2>' || r.op === '&>') session.vfs.writeFile(abs, '')
            else session.vfs.writeFile(abs, '', true)
            t = { kind: 'file', abs, label: target }
          } catch (e) {
            onErr(`bash: ${target}: ${errMessage(e)}\n`)
            redirectFailed = true
            continue
          }
        }
        if (r.op === '>' || r.op === '>>') stdout = t
        else if (r.op.startsWith('&')) stdout = stderr = t
        else stderr = t
      }
      if (redirectFailed) {
        code = 1
        input = ''
        continue
      }
      if (!words.length) {
        for (const [k, v] of assigns) session.env[k] = v
        code = cmd.words.some((w) => w.text.includes(`${VAR_MARK}(`) || w.text.includes(`${VAR_MARK}"(`)) ? Number(session.env['?'] ?? 0) : 0
        input = ''
        continue
      }

      let pipeBuf = ''
      let pipeDelay = 0
      const files = new Map<string, string>()
      const write = (target: Target, text: string, delay: number) => {
        switch (target.kind) {
          case 'term':
            if (carryDelay) {
              delay += carryDelay
              carryDelay = 0
            }
            term(text, delay)
            break
          case 'err':
            onErr(text, delay)
            break
          case 'pipe':
            pipeBuf += text
            pipeDelay += delay
            break
          case 'file':
            files.set(target.abs, (files.get(target.abs) ?? '') + text)
            break
          case 'null':
            break
        }
      }
      // The first command shares the input of the loop, function or script it is in.
      const source: Stdin | null = input === null && stdin === null ? shared : { text: stdin ?? '' }
      let taken: string | null = null
      const ctx: CmdContext = {
        name: words[0],
        args: words.slice(1),
        get stdin() {
          if (source && taken === null) {
            taken = source.text
            source.text = ''
          }
          return taken
        },
        isTTY: stdout.kind === 'term' && !this.piped,
        interactive: interactiveAllowed && cmds.length === 1 && cmd.redirects.length === 0,
        out: (text, delay = 0) => write(stdout, text, delay),
        err: (text, delay = 0) => write(stderr, text, delay),
        session,
        net: this.netFor(session),
        shell: this,
      }
      const cwdBefore = session.cwd
      const before = assigns.map(([k]) => [k, session.env[k]] as const)
      for (const [k, v] of assigns) session.env[k] = v
      const outer = { tty: this.tty, stdin: this.stdin, running: this.running }
      this.tty = ctx.interactive || (this.tty && !interactiveAllowed && stdout.kind === 'term')
      this.stdin = source
      this.running = { name: ctx.name, args: ctx.args, cwd: cwdBefore }
      try {
        code = this.piping(stdout.kind !== 'term', () => this.dispatch(ctx))
      } catch (e) {
        if (e instanceof VfsError) {
          ctx.err(`${ctx.name}: ${e.message}\n`)
          code = 1
        } else throw e
      } finally {
        this.tty = outer.tty
        this.stdin = outer.stdin
        this.running = outer.running
        for (const [k, v] of before) {
          if (v === undefined) delete session.env[k]
          else session.env[k] = v
        }
      }
      for (const [abs, text] of files) {
        try {
          session.vfs.writeFile(abs, text, true)
        } catch (e) {
          term(`bash: ${abs}: ${errMessage(e)}\n`)
        }
      }
      if (last && carryDelay) term('', carryDelay)
      carryDelay = pipeDelay
      input = pipeBuf
      const deferred = this.mode.kind === 'ask' || this.mode.kind === 'line' || this.mode.kind === 'script' || this.mode.kind === 'ssh-confirm' || this.mode.kind === 'ssh-password'
      if (!deferred) this.emitCommand(ctx.name, ctx.args, cwdBefore, code, session)
    }
    return code
  }

  private emitCommand(name: string, args: string[], cwd: string, code: number, session = this.session) {
    this.emit({
      type: 'command',
      name,
      args,
      resolved: args.map((a) => (a.startsWith('-') || /^[a-z]+:\/\//i.test(a) ? a : session.vfs.resolve(a, cwd))),
      cwd,
      host: session.hostname,
      code,
    })
  }

  private dispatch(ctx: CmdContext): number {
    const name = ctx.name
    if (ctx.args.includes('--help') && MANUAL[name] && name !== 'curl') {
      ctx.out(usageText(name))
      return 0
    }
    const known = this.canned([name, ...ctx.args].join(' '), ctx.session, (t) => ctx.out(t))
    if (known !== null) return known
    const own = ctx.session.functions[name]
    if (own) return this.callFunction(own, ctx)
    if (name.includes('/')) return this.runPath(ctx)
    const node = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].map((d) => ctx.session.vfs.lookup(`${d}/${name}`)).find((n) => n?.kind === 'file')
    const suid = node?.mode[3] === 's' && ctx.session.uid !== 0
    const as = suid && node ? derive(ctx, { session: this.asUser(ctx.session, node.owner) }) : ctx
    const tool = ctx.session.machine.tools?.[name]
    if (tool !== undefined) return this.runTool(as, tool)
    const fn = this.commands[name]
    if (fn) return fn(as)
    if (node?.kind === 'file' && /[xs]/.test(node.mode[3]) && !node.content.startsWith('ELF')) {
      const dir = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].find((d) => ctx.session.vfs.lookup(`${d}/${name}`) === node)
      return this.runPath(derive(ctx, { name: `${dir}/${name}` }))
    }
    const canned = cannedFor(ctx.session.machine)
    if (canned?.names.has(name)) {
      const lines = [...canned.lines.keys()].filter((l) => l.split(' ')[0] === name)
      ctx.err(color.gray(`(simulator) In this lab, ${name} works with:\n${lines.slice(0, 14).map((l) => `  ${l}\n`).join('')}`))
      return 1
    }
    ctx.err(`${name}: command not found\n`)
    const suggestion = closestCommand(name, this.commandNames())
    if (suggestion) ctx.err(color.gray(`  (did you mean ${suggestion}?)`) + '\n')
    return 127
  }

  /** ./script.py, /bin/ls and friends. */
  private runPath(ctx: CmdContext): number {
    const vfs = ctx.session.vfs
    const abs = absPath(ctx, ctx.name)
    const node = vfs.lookup(abs)
    if (!node) {
      ctx.err(`bash: ${ctx.name}: No such file or directory\n`)
      return 127
    }
    if (node.kind === 'dir') {
      ctx.err(`bash: ${ctx.name}: Is a directory\n`)
      return 126
    }
    const base = abs.slice(abs.lastIndexOf('/') + 1)
    const canned = cannedFor(ctx.session.machine)
    // A program made by the lab's own compiler says which tool it is: "ELF\n@name".
    const made = /^ELF\S*\n(@\S+)/.exec(node.content)?.[1]
    const tool = ctx.session.machine.tools?.[made ?? base]
    if ((vfs.isDenied(abs) && !node.content.startsWith('ELF')) || !vfs.may(node, 'x')) {
      if (node.content.startsWith('ELF') && this.commands[base] && /^\/(usr\/)?s?bin\//.test(abs)) return this.commands[base](derive(ctx, { name: base }))
      ctx.err(`bash: ${ctx.name}: Permission denied\n`)
      return 126
    }
    const as = node.mode[3] === 's' && ctx.session.uid !== 0 ? derive(ctx, { session: this.asUser(ctx.session, node.owner) }) : ctx
    if (node.content.startsWith('ELF')) {
      if (tool !== undefined) return this.runTool(as, tool)
      const fn = this.commands[base]
      if (fn) return fn(derive(as, { name: base }))
      if (canned?.names.has(ctx.name)) {
        ctx.err(color.gray(`(simulator) In this lab, ${ctx.name} works with:\n${[...canned.lines.keys()].filter((l) => l.split(' ')[0] === ctx.name).slice(0, 14).map((l) => `  ${l}\n`).join('')}`))
        return 1
      }
      ctx.err(`bash: ${ctx.name}: cannot execute binary file: Exec format error\n`)
      return 126
    }
    const first = node.content.split('\n', 1)[0]
    if (/python/.test(first) || (base.endsWith('.py') && !first.startsWith('#!'))) {
      return this.python(derive(as, { name: 'python3', args: [ctx.name, ...ctx.args] }))
    }
    return this.runScript(node.content, as, ctx.name, ctx.args)
  }

  /** A script gets its own copy of the exported variables, and can't change ours. */
  private runScript(source: string, ctx: CmdContext, name: string, args: string[]): number {
    const s = ctx.session
    const env: Record<string, string> = {}
    for (const k of s.exports) if (s.env[k] !== undefined) env[k] = s.env[k]
    const child: Session = { ...s, env, exports: new Set(s.exports), functions: {} }
    this.setArgs(child.env, name, args)
    return this.runSource(source.replace(/^#!.*/, ''), child, ctx)
  }

  private runSource(source: string, session: Session, ctx: CmdContext): number {
    const io: Io = { out: ctx.out, err: ctx.err, stdin: this.stdin }
    try {
      return this.execScript(parseScript(source), session, io, false)
    } catch (e) {
      if (e instanceof ReturnSignal) return e.code
      if (!(e instanceof ScriptError)) throw e
      ctx.err(`${session.env['0'] ?? 'bash'}: ${e.message}\n`)
      return 2
    }
  }

  private setArgs(env: Record<string, string>, name: string | null, args: string[]) {
    for (const k of Object.keys(env)) if (/^\d+$/.test(k) && (k !== '0' || name !== null)) delete env[k]
    if (name !== null) env['0'] = name
    args.forEach((a, i) => (env[String(i + 1)] = a))
    env['#'] = String(args.length)
    env['@'] = args.join(ELEMENT)
  }

  private callFunction(fn: Session['functions'][string], ctx: CmdContext): number {
    const env = ctx.session.env
    const saved = Object.entries(env).filter(([k]) => /^(\d+|[#@])$/.test(k))
    const locals = this.locals
    this.locals = new Map()
    this.setArgs(env, null, ctx.args)
    try {
      return runCompound(fn.body, this.scriptHost(ctx.session), { out: ctx.out, err: ctx.err, stdin: this.stdin })
    } catch (e) {
      if (e instanceof ReturnSignal && !(e instanceof ExitSignal)) return e.code
      throw e
    } finally {
      for (const [k, v] of this.locals) {
        if (v === undefined) delete env[k]
        else env[k] = v
      }
      this.locals = locals
      this.setArgs(env, null, [])
      for (const [k, v] of saved) env[k] = v
    }
  }
  private locals: Map<string, string | undefined> | null = null

  /** Built-in commands that change the shell itself. */
  private builtins(): Record<string, CommandFn> {
    const count = (ctx: CmdContext) => Math.max(1, Number(ctx.args[0]) || 1)
    const test: CommandFn = (ctx) => {
      const args = [...ctx.args]
      if (ctx.name === '[' && args.pop() !== ']') {
        ctx.err('bash: [: missing `]\'\n')
        return 2
      }
      try {
        return evalTest(args, (p) => this.stat(p, ctx.session), false, ctx.session.env) ? 0 : 1
      } catch (e) {
        if (!(e instanceof ScriptError)) throw e
        ctx.err(`bash: ${e.message}\n`)
        return 2
      }
    }
    const bash: CommandFn = (ctx) => {
      const args = ctx.args.filter((a) => !/^-[eluxip]+$/.test(a) || a === '-c')
      const flags = ctx.args.filter((a) => /^-[eux]+$/.test(a)).join('').replace(/-/g, '')
      if (ctx.args[0] === '--version') {
        ctx.out('GNU bash, version 5.2.21(1)-release (x86_64-pc-linux-gnu)\n')
        return 0
      }
      if (args[0] === '-c') return this.runScript(args[1] ?? '', ctx, args[2] ?? 'bash', args.slice(3))
      if (args.length) {
        try {
          return this.runScript((flags ? `set -${flags}\n` : '') + ctx.session.vfs.readFile(absPath(ctx, args[0])), ctx, args[0], args.slice(1))
        } catch (e) {
          if (!(e instanceof VfsError)) throw e
          ctx.err(`bash: ${args[0]}: ${e.message}\n`)
          return 127
        }
      }
      if (ctx.stdin !== null) return this.runScript(ctx.stdin, ctx, 'bash', [])
      return this.openShell(ctx.session) ? 0 : 1
    }
    const local: CommandFn = (ctx) => {
      const flags = ctx.args.filter((a) => a.startsWith('-')).join('')
      for (const a of ctx.args.filter((x) => !x.startsWith('-'))) {
        const eq = a.indexOf('=')
        const name = eq < 0 ? a : a.slice(0, eq)
        if (this.locals && ctx.name !== 'readonly' && !this.locals.has(name)) this.locals.set(name, ctx.session.env[name])
        if (eq >= 0) ctx.session.env[name] = flags.includes('i') ? String(arith(a.slice(eq + 1), ctx.session.env)) : a.slice(eq + 1)
        else if (ctx.name === 'local') delete ctx.session.env[name]
        if (flags.includes('x')) ctx.session.exports.add(name)
      }
      return 0
    }
    const source: CommandFn = (ctx) => {
      const file = ctx.args[0]
      if (!file) {
        ctx.err(`bash: ${ctx.name}: filename argument required\n`)
        return 2
      }
      return this.runSource(ctx.session.vfs.readFile(absPath(ctx, file)), ctx.session, ctx)
    }
    const wrap: CommandFn = (ctx) => (ctx.args.length ? this.dispatch(derive(ctx, { name: ctx.args[0], args: ctx.args.slice(1) })) : 0)
    return {
      '[': test,
      test,
      bash,
      sh: bash,
      dash: bash,
      zsh: bash,
      source,
      '.': source,
      ':': () => 0,
      local,
      declare: local,
      readonly: local,
      read: (ctx) => this.read(ctx),
      mapfile: (ctx) => {
        const name = ctx.args.filter((a) => !a.startsWith('-'))[0] ?? 'MAPFILE'
        const { env } = ctx.session
        for (const k of Object.keys(env)) if (k.startsWith(`${name}[`)) delete env[k]
        const keep = ctx.args.some((a) => /^-\w*t/.test(a)) ? '' : '\n'
        for (let i = 0, line = this.stdin && takeLine(this.stdin); line !== null; i++, line = this.stdin && takeLine(this.stdin)) env[`${name}[${i}]`] = line + keep
        return 0
      },
      break: (ctx) => {
        throw new LoopControl('break', count(ctx))
      },
      continue: (ctx) => {
        throw new LoopControl('continue', count(ctx))
      },
      return: (ctx) => {
        throw new ReturnSignal(Number(ctx.args[0] ?? ctx.session.env['?'] ?? 0) % 256)
      },
      shift: (ctx) => {
        const env = ctx.session.env
        this.setArgs(env, null, (env['@'] ? env['@'].split(ELEMENT) : []).slice(count(ctx)))
        return 0
      },
      set: (ctx) => {
        const env = ctx.session.env
        for (let i = 0; i < ctx.args.length; i++) {
          const a = ctx.args[i]
          if (a === '--') {
            this.setArgs(env, null, ctx.args.slice(i + 1))
            break
          }
          if (/^-[a-z]+$/.test(a)) env['-'] = [...new Set((env['-'] ?? '') + a.slice(1).replace('o', ''))].join('')
          else if (/^\+[a-z]+$/.test(a)) env['-'] = (env['-'] ?? '').replace(new RegExp(`[${a.slice(1)}]`, 'g'), '')
        }
        return 0
      },
      eval: (ctx) => this.execLine(ctx.args.join(' '), ctx.session, ctx.out, false, ctx.err),
      let: (ctx) => {
        const v = ctx.args.map((a) => arith(a, ctx.session.env)).pop() ?? 0
        return v !== 0 ? 0 : 1
      },
      trap: () => 0,
      wait: () => 0,
      umask: (ctx) => {
        const { vfs } = ctx.session
        const [want] = ctx.args
        if (want === '-S') ctx.out(`u=${'rwx'},g=${modeString(0o777 & ~vfs.mask).slice(3, 6).replace(/-/g, '')},o=${modeString(0o777 & ~vfs.mask).slice(6).replace(/-/g, '')}\n`)
        else if (!want) ctx.out(vfs.mask.toString(8).padStart(4, '0') + '\n')
        else if (/^[0-7]{1,4}$/.test(want)) vfs.mask = parseInt(want, 8)
        else {
          ctx.err(`bash: umask: ${want}: octal number out of range\n`)
          return 1
        }
        return 0
      },
      exec: wrap,
      command: (ctx) => (ctx.args[0] === '-v' ? this.commands.which(derive(ctx, { name: 'which', args: ctx.args.slice(1) })) : wrap(ctx)),
      nohup: wrap,
      time: (ctx) => {
        const code = wrap(ctx)
        ctx.err('\nreal\t0m0.004s\nuser\t0m0.002s\nsys\t0m0.001s\n')
        return code
      },
      timeout: (ctx) => wrap(derive(ctx, { args: ctx.args.slice(1) })),
    }
  }

  private read(ctx: CmdContext): number {
    const env = ctx.session.env
    let raw = false
    let array: string | null = null
    let prompt = ''
    const names: string[] = []
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i]
      if (/^-[rs]*p$/.test(a)) prompt = ctx.args[++i] ?? ''
      else if (a === '-a') array = ctx.args[++i] ?? null
      else if (/^-[tndu]$/.test(a)) i++
      else if (a.startsWith('-')) raw ||= a.includes('r')
      else names.push(a)
    }
    const sep = env.IFS ?? ' \t\n'
    const assign = (line: string): number => {
      if (!raw) line = line.replace(/\\(.)/g, '$1')
      if (!names.length && !array) {
        env.REPLY = line
        return 0
      }
      const cls = sep ? new RegExp(`[${sep.replace(/[\]\\^-]/g, '\\$&')}]${/^\s+$/.test(sep) ? '+' : ''}`) : null
      if (cls && /^\s+$/.test(sep)) line = line.replace(/^\s+|\s+$/g, '')
      if (array) {
        ;(cls ? line.split(cls) : [line]).forEach((v, i) => (env[`${array}[${i}]`] = v))
        return 0
      }
      names.forEach((name, i) => {
        const m = cls && i < names.length - 1 ? cls.exec(line) : null
        env[name] = m ? line.slice(0, m.index) : line
        line = m ? line.slice(m.index + m[0].length) : ''
      })
      return 0
    }
    const input = this.stdin
    if (!input) {
      if (!this.tty) return 1
      return this.ask(prompt, ctx.args.some((a) => /^-[a-z]*s/.test(a)), assign)
    }
    const line = takeLine(input)
    if (line === null) return 1
    assign(line)
    return 0
  }

  /* ------------------------------ other accounts and machines ------------------------------ */

  asUser(session: Session, user: string): Session {
    if (session.user === user) return session
    const account = session.machine.accounts?.[user]
    const passwd = session.vfs.as('root', '/root').lookup('/etc/passwd')
    const row = passwd?.kind === 'file' ? new RegExp(`^${user}:[^:]*:(\\d+):\\d+:[^:]*:([^:]*)`, 'm').exec(passwd.content) : null
    const home = account?.home ?? row?.[2] ?? (user === 'root' ? '/root' : `/home/${user}`)
    const denied = account?.denied ?? (this.deniedOn(session) ?? []).filter((p) => p !== home && !p.startsWith(`${home}/`) && session.vfs.lookup(p)?.owner !== user)
    const env = { ...this.baseEnv(user, home, session.hostname), PWD: session.cwd }
    return {
      ...session,
      vfs: session.vfs.as(user, home, denied),
      user,
      uid: user === 'root' ? 0 : row ? Number(row[1]) : 1001,
      env,
      exports: new Set(Object.keys(env)),
      functions: {},
      nested: true,
    }
  }

  private deniedOn(session: Session): string[] | undefined {
    return session.machine === this.lab ? this.lab.denied : this.lab.network.hosts.find((h) => h.ssh === session.machine)?.ssh?.denied
  }

  openShell(session: Session): boolean {
    if (!this.tty) return false
    this.sessions.push({ ...session, env: { ...session.env }, nested: true })
    return true
  }

  ask(prompt: string, masked: boolean, done: (answer: string) => number): number {
    this.term(prompt)
    this.mode = { kind: 'ask', masked, done, ...this.running }
    return 0
  }

  connect(line: Line) {
    this.term(line.banner)
    this.mode = { kind: 'line', line, ...this.running }
  }

  runArgs(name: string, args: string[], ctx: CmdContext, session: Session): number {
    const cwd = session.cwd
    const code = this.dispatch(derive(ctx, { name, args, session }))
    if (this.mode.kind === 'shell') this.emitCommand(name, args, cwd, code, session)
    return code
  }

  /** The account a service on a lab host runs as, with that machine's own files. */
  private hostSession(host: HostSpec, user: string): Session {
    const spec = host.ssh
    let m = this.machines.get(host.ip)
    if (!m) {
      m = { vfs: new Vfs(spec?.filesystem ?? {}, { user: 'root', home: '/root', modes: spec?.modes, owners: spec?.owners, sizes: spec?.sizes, ages: spec?.ages }), state: new Map() }
      this.machines.set(host.ip, m)
    }
    const home = spec?.users[user]?.home ?? (user === 'root' ? '/root' : user === 'www-data' ? '/var/www' : `/home/${user}`)
    const passwd = m.vfs.lookup('/etc/passwd')
    const row = passwd?.kind === 'file' ? new RegExp(`^${user}:[^:]*:(\\d+):`, 'm').exec(passwd.content) : null
    const env = this.baseEnv(user, home, host.hostname)
    const denied = (spec?.denied ?? []).filter((p) => p !== home && !p.startsWith(`${home}/`) && m.vfs.lookup(p)?.owner !== user)
    return {
      vfs: m.vfs.as(user, home, denied),
      hostname: host.hostname,
      user,
      uid: user === 'root' ? 0 : row ? Number(row[1]) : user === 'www-data' ? 33 : 1001,
      ip: host.ip,
      kernel: /GNU\/Linux (\S+)/.exec(spec?.motd ?? '')?.[1] ?? '6.8.0-generic',
      cwd: m.vfs.lookup(home) ? home : '/',
      oldPwd: home,
      env,
      exports: new Set(Object.keys(env)),
      functions: {},
      machine: spec ?? {},
      state: m.state,
      remote: { host, via: host.ip },
    }
  }

  /* ------------------------------ lab tools ------------------------------ */

  private runTool(ctx: CmdContext, source: string): number {
    // `=name`: the same program under a second name (it sees which one in sys.argv[0]).
    if (/^=[\w.@-]+$/.test(source)) source = ctx.session.machine.tools?.[source.slice(1)] ?? ''
    const name = ctx.name.slice(ctx.name.lastIndexOf('/') + 1)
    return this.runPython(derive(ctx, { name }), source, name, [name, ...ctx.args])
  }

  /* ------------------------------ built-ins needing shell internals ------------------------------ */

  private man(ctx: CmdContext): number {
    const name = ctx.args.find((a) => !a.startsWith('-'))
    if (!name) {
      ctx.err('What manual page do you want?\nFor example, try \'man man\'.\n')
      return 1
    }
    const page = manPage(name)
    if (!page) {
      ctx.err(`No manual entry for ${name}\n`)
      return 16
    }
    ctx.out(page)
    return 0
  }

  private typeCmd(ctx: CmdContext): number {
    let code = 0
    for (const name of ctx.args) {
      if (this.aliases[name]) ctx.out(`${name} is aliased to \`${this.aliases[name]}'\n`)
      else if (BUILTIN_NAMES.has(name)) ctx.out(`${name} is a shell builtin\n`)
      else if (this.commands[name]) ctx.out(`${name} is /usr/bin/${name}\n`)
      else {
        ctx.err(`bash: type: ${name}: not found\n`)
        code = 1
      }
    }
    return code
  }

  private exit(ctx: CmdContext): number {
    const code = ctx.args[0] && /^\d+$/.test(ctx.args[0]) ? Number(ctx.args[0]) % 256 : 0
    const s = ctx.session
    if (s !== this.session || !this.tty) throw new ExitSignal(ctx.args.length ? code : Number(s.env['?'] ?? 0))
    if (s.nested && this.sessions.length > 1) {
      ctx.out('exit\n')
      this.sessions.pop()
      return code
    }
    if (s.remote && this.sessions.length > 1) {
      ctx.out(`logout\nConnection to ${s.remote.via} closed.\n`)
      this.sessions.pop()
      this.emit({ type: 'ssh-logout', host: s.hostname })
      return code
    }
    ctx.out('logout\n')
    this.emit({ type: 'exit' })
    ctx.out(color.gray("(This is your own lab machine, so there's nowhere to log out to. The terminal stays open.)") + '\n')
    return code
  }

  /* ------------------------------ Python ------------------------------ */

  private pyHost(session: Session, write: (t: string) => void, argv: string[], stdin?: PyHost['stdin']): PyHost {
    const vfs = session.vfs
    const abs = (p: string) => vfs.resolve(p, session.cwd)
    const fail = (e: unknown, p: string): never => {
      if (e instanceof VfsError) {
        const [type, errno] = PY_ERRNO[e.code] ?? ['OSError', 5]
        throw new PyException(type, `[Errno ${errno}] ${e.message}: '${p}'`)
      }
      throw e
    }
    let undo: Map<string, string | null> | null = null
    let stateBefore: Map<string, string> | null = null
    return {
      write,
      stdin,
      cwd: session.cwd,
      env: session.env,
      argv,
      readFile: (p) => {
        try {
          return vfs.readFile(abs(p))
        } catch (e) {
          return fail(e, p)
        }
      },
      writeFile: (p, content, append) => {
        const a = abs(p)
        if (undo && !undo.has(a)) {
          const n = vfs.lookup(a)
          undo.set(a, n?.kind === 'file' ? n.content : null)
        }
        try {
          vfs.writeFile(a, content, append)
        } catch (e) {
          fail(e, p)
        }
      },
      listDir: (p) => {
        try {
          return vfs.listDir(abs(p)).map((n) => n.name)
        } catch (e) {
          return fail(e, p)
        }
      },
      isDir: (p) => vfs.lookup(abs(p))?.kind === 'dir',
      exists: (p) => vfs.lookup(abs(p)) !== null,
      remove: (p) => {
        const a = abs(p)
        const node = vfs.lookup(a)
        if (undo && !undo.has(a) && node?.kind === 'file') undo.set(a, node.content)
        try {
          vfs.remove(a, false)
        } catch (e) {
          fail(e, p)
        }
      },
      makeDirs: (p) => {
        const parts = abs(p).split('/').slice(1)
        parts.forEach((_, i) => {
          const dir = '/' + parts.slice(0, i + 1).join('/')
          try {
            if (!vfs.lookup(dir)) vfs.mkdir(dir)
          } catch (e) {
            fail(e, p)
          }
        })
      },
      chmod: (p, bits) => {
        try {
          vfs.chmod(abs(p), vfs.stat(abs(p)).mode[0] + modeString(bits))
        } catch (e) {
          fail(e, p)
        }
      },
      begin: () => {
        undo = new Map()
        stateBefore = new Map(session.state)
      },
      commit: () => {
        undo = null
      },
      rollback: () => {
        if (stateBefore) {
          session.state.clear()
          for (const [k, v] of stateBefore) session.state.set(k, v)
        }
        if (!undo) return
        for (const [a, prev] of undo) {
          try {
            if (prev === null) vfs.remove(a, false)
            else vfs.writeFile(a, prev)
          } catch {
            /* best effort */
          }
        }
        undo = null
      },
    }
  }

  /** A Python host for the Code Sandbox: the learner's own machine, always running from their home folder. */
  createPyHost(write: (t: string) => void, argv: string[]): PyHost {
    const s = this.sessions[0]
    return this.pyHost({ ...s, cwd: s.vfs.home }, write, argv)
  }

  /** Writes a file into the learner's home directory on their own machine; returns the ~/ path. */
  saveToHome(name: string, content: string): string {
    const s = this.sessions[0]
    const abs = s.vfs.resolve(name, s.vfs.home)
    s.vfs.writeFile(abs, content)
    return s.vfs.display(abs)
  }

  private python(ctx: CmdContext): number {
    const args = ctx.args
    if (args[0] === '-V' || args[0] === '--version') {
      ctx.out('Python 3.12.3\n')
      return 0
    }
    if (args[0] === '-h') {
      ctx.out(usageText('python3'))
      return 0
    }
    if (args[0] === '-m') {
      ctx.err(`/usr/bin/python3: No module named ${args[1] ?? ''}\n`)
      return 1
    }
    if (args[0] === '-c') {
      if (args[1] === undefined) {
        ctx.err('Argument expected for the -c option\nusage: python3 [option] ... [-c cmd | -m mod | file | -] [arg] ...\n')
        return 2
      }
      return this.runPython(ctx, args[1], '<string>', ['-c', ...args.slice(2)])
    }
    if (!args.length) {
      const piped = ctx.stdin
      if (piped !== null) return this.runPython(ctx, piped, '<stdin>', [''])
      if (!ctx.interactive) return 0
      ctx.out(REPL_BANNER)
      this.mode = { kind: 'python', repl: new PythonRepl(this.pyHost(ctx.session, (t) => this.term(t), [''])) }
      return 0
    }
    const file = args[0]
    const abs = absPath(ctx, file)
    let source: string
    try {
      source = ctx.session.vfs.readFile(abs)
    } catch (e) {
      if (e instanceof VfsError && e.code === 'EISDIR') {
        ctx.err(`/usr/bin/python3: can't find '__main__' module in '${abs}'\n`)
        return 1
      }
      const errno = e instanceof VfsError ? (PY_ERRNO[e.code]?.[1] ?? 2) : 2
      ctx.err(`python3: can't open file '${abs}': [Errno ${errno}] ${errMessage(e)}\n`)
      return 2
    }
    return this.runPython(ctx, source, file, args)
  }

  /** Runs a program, stopping to wait for the learner whenever it calls input(). */
  private runPython(ctx: CmdContext, source: string, filename: string, argv: string[]): number {
    const input = this.stdin
    if (ctx.interactive && !input) {
      const script = new InteractiveScript(source, this.pyHost(ctx.session, (t) => this.term(t), argv), { filename })
      const status = script.start()
      if (status.state === 'done') return status.exitCode
      this.mode = {
        kind: 'script',
        script,
        event: { type: 'command', name: ctx.name, args: ctx.args, resolved: [], cwd: ctx.session.cwd, host: ctx.session.hostname },
      }
      return 0
    }
    return runPythonScript(source, this.pyHost(ctx.session, (t) => ctx.out(t), argv, () => (input ? takeLine(input) : null)), { filename }).exitCode
  }

  private finishScript(mode: Extract<Mode, { kind: 'script' }>, status: { state: 'done'; exitCode: number } | { state: 'input' }) {
    if (status.state === 'input') return
    this.mode = { kind: 'shell' }
    const s = this.session
    s.env['?'] = String(status.exitCode)
    this.emitCommand(mode.event.name, mode.event.args, mode.event.cwd, status.exitCode, s)
  }

  /* ------------------------------ SSH ------------------------------ */

  private ssh(ctx: CmdContext): number {
    let port = 22
    let user: string | null = null
    let dest: string | undefined
    const rest: string[] = []
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i]
      if (dest) {
        rest.push(a)
        continue
      }
      if (a === '-p') port = Number(ctx.args[++i])
      else if (a === '-l') user = ctx.args[++i] ?? null
      else if (a === '-o' || a === '-i' || a === '-F' || a === '-J') {
        if (a === '-i') ctx.err(`Warning: Identity file ${ctx.args[i + 1]} not accessible: No such file or directory.\n`)
        i++
      } else if (/^-[46AaCfGgKkMNnqsTtVvXxYy]+$/.test(a)) continue
      else if (a.startsWith('-')) {
        ctx.err(`ssh: illegal option -- ${a.slice(1, 2)}\n`)
        return 255
      } else dest = a
    }
    if (!dest) {
      ctx.err('usage: ssh [-46AaCfGgKkMNnqsTtVvXxYy] [-B bind_interface] [-b bind_address]\n           [-c cipher_spec] [-D [bind_address:]port] [-E log_file]\n           [-e escape_char] [-F configfile] [-I pkcs11] [-i identity_file]\n           [-J destination] [-L address] [-l login_name] [-m mac_spec]\n           [-O ctl_cmd] [-o option] [-P tag] [-p port] [-R address]\n           [-S ctl_path] [-W host:port] [-w local_tun[:remote_tun]]\n           destination [command [argument ...]]\n')
      return 255
    }
    const at = dest.lastIndexOf('@')
    const target = at >= 0 ? dest.slice(at + 1) : dest
    const login = at >= 0 ? dest.slice(0, at) : (user ?? ctx.session.user)
    const r = resolveTarget(ctx.net, ctx.session.hostname, target)
    if (!r) {
      ctx.err(`ssh: Could not resolve hostname ${target}: Name or service not known\n`)
      return 255
    }
    if (!isUp(r)) {
      ctx.err(`ssh: connect to host ${target} port ${port}: No route to host\n`)
      return 255
    }
    const host = r.host
    if (!host || r.self || !host.ports.some((p) => p.port === port && p.proto === 'tcp')) {
      ctx.err(`ssh: connect to host ${target} port ${port}: Connection refused\n`)
      return 255
    }
    if (!host.ssh || host.ports.find((p) => p.port === port)?.service !== 'ssh') {
      ctx.err(`kex_exchange_identification: Connection closed by remote host\nConnection closed by ${r.ip} port ${port}\n`)
      return 255
    }
    if (!ctx.interactive) {
      ctx.err(`Pseudo-terminal will not be allocated because stdin is not a terminal.\n${login}@${target}: Permission denied (publickey,password).\n`)
      return 255
    }
    const attempt: SshAttempt = { user: login, target, resolved: r, host, command: rest.length ? rest.join(' ') : null, args: ctx.args, cwd: ctx.session.cwd }
    const known = this.knownHosts(ctx.session)
    if (known.some((line) => line.split(' ')[0].split(',').includes(target) || line.split(' ')[0].split(',').includes(r.ip))) {
      this.term(`${login}@${target}'s password: `)
      this.mode = { kind: 'ssh-password', ssh: attempt, tries: 0 }
      return 0
    }
    this.term(
      `The authenticity of host '${target} (${r.ip})' can't be established.\n` +
        `ED25519 key fingerprint is ${sshFingerprint(r.ip)}.\n` +
        'This key is not known by any other names.\n' +
        'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
    )
    this.mode = { kind: 'ssh-confirm', ssh: attempt }
    return 0
  }

  private knownHosts(session: Session): string[] {
    try {
      return splitLines(session.vfs.readFile(`${session.vfs.home}/.ssh/known_hosts`))
    } catch {
      return []
    }
  }

  private sshConfirm(ssh: SshAttempt, line: string) {
    const answer = line.trim()
    if (answer.toLowerCase() === 'yes' || answer === sshFingerprint(ssh.resolved.ip)) {
      this.term(`Warning: Permanently added '${ssh.target}' (ED25519) to the list of known hosts.\n`)
      const s = this.session
      try {
        if (!s.vfs.lookup(`${s.vfs.home}/.ssh`)) s.vfs.mkdir(`${s.vfs.home}/.ssh`)
        const key = sshFingerprint(`key:${ssh.resolved.ip}`).slice(7)
        s.vfs.writeFile(`${s.vfs.home}/.ssh/known_hosts`, `${ssh.target === ssh.resolved.ip ? ssh.target : `${ssh.target},${ssh.resolved.ip}`} ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${key}\n`, true)
      } catch {
        /* home not writable: ssh still connects */
      }
      this.term(`${ssh.user}@${ssh.target}'s password: `)
      this.mode = { kind: 'ssh-password', ssh, tries: 0 }
      return
    }
    if (answer.toLowerCase() === 'no') {
      this.term('Host key verification failed.\n')
      this.mode = { kind: 'shell' }
      this.session.env['?'] = '255'
      this.emitCommand('ssh', ssh.args, ssh.cwd, 255)
      return
    }
    this.term("Please type 'yes', 'no' or the fingerprint: ")
  }

  private sshPassword(mode: Extract<Mode, { kind: 'ssh-password' }>, password: string) {
    const { ssh } = mode
    const account = ssh.host.ssh?.users[ssh.user]
    if (!account || account.password !== password) {
      mode.tries++
      if (mode.tries >= 3) {
        this.term(`${ssh.user}@${ssh.target}: Permission denied (publickey,password).\n`)
        this.mode = { kind: 'shell' }
        this.session.env['?'] = '255'
        this.emitCommand('ssh', ssh.args, ssh.cwd, 255)
        return
      }
      this.term(`Permission denied, please try again.\n${ssh.user}@${ssh.target}'s password: `)
      return
    }
    const origin = this.session
    const remote = this.remoteSession(ssh.host, ssh.user, account.home, ssh.target)
    this.mode = { kind: 'shell' }
    if (ssh.command) {
      const code = this.execLine(ssh.command, remote, this.term, false)
      origin.env['?'] = String(code)
      this.emitCommand('ssh', ssh.args, ssh.cwd, code, origin)
      return
    }
    this.term(ssh.host.ssh?.motd ?? `Welcome to ${ssh.host.os}\n`)
    this.sessions.push(remote)
    origin.env['?'] = '0'
    this.emitCommand('ssh', ssh.args, ssh.cwd, 0, origin)
    this.emit({ type: 'ssh-login', host: ssh.host.hostname, ip: ssh.host.ip, user: ssh.user })
  }

  private remoteSession(host: HostSpec, user: string, home: string, via: string): Session {
    const s = this.hostSession(host, user)
    if (!s.vfs.lookup(home)) s.vfs.force(`${home}/.profile`, '', null, user)
    return { ...s, cwd: home, remote: { host, via } }
  }

  /* ------------------------------ tab completion ------------------------------ */

  complete(line: string): Completion {
    if (this.mode.kind !== 'shell') return { line, candidates: [] }
    let start = 0
    let quote: string | null = null
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (quote) {
        if (c === quote) quote = null
      } else if (c === '"' || c === "'") quote = c
      else if (c === ' ' || c === '|' || c === ';' || c === '&' || c === '<' || c === '>') start = i + 1
    }
    const word = line.slice(start)
    const before = line.slice(0, start)
    const commandPosition = /(^|[|;&])\s*$/.test(before)
    const s = this.session
    let options: { name: string; full: string; dir: boolean }[]
    if (commandPosition && !word.includes('/')) {
      options = this.commandNames()
        .filter((c) => c.startsWith(word))
        .map((c) => ({ name: c, full: c, dir: false }))
    } else {
      const unquoted = word.replace(/^['"]/, '').replace(/\\ /g, ' ')
      const slash = unquoted.lastIndexOf('/')
      const dirPart = slash >= 0 ? unquoted.slice(0, slash + 1) : ''
      const prefix = unquoted.slice(slash + 1)
      let entries: { name: string; kind: string }[] = []
      try {
        entries = s.vfs.listDir(s.vfs.resolve(dirPart || '.', s.cwd))
      } catch {
        entries = []
      }
      options = entries
        .filter((n) => n.name.startsWith(prefix) && (prefix.startsWith('.') || !n.name.startsWith('.')))
        .map((n) => ({ name: n.name + (n.kind === 'dir' ? '/' : ''), full: dirPart + n.name, dir: n.kind === 'dir' }))
    }
    const escape = (t: string) => t.replace(/ /g, '\\ ')
    if (options.length === 1) {
      const o = options[0]
      return { line: before + escape(o.full) + (o.dir ? '/' : ' '), candidates: [] }
    }
    if (options.length > 1) {
      let common = options[0].full
      for (const o of options) while (!o.full.startsWith(common)) common = common.slice(0, -1)
      const currentLen = word.replace(/^['"]/, '').replace(/\\ /g, ' ').length
      if (common.length > currentLen) return { line: before + escape(common), candidates: [] }
      return { line, candidates: options.map((o) => o.name) }
    }
    return { line, candidates: [] }
  }
}
