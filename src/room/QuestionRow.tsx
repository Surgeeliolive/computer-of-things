// One question: the prompt, an answer box that shows the expected shape, progressive hints and feedback.
import { Check, Lightbulb, LoaderCircle } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { Button, Rich } from '../components/ui'
import { formatProblem, normalizeAnswer } from '../lib/answers'
import type { Question } from '../types/content'

export interface QuestionProgress {
  attempts: number
  hintsUsed: number
  solved: boolean
  /** The learner's own accepted answer. */
  answer: string | null
}

/**
 * 'misfit' is a wrong answer that can't fit the format shown. It's free, like any other slip.
 * 'blocked' means no moves were left.
 */
export type SubmitResult = 'correct' | 'wrong' | 'misfit' | 'blocked'

export function QuestionRow({
  question,
  progress,
  onSubmit,
  onAcknowledge,
  onHint,
  onAskTutor,
}: {
  question: Question
  progress: QuestionProgress | undefined
  onSubmit: (raw: string) => Promise<SubmitResult>
  onAcknowledge: () => Promise<void>
  onHint: (count: number) => Promise<void>
  onAskTutor: () => void
}) {
  const app = useApp()
  const id = useId()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)
  const [justSolved, setJustSolved] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const tried = useRef(new Set<string>())

  const solved = progress?.solved ?? false
  const hints = question.hints ?? []
  const shown = Math.min(progress?.hintsUsed ?? 0, hints.length)

  const submit = async () => {
    if (busy || solved) return
    const problem = formatProblem(question, value)
    if (problem) {
      setNote({ tone: 'info', text: problem })
      return
    }
    const key = normalizeAnswer(value, question.answer?.mode ?? 'exact')
    if (tried.current.has(key)) {
      setNote({ tone: 'info', text: `You already tried that one.${app.isPro ? '' : " It didn't use a move."}` })
      return
    }
    setBusy(true)
    try {
      const result = await onSubmit(value.trim())
      if (result === 'correct') {
        setJustSolved(true)
        setNote(null)
      } else if (result === 'misfit') {
        setNote({ tone: 'info', text: `That doesn't fit the answer format, \`${question.format}\`.${app.isPro ? '' : " It didn't use a move."}` })
      } else if (result === 'wrong') {
        tried.current.add(key)
        setNote({
          tone: 'error',
          text: question.kind === 'flag' ? "That isn't this question's flag. Copy it exactly, capitals included." : 'Not quite. Check the text above, or take a hint.',
        })
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          box.current?.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(0)' }], {
            duration: 320,
            easing: 'ease-in-out',
          })
        }
      }
    } finally {
      setBusy(false)
    }
  }

  if (question.kind === 'none') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5">
        <p className="min-w-0 flex-1 text-[15px] leading-relaxed">
          <Rich text={question.prompt} />
        </p>
        {solved ? (
          <span className="flex h-9 items-center gap-1.5 text-sm text-go">
            <Check size={16} className={justSolved ? 'animate-pop' : ''} /> Done
          </span>
        ) : (
          <Button
            variant="go"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setJustSolved(true)
              await onAcknowledge().finally(() => setBusy(false))
            }}
          >
            Mark as done
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="py-5">
      <label htmlFor={id} className="block text-[15px] leading-relaxed">
        <Rich text={question.prompt} />
      </label>
      <div ref={box} className="mt-3 flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <input
            id={id}
            value={solved ? (progress?.answer ?? '') : value}
            readOnly={solved}
            onChange={(e) => {
              setValue(e.target.value)
              if (note) setNote(null)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              void submit()
            }}
            placeholder={solved ? 'Solved' : question.format ? `Answer format: ${question.format}` : 'Type your answer'}
            aria-invalid={note?.tone === 'error'}
            aria-describedby={note ? `${id}-note` : undefined}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            className={`h-10 w-full rounded-md border bg-chrome px-3 font-mono text-sm outline-none placeholder:text-ink-mute ${
              solved ? 'border-go/50 text-go' : note?.tone === 'error' ? 'border-danger text-ink' : 'border-line-strong text-ink focus:border-go'
            }`}
          />
        </div>
        {solved ? (
          <span className="flex h-10 items-center gap-2 rounded-md bg-go/12 px-3.5 text-sm font-medium text-go">
            <Check size={16} strokeWidth={3} className={justSolved ? 'animate-pop' : ''} />
            Correct
            <span className="font-normal text-go/80">+{question.xp} XP</span>
          </span>
        ) : (
          <>
            <Button variant="go" className="h-10" disabled={busy} onClick={() => void submit()}>
              {busy && <LoaderCircle size={15} className="animate-spin" />}
              Submit
            </Button>
            {hints.length > 0 && (
              <Button variant="ghost" className="h-10" disabled={shown >= hints.length} onClick={() => void onHint(shown + 1)}>
                <Lightbulb size={15} />
                {shown === 0 ? 'Hint' : shown < hints.length ? 'Next hint' : 'No more hints'}
              </Button>
            )}
          </>
        )}
      </div>

      <div aria-live="polite">
        {note && !solved && (
          <p id={`${id}-note`} className={`mt-2 text-sm ${note.tone === 'error' ? 'text-[#fca5a5]' : 'text-ink-dim'}`}>
            <Rich text={note.text} />
          </p>
        )}
        {shown > 0 && !solved && (
          <ol className="mt-3 space-y-2">
            {hints.slice(0, shown).map((h, i) => (
              <li key={h} className="flex gap-2.5 text-sm leading-relaxed text-ink-dim">
                <Lightbulb size={15} className="mt-1 shrink-0 text-medium" />
                <span>
                  <span className="text-ink">
                    Hint {i + 1} of {hints.length}:{' '}
                  </span>
                  <Rich text={h} />
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
      {!solved && (shown >= hints.length || (progress?.attempts ?? 0) >= 2) && (
        <button type="button" onClick={onAskTutor} className="mt-2 text-sm text-tool hover:underline">
          Still stuck? Talk it through with the AI tutor
        </button>
      )}
    </div>
  )
}
