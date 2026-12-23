// Timelines, room facts and the SQLite catalogue, worked out from the majors in this build.
import type { CurriculumModule, CurriculumPhase, Pace, RoomStub, Stage, Tier, Track, TrackId } from '../types/content'
import { KIND_XP_MULTIPLIER, ROOM_DEFAULTS } from '../config/economy'
import type { RoomSeedRow } from '../lib/db/repo'
import { ROOMS, TRACK_LIST, TRACK_ORDER, getTrack } from './majors'

export const STAGES: Record<Stage, { title: string; subtitle: string }> = {
  0: { title: 'Phase 0', subtitle: 'The foundation every major shares.' },
  1: { title: 'Stage 1', subtitle: 'Foundations: first-year topics.' },
  2: { title: 'Stage 2', subtitle: 'Core theory and systems: second-year topics.' },
  3: { title: 'Stage 3', subtitle: 'Specialist skills, up to unguided labs.' },
}

export const PACES: Record<Pace, { label: string; multiplier: number; hoursPerWeek: string; total: string }> = {
  fast: { label: 'Fast', multiplier: 0.5, hoursPerWeek: '15–20 h/week', total: '≈ 1 year' },
  standard: { label: 'Standard', multiplier: 1, hoursPerWeek: '8–10 h/week', total: '≈ 2 years' },
  relaxed: { label: 'Relaxed', multiplier: 1.5, hoursPerWeek: '4–6 h/week', total: '≈ 3 years' },
}

const WEEKS_PER_MONTH = 4.345

export interface PhaseWindow {
  phase: CurriculumPhase
  startMonth: number
  endMonth: number
}

/** "Month 1" or "Months 2–4". */
export function monthRange(from: number, to: number): string {
  return from === to ? `Month ${from}` : `Months ${from}–${to}`
}

/** Month ranges for each phase at the chosen pace (1-based, inclusive-ish for display). */
export function phaseTimeline(track: Track, pace: Pace): PhaseWindow[] {
  const mult = PACES[pace].multiplier
  let weeks = 0
  return track.phases.map((phase) => {
    const start = weeks
    weeks += phase.weeks * mult
    return {
      phase,
      startMonth: Math.floor(start / WEEKS_PER_MONTH) + 1,
      endMonth: Math.max(Math.floor(start / WEEKS_PER_MONTH) + 1, Math.round(weeks / WEEKS_PER_MONTH)),
    }
  })
}

export function totalMonths(track: Track, pace: Pace): number {
  const weeks = track.phases.reduce((sum, p) => sum + p.weeks, 0) * PACES[pace].multiplier
  return Math.round(weeks / WEEKS_PER_MONTH)
}

export interface RoomMeta extends RoomStub {
  minutes: number
  xp: number
  kind: NonNullable<RoomStub['kind']>
  /** The phase decides, so a Pro room can't slip into Free content or the other way round. */
  tier: Tier
  /** Has full content and can be opened. */
  playable: boolean
  track: TrackId
  phaseIndex: number
  moduleId: string
}

/** Fills in difficulty-based defaults; playable rooms take XP from their real content. */
export function roomMeta(stub: RoomStub, track: TrackId, phase: CurriculumPhase, module: CurriculumModule): RoomMeta {
  const kind = stub.kind ?? 'walkthrough'
  const defaults = ROOM_DEFAULTS[stub.difficulty]
  const content = ROOMS[stub.id]
  const contentXp = content
    ? content.tasks.reduce((sum, t) => sum + t.questions.reduce((s, q) => s + q.xp, 0), 0) + content.completionXp
    : null
  return {
    ...stub,
    kind,
    minutes: stub.minutes ?? content?.minutes ?? defaults.minutes,
    xp: stub.xp ?? contentXp ?? Math.round(defaults.xp * KIND_XP_MULTIPLIER[kind]),
    tier: phase.tier,
    playable: content !== undefined,
    track,
    phaseIndex: phase.index,
    moduleId: module.id,
  }
}

export function trackRooms(trackId: TrackId): RoomMeta[] {
  return getTrack(trackId).phases.flatMap((phase) => phase.modules.flatMap((m) => m.rooms.map((r) => roomMeta(r, trackId, phase, m))))
}

export function trackStats(trackId: TrackId) {
  const rooms = trackRooms(trackId)
  return {
    rooms: rooms.length,
    modules: getTrack(trackId).phases.reduce((n, p) => n + p.modules.length, 0),
    hours: Math.round(rooms.reduce((sum, r) => sum + r.minutes, 0) / 60),
    xp: rooms.reduce((sum, r) => sum + r.xp, 0),
  }
}

/** Rows for the SQLite `rooms` table. Phase 0 is shared by every major, so its rooms are stored once as 'common'. */
export function buildRoomSeed(): { rows: RoomSeedRow[]; fingerprint: string } {
  const rows = new Map<string, RoomSeedRow>()
  let order = 0
  for (const trackId of TRACK_ORDER) {
    for (const room of trackRooms(trackId)) {
      order += 1
      if (rows.has(room.id)) continue
      rows.set(room.id, {
        id: room.id,
        track: room.phaseIndex === 0 ? 'common' : trackId,
        phase: room.phaseIndex,
        module_id: room.moduleId,
        title: room.title,
        difficulty: room.difficulty,
        kind: room.kind,
        est_minutes: room.minutes,
        xp_reward: room.xp,
        tier: room.tier,
        playable: room.playable ? 1 : 0,
        sort_order: order,
      })
    }
  }
  const list = [...rows.values()]
  return { rows: list, fingerprint: djb2(JSON.stringify(list)) }
}

function djb2(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return `v1-${(h >>> 0).toString(16)}-${text.length}`
}

/** Where a room sits inside a track (for breadcrumbs). */
export function locateRoom(roomId: string, trackId: TrackId) {
  for (const phase of getTrack(trackId).phases) {
    for (const module of phase.modules) {
      const index = module.rooms.findIndex((r) => r.id === roomId)
      if (index >= 0) return { phase, module, index }
    }
  }
  return null
}

/** The first rooms of a track, used for "what you'd study first" on the matcher results. */
export function firstModules(trackId: TrackId, count = 3): CurriculumModule[] {
  return getTrack(trackId).phases.flatMap((p) => p.modules).slice(0, count)
}

/** Free or Pro, for any room in this build. Unknown rooms count as Pro, so a mistake never gives one away. */
export function roomTier(roomId: string): Tier {
  for (const track of TRACK_LIST) {
    const place = locateRoom(roomId, track.id)
    if (place) return place.phase.tier
  }
  return 'pro'
}
