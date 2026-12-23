// Major Matcher scoring: accuracy, topic affinity (enjoyment + problem-solving style) and reasoning speed.
import type { MatcherBank, MatcherQuestion, StylePrompt, TrackId } from '../types/content'

export const TRACK_IDS: TrackId[] = ['cce', 'cs', 'it']

/** How much each signal contributes to a track's score (sums to 1). */
export const WEIGHTS = { accuracy: 0.35, enjoyment: 0.25, speed: 0.1, style: 0.3 } as const

export interface MatcherAnswer {
  questionId: string
  /** Index of the chosen option, or null for "I don't know". */
  choice: number | null
  seconds: number
  /** "Did you enjoy this kind of problem?": 0 no, 0.5 neutral, 1 yes. Undefined if skipped. */
  enjoyment?: 0 | 0.5 | 1
}

export interface StyleAnswer {
  promptId: string
  track: TrackId
}

/** The scenarios worth asking: a choice between majors needs at least two of them in this build. */
export function scenariosFor(bank: MatcherBank, tracks: TrackId[]): StylePrompt[] {
  return bank.style.filter((s) => s.options.filter((o) => tracks.includes(o.track)).length > 1)
}

/** One sitting of the test. `order` lists the options as shown; answers keep the original index. */
export interface MatcherPaper {
  questions: { question: MatcherQuestion; order: number[] }[]
  scenarios: { prompt: StylePrompt; order: number[] }[]
}

function shuffledIndexes(length: number, random: () => number): number[] {
  const order = Array.from({ length }, (_, i) => i)
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

/**
 * Sets a fair paper: the two sections alternate, so tiring towards the end doesn't count against
 * one major, and options are shuffled, so no position gives an answer or a major away.
 */
export function makePaper(bank: MatcherBank, tracks: TrackId[] = TRACK_IDS, random: () => number = Math.random): MatcherPaper {
  const cce = bank.questions.filter((q) => q.section === 'cce')
  const it = bank.questions.filter((q) => q.section === 'it')
  const mixed = Array.from({ length: Math.max(cce.length, it.length) }, (_, i) => [cce[i], it[i]]).flat()
  return {
    questions: mixed.filter((q) => q !== undefined).map((question) => ({ question, order: shuffledIndexes(question.options.length, random) })),
    scenarios: scenariosFor(bank, tracks).map((prompt) => ({
      prompt,
      order: shuffledIndexes(prompt.options.length, random).filter((i) => tracks.includes(prompt.options[i].track)),
    })),
  }
}

export interface TrackScore {
  track: TrackId
  accuracy: number
  enjoyment: number
  speed: number
  style: number
  /** 0..100 */
  total: number
}

export interface TopicResult {
  topic: string
  section: 'cce' | 'it'
  correct: number
  total: number
  enjoyment: number | null
}

export interface MatcherOutcome {
  scores: TrackScore[]
  recommended: TrackId
  /** Null when the build has only one major. */
  runnerUp: TrackId | null
  confidence: 'strong' | 'moderate' | 'close'
  sections: Record<'cce' | 'it', { correct: number; total: number }>
  topics: TopicResult[]
  averageSeconds: number
  /** Mean of time / target time over answered questions. */
  paceRatio: number
  pace: 'quick' | 'steady' | 'careful'
  styleCounts: Record<TrackId, number>
  strengths: string[]
  growth: string[]
  reasons: string[]
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

/** 1 at half the target time or faster, 0 at twice the target or slower; wrong answers score 0. */
export function speedScore(q: MatcherQuestion, a: MatcherAnswer): number {
  if (a.choice !== q.correct) return 0
  const fast = q.targetSeconds * 0.5
  const slow = q.targetSeconds * 2
  return clamp01(1 - (a.seconds - fast) / (slow - fast))
}

export const TRACK_NAMES: Record<TrackId, string> = {
  cce: 'Computer & Communications Engineering',
  cs: 'Computer Science',
  it: 'Information Technology',
}

/** Scores the majors in `tracks`. With only one, the result says how well that one fits. */
export function scoreMatcher(bank: MatcherBank, answers: MatcherAnswer[], style: StyleAnswer[], tracks: TrackId[] = TRACK_IDS): MatcherOutcome {
  const byId = new Map(answers.map((a) => [a.questionId, a]))
  const styleCounts: Record<TrackId, number> = { cce: 0, cs: 0, it: 0 }
  for (const s of style) styleCounts[s.track]++
  const styleTotal = Math.max(1, style.length)

  const scores: TrackScore[] = tracks.map((track) => {
    let weightSum = 0
    let acc = 0
    let spd = 0
    let enjWeight = 0
    let enj = 0
    for (const q of bank.questions) {
      const w = q.weights[track] ?? 0
      const a = byId.get(q.id)
      weightSum += w
      if (!a) continue
      if (a.choice === q.correct) acc += w
      spd += w * speedScore(q, a)
      if (a.enjoyment !== undefined) {
        enj += w * a.enjoyment
        enjWeight += w
      }
    }
    const accuracy = weightSum ? acc / weightSum : 0
    const speed = weightSum ? spd / weightSum : 0
    const enjoyment = enjWeight ? enj / enjWeight : 0.5
    const styleShare = styleCounts[track] / styleTotal
    // Without scenarios, the other three signals share the whole score.
    const asked = style.length ? 1 : 1 - WEIGHTS.style
    const total = (100 * (WEIGHTS.accuracy * accuracy + WEIGHTS.enjoyment * enjoyment + WEIGHTS.speed * speed + WEIGHTS.style * styleShare)) / asked
    return { track, accuracy, enjoyment, speed, style: styleShare, total: Math.round(total * 10) / 10 }
  })

  const ranked = [...scores].sort((a, b) => b.total - a.total || b.style - a.style || b.accuracy - a.accuracy)
  const first = ranked[0]
  const second: TrackScore | null = ranked[1] ?? null
  const gap = second ? first.total - second.total : 0
  const confidence = second ? (gap >= 12 ? 'strong' : gap >= 5 ? 'moderate' : 'close') : first.total >= 60 ? 'strong' : first.total >= 40 ? 'moderate' : 'close'

  const sections: MatcherOutcome['sections'] = { cce: { correct: 0, total: 0 }, it: { correct: 0, total: 0 } }
  const topicMap = new Map<string, TopicResult & { enjSum: number; enjN: number }>()
  let secondsSum = 0
  let ratioSum = 0
  let answered = 0
  for (const q of bank.questions) {
    const a = byId.get(q.id)
    const correct = a?.choice === q.correct
    sections[q.section].total++
    if (correct) sections[q.section].correct++
    const key = `${q.section}:${q.topic}`
    const t = topicMap.get(key) ?? { topic: q.topic, section: q.section, correct: 0, total: 0, enjoyment: null, enjSum: 0, enjN: 0 }
    t.total++
    if (correct) t.correct++
    if (a?.enjoyment !== undefined) {
      t.enjSum += a.enjoyment
      t.enjN++
    }
    topicMap.set(key, t)
    if (a) {
      secondsSum += a.seconds
      ratioSum += a.seconds / q.targetSeconds
      answered++
    }
  }
  const topics: TopicResult[] = [...topicMap.values()].map(({ enjSum, enjN, ...t }) => ({ ...t, enjoyment: enjN ? enjSum / enjN : null }))
  const paceRatio = answered ? ratioSum / answered : 1
  const pace = paceRatio < 0.8 ? 'quick' : paceRatio <= 1.3 ? 'steady' : 'careful'
  const strengths = topics.filter((t) => t.correct === t.total && t.total > 0).map((t) => t.topic)
  const growth = topics.filter((t) => t.correct / t.total < 0.5).map((t) => t.topic)

  return {
    scores: ranked,
    recommended: first.track,
    runnerUp: second?.track ?? null,
    confidence,
    sections,
    topics,
    averageSeconds: answered ? secondsSum / answered : 0,
    paceRatio,
    pace,
    styleCounts,
    strengths,
    growth,
    reasons: explain(first, second, sections, styleCounts, style.length, topics),
  }
}

function explain(
  first: TrackScore,
  second: TrackScore | null,
  sections: MatcherOutcome['sections'],
  styleCounts: Record<TrackId, number>,
  styleTotal: number,
  topics: TopicResult[],
): string[] {
  const reasons: string[] = []
  const pct = (n: number) => `${Math.round(n * 100)}%`
  const hw = sections.cce
  const ops = sections.it
  reasons.push(`You answered ${hw.correct} of ${hw.total} hardware and logic questions and ${ops.correct} of ${ops.total} networking and operations questions correctly.`)
  if (styleTotal) {
    const n = styleCounts[first.track]
    if (n > 0) reasons.push(`In ${n} of ${styleTotal} problem-solving scenarios you chose the ${TRACK_NAMES[first.track]} approach.`)
  }
  const liked = topics
    .filter((t) => t.enjoyment !== null && t.enjoyment >= 0.75)
    .sort((a, b) => (b.enjoyment ?? 0) - (a.enjoyment ?? 0))
    .slice(0, 3)
    .map((t) => t.topic)
  if (liked.length) reasons.push(`You enjoyed ${joinList(liked)} problems the most.`)
  if (first.track === 'cs') {
    const balanced = Math.abs(hw.correct / hw.total - ops.correct / ops.total) <= 0.2
    reasons.push(`${balanced ? 'Your results were balanced across both sections. ' : ''}Computer Science rewards a mix of logic, abstraction and tracing a problem step by step.`)
  } else {
    const [topicsOf, leadsTo] =
      first.track === 'cce'
        ? ['circuits, number systems and architecture', 'engineering the machine itself']
        : ['networks, Linux and troubleshooting', 'running and defending real systems']
    reasons.push(
      first.accuracy >= 0.5
        ? `Your accuracy on ${topicsOf} (${pct(first.accuracy)} weighted) points to ${leadsTo}.`
        : `You have the most to learn about ${topicsOf} (${pct(first.accuracy)} weighted). The roadmap starts from zero, so that's no obstacle.`,
    )
  }
  if (second && first.total - second.total < 5) {
    reasons.push(`${TRACK_NAMES[second.track]} came a close second, so either path would suit you. You can switch majors at any time.`)
  }
  return reasons
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}
