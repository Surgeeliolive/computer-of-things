// A small POSIX-ish command-line parser: quotes, escapes, $VARS, ~, globs, pipes,
// redirections (> >> < 2> 2>&1) and sequences (; && ||).

import { Incomplete, skipPiece } from './script'

export interface Word {
  text: string
  /** Some of it was in quotes, so an empty value still counts as a word. */
  quoted: boolean
  /** Contains an unquoted * or ? and may be glob-expanded. */
  glob: boolean
}

export type RedirectOp = '>' | '>>' | '<' | '<<<' | '2>' | '2>>' | '2>&1' | '>&2' | '&>' | '&>>'

export interface Redirect {
  op: RedirectOp
  target: string
}

export interface SimpleCommand {
  words: Word[]
  redirects: Redirect[]
}

export interface Pipeline {
  commands: SimpleCommand[]
}

export interface SequenceItem {
  /** Operator that precedes this pipeline (null for the first one). */
  op: ';' | '&&' | '||' | null
  pipeline: Pipeline
}

export class ParseError extends Error {}

type Token = { type: 'word'; word: Word } | { type: 'op'; op: string }

const OPERATORS = ['2>&1', '1>&2', '>&2', '&>>', '&>', '2>>', '1>>', '&&', '||', '<<<', '>>', '2>', '1>', '|', ';', '>', '<'] as const
const SAME_AS: Record<string, string> = { '1>&2': '>&2', '1>>': '>>', '1>': '>' }

/** Gives the text for $name, ${...}, $(...) and $((...)). `expr` comes without the $. */
export type Expander = (expr: string, quoted: boolean) => string

export function tokenize(line: string, expand: Expander, home: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let current = ''
  let inWord = false
  let glob = false
  let quotedStart = false
  let quoted = false

  const pushWord = () => {
    if (inWord) tokens.push({ type: 'word', word: { text: current, glob, quoted } })
    current = ''
    inWord = false
    glob = false
    quotedStart = false
    quoted = false
  }

  const piece = (): string => {
    const start = i
    try {
      i = skipPiece(line, i)
    } catch (e) {
      if (e instanceof Incomplete) throw new ParseError(line[start] === '`' || line[start + 1] === '(' ? "unexpected EOF while looking for matching `)'" : 'bad substitution')
      throw e
    }
    return line.slice(start + 1, i)
  }

  const readVar = (inQuotes: boolean): string => {
    // i points at '$'
    const next = line[i + 1]
    if (next === '{' || next === '(') return expand(piece(), inQuotes)
    if (next !== undefined && /[?@*#$!\d]/.test(next)) {
      i += 2
      return expand(next, inQuotes)
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(line.slice(i + 1))
    if (!m) {
      i += 1
      return '$'
    }
    i += 1 + m[0].length
    return expand(m[0], inQuotes)
  }

  while (i < line.length) {
    const ch = line[i]

    // Whitespace ends the current word.
    if (ch === ' ' || ch === '\t') {
      pushWord()
      i++
      continue
    }

    // Comments start at an unquoted # at the beginning of a word.
    if (ch === '#' && !inWord) break

    // Operators (only outside words, or immediately ending one).
    const op = OPERATORS.find((o) => line.startsWith(o, i))
    if (op) {
      // "2>" only counts as an operator at the start of a word.
      const isFdRedirect = /^[12]/.test(op)
      if (!isFdRedirect || !inWord) {
        pushWord()
        tokens.push({ type: 'op', op: SAME_AS[op] ?? op })
        i += op.length
        continue
      }
    }

    if (ch === "'") {
      const end = line.indexOf("'", i + 1)
      if (end < 0) throw new ParseError("unexpected EOF while looking for matching `''")
      if (!inWord) quotedStart = true
      quoted = true
      current += line.slice(i + 1, end)
      inWord = true
      i = end + 1
      continue
    }

    if (ch === '"') {
      if (!inWord) quotedStart = true
      quoted = true
      inWord = true
      i++
      let closed = false
      while (i < line.length) {
        const c = line[i]
        if (c === '"') {
          closed = true
          i++
          break
        }
        if (c === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1])) {
          current += line[i + 1]
          i += 2
          continue
        }
        if (c === '$') {
          current += readVar(true)
          continue
        }
        if (c === '`') {
          current += expand(`(${piece().slice(0, -1)})`, true)
          continue
        }
        current += c
        i++
      }
      if (!closed) throw new ParseError('unexpected EOF while looking for matching `"\'')
      continue
    }

    if (ch === '\\') {
      if (i + 1 < line.length) current += line[i + 1]
      inWord = true
      i += 2
      continue
    }

    if (ch === '$' && line[i + 1] === "'") {
      i++
      current += piece().slice(0, -1).replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)/g, (_, e: string) =>
        e[0] === 'x' ? String.fromCharCode(parseInt(e.slice(1), 16)) : /^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8)) : ({ n: '\n', t: '\t', r: '\r', e: '\x1b', a: '\x07' } as Record<string, string>)[e] ?? e,
      )
      inWord = true
      quoted = true
      continue
    }

    if (ch === '`') {
      current += expand(`(${piece().slice(0, -1)})`, false)
      inWord = true
      continue
    }

    if (ch === '$') {
      current += readVar(false)
      inWord = true
      continue
    }

    if (ch === '~' && !inWord && !quotedStart) {
      const next = line[i + 1]
      if (next === undefined || next === '/' || next === ' ') {
        current += home
        inWord = true
        i++
        continue
      }
    }

    if (ch === '*' || ch === '?') glob = true
    current += ch
    inWord = true
    i++
  }
  pushWord()
  return tokens
}

export function parse(line: string, expand: Expander, home: string): SequenceItem[] {
  const tokens = tokenize(line, expand, home)
  const items: SequenceItem[] = []
  let pipeline: Pipeline = { commands: [] }
  let command: SimpleCommand = { words: [], redirects: [] }
  let pendingOp: SequenceItem['op'] = null

  const endCommand = (nextToken: string) => {
    if (command.words.length === 0 && command.redirects.length === 0) {
      throw new ParseError(`syntax error near unexpected token \`${nextToken}'`)
    }
    pipeline.commands.push(command)
    command = { words: [], redirects: [] }
  }

  for (let t = 0; t < tokens.length; t++) {
    const token = tokens[t]
    if (token.type === 'word') {
      command.words.push(token.word)
      continue
    }
    switch (token.op) {
      case '|':
        endCommand('|')
        break
      case ';':
      case '&&':
      case '||':
        endCommand(token.op)
        items.push({ op: pendingOp, pipeline })
        pipeline = { commands: [] }
        pendingOp = token.op
        break
      case '2>&1':
      case '>&2':
        command.redirects.push({ op: token.op, target: '' })
        break
      default: {
        const target = tokens[t + 1]
        if (!target || target.type !== 'word') throw new ParseError("syntax error near unexpected token `newline'")
        command.redirects.push({ op: token.op as RedirectOp, target: target.word.text })
        t++
      }
    }
  }

  if (command.words.length || command.redirects.length) {
    pipeline.commands.push(command)
  } else if (pipeline.commands.length > 0) {
    throw new ParseError("syntax error near unexpected token `newline'")
  }
  if (pipeline.commands.length) items.push({ op: pendingOp, pipeline })
  else if (pendingOp && pendingOp !== ';') throw new ParseError("syntax error near unexpected token `newline'")
  return items
}
