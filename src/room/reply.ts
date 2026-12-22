// The small slice of Markdown tutors write: paragraphs, headings, lists and code fences.
export type ReplyBlock =
  | { kind: 'p' | 'h' | 'code'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[]; start: number }

export function parseReply(text: string): ReplyBlock[] {
  const out: ReplyBlock[] = []
  const lines = text.replace(/\r/g, '').split('\n')
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) out.push({ kind: 'p', text: paragraph.join(' ') })
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      flush()
      const code: string[] = []
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i])
      out.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    const item = /^\s*(?:[-*•]|(\d+)[.)])\s+(.+)$/.exec(line)
    if (item) {
      flush()
      const last = out[out.length - 1]
      if (item[1] === undefined) {
        if (last?.kind === 'ul') last.items.push(item[2])
        else out.push({ kind: 'ul', items: [item[2]] })
      } else if (last?.kind === 'ol') last.items.push(item[2])
      else out.push({ kind: 'ol', items: [item[2]], start: Number(item[1]) })
      continue
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    if (heading) {
      flush()
      out.push({ kind: 'h', text: heading[1] })
    } else if (!line.trim()) flush()
    else paragraph.push(line.trim())
  }
  flush()
  return out
}
