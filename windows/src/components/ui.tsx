// Small shared building blocks: buttons, badges, progress, modal, inline rich text.
import { X } from 'lucide-react'
import { useEffect, useRef, type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { isWebLink, openExternal } from '../lib/platform'
import type { Difficulty } from '../types/content'

type Variant = 'go' | 'tool' | 'ghost' | 'quiet' | 'danger'
type Size = 'sm' | 'md' | 'lg'

const VARIANTS: Record<Variant, string> = {
  go: 'bg-go text-chrome font-medium hover:bg-[#5ce6ca] active:bg-go-deep disabled:bg-go/40 disabled:text-chrome/70',
  tool: 'bg-tool-deep text-white font-medium hover:bg-[#5b41cc] active:bg-[#4c35b0] disabled:bg-tool-deep/40',
  ghost: 'border border-line-strong text-ink hover:bg-raised hover:border-ink-mute disabled:opacity-50',
  quiet: 'text-ink-dim hover:text-ink hover:bg-raised disabled:opacity-50',
  danger: 'border border-danger/60 text-[#ffb3b3] hover:bg-danger/15 disabled:opacity-50',
}

const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-md',
  md: 'h-9 px-4 text-sm gap-2 rounded-md',
  lg: 'h-11 px-5 text-[15px] gap-2 rounded-lg',
}

export function Button({
  variant = 'ghost',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      type="button"
      className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-colors ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

export const DIFFICULTY_STYLE: Record<Difficulty, string> = {
  Easy: 'text-easy bg-easy/12 ring-easy/35',
  Medium: 'text-medium bg-medium/12 ring-medium/35',
  Hard: 'text-hard bg-hard/12 ring-hard/35',
  Insane: 'text-insane bg-insane/12 ring-insane/35',
}

export function DifficultyBadge({ difficulty, className = '' }: { difficulty: Difficulty; className?: string }) {
  return (
    <span className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium ring-1 ring-inset ${DIFFICULTY_STYLE[difficulty]} ${className}`}>
      {difficulty}
    </span>
  )
}

export function Chip({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex h-6 items-center gap-1 rounded-full bg-raised px-2.5 text-xs text-ink-dim ${className}`}>{children}</span>
}

export function ProgressBar({ value, className = '', tone = 'go', label }: { value: number; className?: string; tone?: 'go' | 'tool'; label?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100)
  return (
    <div
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={`h-1.5 overflow-hidden rounded-full bg-line ${className}`}
    >
      <div className={`h-full rounded-full transition-[width] duration-500 ${tone === 'go' ? 'bg-go' : 'bg-tool'}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

/** Closes popovers on outside click and Escape. */
export function useDismiss(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])
  return ref
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 'max-w-lg',
  labelledBy,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  children: ReactNode
  width?: string
  labelledBy?: string
}) {
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open) return
    const before = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      const box = panel.current
      if (e.key === 'Escape') close.current()
      if (e.key !== 'Tab' || !box) return
      // Keep the Tab key inside the dialog.
      const stops = [...box.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, textarea, a[href]')]
      const edge = e.shiftKey ? stops[0] : stops[stops.length - 1]
      const at = document.activeElement
      if (at === edge || at === box || !box.contains(at)) {
        e.preventDefault()
        ;(e.shiftKey ? stops[stops.length - 1] : stops[0])?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    // The dialog itself takes focus, not its first button: the Enter press that opened it could
    // still be on its way, and would press that button.
    ;(panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current)?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      before?.focus()
    }
  }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#08060f]/70 p-6 backdrop-blur-[2px] animate-fade" onMouseDown={onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`relative max-h-full w-full overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 outline-none ${width}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button type="button" aria-label="Close" onClick={onClose} className="absolute right-3 top-3 rounded-md p-1.5 text-ink-mute hover:bg-raised hover:text-ink">
          <X size={18} />
        </button>
        {title && (
          <h2 id={labelledBy} className="px-6 pt-6 pr-12 text-xl font-medium">
            {title}
          </h2>
        )}
        {children}
      </div>
    </div>
  )
}

/**
 * Inline markdown used across room content: **bold**, *italic*, `code`, [text](url) and COT{flags}.
 * Links open in the system browser.
 */
export function Rich({ text, className }: { text: string; className?: string }) {
  const nodes: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|\*[^*\s][^*]*\*)/g
  let last = 0
  let i = 0
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0
    if (idx > last) nodes.push(text.slice(last, idx))
    const tok = m[0]
    if (tok.startsWith('**')) nodes.push(<strong key={i++} className="font-medium text-white">{tok.slice(2, -2)}</strong>)
    else if (tok.startsWith('`')) nodes.push(<code key={i++} className="inline-code">{tok.slice(1, -1)}</code>)
    else if (tok.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok)
      if (lm && !isWebLink(lm[2])) nodes.push(lm[1])
      else if (lm) {
        nodes.push(
          <a
            key={i++}
            href={lm[2]}
            className="link"
            title={lm[2]}
            onClick={(e) => {
              e.preventDefault()
              void openExternal(lm[2])
            }}
          >
            {lm[1]}
          </a>,
        )
      }
    } else nodes.push(<em key={i++}>{tok.slice(1, -1)}</em>)
    last = idx + tok.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return <span className={className}>{nodes}</span>
}

/** Arrow keys move between the choices of a group. Space or Enter picks one, as on every button. */
export function moveWithArrows(e: ReactKeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
  const choices = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]:not(:disabled), [role=tab]')]
  const at = choices.indexOf(document.activeElement as HTMLElement)
  if (!step || at < 0) return
  e.preventDefault()
  choices[(at + step + choices.length) % choices.length].focus()
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line-strong bg-chrome px-1.5 py-0.5 font-mono text-[11px] text-ink-dim">{children}</kbd>
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <h2 className="text-lg font-medium text-ink">{children}</h2>
      {action}
    </div>
  )
}
