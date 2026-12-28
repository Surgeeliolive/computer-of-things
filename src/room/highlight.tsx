// Just enough Python highlighting to make the Code Sandbox easy to read.
import type { ReactNode } from 'react'

const TOKENS = new RegExp(
  [
    /(#.*)/, // 1 comment
    /([rbfuRBFU]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))/, // 2 string
    /\b(and|as|assert|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b/, // 3 keyword
    /\b(0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/, // 4 number
    /\b([A-Za-z_]\w*)(?=\s*\()/, // 5 function call
  ]
    .map((r) => r.source)
    .join('|'),
  'g',
)

const COLORS = ['#958aae', '#e6b566', '#a99bff', '#f48fd0', '#6fd3e3']

export function highlightPython(code: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const m of code.matchAll(TOKENS)) {
    const at = m.index
    if (at > last) out.push(code.slice(last, at))
    const group = m.slice(1).findIndex((g) => g !== undefined)
    out.push(
      <span key={at} style={{ color: COLORS[group] }}>
        {m[0]}
      </span>,
    )
    last = at + m[0].length
  }
  out.push(code.slice(last))
  return out
}
