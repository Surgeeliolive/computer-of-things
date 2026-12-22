// A small POSIX-ish command-line parser: quotes, escapes, $VARS, ~, globs, pipes,
// redirections (> >> < 2> 2>&1) and sequences (; && ||).

export interface Word {
  text: string
  /** Contains an unquoted * or ? and may be glob-expanded. */
  glob: boolean
}

export type RedirectOp = '>' | '>>' | '<' | '2>' | '2>>' | '2>&1'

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

const OPERATORS = ['2>&1', '2>>', '&&', '||', '>>', '2>', '|', ';', '>', '<'] as const

export function tokenize(line: string, env: Record<string, string>, home: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let current = ''
  let inWord = false
  let glob = false
  let quotedStart = false

  const pushWord = () => {
    if (inWord) tokens.push({ type: 'word', word: { text: current, glob } })
    current = ''
    inWord = false
    glob = false
    quotedStart = false
  }

  const readVar = (): string => {
    // i points at '$'
    const next = line[i + 1]
    if (next === '?') {
      i += 2
      return env['?'] ?? '0'
    }
    if (next === '{') {
      const end = line.indexOf('}', i + 2)
      if (end < 0) throw new ParseError('bad substitution')
      const name = line.slice(i + 2, end)
      i = end + 1
      return env[name] ?? ''
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(line.slice(i + 1))
    if (!m) {
      i += 1
      return '$'
    }
    i += 1 + m[0].length
    return env[m[0]] ?? ''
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
      const isFdRedirect = op.startsWith('2')
      if (!isFdRedirect || !inWord) {
        pushWord()
        tokens.push({ type: 'op', op })
        i += op.length
        continue
      }
    }

    if (ch === "'") {
      const end = line.indexOf("'", i + 1)
      if (end < 0) throw new ParseError("unexpected EOF while looking for matching `''")
      if (!inWord) quotedStart = true
      current += line.slice(i + 1, end)
      inWord = true
      i = end + 1
      continue
    }

    if (ch === '"') {
      if (!inWord) quotedStart = true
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
          current += readVar()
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

    if (ch === '$') {
      current += readVar()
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

export function parse(line: string, env: Record<string, string>, home: string): SequenceItem[] {
  const tokens = tokenize(line, env, home)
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
        command.redirects.push({ op: '2>&1', target: '' })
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
