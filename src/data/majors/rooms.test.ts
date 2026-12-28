// Checks that hold for every room in the build, so a content slip is caught before a learner meets it.
import { describe, expect, it } from 'vitest'
import { checkAnswer } from '../../lib/answers'
import { guardReply } from '../../lib/ai/guard'
import { InteractiveScript } from '../../lib/python'
import { parseObjective } from '../../lib/objectives'
import { Shell } from '../../lib/terminal/shell'
import type { Question, RoomContent } from '../../types/content'
import { ROOMS } from './index'

/** How to find an answer in the lab: lines typed into a fresh terminal, or a program for the Code Sandbox. */
interface Play {
  run?: string[]
  code?: string
}
const plays: Record<string, Record<string, Play>> = Object.assign(
  {},
  ...Object.values(import.meta.glob<Record<string, Record<string, Play>>>('./*/playthrough.json', { eager: true, import: 'default' })),
)

/** Commands that succeed without printing anything. */
const SILENT = /^((sudo )?(cd|mkdir|touch|cp|mv|rm|chmod|chown|export|clear|gcc|make|javac)\b|sed -i|git (add|switch|checkout|branch \S)|\w+=)|[^2&]>\s*\S+$/

const questionsOf = (room: RoomContent): Question[] => room.tasks.flatMap((t) => t.questions)

function play(room: RoomContent, { run, code }: Play): string {
  const shell = new Shell(room.lab)
  let out = ''
  for (const line of run ?? []) out = shell.submit(line).chunks.map((c) => c.text).join('')
  if (code) new InteractiveScript(code, shell.createPyHost((t) => (out += t), ['main.py']), { filename: 'main.py' }).start()
  // eslint-disable-next-line no-control-regex
  return out.replace(/\u001b\[[0-9;]*m/g, '')
}

/** Is the answer somewhere in this text, as a word or a word without its punctuation? */
async function shows(question: Question, text: string): Promise<boolean> {
  const words = new Set([...(text.match(/THM\{[^}]+\}/g) ?? []), ...text.split(/\n|\s{2,}/).map((l) => l.trim()), ...text.split(/\s+/).flatMap((w) => [w, w.replace(/^[^\p{L}\p{N}/]+|[^\p{L}\p{N}}]+$/gu, ''), ...w.split(/[^\p{L}\p{N}.-]+/u)])])
  for (const word of words) if (word && (await checkAnswer(question, word))) return true
  return false
}

describe.each(Object.values(ROOMS))('room $id', (room) => {
  const questions = questionsOf(room)
  const examples = room.tasks.flatMap((task) =>
    task.blocks.flatMap((block) => {
      if (block.type !== 'code' || block.lang !== 'shell') return []
      const lines = block.code.split('\n')
      const powershell = /^PS [^>]*> /
      const typed = lines.some((l) => powershell.test(l))
        ? lines.filter((l) => powershell.test(l)).map((l) => l.replace(powershell, ''))
        : lines.some((l) => l.includes('$ '))
          ? lines.filter((l) => l.includes('$ ')).map((l) => l.slice(l.indexOf('$ ') + 2))
          : lines
      return [typed.map((l) => l.replace(/\s+#.*$/, '').trim()).filter(Boolean)]
    }),
  )

  it.skipIf(!examples.length)('has examples that work in its own lab', () => {
    const broken = examples.flatMap((lines) => {
      const shell = new Shell(room.lab)
      // Showing an error that was saved with 2> is the point of the example, not a mistake in it.
      const saved = lines.flatMap((l) => /2>\s*(\w[\w./-]*)/.exec(l)?.[1] ?? [])
      return lines.flatMap((command) => {
        const text = shell.submit(command).chunks.map((c) => c.text).join('')
        const failed = (/command not found|No such file/i.test(text) && !saved.some((file) => command.includes(file))) || (!text.trim() && !SILENT.test(command))
        return failed ? [`${command}: ${text}`] : []
      })
    })
    expect(broken).toEqual([])
  })

  it('hides only flags that a question asks for', async () => {
    const orphans: string[] = []
    for (const flag of new Set(JSON.stringify(room.lab).match(/THM\{[^}\\"\s]+\}/g))) {
      const asked = await Promise.all(questions.map((q) => checkAnswer(q, flag)))
      if (questions.filter((q, i) => q.kind === 'flag' && asked[i]).length !== 1) orphans.push(flag)
    }
    expect(orphans).toEqual([])
  })

  it('lets a learner find every flag in the lab', async () => {
    const missing: string[] = []
    for (const q of questions.filter((q) => q.kind === 'flag')) {
      const steps = plays[room.id]?.[q.id]
      if (steps ? !(await shows(q, play(room, steps))) : !(await shows(q, JSON.stringify(room.lab).replace(/\\n/g, ' ')))) missing.push(q.id)
    }
    expect(missing).toEqual([])
  })

  it.skipIf(!plays[room.id])('gives the right answer to anyone who follows the lab', async () => {
    const wrong: string[] = []
    for (const [id, steps] of Object.entries(plays[room.id])) {
      const text = play(room, steps)
      if (!(await shows(questions.find((q) => q.id === id)!, text))) wrong.push(`${id}: ${text.slice(-300)}`)
    }
    expect(wrong).toEqual([])
  })

  it('has lab goals that can tick themselves off', () => {
    const shell = new Shell(room.lab)
    const isCommand = (name: string) => !/not found/.test(shell.submit(`which ${name} || echo not found`).chunks.map((c) => c.text).join(''))
    const dead = room.tasks.flatMap((t) => t.lab?.objectives ?? []).filter((text) => {
      const goal = parseObjective(text, isCommand)
      return !goal.command && !goal.paths.length
    })
    expect(dead).toEqual([])
  })

  it('has unique ids, a hint for every question and a format that fits', () => {
    const ids = room.tasks.flatMap((t) => [t.id, ...t.questions.map((q) => q.id)])
    expect(new Set(ids).size).toBe(ids.length)
    const graded = questions.filter((q) => q.kind !== 'none')
    expect(graded.filter((q) => !q.hints?.length || !q.answer?.hashes.length || !q.format?.includes('*')).map((q) => q.id)).toEqual([])
  })

  // The tutor blanks out any answer it says. If the answer is a word it needs all the time, its replies fall apart.
  it('never asks for a word that every explanation needs', async () => {
    const plain =
      'and or not have has is are the a an to of in on it you your this that which what where when how why with from for first last next then try look run read write type open find show use make give get take go know need want work start stop end new old good right wrong same other each every many some all one time line part place way thing word letter list table step question answer hint task room lab note text number value print input output file folder path name user client server service website page email mail link login account address data logic code script function loop variable string error message sort count pass fail test check support help ground signal circuit voltage current wire chip board device network router internet cloud browser app phone laptop drive disk memory'
    const { text } = await guardReply(plain.split(' ').join(' , '), questions)
    const blanked = plain.split(' ').filter((word, i) => text.split(' , ')[i] !== word)
    expect(blanked).toEqual([])
  })
})
