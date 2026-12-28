// Tree-walking evaluator for the sandboxed Python subset.
import type { Comprehension, ExceptHandler, Expr, FStringPart, Stmt, Target } from './ast'
import { createBuiltins } from './builtins'
import { formatValue } from './format'
import { getAttr, setAttr } from './methods'
import { createModule } from './modules'
import { binop, compare, delItem, delSlice, err, getItem, getSlice, iterate, materialize, setItem, setSlice, unaryop } from './ops'
import { hasYield, parseProgram } from './parser'
import type { PyHost, Runtime } from './runtime'
import {
  EXCEPTION_PARENTS,
  PyBuiltin,
  PyBytes,
  PyClass,
  PyDict,
  PyDictView,
  PyExc,
  PyException,
  PyFunction,
  PyInstance,
  PyIterator,
  PyList,
  PyMethod,
  PyModule,
  PyObject,
  PySet,
  PySuper,
  PyTuple,
  SandboxLimitError,
  Scope,
  dunder,
  excIsSubclass,
  isExceptionType,
  reprOf,
  strOf,
  truthy,
  typeName,
  type PyValue,
} from './values'

const NORMAL = 0
const BREAK = 1
const CONTINUE = 2
const RETURN = 3

const NO_KWARGS: Map<string, PyValue> = new Map()

export interface InterpreterOptions {
  /** Statements + loop iterations + calls before the program is stopped. */
  maxSteps?: number
  /** Characters of output before the program is stopped. */
  maxOutput?: number
  /** Python call depth before RecursionError. */
  maxDepth?: number
  /** Seed for the random module (defaults to a fresh random seed). */
  randomSeed?: number
}

/** Deep-copies containers so mutations made by an abandoned run do not leak; other objects are shared. */
function cloneBindings(vars: Map<string, PyValue>): Map<string, PyValue> {
  const memo = new Map<object, PyValue>()
  const clone = (v: PyValue): PyValue => {
    if (v === null || typeof v !== 'object') return v
    const seen = memo.get(v)
    if (seen !== undefined) return seen
    if (v instanceof PyList) {
      const out = new PyList([])
      memo.set(v, out)
      out.items = v.items.map(clone)
      return out
    }
    if (v instanceof PyTuple) {
      const out = new PyTuple([])
      memo.set(v, out)
      out.items = v.items.map(clone)
      return out
    }
    if (v instanceof PyDict) {
      const out = new PyDict()
      memo.set(v, out)
      for (const [h, [k, val]] of v.map) out.map.set(h, [clone(k), clone(val)])
      return out
    }
    if (v instanceof PySet) {
      const out = new PySet()
      memo.set(v, out)
      for (const [h, item] of v.map) out.map.set(h, clone(item))
      return out
    }
    if (v instanceof PyDictView) {
      const out = new PyDictView(v.kind, clone(v.dict) as PyDict)
      memo.set(v, out)
      return out
    }
    return v
  }
  return new Map([...vars].map(([k, v]) => [k, clone(v)]))
}

export class Interpreter implements Runtime {
  host: PyHost
  readonly globals = new Scope()
  private builtins: Map<string, PyValue>
  private types: Map<string, PyBuiltin>
  private modules = new Map<string, PyModule>()
  private steps = 0
  private outputChars = 0
  private depth = 0
  private frames: string[] = ['<module>']
  private retval: PyValue = null
  private handling: PyException[] = []
  private callees: { fn: PyFunction; self: PyValue }[] = []
  private stdinPos = 0
  private maxSteps: number
  private maxOutput: number
  private maxDepth: number
  readonly randomSeed?: number

  constructor(host: PyHost, options: InterpreterOptions = {}) {
    this.host = host
    this.maxSteps = options.maxSteps ?? 2_000_000
    this.maxOutput = options.maxOutput ?? 200_000
    this.maxDepth = options.maxDepth ?? 300
    this.randomSeed = options.randomSeed
    const { builtins, types } = createBuiltins(this)
    this.builtins = builtins
    this.types = types
    this.globals.vars.set('__name__', '__main__')
    builtins.set(
      'super',
      new PyBuiltin('super', () => {
        const callee = this.callees[this.callees.length - 1]
        const self = callee?.self
        if (!callee?.fn.owner || !(self instanceof PyInstance || (self instanceof PyExc && self.cls))) err('RuntimeError', 'super(): no arguments')
        return new PySuper(self as PyInstance, callee.fn.owner)
      }),
    )
  }

  /** Runs a whole program. Throws PyException for uncaught errors (including SystemExit). */
  run(source: string): void {
    this.resetBudget()
    const program = parseProgram(source)
    this.guard(() => this.execBlock(program, this.globals))
  }

  /** REPL semantics: like run(), but bare expression statements echo their repr. */
  runInteractive(source: string): void {
    this.resetBudget()
    const program = parseProgram(source)
    this.guard(() => {
      for (const stmt of program) {
        if (stmt.k !== 'expr') {
          this.execStmt(stmt, this.globals)
          continue
        }
        this.tick()
        let v: PyValue
        try {
          v = this.evalExpr(stmt.e, this.globals)
        } catch (e) {
          throw this.annotate(e, stmt.line)
        }
        if (v !== null) {
          this.write(reprOf(v) + '\n')
          this.globals.vars.set('_', v)
        }
      }
    })
  }

  private resetBudget() {
    this.steps = 0
    this.outputChars = 0
    this.depth = 0
    this.frames = ['<module>']
  }

  private guard(fn: () => unknown) {
    try {
      fn()
    } catch (e) {
      throw this.toPyException(e)
    }
  }

  private toPyException(e: unknown): PyException {
    if (e instanceof PyException) return e
    if (e instanceof RangeError) {
      if (/call stack/i.test(e.message)) return new PyException('RecursionError', 'maximum recursion depth exceeded')
      if (/bigint/i.test(e.message)) return new PyException('MemoryError', 'integer too large for the sandbox')
      return new PyException('ValueError', e.message)
    }
    return new PyException('SystemError', `internal sandbox error: ${e instanceof Error ? e.message : String(e)}`)
  }

  private annotate(e: unknown, line: number): unknown {
    if (e instanceof PyException && e.pyLine === undefined) {
      e.pyLine = line
      e.pyFrame = this.frames[this.frames.length - 1]
    }
    return e
  }

  /* ------------------------------ Runtime ------------------------------ */

  tick() {
    if (++this.steps > this.maxSteps) {
      throw new SandboxLimitError(
        'TimeoutError',
        `the sandbox stopped your program after ${this.maxSteps.toLocaleString('en-US')} steps. Is there an infinite loop?`,
      )
    }
  }

  write(text: string) {
    this.outputChars += text.length
    if (this.outputChars > this.maxOutput) {
      throw new SandboxLimitError('RuntimeError', `output limit reached (${this.maxOutput.toLocaleString('en-US')} characters)`)
    }
    this.host.write(text)
  }

  readLine(): string | null {
    const source = this.host.stdin ?? []
    if (typeof source === 'function') return source()
    if (this.stdinPos >= source.length) return null
    return source[this.stdinPos++]
  }

  /** Copies the module-level variables (lists, dicts and sets deeply) so a REPL statement can be undone. */
  snapshotGlobals(): Map<string, PyValue> {
    return cloneBindings(this.globals.vars)
  }

  restoreGlobals(snapshot: Map<string, PyValue>) {
    this.globals.vars = cloneBindings(snapshot)
  }

  typeObject(name: string): PyBuiltin {
    let t = this.types.get(name)
    if (!t) {
      t = new PyBuiltin(name, (a) => (isExceptionType(name) ? new PyExc(name, a) : err('TypeError', `cannot create '${name}' instances`)), name)
      this.types.set(name, t)
    }
    return t
  }

  importModule(name: string): PyModule {
    const cached = this.modules.get(name)
    if (cached) return cached
    const mod = createModule(name, this)
    if (!mod) err('ModuleNotFoundError', `No module named ${reprOf(name)}`)
    this.modules.set(name, mod)
    return mod
  }

  getAttr(obj: PyValue, name: string): PyValue {
    return getAttr(obj, name, this)
  }

  setAttr(obj: PyValue, name: string, value: PyValue) {
    setAttr(obj, name, value)
  }

  globalNames(): string[] {
    return [...this.globals.vars.keys()]
  }

  call(fn: PyValue, args: PyValue[], kwargs: Map<string, PyValue> = NO_KWARGS): PyValue {
    if (fn instanceof PyBuiltin) return fn.fn(args, kwargs)
    if (fn instanceof PyFunction) return this.callFunction(fn, args, kwargs)
    if (fn instanceof PyMethod) return this.call(fn.fn, [fn.self, ...args], kwargs)
    if (fn instanceof PyClass) {
      this.tick()
      const obj = new PyInstance(fn)
      const init = fn.find('__init__')
      if (init !== undefined) this.call(init, [obj, ...args], kwargs)
      else if (args.length || kwargs.size) err('TypeError', `${fn.name}() takes no arguments`)
      return obj
    }
    if (fn instanceof PyInstance) {
      const own = fn.cls.find('__call__')
      if (own !== undefined) return this.call(own, [fn, ...args], kwargs)
    }
    err('TypeError', `'${typeName(fn)}' object is not callable`)
  }

  private callFunction(fn: PyFunction, args: PyValue[], kwargs: Map<string, PyValue>): PyValue {
    if (this.depth >= this.maxDepth) err('RecursionError', 'maximum recursion depth exceeded')
    this.tick()
    const local = new Scope(fn.closure)
    const params = fn.params
    let ai = 0
    for (let pi = 0; pi < params.length; pi++) {
      const p = params[pi]
      if (p.dstar) {
        const extra = new PyDict()
        for (const [k, v] of kwargs) if (!params.some((q) => q.name === k && !q.star && !q.dstar)) extra.set(k, v)
        local.vars.set(p.name, extra)
        continue
      }
      if (p.star) {
        local.vars.set(p.name, new PyTuple(args.slice(ai)))
        ai = args.length
        continue
      }
      if (ai < args.length) {
        if (kwargs.has(p.name)) err('TypeError', `${fn.name}() got multiple values for argument '${p.name}'`)
        local.vars.set(p.name, args[ai++])
      } else if (kwargs.has(p.name)) {
        local.vars.set(p.name, kwargs.get(p.name) as PyValue)
      } else if (fn.defaults[pi] !== undefined) {
        local.vars.set(p.name, fn.defaults[pi] as PyValue)
      } else {
        const missing = params.filter((q, i) => !q.star && !q.dstar && i >= pi && fn.defaults[i] === undefined && !kwargs.has(q.name)).map((q) => `'${q.name}'`)
        const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}` : missing[0]
        err('TypeError', `${fn.name}() missing ${missing.length} required positional argument${missing.length > 1 ? 's' : ''}: ${list}`)
      }
    }
    if (ai < args.length) {
      const max = params.filter((p) => !p.star && !p.dstar).length
      err('TypeError', `${fn.name}() takes ${max} positional argument${max === 1 ? '' : 's'} but ${args.length} ${args.length === 1 ? 'was' : 'were'} given`)
    }
    for (const key of kwargs.keys()) {
      if (!params.some((p) => p.dstar || (p.name === key && !p.star))) err('TypeError', `${fn.name}() got an unexpected keyword argument '${key}'`)
    }
    if (fn.gen) return new PyIterator('generator', this.genBody(fn.body as Stmt[], local))
    this.depth++
    this.frames.push(fn.name)
    this.callees.push({ fn, self: args[0] ?? null })
    try {
      if (!Array.isArray(fn.body)) return this.evalExpr(fn.body, local)
      const c = this.execBlock(fn.body, local)
      if (c === RETURN) {
        const v = this.retval
        this.retval = null
        return v
      }
      return null
    } finally {
      this.depth--
      this.frames.pop()
      this.callees.pop()
    }
  }

  /* ------------------------------ statements ------------------------------ */

  private execBlock(stmts: Stmt[], scope: Scope): number {
    for (let i = 0; i < stmts.length; i++) {
      const c = this.execStmt(stmts[i], scope)
      if (c !== NORMAL) return c
    }
    return NORMAL
  }

  private execStmt(s: Stmt, scope: Scope): number {
    this.tick()
    try {
      return this.execInner(s, scope)
    } catch (e) {
      throw this.annotate(e, s.line)
    }
  }

  private execInner(s: Stmt, scope: Scope): number {
    switch (s.k) {
      case 'expr':
        this.evalExpr(s.e, scope)
        return NORMAL
      case 'assign': {
        const value = this.evalExpr(s.value, scope)
        for (const t of s.targets) this.assignTarget(t, value, scope)
        return NORMAL
      }
      case 'aug':
        this.augAssign(s.target, s.op, s.value, scope)
        return NORMAL
      case 'if':
        return truthy(this.evalExpr(s.cond, scope)) ? this.execBlock(s.body, scope) : this.execBlock(s.orelse, scope)
      case 'while':
        while (truthy(this.evalExpr(s.cond, scope))) {
          this.tick()
          const c = this.execBlock(s.body, scope)
          if (c === BREAK) return NORMAL
          if (c === RETURN) return RETURN
        }
        return this.execBlock(s.orelse, scope)
      case 'for': {
        const it = iterate(this.evalExpr(s.iter, scope))
        for (let r = it.next(); !r.done; r = it.next()) {
          this.tick()
          this.assignTarget(s.target, r.value, scope)
          const c = this.execBlock(s.body, scope)
          if (c === BREAK) return NORMAL
          if (c === RETURN) return RETURN
        }
        return this.execBlock(s.orelse, scope)
      }
      case 'def': {
        const defaults = s.params.map((p) => (p.default ? this.evalExpr(p.default, scope) : undefined))
        const fn = new PyFunction(s.name, s.params, defaults, s.body, scope.isClass && scope.parent ? scope.parent : scope)
        fn.gen = s.gen
        scope.assign(s.name, this.decorate(fn, s.decorators, scope))
        return NORMAL
      }
      case 'class':
        scope.assign(s.name, this.decorate(this.defineClass(s, scope), s.decorators, scope))
        return NORMAL
      case 'yield':
        err('SyntaxError', "'yield' outside function")
        break
      case 'return':
        this.retval = s.e ? this.evalExpr(s.e, scope) : null
        return RETURN
      case 'break':
        return BREAK
      case 'continue':
        return CONTINUE
      case 'pass':
        return NORMAL
      case 'import':
        for (const { module, alias } of s.names) {
          const mod = this.importModule(module)
          if (alias) scope.assign(alias, mod)
          else if (module.includes('.')) scope.assign(module.split('.')[0], this.importModule(module.split('.')[0]))
          else scope.assign(module, mod)
        }
        return NORMAL
      case 'from': {
        const mod = this.importModule(s.module)
        for (const { name, alias } of s.names) {
          if (name === '*') {
            for (const [k, v] of mod.attrs) if (!k.startsWith('_')) scope.assign(k, v)
            continue
          }
          const v = mod.attrs.get(name)
          if (v === undefined) err('ImportError', `cannot import name '${name}' from '${s.module}'`)
          scope.assign(alias ?? name, v)
        }
        return NORMAL
      }
      case 'try':
        return this.execTry(s.body, s.handlers, s.orelse, s.final, scope)
      case 'raise': {
        if (!s.e) {
          const current = this.handling[this.handling.length - 1]
          if (!current) err('RuntimeError', 'No active exception to reraise')
          throw current
        }
        let v = this.evalExpr(s.e, scope)
        if (v instanceof PyBuiltin && v.typeName && isExceptionType(v.typeName)) v = this.call(v, [])
        if (!(v instanceof PyExc)) err('TypeError', 'exceptions must derive from BaseException')
        const e = new PyException(v.type, strOf(v))
        e.pyValue = v
        throw e
      }
      case 'global':
        if (scope !== this.globals) for (const n of s.names) scope.globalNames.add(n)
        return NORMAL
      case 'nonlocal':
        if (scope === this.globals) err('SyntaxError', 'nonlocal declaration not allowed at module level')
        for (const n of s.names) scope.nonlocalNames.add(n)
        return NORMAL
      case 'del':
        for (const t of s.targets) this.deleteTarget(t, scope)
        return NORMAL
      case 'assert':
        if (!truthy(this.evalExpr(s.test, scope))) {
          const exc = new PyExc('AssertionError', s.msg ? [this.evalExpr(s.msg, scope)] : [])
          const e = new PyException('AssertionError', strOf(exc))
          e.pyValue = exc
          throw e
        }
        return NORMAL
      case 'with': {
        const opened: PyValue[] = []
        try {
          for (const item of s.items) {
            const v = this.evalExpr(item.expr, scope)
            if (v instanceof PyInstance && v.cls.find('__exit__') !== undefined) {
              const entered = dunder(v, '__enter__')
              opened.push(v)
              if (item.target) this.assignTarget(item.target, entered === undefined ? v : entered, scope)
              continue
            }
            if (!(v instanceof PyObject) || !(v.attrs.get('close') instanceof PyBuiltin)) {
              err('TypeError', `'${typeName(v)}' object does not support the context manager protocol`)
            }
            opened.push(v)
            if (item.target) this.assignTarget(item.target, v, scope)
          }
          return this.execBlock(s.body, scope)
        } finally {
          const kept = this.retval // calls made while closing must not replace a pending return value
          for (const v of opened.reverse()) if (v instanceof PyInstance) dunder(v, '__exit__', null, null, null)
          else ((v as PyObject).attrs.get('close') as PyBuiltin).fn([], NO_KWARGS)
          this.retval = kept
        }
      }
    }
  }

  private decorate(value: PyValue, decorators: Expr[] | undefined, scope: Scope): PyValue {
    return (decorators ?? []).reduceRight((v, d) => this.call(this.evalExpr(d, scope), [v]), value)
  }

  private defineClass(s: Extract<Stmt, { k: 'class' }>, scope: Scope): PyValue {
    const bases = s.bases.map((b) => this.evalExpr(b, scope))
    const body = new Scope(scope)
    body.isClass = true
    this.execBlock(s.body, body)
    const exception = bases.find((b): b is PyBuiltin => b instanceof PyBuiltin && !!b.typeName && isExceptionType(b.typeName))
    if (exception) {
      // Exceptions are matched by name, so except and isinstance() only need to know the parent.
      EXCEPTION_PARENTS[s.name] = exception.typeName as string
      const cls = this.fillClass(new PyClass(s.name, exception.cls ? [exception.cls] : [], this), body)
      const type = new PyBuiltin(
        s.name,
        (a, kw) => {
          const e = new PyExc(s.name, a)
          e.cls = cls
          const init = cls.find('__init__')
          if (init !== undefined) this.call(init, [e, ...a], kw)
          else if (kw.size) err('TypeError', `${s.name}() takes no keyword arguments`)
          return e
        },
        s.name,
      )
      type.cls = cls
      return type
    }
    const odd = bases.find((b) => !(b instanceof PyClass) && !(b instanceof PyBuiltin && b.typeName === 'object'))
    if (odd !== undefined) err('TypeError', `this sandbox can't inherit from ${reprOf(odd)}`)
    return this.fillClass(new PyClass(s.name, bases.filter((b): b is PyClass => b instanceof PyClass), this), body)
  }

  private fillClass(cls: PyClass, body: Scope): PyClass {
    for (const [name, v] of body.vars) {
      cls.attrs.set(name, v)
      for (const f of v instanceof PyObject ? v.attrs.values() : [v]) if (f instanceof PyFunction) f.owner = cls
    }
    return cls
  }

  /* ------------------------------ generators ------------------------------ */

  private *genBody(body: Stmt[], scope: Scope): Generator<PyValue> {
    yield* this.genBlock(body, scope)
  }

  /** execBlock for bodies that yield: runs until the next value is asked for. */
  private *genBlock(stmts: Stmt[], scope: Scope): Generator<PyValue, number> {
    for (const s of stmts) {
      const c = hasYield([s]) ? yield* this.genStmt(s, scope) : this.execStmt(s, scope)
      if (c !== NORMAL) return c
    }
    return NORMAL
  }

  private *genStmt(s: Stmt, scope: Scope): Generator<PyValue, number> {
    this.tick()
    switch (s.k) {
      case 'yield':
        if (s.from && s.e) {
          const it = iterate(this.evalExpr(s.e, scope))
          for (let r = it.next(); !r.done; r = it.next()) yield r.value
        } else yield this.evalOpt(s.e, scope)
        if (s.target) this.assignTarget(s.target, null, scope)
        return NORMAL
      case 'if':
        return yield* this.genBlock(truthy(this.evalExpr(s.cond, scope)) ? s.body : s.orelse, scope)
      case 'while':
        while (truthy(this.evalExpr(s.cond, scope))) {
          this.tick()
          const c = yield* this.genBlock(s.body, scope)
          if (c === BREAK) return NORMAL
          if (c === RETURN) return RETURN
        }
        return yield* this.genBlock(s.orelse, scope)
      case 'for': {
        const it = iterate(this.evalExpr(s.iter, scope))
        for (let r = it.next(); !r.done; r = it.next()) {
          this.tick()
          this.assignTarget(s.target, r.value, scope)
          const c = yield* this.genBlock(s.body, scope)
          if (c === BREAK) return NORMAL
          if (c === RETURN) return RETURN
        }
        return yield* this.genBlock(s.orelse, scope)
      }
      case 'try':
        try {
          return yield* this.genBlock(s.body, scope)
        } catch (e) {
          const raised = this.toPyException(e)
          const handler = raised instanceof SandboxLimitError ? undefined : s.handlers.find((h) => this.handlerMatches(h, raised, scope))
          if (!handler) throw raised
          if (handler.name) scope.assign(handler.name, this.excValue(raised))
          return yield* this.genBlock(handler.body, scope)
        } finally {
          this.execBlock(s.final, scope)
        }
      default:
        err('SyntaxError', `'yield' inside '${s.k}' is not supported in this sandbox`)
    }
  }

  private execTry(body: Stmt[], handlers: ExceptHandler[], orelse: Stmt[], final: Stmt[], scope: Scope): number {
    try {
      let raised: PyException | null = null
      let completion = NORMAL
      try {
        completion = this.execBlock(body, scope)
      } catch (e) {
        raised = this.toPyException(e)
        if (raised instanceof SandboxLimitError) throw raised
      }
      if (raised) {
        const handler = handlers.find((h) => this.handlerMatches(h, raised as PyException, scope))
        if (!handler) throw raised
        if (handler.name) scope.assign(handler.name, this.excValue(raised))
        this.handling.push(raised)
        try {
          return this.execBlock(handler.body, scope)
        } finally {
          this.handling.pop()
        }
      }
      if (completion !== NORMAL) return completion
      return this.execBlock(orelse, scope)
    } finally {
      if (final.length) {
        const kept = this.retval
        const c = this.execBlock(final, scope)
        // A return/break inside `finally` overrides the pending result or exception, as in Python.
        // eslint-disable-next-line no-unsafe-finally
        if (c !== NORMAL) return c
        this.retval = kept
      }
    }
  }

  private handlerMatches(h: ExceptHandler, e: PyException, scope: Scope): boolean {
    if (!h.type) return true
    const t = this.evalExpr(h.type, scope)
    const options = t instanceof PyTuple ? t.items : [t]
    return options.some((x) => {
      if (!(x instanceof PyBuiltin) || !x.typeName || !isExceptionType(x.typeName)) {
        err('TypeError', 'catching classes that do not inherit from BaseException is not allowed')
      }
      return excIsSubclass(e.pyType, x.typeName)
    })
  }

  private excValue(e: PyException): PyExc {
    if (!e.pyValue) e.pyValue = new PyExc(e.pyType, e.pyMessage ? [e.pyMessage] : [])
    return e.pyValue
  }

  private augAssign(t: Target, op: string, valueExpr: Expr, scope: Scope) {
    const combine = (cur: PyValue, val: PyValue): PyValue => {
      if (cur instanceof PyList && op === '+') {
        cur.items.push(...materialize(val))
        return cur
      }
      return binop(op, cur, val)
    }
    if (t.k === 'name') {
      const cur = this.lookup(t.id, scope)
      scope.assign(t.id, combine(cur, this.evalExpr(valueExpr, scope)))
    } else if (t.k === 'index') {
      const obj = this.evalExpr(t.obj, scope)
      if (t.index.k === 'slice') {
        const lo = this.evalOpt(t.index.lo, scope)
        const hi = this.evalOpt(t.index.hi, scope)
        const step = this.evalOpt(t.index.step, scope)
        setSlice(obj, lo, hi, step, combine(getSlice(obj, lo, hi, step), this.evalExpr(valueExpr, scope)))
        return
      }
      const idx = this.evalExpr(t.index, scope)
      setItem(obj, idx, combine(getItem(obj, idx), this.evalExpr(valueExpr, scope)))
    } else if (t.k === 'attr') {
      const obj = this.evalExpr(t.obj, scope)
      this.setAttr(obj, t.name, combine(this.getAttr(obj, t.name), this.evalExpr(valueExpr, scope)))
    }
  }

  private assignTarget(t: Target, value: PyValue, scope: Scope) {
    switch (t.k) {
      case 'name':
        scope.assign(t.id, value)
        return
      case 'index': {
        const obj = this.evalExpr(t.obj, scope)
        if (t.index.k === 'slice') {
          setSlice(obj, this.evalOpt(t.index.lo, scope), this.evalOpt(t.index.hi, scope), this.evalOpt(t.index.step, scope), value)
        } else setItem(obj, this.evalExpr(t.index, scope), value)
        return
      }
      case 'attr':
        this.setAttr(this.evalExpr(t.obj, scope), t.name, value)
        return
      case 'tuple': {
        const items = materialize(value)
        const star = t.items.findIndex((x) => x.k === 'star')
        if (star >= 0) {
          const after = t.items.length - star - 1
          if (items.length < star + after) err('ValueError', `not enough values to unpack (expected at least ${star + after}, got ${items.length})`)
          const rest = items.splice(star, items.length - star - after)
          items.splice(star, 0, new PyList(rest))
        }
        if (items.length < t.items.length) {
          err('ValueError', `not enough values to unpack (expected ${t.items.length}, got ${items.length})`)
        }
        if (items.length > t.items.length) err('ValueError', `too many values to unpack (expected ${t.items.length})`)
        t.items.forEach((sub, i) => this.assignTarget(sub, items[i], scope))
        return
      }
      case 'star':
        this.assignTarget(t.target, value, scope)
    }
  }

  private deleteTarget(t: Target, scope: Scope) {
    switch (t.k) {
      case 'name': {
        const home = scope.globalNames.has(t.id) ? this.globals : scope
        if (!home.vars.delete(t.id)) err('NameError', `name '${t.id}' is not defined`)
        return
      }
      case 'index': {
        const obj = this.evalExpr(t.obj, scope)
        if (t.index.k === 'slice') delSlice(obj, this.evalOpt(t.index.lo, scope), this.evalOpt(t.index.hi, scope), this.evalOpt(t.index.step, scope))
        else delItem(obj, this.evalExpr(t.index, scope))
        return
      }
      case 'attr':
        err('AttributeError', `cannot delete attribute '${t.name}'`)
        break
      case 'tuple':
        for (const sub of t.items) this.deleteTarget(sub, scope)
        return
      case 'star':
        err('SyntaxError', 'cannot delete starred')
    }
  }

  /* ------------------------------ expressions ------------------------------ */

  /** The items of a list, tuple, set or call, with every `*x` spread out. */
  private evalItems(items: Expr[], scope: Scope): PyValue[] {
    const out: PyValue[] = []
    for (const x of items) {
      if (x.k === 'star') for (const v of materialize(this.evalExpr(x.e, scope))) out.push(v)
      else out.push(this.evalExpr(x, scope))
    }
    return out
  }

  private mapping(v: PyValue): [PyValue, PyValue][] {
    if (!(v instanceof PyDict)) err('TypeError', `'${typeName(v)}' object is not a mapping`)
    return v.entries()
  }

  private lookup(id: string, scope: Scope): PyValue {
    const v = scope.lookup(id)
    if (v !== undefined) return v
    const b = this.builtins.get(id)
    if (b !== undefined) return b
    err('NameError', `name '${id}' is not defined`)
  }

  private evalOpt(e: Expr | null, scope: Scope): PyValue {
    return e ? this.evalExpr(e, scope) : null
  }

  private renderFString(parts: FStringPart[], scope: Scope): string {
    let out = ''
    for (const part of parts) {
      if (typeof part === 'string') {
        out += part
        continue
      }
      let v = this.evalExpr(part.expr, scope)
      if (part.conv === 'r') v = reprOf(v)
      else if (part.conv === 's') v = strOf(v)
      out += formatValue(v, part.spec ? this.renderFString(part.spec, scope) : '')
    }
    return out
  }

  evalExpr(e: Expr, scope: Scope): PyValue {
    switch (e.k) {
      case 'num':
      case 'str':
        return e.v
      case 'const':
        return e.v
      case 'bytes':
        return new PyBytes(e.v)
      case 'fstr':
        return this.renderFString(e.parts, scope)
      case 'name':
        return this.lookup(e.id, scope)
      case 'list':
        return new PyList(this.evalItems(e.items, scope))
      case 'tuple':
        return new PyTuple(this.evalItems(e.items, scope))
      case 'set':
        return new PySet(this.evalItems(e.items, scope))
      case 'dict': {
        const d = new PyDict()
        for (const [k, v] of e.entries) {
          if (k) d.set(this.evalExpr(k, scope), this.evalExpr(v, scope))
          else for (const [k2, v2] of this.mapping(this.evalExpr(v, scope))) d.set(k2, v2)
        }
        return d
      }
      case 'star':
        err('SyntaxError', "can't use starred expression here")
        break
      case 'bin':
        return binop(e.op, this.evalExpr(e.l, scope), this.evalExpr(e.r, scope))
      case 'unary':
        return unaryop(e.op, this.evalExpr(e.e, scope))
      case 'not':
        return !truthy(this.evalExpr(e.e, scope))
      case 'bool': {
        const l = this.evalExpr(e.l, scope)
        if (e.op === 'and') return truthy(l) ? this.evalExpr(e.r, scope) : l
        return truthy(l) ? l : this.evalExpr(e.r, scope)
      }
      case 'cmp': {
        let left = this.evalExpr(e.first, scope)
        for (let i = 0; i < e.ops.length; i++) {
          const right = this.evalExpr(e.rest[i], scope)
          if (!compare(e.ops[i], left, right)) return false
          left = right
        }
        return true
      }
      case 'call': {
        const fn = this.evalExpr(e.fn, scope)
        const args = this.evalItems(e.args, scope)
        let kwargs = NO_KWARGS
        if (e.kwargs.length) {
          kwargs = new Map()
          for (const [k, x] of e.kwargs) {
            const val = this.evalExpr(x, scope)
            if (k !== null) kwargs.set(k, val)
            else for (const [k2, v2] of this.mapping(val)) kwargs.set(strOf(k2), v2)
          }
        }
        return this.call(fn, args, kwargs)
      }
      case 'attr':
        return this.getAttr(this.evalExpr(e.obj, scope), e.name)
      case 'index': {
        const obj = this.evalExpr(e.obj, scope)
        if (e.index.k === 'slice') {
          return getSlice(obj, this.evalOpt(e.index.lo, scope), this.evalOpt(e.index.hi, scope), this.evalOpt(e.index.step, scope))
        }
        return getItem(obj, this.evalExpr(e.index, scope))
      }
      case 'slice':
        err('SyntaxError', 'invalid syntax')
        break
      case 'ifexp':
        return truthy(this.evalExpr(e.cond, scope)) ? this.evalExpr(e.then, scope) : this.evalExpr(e.orelse, scope)
      case 'lambda': {
        const defaults = e.params.map((p) => (p.default ? this.evalExpr(p.default, scope) : undefined))
        return new PyFunction('<lambda>', e.params, defaults, e.body, scope.isClass && scope.parent ? scope.parent : scope)
      }
      case 'comp':
        return this.comprehension(e, scope)
    }
    err('SystemError', 'unknown expression')
  }

  private comprehension(e: Extract<Expr, { k: 'comp' }>, scope: Scope): PyValue {
    if (e.kind === 'gen') return new PyIterator('generator', this.lazyComp(e, scope))
    const inner = new Scope(scope)
    if (e.kind === 'list') {
      const out: PyValue[] = []
      this.runComp(e.gens, 0, scope, inner, () => out.push(this.evalExpr(e.elt, inner)))
      return new PyList(out)
    }
    if (e.kind === 'set') {
      const out = new PySet()
      this.runComp(e.gens, 0, scope, inner, () => out.add(this.evalExpr(e.elt, inner)))
      return out
    }
    const out = new PyDict()
    this.runComp(e.gens, 0, scope, inner, () => out.set(this.evalExpr(e.elt, inner), this.evalExpr(e.val as Expr, inner)))
    return out
  }

  private runComp(gens: Comprehension[], gi: number, outer: Scope, inner: Scope, emit: () => void) {
    const g = gens[gi]
    const it = iterate(this.evalExpr(g.iter, gi === 0 ? outer : inner))
    for (let r = it.next(); !r.done; r = it.next()) {
      this.tick()
      this.assignTarget(g.target, r.value, inner)
      if (g.ifs.every((c) => truthy(this.evalExpr(c, inner)))) {
        if (gi + 1 < gens.length) this.runComp(gens, gi + 1, outer, inner, emit)
        else emit()
      }
    }
  }

  private *lazyComp(e: Extract<Expr, { k: 'comp' }>, scope: Scope): Generator<PyValue> {
    const inner = new Scope(scope)
    yield* this.lazyLevel(e, 0, scope, inner)
  }

  private *lazyLevel(e: Extract<Expr, { k: 'comp' }>, gi: number, outer: Scope, inner: Scope): Generator<PyValue> {
    const g = e.gens[gi]
    const it = iterate(this.evalExpr(g.iter, gi === 0 ? outer : inner))
    for (let r = it.next(); !r.done; r = it.next()) {
      this.tick()
      this.assignTarget(g.target, r.value, inner)
      if (!g.ifs.every((c) => truthy(this.evalExpr(c, inner)))) continue
      if (gi + 1 < e.gens.length) yield* this.lazyLevel(e, gi + 1, outer, inner)
      else yield this.evalExpr(e.elt, inner)
    }
  }
}
