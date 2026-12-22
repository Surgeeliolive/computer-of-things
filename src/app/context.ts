// What every screen can read and do, through useApp(). AppProvider in store.tsx fills it in.
// Keep this file free of content and component imports: hot reload would otherwise re-create the
// context after an edit, and half the app would be left holding the old one.
import { createContext, useContext } from 'react'
import type { MoveAction } from '../config/economy'
import type { DbDriver } from '../lib/db'
import type * as repo from '../lib/db/repo'
import type { DiscountSummary, StreakState } from '../lib/gamification'
import type { LicenseResult } from '../lib/license'
import type { TrackId } from '../types/content'

export type Route =
  | { name: 'dashboard' }
  | { name: 'roadmap'; track?: TrackId }
  | { name: 'matcher' }
  | { name: 'room'; roomId: string }
  | { name: 'settings'; section?: 'tutor' | 'license' }

export type ModalState = { kind: 'upgrade'; reason?: string } | { kind: 'out-of-moves'; action: MoveAction } | null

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
  movesUsed: number
  streak: StreakState
  rooms: repo.RoomProgressRow[]
  solvedByRoom: Record<string, number>
  matcher: repo.MatcherResultRow | null
}

export interface AppContextValue extends LoadedData {
  isPro: boolean
  movesLeft: number
  streakDays: number
  completedRoomIds: Set<string>
  discount: DiscountSummary
  route: Route
  modal: ModalState
  toasts: Toast[]
  navigate(route: Route): void
  refresh(): Promise<void>
  /** Spends a move for a Free learner. Returns false (and explains why) when none are left. */
  spendMove(action: MoveAction, ref: string): Promise<boolean>
  /** Opening a room's lab costs one move per room per day. */
  chargeLabLaunch(roomId: string): Promise<boolean>
  awardXp(amount: number): Promise<void>
  markActive(): Promise<void>
  updateUser(patch: repo.UserPatch): Promise<void>
  setSetting(key: string, value: string): Promise<void>
  activateLicense(key: string): Promise<LicenseResult>
  deactivateLicense(): Promise<void>
  openUpgrade(reason?: string): void
  closeModal(): void
  toast(message: string, tone?: Toast['tone']): void
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>')
  return ctx
}
