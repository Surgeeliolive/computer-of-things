// The draggable divider between the tasks and the lab. Arrow keys work too.
import { useRef, useState, type RefObject } from 'react'

const KEY = 'cot.split'
export const SPLIT_MIN = 30
export const SPLIT_MAX = 70

const clamp = (n: number) => Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, n))

export function savedSplit(): number {
  const n = Number(window.localStorage.getItem(KEY))
  return n ? clamp(n) : 50
}

export function SplitHandle({ container, value, onChange }: { container: RefObject<HTMLDivElement | null>; value: number; onChange: (percent: number) => void }) {
  const [dragging, setDragging] = useState(false)
  const latest = useRef(value)
  const set = (n: number) => {
    latest.current = clamp(n)
    onChange(latest.current)
  }
  const save = () => window.localStorage.setItem(KEY, String(Math.round(latest.current * 10) / 10))
  const stop = () => {
    setDragging(false)
    save()
  }
  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the tasks and the lab"
        aria-valuenow={Math.round(value)}
        aria-valuemin={SPLIT_MIN}
        aria-valuemax={SPLIT_MAX}
        tabIndex={0}
        title="Drag to resize. Double-click to even it out."
        className="group relative z-10 w-1.5 shrink-0 cursor-col-resize touch-none bg-line outline-none"
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(true)
        }}
        onPointerMove={(e) => {
          const box = container.current?.getBoundingClientRect()
          if (dragging && box) set(((e.clientX - box.left) / box.width) * 100)
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onDoubleClick={() => {
          set(50)
          save()
        }}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0
          if (!step) return
          e.preventDefault()
          set(latest.current + step)
          save()
        }}
      >
        <span className={`absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition-colors group-hover:bg-tool group-focus-visible:bg-tool ${dragging ? 'bg-tool' : ''}`} />
      </div>
      {/* Keeps video frames and text selection out of the way while dragging. */}
      {dragging && <div className="fixed inset-0 z-[5] cursor-col-resize" />}
    </>
  )
}
