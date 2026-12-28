// The interactive terminal: draws the simulated shell's output and feeds it keystrokes.
// `session.output` is the source of truth (it outlives this component); React only re-renders from it.
import { Bot } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import { FLAG_PATTERN } from '../lib/answers'
import { parseAnsi, stripAnsi } from '../lib/terminal/ansi'
import { columns } from '../lib/terminal/commands'
import type { ShellEvent } from '../lib/terminal/context'
import type { Chunk, Shell, ShellResult } from '../lib/terminal/shell'
import type { LabSession } from './labSession'

const ANSI_COLORS: Record<string, string> = {
  black: '#4b5563',
  red: '#f87171',
  green: '#9ad81f',
  yellow: '#facc15',
  blue: '#5b9cf8',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#f3f4f6',
  gray: '#8b95a5',
}

const MAX_LINES = 2500

/** Highlights anything shaped like a flag, so finding one feels like finding one. */
export function withFlags(text: string, key: string): ReactNode {
  const matches = [...text.matchAll(new RegExp(FLAG_PATTERN.source, 'g'))]
  if (!matches.length) return text
  const parts: ReactNode[] = []
  let last = 0
  matches.forEach((m, i) => {
    if (m.index > last) parts.push(text.slice(last, m.index))
    parts.push(
      <mark key={`${key}-f${i}`} className="flag-mark">
        {m[0]}
      </mark>,
    )
    last = m.index + m[0].length
  })
  parts.push(text.slice(last))
  return parts
}

function renderAnsi(text: string, key: string): ReactNode {
  return parseAnsi(text).map((s, i) => (
    <span key={`${key}-${i}`} style={{ color: s.fg ? ANSI_COLORS[s.fg] : undefined, fontWeight: s.bold ? 600 : undefined, opacity: s.dim ? 0.65 : undefined }}>
      {withFlags(s.text, `${key}-${i}`)}
    </span>
  ))
}

function trimScrollback(text: string): string {
  let count = 0
  for (let i = text.length - 1; i >= 0; i--) {
    if (text.charCodeAt(i) === 10 && ++count > MAX_LINES) return text.slice(i + 1)
  }
  return text
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms))

/** Output still being played back (ping, nmap and friends print over time). */
interface Job {
  shell: Shell
  rest: Chunk[]
  events: ShellEvent[]
}

export function TerminalView({
  session,
  onEvents,
  onAskTutor,
  focusSignal,
}: {
  session: LabSession
  onEvents: (events: ShellEvent[]) => void
  onAskTutor: (text: string) => void
  /** Changes whenever the terminal should take the keyboard. */
  focusSignal: number
}) {
  const [, rerender] = useReducer((x: number) => x + 1, 0)
  const [input, setInput] = useState('')
  const [cursor, setCursor] = useState(0)
  const [running, setRunning] = useState(false)
  const [focused, setFocused] = useState(false)
  const [ask, setAsk] = useState<{ x: number; y: number; text: string } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const probeRef = useRef<HTMLSpanElement>(null)
  const cols = useRef(100)
  const job = useRef<Job | null>(null)
  const queue = useRef<string[]>([])
  const histIndex = useRef<number | null>(null)
  const draft = useRef('')
  const onEventsRef = useRef(onEvents)
  onEventsRef.current = onEvents

  const append = (text: string) => {
    if (!text) return
    session.output = trimScrollback(session.output + text)
    rerender()
  }

  const focus = useCallback(() => inputRef.current?.focus({ preventScroll: true }), [])
  useEffect(() => focus(), [focus, focusSignal])

  // `ls` lays names out in columns, so the shell needs to know how wide the terminal is.
  useEffect(() => {
    const box = scrollRef.current
    const probe = probeRef.current
    if (!box || !probe) return
    const measure = () => {
      const char = probe.getBoundingClientRect().width / 10
      if (char > 0 && box.clientWidth > 0) cols.current = Math.max(20, Math.floor((box.clientWidth - 34) / char))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  // Closing the panel mid-command: write out the rest at once, so the terminal is intact on return.
  useEffect(
    () => () => {
      const j = job.current
      job.current = null
      if (!j || j.shell !== session.shell) return
      session.output = trimScrollback(session.output + j.rest.map((c) => c.text).join('') + j.shell.prompt)
      if (j.events.length) onEventsRef.current(j.events)
    },
    [session],
  )

  const setLine = (value: string, pos = value.length) => {
    setInput(value)
    setCursor(pos)
    window.requestAnimationFrame(() => inputRef.current?.setSelectionRange(pos, pos))
  }

  const finish = (j: Job) => {
    job.current = null
    append(j.shell.prompt)
    setRunning(false)
    if (j.events.length) onEventsRef.current(j.events)
    const next = queue.current.shift()
    if (next !== undefined) submit(next)
  }

  const play = async (result: ShellResult) => {
    const j: Job = { shell: session.shell, rest: [...result.chunks], events: result.events }
    job.current = j
    if (result.clear) {
      session.output = ''
      rerender()
    }
    if (j.rest.some((c) => c.delay > 0)) setRunning(true)
    while (j.rest.length) {
      if (j.rest[0].delay > 0) {
        await sleep(j.rest[0].delay)
        if (job.current !== j) return
      }
      append(j.rest.shift()!.text)
    }
    finish(j)
  }

  const submit = (line: string) => {
    append(`${session.shell.masked ? '' : line}\n`)
    histIndex.current = null
    draft.current = ''
    setLine('')
    session.shell.columns = cols.current
    void play(session.shell.submit(line))
  }

  const interrupt = () => {
    queue.current = []
    const j = job.current
    if (j) {
      append('^C\n')
      session.shell.interrupt()
      finish({ ...j, rest: [] })
      return
    }
    append(`${session.shell.masked ? '' : input}^C\n`)
    setLine('')
    void play(session.shell.interrupt())
  }

  const recall = (step: -1 | 1) => {
    const hist = session.shell.getHistory()
    if (!hist.length || (histIndex.current === null && step === 1)) return
    if (histIndex.current === null) {
      draft.current = input
      histIndex.current = hist.length
    }
    const i = Math.max(0, histIndex.current + step)
    if (i >= hist.length) {
      histIndex.current = null
      setLine(draft.current)
    } else {
      histIndex.current = i
      setLine(hist[i])
    }
  }

  const complete = () => {
    const kind = session.shell.inputKind
    if (kind === 'python') setLine(`${input.slice(0, cursor)}    ${input.slice(cursor)}`, cursor + 4)
    if (kind !== 'shell') return
    const c = session.shell.complete(input.slice(0, cursor))
    if (c.candidates.length) {
      const list = columns(
        c.candidates.map((n) => ({ plain: n, shown: n })),
        cols.current,
      )
      append(`${input}\n${list}${session.shell.prompt}`)
    }
    setLine(c.line + input.slice(cursor), c.line.length)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    setAsk(null)
    const key = e.key.toLowerCase()
    if (e.ctrlKey || e.metaKey) {
      if (key === 'c') {
        const sel = window.getSelection()
        if (sel && !sel.isCollapsed && sel.toString()) return // plain copy
        e.preventDefault()
        interrupt()
        return
      }
      if (running) return
      if (key === 'l') {
        e.preventDefault()
        session.output = session.shell.prompt
        rerender()
      } else if (key === 'd') {
        e.preventDefault()
        if (input === '') void play(session.shell.eof())
      } else if (key === 'u') {
        e.preventDefault()
        setLine(input.slice(cursor), 0)
      }
      return
    }
    if (e.key === 'Escape') {
      e.currentTarget.blur() // lets keyboard users Tab out of the terminal
      return
    }
    if (e.key === 'Shift' || e.key === 'Alt') return
    if (running) {
      e.preventDefault()
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      submit(input)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      complete()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      recall(e.key === 'ArrowUp' ? -1 : 1)
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text').replace(/\r/g, '')
    if (running) {
      e.preventDefault()
      return
    }
    if (!text.includes('\n')) return
    e.preventDefault()
    const lines = text.split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    const [first = '', ...rest] = lines
    queue.current.push(...rest)
    submit(input.slice(0, cursor) + first + input.slice(cursor))
  }

  const output = session.output
  const lines = useMemo(() => output.split('\n'), [output])
  const history = useMemo(
    () =>
      lines.slice(0, -1).map((l, i) => (
        <div key={i} className="min-h-[1.55em]">
          {renderAnsi(l, String(i))}
        </div>
      )),
    [lines],
  )

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [output, input])

  const masked = session.shell.masked
  return (
    <div
      ref={scrollRef}
      tabIndex={-1}
      className="selectable relative h-full overflow-y-auto overflow-x-hidden bg-chrome px-4 py-3 font-mono text-[13px] leading-[1.55] text-[#d7dce4] outline-none"
      onKeyDown={(e) => {
        // Typing after selecting text goes back to the prompt.
        if (e.target !== inputRef.current && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) focus()
      }}
      onMouseUp={(e) => {
        const sel = window.getSelection()
        const text = sel && !sel.isCollapsed && scrollRef.current?.contains(sel.anchorNode) ? sel.toString().trim() : ''
        if (text) setAsk({ x: Math.min(e.clientX + 8, window.innerWidth - 220), y: Math.min(e.clientY + 12, window.innerHeight - 48), text })
        else {
          setAsk(null)
          focus()
        }
      }}
    >
      <span ref={probeRef} aria-hidden="true" className="invisible absolute">
        0000000000
      </span>
      <div className="whitespace-pre-wrap break-all" role="log" aria-label="Terminal output">
        {history}
        <div className="relative min-h-[1.55em]">
          {renderAnsi(lines[lines.length - 1], 'cur')}
          {!running && (
            <>
              {!masked && input.slice(0, cursor)}
              <span className={focused ? 'bg-[#e6e9ef] text-chrome animate-blink' : 'outline outline-1 -outline-offset-1 outline-ink-mute'}>{masked ? ' ' : (input[cursor] ?? ' ')}</span>
              {!masked && input.slice(cursor + 1)}
            </>
          )}
          <input
            ref={inputRef}
            aria-label="Terminal input. Press Escape, then Tab, to leave the terminal."
            className="pointer-events-none absolute bottom-0 left-0 h-[1em] w-px opacity-0"
            value={input}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => {
              if (running) return
              setInput(e.target.value)
              setCursor(e.target.selectionStart ?? e.target.value.length)
            }}
            onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? input.length)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        </div>
      </div>
      {ask && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onMouseUp={(e) => e.stopPropagation()}
          onClick={() => {
            onAskTutor(stripAnsi(ask.text))
            setAsk(null)
            window.getSelection()?.removeAllRanges()
          }}
          style={{ left: ask.x, top: ask.y }}
          className="fixed z-50 flex items-center gap-1.5 rounded-md bg-tool-deep px-2.5 py-1.5 font-sans text-[13px] font-medium text-white shadow-lg shadow-black/50 animate-fade hover:bg-[#4b8ff8]"
        >
          <Bot size={15} /> Ask AI Tutor about this
        </button>
      )}
    </div>
  )
}
