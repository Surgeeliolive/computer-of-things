import { describe, expect, it } from 'vitest'
import { parseReply } from './reply'

describe('tutor reply formatting', () => {
  it('splits paragraphs, lists and code', () => {
    expect(parseReply('Two checks:\n- where you are\n- what is here\n\nThen run:\n```bash\nls\npwd\n```\nWhat do you see?')).toEqual([
      { kind: 'p', text: 'Two checks:' },
      { kind: 'ul', items: ['where you are', 'what is here'] },
      { kind: 'p', text: 'Then run:' },
      { kind: 'code', text: 'ls\npwd' },
      { kind: 'p', text: 'What do you see?' },
    ])
  })

  it('keeps numbering when a list is interrupted', () => {
    expect(parseReply('1. one\n\n```\nx\n```\n2. two')).toEqual([
      { kind: 'ol', items: ['one'], start: 1 },
      { kind: 'code', text: 'x' },
      { kind: 'ol', items: ['two'], start: 2 },
    ])
  })

  it('survives an unfinished code fence and does not mistake *emphasis* for a list', () => {
    expect(parseReply('*Important* first\n```\nls')).toEqual([
      { kind: 'p', text: '*Important* first' },
      { kind: 'code', text: 'ls' },
    ])
  })
})
