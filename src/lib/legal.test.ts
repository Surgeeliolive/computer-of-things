import { describe, expect, it } from 'vitest'
import { LEGAL, LEGAL_VERSION, acceptance, hasAccepted, parseLegal } from './legal'

describe('terms and privacy policy in the app', () => {
  it('shows every word of both files', () => {
    for (const { title, text } of Object.values(LEGAL)) {
      const shown = JSON.stringify([title, ...parseLegal(text)].map((b) => (typeof b === 'string' ? b : Object.values(b).flat(3))))
      const words = text.replace(/^\|[ |-]+\|\s*$/gm, '').match(/[\p{L}\p{N}]+/gu)!
      expect(words.filter((w) => !shown.includes(w))).toEqual([])
      expect(parseLegal(text).some((b) => 'text' in b && /^(#|- |\|)/.test(b.text))).toBe(false)
    }
  })

  it('keeps lists and tables whole', () => {
    const blocks = parseLegal('# T\r\n\r\nintro\r\n\r\n## A\r\n\r\n- one\r\n- two\r\n\r\n| x | y |\r\n| --- | --- |\r\n| 1 | 2 |\r\n')
    expect(blocks).toEqual([
      { type: 'p', text: 'intro' },
      { type: 'heading', level: 2, text: 'A' },
      { type: 'list', items: ['one', 'two'] },
      { type: 'table', head: ['x', 'y'], rows: [['1', '2']] },
    ])
  })

  it('asks again only when a text has changed', () => {
    expect(LEGAL_VERSION).toMatch(/^terms \d+ \w+ \d{4}( \(version \d+\))?, privacy \d+ \w+ \d{4}( \(version \d+\))?$/)
    expect(hasAccepted(undefined)).toBe(false)
    expect(hasAccepted('')).toBe(false)
    expect(hasAccepted(acceptance())).toBe(true)
    expect(hasAccepted('terms 1 January 2020, privacy 1 January 2020 | 2020-01-01T00:00:00.000Z')).toBe(false)
  })
})
