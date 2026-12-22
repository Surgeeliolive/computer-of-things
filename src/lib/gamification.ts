// Pure, unit-tested rules for days, streaks, moves, discounts and ranks.
import {
  BONUS_DISCOUNTS,
  DAILY_MOVES,
  MAX_DISCOUNT_PERCENT,
  RANKS,
  STREAK_DISCOUNTS,
} from '../config/economy'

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

export function msUntilNextMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0)
  return next.getTime() - now.getTime()
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':')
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

export function movesRemaining(used: number, isPro: boolean): number {
  if (isPro) return Number.POSITIVE_INFINITY
  return Math.max(0, DAILY_MOVES - used)
}

export interface DiscountBadge {
  id: string
  label: string
  description: string
  percent: number
  unlocked: boolean
  /** 0..1 progress towards unlocking. */
  progress: number
}

export interface DiscountSummary {
  percent: number
  badges: DiscountBadge[]
  next: DiscountBadge | null
}

export function computeDiscount(input: { streak: number; xp: number; roomsCompleted: number }): DiscountSummary {
  const streakBadges: DiscountBadge[] = STREAK_DISCOUNTS.map((tier) => ({
    id: `streak-${tier.days}`,
    label: `${tier.percent}% off`,
    description: tier.label,
    percent: tier.percent,
    unlocked: input.streak >= tier.days,
    progress: Math.min(1, input.streak / tier.days),
  }))
  const bonusBadges: DiscountBadge[] = BONUS_DISCOUNTS.map((b) => {
    const value = b.metric === 'xp' ? input.xp : input.roomsCompleted
    return {
      id: b.id,
      label: `+${b.percent}% · ${b.label}`,
      description: b.description,
      percent: b.percent,
      unlocked: value >= b.threshold,
      progress: Math.min(1, value / b.threshold),
    }
  })

  // Only the best streak tier counts; bonus badges stack on top, capped.
  const bestStreak = streakBadges.filter((b) => b.unlocked).reduce((max, b) => Math.max(max, b.percent), 0)
  const bonus = bonusBadges.filter((b) => b.unlocked).reduce((sum, b) => sum + b.percent, 0)
  const percent = Math.min(MAX_DISCOUNT_PERCENT, bestStreak + bonus)
  const next = streakBadges.find((b) => !b.unlocked) ?? bonusBadges.find((b) => !b.unlocked) ?? null
  return { percent, badges: [...streakBadges, ...bonusBadges], next }
}

export function applyDiscount(price: number, percent: number): number {
  return Math.round(price * (100 - percent)) / 100
}

/** '$96' or '$86.40'. */
export function formatPrice(dollars: number): string {
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`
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
