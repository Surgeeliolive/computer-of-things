// Ticks lab objectives automatically from what the learner runs in the simulated terminal.
//
// Objectives are plain sentences in room JSON. Backticked parts carry the meaning:
//   "Read `flag1.txt` with `cat`"                 → a `cat` that touches flag1.txt
//   "Use `ls -a` inside `~/documents`"           → `ls` with -a, run in or pointed at ~/documents
//   "Search `/var/log/syslog` with `grep`"       → grep on that file (also `cat file | grep …`)
//   "Read `~/notes/todo.txt`"                     → any reading command on that file
//   "Use any credentials you find to `ssh` in"   → a successful SSH login
// so content authors never have to write matching rules by hand.
import type { ShellEvent } from './terminal/context'

type CommandEvent = Extract<ShellEvent, { type: 'command' }>

export interface ObjectiveSpec {
  text: string
  command: string | null
  shortFlags: string[]
  longFlags: string[]
  /** Paths or URL paths the command must touch (argument, resolved argument or working directory). */
  paths: string[]
}

/** Commands that count as "reading" a file when an objective names a file but no command. */
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'nano', 'vim', 'vi', 'grep', 'strings', 'xxd', 'sort', 'uniq', 'wc', 'base64', 'cut', 'tr', 'rev', 'python', 'python3', 'file'])

export function parseObjective(text: string, isCommand: (name: string) => boolean): ObjectiveSpec {
  const spec: ObjectiveSpec = { text, command: null, shortFlags: [], longFlags: [], paths: [] }
  for (const m of text.matchAll(/`([^`]+)`/g)) {
    const words = m[1].trim().split(/\s+/)
    const first = words[0]
    if (!spec.command && !first.includes('/') && isCommand(first)) {
      spec.command = first
      for (const w of words.slice(1)) {
        if (w.startsWith('--')) spec.longFlags.push(w)
        else if (w.startsWith('-') && w.length > 1) spec.shortFlags.push(...w.slice(1).split(''))
        else spec.paths.push(w)
      }
    } else {
      spec.paths.push(m[1].trim())
    }
  }
  return spec
}

function pathTouched(req: string, e: CommandEvent, home: string): boolean {
  const expanded = (req === '~' || req.startsWith('~/') ? home + req.slice(1) : req).replace(/\/+$/, '')
  const candidates = [...e.resolved, ...e.args, e.cwd].map((c) => c.replace(/\/+$/, ''))
  if (expanded.includes('/')) {
    const suffix = expanded.startsWith('/') ? expanded : `/${expanded}`
    return candidates.some((c) => c === expanded || c.endsWith(suffix))
  }
  return candidates.some((c) => c === expanded || c.split('/').pop() === expanded)
}

function flagsPresent(spec: ObjectiveSpec, e: CommandEvent): boolean {
  const shortArgs = e.args.filter((a) => /^-[a-zA-Z0-9]+$/.test(a)).join('')
  return spec.shortFlags.every((f) => shortArgs.includes(f)) && spec.longFlags.every((f) => e.args.includes(f))
}

/**
 * True when one batch of events (everything a single Enter produced) satisfies the objective.
 * A pipeline such as `cat /var/log/syslog | grep THM` counts for "grep /var/log/syslog".
 */
export function objectiveMet(spec: ObjectiveSpec, events: ShellEvent[], home: string): boolean {
  if (spec.command === 'ssh') return events.some((e) => e.type === 'ssh-login')
  if (spec.command === 'exit' && events.some((e) => e.type === 'ssh-logout' || e.type === 'exit')) return true
  const commands = events.filter((e): e is CommandEvent => e.type === 'command' && e.code === 0)
  const touchesAll = (e: CommandEvent) => spec.paths.every((p) => pathTouched(p, e, home))

  if (!spec.command) {
    if (!spec.paths.length) return false
    return commands.some((e) => READERS.has(e.name) && touchesAll(e))
  }
  const matches = commands.filter((e) => e.name === spec.command && flagsPresent(spec, e))
  if (!matches.length) return false
  if (matches.some(touchesAll)) return true
  // The file may have reached the command through a pipe from a reader in the same line.
  return spec.paths.every((p) => matches.some((e) => pathTouched(p, e, home)) || commands.some((e) => READERS.has(e.name) && pathTouched(p, e, home)))
}
