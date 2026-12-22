// Last line of defence for the Socratic rule: whatever a model says, flags and the answers to
// questions the learner hasn't solved yet never reach the screen.
//
// The model never sees answers (rooms only ship SHA-256 hashes), but it can still work one out
// from the task text ("1011 in decimal is 11"). Every 1–4 word window of the reply is normalised the
// way the question expects and hashed; a window whose hash matches an unsolved answer is masked.
import { FLAG_PREFIX } from '../../config/economy'
import type { Question } from '../../types/content'
import { FLAG_PATTERN, normalizeAnswer, sha256Hex } from '../answers'

export const MASK = '▒▒▒▒'

/** Words that, right before a one- or two-character answer, suggest it is being stated as the answer. */
const STATING = new Set(['is', 'are', 'was', 'were', 'be', 'equals', 'equal', 'makes', 'gives', 'get', 'got', 'found', 'shows', 'show', 'has', 'have', 'answer', 'total', 'just', "it's", 'its', '=', '→', '->'])

/**
 * Words any explanation of computers needs. Blanking every "program" would wreck a reply, so these
 * are only hidden when the sentence presents them as the answer ("it's called a program").
 */
const EVERYDAY = new Set(
  'app browser byte bit code command computer cpu data directory disk file folder host input internet keyboard machine memory monitor name network number output password port process processor program root screen server shell software storage system terminal text user word'.split(' '),
)
const NAMING = new Set(['answer', 'answers', 'call', 'called', 'calls', 'known', 'name', 'named', 'solution', 'term', 'termed', 'word'])

/** THM{...}, THM{…} and THM{flag} stand for "a flag" and are fine to show. */
const PLACEHOLDER_FLAG = /\{\s*(\.{2,}|…|flag|your[ _-]?flag|x+|\*+)\s*\}$/i

interface Token {
  core: string
  start: number
  end: number
  emphasised: boolean
  endsWithColon: boolean
  endsSentence: boolean
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  for (const m of text.matchAll(/\S+/g)) {
    const raw = m[0]
    const lead = /^[*_`"'“‘(\[<]+/.exec(raw)?.[0].length ?? 0
    const trail = /[*_`"'”’)\]>.,;:!?]+$/.exec(raw.slice(lead))?.[0].length ?? 0
    const core = raw.slice(lead, raw.length - trail)
    if (!core) continue
    const start = (m.index ?? 0) + lead
    tokens.push({
      core,
      start,
      end: start + core.length,
      emphasised: /[*`"'“‘]/.test(raw.slice(0, lead)) || /[*`"'”’]/.test(raw.slice(raw.length - trail)),
      endsWithColon: /:$/.test(raw),
      endsSentence: /[.!?][*_`"'”’)\]]*$/.test(raw),
    })
  }
  return tokens
}

/** Is the word at `i` offered as the name of something, within its own sentence? */
function presentedAsName(tokens: Token[], i: number): boolean {
  if (tokens[i].emphasised) return true
  for (let k = i - 1; k >= Math.max(0, i - 6) && !tokens[k].endsSentence; k--) {
    if (NAMING.has(tokens[k].core.toLowerCase())) return true
  }
  return false
}

function expectedLength(q: Question): number | null {
  if (!q.format || !q.answer) return null
  return normalizeAnswer(q.format.replace(/\*/g, 'x'), q.answer.mode).length
}

export interface GuardResult {
  text: string
  redactions: number
}

export async function guardReply(text: string, unsolved: Question[]): Promise<GuardResult> {
  let redactions = 0
  let out = text.replace(new RegExp(FLAG_PATTERN.source, 'g'), (m) => {
    if (PLACEHOLDER_FLAG.test(m)) return m
    redactions++
    return `${FLAG_PREFIX}{${MASK}}`
  })
  // Also catch flags a model "spells out" with spaces inside the braces.
  out = out.replace(new RegExp(`${FLAG_PREFIX}\\s*\\{[^}]{1,80}\\}`, 'g'), (m) => {
    if (m.includes(MASK) || PLACEHOLDER_FLAG.test(m)) return m
    redactions++
    return `${FLAG_PREFIX}{${MASK}}`
  })

  const tokens = tokenize(out)
  const ranges: [number, number][] = []
  for (const q of unsolved) {
    if (!q.answer || q.kind === 'none') continue
    const mode = q.answer.mode
    const want = expectedLength(q)
    for (let i = 0; i < tokens.length; i++) {
      for (let n = 1; n <= 4 && i + n <= tokens.length; n++) {
        const win = tokens.slice(i, i + n)
        const normalized = normalizeAnswer(win.map((t) => t.core).join(' '), mode)
        if (!normalized || (want !== null && normalized.length !== want)) continue
        if (normalized.length <= 2) {
          const prev = tokens[i - 1]
          const stated = win[0].emphasised || (prev !== undefined && (STATING.has(prev.core.toLowerCase()) || prev.endsWithColon))
          if (!stated) continue
        }
        if (EVERYDAY.has(normalized.toLowerCase()) && !presentedAsName(tokens, i)) continue
        if (q.answer.hashes.includes(await sha256Hex(`${q.id}:${normalized}`))) ranges.push([win[0].start, win[win.length - 1].end])
      }
    }
  }
  if (!ranges.length) return { text: out, redactions }

  ranges.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1])
    else merged.push([...r])
  }
  let result = ''
  let pos = 0
  for (const [s, e] of merged) {
    result += out.slice(pos, s) + MASK
    pos = e
  }
  result += out.slice(pos)
  return { text: result, redactions: redactions + merged.length }
}

/** Flags removed from text sent to a model (terminal output the learner highlights, for example). */
export function stripFlags(text: string): string {
  return text.replace(new RegExp(FLAG_PATTERN.source, 'g'), `${FLAG_PREFIX}{…}`)
}
