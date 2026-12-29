// App-wide state: the database handle, the learner, streak, XP, navigation and toasts.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { buildRoomSeed } from '../data/curriculum'
import { TRACK_ORDER, isIncluded } from '../data/majors'
import { getDb, type DbDriver } from '../lib/db'
import * as repo from '../lib/db/repo'
import { getVault, loadSettings, saveSetting } from '../lib/db/secrets'
import { applyActivity, effectiveStreak, localDay } from '../lib/gamification'
import { AppContext, type AppContextValue, type LoadedData, type Route, type Toast } from './context'

async function load(db: DbDriver, today: string): Promise<LoadedData> {
  const { rows, fingerprint } = buildRoomSeed()
  await repo.seedRooms(db, rows, fingerprint)
  let user = await repo.getUser(db)
  const [settings, streak, rooms, solvedByRoom, matcher] = await Promise.all([
    loadSettings(db, getVault()),
    repo.getStreak(db),
    repo.listRoomProgress(db),
    repo.countSolvedByRoom(db),
    repo.getLatestMatcherResult(db),
  ])
  // Saved choices can name a major that this build leaves out. They stay in the database, untouched.
  if (!isIncluded(user.active_track)) user = { ...user, active_track: TRACK_ORDER.length === 1 ? TRACK_ORDER[0] : null }
  return { db, user, settings, today, streak, rooms, solvedByRoom, matcher: matcher && isIncluded(matcher.recommended) ? matcher : null }
}

export function AppProvider({ children, fallback }: { children: ReactNode; fallback: (error: string | null) => ReactNode }) {
  const [data, setData] = useState<LoadedData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [route, setRoute] = useState<Route>({ name: 'dashboard' })
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastId = useRef(0)
  const dataRef = useRef<LoadedData | null>(null)
  dataRef.current = data

  useEffect(() => {
    let cancelled = false
    getDb()
      .then((db) => load(db, localDay()))
      .then((loaded) => {
        if (!cancelled) setData(loaded)
      })
      .catch((e: unknown) => {
        console.error(e)
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const refresh = useCallback(async () => {
    const current = dataRef.current
    if (!current) return
    setData(await load(current.db, localDay()))
  }, [])

  // Streaks follow the learner's local midnight. A one-second check catches the change on time, and
  // the focus check covers a laptop that slept through midnight.
  useEffect(() => {
    let reloading = false
    const check = () => {
      const current = dataRef.current
      if (reloading || !current || localDay() === current.today) return
      reloading = true
      void refresh().finally(() => {
        reloading = false
      })
    }
    const timer = window.setInterval(check, 1000)
    window.addEventListener('focus', check)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [refresh])

  const toast = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    const id = ++toastId.current
    setToasts((t) => [...t, { id, message, tone }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200)
  }, [])

  const value = useMemo<AppContextValue | null>(() => {
    if (!data) return null
    const { db } = data
    const streakDays = effectiveStreak(data.streak, data.today)
    const completedRoomIds = new Set(data.rooms.filter((r) => r.completed_at).map((r) => r.room_id))
    const patch = (fn: (d: LoadedData) => LoadedData) => setData((d) => (d ? fn(d) : d))

    return {
      ...data,
      streakDays,
      completedRoomIds,
      route,
      toasts,
      navigate: setRoute,
      refresh,
      awardXp: async (amount) => {
        const d = dataRef.current
        if (!d || amount <= 0) return
        await repo.addXp(db, d.today, amount)
        patch((x) => ({ ...x, user: { ...x.user, total_xp: x.user.total_xp + amount } }))
      },
      markActive: async () => {
        const d = dataRef.current
        if (!d) return
        const next = applyActivity(d.streak, d.today)
        await repo.touchActivity(db, d.today)
        if (next !== d.streak) {
          await repo.saveStreak(db, next)
          patch((x) => ({ ...x, streak: next }))
          if (next.current > 1 && next.current !== d.streak.current) toast(`${next.current}-day streak. Keep it going tomorrow.`, 'success')
        }
      },
      updateUser: async (p) => {
        await repo.updateUser(db, p)
        patch((x) => ({ ...x, user: { ...x.user, ...p } }))
      },
      setSetting: async (key, val) => {
        await saveSetting(db, getVault(), key, val)
        patch((x) => ({ ...x, settings: { ...x.settings, [key]: val } }))
      },
      toast,
    }
  }, [data, route, toasts, refresh, toast])

  if (!value) return <>{fallback(error)}</>
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
