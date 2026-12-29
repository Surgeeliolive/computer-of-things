import { describe, expect, it } from 'vitest'
import { addDays, applyActivity, effectiveStreak, rankFor, streakAtRisk } from './gamification'

describe('days', () => {
  it('adds calendar days across month ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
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

describe('ranks', () => {
  it('climbs the rank ladder', () => {
    expect(rankFor(0).name).toBe('Bit')
    expect(rankFor(800)).toMatchObject({ name: 'Byte', nextName: 'Word' })
    expect(rankFor(999_999).nextAt).toBeNull()
  })
})
