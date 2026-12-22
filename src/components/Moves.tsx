// The daily-moves "bits" and the countdown to the learner's next midnight.
import { useEffect, useState } from 'react'
import { DAILY_MOVES } from '../config/economy'
import { formatCountdown, msUntilNextMidnight } from '../lib/gamification'

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(t)
  }, [intervalMs])
  return now
}

/** Ticks on its own, so the page around it doesn't re-render every second. */
export function Countdown({ className = '' }: { className?: string }) {
  const now = useNow(1000)
  return <span className={`font-mono tabular-nums ${className}`}>{formatCountdown(msUntilNextMidnight(new Date(now)))}</span>
}

/** "5 h 12 min" until the refill, for sentences. */
export function RefillTime() {
  const now = useNow(10_000)
  const mins = Math.ceil(msUntilNextMidnight(new Date(now)) / 60_000)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return <>{h ? `${h} h ${m} min` : `${m} min`}</>
}

/** Five "bits": one lit LED for each move left today. */
export function MoveBits({ left, size = 'sm' }: { left: number; size?: 'sm' | 'lg' }) {
  const dims = size === 'sm' ? 'h-3 w-[7px] rounded-[2px]' : 'h-7 w-4 rounded-[4px]'
  return (
    <span className={`flex ${size === 'sm' ? 'gap-[3px]' : 'gap-1.5'}`} aria-hidden="true">
      {Array.from({ length: DAILY_MOVES }, (_, i) => (
        <span
          key={i}
          className={`${dims} transition-colors duration-300 ${i < left ? 'bg-go shadow-[0_0_8px_rgba(136,204,20,0.55)]' : 'bg-line-strong/70'}`}
        />
      ))}
    </span>
  )
}
