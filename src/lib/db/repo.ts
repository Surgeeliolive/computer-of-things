// All SQL lives here. Every function takes the driver so it works on desktop and in the browser.
import type { Pace, Tier, TrackId } from '../../types/content'
import type { MoveAction } from '../../config/economy'
import type { StreakState } from '../gamification'
import type { DbDriver, SqlValue } from './types'

export const USER_ID = 1

/* ------------------------------------------------------------------ */
/* Users & settings                                                    */
/* ------------------------------------------------------------------ */

export interface UserRow {
  id: number
  display_name: string
  active_track: TrackId | null
  pace: Pace
  tier: Tier
  license_key: string | null
  license_holder: string | null
  license_expires_at: string | null
  total_xp: number
  onboarded: number
  created_at: string
}

export async function getUser(db: DbDriver): Promise<UserRow> {
  const rows = await db.select<UserRow>('SELECT * FROM users WHERE id = ?', [USER_ID])
  if (rows[0]) return rows[0]
  await db.execute("INSERT OR IGNORE INTO users (id, display_name) VALUES (?, 'Student')", [USER_ID])
  return (await db.select<UserRow>('SELECT * FROM users WHERE id = ?', [USER_ID]))[0]
}

const USER_COLUMNS = [
  'display_name',
  'active_track',
  'pace',
  'tier',
  'license_key',
  'license_holder',
  'license_expires_at',
  'onboarded',
] as const
export type UserPatch = Partial<Pick<UserRow, (typeof USER_COLUMNS)[number]>>

export async function updateUser(db: DbDriver, patch: UserPatch): Promise<void> {
  const keys = USER_COLUMNS.filter((k) => k in patch)
  if (keys.length === 0) return
  const sets = keys.map((k) => `${k} = ?`).join(', ')
  const values = keys.map((k) => (patch[k] ?? null) as SqlValue)
  await db.execute(`UPDATE users SET ${sets}, updated_at = datetime('now') WHERE id = ?`, [...values, USER_ID])
}

export async function getSettings(db: DbDriver): Promise<Record<string, string>> {
  const rows = await db.select<{ key: string; value: string }>('SELECT key, value FROM settings')
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}

export async function setSetting(db: DbDriver, key: string, value: string): Promise<void> {
  await db.execute(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    [key, value],
  )
}

/* ------------------------------------------------------------------ */
/* Rooms catalogue (seeded from src/data/majors)                       */
/* ------------------------------------------------------------------ */

export interface RoomSeedRow {
  id: string
  track: TrackId | 'common'
  phase: number
  module_id: string
  title: string
  difficulty: string
  kind: string
  est_minutes: number
  xp_reward: number
  tier: Tier
  playable: number
  sort_order: number
}

/**
 * Brings the catalogue in line with this build, only when the curriculum fingerprint changes. Rooms the
 * build doesn't have are removed, unless the learner started them: that progress is waiting for a build
 * that includes the major again.
 */
export async function seedRooms(db: DbDriver, rows: RoomSeedRow[], fingerprint: string): Promise<boolean> {
  const current = await db.select<{ value: string }>("SELECT value FROM settings WHERE key = 'curriculum_fingerprint'")
  if (current[0]?.value === fingerprint) return false

  const columns = ['id', 'track', 'phase', 'module_id', 'title', 'difficulty', 'kind', 'est_minutes', 'xp_reward', 'tier', 'playable', 'sort_order'] as const
  const chunkSize = 40
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize)
    const placeholders = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ')
    const values = chunk.flatMap((r) => columns.map((c) => r[c] as SqlValue))
    await db.execute(
      `INSERT INTO rooms (${columns.join(', ')}) VALUES ${placeholders}
       ON CONFLICT(id) DO UPDATE SET
         track = excluded.track, phase = excluded.phase, module_id = excluded.module_id,
         title = excluded.title, difficulty = excluded.difficulty, kind = excluded.kind,
         est_minutes = excluded.est_minutes, xp_reward = excluded.xp_reward, tier = excluded.tier,
         playable = excluded.playable, sort_order = excluded.sort_order`,
      values,
    )
  }
  await db.execute(
    `DELETE FROM rooms WHERE id NOT IN (SELECT value FROM json_each(?))
       AND NOT EXISTS (SELECT 1 FROM room_progress p WHERE p.room_id = rooms.id)`,
    [JSON.stringify(rows.map((r) => r.id))],
  )
  await setSetting(db, 'curriculum_fingerprint', fingerprint)
  return true
}

/* ------------------------------------------------------------------ */
/* Daily moves                                                         */
/* ------------------------------------------------------------------ */

export async function getMovesUsed(db: DbDriver, day: string): Promise<number> {
  const rows = await db.select<{ moves_used: number }>(
    'SELECT moves_used FROM daily_moves WHERE user_id = ? AND day = ?',
    [USER_ID, day],
  )
  return Number(rows[0]?.moves_used ?? 0)
}

export async function hasMoveEvent(db: DbDriver, day: string, action: MoveAction, ref: string): Promise<boolean> {
  const rows = await db.select<{ n: number }>(
    'SELECT COUNT(*) AS n FROM move_events WHERE user_id = ? AND day = ? AND action = ? AND ref = ?',
    [USER_ID, day, action, ref],
  )
  return Number(rows[0]?.n ?? 0) > 0
}

/** Logs a move-costing action. `cost` is 0 for Pro learners (still logged for analytics). */
export async function recordMove(db: DbDriver, day: string, action: MoveAction, ref: string, cost: number): Promise<void> {
  await db.execute('INSERT INTO move_events (user_id, day, action, ref, cost) VALUES (?, ?, ?, ?, ?)', [USER_ID, day, action, ref, cost])
  if (cost > 0) {
    await db.execute(
      `INSERT INTO daily_moves (user_id, day, moves_used) VALUES (?, ?, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET moves_used = moves_used + excluded.moves_used, updated_at = datetime('now')`,
      [USER_ID, day, cost],
    )
  }
}

/* ------------------------------------------------------------------ */
/* XP, streaks & activity                                              */
/* ------------------------------------------------------------------ */

export async function addXp(db: DbDriver, day: string, amount: number): Promise<void> {
  if (amount <= 0) return
  await db.execute("UPDATE users SET total_xp = total_xp + ?, updated_at = datetime('now') WHERE id = ?", [amount, USER_ID])
  await db.execute(
    `INSERT INTO activity_days (user_id, day, xp_earned, actions) VALUES (?, ?, ?, 0)
     ON CONFLICT(user_id, day) DO UPDATE SET xp_earned = xp_earned + excluded.xp_earned`,
    [USER_ID, day, amount],
  )
}

export async function touchActivity(db: DbDriver, day: string): Promise<void> {
  await db.execute(
    `INSERT INTO activity_days (user_id, day, xp_earned, actions) VALUES (?, ?, 0, 1)
     ON CONFLICT(user_id, day) DO UPDATE SET actions = actions + 1`,
    [USER_ID, day],
  )
}

export interface ActivityRow {
  day: string
  xp_earned: number
  actions: number
}

export async function getActivity(db: DbDriver, sinceDay: string): Promise<ActivityRow[]> {
  return db.select<ActivityRow>(
    'SELECT day, xp_earned, actions FROM activity_days WHERE user_id = ? AND day >= ? ORDER BY day',
    [USER_ID, sinceDay],
  )
}

export async function getStreak(db: DbDriver): Promise<StreakState> {
  const rows = await db.select<{ current_streak: number; longest_streak: number; last_active_day: string | null }>(
    'SELECT current_streak, longest_streak, last_active_day FROM streaks WHERE user_id = ?',
    [USER_ID],
  )
  const r = rows[0]
  return { current: Number(r?.current_streak ?? 0), longest: Number(r?.longest_streak ?? 0), lastActiveDay: r?.last_active_day ?? null }
}

export async function saveStreak(db: DbDriver, s: StreakState): Promise<void> {
  await db.execute(
    `INSERT INTO streaks (user_id, current_streak, longest_streak, last_active_day) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET current_streak = excluded.current_streak,
       longest_streak = excluded.longest_streak, last_active_day = excluded.last_active_day`,
    [USER_ID, s.current, s.longest, s.lastActiveDay],
  )
}

/* ------------------------------------------------------------------ */
/* Room progress                                                       */
/* ------------------------------------------------------------------ */

export interface QuestionProgressRow {
  task_id: string
  question_id: string
  attempts: number
  hints_used: number
  solved: number
  xp_awarded: number
  /** What the learner typed when they got it right. */
  answer: string | null
}

export interface RoomProgressRow {
  room_id: string
  started_at: string
  completed_at: string | null
}

export interface RoomProgressSnapshot {
  questions: QuestionProgressRow[]
  unlocked: { task_id: string; method: 'auto' | 'move' }[]
  room: RoomProgressRow | null
}

export async function getRoomProgress(db: DbDriver, roomId: string): Promise<RoomProgressSnapshot> {
  const [questions, unlocked, room] = await Promise.all([
    db.select<QuestionProgressRow>(
      'SELECT task_id, question_id, attempts, hints_used, solved, xp_awarded, answer FROM progress WHERE user_id = ? AND room_id = ?',
      [USER_ID, roomId],
    ),
    db.select<{ task_id: string; method: 'auto' | 'move' }>(
      'SELECT task_id, method FROM task_unlocks WHERE user_id = ? AND room_id = ?',
      [USER_ID, roomId],
    ),
    db.select<RoomProgressRow>('SELECT room_id, started_at, completed_at FROM room_progress WHERE user_id = ? AND room_id = ?', [
      USER_ID,
      roomId,
    ]),
  ])
  return { questions, unlocked, room: room[0] ?? null }
}

export async function startRoom(db: DbDriver, roomId: string): Promise<void> {
  await db.execute('INSERT OR IGNORE INTO room_progress (user_id, room_id) VALUES (?, ?)', [USER_ID, roomId])
}

export async function completeRoom(db: DbDriver, roomId: string): Promise<boolean> {
  const res = await db.execute(
    "UPDATE room_progress SET completed_at = datetime('now') WHERE user_id = ? AND room_id = ? AND completed_at IS NULL",
    [USER_ID, roomId],
  )
  return res.rowsAffected > 0
}

export async function unlockTask(db: DbDriver, roomId: string, taskId: string, method: 'auto' | 'move'): Promise<void> {
  await db.execute('INSERT OR IGNORE INTO task_unlocks (user_id, room_id, task_id, method) VALUES (?, ?, ?, ?)', [
    USER_ID,
    roomId,
    taskId,
    method,
  ])
}

export async function recordAttempt(db: DbDriver, roomId: string, taskId: string, questionId: string): Promise<void> {
  await db.execute(
    `INSERT INTO progress (user_id, room_id, task_id, question_id, attempts) VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(user_id, room_id, question_id) DO UPDATE SET attempts = attempts + 1`,
    [USER_ID, roomId, taskId, questionId],
  )
}

/** Marks a question solved once; returns false if it was already solved (no double XP). */
export async function markSolved(
  db: DbDriver,
  roomId: string,
  taskId: string,
  questionId: string,
  xp: number,
  answer: string | null = null,
): Promise<boolean> {
  await db.execute(
    `INSERT INTO progress (user_id, room_id, task_id, question_id, attempts) VALUES (?, ?, ?, ?, 0)
     ON CONFLICT(user_id, room_id, question_id) DO NOTHING`,
    [USER_ID, roomId, taskId, questionId],
  )
  const res = await db.execute(
    `UPDATE progress SET solved = 1, xp_awarded = ?, answer = ?, solved_at = datetime('now')
     WHERE user_id = ? AND room_id = ? AND question_id = ? AND solved = 0`,
    [xp, answer, USER_ID, roomId, questionId],
  )
  return res.rowsAffected > 0
}

export async function recordHint(db: DbDriver, roomId: string, taskId: string, questionId: string, hintsUsed: number): Promise<void> {
  await db.execute(
    `INSERT INTO progress (user_id, room_id, task_id, question_id, hints_used) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, room_id, question_id) DO UPDATE SET hints_used = MAX(hints_used, excluded.hints_used)`,
    [USER_ID, roomId, taskId, questionId, hintsUsed],
  )
}

export async function listRoomProgress(db: DbDriver): Promise<RoomProgressRow[]> {
  return db.select<RoomProgressRow>('SELECT room_id, started_at, completed_at FROM room_progress WHERE user_id = ?', [USER_ID])
}

export async function countSolvedByRoom(db: DbDriver): Promise<Record<string, number>> {
  const rows = await db.select<{ room_id: string; n: number }>(
    'SELECT room_id, COUNT(*) AS n FROM progress WHERE user_id = ? AND solved = 1 GROUP BY room_id',
    [USER_ID],
  )
  return Object.fromEntries(rows.map((r) => [r.room_id, Number(r.n)]))
}

/* ------------------------------------------------------------------ */
/* Major Matcher                                                       */
/* ------------------------------------------------------------------ */

export interface MatcherResultRow {
  id: number
  recommended: TrackId
  scores_json: string
  answers_json: string
  taken_at: string
}

export async function saveMatcherResult(db: DbDriver, recommended: TrackId, scores: unknown, answers: unknown): Promise<void> {
  await db.execute('INSERT INTO matcher_results (user_id, recommended, scores_json, answers_json) VALUES (?, ?, ?, ?)', [
    USER_ID,
    recommended,
    JSON.stringify(scores),
    JSON.stringify(answers),
  ])
}

export async function getLatestMatcherResult(db: DbDriver): Promise<MatcherResultRow | null> {
  const rows = await db.select<MatcherResultRow>(
    'SELECT id, recommended, scores_json, answers_json, taken_at FROM matcher_results WHERE user_id = ? ORDER BY id DESC LIMIT 1',
    [USER_ID],
  )
  return rows[0] ?? null
}

/* ------------------------------------------------------------------ */
/* AI tutor usage                                                      */
/* ------------------------------------------------------------------ */

export async function getAiUsage(db: DbDriver, day: string): Promise<number> {
  const rows = await db.select<{ messages: number }>('SELECT messages FROM ai_usage WHERE user_id = ? AND day = ?', [USER_ID, day])
  return Number(rows[0]?.messages ?? 0)
}

export async function incrementAiUsage(db: DbDriver, day: string): Promise<void> {
  await db.execute(
    `INSERT INTO ai_usage (user_id, day, messages) VALUES (?, ?, 1)
     ON CONFLICT(user_id, day) DO UPDATE SET messages = messages + 1`,
    [USER_ID, day],
  )
}

/* ------------------------------------------------------------------ */
/* Danger zone                                                         */
/* ------------------------------------------------------------------ */

/**
 * Wipes learning progress but keeps the profile name, license and AI settings. What was used up
 * today stays counted, or resetting would be a way to get more daily moves.
 */
export async function resetProgress(db: DbDriver, today: string): Promise<void> {
  for (const table of ['progress', 'task_unlocks', 'room_progress', 'activity_days', 'matcher_results']) {
    await db.execute(`DELETE FROM ${table} WHERE user_id = ?`, [USER_ID])
  }
  for (const table of ['daily_moves', 'move_events', 'ai_usage']) {
    await db.execute(`DELETE FROM ${table} WHERE user_id = ? AND day <> ?`, [USER_ID, today])
  }
  await db.execute('UPDATE streaks SET current_streak = 0, longest_streak = 0, last_active_day = NULL WHERE user_id = ?', [USER_ID])
  await db.execute("UPDATE users SET total_xp = 0, active_track = NULL, onboarded = 0, updated_at = datetime('now') WHERE id = ?", [USER_ID])
}
