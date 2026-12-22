// The AI tutor side panel. With no provider it teaches from the room's own hints; with Claude, an
// OpenAI-style API or Ollama it chats. Every reply passes the answer guard before it is shown.
import { ArrowUp, Bot, Paperclip, Settings, Square, TriangleExclamationPoint, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react'
import { useApp } from '../app/context'
import { Rich } from '../components/ui'
import { FREE_AI_MESSAGES_PER_DAY } from '../config/economy'
import { TRACKS } from '../data/curriculum'
import { guardReply } from '../lib/ai/guard'
import { offlineReply } from '../lib/ai/hints'
import { chat, providerLabel, readProviderConfig, type ChatMessage } from '../lib/ai/providers'
import { buildSystemPrompt, composeUserMessage, type TutorContext } from '../lib/ai/tutor'
import * as repo from '../lib/db/repo'
import type { RoomContent, Task } from '../types/content'
import { CopyButton } from './Blocks'
import { getConversation, nextMessageId, type Message } from './conversations'
import { parseReply } from './reply'

/** Something the learner sent here from the room. `id` changes with every request. */
export interface TutorRequest {
  id: number
  selection?: string
  draft?: string
}

function Reply({ text }: { text: string }) {
  return (
    <div className="space-y-3">
      {parseReply(text).map((b, i) => {
        switch (b.kind) {
          case 'p':
            return (
              <p key={i}>
                <Rich text={b.text} />
              </p>
            )
          case 'h':
            return (
              <p key={i} className="font-medium">
                <Rich text={b.text} />
              </p>
            )
          case 'ul':
            return (
              <ul key={i} className="list-disc space-y-1 pl-5 marker:text-ink-mute">
                {b.items.map((t, j) => (
                  <li key={j}>
                    <Rich text={t} />
                  </li>
                ))}
              </ul>
            )
          case 'ol':
            return (
              <ol key={i} start={b.start} className="list-decimal space-y-1 pl-5 marker:text-ink-mute">
                {b.items.map((t, j) => (
                  <li key={j}>
                    <Rich text={t} />
                  </li>
                ))}
              </ol>
            )
          case 'code':
            return (
              <div key={i} className="relative rounded-md bg-chrome">
                <pre className="overflow-x-auto px-3 py-2.5 pr-10 font-mono text-[13px] leading-relaxed">{b.text}</pre>
                <CopyButton text={b.text} className="absolute right-1 top-1" />
              </div>
            )
        }
      })}
    </div>
  )
}

const PROMPTS = ['Give me a hint', 'Explain this task simply', 'What should I try next?']
const HISTORY_LIMIT = 10

export function AiTutor({
  room,
  task,
  taskNumber,
  solved,
  terminalTail,
  request,
  onClose,
}: {
  room: RoomContent
  task: Task | null
  taskNumber: number | null
  solved: Set<string>
  /** The last lines of the lab terminal, or '' before the lab is opened. */
  terminalTail: () => string
  request: TutorRequest | null
  onClose: () => void
}) {
  const app = useApp()
  const conversation = getConversation(room.id)
  const [, rerender] = useReducer((x: number) => x + 1, 0)
  const [input, setInput] = useState('')
  const [attachment, setAttachment] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [used, setUsed] = useState(0)
  const abort = useRef<AbortController | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  const cfg = readProviderConfig(app.settings)
  const remaining = app.isPro ? Infinity : Math.max(0, FREE_AI_MESSAGES_PER_DAY - used)
  const online = cfg.provider !== 'off' && remaining > 0

  useEffect(() => {
    void repo.getAiUsage(app.db, app.today).then(setUsed)
  }, [app.db, app.today])
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => {
    if (request?.selection) setAttachment(request.selection)
    if (request?.draft) setInput(request.draft)
    field.current?.focus()
  }, [request])

  const count = conversation.messages.length
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [count, pending])
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [input])

  const push = (m: Omit<Message, 'id'>) => {
    conversation.messages = [...conversation.messages, { ...m, id: nextMessageId() }]
    rerender()
  }

  const send = async (raw: string) => {
    const text = raw.trim() || (attachment ? 'What does this mean?' : '')
    if (!text || pending) return
    const ctx: TutorContext = {
      room,
      task,
      taskNumber,
      solved,
      selection: attachment,
      terminalTail: terminalTail(),
      majorName: app.user.active_track ? TRACKS[app.user.active_track].name : null,
    }
    push({ role: 'user', text, attachment: attachment ?? undefined })
    setInput('')
    setAttachment(null)

    let reply: string | null = null
    let problem: string | undefined
    if (online) {
      const history: ChatMessage[] = conversation.messages
        .filter((m) => m.text)
        .slice(-HISTORY_LIMIT)
        .map((m) => ({ role: m.role, content: m.role === 'user' ? composeUserMessage(m.text, m.attachment ?? null) : m.text }))
      while (history[0]?.role === 'assistant') history.shift()
      const control = new AbortController()
      abort.current = control
      setPending(true)
      try {
        reply = await chat(cfg, buildSystemPrompt(ctx), history, control.signal)
        await repo.incrementAiUsage(app.db, app.today)
        setUsed((n) => n + 1)
      } catch (e) {
        if (control.signal.aborted) {
          setPending(false)
          push({ role: 'assistant', text: '', stopped: true })
          return
        }
        problem = e instanceof Error ? e.message : String(e)
      }
      setPending(false)
    }
    const guarded = await guardReply(
      reply ?? offlineReply(text, ctx, conversation.offline),
      room.tasks.flatMap((t) => t.questions).filter((q) => !solved.has(q.id)),
    )
    push({ role: 'assistant', text: guarded.text, problem, hidden: guarded.redactions > 0 })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send(input)
    } else if (e.key === 'Escape') onClose()
  }

  const toSettings = (label: string) => (
    <button type="button" onClick={() => app.navigate({ name: 'settings', section: 'tutor' })} className="text-tool hover:underline">
      {label}
    </button>
  )

  return (
    <aside
      aria-label="AI tutor"
      className="absolute inset-y-0 right-0 z-30 flex w-[380px] max-w-full shrink-0 flex-col border-l border-line bg-panel shadow-2xl shadow-black/60 animate-drawer @min-[1180px]/room:static @min-[1180px]/room:shadow-none"
    >
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line pl-4 pr-2">
        <Bot size={18} className="text-tool" />
        <h2 className="text-[15px] font-medium">AI Tutor</h2>
        <span className="min-w-0 flex-1 truncate text-xs text-ink-mute">{online ? providerLabel(cfg) : 'Offline hints'}</span>
        <button
          type="button"
          aria-label="AI tutor settings"
          title="AI tutor settings"
          onClick={() => app.navigate({ name: 'settings', section: 'tutor' })}
          className="flex h-8 w-8 items-center justify-center rounded-md text-ink-mute hover:bg-raised hover:text-ink"
        >
          <Settings size={16} />
        </button>
        <button type="button" aria-label="Close the tutor" title="Close the tutor" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-mute hover:bg-raised hover:text-ink">
          <X size={18} />
        </button>
      </header>

      <div ref={scroller} className="selectable min-h-0 flex-1 overflow-y-auto px-4 py-4 text-[15px] leading-relaxed" role="log" aria-label="Conversation with the tutor">
        {count === 0 && (
          <div className="space-y-3 text-ink-dim">
            <p className="text-ink">What are you stuck on?</p>
            <p>
              {task ? (
                <>
                  I can see you're on Task {taskNumber}, <em>{task.title}</em>.{' '}
                </>
              ) : null}
              Ask me about anything in it, or highlight text in the terminal and choose <strong className="font-medium text-ink">Ask AI Tutor about this</strong>.
            </p>
            <p>I explain ideas and give hints one step at a time. The answers are yours to find.</p>
          </div>
        )}
        <div className="space-y-5">
          {conversation.messages.map((m) =>
            m.role === 'user' ? (
              <div key={m.id} className="ml-8 rounded-lg bg-tool/15 px-3.5 py-2.5">
                {m.attachment && <pre className="mb-2 max-h-24 overflow-hidden whitespace-pre-wrap break-all rounded bg-chrome/70 px-2.5 py-2 font-mono text-xs leading-relaxed text-ink-dim">{m.attachment}</pre>}
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
              </div>
            ) : (
              <div key={m.id}>
                {m.problem && (
                  <p className="mb-2.5 flex gap-2 text-sm text-ink-dim">
                    <TriangleExclamationPoint size={15} className="mt-0.5 shrink-0 text-warn" />
                    <span>
                      {m.problem}
                      {m.text && ' Here is the offline tutor instead.'}
                    </span>
                  </p>
                )}
                {m.stopped && <p className="text-sm text-ink-mute">You stopped this reply.</p>}
                {m.text && <Reply text={m.text} />}
                {m.hidden && <p className="mt-2.5 text-[13px] text-ink-mute">I hid part of this reply because it gave away an answer you haven't found yet.</p>}
              </div>
            ),
          )}
          {pending && (
            <p className="flex items-center gap-2 text-ink-mute" role="status">
              <span className="flex gap-1" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="h-1.5 w-1.5 animate-pulse rounded-[2px] bg-tool" style={{ animationDelay: `${i * 180}ms` }} />
                ))}
              </span>
              Thinking
            </p>
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-line px-3 pb-3 pt-2.5">
        {!input && !attachment && !pending && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {PROMPTS.map((p) => (
              <button key={p} type="button" onClick={() => void send(p)} className="h-7 rounded-md border border-line-strong px-2.5 text-[13px] text-ink-dim hover:bg-raised hover:text-ink">
                {p}
              </button>
            ))}
          </div>
        )}
        {attachment && (
          <div className="mb-2 flex items-start gap-2 rounded-md bg-chrome px-2.5 py-2 text-xs">
            <Paperclip size={13} className="mt-0.5 shrink-0 text-tool" />
            <pre className="max-h-14 min-w-0 flex-1 overflow-hidden whitespace-pre-wrap break-all font-mono text-ink-dim">{attachment}</pre>
            <button type="button" aria-label="Remove the attached text" onClick={() => setAttachment(null)} className="shrink-0 rounded p-0.5 text-ink-mute hover:text-ink">
              <X size={14} />
            </button>
          </div>
        )}
        <div className="flex items-end gap-2 rounded-lg border border-line-strong bg-chrome py-1.5 pl-3 pr-1.5 focus-within:border-tool">
          <textarea
            ref={field}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Message the tutor"
            placeholder={attachment ? 'Ask about the attached text' : 'Ask a question'}
            className="max-h-40 min-w-0 flex-1 resize-none bg-transparent py-1 text-[15px] leading-relaxed outline-none placeholder:text-ink-mute"
          />
          {pending ? (
            <button type="button" aria-label="Stop" title="Stop" onClick={() => abort.current?.abort()} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line-strong text-ink hover:bg-raised">
              <Square size={12} className="fill-current" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Send"
              title="Send"
              disabled={!input.trim() && !attachment}
              onClick={() => void send(input)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-tool text-white hover:bg-[#4b8ff8] disabled:bg-raised disabled:text-ink-mute"
            >
              <ArrowUp size={17} />
            </button>
          )}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-mute">
          {cfg.provider === 'off' ? (
            <>These are offline hints. For open conversation, {toSettings('connect Claude, OpenAI or Ollama')}.</>
          ) : app.isPro ? (
            'AI replies can be wrong. Check them in the lab.'
          ) : remaining > 0 ? (
            `${remaining} of ${FREE_AI_MESSAGES_PER_DAY} AI messages left today. Offline hints never run out.`
          ) : (
            <>
              Today's AI messages are used up, so these are offline hints.{' '}
              <button type="button" onClick={() => app.openUpgrade('unlimited AI tutoring')} className="text-tool hover:underline">
                Go unlimited
              </button>
            </>
          )}
        </p>
      </div>
    </aside>
  )
}
