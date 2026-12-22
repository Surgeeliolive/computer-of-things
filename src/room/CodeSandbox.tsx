// A small Python editor. Programs run in the in-app interpreter against the lab's own files.
import { Bot, LoaderCircle, Play, RotateCcw, Save, Square } from 'lucide-react'
import { useEffect, useMemo, useReducer, useRef, type KeyboardEvent } from 'react'
import { useApp } from '../app/context'
import { Button, Kbd } from '../components/ui'
import { InteractiveScript, type ScriptStatus } from '../lib/python'
import { highlightPython } from './highlight'
import { STARTER_CODE, type LabSession } from './labSession'
import { withFlags } from './TerminalView'

const FILE = 'solve.py'

/** Inserts text the way typing would, so Ctrl+Z still works. */
function insert(el: HTMLTextAreaElement, text: string) {
  el.focus()
  if (!document.execCommand('insertText', false, text)) {
    el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
}

export function CodeSandbox({ session, visible, onAskTutor }: { session: LabSession; visible: boolean; onAskTutor: (text: string) => void }) {
  const app = useApp()
  const [, rerender] = useReducer((x: number) => x + 1, 0)
  const editor = useRef<HTMLTextAreaElement>(null)
  const stdin = useRef<HTMLInputElement>(null)
  const outputBox = useRef<HTMLDivElement>(null)
  const script = useRef<InteractiveScript | null>(null)
  const started = useRef(0)

  const { code, codeRun: run } = session
  const waiting = run !== null && run.exitCode === null
  const lines = code.split('\n').length
  const colored = useMemo(() => highlightPython(code), [code])

  useEffect(() => {
    if (visible) (waiting ? stdin.current : editor.current)?.focus({ preventScroll: true })
  }, [visible, waiting])
  // A program that was waiting for input when the panel closed can't be resumed; stop it cleanly.
  useEffect(() => {
    if (session.codeRun?.exitCode === null && !script.current) {
      session.codeRun = null
      rerender()
    }
  }, [session])
  useEffect(() => {
    const el = outputBox.current
    if (el) el.scrollTop = el.scrollHeight
  }, [run?.text])

  const print = (text: string) => {
    if (session.codeRun) session.codeRun = { ...session.codeRun, text: session.codeRun.text + text }
  }
  const settle = (status: ScriptStatus) => {
    if (!session.codeRun) return
    const done = status.state === 'done'
    if (done) script.current = null
    session.codeRun = { ...session.codeRun, exitCode: done ? status.exitCode : null, ms: performance.now() - started.current }
    rerender()
  }

  const start = () => {
    started.current = performance.now()
    session.codeRun = { text: '', exitCode: null, ms: 0 }
    const s = new InteractiveScript(session.code, session.shell.createPyHost(print, [FILE]), { filename: FILE })
    script.current = s
    settle(s.start())
  }
  const provide = (line: string) => {
    if (!script.current) return
    print(`${line}\n`)
    started.current = performance.now()
    settle(script.current.provide(line))
  }
  const stop = () => {
    if (script.current) settle(script.current.interrupt())
  }
  const save = () => {
    const path = session.shell.saveToHome(FILE, session.code)
    app.toast(`Saved to ${path} in the lab. In the terminal, run: python3 ${path}`, 'success')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      start()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      save()
    } else if (e.key === 'Escape') {
      el.blur()
    } else if (e.key === 'Tab') {
      e.preventDefault()
      const from = el.value.lastIndexOf('\n', el.selectionStart - 1) + 1
      const block = el.value.slice(from, el.selectionEnd)
      if (e.shiftKey || block.includes('\n')) {
        const next = block
          .split('\n')
          .map((l) => (e.shiftKey ? l.replace(/^ {1,4}/, '') : `    ${l}`))
          .join('\n')
        const end = el.selectionEnd
        el.setSelectionRange(from, end)
        insert(el, next)
        if (block.includes('\n')) el.setSelectionRange(from, from + next.length)
      } else insert(el, ' '.repeat(4 - ((el.selectionStart - from) % 4)))
    } else if (e.key === 'Enter') {
      const line = el.value.slice(el.value.lastIndexOf('\n', el.selectionStart - 1) + 1, el.selectionStart)
      const indent = /^ */.exec(line)![0] + (/:\s*(#.*)?$/.test(line) ? '    ' : '')
      if (indent) {
        e.preventDefault()
        insert(el, `\n${indent}`)
      }
    }
  }

  const status = !run ? null : waiting ? 'Waiting for your input' : run.exitCode === 0 ? `Finished in ${Math.max(1, Math.round(run.ms))} ms` : 'Stopped with an error'
  const editorText = 'font-mono text-[13px] leading-[1.65] whitespace-pre'

  return (
    <div className="flex h-full flex-col bg-chrome">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="font-mono text-[13px] text-ink-dim">{FILE}</span>
        <span className="flex-1" />
        <Button
          variant="quiet"
          size="sm"
          disabled={code === STARTER_CODE}
          onClick={() => {
            const el = editor.current
            if (!el) return
            el.focus()
            el.select()
            insert(el, STARTER_CODE)
          }}
        >
          <RotateCcw size={14} /> Example
        </Button>
        <Button variant="ghost" size="sm" onClick={save}>
          <Save size={14} /> Save to lab
        </Button>
        {waiting ? (
          <Button variant="danger" size="sm" onClick={stop}>
            <Square size={12} /> Stop
          </Button>
        ) : (
          <Button variant="go" size="sm" onClick={start} title="Ctrl+Enter">
            <Play size={14} /> Run
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="flex min-h-full w-max min-w-full">
          <div aria-hidden="true" className={`sticky left-0 z-10 select-none bg-chrome py-3 pl-3 pr-3 text-right text-ink-mute/70 ${editorText}`}>
            {Array.from({ length: lines }, (_, i) => `${i + 1}\n`).join('')}
          </div>
          <div className="relative flex-1">
            <pre aria-hidden="true" className={`pointer-events-none min-h-full py-3 pr-6 text-[#d7dce4] ${editorText}`}>
              {colored}
              {'\n'}
            </pre>
            <textarea
              ref={editor}
              value={code}
              aria-label="Python code. Press Escape, then Tab, to leave the editor."
              onChange={(e) => {
                session.code = e.target.value
                rerender()
              }}
              onKeyDown={onKeyDown}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              wrap="off"
              className={`absolute inset-0 h-full w-full resize-none overflow-hidden border-0 bg-transparent py-3 pr-6 text-transparent caret-ink outline-none ${editorText}`}
            />
          </div>
        </div>
      </div>

      <div className="flex h-[42%] min-h-36 shrink-0 flex-col border-t border-line">
        <div className="flex h-9 shrink-0 items-center gap-3 px-4 text-[13px]">
          <span className="font-medium">Output</span>
          {status && (
            <span className={`flex items-center gap-1.5 ${waiting ? 'text-tool' : run!.exitCode === 0 ? 'text-ink-mute' : 'text-[#fca5a5]'}`}>
              {waiting && <LoaderCircle size={13} className="animate-spin" />}
              {status}
            </span>
          )}
          <span className="flex-1" />
          {run && run.exitCode !== null && run.exitCode !== 0 && (
            <button type="button" onClick={() => onAskTutor(run.text.slice(-1500))} className="flex items-center gap-1.5 text-tool hover:underline">
              <Bot size={14} /> Explain this error
            </button>
          )}
        </div>
        <div ref={outputBox} className="selectable min-h-0 flex-1 overflow-auto px-4 pb-3 font-mono text-[13px] leading-[1.55] text-[#d7dce4]">
          {!run ? (
            <p className="font-sans text-sm text-ink-mute">
              Press Run or <Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd>. What your program prints shows up here.
            </p>
          ) : (
            <div className="whitespace-pre-wrap break-words">
              {withFlags(run.text, 'out')}
              {waiting && (
                <input
                  ref={stdin}
                  aria-label="Input for your program"
                  autoComplete="off"
                  spellCheck={false}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault() // the editor gets focus next, and would type this Enter
                      const line = e.currentTarget.value
                      e.currentTarget.value = ''
                      provide(line)
                    } else if (e.ctrlKey && e.key.toLowerCase() === 'c' && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
                      e.preventDefault()
                      stop()
                    }
                  }}
                  className="w-56 border-b border-tool bg-transparent font-mono text-ink caret-ink outline-none"
                />
              )}
              {!waiting && !run.text && <span className="font-sans text-sm text-ink-mute">Your program ran without printing anything.</span>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
