import type { RoomContent } from '../../types/content'
import room01 from './room-01.json'

/** Playable rooms with full content. Add new rooms here after authoring their JSON. */
export const ROOMS: Record<string, RoomContent> = {
  [room01.id]: room01 as RoomContent,
}

export function getRoom(id: string): RoomContent | undefined {
  return ROOMS[id]
}
