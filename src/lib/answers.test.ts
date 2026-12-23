import { describe, expect, it } from 'vitest'
import { getRoom } from '../data/majors'
import { checkAnswer, fitsFormat, formatProblem } from './answers'

const questions = new Map(getRoom('room-01')!.tasks.flatMap((t) => t.questions).map((q) => [q.id, q]))
const q = (id: string) => questions.get(id)!

describe('answer format', () => {
  it('spots answers that cannot be right, so they stay free', () => {
    expect(fitsFormat(q('t1-q1'), 'prog')).toBe(false)
    expect(fitsFormat(q('t2-q1'), '1011')).toBe(false)
    expect(fitsFormat(q('t4-q3'), 'home')).toBe(false)
  })

  it('charges for real attempts, whatever the separators', () => {
    expect(fitsFormat(q('t1-q1'), 'recipes')).toBe(true)
    expect(fitsFormat(q('t3-q2'), 'think, action, execute')).toBe(true)
    expect(fitsFormat(q('t5-q1'), '-l')).toBe(true)
  })

  it('tells one flag from another', () => {
    expect(formatProblem(q('t4-q4'), 'h3ll0')).toMatch(/Flags look like/)
    expect(formatProblem(q('t4-q4'), 'THM{not_this_one}')).toBeNull()
    expect(fitsFormat(q('t4-q4'), 'THM{not_this_one}')).toBe(false)
  })

  it('still accepts a synonym of another length', async () => {
    expect(await checkAnswer(q('t1-q1'), 'software')).toBe(true)
    expect(fitsFormat(q('t1-q1'), 'software')).toBe(false)
  })
})
