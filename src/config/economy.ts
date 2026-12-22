// Every monetization and gamification knob lives here, so the business rules can be
// tuned without touching UI code.

/** Prefix of capture-the-flag answers. Change it (and the room content) to rebrand flags. */
export const FLAG_PREFIX = 'THM'

/** Free tier: moves per local day. The counter resets at the learner's midnight. */
export const DAILY_MOVES = 5

export type MoveAction = 'submit_answer' | 'unlock_task' | 'launch_lab'

/** What each action costs on the Free tier. Pro Mentor never spends moves. */
export const MOVE_COSTS: Record<MoveAction, number> = {
  submit_answer: 1, // every answer submission (format typos are caught for free first)
  unlock_task: 1, // skipping ahead to a task before the previous one is finished
  launch_lab: 1, // opening a room's lab environment, charged once per room per day
}

/** Free learners get a taste of the LLM tutor; Pro Mentor is unlimited. */
export const FREE_AI_MESSAGES_PER_DAY = 3

export const PRO_PRICE = {
  currency: 'USD',
  monthly: 12,
  yearly: 96,
} as const

/** "Discount if you play a lot": the best streak tier applies, plus bonus badges. */
export const STREAK_DISCOUNTS = [
  { days: 7, percent: 10, label: '7-day streak' },
  { days: 14, percent: 20, label: '14-day streak' },
  { days: 30, percent: 35, label: '30-day streak' },
] as const

export const BONUS_DISCOUNTS = [
  { id: 'xp', label: 'XP Grinder', description: 'Earn 2,500 XP', metric: 'xp', threshold: 2500, percent: 5 },
  { id: 'rooms', label: 'Room Raider', description: 'Complete 10 rooms', metric: 'rooms', threshold: 10, percent: 5 },
] as const

export const MAX_DISCOUNT_PERCENT = 45

/**
 * Checkout page for Pro Mentor. Leave empty until you connect a store
 * (Lemon Squeezy, Paddle, Stripe Checkout...). The upgrade modal shows a notice instead.
 */
export const STORE_URL = ''

/** Default XP and duration for curriculum rooms that don't override them. */
export const ROOM_DEFAULTS = {
  Easy: { xp: 60, minutes: 40 },
  Medium: { xp: 120, minutes: 75 },
  Hard: { xp: 250, minutes: 120 },
  Insane: { xp: 600, minutes: 240 },
} as const

export const KIND_XP_MULTIPLIER = { walkthrough: 1, challenge: 1.5, capstone: 2 } as const

/** Rank ladder shown on the profile chip. */
export const RANKS = [
  { xp: 0, name: 'Bit' },
  { xp: 250, name: 'Nibble' },
  { xp: 750, name: 'Byte' },
  { xp: 1500, name: 'Word' },
  { xp: 3000, name: 'Kernel' },
  { xp: 6000, name: 'Root' },
  { xp: 12000, name: 'Zero-Day' },
  { xp: 25000, name: 'Architect' },
] as const
