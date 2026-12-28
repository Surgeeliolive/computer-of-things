import { describe, expect, it } from 'vitest'
import { ROOMS } from '../../data/majors'
import { Shell } from '../terminal/shell'
import { guardReply } from './guard'
import { offlineReply } from './hints'

const rooms = Object.values(ROOMS)

describe('nothing the offline tutor says gives an answer away', () => {
  it.each(rooms.map((r) => [r.id, r] as const))('pasting a question of %s into the chat never brings its answer', async (_id, room) => {
    const leaks: string[] = []
    for (const [i, task] of room.tasks.entries()) {
      for (const q of task.questions.filter((x) => x.kind !== 'none')) {
        for (const ask of [q.prompt, q.prompt.toLowerCase(), `explain ${q.prompt.slice(0, 40)}`]) {
          const reply = offlineReply(ask, { room, task, taskNumber: i + 1, solved: new Set(), selection: null, terminalTail: '', majorName: null }, { hintIndex: {} })
          // The question is repeated word for word, and "BFS or DFS?" names its own answer.
          const { text, redactions } = await guardReply(reply.replace(/^Let's look at question \d+: \*[^]*?\*\n\n/, ''), [q])
          if (redactions) leaks.push(`${q.id}: ${text}`)
        }
      }
    }
    expect(leaks).toEqual([])
  })

  it('sends learners to help that the lab really has', () => {
    const help = new Shell(ROOMS['room-01'].lab).submit('ls --help').chunks.map((c) => c.text).join('')
    expect(help).toMatch(/-a\b.*hidden|-a\b.*starting with|-a\b.*all/i)
  })

  it.each(rooms.map((r) => [r.id, r] as const))('task summaries in %s are there and safe', async (_id, room) => {
    const questions = room.tasks.flatMap((t) => t.questions)
    const leaks: string[] = []
    for (const task of room.tasks) {
      const { text, redactions } = await guardReply(task.gist ?? '', questions)
      if (redactions || !text) leaks.push(`${task.id}: ${text}`)
    }
    expect(leaks).toEqual([])
  })

  it('refuses answers, but not hints', () => {
    const room = ROOMS['room-01']
    const ask = (input: string) =>
      offlineReply(input, { room, task: room.tasks[1], taskNumber: 2, solved: new Set(), selection: null, terminalTail: '', majorName: null }, { hintIndex: {} })
    expect(ask('Give me a hint')).toMatch(/^Let's look at question 1/)
    expect(ask('just tell me the answer')).toMatch(/won't give you/)
    expect(ask("what's the flag?")).toMatch(/won't give you/)
    expect(ask('Explain this task simply')).toMatch(/switches that are on or off/)
  })

  it('explains the Python errors beginners meet most', () => {
    const room = ROOMS['room-01']
    const ask = (selection: string) =>
      offlineReply('What does this mean?', { room, task: room.tasks[3], taskNumber: 4, solved: new Set(), selection, terminalTail: '', majorName: null }, { hintIndex: {} })
    expect(ask('  File "main.py", line 2\nIndentationError: expected an indented block after \'if\' statement on line 1')).toMatch(/spaces at the start of a line/)
    expect(ask("Traceback (most recent call last):\n  File \"main.py\", line 1\nNameError: name 'pritn' is not defined")).toMatch(/doesn't know that name/)
    expect(ask('Traceback (most recent call last):\n  File "main.py", line 1\nTypeError: can only concatenate str (not "int") to str')).toMatch(/kinds of value/)
    expect(ask('Traceback (most recent call last):\n  File "main.py", line 1\nZeroDivisionError: division by zero')).toMatch(/from the bottom up/)
  })

  it('answers the question, not just the greeting', () => {
    const room = ROOMS['room-01']
    const ask = (input: string) =>
      offlineReply(input, { room, task: room.tasks[4], taskNumber: 5, solved: new Set(), selection: null, terminalTail: '', majorName: null }, { hintIndex: {} })
    for (const hello of ['hi', 'Hello!', 'hey there', 'good morning', 'salam alaikum', 'Hi teacher :)']) expect(ask(hello), hello).toMatch(/^Hello! You're on Task 5/)
    for (const thanks of ['thanks', 'Thank you so much!', 'got it, thanks', 'Thanks a lot for your help']) expect(ask(thanks), thanks).toMatch(/^You're welcome/)
    expect(ask('hi, how do I list files?')).toMatch(/^`ls` lists/)
    expect(ask('Hello, what does grep do?')).toMatch(/^`grep word file`/)
    expect(ask('hey I am stuck')).toMatch(/^Let's look at question 1/)
    expect(ask('hi can you give me a hint')).toMatch(/^Let's look at question 1/)
    expect(ask('thanks, but what is a port?')).toMatch(/^`nmap <ip>`/)
    expect(ask('hi bash: sl: command not found')).toMatch(/^\*\*command not found/)
  })

  it.each(rooms.map((r) => [r.id, r] as const))('hints in %s never contain their own answer', async (_id, room) => {
    const leaks: string[] = []
    for (const q of room.tasks.flatMap((t) => t.questions)) {
      for (const hint of q.hints ?? []) {
        const { text, redactions } = await guardReply(hint, [q])
        if (redactions) leaks.push(`${q.id}: ${text}`)
      }
    }
    expect(leaks).toEqual([])
  })
})
