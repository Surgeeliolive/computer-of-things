// Recursive-descent parser for the sandboxed Python subset.
import type { Comprehension, ExceptHandler, Expr, FStringPart, Param, Stmt, Target } from './ast'
import { syntaxError, tokenize, type Token } from './lexer'

const COMPOUND = new Set(['if', 'while', 'for', 'def', 'try', 'class', 'with', 'async'])
const AUG_OPS = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '**=', '&=', '|=', '^=', '<<=', '>>='])
const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
  'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise',
  'return', 'try', 'while', 'with', 'yield',
])

export function parseProgram(source: string): Stmt[] {
  return new Parser(tokenize(source)).parseFile()
}

/** Parses a single expression (used for f-string fields). */
export function parseExpression(source: string, line: number): Expr {
  const tokens = tokenize(source).filter((t) => t.type !== 'NEWLINE' && t.type !== 'INDENT' && t.type !== 'DEDENT')
  const p = new Parser(tokens.map((t) => ({ ...t, line })))
  const e = p.testlist()
  if (p.peek().type !== 'EOF') throw syntaxError('f-string: invalid expression', line)
  return e
}

/** Does this body belong to a generator? Functions and classes inside it don't count. */
export function hasYield(stmts: Stmt[]): boolean {
  return stmts.some((s) => {
    if (s.k === 'yield') return true
    if (s.k === 'def' || s.k === 'class') return false
    if ('body' in s && hasYield(s.body)) return true
    if ('orelse' in s && hasYield(s.orelse)) return true
    return s.k === 'try' && (hasYield(s.final) || s.handlers.some((h) => hasYield(h.body)))
  })
}

class Parser {
  private tokens: Token[]
  private pos = 0

  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]
  }
  private next(): Token {
    return this.tokens[this.pos++]
  }
  private isOp(v: string, offset = 0): boolean {
    const t = this.peek(offset)
    return t.type === 'OP' && t.value === v
  }
  private isKw(v: string, offset = 0): boolean {
    const t = this.peek(offset)
    return t.type === 'NAME' && t.value === v
  }
  private eatOp(v: string): boolean {
    if (this.isOp(v)) {
      this.pos++
      return true
    }
    return false
  }
  private eatKw(v: string): boolean {
    if (this.isKw(v)) {
      this.pos++
      return true
    }
    return false
  }
  private fail(message?: string): never {
    const t = this.peek()
    const shown = t.type === 'EOF' ? 'end of input' : t.type === 'NEWLINE' ? 'end of line' : `'${t.value}'`
    throw syntaxError(message ?? `invalid syntax near ${shown}`, t.line)
  }
  private expectOp(v: string): void {
    if (!this.eatOp(v)) this.fail(`expected '${v}'`)
  }
  private expectKw(v: string): void {
    if (!this.eatKw(v)) this.fail(`expected '${v}'`)
  }
  private expectName(): string {
    const t = this.peek()
    if (t.type !== 'NAME' || KEYWORDS.has(t.value)) this.fail('expected a name')
    this.pos++
    return t.value
  }

  /* ------------------------------ statements ------------------------------ */

  parseFile(): Stmt[] {
    const body: Stmt[] = []
    while (this.peek().type !== 'EOF') {
      if (this.peek().type === 'NEWLINE') {
        this.pos++
        continue
      }
      if (this.peek().type === 'INDENT') throw syntaxError('unexpected indent', this.peek().line, 'IndentationError')
      body.push(...this.statement())
    }
    return body
  }

  private statement(): Stmt[] {
    const t = this.peek()
    if (this.isOp('@')) {
      const decorators: Expr[] = []
      while (this.eatOp('@')) {
        decorators.push(this.test())
        while (this.peek().type === 'NEWLINE') this.pos++
      }
      const stmt = this.compound()
      if (stmt.k !== 'def' && stmt.k !== 'class') throw syntaxError('invalid syntax', stmt.line)
      return [{ ...stmt, decorators }]
    }
    if (t.type === 'NAME' && COMPOUND.has(t.value)) return [this.compound()]
    return this.simpleLine()
  }

  private simpleLine(): Stmt[] {
    const stmts = [this.simple()]
    while (this.eatOp(';')) {
      if (this.peek().type === 'NEWLINE' || this.peek().type === 'EOF') break
      stmts.push(this.simple())
    }
    if (this.peek().type === 'NEWLINE') this.pos++
    else if (this.peek().type !== 'EOF' && this.peek().type !== 'DEDENT') this.fail()
    return stmts
  }

  private block(): Stmt[] {
    this.expectOp(':')
    if (this.peek().type === 'NEWLINE') {
      this.pos++
      if (this.peek().type !== 'INDENT') throw syntaxError('expected an indented block', this.peek().line, 'IndentationError')
      this.pos++
      const body: Stmt[] = []
      while (this.peek().type !== 'DEDENT' && this.peek().type !== 'EOF') {
        if (this.peek().type === 'NEWLINE') {
          this.pos++
          continue
        }
        body.push(...this.statement())
      }
      if (this.peek().type === 'DEDENT') this.pos++
      return body
    }
    return this.simpleLine()
  }

  private compound(): Stmt {
    const t = this.next()
    const line = t.line
    switch (t.value) {
      case 'if': {
        const cond = this.namedTest()
        const body = this.block()
        let orelse: Stmt[] = []
        if (this.isKw('elif')) {
          // Re-use the `if` branch by treating elif as a nested if.
          this.tokens[this.pos] = { ...this.tokens[this.pos], value: 'if' }
          orelse = [this.compound()]
        } else if (this.eatKw('else')) {
          orelse = this.block()
        }
        return { k: 'if', cond, body, orelse, line }
      }
      case 'while': {
        const cond = this.namedTest()
        const body = this.block()
        const orelse = this.eatKw('else') ? this.block() : []
        return { k: 'while', cond, body, orelse, line }
      }
      case 'for': {
        const target = this.targetList()
        this.expectKw('in')
        const iter = this.testlist()
        const body = this.block()
        const orelse = this.eatKw('else') ? this.block() : []
        return { k: 'for', target, iter, body, orelse, line }
      }
      case 'def': {
        const name = this.expectName()
        this.expectOp('(')
        const params = this.params(')')
        this.expectOp(')')
        if (this.eatOp('->')) this.test()
        const body = this.block()
        return { k: 'def', name, params, body, gen: hasYield(body), line }
      }
      case 'try': {
        const body = this.block()
        const handlers: ExceptHandler[] = []
        while (this.eatKw('except')) {
          let type: Expr | null = null
          let name: string | null = null
          if (!this.isOp(':')) {
            type = this.test()
            if (this.eatKw('as')) name = this.expectName()
          }
          handlers.push({ type, name, body: this.block() })
        }
        const orelse = handlers.length && this.eatKw('else') ? this.block() : []
        const final = this.eatKw('finally') ? this.block() : []
        if (!handlers.length && !final.length) this.fail("expected 'except' or 'finally' block")
        return { k: 'try', body, handlers, orelse, final, line }
      }
      case 'with': {
        const items: { expr: Expr; target: Target | null }[] = []
        do {
          const expr = this.test()
          const target = this.eatKw('as') ? this.toTarget(this.primary()) : null
          items.push({ expr, target })
        } while (this.eatOp(','))
        const body = this.block()
        return { k: 'with', items, body, line }
      }
      case 'class':
      {
        const name = this.expectName()
        const bases: Expr[] = []
        if (this.eatOp('(')) {
          while (!this.isOp(')')) {
            bases.push(this.test())
            if (!this.eatOp(',')) break
          }
          this.expectOp(')')
        }
        return { k: 'class', name, bases, body: this.block(), line }
      }
      default:
        throw syntaxError(`'${t.value}' statements are not supported in this sandbox`, line)
    }
  }

  private params(close: string): Param[] {
    const params: Param[] = []
    while (!this.isOp(close)) {
      if (this.eatOp('**')) {
        params.push({ name: this.expectName(), default: null, dstar: true })
        this.eatOp(',')
        continue
      }
      const star = this.eatOp('*')
      if (star && this.eatOp(',')) continue // a bare * only marks what follows as keyword-only
      const name = this.expectName()
      if (close === ')' && this.eatOp(':')) this.test() // annotation
      const def = !star && this.eatOp('=') ? this.test() : null
      params.push({ name, default: def, star })
      if (!this.eatOp(',')) break
    }
    return params
  }

  private simple(): Stmt {
    const t = this.peek()
    const line = t.line
    if (t.type === 'NAME') {
      switch (t.value) {
        case 'yield':
          return this.yieldStmt(null, line)
        case 'pass':
          this.pos++
          return { k: 'pass', line }
        case 'break':
          this.pos++
          return { k: 'break', line }
        case 'continue':
          this.pos++
          return { k: 'continue', line }
        case 'return': {
          this.pos++
          const e = this.atLineEnd() ? null : this.testlist()
          return { k: 'return', e, line }
        }
        case 'raise': {
          this.pos++
          const e = this.atLineEnd() ? null : this.test()
          if (this.eatKw('from')) this.test()
          return { k: 'raise', e, line }
        }
        case 'global':
        case 'nonlocal': {
          this.pos++
          const names = [this.expectName()]
          while (this.eatOp(',')) names.push(this.expectName())
          return t.value === 'global' ? { k: 'global', names, line } : { k: 'nonlocal', names, line }
        }
        case 'import': {
          this.pos++
          const names: { module: string; alias: string | null }[] = []
          do {
            let module = this.expectName()
            while (this.eatOp('.')) module += '.' + this.expectName()
            const alias = this.eatKw('as') ? this.expectName() : null
            names.push({ module, alias })
          } while (this.eatOp(','))
          return { k: 'import', names, line }
        }
        case 'from': {
          this.pos++
          let module = this.expectName()
          while (this.eatOp('.')) module += '.' + this.expectName()
          this.expectKw('import')
          const names: { name: string; alias: string | null }[] = []
          if (this.eatOp('*')) names.push({ name: '*', alias: null })
          else {
            const paren = this.eatOp('(')
            do {
              if (paren && this.isOp(')')) break
              const name = this.expectName()
              names.push({ name, alias: this.eatKw('as') ? this.expectName() : null })
            } while (this.eatOp(','))
            if (paren) this.expectOp(')')
          }
          return { k: 'from', module, names, line }
        }
        case 'del': {
          this.pos++
          const targets = [this.toTarget(this.expr())]
          while (this.eatOp(',')) targets.push(this.toTarget(this.expr()))
          return { k: 'del', targets, line }
        }
        case 'assert': {
          this.pos++
          const test = this.test()
          const msg = this.eatOp(',') ? this.test() : null
          return { k: 'assert', test, msg, line }
        }
      }
    }

    const first = this.testlist()
    // Annotated assignment: x: int = 5
    if (this.isOp(':') && first.k === 'name') {
      this.pos++
      this.test()
      if (!this.eatOp('=')) return { k: 'pass', line }
      return { k: 'assign', targets: [this.toTarget(first)], value: this.testlist(), line }
    }
    if (this.isOp('=')) {
      const targets: Target[] = [this.toTarget(first)]
      let value: Expr = first
      while (this.eatOp('=')) {
        if (this.isKw('yield') && targets.length === 1) return this.yieldStmt(targets[0], line)
        value = this.testlist()
        if (this.isOp('=')) targets.push(this.toTarget(value))
      }
      return { k: 'assign', targets, value, line }
    }
    const op = this.peek()
    if (op.type === 'OP' && AUG_OPS.has(op.value)) {
      this.pos++
      const target = this.toTarget(first)
      if (target.k === 'tuple') throw syntaxError("'tuple' is an illegal expression for augmented assignment", line)
      return { k: 'aug', target, op: op.value.slice(0, -1), value: this.testlist(), line }
    }
    return { k: 'expr', e: first, line }
  }

  private yieldStmt(target: Target | null, line: number): Stmt {
    this.pos++
    const from = this.eatKw('from')
    const e = this.atLineEnd() ? null : this.testlist()
    return { k: 'yield', e, from, target, line }
  }

  private atLineEnd(): boolean {
    const t = this.peek()
    return t.type === 'NEWLINE' || t.type === 'EOF' || t.type === 'DEDENT' || this.isOp(';')
  }

  private toTarget(e: Expr): Target {
    switch (e.k) {
      case 'name':
        return { k: 'name', id: e.id }
      case 'index':
        return { k: 'index', obj: e.obj, index: e.index }
      case 'attr':
        return { k: 'attr', obj: e.obj, name: e.name }
      case 'tuple':
      case 'list': {
        const items = e.items.map((x) => this.toTarget(x))
        if (items.filter((x) => x.k === 'star').length > 1) throw syntaxError('multiple starred expressions in assignment', this.peek().line)
        return { k: 'tuple', items }
      }
      case 'star':
        return { k: 'star', target: this.toTarget(e.e) }
      default:
        throw syntaxError('cannot assign to expression', this.peek().line)
    }
  }

  /** `for` targets: primaries separated by commas (stops before `in`). */
  private targetList(): Target {
    const one = (): Target => (this.eatOp('*') ? { k: 'star', target: this.toTarget(this.primary()) } : this.toTarget(this.primary()))
    const items = [one()]
    let tuple = false
    while (this.eatOp(',')) {
      tuple = true
      if (this.isKw('in')) break
      items.push(one())
    }
    return tuple ? { k: 'tuple', items } : items[0]
  }

  /* ------------------------------ expressions ------------------------------ */

  testlist(): Expr {
    const first = this.starTest()
    if (!this.isOp(',')) return this.plain(first)
    const items = [first]
    while (this.eatOp(',')) {
      if (this.atLineEnd() || this.isOp('=') || this.isOp(')') || this.isOp(':') || AUG_OPS.has(this.peek().value)) break
      items.push(this.starTest())
    }
    return { k: 'tuple', items }
  }

  /** An item of a list, tuple, set or call: `x` or `*x`. */
  private starTest(): Expr {
    return this.eatOp('*') ? { k: 'star', e: this.orTest() } : this.test()
  }

  /** `*x` makes no sense on its own. */
  private plain(e: Expr): Expr {
    if (e.k === 'star') throw syntaxError("can't use starred expression here", this.peek().line)
    return e
  }

  /** test with optional walrus (x := value). */
  private namedTest(): Expr {
    return this.test()
  }

  private test(): Expr {
    if (this.eatKw('lambda')) {
      const params = this.params(':')
      this.expectOp(':')
      return { k: 'lambda', params, body: this.test() }
    }
    const e = this.orTest()
    if (this.isKw('if') && !this.isOp('\n')) {
      // Conditional expression (only when followed by `else`).
      const save = this.pos
      this.pos++
      const cond = this.orTest()
      if (this.eatKw('else')) return { k: 'ifexp', cond, then: e, orelse: this.test() }
      this.pos = save
    }
    return e
  }

  private orTest(): Expr {
    let e = this.andTest()
    while (this.eatKw('or')) e = { k: 'bool', op: 'or', l: e, r: this.andTest() }
    return e
  }

  private andTest(): Expr {
    let e = this.notTest()
    while (this.eatKw('and')) e = { k: 'bool', op: 'and', l: e, r: this.notTest() }
    return e
  }

  private notTest(): Expr {
    if (this.eatKw('not')) return { k: 'not', e: this.notTest() }
    return this.comparison()
  }

  private comparison(): Expr {
    const first = this.expr()
    const ops: string[] = []
    const rest: Expr[] = []
    for (;;) {
      const t = this.peek()
      let op: string | null = null
      if (t.type === 'OP' && ['<', '>', '==', '>=', '<=', '!='].includes(t.value)) {
        op = t.value
        this.pos++
      } else if (this.isKw('in')) {
        op = 'in'
        this.pos++
      } else if (this.isKw('not') && this.isKw('in', 1)) {
        op = 'not in'
        this.pos += 2
      } else if (this.isKw('is')) {
        this.pos++
        op = this.eatKw('not') ? 'is not' : 'is'
      }
      if (!op) break
      ops.push(op)
      rest.push(this.expr())
    }
    return ops.length ? { k: 'cmp', first, ops, rest } : first
  }

  private binaryLevel(next: () => Expr, ops: string[]): Expr {
    let e = next()
    for (;;) {
      const t = this.peek()
      if (t.type === 'OP' && ops.includes(t.value)) {
        this.pos++
        e = { k: 'bin', op: t.value, l: e, r: next() }
      } else return e
    }
  }

  private expr(): Expr {
    return this.binaryLevel(() => this.xorExpr(), ['|'])
  }
  private xorExpr(): Expr {
    return this.binaryLevel(() => this.andExpr(), ['^'])
  }
  private andExpr(): Expr {
    return this.binaryLevel(() => this.shiftExpr(), ['&'])
  }
  private shiftExpr(): Expr {
    return this.binaryLevel(() => this.arith(), ['<<', '>>'])
  }
  private arith(): Expr {
    return this.binaryLevel(() => this.term(), ['+', '-'])
  }
  private term(): Expr {
    return this.binaryLevel(() => this.factor(), ['*', '/', '//', '%', '@'])
  }

  private factor(): Expr {
    const t = this.peek()
    if (t.type === 'OP' && (t.value === '-' || t.value === '+' || t.value === '~')) {
      this.pos++
      return { k: 'unary', op: t.value, e: this.factor() }
    }
    return this.power()
  }

  private power(): Expr {
    const base = this.primary()
    if (this.eatOp('**')) return { k: 'bin', op: '**', l: base, r: this.factor() }
    return base
  }

  private primary(): Expr {
    let e = this.atom()
    for (;;) {
      if (this.eatOp('(')) {
        e = this.callArgs(e)
      } else if (this.eatOp('[')) {
        e = { k: 'index', obj: e, index: this.subscript() }
        this.expectOp(']')
      } else if (this.eatOp('.')) {
        e = { k: 'attr', obj: e, name: this.expectName() }
      } else return e
    }
  }

  private callArgs(fn: Expr): Expr {
    const args: Expr[] = []
    const kwargs: [string | null, Expr][] = []
    while (!this.isOp(')')) {
      if (this.eatOp('**')) {
        kwargs.push([null, this.test()])
      } else if (this.isOp('*')) {
        args.push(this.starTest())
      } else if (this.peek().type === 'NAME' && this.isOp('=', 1)) {
        const name = this.next().value
        this.pos++
        kwargs.push([name, this.test()])
      } else {
        const arg = this.test()
        if (this.isKw('for')) {
          args.push({ k: 'comp', kind: 'gen', elt: arg, val: null, gens: this.compFor() })
        } else args.push(arg)
      }
      if (!this.eatOp(',')) break
    }
    this.expectOp(')')
    return { k: 'call', fn, args, kwargs }
  }

  private subscript(): Expr {
    let lo: Expr | null = null
    if (!this.isOp(':')) {
      lo = this.test()
      if (!this.isOp(':')) return lo
    }
    this.expectOp(':')
    const hi = this.isOp(']') || this.isOp(':') ? null : this.test()
    let step: Expr | null = null
    if (this.eatOp(':')) step = this.isOp(']') ? null : this.test()
    return { k: 'slice', lo, hi, step }
  }

  private compFor(): Comprehension[] {
    const gens: Comprehension[] = []
    while (this.eatKw('for')) {
      const target = this.targetList()
      this.expectKw('in')
      const iter = this.orTest()
      const ifs: Expr[] = []
      while (this.isKw('if')) {
        this.pos++
        ifs.push(this.orTestNoCond())
      }
      gens.push({ target, iter, ifs })
    }
    return gens
  }

  private orTestNoCond(): Expr {
    return this.orTest()
  }

  private atom(): Expr {
    const t = this.peek()
    if (t.type === 'NUMBER') {
      this.pos++
      return { k: 'num', v: parseNumber(t.value, t.line) }
    }
    if (t.type === 'STRING') return this.strings()
    if (t.type === 'NAME') {
      if (t.value === 'None') {
        this.pos++
        return { k: 'const', v: null }
      }
      if (t.value === 'True' || t.value === 'False') {
        this.pos++
        return { k: 'const', v: t.value === 'True' }
      }
      if (KEYWORDS.has(t.value)) this.fail()
      this.pos++
      return { k: 'name', id: t.value }
    }
    if (this.eatOp('(')) {
      if (this.eatOp(')')) return { k: 'tuple', items: [] }
      const first = this.starTest()
      if (this.isKw('for')) {
        const gens = this.compFor()
        this.expectOp(')')
        return { k: 'comp', kind: 'gen', elt: first, val: null, gens }
      }
      if (this.eatOp(')')) return this.plain(first)
      const items = [first]
      while (this.eatOp(',')) {
        if (this.isOp(')')) break
        items.push(this.starTest())
      }
      this.expectOp(')')
      return { k: 'tuple', items }
    }
    if (this.eatOp('[')) {
      if (this.eatOp(']')) return { k: 'list', items: [] }
      const first = this.starTest()
      if (this.isKw('for')) {
        const gens = this.compFor()
        this.expectOp(']')
        return { k: 'comp', kind: 'list', elt: first, val: null, gens }
      }
      const items = [first]
      while (this.eatOp(',')) {
        if (this.isOp(']')) break
        items.push(this.starTest())
      }
      this.expectOp(']')
      return { k: 'list', items }
    }
    if (this.eatOp('{')) {
      if (this.eatOp('}')) return { k: 'dict', entries: [] }
      const merge = this.eatOp('**')
      const first = merge ? this.orTest() : this.starTest()
      if (merge || this.eatOp(':')) {
        const val = merge ? first : this.test()
        if (!merge && this.isKw('for')) {
          const gens = this.compFor()
          this.expectOp('}')
          return { k: 'comp', kind: 'dict', elt: first, val, gens }
        }
        const entries: [Expr | null, Expr][] = [[merge ? null : first, val]]
        while (this.eatOp(',')) {
          if (this.isOp('}')) break
          if (this.eatOp('**')) {
            entries.push([null, this.orTest()])
            continue
          }
          const key = this.test()
          this.expectOp(':')
          entries.push([key, this.test()])
        }
        this.expectOp('}')
        return { k: 'dict', entries }
      }
      if (this.isKw('for')) {
        const gens = this.compFor()
        this.expectOp('}')
        return { k: 'comp', kind: 'set', elt: first, val: null, gens }
      }
      const items = [first]
      while (this.eatOp(',')) {
        if (this.isOp('}')) break
        items.push(this.starTest())
      }
      this.expectOp('}')
      return { k: 'set', items }
    }
    this.fail()
  }

  private strings(): Expr {
    const parts: FStringPart[] = []
    let bytes: number[] | null = null
    let sawStr = false
    while (this.peek().type === 'STRING') {
      const t = this.next()
      const prefix = t.prefix ?? ''
      const raw = prefix.includes('r')
      if (prefix.includes('b')) {
        if (sawStr) throw syntaxError('cannot mix bytes and nonbytes literals', t.line)
        const text = raw ? t.value : decodeEscapes(t.value, true, t.line)
        bytes = [...(bytes ?? []), ...Array.from(text, (c) => c.charCodeAt(0) & 0xff)]
        continue
      }
      if (bytes) throw syntaxError('cannot mix bytes and nonbytes literals', t.line)
      sawStr = true
      if (prefix.includes('f')) parts.push(...parseFString(t.value, raw, t.line))
      else parts.push(raw ? t.value : decodeEscapes(t.value, false, t.line))
    }
    if (bytes) return { k: 'bytes', v: new Uint8Array(bytes) }
    if (parts.every((p) => typeof p === 'string')) return { k: 'str', v: (parts as string[]).join('') }
    return { k: 'fstr', parts }
  }
}

function parseNumber(text: string, line: number): bigint | number {
  const clean = text.replace(/_/g, '')
  if (/^0[xXoObB]/.test(clean)) return BigInt(clean.toLowerCase())
  if (/[.eE]/.test(clean)) return Number(clean)
  if (/^0\d+$/.test(clean)) throw syntaxError('leading zeros in decimal integer literals are not permitted', line)
  return BigInt(clean)
}

export function decodeEscapes(body: string, isBytes: boolean, line: number): string {
  let out = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c !== '\\') {
      out += c
      continue
    }
    const n = body[++i]
    switch (n) {
      case 'n': out += '\n'; break
      case 't': out += '\t'; break
      case 'r': out += '\r'; break
      case 'a': out += '\x07'; break
      case 'b': out += '\b'; break
      case 'f': out += '\f'; break
      case 'v': out += '\v'; break
      case '\\': out += '\\'; break
      case "'": out += "'"; break
      case '"': out += '"'; break
      case '\n': break
      case 'x': {
        const hex = body.slice(i + 1, i + 3)
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw syntaxError('invalid \\x escape', line)
        out += String.fromCharCode(parseInt(hex, 16))
        i += 2
        break
      }
      case 'u':
        if (!isBytes) {
          const hex = body.slice(i + 1, i + 5)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw syntaxError('invalid \\u escape', line)
          out += String.fromCharCode(parseInt(hex, 16))
          i += 4
          break
        }
        out += '\\u'
        break
      case 'U': {
        const hex = body.slice(i + 1, i + 9)
        if (isBytes) { out += '\\U'; break }
        if (!/^00(0\d|0[a-fA-F]|10)[0-9a-fA-F]{4}$/.test(hex)) throw syntaxError('invalid \\U escape', line)
        out += String.fromCodePoint(parseInt(hex, 16))
        i += 8
        break
      }
      default: {
        const octal = /^[0-7]{1,3}/.exec(body.slice(i, i + 3))?.[0]
        if (octal) {
          out += String.fromCharCode(parseInt(octal, 8))
          i += octal.length - 1
        } else out += '\\' + (n ?? '')
      }
    }
  }
  return out
}

function parseFString(body: string, raw: boolean, line: number): FStringPart[] {
  const parts: FStringPart[] = []
  let literal = ''
  const flush = () => {
    if (literal) parts.push(raw ? literal : decodeEscapes(literal, false, line))
    literal = ''
  }
  let i = 0
  while (i < body.length) {
    const c = body[i]
    if (c === '{' && body[i + 1] === '{') {
      literal += '{'
      i += 2
      continue
    }
    if (c === '}' && body[i + 1] === '}') {
      literal += '}'
      i += 2
      continue
    }
    if (c === '}') throw syntaxError("f-string: single '}' is not allowed", line)
    if (c !== '{') {
      literal += c
      i++
      continue
    }
    flush()
    // Find the end of the field, respecting nesting and quotes.
    let depth = 0
    let j = i + 1
    let quote: string | null = null
    let exprEnd = -1
    let convStart = -1
    let specStart = -1
    for (; j < body.length; j++) {
      const ch = body[j]
      if (quote) {
        if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'") quote = ch
      else if (ch === '(' || ch === '[' || ch === '{') depth++
      else if ((ch === ')' || ch === ']') && depth > 0) depth--
      else if (ch === '}' && depth > 0) depth--
      else if (depth === 0 && ch === '!' && body[j + 1] !== '=' && exprEnd < 0) {
        exprEnd = j
        convStart = j + 1
      } else if (depth === 0 && ch === ':' && specStart < 0) {
        if (exprEnd < 0) exprEnd = j
        specStart = j + 1
        // The spec runs to the matching close brace (it may contain nested fields).
        let d = 0
        for (j = specStart; j < body.length; j++) {
          if (body[j] === '{') d++
          else if (body[j] === '}') {
            if (d === 0) break
            d--
          }
        }
        break
      } else if (depth === 0 && ch === '}') break
    }
    if (j >= body.length) throw syntaxError("f-string: expecting '}'", line)
    if (exprEnd < 0) exprEnd = j
    const exprText = body.slice(i + 1, exprEnd).trim()
    if (!exprText) throw syntaxError('f-string: empty expression not allowed', line)
    const convRaw = convStart >= 0 ? body.slice(convStart, specStart >= 0 ? specStart - 1 : j).trim() : ''
    const conv = convRaw === 'r' ? 'r' : convRaw === 's' ? 's' : null
    const spec = specStart >= 0 ? parseFString(body.slice(specStart, j), true, line) : null
    parts.push({ expr: parseExpression(exprText, line), conv, spec })
    i = j + 1
  }
  flush()
  return parts
}
