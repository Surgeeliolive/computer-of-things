// The simulated Linux shell: sessions (local + SSH), pipelines, redirects, prompts, Python and tab completion.
import type { HostSpec, LabSpec, NetworkSpec } from '../../types/content'
import { InteractiveScript, PythonRepl, REPL_BANNER, runPythonScript, type PyHost } from '../python'
import { PyException } from '../python/values'
import { color } from './ansi'
import { FILE_COMMANDS, absPath, cat, errMessage, splitLines } from './commands'
import type { CmdContext, CommandFn, Session, ShellApi, ShellEvent } from './context'
import { MANUAL, helpText, manPage, usageText } from './manual'
import { NET_COMMANDS } from './netcommands'
import { isUp, resolveTarget, sshFingerprint, type Resolved } from './network'
import { ParseError, parse, type Pipeline, type Word } from './parser'
import { Vfs, VfsError, globToRegExp } from './vfs'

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
const LATE_ENV = new Proxy({} as Record<string, string>, {
  get: (_target, prop) => (typeof prop === 'string' ? `${VAR_MARK}${prop}${VAR_MARK}` : undefined),
})
const VAR_RE = /\u0000([^\u0000]*)\u0000/g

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

  constructor(lab: LabSpec) {
    this.lab = lab
    const vfs = new Vfs(lab.filesystem, { user: lab.user, home: lab.home, denied: lab.denied })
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
        env: this.baseEnv(lab.user, lab.home, lab.hostname),
        remote: null,
      },
    ]
    this.commands = {
      ...FILE_COMMANDS,
      ...NET_COMMANDS,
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
        const s = this.session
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
    return this.mode.kind === 'ssh-password'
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
    return [...Object.keys(this.commands), ...Object.keys(this.aliases)].sort()
  }

  isCommand(name: string): boolean {
    return name in this.commands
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
        this.execLine(line, this.session, this.term, true)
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
        this.execLine('exit', this.session, this.term, true)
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

  private execLine(line: string, session: Session, term: (text: string, delay?: number) => void, interactive: boolean): number {
    if (/^\s*THM\{[^}]*\}\s*$/.test(line)) {
      term(`${color.yellow('That looks like a flag!')} Paste it into the answer box next to the question, not into the terminal.\n`)
      session.env['?'] = '127'
      return 127
    }
    let items
    try {
      items = parse(line, LATE_ENV, session.vfs.home)
    } catch (e) {
      if (!(e instanceof ParseError)) throw e
      term(`bash: ${e.message}\n`)
      session.env['?'] = '2'
      return 2
    }
    let code = Number(session.env['?'] ?? 0)
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.op === '&&' && code !== 0) continue
      if (item.op === '||' && code === 0) continue
      code = this.execPipeline(item.pipeline, session, term, interactive && i === items.length - 1)
      session.env['?'] = String(code)
      if (this.mode.kind !== 'shell' || this.session !== session) break
    }
    return code
  }

  private expandWords(words: Word[], session: Session): string[] {
    const out: string[] = []
    for (const w of words) {
      const text = w.text.includes(VAR_MARK) ? w.text.replace(VAR_RE, (_m, name: string) => session.env[name] ?? '') : w.text
      if (!w.glob) {
        out.push(text)
        continue
      }
      const matches = this.glob(text, session)
      if (matches.length) out.push(...matches)
      else out.push(text)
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
    if (!session.remote) return net
    return {
      localIp: session.ip,
      gateway: net.gateway,
      hosts: [
        ...net.hosts.filter((h) => h.ip !== session.ip),
        { ip: net.localIp, hostname: this.lab.hostname, os: 'Linux', latencyMs: session.remote.host.latencyMs, ports: [] },
      ],
    }
  }

  private execPipeline(pipeline: Pipeline, session: Session, term: (text: string, delay?: number) => void, interactiveAllowed: boolean): number {
    const cmds = pipeline.commands
    let input: string | null = null
    let carryDelay = 0
    let code = 0
    for (let i = 0; i < cmds.length; i++) {
      const cmd = cmds[i]
      const last = i === cmds.length - 1
      let words = this.expandWords(cmd.words, session)
      const assigns: [string, string][] = []
      while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
        const w = words.shift() as string
        const eq = w.indexOf('=')
        assigns.push([w.slice(0, eq), w.slice(eq + 1)])
      }
      if (words.length && this.aliases[words[0]]) words = [...this.aliases[words[0]].split(' '), ...words.slice(1)]

      type Target = { kind: 'term' } | { kind: 'pipe' } | { kind: 'file'; abs: string; label: string } | { kind: 'null' }
      let stdout: Target = last ? { kind: 'term' } : { kind: 'pipe' }
      let stderr: Target = { kind: 'term' }
      let stdin = input
      let redirectFailed = false
      for (const r of cmd.redirects) {
        if (r.op === '2>&1') {
          stderr = stdout
          continue
        }
        const target = this.expandWords([{ text: r.target, glob: /[*?]/.test(r.target) }], session)[0] ?? r.target
        if (r.op === '<') {
          try {
            stdin = session.vfs.readFile(session.vfs.resolve(target, session.cwd))
          } catch (e) {
            term(`bash: ${target}: ${errMessage(e)}\n`)
            redirectFailed = true
          }
          continue
        }
        let t: Target
        if (target === '/dev/null') t = { kind: 'null' }
        else {
          const abs = session.vfs.resolve(target, session.cwd)
          try {
            if (r.op === '>' || r.op === '2>') session.vfs.writeFile(abs, '')
            else session.vfs.writeFile(abs, '', true)
            t = { kind: 'file', abs, label: target }
          } catch (e) {
            term(`bash: ${target}: ${errMessage(e)}\n`)
            redirectFailed = true
            continue
          }
        }
        if (r.op === '>' || r.op === '>>') stdout = t
        else stderr = t
      }
      if (redirectFailed) {
        code = 1
        input = ''
        continue
      }
      if (!words.length) {
        for (const [k, v] of assigns) session.env[k] = v
        code = 0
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
      const ctx: CmdContext = {
        name: words[0],
        args: words.slice(1),
        stdin,
        isTTY: stdout.kind === 'term',
        interactive: interactiveAllowed && cmds.length === 1 && cmd.redirects.length === 0,
        out: (text, delay = 0) => write(stdout, text, delay),
        err: (text, delay = 0) => write(stderr, text, delay),
        session,
        net: this.netFor(session),
        shell: this,
      }
      const cwdBefore = session.cwd
      try {
        code = this.dispatch(ctx)
      } catch (e) {
        if (e instanceof VfsError) {
          ctx.err(`${ctx.name}: ${e.message}\n`)
          code = 1
        } else throw e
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
      const deferred = this.mode.kind === 'script' || this.mode.kind === 'ssh-confirm' || this.mode.kind === 'ssh-password'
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
    if (name.includes('/')) return this.runPath(ctx)
    const fn = this.commands[name]
    if (fn) return fn(ctx)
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
    if (vfs.isDenied(abs) || node.mode[3] !== 'x') {
      if (node.content.startsWith('ELF') && this.commands[base] && /^\/(usr\/)?s?bin\//.test(abs)) return this.commands[base]({ ...ctx, name: base })
      ctx.err(`bash: ${ctx.name}: Permission denied\n`)
      return 126
    }
    if (node.content.startsWith('ELF')) {
      const fn = this.commands[base]
      if (fn) return fn({ ...ctx, name: base })
      ctx.err(`bash: ${ctx.name}: cannot execute binary file: Exec format error\n`)
      return 126
    }
    const first = node.content.split('\n', 1)[0]
    if (/python/.test(first) || (base.endsWith('.py') && !first.startsWith('#!'))) {
      return this.python({ ...ctx, name: 'python3', args: [ctx.name, ...ctx.args] })
    }
    let code = 0
    for (const line of node.content.split('\n')) {
      if (!line.trim() || line.trim().startsWith('#')) continue
      code = this.execLine(line, ctx.session, (t, d) => ctx.out(t, d), false)
    }
    return code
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
    if (s.remote && s === this.session && this.sessions.length > 1) {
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

  private pyHost(session: Session, write: (t: string) => void, argv: string[], stdin?: string[]): PyHost {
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
      begin: () => {
        undo = new Map()
      },
      commit: () => {
        undo = null
      },
      rollback: () => {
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
    const stdinLines = ctx.stdin === null ? undefined : splitLines(ctx.stdin)
    const run = (source: string, filename: string, argv: string[], stdin?: string[]): number => {
      if (ctx.interactive && ctx.stdin === null) {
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
      return runPythonScript(source, this.pyHost(ctx.session, (t) => ctx.out(t), argv, stdin ?? []), { filename }).exitCode
    }
    if (args[0] === '-c') {
      if (args[1] === undefined) {
        ctx.err('Argument expected for the -c option\nusage: python3 [option] ... [-c cmd | -m mod | file | -] [arg] ...\n')
        return 2
      }
      return run(args[1], '<string>', ['-c', ...args.slice(2)], stdinLines)
    }
    if (!args.length) {
      if (ctx.stdin !== null) return run(ctx.stdin, '<stdin>', [''], [])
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
    return run(source, file, args, stdinLines)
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
    const spec = host.ssh as NonNullable<HostSpec['ssh']>
    const vfs = new Vfs(spec.filesystem, { user, home, denied: spec.denied })
    const passwd = typeof spec.filesystem.etc === 'object' ? spec.filesystem.etc.passwd : undefined
    const uidMatch = typeof passwd === 'string' ? new RegExp(`^${user}:[^:]*:(\\d+):`, 'm').exec(passwd) : null
    const kernel = /GNU\/Linux (\S+)/.exec(spec.motd ?? '')?.[1] ?? '6.8.0-generic'
    return {
      vfs,
      hostname: host.hostname,
      user,
      uid: uidMatch ? Number(uidMatch[1]) : 1001,
      ip: host.ip,
      kernel,
      cwd: home,
      oldPwd: home,
      env: this.baseEnv(user, home, host.hostname),
      remote: { host, via },
    }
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
