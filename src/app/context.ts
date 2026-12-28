// What every screen can read and do, through useApp(). AppProvider in store.tsx fills it in.
// Keep this file free of content and component imports: hot reload would otherwise re-create the
// context after an edit, and half the app would be left holding the old one.
import { createContext, useContext } from 'react'
import type { DbDriver } from '../lib/db'
import type * as repo from '../lib/db/repo'
import type { StreakState } from '../lib/gamification'
import type { TrackId } from '../types/content'

export type Route =
  | { name: 'dashboard' }
  | { name: 'roadmap'; track?: TrackId }
  | { name: 'matcher' }
  | { name: 'room'; roomId: string }
  | { name: 'settings'; section?: 'tutor' }

export interface Toast {
  id: number
  message: string
  tone: 'success' | 'info' | 'error'
}

export interface LoadedData {
  db: DbDriver
  user: repo.UserRow
  settings: Record<string, string>
  today: string
  streak: StreakState
  rooms: repo.RoomProgressRow[]
  solvedByRoom: Record<string, number>
  matcher: repo.MatcherResultRow | null
}

export interface AppContextValue extends LoadedData {
  streakDays: number
  completedRoomIds: Set<string>
  route: Route
  toasts: Toast[]
  navigate(route: Route): void
  refresh(): Promise<void>
  awardXp(amount: number): Promise<void>
  markActive(): Promise<void>
  updateUser(patch: repo.UserPatch): Promise<void>
  setSetting(key: string, value: string): Promise<void>
  toast(message: string, tone?: Toast['tone']): void
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>')
  return ctx
}
