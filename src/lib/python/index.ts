// Public entry points for the Python sandbox: script runner, REPL and error formatting.
import { Interpreter, type InterpreterOptions } from './interpreter'
import { tokenize } from './lexer'
import type { PyHost } from './runtime'
import { InputRequired, PyException, SandboxLimitError, isInt, strOf, toBig, type PyValue } from './values'

export { Interpreter } from './interpreter'
export type { InterpreterOptions } from './interpreter'
export { InputRequired } from './values'
export type { PyHost } from './runtime'
export { SANDBOX_HELP } from './builtins'
export { AVAILABLE_MODULES } from './modules'

/** Renders an uncaught error the way CPython prints it (single innermost frame). */
export function formatPythonError(e: unknown, filename = '<stdin>', source?: string): string {
  const err = e instanceof PyException ? e : new PyException('SystemError', String(e))
  const line = err.pyLine ?? 1
  const text = source?.split('\n')[line - 1]?.trim()
  const shown = text ? `    ${text}\n` : ''
  const message = err.pyValue ? strOf(err.pyValue) : err.pyMessage
  const tail = `${err.pyType}${message ? `: ${message}` : ''}\n`
  if (err.pyType === 'SyntaxError' || err.pyType === 'IndentationError') {
    return `  File "${filename}", line ${line}\n${shown}${tail}`
  }
  if (err instanceof SandboxLimitError) return `${tail}`
  return `Traceback (most recent call last):\n  File "${filename}", line ${line}, in ${err.pyFrame ?? '<module>'}\n${shown}${tail}`
}

export interface ScriptResult {
  exitCode: number
}

/** Runs a complete program, printing output and any traceback through the host. */
export function runPythonScript(
  source: string,
  host: PyHost,
  options: InterpreterOptions & { filename?: string } = {},
): ScriptResult {
  const interp = new Interpreter(host, options)
  try {
    interp.run(source)
    return { exitCode: 0 }
  } catch (e) {
    if (e instanceof InputRequired) throw e
    const err = e instanceof PyException ? e : new PyException('SystemError', String(e))
    if (err.pyType === 'SystemExit') {
      const code = err.pyValue?.args[0]
      if (code === undefined || code === null) return { exitCode: 0 }
      if (isInt(code)) return { exitCode: Number(toBig(code)) }
      host.write(strOf(code) + '\n')
      return { exitCode: 1 }
    }
    host.write(formatPythonError(err, options.filename ?? '<string>', source))
    return { exitCode: 1 }
  }
}

/** Decides whether the REPL should keep reading lines before running the buffer. */
export function needsMoreInput(lines: string[]): boolean {
  const source = lines.join('\n')
  let depth = 0
  try {
    for (const t of tokenize(source)) {
      if (t.type !== 'OP') continue
      if ('([{'.includes(t.value)) depth++
      else if (')]}'.includes(t.value)) depth--
    }
  } catch (e) {
    return e instanceof PyException && /unterminated triple-quoted/.test(e.pyMessage)
  }
  if (depth > 0) return true
  const last = lines[lines.length - 1]
  if (/\\$/.test(last)) return true
  const isBlock = /:\s*(#.*)?$/.test(lines[0].trimEnd())
  if (!isBlock) return false
  return lines.length === 1 || last.trim() !== ''
}

export type ReplStatus = 'more' | 'done' | 'exit' | 'input'

interface Attempt {
  /** Lines typed so far for input() during this run. */
  inputs: string[]
  /** Characters of output already on screen (skipped when the run is replayed). */
  shown: number
  eof: boolean
}

/**
 * Wraps a host so a run can be replayed: output already displayed is skipped, input() reads the typed
 * lines and throws InputRequired when it needs one more (after which nothing else is printed).
 */
function replayHost(base: PyHost, attempt: Attempt): { host: PyHost; written: () => number } {
  let written = 0
  let pos = 0
  let aborted = false
  const host: PyHost = {
    ...base,
    write: (text) => {
      if (aborted) return
      const start = written
      written += text.length
      if (written <= attempt.shown) return
      base.write(start >= attempt.shown ? text : text.slice(attempt.shown - start))
    },
    stdin: () => {
      if (pos < attempt.inputs.length) return attempt.inputs[pos++]
      if (attempt.eof) return null
      aborted = true
      throw new InputRequired()
    },
  }
  return { host, written: () => written }
}

const KEYBOARD_INTERRUPT = 'Traceback (most recent call last):\n  File "<stdin>", line 1, in <module>\nKeyboardInterrupt\n'

/** An interactive interpreter session (`python3` with no arguments). */
export class PythonRepl {
  private interp: Interpreter
  private host: PyHost
  private buffer: string[] = []
  private pending: (Attempt & { source: string; snapshot: Map<string, PyValue> }) | null = null

  constructor(host: PyHost, options: InterpreterOptions = {}) {
    this.host = host
    this.interp = new Interpreter(host, { maxSteps: 1_000_000, ...options })
  }

  /** '>>> ', '... ', or '' while a statement waits for input(). */
  get prompt(): string {
    if (this.pending) return ''
    return this.buffer.length ? '... ' : '>>> '
  }

  get waitingForInput(): boolean {
    return this.pending !== null
  }

  /** Ctrl+C: drops a half-typed block, or interrupts a statement waiting for input(). */
  cancel() {
    if (this.pending) {
      this.interp.restoreGlobals(this.pending.snapshot)
      this.pending = null
      this.host.write('\n' + KEYBOARD_INTERRUPT)
    }
    this.buffer = []
  }

  /** Ctrl+D while input() waits: it raises EOFError. */
  endOfInput(): ReplStatus {
    if (!this.pending) return 'exit'
    this.pending.eof = true
    return this.attempt()
  }

  push(line: string): ReplStatus {
    if (this.pending) {
      this.pending.inputs.push(line)
      return this.attempt()
    }
    this.buffer.push(line)
    if (needsMoreInput(this.buffer)) return 'more'
    const source = this.buffer.join('\n')
    this.buffer = []
    if (!source.trim()) return 'done'
    this.pending = { source, snapshot: this.interp.snapshotGlobals(), inputs: [], shown: 0, eof: false }
    return this.attempt()
  }

  private attempt(): ReplStatus {
    const p = this.pending as NonNullable<typeof this.pending>
    const { host, written } = replayHost(this.host, p)
    this.interp.host = host
    this.host.begin?.()
    try {
      this.interp.runInteractive(p.source)
      this.host.commit?.()
    } catch (e) {
      if (e instanceof InputRequired) {
        this.host.rollback?.()
        this.interp.restoreGlobals(p.snapshot)
        p.shown = written()
        return 'input'
      }
      this.host.commit?.()
      this.pending = null
      if (e instanceof PyException && e.pyType === 'SystemExit') return 'exit'
      host.write(formatPythonError(e, '<stdin>', p.source))
    } finally {
      this.interp.host = this.host
    }
    this.pending = null
    return 'done'
  }
}

export type ScriptStatus = { state: 'done'; exitCode: number } | { state: 'input' }

/**
 * Runs a program whose input() calls are answered interactively: each time a line is needed the run
 * stops; once the learner types it, the program is replayed from the start with the same random seed,
 * file writes rolled back, and already-printed output skipped.
 */
export class InteractiveScript {
  private source: string
  private host: PyHost
  private options: InterpreterOptions & { filename?: string }
  private attemptState: Attempt = { inputs: [], shown: 0, eof: false }
  private seed = Math.floor(Math.random() * 2 ** 32)

  constructor(source: string, host: PyHost, options: InterpreterOptions & { filename?: string } = {}) {
    this.source = source
    this.host = host
    this.options = options
  }

  start(): ScriptStatus {
    return this.attempt()
  }

  provide(line: string): ScriptStatus {
    this.attemptState.inputs.push(line)
    return this.attempt()
  }

  endOfInput(): ScriptStatus {
    this.attemptState.eof = true
    return this.attempt()
  }

  /** Ctrl+C while waiting for input. */
  interrupt(): ScriptStatus {
    this.host.write(`\nTraceback (most recent call last):\n  File "${this.options.filename ?? '<string>'}", in <module>\nKeyboardInterrupt\n`)
    return { state: 'done', exitCode: 130 }
  }

  private attempt(): ScriptStatus {
    const { host, written } = replayHost(this.host, this.attemptState)
    this.host.begin?.()
    try {
      const { exitCode } = runPythonScript(this.source, host, { ...this.options, randomSeed: this.seed })
      this.host.commit?.()
      return { state: 'done', exitCode }
    } catch (e) {
      if (!(e instanceof InputRequired)) throw e
      this.host.rollback?.()
      this.attemptState.shown = written()
      return { state: 'input' }
    }
  }
}

export const REPL_BANNER = 'Python 3.12.3 (Computer of Things sandbox) on linux\nType "help()" for what works here, "exit()" to leave.\n'
