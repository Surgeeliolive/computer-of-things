// AST for the sandboxed Python subset.

export interface Param {
  name: string
  default: Expr | null
  /** *args */
  star?: boolean
  /** **kwargs */
  dstar?: boolean
}

export interface FStringField {
  expr: Expr
  conv: 'r' | 's' | null
  spec: FStringPart[] | null
}

export type FStringPart = string | FStringField

export interface Comprehension {
  target: Target
  iter: Expr
  ifs: Expr[]
}

export type Expr =
  | { k: 'num'; v: bigint | number }
  | { k: 'str'; v: string }
  | { k: 'bytes'; v: Uint8Array }
  | { k: 'fstr'; parts: FStringPart[] }
  | { k: 'const'; v: null | boolean }
  | { k: 'name'; id: string }
  | { k: 'list'; items: Expr[] }
  | { k: 'tuple'; items: Expr[] }
  | { k: 'set'; items: Expr[] }
  /** A null key stands for `**mapping`. */
  | { k: 'dict'; entries: [Expr | null, Expr][] }
  /** `*iterable`, only inside lists, tuples, sets and calls. */
  | { k: 'star'; e: Expr }
  | { k: 'bin'; op: string; l: Expr; r: Expr }
  | { k: 'unary'; op: string; e: Expr }
  | { k: 'bool'; op: 'and' | 'or'; l: Expr; r: Expr }
  | { k: 'not'; e: Expr }
  | { k: 'cmp'; first: Expr; ops: string[]; rest: Expr[] }
  /** A null name stands for `**mapping`. */
  | { k: 'call'; fn: Expr; args: Expr[]; kwargs: [string | null, Expr][] }
  | { k: 'attr'; obj: Expr; name: string }
  | { k: 'index'; obj: Expr; index: Expr }
  | { k: 'slice'; lo: Expr | null; hi: Expr | null; step: Expr | null }
  | { k: 'ifexp'; cond: Expr; then: Expr; orelse: Expr }
  | { k: 'lambda'; params: Param[]; body: Expr }
  | { k: 'comp'; kind: 'list' | 'gen' | 'set' | 'dict'; elt: Expr; val: Expr | null; gens: Comprehension[] }

export type Target =
  | { k: 'name'; id: string }
  | { k: 'index'; obj: Expr; index: Expr }
  | { k: 'attr'; obj: Expr; name: string }
  | { k: 'tuple'; items: Target[] }
  | { k: 'star'; target: Target }

export interface ExceptHandler {
  type: Expr | null
  name: string | null
  body: Stmt[]
}

export type Stmt = { line: number } & (
  | { k: 'expr'; e: Expr }
  | { k: 'assign'; targets: Target[]; value: Expr }
  | { k: 'aug'; target: Target; op: string; value: Expr }
  | { k: 'if'; cond: Expr; body: Stmt[]; orelse: Stmt[] }
  | { k: 'while'; cond: Expr; body: Stmt[]; orelse: Stmt[] }
  | { k: 'for'; target: Target; iter: Expr; body: Stmt[]; orelse: Stmt[] }
  | { k: 'def'; name: string; params: Param[]; body: Stmt[]; decorators?: Expr[]; gen?: boolean }
  | { k: 'class'; name: string; bases: Expr[]; body: Stmt[]; decorators?: Expr[] }
  | { k: 'yield'; e: Expr | null; from: boolean; target: Target | null }
  | { k: 'return'; e: Expr | null }
  | { k: 'break' }
  | { k: 'continue' }
  | { k: 'pass' }
  | { k: 'import'; names: { module: string; alias: string | null }[] }
  | { k: 'from'; module: string; names: { name: string; alias: string | null }[] }
  | { k: 'try'; body: Stmt[]; handlers: ExceptHandler[]; orelse: Stmt[]; final: Stmt[] }
  | { k: 'raise'; e: Expr | null }
  | { k: 'global'; names: string[] }
  | { k: 'nonlocal'; names: string[] }
  | { k: 'del'; targets: Target[] }
  | { k: 'assert'; test: Expr; msg: Expr | null }
  | { k: 'with'; items: { expr: Expr; target: Target | null }[]; body: Stmt[] }
)
