// Shared contracts between the interpreter, builtins, methods and modules.
import type { PyBuiltin, PyModule, PyValue } from './values'

/** What the sandbox can touch outside itself. The terminal and the Code Sandbox each provide one. */
export interface PyHost {
  /** stdout (and stderr) text, exactly as printed. */
  write(text: string): void
  /** Lines for input(): an array (EOFError when exhausted) or a callback returning null at EOF. */
  stdin?: string[] | (() => string | null)
  /** Virtual filesystem access (paths may be relative to cwd). Throw PyException('FileNotFoundError', ...) etc. on failure. */
  readFile?(path: string): string
  writeFile?(path: string, content: string, append: boolean): void
  listDir?(path: string): string[]
  isDir?(path: string): boolean
  exists?(path: string): boolean
  chmod?(path: string, bits: number): void
  remove?(path: string): void
  makeDirs?(path: string): void
  cwd?: string
  env?: Record<string, string>
  argv?: string[]
  /** Optional write buffering, so a run that is replayed for input() can be undone. */
  begin?(): void
  commit?(): void
  rollback?(): void
}

export interface Runtime {
  host: PyHost
  call(fn: PyValue, args: PyValue[], kwargs?: Map<string, PyValue>): PyValue
  getAttr(obj: PyValue, name: string): PyValue
  setAttr(obj: PyValue, name: string, value: PyValue): void
  importModule(name: string): PyModule
  typeObject(name: string): PyBuiltin
  write(text: string): void
  readLine(): string | null
  tick(): void
  globalNames(): string[]
  /** Fixed seed for the random module (replayed runs must draw the same numbers). */
  readonly randomSeed?: number
}
