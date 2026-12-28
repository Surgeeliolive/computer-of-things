// Types shared by the shell and the command implementations.
import type { HostSpec, MachineSpec, NetworkSpec } from '../../types/content'
import type { ScriptHost } from './script'
import type { Vfs } from './vfs'

export interface Session {
  vfs: Vfs
  hostname: string
  user: string
  uid: number
  ip: string
  kernel: string
  cwd: string
  oldPwd: string
  env: Record<string, string>
  /** Names passed on to programs and scripts (set by `export`). */
  exports: Set<string>
  functions: ScriptHost['functions']
  machine: MachineSpec
  /** What the lab's own tools remember between runs. */
  state: Map<string, string>
  /** A shell opened inside another one on the same machine (su, sudo -s, bash). */
  nested?: boolean
  /** Set for SSH sessions: the machine we are logged into. */
  remote: { host: HostSpec; via: string } | null
}

export type ShellEvent =
  | {
      type: 'command'
      name: string
      args: string[]
      /** Each argument resolved as a path against the cwd (for objective matching). */
      resolved: string[]
      cwd: string
      host: string
      code: number
    }
  | { type: 'ssh-login'; host: string; ip: string; user: string }
  | { type: 'ssh-logout'; host: string }
  | { type: 'exit' }

export interface CmdContext {
  name: string
  args: string[]
  /** Piped or redirected input; null when reading from the terminal. Reading it uses it up. */
  readonly stdin: string | null
  /** stdout is the terminal (not a pipe or a file): enables colours and column layout. */
  isTTY: boolean
  /** The command owns the terminal (last in the line, no pipes or redirects) and may prompt. */
  interactive: boolean
  out(text: string, delay?: number): void
  err(text: string, delay?: number): void
  session: Session
  net: NetworkSpec
  shell: ShellApi
}

export interface ShellApi {
  readonly history: string[]
  columns: number
  clearScreen(): void
  emit(event: ShellEvent): void
  aliases: Record<string, string>
  commandNames(): string[]
  isCommand(name: string): boolean
  /** Runs a full command line in the given session (used by shell scripts and ssh host commands). */
  runLine(line: string, session: Session, out: (text: string, delay?: number) => void): number
  /** Runs one command with ready-made arguments, as that session. */
  runArgs(name: string, args: string[], ctx: CmdContext, session: Session): number
  /** The same session with another account's rights. */
  asUser(session: Session, user: string): Session
  /** Opens a shell the learner types into next. False when the terminal is busy. */
  openShell(session: Session): boolean
  /** Asks one question in the terminal and continues with the answer. */
  ask(prompt: string, masked: boolean, done: (answer: string) => number): number
  /** An open connection that gets everything typed from now on. */
  connect(line: Line): void
}

/** A TCP conversation, line by line. `send` returns null when the other side hangs up. */
export interface Line {
  banner: string
  send(text: string): string | null
}

export type CommandFn = (ctx: CmdContext) => number

/** The same context with some things changed. Unlike {...ctx}, this leaves the input unread. */
export function derive(ctx: CmdContext, patch: Partial<CmdContext>): CmdContext {
  return Object.create(ctx, Object.getOwnPropertyDescriptors(patch)) as CmdContext
}

/** Usage error in the GNU style. */
export function usageError(ctx: CmdContext, message: string): number {
  ctx.err(`${ctx.name}: ${message}\nTry '${ctx.name} --help' for more information.\n`)
  return 2
}

export interface ParsedFlags {
  flags: Set<string>
  values: Map<string, string>
  rest: string[]
}

/**
 * Parses short (-la, -n 5, -n5) and long (--all, --lines=5) options. `bool` and `value` list single-letter
 * options; `long` maps long names to letters. Returns an error message for unknown options.
 */
export function parseFlags(
  args: string[],
  spec: { bool?: string; value?: string; long?: Record<string, string> },
): ParsedFlags | { error: string } {
  const flags = new Set<string>()
  const values = new Map<string, string>()
  const rest: string[] = []
  const bool = spec.bool ?? ''
  const value = spec.value ?? ''
  const long = spec.long ?? {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--') {
      rest.push(...args.slice(i + 1))
      break
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      const name = eq < 0 ? a : a.slice(0, eq)
      const letter = long[name]
      if (!letter) return { error: `unrecognized option '${a}'` }
      if (value.includes(letter)) {
        const v = eq < 0 ? args[++i] : a.slice(eq + 1)
        if (v === undefined) return { error: `option '${name}' requires an argument` }
        values.set(letter, v)
      } else flags.add(letter)
      continue
    }
    if (a.startsWith('-') && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const c = a[j]
        if (value.includes(c)) {
          const v = j + 1 < a.length ? a.slice(j + 1) : args[++i]
          if (v === undefined) return { error: `option requires an argument -- '${c}'` }
          values.set(c, v)
          break
        }
        if (!bool.includes(c)) return { error: `invalid option -- '${c}'` }
        flags.add(c)
      }
      continue
    }
    rest.push(a)
  }
  return { flags, values, rest }
}
