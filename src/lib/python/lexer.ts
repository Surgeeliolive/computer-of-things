// Tokenizer for the sandboxed Python subset, including INDENT/DEDENT handling.
import { PyException } from './values'


export type TokType = 'NAME' | 'NUMBER' | 'STRING' | 'OP' | 'NEWLINE' | 'INDENT' | 'DEDENT' | 'EOF'

export interface Token {
  type: TokType
  value: string
  line: number
  /** STRING only: lower-cased prefix such as 'f', 'r', 'b', 'rb'. */
  prefix?: string
}

const OPS = [
  '**=', '//=', '>>=', '<<=', '!=', '==', '<=', '>=', '**', '//', '<<', '>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '->', ':=',
  '+', '-', '*', '/', '%', '&', '|', '^', '~', '<', '>', '(', ')', '[', ']', '{', '}', ',', ':', '.', ';', '=', '@',
]

export function syntaxError(message: string, line: number, type = 'SyntaxError'): PyException {
  const e = new PyException(type, message)
  e.pyLine = line
  return e
}

export function tokenize(source: string): Token[] {
  const src = source.replace(/\r\n?/g, '\n')
  const tokens: Token[] = []
  const indents = [0]
  let i = 0
  let line = 1
  let depth = 0 // bracket nesting: newlines inside brackets are ignored
  let atLineStart = true

  const push = (type: TokType, value: string, extra?: Partial<Token>) => tokens.push({ type, value, line, ...extra })

  while (i < src.length) {
    if (atLineStart && depth === 0) {
      // Measure indentation.
      let width = 0
      let j = i
      while (j < src.length && (src[j] === ' ' || src[j] === '\t')) {
        width = src[j] === '\t' ? (Math.floor(width / 8) + 1) * 8 : width + 1
        j++
      }
      // Blank or comment-only lines don't affect indentation.
      if (j >= src.length || src[j] === '\n' || src[j] === '#') {
        while (j < src.length && src[j] !== '\n') j++
        if (j < src.length) {
          j++
          line++
        }
        i = j
        continue
      }
      i = j
      atLineStart = false
      const top = indents[indents.length - 1]
      if (width > top) {
        indents.push(width)
        push('INDENT', '')
      } else if (width < top) {
        while (indents.length > 1 && width < indents[indents.length - 1]) {
          indents.pop()
          push('DEDENT', '')
        }
        if (width !== indents[indents.length - 1]) {
          throw syntaxError('unindent does not match any outer indentation level', line, 'IndentationError')
        }
      }
    }

    const ch = src[i]

    if (ch === '\n') {
      if (depth === 0) {
        const last = tokens[tokens.length - 1]
        if (last && last.type !== 'NEWLINE' && last.type !== 'INDENT' && last.type !== 'DEDENT') push('NEWLINE', '')
        atLineStart = true
      }
      line++
      i++
      continue
    }
    if (ch === ' ' || ch === '\t') {
      i++
      continue
    }
    if (ch === '#') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    if (ch === '\\' && src[i + 1] === '\n') {
      i += 2
      line++
      continue
    }

    // Strings (with optional prefixes).
    const strMatch = /^([rRbBfFuU]{0,2})(['"])/.exec(src.slice(i, i + 4))
    if (strMatch && (strMatch[1].length === 0 || /^[a-zA-Z]+$/.test(strMatch[1]))) {
      const prefix = strMatch[1].toLowerCase()
      if (prefix && !/^(r|b|f|u|rb|br|fr|rf)$/.test(prefix)) {
        // Not a string prefix after all (e.g. a name like `bf"`): fall through to NAME.
      } else {
        const quote = strMatch[2]
        let j = i + strMatch[1].length
        const triple = src.startsWith(quote.repeat(3), j)
        const delim = triple ? quote.repeat(3) : quote
        j += delim.length
        const startLine = line
        let body = ''
        let closed = false
        while (j < src.length) {
          if (src.startsWith(delim, j)) {
            closed = true
            j += delim.length
            break
          }
          const c = src[j]
          if (c === '\\' && j + 1 < src.length) {
            body += c + src[j + 1]
            if (src[j + 1] === '\n') line++
            j += 2
            continue
          }
          if (c === '\n') {
            if (!triple) throw syntaxError('unterminated string literal', startLine)
            line++
          }
          body += c
          j++
        }
        if (!closed) throw syntaxError(triple ? 'unterminated triple-quoted string literal' : 'unterminated string literal', startLine)
        tokens.push({ type: 'STRING', value: body, line: startLine, prefix })
        i = j
        continue
      }
    }

    // Numbers.
    const num = /^(0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(\d[\d_]*)?\.?\d[\d_]*([eE][+-]?\d+)?)/.exec(src.slice(i))
    if (num && num[0] && (/\d/.test(ch) || (ch === '.' && /\d/.test(src[i + 1] ?? '')))) {
      let text = num[0]
      // "1." is a valid float.
      if (/^\d[\d_]*$/.test(text) && src[i + text.length] === '.' && !/[a-zA-Z_.]/.test(src[i + text.length + 1] ?? '')) {
        text += '.'
      }
      push('NUMBER', text)
      i += text.length
      continue
    }

    // Names and keywords.
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))
    if (name) {
      push('NAME', name[0])
      i += name[0].length
      continue
    }

    const op = OPS.find((o) => src.startsWith(o, i))
    if (op) {
      if (op === '(' || op === '[' || op === '{') depth++
      if (op === ')' || op === ']' || op === '}') depth = Math.max(0, depth - 1)
      push('OP', op)
      i += op.length
      continue
    }

    throw syntaxError(`invalid character '${ch}'`, line)
  }

  const last = tokens[tokens.length - 1]
  if (last && last.type !== 'NEWLINE' && last.type !== 'DEDENT') push('NEWLINE', '')
  while (indents.length > 1) {
    indents.pop()
    push('DEDENT', '')
  }
  push('EOF', '')
  return tokens
}
