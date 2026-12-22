// The right half of the split screen: objectives, terminal and Code Sandbox.
import { ChevronDown, CodeXml, RotateCcw, SquareTerminal, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useReducer, useState, type ReactNode } from 'react'
import { Button, Modal } from '../components/ui'
import { objectiveMet, parseObjective } from '../lib/objectives'
import type { ShellEvent } from '../lib/terminal/context'
import type { RoomContent, Task } from '../types/content'
import { CodeSandbox } from './CodeSandbox'
import { resetLab, type LabSession } from './labSession'
import { ObjectiveList } from './TaskSection'
import { TerminalView } from './TerminalView'

type Tab = 'terminal' | 'code'

export function LabPanel({
  room,
  session,
  task,
  taskNumber,
  taskSolved,
  launchSignal,
  onClose,
  onAskTutor,
  onObjectives,
}: {
  room: RoomContent
  session: LabSession
  /** The task whose objectives are shown (null for the plain practice terminal). */
  task: Task | null
  taskNumber: number | null
  /** True once every question of that task is answered. */
  taskSolved: boolean
  /** Changes every time the learner launches or returns to the lab. */
  launchSignal: number
  onClose: () => void
  onAskTutor: (text: string) => void
  onObjectives: () => void
}) {
  const [tab, setTab] = useState<Tab>('terminal')
  const [, rerender] = useReducer((x: number) => x + 1, 0)
  const [focusSignal, refocus] = useReducer((x: number) => x + 1, 0)
  const [boots, setBoots] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [expanded, setExpanded] = useState(true)

  useEffect(() => {
    setTab('terminal')
    setExpanded(true)
    refocus()
  }, [launchSignal])

  const specs = useMemo(
    () =>
      room.tasks.flatMap((t) =>
        (t.lab?.objectives ?? []).map((o, i) => ({ id: `${t.id}:${i}`, spec: parseObjective(o, (name) => session.shell.isCommand(name)) })),
      ),
    [room, session],
  )
  const onEvents = useCallback(
    (events: ShellEvent[]) => {
      const before = session.objectivesDone.size
      for (const { id, spec } of specs) if (objectiveMet(spec, events, room.lab.home)) session.objectivesDone.add(id)
      rerender()
      if (session.objectivesDone.size !== before) onObjectives()
    },
    [onObjectives, room, session, specs],
  )

  const total = task?.lab?.objectives.length ?? 0
  const done = task ? (task.lab?.objectives ?? []).filter((_, i) => session.objectivesDone.has(`${task.id}:${i}`)).length : 0
  const remote = session.shell.remoteHost

  const tabButton = (id: Tab, label: string, icon: ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => {
        setTab(id)
        if (id === 'terminal') refocus()
      }}
      className={`relative flex h-full items-center gap-2 px-3 text-sm ${tab === id ? 'text-ink' : 'text-ink-mute hover:text-ink'}`}
    >
      {icon}
      {label}
      {tab === id && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-tool" />}
    </button>
  )

  return (
    <section aria-label="Lab" className="flex h-full min-w-0 flex-1 flex-col bg-chrome">
      <div className="flex h-12 shrink-0 items-center border-b border-line bg-panel pl-1 pr-2">
        <div role="tablist" aria-label="Lab tools" className="flex h-full">
          {tabButton('terminal', 'Terminal', <SquareTerminal size={16} />)}
          {tabButton('code', 'Code Sandbox', <CodeXml size={16} />)}
        </div>
        <span className="min-w-2 flex-1" />
        <span className="mr-2 flex min-w-0 items-center gap-2 truncate text-xs text-ink-mute" title={remote ? `Your terminal is logged in to ${remote}` : 'Your own lab machine'}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${remote ? 'bg-medium' : 'bg-go'}`} />
          {remote ? `On ${remote}` : room.lab.hostname}
        </span>
        <button type="button" aria-label="Reset the lab" title="Reset the lab" onClick={() => setConfirming(true)} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-mute hover:bg-raised hover:text-ink">
          <RotateCcw size={16} />
        </button>
        <button type="button" aria-label="Close the lab" title="Close the lab" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-mute hover:bg-raised hover:text-ink">
          <X size={18} />
        </button>
      </div>

      {task?.lab && (
        <div className="shrink-0 border-b border-line bg-panel/60">
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm -outline-offset-2 hover:bg-raised/40">
            <span className="font-medium">Task {taskNumber} objectives</span>
            <span className={done === total ? 'text-go' : 'text-ink-mute'}>{done < total ? `${done} of ${total}` : taskSolved ? 'All done.' : 'All done. Answer the questions on the left.'}</span>
            <ChevronDown size={16} className={`ml-auto text-ink-mute transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
          {expanded && <ObjectiveList task={task} done={session.objectivesDone} className="px-4 pb-3.5 text-sm" />}
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        <div role="tabpanel" className={`absolute inset-0 ${tab === 'terminal' ? '' : 'invisible'}`}>
          <TerminalView key={boots} session={session} onEvents={onEvents} onAskTutor={onAskTutor} focusSignal={focusSignal} />
        </div>
        <div role="tabpanel" className={`absolute inset-0 ${tab === 'code' ? '' : 'invisible'}`}>
          <CodeSandbox session={session} visible={tab === 'code'} onAskTutor={onAskTutor} />
        </div>
      </div>

      <Modal open={confirming} onClose={() => setConfirming(false)} title="Reset the lab?" labelledBy="reset-lab" width="max-w-md">
        <div className="px-6 pb-6 pt-3">
          <p className="text-[15px] leading-relaxed text-ink-dim">
            You get a brand-new lab machine: files you created and command history are cleared. Your answers, ticked objectives and Code Sandbox stay. It doesn't use a move.
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="quiet" onClick={() => setConfirming(false)}>
              Keep it
            </Button>
            <Button
              variant="go"
              data-autofocus
              onClick={() => {
                resetLab(room)
                setBoots((b) => b + 1)
                setConfirming(false)
              }}
            >
              Reset the lab
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  )
}
