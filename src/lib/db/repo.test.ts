// The real queries against the real schema: SQLite (sql.js) in memory, set up from the desktop app's migration file.
import initSqlJs from 'sql.js'
import { beforeEach, describe, expect, it } from 'vitest'
import schemaSql from '../../../src-tauri/migrations/0001_init.sql?raw'
import { buildRoomSeed } from '../../data/curriculum'
import * as repo from './repo'
import type { DbDriver, SqlValue } from './types'

const TODAY = '2026-12-22'
const YESTERDAY = '2026-12-21'
const ROOM = 'room-01'

async function memoryDb(): Promise<DbDriver> {
  const SQL = await initSqlJs()
  const raw = new SQL.Database()
  raw.exec('PRAGMA foreign_keys = ON') // as on the desktop
  raw.exec(schemaSql)
  return {
    kind: 'browser',
    async select<T>(sql: string, params: SqlValue[] = []) {
      const stmt = raw.prepare(sql)
      stmt.bind(params)
      const rows: T[] = []
      while (stmt.step()) rows.push(stmt.getAsObject() as T)
      stmt.free()
      return rows
    },
    async execute(sql: string, params: SqlValue[] = []) {
      raw.run(sql, params)
      return { rowsAffected: raw.getRowsModified() }
    },
  }
}

let db: DbDriver
beforeEach(async () => {
  db = await memoryDb()
  const { rows, fingerprint } = buildRoomSeed()
  await repo.seedRooms(db, rows, fingerprint)
})

describe('daily moves', () => {
  it('counts per day, so a new day starts at zero', async () => {
    await repo.recordMove(db, YESTERDAY, 'submit_answer', 'a', 1)
    await repo.recordMove(db, YESTERDAY, 'unlock_task', 'b', 1)
    expect(await repo.getMovesUsed(db, YESTERDAY)).toBe(2)
    expect(await repo.getMovesUsed(db, TODAY)).toBe(0)
  })

  it('remembers a lab launch for the day, even a free one on Pro', async () => {
    await repo.recordMove(db, TODAY, 'launch_lab', ROOM, 0)
    expect(await repo.getMovesUsed(db, TODAY)).toBe(0)
    expect(await repo.hasMoveEvent(db, TODAY, 'launch_lab', ROOM)).toBe(true)
    expect(await repo.hasMoveEvent(db, YESTERDAY, 'launch_lab', ROOM)).toBe(false)
  })
})

describe('progress', () => {
  it('awards a question and a room only once', async () => {
    await repo.startRoom(db, ROOM)
    await repo.recordAttempt(db, ROOM, 't1', 't1-q1')
    expect(await repo.markSolved(db, ROOM, 't1', 't1-q1', 10, 'program')).toBe(true)
    expect(await repo.markSolved(db, ROOM, 't1', 't1-q1', 10, 'program')).toBe(false)
    expect(await repo.completeRoom(db, ROOM)).toBe(true)
    expect(await repo.completeRoom(db, ROOM)).toBe(false)
    const { questions, room } = await repo.getRoomProgress(db, ROOM)
    expect(questions).toMatchObject([{ question_id: 't1-q1', attempts: 1, solved: 1, xp_awarded: 10, answer: 'program' }])
    expect(room?.completed_at).toBeTruthy()
    expect(await repo.countSolvedByRoom(db)).toEqual({ [ROOM]: 1 })
  })

  it('never lowers the number of hints seen', async () => {
    await repo.recordHint(db, ROOM, 't1', 't1-q1', 2)
    await repo.recordHint(db, ROOM, 't1', 't1-q1', 1)
    expect((await repo.getRoomProgress(db, ROOM)).questions[0].hints_used).toBe(2)
  })
})

describe('the room catalogue', () => {
  it('is written once per curriculum version and keeps progress when it changes', async () => {
    const { rows, fingerprint } = buildRoomSeed()
    expect(await repo.seedRooms(db, rows, fingerprint)).toBe(false)
    await repo.startRoom(db, ROOM)
    expect(await repo.seedRooms(db, rows, 'a newer version')).toBe(true)
    expect(await repo.listRoomProgress(db)).toHaveLength(1)
  })

  it('drops the rooms of a major that a new build leaves out, but never your progress', async () => {
    const room = (id: string) => ({ ...buildRoomSeed().rows[0], id, track: 'cs' as const })
    const ids = async () => (await db.select<{ id: string }>('SELECT id FROM rooms ORDER BY id')).map((r) => r.id)
    await repo.seedRooms(db, [room(ROOM), room('cs-started'), room('cs-untouched')], 'with cs')
    expect(await ids()).toEqual(['cs-started', 'cs-untouched', ROOM].sort())
    await repo.startRoom(db, 'cs-started')
    await repo.markSolved(db, 'cs-started', 't1', 't1-q1', 10)

    await repo.seedRooms(db, [room(ROOM)], 'without cs')
    expect(await ids()).toEqual(['cs-started', ROOM].sort())
    await repo.seedRooms(db, [room(ROOM), room('cs-started'), room('cs-untouched')], 'with cs')
    expect(await repo.listRoomProgress(db)).toHaveLength(1)
    expect((await repo.getRoomProgress(db, 'cs-started')).questions).toMatchObject([{ solved: 1 }])
  })
})

describe('reset progress', () => {
  beforeEach(async () => {
    await repo.updateUser(db, { display_name: 'Sam', active_track: 'cce', onboarded: 1, tier: 'pro', license_key: 'k' })
    await repo.setSetting(db, 'ai.provider', 'ollama')
    await repo.startRoom(db, ROOM)
    await repo.markSolved(db, ROOM, 't1', 't1-q1', 10)
    await repo.addXp(db, TODAY, 10)
    await repo.saveStreak(db, { current: 3, longest: 9, lastActiveDay: TODAY })
    await repo.saveMatcherResult(db, 'cce', {}, {})
    await repo.recordMove(db, YESTERDAY, 'submit_answer', 'a', 1)
    for (let i = 0; i < 5; i++) await repo.recordMove(db, TODAY, 'submit_answer', `q${i}`, 1)
    await repo.incrementAiUsage(db, TODAY)
    await repo.resetProgress(db, TODAY)
  })

  it('clears what was learned', async () => {
    expect(await repo.getUser(db)).toMatchObject({ total_xp: 0, onboarded: 0, active_track: null })
    expect(await repo.getStreak(db)).toEqual({ current: 0, longest: 0, lastActiveDay: null })
    expect(await repo.listRoomProgress(db)).toEqual([])
    expect(await repo.countSolvedByRoom(db)).toEqual({})
    expect(await repo.getLatestMatcherResult(db)).toBeNull()
    expect(await repo.getMovesUsed(db, YESTERDAY)).toBe(0)
  })

  it('keeps the name, license and AI settings', async () => {
    expect(await repo.getUser(db)).toMatchObject({ display_name: 'Sam', tier: 'pro', license_key: 'k' })
    expect(await repo.getSettings(db)).toMatchObject({ 'ai.provider': 'ollama' })
  })

  it("is no way around the daily limits: today's moves and AI messages still count", async () => {
    expect(await repo.getMovesUsed(db, TODAY)).toBe(5)
    expect(await repo.hasMoveEvent(db, TODAY, 'submit_answer', 'q0')).toBe(true)
    expect(await repo.getAiUsage(db, TODAY)).toBe(1)
  })
})
