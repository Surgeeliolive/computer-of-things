import { describe, expect, it } from 'vitest'
import { getRoom } from '../../data/majors'
import type { Question } from '../../types/content'
import { hashAnswer } from '../answers'
import { guardReply, MASK, stripFlags } from './guard'

async function question(id: string, answer: string, mode: 'exact' | 'ci' | 'loose', format?: string): Promise<Question> {
  return { id, prompt: '?', kind: 'answer', format, xp: 10, answer: { mode, hashes: [await hashAnswer(id, answer, mode)] } }
}

const room = getRoom('room-01')!
const roomQuestion = (id: string) => room.tasks.flatMap((t) => t.questions).find((q) => q.id === id)!

describe('tutor reply guard', () => {
  it('masks flags, even spaced out', async () => {
    const r = await guardReply('Sure, the flag is COT{s3cr3t_fl4g}. Or COT{ s3cr3t }.', [])
    expect(r.text).toBe(`Sure, the flag is COT{${MASK}}. Or COT{${MASK}}.`)
    expect(r.redactions).toBe(2)
  })

  it('masks a word answer wherever it appears', async () => {
    const q = await question('q1', 'program', 'loose', '*******')
    const r = await guardReply('A computer follows a **Program**, step by step.', [q])
    expect(r.text).toBe(`A computer follows a **${MASK}**, step by step.`)
  })

  it('leaves everyday words readable unless they are offered as the answer', async () => {
    const q = await question('q1', 'program', 'loose', '*******')
    const plain = 'cat is a program that prints files. Which program did you run?'
    expect((await guardReply(plain, [q])).text).toBe(plain)
    expect((await guardReply('A list of instructions like that is called a program.', [q])).text).toBe(`A list of instructions like that is called a ${MASK}.`)
    expect((await guardReply('What is it called? A program can be tiny.', [q])).redactions).toBe(0)
  })

  it('leaves COT{...} alone when it only means "a flag"', async () => {
    const text = 'Copy the whole COT{...} string, or type COT{flag}.'
    expect(await guardReply(text, [])).toEqual({ text, redactions: 0 })
  })

  it('masks multi-word answers written with any punctuation', async () => {
    const q = await question('q2', 'Fetch-Decode-Execute', 'loose', '*****-******-*******')
    const r = await guardReply('The CPU repeats fetch, decode, execute forever.', [q])
    expect(r.text).toBe(`The CPU repeats ${MASK} forever.`)
  })

  it('only masks tiny answers when they are stated as the answer', async () => {
    const q = await question('q3', '2', 'loose', '*')
    const r = await guardReply('Step 2: count them. There are 2 open ports.', [q])
    expect(r.text).toBe(`Step 2: count them. There are ${MASK} open ports.`)
  })

  it('works with the real Room 01 hashes and leaves solved questions alone', async () => {
    const q = roomQuestion('t2-q1')
    expect((await guardReply('So 1011 in binary is 11 in decimal.', [q])).text).toBe(`So 1011 in binary is ${MASK} in decimal.`)
    expect((await guardReply('So 1011 in binary is 11 in decimal.', [])).text).toBe('So 1011 in binary is 11 in decimal.')
  })

  it('strips flags from context sent to a model', () => {
    expect(stripFlags('cat flag1.txt\nCOT{abc}\n')).toBe('cat flag1.txt\nCOT{…}\n')
  })
})
