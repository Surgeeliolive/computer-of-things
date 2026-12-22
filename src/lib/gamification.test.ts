import { describe, expect, it } from 'vitest'
import { addDays, applyActivity, applyDiscount, computeDiscount, effectiveStreak, formatCountdown, formatPrice, movesRemaining, msUntilNextMidnight, rankFor, streakAtRisk } from './gamification'

describe('days and countdowns', () => {
  it('adds calendar days across month ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('counts down to local midnight', () => {
    expect(msUntilNextMidnight(new Date(2026, 11, 21, 23, 59, 0))).toBe(60_000)
    expect(formatCountdown(3_723_000)).toBe('01:02:03')
  })
})

describe('streaks', () => {
  it('grows on consecutive days and resets after a gap', () => {
    let s = { current: 0, longest: 0, lastActiveDay: null as string | null }
    s = applyActivity(s, '2026-12-19')
    s = applyActivity(s, '2026-12-20')
    s = applyActivity(s, '2026-12-20')
    expect(s.current).toBe(2)
    s = applyActivity(s, '2026-12-23')
    expect(s).toEqual({ current: 1, longest: 2, lastActiveDay: '2026-12-23' })
  })

  it('survives until the end of the next day', () => {
    const s = { current: 6, longest: 6, lastActiveDay: '2026-12-20' }
    expect(effectiveStreak(s, '2026-12-21')).toBe(6)
    expect(streakAtRisk(s, '2026-12-21')).toBe(true)
    expect(effectiveStreak(s, '2026-12-22')).toBe(0)
  })
})

describe('moves, discounts and ranks', () => {
  it('limits free learners to five moves a day', () => {
    expect(movesRemaining(0, false)).toBe(5)
    expect(movesRemaining(7, false)).toBe(0)
    expect(movesRemaining(7, true)).toBe(Infinity)
  })

  it('applies the best streak tier plus bonus badges', () => {
    expect(computeDiscount({ streak: 6, xp: 0, roomsCompleted: 0 }).percent).toBe(0)
    expect(computeDiscount({ streak: 7, xp: 0, roomsCompleted: 0 }).percent).toBe(10)
    expect(computeDiscount({ streak: 14, xp: 0, roomsCompleted: 0 }).percent).toBe(20)
    expect(computeDiscount({ streak: 30, xp: 0, roomsCompleted: 0 }).percent).toBe(35)
    expect(computeDiscount({ streak: 30, xp: 5000, roomsCompleted: 12 }).percent).toBe(45)
    expect(computeDiscount({ streak: 3, xp: 0, roomsCompleted: 0 }).next?.description).toBe('7-day streak')
    expect(applyDiscount(96, 35)).toBe(62.4)
  })

  it('writes prices the way a shop does', () => {
    expect(formatPrice(96)).toBe('$96')
    expect(formatPrice(applyDiscount(96, 10))).toBe('$86.40')
    expect(formatPrice(applyDiscount(12, 35))).toBe('$7.80')
  })

  it('climbs the rank ladder', () => {
    expect(rankFor(0).name).toBe('Bit')
    expect(rankFor(800)).toMatchObject({ name: 'Byte', nextName: 'Word' })
    expect(rankFor(999_999).nextAt).toBeNull()
  })
})
