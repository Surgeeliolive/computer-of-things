// The terms and the privacy policy, built into the app so they can be read offline.
import privacy from '../../PRIVACY.md?raw'
import terms from '../../TERMS.md?raw'

export type LegalDoc = 'terms' | 'privacy'

export const LEGAL: Record<LegalDoc, { title: string; text: string }> = {
  terms: { title: 'Terms of use', text: terms },
  privacy: { title: 'Privacy policy', text: privacy },
}

const updated = (text: string) => /^Last updated: (.+?)\s*$/m.exec(text)?.[1] ?? ''

/** Changes with the "Last updated" line of either text, and then the app asks again. Two changes on one day need a "(version 2)". */
export const LEGAL_VERSION = `terms ${updated(terms)}, privacy ${updated(privacy)}`

export const ACCEPTED_KEY = 'legal.accepted'

/** What is saved when someone accepts: which texts, and when. */
export const acceptance = (now = new Date()) => `${LEGAL_VERSION} | ${now.toISOString()}`

export const hasAccepted = (saved: string | undefined) => saved?.split(' | ')[0] === LEGAL_VERSION

export type Block =
  | { type: 'heading'; level: 2 | 3; text: string }
  | { type: 'p'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'table'; head: string[]; rows: string[][] }

/** Reads the small part of Markdown that the two files use. The first heading is the title, so it is left out. */
export function parseLegal(text: string): Block[] {
  const blocks: Block[] = []
  const cells = (line: string) => line.trim().slice(1, -1).split('|').map((c) => c.trim())
  for (const part of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = part.split('\n').filter((l) => l.trim())
    if (!lines.length || lines[0].startsWith('# ')) continue
    const heading = /^(#{2,3}) (.+)$/.exec(lines[0])
    if (heading) blocks.push({ type: 'heading', level: heading[1].length as 2 | 3, text: heading[2] })
    else if (lines[0].startsWith('- ')) blocks.push({ type: 'list', items: lines.map((l) => l.slice(2)) })
    else if (lines[0].startsWith('|')) blocks.push({ type: 'table', head: cells(lines[0]), rows: lines.slice(2).map(cells) })
    else blocks.push({ type: 'p', text: lines.join(' ') })
  }
  return blocks
}
