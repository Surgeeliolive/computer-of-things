// The room title written the way the machine stores it: one column per letter, eight bits tall.
// Progress decodes it from left to right, so finishing the room spells out its name.
import { useEffect, useRef } from 'react'

export function BitBanner({ text, progress }: { text: string; progress: number }) {
  const letters = [...text]
  const lit = progress >= 1 ? letters.length : Math.floor(progress * letters.length)
  // Newly decoded columns light up one after another; columns lit earlier don't move.
  const before = useRef(lit)
  const from = before.current
  useEffect(() => {
    before.current = lit
  }, [lit])

  return (
    <div aria-hidden="true" className="grid gap-x-[3px] @2xl:gap-x-1" style={{ gridTemplateColumns: `repeat(${letters.length}, minmax(0, 1fr))` }}>
      {letters.map((letter, i) => {
        const on = i < lit
        const delay = on && i >= from ? (i - from) * 90 : 0
        return (
          <div key={i} className="flex flex-col gap-[3px] @2xl:gap-1">
            {[...letter.charCodeAt(0).toString(2).padStart(8, '0')].map((bit, row) => (
              <span
                key={row}
                className={`h-1.5 rounded-[2px] transition-colors duration-300 @2xl:h-2 ${
                  bit === '1' ? (on ? 'bg-go' : 'bg-line-strong') : on ? 'bg-go/15' : 'bg-panel'
                }`}
                style={{ transitionDelay: `${delay + row * 25}ms` }}
              />
            ))}
            <span
              className={`mt-0.5 h-5 text-center font-mono text-[11px] font-semibold leading-5 text-go transition-opacity duration-300 @2xl:text-sm ${on ? 'opacity-100' : 'opacity-0'}`}
              style={{ transitionDelay: `${delay + 200}ms` }}
            >
              {letter}
            </span>
          </div>
        )
      })}
    </div>
  )
}
