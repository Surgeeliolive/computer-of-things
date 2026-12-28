// Every gamification knob lives here, so the rules can be tuned without touching UI code.

/** Prefix of capture-the-flag answers. Change it (and the room content) to rebrand flags. */
export const FLAG_PREFIX = 'THM'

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
