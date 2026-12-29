// The rules the curriculum has to keep, and that every combination of majors works.
import { describe, expect, it } from 'vitest'
import type { Major, TrackId } from '../../types/content'
import { buildRoomSeed, trackRooms } from '../curriculum'
import { cce } from './cce'
import { cs } from './cs'
import { TRACK_LIST, buildCatalog } from './index'
import { it as itMajor } from './it'
import { ALL_MAJORS, parseMajors } from './select'
import { SOURCES } from './sources'

const majors: Record<TrackId, Major> = { cce, cs, it: itMajor }
const every = Object.values(majors)
const combinations = [1, 2, 3, 4, 5, 6, 7].map((bits) => ALL_MAJORS.filter((_, i) => bits & (1 << i)))

describe('VITE_MAJORS', () => {
  it('includes every major when it is not set', () => {
    for (const flag of [undefined, '', '  ']) expect(parseMajors(flag)).toEqual(['cce', 'cs', 'it'])
  })
  it('reads one, two or three names, in any order and case', () => {
    expect(parseMajors('CCE')).toEqual(['cce'])
    expect(parseMajors('it, CS')).toEqual(['cs', 'it'])
    expect(parseMajors('IT;cce cs')).toEqual(['cce', 'cs', 'it'])
    expect(parseMajors('cs,cs')).toEqual(['cs'])
  })
  it('stops the build on a name that is not a major', () => {
    expect(() => parseMajors('CCE,CSE')).toThrow(/unknown: cse/)
    expect(() => parseMajors(',')).toThrow(/not valid/)
  })
})

describe.each(combinations.map((ids) => [ids.join('+'), ids] as const))('a build with %s', (_name, ids) => {
  const catalog = buildCatalog(ids.map((id) => majors[id]))
  it('has Phase 0 once, in front of each major', () => {
    expect(catalog.tracks.map((t) => t.id)).toEqual(ids)
    for (const track of catalog.tracks) expect(track.phases.map((p) => p.index)).toEqual(track.phases.map((_, i) => i))
    expect(Object.keys(catalog.rooms).filter((id) => id === 'room-01')).toHaveLength(1)
  })
  it('holds rooms of its own majors only', () => {
    const allowed = new RegExp(`^(room-|${ids.map((id) => `${id}-`).join('|')})`)
    expect(Object.keys(catalog.rooms).filter((id) => !allowed.test(id))).toEqual([])
    expect(Object.keys(catalog.rooms)).toHaveLength(ids.reduce((n, id) => n + majors[id].rooms.length, 1))
  })
})

describe.each(every.map((m) => [m.name, m] as const))('%s', (_name, major) => {
  const rooms = major.phases.flatMap((phase) => phase.modules.flatMap((mod) => mod.rooms.map((room) => ({ phase, mod, room }))))
  const byId = new Map(rooms.map((r) => [r.room.id, r]))

  it('covers Stages 1, 2 and 3 in order', () => {
    const stages = major.phases.map((p) => p.stage)
    expect(stages).toEqual([...stages].sort())
    expect(new Set(stages)).toEqual(new Set([1, 2, 3]))
  })
  it('has a playable introduction from start to end', () => {
    const playable = new Set(major.rooms.map((r) => r.id))
    expect(rooms.filter((r) => r.phase.id === `${major.id}-p1` && !playable.has(r.room.id)).map((r) => r.room.id)).toEqual([])
  })
  it('lists each playable room under the same title', () => {
    for (const room of major.rooms) expect(byId.get(room.id)?.room.title, room.id).toBe(room.title)
  })
  it('models the introduction on OpenLearn and later phases on degree modules', () => {
    for (const phase of major.phases) {
      for (const mod of phase.modules) {
        expect(mod.sources.length, mod.id).toBeGreaterThan(0)
        for (const id of mod.sources) expect(SOURCES[id], `${mod.id}: ${id}`).toBeDefined()
        const wrong = mod.sources.filter((id) => id.startsWith(phase.id === `${major.id}-p1` ? 'ou-' : 'ol-'))
        expect(wrong, mod.id).toEqual([])
      }
    }
  })
  it('uses each id once, with the major in front', () => {
    const ids = major.phases.flatMap((p) => [p.id, ...p.modules.flatMap((m) => [m.id, ...m.rooms.map((r) => r.id)])])
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.filter((id) => !id.startsWith(`${major.id}-`))).toEqual([])
  })
})

describe('the majors in this build', () => {
  it('seeds Phase 0 as shared and everything else under its own major', () => {
    const seed = buildRoomSeed().rows
    expect(seed.filter((r) => r.track === 'common').map((r) => r.id)).toEqual(['room-01'])
    expect(new Set(seed.map((r) => r.id)).size).toBe(seed.length)
    expect(new Set(seed.map((r) => r.track))).toEqual(new Set(['common', ...TRACK_LIST.map((t) => t.id)]))
  })
  it('starts every major with the shared first room', () => {
    for (const { id } of TRACK_LIST) expect(trackRooms(id)[0]).toMatchObject({ id: 'room-01', playable: true })
  })
})
