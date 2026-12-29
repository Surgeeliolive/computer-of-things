import { describe, expect, it } from 'vitest'
import bankJson from '../data/matcher.json'
import type { MatcherBank, TrackId } from '../types/content'
import { makePaper, scoreMatcher, speedScore, type MatcherAnswer, type StyleAnswer } from './matcher'

const bank = bankJson as MatcherBank

function answerAll(correctFor: 'cce' | 'it' | 'all' | 'none', enjoyment?: { cce?: 0 | 0.5 | 1; it?: 0 | 0.5 | 1 }): MatcherAnswer[] {
  return bank.questions.map((q) => ({
    questionId: q.id,
    choice: correctFor === 'all' || correctFor === q.section ? q.correct : (q.correct + 1) % q.options.length,
    seconds: q.targetSeconds,
    enjoyment: enjoyment?.[q.section],
  }))
}

const styleAll = (track: TrackId): StyleAnswer[] => bank.style.map((s) => ({ promptId: s.id, track }))

describe('Major Matcher scoring', () => {
  it('has the promised question bank', () => {
    expect(bank.questions.filter((q) => q.section === 'cce')).toHaveLength(15)
    expect(bank.questions.filter((q) => q.section === 'it')).toHaveLength(15)
    expect(bank.style.length).toBeGreaterThanOrEqual(5)
    for (const q of bank.questions) expect(q.correct).toBeLessThan(q.options.length)
  })

  it('sets a paper where no position gives an answer away', () => {
    const papers = Array.from({ length: 200 }, () => makePaper(bank))
    const { questions, scenarios } = papers[0]
    expect(new Set(questions.map((q) => q.question.id)).size).toBe(30)
    expect(questions.slice(0, 6).map((q) => q.question.section)).toEqual(['cce', 'it', 'cce', 'it', 'cce', 'it'])
    for (const { question, order } of questions) expect([...order].sort()).toEqual(question.options.map((_, i) => i))
    for (const { prompt, order } of scenarios) expect([...order].sort()).toEqual(prompt.options.map((_, i) => i))

    // Always picking the same key should score like guessing: about a quarter right.
    for (const key of [0, 1, 2, 3]) {
      const right = papers.flatMap((p) => p.questions).filter((q) => q.order[key] === q.question.correct).length
      expect(right / (200 * 30)).toBeGreaterThan(0.2)
      expect(right / (200 * 30)).toBeLessThan(0.3)
    }
  })

  it('rewards fast correct answers and ignores wrong ones', () => {
    const q = bank.questions[0]
    expect(speedScore(q, { questionId: q.id, choice: q.correct, seconds: q.targetSeconds * 0.4 })).toBe(1)
    expect(speedScore(q, { questionId: q.id, choice: q.correct, seconds: q.targetSeconds * 2.5 })).toBe(0)
    expect(speedScore(q, { questionId: q.id, choice: (q.correct + 1) % 4, seconds: 1 })).toBe(0)
  })

  it('recommends CCE to a hardware-minded learner', () => {
    const out = scoreMatcher(bank, answerAll('cce', { cce: 1, it: 0 }), styleAll('cce'))
    expect(out.recommended).toBe('cce')
    expect(out.confidence).toBe('strong')
    expect(out.sections.cce).toEqual({ correct: 15, total: 15 })
    expect(out.sections.it.correct).toBe(0)
    expect(out.reasons[0]).toContain('15 of 15 hardware')
  })

  it('recommends IT to an operations-minded learner', () => {
    const out = scoreMatcher(bank, answerAll('it', { cce: 0, it: 1 }), styleAll('it'))
    expect(out.recommended).toBe('it')
    expect(out.growth).toContain('Digital Logic')
  })

  it('recommends CS to a balanced, logic-first learner', () => {
    const out = scoreMatcher(bank, answerAll('all', { cce: 0.5, it: 0.5 }), styleAll('cs'))
    expect(out.recommended).toBe('cs')
    expect(out.scores.map((s) => s.track)).toContain('it')
  })

  it.each<TrackId[][]>([[['cce', 'cs']], [['cce', 'it']], [['cs', 'it']]])('compares only the two majors of a build with %s', (tracks) => {
    const paper = makePaper(bank, tracks)
    expect(paper.questions).toHaveLength(30)
    expect(paper.scenarios.length).toBeGreaterThan(0)
    for (const { prompt, order } of paper.scenarios) {
      expect(order.length).toBeGreaterThan(1)
      for (const i of order) expect(tracks).toContain(prompt.options[i].track)
    }
    const out = scoreMatcher(bank, answerAll('all'), styleAll(tracks[1]), tracks)
    expect(out.scores.map((s) => s.track).sort()).toEqual([...tracks].sort())
    expect(out.recommended).toBe(tracks[1])
    expect(out.runnerUp).toBe(tracks[0])
  })

  it.each<[TrackId]>([['cce'], ['cs'], ['it']])('says how well the only major fits in a build with just %s', (track) => {
    const paper = makePaper(bank, [track])
    expect(paper.questions).toHaveLength(30)
    expect(paper.scenarios).toEqual([])
    const best = scoreMatcher(bank, answerAll('all', { cce: 1, it: 1 }).map((a) => ({ ...a, seconds: a.seconds * 0.4 })), [], [track])
    expect(best).toMatchObject({ recommended: track, runnerUp: null, confidence: 'strong' })
    expect(best.scores[0].total).toBe(100)
    const worst = scoreMatcher(bank, answerAll('none', { cce: 0, it: 0 }), [], [track])
    expect(worst).toMatchObject({ recommended: track, confidence: 'close' })
    expect(worst.reasons.join(' ')).not.toMatch(/NaN|undefined|close second|points to/)
  })

  it('describes reasoning pace', () => {
    const slow = answerAll('all').map((a) => ({ ...a, seconds: a.seconds * 3 }))
    expect(scoreMatcher(bank, slow, []).pace).toBe('careful')
    const fast = answerAll('all').map((a) => ({ ...a, seconds: a.seconds * 0.5 }))
    expect(scoreMatcher(bank, fast, []).pace).toBe('quick')
  })
})
