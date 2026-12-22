// A numbered, collapsible task: lesson, lab exercise, walkthrough and questions.
import { Check, ChevronDown, ChevronRight, Circle, CircleCheck, Crown, Lock, LockOpen, SquareTerminal } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../app/context'
import { RefillTime } from '../components/Moves'
import { Button, Rich } from '../components/ui'
import { MOVE_COSTS } from '../config/economy'
import type { Question, RoomContent, Task, Walkthrough } from '../types/content'
import { Blocks, VideoEmbed } from './Blocks'
import { QuestionRow, type QuestionProgress, type SubmitResult } from './QuestionRow'

export function ObjectiveList({ task, done, className = '' }: { task: Task; done: Set<string>; className?: string }) {
  if (!task.lab) return null
  return (
    <ul className={`space-y-2 text-[15px] ${className}`}>
      {task.lab.objectives.map((o, i) => {
        const ticked = done.has(`${task.id}:${i}`)
        return (
          <li key={o} className="flex gap-2.5">
            {ticked ? <CircleCheck size={17} className="mt-0.5 shrink-0 text-go animate-pop" aria-label="Done" /> : <Circle size={17} className="mt-0.5 shrink-0 text-line-strong" aria-label="Not done yet" />}
            <span className={ticked ? 'text-ink-mute' : ''}>
              <Rich text={o} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function WalkthroughPanel({ walkthrough, taskTitle }: { walkthrough: Walkthrough; taskTitle: string }) {
  const app = useApp()
  const [open, setOpen] = useState(false)
  return (
    <section className="rounded-md border border-line">
      <button
        type="button"
        aria-expanded={app.isPro ? open : undefined}
        onClick={() => (app.isPro ? setOpen((o) => !o) : app.openUpgrade('step-by-step walkthroughs'))}
        className="flex w-full items-center gap-3 px-5 py-3.5 text-left text-[15px] hover:bg-raised/50"
      >
        <Crown size={17} className="text-medium" />
        <span className="flex-1">
          Step-by-step walkthrough
          {!app.isPro && <span className="ml-2 text-sm text-ink-mute">Included in Pro Mentor</span>}
        </span>
        {app.isPro ? <ChevronDown size={17} className={`text-ink-mute transition-transform ${open ? 'rotate-180' : ''}`} /> : <ChevronRight size={17} className="text-ink-mute" />}
      </button>
      {app.isPro && open && (
        <div className="selectable border-t border-line px-5 py-4">
          <ol className="list-decimal space-y-2.5 pl-5 text-[15px] leading-relaxed marker:text-ink-mute">
            {walkthrough.steps.map((s) => (
              <li key={s} className="pl-1.5">
                <Rich text={s} />
              </li>
            ))}
          </ol>
          {walkthrough.youtubeId && (
            <div className="mt-5 max-w-xl">
              <VideoEmbed youtubeId={walkthrough.youtubeId} title={`Walkthrough: ${taskTitle}`} />
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export interface TaskSectionProps {
  room: RoomContent
  task: Task
  number: number
  open: boolean
  locked: boolean
  progress: Map<string, QuestionProgress>
  objectivesDone: Set<string>
  /** The lab is on screen and showing this task's objectives. */
  labActive: boolean
  /** Opening the lab would use a move (Free plan, first time today). */
  labCosts: boolean
  next: { number: number; title: string } | null
  onToggle: () => void
  onUnlock: () => Promise<void>
  onLaunchLab: () => void
  onSubmit: (q: Question, raw: string) => Promise<SubmitResult>
  onAcknowledge: (q: Question) => Promise<void>
  onHint: (q: Question, count: number) => Promise<void>
  onAskTutor: (q: Question) => void
  onContinue: () => void
}

export function TaskSection(p: TaskSectionProps) {
  const app = useApp()
  const { task, number, open, locked, progress } = p
  const solved = task.questions.filter((q) => progress.get(q.id)?.solved).length
  const total = task.questions.length
  const complete = solved === total
  const bodyId = `task-${task.id}-body`
  const costly = !app.isPro && task.questions.some((q) => q.kind !== 'none' && !progress.get(q.id)?.solved)

  return (
    <section id={`task-${task.id}`} className="scroll-mt-4 overflow-hidden rounded-lg border border-line bg-card">
      <h2>
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={p.onToggle} className="flex w-full items-center gap-3.5 rounded-lg px-5 py-4 text-left -outline-offset-2 hover:bg-raised/40 @2xl:px-6">
          {complete ? (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-go text-chrome" aria-label="Complete">
              <Check size={15} strokeWidth={3} />
            </span>
          ) : locked ? (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-raised text-ink-mute" aria-label="Locked">
              <Lock size={13} />
            </span>
          ) : (
            <span className="h-6 w-6 shrink-0 rounded-full border-2 border-line-strong" aria-label="Not finished" />
          )}
          <span className="shrink-0 text-sm text-ink-dim">Task {number}</span>
          <span className={`min-w-0 flex-1 text-[17px] font-medium leading-snug ${locked ? 'text-ink-dim' : ''}`}>{task.title}</span>
          {!locked && (
            <span className="shrink-0 text-xs text-ink-mute">
              {solved} of {total}
            </span>
          )}
          <ChevronDown size={18} className={`shrink-0 text-ink-mute transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </h2>

      {open && locked && (
        <div id={bodyId} className="flex flex-wrap items-center justify-between gap-4 border-t border-line px-5 py-4 @2xl:px-6">
          <p className="text-[15px] text-ink-dim">Finish Task {number - 1} to open this one, or skip ahead now.</p>
          <Button variant="ghost" onClick={() => void p.onUnlock()}>
            <LockOpen size={15} />
            Unlock now
            {!app.isPro && (
              <span className="text-ink-mute">
                {MOVE_COSTS.unlock_task} {MOVE_COSTS.unlock_task === 1 ? 'move' : 'moves'}
              </span>
            )}
          </Button>
        </div>
      )}

      {open && !locked && (
        <div id={bodyId} className="border-t border-line px-5 pb-6 pt-6 @2xl:px-8">
          <Blocks blocks={task.blocks} room={p.room} />

          {task.lab && (
            <section className="mt-7 rounded-md border border-go/30 bg-go/[0.04] px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="flex items-center gap-2.5 text-[17px] font-medium">
                  <SquareTerminal size={19} className="text-go" /> Lab exercise
                </h3>
                <div className="flex items-center gap-3">
                  {p.labCosts && (
                    <span className="text-sm text-ink-mute" title="Once open, the lab is yours for the rest of the day.">
                      Uses {MOVE_COSTS.launch_lab} move
                    </span>
                  )}
                  <Button variant="go" onClick={p.onLaunchLab}>
                    {p.labActive ? 'Go to the terminal' : 'Launch Lab Exercise'}
                  </Button>
                </div>
              </div>
              <ObjectiveList task={task} done={p.objectivesDone} className="mt-3.5" />
            </section>
          )}

          {task.walkthrough && (
            <div className="mt-4">
              <WalkthroughPanel walkthrough={task.walkthrough} taskTitle={task.title} />
            </div>
          )}

          <section className="mt-9">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className="text-xl font-medium">Answer the questions below</h3>
              {costly && (
                <p className="text-sm text-ink-mute">
                  {app.movesLeft > 0 ? (
                    `Submitting uses 1 move, and you have ${app.movesLeft} left today`
                  ) : (
                    <>
                      No moves left. They refill in <RefillTime />.
                    </>
                  )}
                </p>
              )}
            </div>
            <div className="mt-1 divide-y divide-line">
              {task.questions.map((q) => (
                <QuestionRow
                  key={q.id}
                  question={q}
                  progress={progress.get(q.id)}
                  onSubmit={(raw) => p.onSubmit(q, raw)}
                  onAcknowledge={() => p.onAcknowledge(q)}
                  onHint={(n) => p.onHint(q, n)}
                  onAskTutor={() => p.onAskTutor(q)}
                />
              ))}
            </div>
          </section>

          {complete && p.next && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
              <p className="text-[15px] text-ink-dim">Task {number} is complete.</p>
              <Button variant="go" onClick={p.onContinue}>
                Continue to Task {p.next.number}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
