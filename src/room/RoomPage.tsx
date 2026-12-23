// The room workspace: tasks on the left, the lab beside them, and the AI tutor on the side.
import { Bot, ChevronRight, Clock, Crown, ListChecks, SquareTerminal, Trophy, Zap } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../app/context'
import { Button, Chip, DifficultyBadge, ProgressBar } from '../components/ui'
import { MOVE_COSTS } from '../config/economy'
import { STAGES, locateRoom, roomTier } from '../data/curriculum'
import { getRoom } from '../data/majors'
import { checkAnswer, fitsFormat } from '../lib/answers'
import * as repo from '../lib/db/repo'
import { stripAnsi } from '../lib/terminal/ansi'
import type { Question, RoomContent, Task } from '../types/content'
import { AiTutor, type TutorRequest } from './AiTutor'
import { BitBanner } from './BitBanner'
import { LabPanel } from './LabPanel'
import { getLabSession } from './labSession'
import type { QuestionProgress, SubmitResult } from './QuestionRow'
import { SplitHandle, savedSplit } from './SplitHandle'
import { TaskSection } from './TaskSection'

export function RoomPage({ roomId }: { roomId: string }) {
  const app = useApp()
  const room = getRoom(roomId)
  // The one gate every way into a room passes through, so no link or saved page gets around it.
  if (room && roomTier(roomId) === 'pro' && !app.isPro) return <ProRoom room={room} />
  if (room) return <Workspace key={room.id} room={room} />
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
      <h1 className="text-xl font-medium">This room isn't part of this version yet</h1>
      <Button variant="go" onClick={() => app.navigate({ name: 'roadmap' })}>
        Back to the roadmap
      </Button>
    </div>
  )
}

function ProRoom({ room }: { room: RoomContent }) {
  const app = useApp()
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center">
      <Crown size={28} className="text-medium" />
      <h1 className="mt-4 text-xl font-medium">{room.title} is a Pro Mentor room</h1>
      <p className="mt-2 max-w-[52ch] leading-relaxed text-ink-dim">Phase 0 and every major's introductory rooms are free. The rest of the roadmap is part of Pro Mentor.</p>
      <div className="mt-6 flex gap-2.5">
        <Button variant="go" onClick={() => app.openUpgrade('this room')}>
          See Pro Mentor
        </Button>
        <Button variant="ghost" onClick={() => app.navigate({ name: 'roadmap' })}>
          Back to the roadmap
        </Button>
      </div>
    </div>
  )
}

function Crumb({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return onClick ? (
    <button type="button" onClick={onClick} className="shrink-0 rounded px-1 text-ink-dim hover:text-ink">
      {children}
    </button>
  ) : (
    <span className="min-w-0 truncate px-1 text-ink">{children}</span>
  )
}

function Workspace({ room }: { room: RoomContent }) {
  const app = useApp()
  const { db, today } = app
  const [snapshot, setSnapshot] = useState<repo.RoomProgressSnapshot | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [focusId, setFocusId] = useState(room.tasks[0].id)
  const [lab, setLab] = useState({ open: false, taskId: null as string | null, launches: 0 })
  const [labPaid, setLabPaid] = useState(true)
  const [tutor, setTutor] = useState<{ open: boolean; request: TutorRequest | null }>({ open: false, request: null })
  const [split, setSplit] = useState(savedSplit)
  const [, rerender] = useReducer((x: number) => x + 1, 0)
  const splitBox = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const tutorButton = useRef<HTMLButtonElement>(null)
  const scrollTo = useRef<string | null>(null)
  const session = getLabSession(room)

  /* ---------------------------- Progress ---------------------------- */

  const load = useCallback(async () => {
    const s = await repo.getRoomProgress(db, room.id)
    setSnapshot(s)
    return s
  }, [db, room.id])

  const entered = useRef(false)
  useEffect(() => {
    if (entered.current) return
    entered.current = true
    void (async () => {
      const firstVisit = !app.rooms.some((r) => r.room_id === room.id)
      if (firstVisit) await repo.startRoom(db, room.id)
      const s = await load()
      const done = new Set(s.questions.filter((q) => q.solved).map((q) => q.question_id))
      const current = room.tasks.find((t) => t.questions.some((q) => !done.has(q.id)))
      if (current) {
        setOpen(new Set([current.id]))
        setFocusId(current.id)
      }
      if (firstVisit) await app.refresh()
    })()
  }, [app, db, load, room])
  useEffect(() => {
    void repo.hasMoveEvent(db, today, 'launch_lab', room.id).then(setLabPaid)
  }, [db, today, room.id])

  const progress = useMemo(
    () =>
      new Map<string, QuestionProgress>(
        (snapshot?.questions ?? []).map((q) => [q.question_id, { attempts: q.attempts, hintsUsed: q.hints_used, solved: q.solved === 1, answer: q.answer }]),
      ),
    [snapshot],
  )
  const solved = useMemo(() => new Set([...progress].filter(([, p]) => p.solved).map(([id]) => id)), [progress])
  const questions = useMemo(() => room.tasks.flatMap((t) => t.questions), [room])
  const answered = questions.filter((q) => solved.has(q.id)).length
  const fraction = answered / questions.length
  const totalXp = questions.reduce((n, q) => n + q.xp, 0) + room.completionXp
  const isDone = (t: Task) => t.questions.every((q) => solved.has(q.id))
  const isLocked = (i: number) => i > 0 && !isDone(room.tasks[i - 1]) && !snapshot?.unlocked.some((u) => u.task_id === room.tasks[i].id)

  const solve = async (task: Task, q: Question, answer: string | null) => {
    if (await repo.markSolved(db, room.id, task.id, q.id, q.xp, answer)) await app.awardXp(q.xp)
    await app.markActive()
    const s = await load()
    const done = new Set(s.questions.filter((x) => x.solved).map((x) => x.question_id))
    const next = room.tasks[room.tasks.indexOf(task) + 1]
    if (next && task.questions.every((x) => done.has(x.id))) await repo.unlockTask(db, room.id, next.id, 'auto')
    if (questions.every((x) => done.has(x.id)) && (await repo.completeRoom(db, room.id))) {
      await app.awardXp(room.completionXp)
      app.toast(`Room complete. ${room.completionXp} bonus XP.`, 'success')
      scrollTo.current = 'room-complete'
      await load() // now with the completion date, which shows the card below the tasks
    }
    await app.refresh()
  }

  const submit = async (task: Task, q: Question, raw: string): Promise<SubmitResult> => {
    setFocusId(task.id)
    const correct = await checkAnswer(q, raw)
    if (!correct && !fitsFormat(q, raw)) return 'misfit'
    if (!(await app.spendMove('submit_answer', `${room.id}:${q.id}`))) return 'blocked'
    await repo.recordAttempt(db, room.id, task.id, q.id)
    if (correct) {
      await solve(task, q, raw)
      return 'correct'
    }
    await load()
    return 'wrong'
  }

  const unlock = async (task: Task) => {
    if (!(await app.spendMove('unlock_task', `${room.id}:${task.id}`))) return
    await repo.unlockTask(db, room.id, task.id, 'move')
    setFocusId(task.id)
    await load()
  }

  /* --------------------------- Navigation --------------------------- */

  const toggle = (task: Task) => {
    setOpen((o) => {
      const next = new Set(o)
      if (!next.delete(task.id)) next.add(task.id)
      return next
    })
    setFocusId(task.id)
  }
  const goTo = (task: Task) => {
    setOpen(new Set([task.id]))
    setFocusId(task.id)
    if (task.lab) setLab((l) => ({ ...l, taskId: task.id }))
    scrollTo.current = `task-${task.id}`
  }
  useLayoutEffect(() => {
    const el = scrollTo.current ? document.getElementById(scrollTo.current) : null
    if (!el) return
    scrollTo.current = null
    el.scrollIntoView({ block: 'start' })
    el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  })

  /* ------------------------- Lab and tutor -------------------------- */

  const focusTask = room.tasks.find((t) => t.id === focusId) ?? null
  const labTask = room.tasks.find((t) => t.id === lab.taskId) ?? null
  const launchLab = async (task: Task | null) => {
    if (!lab.open) {
      if (!(await app.chargeLabLaunch(room.id))) return
      setLabPaid(true)
      void app.markActive()
    }
    setLab((l) => ({ open: true, taskId: task?.lab ? task.id : null, launches: l.launches + 1 }))
  }
  const askTutor = useCallback((what: Omit<TutorRequest, 'id'>) => {
    setTutor((t) => ({ open: true, request: { ...what, id: (t.request?.id ?? 0) + 1 } }))
  }, [])
  const askAboutText = useCallback((text: string) => askTutor({ selection: text }), [askTutor])
  const terminalTail = useCallback(() => (session.shell.getHistory().length ? stripAnsi(session.output).slice(-2500) : ''), [session])
  const closeTutor = () => {
    setTutor((t) => ({ ...t, open: false }))
    tutorButton.current?.focus()
  }

  const place = app.user.active_track ? locateRoom(room.id, app.user.active_track) : null
  const labCosts = !app.isPro && !labPaid && !lab.open
  const flags = questions.filter((q) => q.kind === 'flag' && solved.has(q.id)).length

  return (
    <div className="@container/room flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel pl-3 pr-3">
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-0.5 text-sm">
          <Crumb onClick={() => app.navigate({ name: 'roadmap', track: app.user.active_track ?? undefined })}>Roadmap</Crumb>
          {place && (
            <>
              <ChevronRight size={14} className="shrink-0 text-ink-mute" />
              <span className="shrink-0 px-1 text-ink-dim">
                {STAGES[place.phase.stage].title}
                {place.phase.stage > 0 && `, phase ${place.phase.index}`}
              </span>
            </>
          )}
          <ChevronRight size={14} className="shrink-0 text-ink-mute" />
          <Crumb>{room.code}</Crumb>
        </nav>
        <button
          ref={tutorButton}
          type="button"
          aria-pressed={tutor.open}
          onClick={() => setTutor((t) => ({ ...t, open: !t.open }))}
          className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-3 text-[13px] transition-colors ${tutor.open ? 'border-tool bg-tool/15 text-ink' : 'border-line-strong text-ink hover:bg-raised'}`}
        >
          <Bot size={15} className="text-tool" /> Ask AI Tutor
        </button>
        {lab.open ? (
          <Button variant="ghost" size="sm" onClick={() => setLab((l) => ({ ...l, open: false }))}>
            <SquareTerminal size={15} /> Close Terminal
          </Button>
        ) : (
          <Button variant="tool" size="sm" title={labCosts ? `Opening the lab uses ${MOVE_COSTS.launch_lab} move. It stays open to you for the rest of the day.` : undefined} onClick={() => void launchLab(focusTask)}>
            <SquareTerminal size={15} /> Open Practice Terminal
            {labCosts && <span className="rounded bg-black/25 px-1.5 py-px text-[11px] font-normal">{MOVE_COSTS.launch_lab} move</span>}
          </Button>
        )}
      </div>

      <div className="relative flex min-h-0 flex-1">
        <div ref={splitBox} className="flex min-w-0 flex-1">
          <div ref={pane} className="@container min-w-0 shrink-0 overflow-y-auto" style={{ width: lab.open ? `${split}%` : '100%' }}>
            <div className="mx-auto max-w-[940px] px-5 pb-24 pt-8 @2xl:px-10">
              <header>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <h1 className="text-[25px] font-medium leading-tight tracking-tight @2xl:text-[31px]">{room.title}</h1>
                  <DifficultyBadge difficulty={room.difficulty} />
                </div>
                <p className="mt-1.5 text-ink-dim">{room.subtitle}</p>
                <p className="mt-4 max-w-[72ch] leading-relaxed">{room.description}</p>
                <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-sm text-ink-dim">
                  <span className="flex items-center gap-1.5">
                    <Clock size={15} /> About {room.minutes} minutes
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Zap size={15} /> {totalXp} XP
                  </span>
                  <span className="flex items-center gap-1.5">
                    <ListChecks size={15} /> {room.tasks.length} tasks
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {room.tags.map((t) => (
                      <Chip key={t}>{t}</Chip>
                    ))}
                  </span>
                </div>

                <div className="mt-8">
                  <BitBanner text={room.title} progress={fraction} />
                  <ProgressBar value={fraction} className="mt-2" label="Room progress" />
                  <div className="mt-2.5 flex flex-wrap justify-between gap-x-6 gap-y-1 text-sm">
                    <p>
                      {answered} of {questions.length} questions answered
                    </p>
                    <p className="text-ink-mute">{fraction === 1 ? 'Fully decoded.' : "Each column is a letter of this room's name in binary. Answers decode it."}</p>
                  </div>
                </div>
              </header>

              <div className="mt-9 space-y-3">
                {snapshot &&
                  room.tasks.map((task, i) => {
                    const next = room.tasks[i + 1]
                    return (
                      <TaskSection
                        key={task.id}
                        room={room}
                        task={task}
                        number={i + 1}
                        open={open.has(task.id)}
                        locked={isLocked(i)}
                        progress={progress}
                        objectivesDone={session.objectivesDone}
                        labActive={lab.open && lab.taskId === task.id}
                        labCosts={labCosts}
                        next={next ? { number: i + 2, title: next.title } : null}
                        onToggle={() => toggle(task)}
                        onUnlock={() => unlock(task)}
                        onLaunchLab={() => void launchLab(task)}
                        onSubmit={(q, raw) => submit(task, q, raw)}
                        onAcknowledge={(q) => solve(task, q, null)}
                        onHint={async (q, n) => {
                          setFocusId(task.id)
                          await repo.recordHint(db, room.id, task.id, q.id, n)
                          await load()
                        }}
                        onAskTutor={(q) => {
                          setFocusId(task.id)
                          askTutor({ draft: `I'm stuck on this question: "${q.prompt.replace(/[`*]/g, '')}"` })
                        }}
                        onContinue={() => next && goTo(next)}
                      />
                    )
                  })}
              </div>

              {snapshot?.room?.completed_at && (
                <section id="room-complete" className="mt-8 rounded-lg border border-go/40 bg-go/[0.06] px-6 py-6">
                  <h2 className="flex items-center gap-3 text-xl font-medium">
                    <Trophy size={22} className="text-go" /> You finished this room
                  </h2>
                  <p className="mt-2 max-w-[68ch] leading-relaxed text-ink-dim">
                    You answered all {questions.length} questions, captured {flags} {flags === 1 ? 'flag' : 'flags'} and earned {totalXp} XP. You can come back and practise in the lab whenever you like.
                  </p>
                  <div className="mt-5 flex flex-wrap gap-2.5">
                    <Button variant="go" onClick={() => app.navigate({ name: 'roadmap', track: app.user.active_track ?? undefined })}>
                      See what's next on your roadmap
                    </Button>
                    <Button variant="ghost" onClick={() => app.navigate({ name: 'dashboard' })}>
                      Go to the dashboard
                    </Button>
                  </div>
                </section>
              )}
            </div>
          </div>

          {lab.open && (
            <>
              <SplitHandle container={splitBox} value={split} onChange={setSplit} />
              <LabPanel
                room={room}
                session={session}
                task={labTask}
                taskNumber={labTask ? room.tasks.indexOf(labTask) + 1 : null}
                taskSolved={!!labTask && isDone(labTask)}
                launchSignal={lab.launches}
                onClose={() => setLab((l) => ({ ...l, open: false }))}
                onAskTutor={askAboutText}
                onObjectives={rerender}
              />
            </>
          )}
        </div>
        {tutor.open && (
          <AiTutor
            room={room}
            task={focusTask}
            taskNumber={focusTask ? room.tasks.indexOf(focusTask) + 1 : null}
            solved={solved}
            terminalTail={terminalTail}
            request={tutor.request}
            onClose={closeTutor}
          />
        )}
      </div>
    </div>
  )
}
