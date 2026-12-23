import { CircleCheckBig, CircleDashed, CirclePlay, Clock, Crown, Zap } from 'lucide-react'
import { useApp } from '../app/context'
import type { RoomMeta } from '../data/curriculum'
import { DifficultyBadge } from './ui'

export type RoomState = 'done' | 'open' | 'pro' | 'soon'

export function useRoomState() {
  const app = useApp()
  return (room: RoomMeta): RoomState => {
    if (app.completedRoomIds.has(room.id)) return 'done'
    // Never offer an upgrade for a room that doesn't exist yet.
    if (!room.playable) return 'soon'
    return room.tier === 'pro' && !app.isPro ? 'pro' : 'open'
  }
}

export function RoomRow({ room, compact = false }: { room: RoomMeta; compact?: boolean }) {
  const app = useApp()
  const state = useRoomState()(room)
  const solved = app.solvedByRoom[room.id] ?? 0
  const interactive = state !== 'soon'
  const onClick = () => {
    if (state === 'pro') app.openUpgrade('this room')
    else if (state === 'open' || state === 'done') app.navigate({ name: 'room', roomId: room.id })
  }
  const Icon = state === 'done' ? CircleCheckBig : state === 'open' ? CirclePlay : state === 'pro' ? Crown : CircleDashed
  const iconClass = state === 'done' ? 'text-go' : state === 'open' ? 'text-tool' : state === 'pro' ? 'text-medium' : 'text-ink-mute'
  return (
    <button
      type="button"
      disabled={!interactive}
      onClick={onClick}
      className={`group flex w-full items-center gap-3 rounded-md px-3 text-left transition-colors ${compact ? 'py-2' : 'py-2.5'} ${
        interactive ? 'hover:bg-raised' : 'cursor-default'
      }`}
    >
      <Icon size={17} className={`shrink-0 ${iconClass}`} />
      <span className={`min-w-0 flex-1 truncate text-sm ${state === 'soon' ? 'text-ink-mute' : 'text-ink'}`}>{room.title}</span>
      {state === 'open' && solved > 0 && <span className="text-xs text-tool">In progress</span>}
      {state === 'open' && solved === 0 && room.tier === 'free' && !app.isPro && <span className="text-xs text-go">Free</span>}
      {state === 'pro' && <span className="text-xs text-medium">Pro</span>}
      {state === 'soon' && <span className="text-xs text-ink-mute">In development</span>}
      {!compact && (
        <span className="hidden w-36 shrink-0 items-center justify-end gap-3 text-xs text-ink-mute xl:flex">
          <span className="flex items-center gap-1">
            <Clock size={12} />
            {room.minutes} min
          </span>
          <span className="flex items-center gap-1">
            <Zap size={12} />
            {room.xp}
          </span>
        </span>
      )}
      <DifficultyBadge difficulty={room.difficulty} className="shrink-0" />
    </button>
  )
}
