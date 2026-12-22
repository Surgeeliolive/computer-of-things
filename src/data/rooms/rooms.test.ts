// Checks that hold for every room, so a content slip is caught before a learner meets it.
import { describe, expect, it } from 'vitest'
import { checkAnswer } from '../../lib/answers'
import { Shell } from '../../lib/terminal/shell'
import { ROOMS } from './index'

/** Commands that succeed without printing anything. */
const SILENT = /^(cd|mkdir|touch|cp|mv|rm|chmod|export|clear)\b/

describe.each(Object.values(ROOMS))('room $id', (room) => {
  const examples = room.tasks.flatMap((task) =>
    task.blocks.flatMap((block) => {
      if (block.type !== 'code' || block.lang !== 'shell') return []
      const lines = block.code.split('\n')
      const typed = lines.some((l) => l.includes('$ ')) ? lines.filter((l) => l.includes('$ ')).map((l) => l.slice(l.indexOf('$ ') + 2)) : lines
      return typed.map((l) => l.replace(/\s+#.*$/, '').trim()).filter((l) => l && !SILENT.test(l))
    }),
  )

  it.skipIf(!room.lab || !examples.length)('has examples that print something in its own lab', () => {
    const silent = examples.filter((command) => !new Shell(room.lab!).submit(command).chunks.some((c) => c.text.trim()))
    expect(silent).toEqual([])
  })

  it('hides exactly the flags its questions ask for', async () => {
    const hidden = [...new Set(JSON.stringify(room.lab ?? {}).match(/THM\{[^}]+\}/g) ?? [])]
    const asked = room.tasks.flatMap((t) => t.questions).filter((q) => q.format?.startsWith('THM{'))
    const unmatched = new Set(hidden)
    for (const q of asked) {
      const hits: string[] = []
      for (const flag of hidden) if (await checkAnswer(q, flag)) hits.push(flag)
      expect(hits, `flag for ${q.id}`).toHaveLength(1)
      unmatched.delete(hits[0])
    }
    expect([...unmatched]).toEqual([])
  })

  it('has unique task and question ids', () => {
    const ids = room.tasks.flatMap((t) => [t.id, ...t.questions.map((q) => q.id)])
    expect(new Set(ids).size).toBe(ids.length)
  })
})
