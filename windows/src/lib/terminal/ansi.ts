// Minimal ANSI SGR support: commands colour their output with escape codes and the
// terminal view turns them into styled spans.

const wrap = (code: string) => (s: string) => `\x1b[${code}m${s}\x1b[0m`

export const color = {
  bold: wrap('1'),
  dim: wrap('2'),
  red: wrap('31'),
  green: wrap('32'),
  yellow: wrap('33'),
  blue: wrap('34'),
  magenta: wrap('35'),
  cyan: wrap('36'),
  gray: wrap('90'),
  boldRed: wrap('1;31'),
  boldGreen: wrap('1;32'),
  boldBlue: wrap('1;34'),
  boldCyan: wrap('1;36'),
  boldYellow: wrap('1;33'),
}

export interface AnsiSpan {
  text: string
  fg?: string
  bold?: boolean
  dim?: boolean
}

const FG: Record<number, string> = {
  30: 'black',
  31: 'red',
  32: 'green',
  33: 'yellow',
  34: 'blue',
  35: 'magenta',
  36: 'cyan',
  37: 'white',
  90: 'gray',
  91: 'red',
  92: 'green',
  93: 'yellow',
  94: 'blue',
  95: 'magenta',
  96: 'cyan',
  97: 'white',
}

// eslint-disable-next-line no-control-regex
const SGR = /\x1b\[([0-9;]*)m/g

export function parseAnsi(text: string): AnsiSpan[] {
  const spans: AnsiSpan[] = []
  let style: Omit<AnsiSpan, 'text'> = {}
  let last = 0
  const push = (t: string) => {
    if (!t) return
    const prev = spans[spans.length - 1]
    if (prev && prev.fg === style.fg && prev.bold === style.bold && prev.dim === style.dim) prev.text += t
    else spans.push({ text: t, ...style })
  }
  for (let m = SGR.exec(text); m; m = SGR.exec(text)) {
    push(text.slice(last, m.index))
    last = SGR.lastIndex
    const codes = m[1] === '' ? [0] : m[1].split(';').map(Number)
    for (const code of codes) {
      if (code === 0) style = {}
      else if (code === 1) style = { ...style, bold: true }
      else if (code === 2) style = { ...style, dim: true }
      else if (code === 22) style = { ...style, bold: undefined, dim: undefined }
      else if (code === 39) style = { ...style, fg: undefined }
      else if (FG[code]) style = { ...style, fg: FG[code] }
    }
  }
  push(text.slice(last))
  SGR.lastIndex = 0
  return spans
}

export function stripAnsi(text: string): string {
  return text.replace(SGR, '')
}
