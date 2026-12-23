// The one place that knows which majors are in this build.
//
// VITE_MAJORS picks them (see BUILD.md); vite.config.ts turns that into the constants below. A major that
// is left out disappears from the bundle, because nothing else in the app imports its file.
import type { Major, RoomContent, Track, TrackId } from '../../types/content'
import { cce } from './cce'
import { cs } from './cs'
import { it } from './it'
import { PHASE0, PHASE0_ROOMS } from './phase0'

export interface Catalog {
  /** The majors in this build, always in the order CCE, CS, IT. Never empty. */
  tracks: Track[]
  rooms: Record<string, RoomContent>
}

/** Puts Phase 0 in front of each major and collects the rooms that can be played. */
export function buildCatalog(majors: Major[]): Catalog {
  const tracks = majors.map(({ rooms: _, ...major }) => ({ ...major, phases: [PHASE0, ...major.phases] }))
  const rooms = [...PHASE0_ROOMS, ...majors.flatMap((m) => m.rooms)]
  return { tracks, rooms: Object.fromEntries(rooms.map((r) => [r.id, r])) }
}

const included: Major[] = []
if (__MAJOR_CCE__) included.push(cce)
if (__MAJOR_CS__) included.push(cs)
if (__MAJOR_IT__) included.push(it)

export const { tracks: TRACK_LIST, rooms: ROOMS } = buildCatalog(included)
export const TRACK_ORDER: TrackId[] = TRACK_LIST.map((t) => t.id)

export function isIncluded(id: TrackId | null | undefined): id is TrackId {
  return TRACK_LIST.some((t) => t.id === id)
}

/** A major in this build. Saved data can name one that was left out, so check it with isIncluded first. */
export function getTrack(id: TrackId): Track {
  const track = TRACK_LIST.find((t) => t.id === id)
  if (!track) throw new Error(`The major "${id}" is not part of this build.`)
  return track
}

export function getRoom(id: string): RoomContent | undefined {
  return ROOMS[id]
}
