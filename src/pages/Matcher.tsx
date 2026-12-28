// The free 30-question Major Matcher: 15 hardware & logic questions, 15 networks & systems questions,
// then six problem-solving scenarios. Scores accuracy, enjoyment, speed and style for the majors in this build.
import { ArrowLeft, Check, CircleHelp, Clock, Compass, Frown, Meh, RotateCcw, Smile, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { Button, Chip, Kbd, ProgressBar, Rich, moveWithArrows } from '../components/ui'
import { firstModules } from '../data/curriculum'
import { TRACK_ORDER, getTrack, isIncluded } from '../data/majors'
import matcherJson from '../data/matcher.json'
import * as repo from '../lib/db/repo'
import { makePaper, scenariosFor, scoreMatcher, type MatcherAnswer, type MatcherOutcome, type MatcherPaper, type StyleAnswer } from '../lib/matcher'
import type { MatcherBank, TrackId } from '../types/content'

const bank = matcherJson as MatcherBank
const SECTION_LABEL = { cce: 'Hardware & logic', it: 'Networks & systems' } as const
const MATCHER_XP = 50

const QUESTIONS = bank.questions.length
const SCENARIOS = scenariosFor(bank, TRACK_ORDER).length
const STEPS = QUESTIONS + SCENARIOS
/** With a single major, the test asks how well it fits instead of which one fits best. */
const ONLY = TRACK_ORDER.length === 1 ? getTrack(TRACK_ORDER[0]) : null

/** A test in progress. Kept outside the page, so visiting another one doesn't lose 15 minutes of answers. */
interface Sitting {
  paper: MatcherPaper
  answers: MatcherAnswer[]
  style: StyleAnswer[]
}
let unfinished: Sitting | null = null

type Phase = { kind: 'intro' } | { kind: 'test'; step: number } | { kind: 'results'; outcome: MatcherOutcome }

function parseOutcome(json: string | undefined): MatcherOutcome | null {
  if (!json) return null
  try {
    const o = JSON.parse(json) as MatcherOutcome
    if (!o || !Array.isArray(o.scores) || !isIncluded(o.recommended)) return null
    // The result may come from a build with more majors than this one.
    const scores = o.scores.filter((s) => isIncluded(s.track))
    return { ...o, scores, runnerUp: scores.find((s) => s.track !== o.recommended)?.track ?? null }
  } catch {
    return null
  }
}

export function Matcher() {
  const app = useApp()
  const previous = useMemo(() => parseOutcome(app.matcher?.scores_json), [app.matcher])
  const [phase, setPhase] = useState<Phase>({ kind: 'intro' })
  const [sitting, setSitting] = useState(unfinished)
  useEffect(() => {
    unfinished = sitting
  }, [sitting])

  const start = () => {
    setSitting({ paper: makePaper(bank, TRACK_ORDER), answers: [], style: [] })
    setPhase({ kind: 'test', step: 0 })
  }
  // Questions are answered in order, so the number of answers says where to pick up.
  const resumeAt = sitting ? sitting.answers.length + sitting.style.length : 0

  const finish = async ({ answers, style }: Sitting) => {
    const outcome = scoreMatcher(bank, answers, style, TRACK_ORDER)
    const first = !(await repo.getLatestMatcherResult(app.db))
    await repo.saveMatcherResult(app.db, outcome.recommended, outcome, { answers, style })
    await app.markActive()
    if (first) {
      await app.awardXp(MATCHER_XP)
      app.toast(`+${MATCHER_XP} XP for finishing the Major Matcher.`, 'success')
    }
    await app.refresh()
    setSitting(null)
    setPhase({ kind: 'results', outcome })
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-8 pb-16 pt-10">
        {phase.kind === 'intro' && (
          <Intro
            onStart={start}
            resumeAt={resumeAt}
            onResume={() => setPhase({ kind: 'test', step: resumeAt })}
            previous={previous}
            onViewPrevious={() => previous && setPhase({ kind: 'results', outcome: previous })}
          />
        )}
        {phase.kind === 'test' && sitting && phase.step < QUESTIONS && (
          <QuizStep
            key={phase.step}
            index={phase.step}
            item={sitting.paper.questions[phase.step]}
            onAnswered={(a) => setSitting({ ...sitting, answers: [...sitting.answers, a] })}
            onEnjoyment={(qid, enjoyment) => setSitting({ ...sitting, answers: sitting.answers.map((x) => (x.questionId === qid ? { ...x, enjoyment } : x)) })}
            onNext={() => (phase.step + 1 < STEPS ? setPhase({ kind: 'test', step: phase.step + 1 }) : void finish(sitting))}
            onQuit={() => setPhase({ kind: 'intro' })}
          />
        )}
        {phase.kind === 'test' && sitting && phase.step >= QUESTIONS && phase.step < STEPS && (
          <StyleStep
            key={phase.step}
            index={phase.step - QUESTIONS}
            item={sitting.paper.scenarios[phase.step - QUESTIONS]}
            onPick={(answer) => {
              const next = { ...sitting, style: [...sitting.style, answer] }
              setSitting(next)
              if (phase.step + 1 < STEPS) setPhase({ kind: 'test', step: phase.step + 1 })
              else void finish(next)
            }}
            onQuit={() => setPhase({ kind: 'intro' })}
          />
        )}
        {phase.kind === 'results' && <Results outcome={phase.outcome} onRetake={start} />}
      </div>
    </div>
  )
}

function Intro({
  onStart,
  resumeAt,
  onResume,
  previous,
  onViewPrevious,
}: {
  onStart: () => void
  /** Steps already answered in an unfinished test, or 0. */
  resumeAt: number
  onResume: () => void
  previous: MatcherOutcome | null
  onViewPrevious: () => void
}) {
  const app = useApp()
  return (
    <div>
      {!app.user.onboarded && (
        <button type="button" onClick={() => app.navigate({ name: 'dashboard' })} className="mb-6 flex items-center gap-1.5 text-sm text-ink-dim hover:text-ink">
          <ArrowLeft size={15} /> Back to choosing a major
        </button>
      )}
      <div className="flex items-center gap-3 text-tool">
        <Compass size={22} />
        <span className="text-sm">You can take it again at any time</span>
      </div>
      <h1 className="mt-3 text-[39px] font-medium leading-tight tracking-tight">{ONLY ? `Does ${ONLY.name} fit the way you think?` : 'Which major fits the way you think?'}</h1>
      <p className="mt-4 max-w-[62ch] text-[17px] leading-relaxed text-ink-dim">
        Thirty short questions, half about circuits, binary and how machines are built, half about networks, Linux and fixing things.
        {SCENARIOS > 0 && ` Then ${SCENARIOS} scenarios about how you like to solve problems.`} It takes about 15 minutes.
      </p>
      <div className="mt-8 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-line bg-line">
        {[
          ['Accuracy', 'Which questions you get right, weighted by how much each one says about a major.'],
          ['Topic affinity', SCENARIOS > 0 ? 'Which kinds of problems you enjoy, and how you choose to approach open-ended ones.' : 'Which kinds of problems you enjoy.'],
          ['Reasoning speed', 'How quickly you reach correct answers compared with a confident student.'],
        ].map(([title, text]) => (
          <div key={title} className="bg-panel p-5">
            <p className="font-medium">{title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-dim">{text}</p>
          </div>
        ))}
      </div>
      <p className="mt-6 text-sm text-ink-mute">
        Don't know an answer? Pick "I don't know" rather than guessing. Honest answers give a better match. You can retake it any time.
      </p>
      <div className="mt-8 flex items-center gap-3">
        {resumeAt > 0 && (
          <Button variant="go" size="lg" onClick={onResume}>
            {resumeAt < QUESTIONS ? `Continue from question ${resumeAt + 1}` : `Continue from scenario ${resumeAt - QUESTIONS + 1}`}
          </Button>
        )}
        <Button variant={resumeAt > 0 ? 'ghost' : 'go'} size="lg" onClick={onStart}>
          {resumeAt > 0 ? 'Start over' : previous ? 'Retake the Major Matcher' : 'Start the Major Matcher'}
        </Button>
        {previous && (
          <Button variant="ghost" size="lg" onClick={onViewPrevious}>
            See my last result ({getTrack(previous.recommended).short})
          </Button>
        )}
      </div>
    </div>
  )
}

const ENJOYMENT: { value: 0 | 0.5 | 1; label: string; icon: typeof Smile }[] = [
  { value: 0, label: 'Not really', icon: Frown },
  { value: 0.5, label: 'It was OK', icon: Meh },
  { value: 1, label: 'Yes, more like this', icon: Smile },
]

function QuizStep({
  index,
  item,
  onAnswered,
  onEnjoyment,
  onNext,
  onQuit,
}: {
  index: number
  item: MatcherPaper['questions'][number]
  onAnswered: (a: MatcherAnswer) => void
  onEnjoyment: (qid: string, v: 0 | 0.5 | 1) => void
  onNext: () => void
  onQuit: () => void
}) {
  const { question: q, order } = item
  const started = useRef(performance.now())
  const [choice, setChoice] = useState<number | null | undefined>(undefined)
  const [seconds, setSeconds] = useState(0)
  const [enjoy, setEnjoy] = useState<0 | 0.5 | 1 | undefined>(undefined)
  const answered = choice !== undefined

  const answer = useCallback(
    (c: number | null) => {
      if (choice !== undefined) return
      const s = (performance.now() - started.current) / 1000
      setChoice(c)
      setSeconds(s)
      onAnswered({ questionId: q.id, choice: c, seconds: Math.round(s * 10) / 10 })
    },
    [choice, onAnswered, q.id],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return
      if (!answered) {
        const n = Number(e.key)
        if (e.key === '0') answer(null)
        else if (n >= 1 && n <= order.length) answer(order[n - 1])
      } else if (e.key === 'Enter') {
        // Enter on a rating that isn't picked yet should pick it, not skip ahead.
        if (e.target instanceof HTMLButtonElement && e.target.getAttribute('aria-pressed') === 'false') return
        e.preventDefault()
        onNext()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [answered, answer, onNext, order])

  const correct = choice === q.correct
  return (
    <div>
      <div className="flex items-center justify-between text-sm text-ink-dim">
        <span>
          Question {index + 1} of {QUESTIONS}
        </span>
        <button type="button" onClick={onQuit} className="flex items-center gap-1 text-ink-mute hover:text-ink">
          <X size={14} /> Stop
        </button>
      </div>
      <ProgressBar value={index / STEPS} className="mt-2" tone="tool" label="Matcher progress" />
      <div className="mt-8 flex flex-wrap items-center gap-2">
        <Chip>{SECTION_LABEL[q.section]}</Chip>
        <Chip>{q.topic}</Chip>
      </div>
      <h2 className="mt-4 text-2xl font-medium leading-snug">
        <Rich text={q.prompt} />
      </h2>
      {q.code && <pre className="selectable mt-4 overflow-x-auto rounded-lg border border-line bg-chrome p-4 font-mono text-sm leading-relaxed text-ink">{q.code}</pre>}
      <div className="mt-6 space-y-2.5" role="radiogroup" aria-label="Answer options" onKeyDown={moveWithArrows}>
        {order.map((i, position) => {
          const isChoice = choice === i
          const isCorrect = answered && i === q.correct
          const state = isCorrect ? 'border-go bg-go/10' : isChoice ? 'border-danger bg-danger/10' : answered ? 'border-line opacity-60' : 'border-line hover:border-line-strong hover:bg-raised'
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={isChoice}
              disabled={answered}
              onClick={() => answer(i)}
              className={`flex w-full items-center gap-4 rounded-lg border bg-card px-4 py-3.5 text-left transition-colors disabled:cursor-default ${state}`}
            >
              <Kbd>{position + 1}</Kbd>
              <span className="flex-1 text-[15px]">
                <Rich text={q.options[i]} />
              </span>
              {isCorrect && <Check size={18} className="text-go" />}
              {isChoice && !isCorrect && <X size={18} className="text-danger" />}
            </button>
          )
        })}
        <button
          type="button"
          disabled={answered}
          onClick={() => answer(null)}
          className={`flex items-center gap-2 px-1 py-1.5 text-sm ${choice === null ? 'text-ink' : 'text-ink-mute hover:text-ink'} disabled:cursor-default`}
        >
          <CircleHelp size={15} /> I don't know <Kbd>0</Kbd>
        </button>
      </div>

      {answered && (
        <div className="mt-6 animate-fade">
          <div className={`rounded-lg border-l-2 bg-panel px-5 py-4 ${correct ? 'border-go' : 'border-line-strong'}`}>
            <p className={`text-sm font-medium ${correct ? 'text-go' : 'text-ink'}`}>{correct ? 'Correct' : choice === null ? "Here's how it works" : 'Not quite'}</p>
            <p className="mt-1 text-[15px] leading-relaxed text-ink-dim">
              <Rich text={q.explanation} />
            </p>
            <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-mute">
              <Clock size={12} /> {seconds.toFixed(1)} s
            </p>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm text-ink-dim">Did you enjoy this kind of problem?</p>
              <div className="mt-2 flex gap-2">
                {ENJOYMENT.map(({ value, label, icon: Icon }) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={enjoy === value}
                    onClick={() => {
                      setEnjoy(value)
                      onEnjoyment(q.id, value)
                    }}
                    className={`flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm transition-colors ${
                      enjoy === value ? 'border-tool bg-tool/15 text-ink' : 'border-line text-ink-dim hover:border-line-strong hover:text-ink'
                    }`}
                  >
                    <Icon size={15} /> {label}
                  </button>
                ))}
              </div>
            </div>
            <Button variant="go" size="lg" onClick={onNext} autoFocus>
              {index + 1 < QUESTIONS ? 'Next question' : SCENARIOS > 0 ? 'On to the scenarios' : 'See my result'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function StyleStep({
  index,
  item,
  onPick,
  onQuit,
}: {
  index: number
  item: MatcherPaper['scenarios'][number]
  onPick: (a: StyleAnswer) => void
  onQuit: () => void
}) {
  const { prompt: p, order } = item
  const [picked, setPicked] = useState<number | null>(null)
  const pick = (i: number) => {
    if (picked !== null) return
    setPicked(i)
    // Long enough to see which one lit up.
    window.setTimeout(() => onPick({ promptId: p.id, track: p.options[i].track }), 220)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && n >= 1 && n <= order.length) pick(order[n - 1])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <div>
      <div className="flex items-center justify-between text-sm text-ink-dim">
        <span>
          Scenario {index + 1} of {SCENARIOS}
        </span>
        <button type="button" onClick={onQuit} className="flex items-center gap-1 text-ink-mute hover:text-ink">
          <X size={14} /> Stop
        </button>
      </div>
      <ProgressBar value={(QUESTIONS + index) / STEPS} className="mt-2" tone="tool" label="Matcher progress" />
      <p className="mt-8 text-sm text-ink-mute">No right answers here. Pick what you would actually enjoy doing.</p>
      <h2 className="mt-3 text-2xl font-medium leading-snug">
        <Rich text={p.prompt} />
      </h2>
      <div className="mt-6 space-y-2.5">
        {order.map((i, position) => (
          <button
            key={i}
            type="button"
            disabled={picked !== null}
            onClick={() => pick(i)}
            className={`flex w-full items-center gap-4 rounded-lg border bg-card px-4 py-4 text-left text-[15px] transition-colors disabled:cursor-default ${
              picked === i ? 'border-tool bg-tool/10' : 'border-line hover:border-line-strong hover:bg-raised'
            }`}
          >
            <Kbd>{position + 1}</Kbd>
            <span className="flex-1">
              <Rich text={p.options[i].text} />
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

const PACE_TEXT = {
  quick: 'Quick. You reach answers faster than a confident student usually does.',
  steady: 'Steady. You take about as long as a confident student needs.',
  careful: 'Careful. You take your time, which suits detailed work like debugging and hardware design.',
} as const

const CONFIDENCE_TEXT = { strong: 'A strong match', moderate: 'A good match', close: 'A close call' } as const

export function Results({ outcome, onRetake }: { outcome: MatcherOutcome; onRetake: () => void }) {
  const app = useApp()
  const best = getTrack(outcome.recommended)
  const runner = outcome.runnerUp ? getTrack(outcome.runnerUp) : null
  const enrolled = app.user.active_track

  const enroll = async (track: TrackId) => {
    await app.updateUser({ active_track: track, onboarded: 1 })
    app.toast(`You're enrolled in ${getTrack(track).name}.`, 'success')
    app.navigate({ name: 'dashboard' })
  }

  return (
    <div>
      <p className="text-sm text-ink-dim">
        {!runner && outcome.confidence === 'close' ? 'A stretch for now, but nothing here needs talent, only practice' : CONFIDENCE_TEXT[outcome.confidence]}
        {runner && outcome.confidence === 'close' && ` between ${best.short} and ${runner.short}`}
      </p>
      <h1 className="mt-2 text-[39px] font-medium leading-tight tracking-tight" style={{ color: best.color }}>
        {best.name}
      </h1>
      <p className="mt-3 max-w-[62ch] text-[17px] leading-relaxed text-ink-dim">{best.tagline}</p>

      <ul className="mt-6 space-y-2.5">
        {outcome.reasons.map((r) => (
          <li key={r} className="flex gap-3 text-[15px] leading-relaxed">
            <Check size={17} className="mt-1 shrink-0 text-go" />
            <span>{r}</span>
          </li>
        ))}
      </ul>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        {enrolled === best.id ? (
          <Button variant="go" size="lg" onClick={() => app.navigate({ name: 'dashboard' })}>
            You're enrolled. Go to your dashboard
          </Button>
        ) : (
          <Button variant="go" size="lg" onClick={() => void enroll(best.id)}>
            Enroll in {best.name}
          </Button>
        )}
        {runner && enrolled !== runner.id && (
          <Button variant="ghost" size="lg" onClick={() => void enroll(runner.id)}>
            Choose {runner.short} instead
          </Button>
        )}
        <Button variant="quiet" size="lg" onClick={onRetake}>
          <RotateCcw size={16} /> Retake
        </Button>
      </div>

      <section className="mt-12">
        <h2 className="text-lg font-medium">{runner ? 'How each major scored' : 'Your score'}</h2>
        <div className="mt-4 space-y-4">
          {outcome.scores.map((s) => {
            const t = getTrack(s.track)
            return (
              <div key={s.track} className="rounded-lg border border-line bg-panel p-4">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="font-medium">{t.name}</span>
                  <span className="text-lg font-medium" style={{ color: t.color }}>
                    {Math.round(s.total)}
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-line">
                  <div className="h-full rounded-full" style={{ width: `${Math.min(100, s.total)}%`, background: t.color }} />
                </div>
                <dl className="mt-3 grid grid-cols-4 gap-2 text-sm">
                  {(
                    [
                      ['Accuracy', s.accuracy],
                      ['Enjoyment', s.enjoyment],
                      ['Speed', s.speed],
                      ['Style', s.style],
                    ] as const
                  ).filter(([label]) => label !== 'Style' || outcome.styleCounts[s.track] > 0 || outcome.runnerUp).map(([label, v]) => (
                    <div key={label}>
                      <dt className="text-xs text-ink-mute">{label}</dt>
                      <dd className="text-ink-dim">{Math.round(v * 100)}%</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )
          })}
        </div>
        <p className="mt-3 text-xs text-ink-mute">Score = 35% accuracy + 25% enjoyment + 10% speed + 30% problem-solving style, each weighted by how strongly a question points to that major.{!runner && ' Without scenarios, the first three share the whole score.'}</p>
      </section>

      <section className="mt-12 grid grid-cols-2 gap-8">
        <div>
          <h2 className="text-lg font-medium">By section</h2>
          {(['cce', 'it'] as const).map((sec) => {
            const r = outcome.sections[sec]
            return (
              <div key={sec} className="mt-4">
                <div className="flex justify-between text-sm">
                  <span>{SECTION_LABEL[sec]}</span>
                  <span className="text-ink-dim">
                    {r.correct} of {r.total}
                  </span>
                </div>
                <ProgressBar value={r.total ? r.correct / r.total : 0} className="mt-1.5" label={SECTION_LABEL[sec]} />
              </div>
            )
          })}
          <h2 className="mt-8 text-lg font-medium">Reasoning speed</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-ink-dim">{PACE_TEXT[outcome.pace]}</p>
          <p className="mt-1 text-sm text-ink-mute">Average {outcome.averageSeconds.toFixed(1)} s per question.</p>
        </div>
        <div>
          <h2 className="text-lg font-medium">By topic</h2>
          <table className="mt-3 w-full text-sm">
            <tbody>
              {outcome.topics.map((t) => (
                <tr key={`${t.section}:${t.topic}`} className="border-b border-line/60 last:border-0">
                  <td className="py-2 pr-3">{t.topic}</td>
                  <td className="py-2 pr-3">
                    <span className="flex gap-1" aria-label={`${t.correct} of ${t.total} correct`}>
                      {Array.from({ length: t.total }, (_, i) => (
                        <span key={i} className={`h-2.5 w-2.5 rounded-[2px] ${i < t.correct ? 'bg-go' : 'bg-line-strong'}`} />
                      ))}
                    </span>
                  </td>
                  <td className="py-2 text-right text-ink-mute">
                    {t.enjoyment === null ? '' : t.enjoyment >= 0.75 ? <Smile size={15} className="ml-auto text-go" /> : t.enjoyment <= 0.25 ? <Frown size={15} className="ml-auto" /> : <Meh size={15} className="ml-auto" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-lg font-medium">What you'd study first in {best.short}</h2>
        <ol className="mt-4 space-y-3">
          {firstModules(best.id, 3).map((m, i) => (
            <li key={m.id} className="flex gap-4 rounded-lg border border-line bg-panel p-4">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-raised text-sm text-ink-dim">{i + 1}</span>
              <div>
                <p className="font-medium">{m.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-dim">{m.summary}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
