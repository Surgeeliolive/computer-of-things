// Pure, unit-tested rules for days, streaks and ranks.
import { RANKS } from '../config/economy'

/** The learner's local calendar date as YYYY-MM-DD. */
export function localDay(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Adds whole calendar days to a YYYY-MM-DD string (DST-safe: works at local noon). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d, 12, 0, 0)
  date.setDate(date.getDate() + n)
  return localDay(date)
}

export interface StreakState {
  current: number
  longest: number
  lastActiveDay: string | null
}

/** Applies one day of activity. Idempotent within a day. */
export function applyActivity(state: StreakState, today: string): StreakState {
  if (state.lastActiveDay === today) return state
  const continued = state.lastActiveDay !== null && addDays(state.lastActiveDay, 1) === today
  const current = continued ? state.current + 1 : 1
  return { current, longest: Math.max(state.longest, current), lastActiveDay: today }
}

/** The streak to display today: it survives until the end of the day after the last activity. */
export function effectiveStreak(state: StreakState, today: string): number {
  if (!state.lastActiveDay) return 0
  if (state.lastActiveDay === today || addDays(state.lastActiveDay, 1) === today) return state.current
  return 0
}

/** True when today's activity is still needed to keep the streak alive. */
export function streakAtRisk(state: StreakState, today: string): boolean {
  return state.lastActiveDay !== today && effectiveStreak(state, today) > 0
}

export interface RankInfo {
  name: string
  index: number
  floor: number
  nextName: string | null
  nextAt: number | null
  progress: number
}

export function rankFor(xp: number): RankInfo {
  let index = 0
  for (let i = 0; i < RANKS.length; i++) if (xp >= RANKS[i].xp) index = i
  const current = RANKS[index]
  const next = RANKS[index + 1] ?? null
  const progress = next ? (xp - current.xp) / (next.xp - current.xp) : 1
  return {
    name: current.name,
    index,
    floor: current.xp,
    nextName: next?.name ?? null,
    nextAt: next?.xp ?? null,
    progress: Math.max(0, Math.min(1, progress)),
  }
}
