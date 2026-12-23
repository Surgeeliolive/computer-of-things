// App-wide state: the database handle, the learner, daily moves, streak, XP, license, navigation and modals.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DAILY_MOVES, MOVE_COSTS, type MoveAction } from '../config/economy'
import { buildRoomSeed } from '../data/curriculum'
import { TRACK_ORDER, isIncluded } from '../data/majors'
import { getDb, type DbDriver } from '../lib/db'
import * as repo from '../lib/db/repo'
import { applyActivity, computeDiscount, effectiveStreak, localDay, movesRemaining } from '../lib/gamification'
import { verifyLicense } from '../lib/license'
import { AppContext, type AppContextValue, type LoadedData, type ModalState, type Route, type Toast } from './context'

async function load(db: DbDriver, today: string): Promise<LoadedData> {
  const { rows, fingerprint } = buildRoomSeed()
  await repo.seedRooms(db, rows, fingerprint)
  let user = await repo.getUser(db)
  // Re-check a stored license on every start, so expired or tampered keys drop back to Free.
  if (user.license_key) {
    const res = await verifyLicense(user.license_key)
    const tier = res.ok ? 'pro' : 'free'
    if (tier !== user.tier) {
      await repo.updateUser(db, { tier })
      user = { ...user, tier }
    }
  } else if (user.tier !== 'free') {
    await repo.updateUser(db, { tier: 'free' })
    user = { ...user, tier: 'free' }
  }
  const [settings, movesUsed, streak, rooms, solvedByRoom, matcher] = await Promise.all([
    repo.getSettings(db),
    repo.getMovesUsed(db, today),
    repo.getStreak(db),
    repo.listRoomProgress(db),
    repo.countSolvedByRoom(db),
    repo.getLatestMatcherResult(db),
  ])
  // Saved choices can name a major that this build leaves out. They stay in the database, untouched.
  if (!isIncluded(user.active_track)) user = { ...user, active_track: TRACK_ORDER.length === 1 ? TRACK_ORDER[0] : null }
  return { db, user, settings, today, movesUsed, streak, rooms, solvedByRoom, matcher: matcher && isIncluded(matcher.recommended) ? matcher : null }
}

export function AppProvider({ children, fallback }: { children: ReactNode; fallback: (error: string | null) => ReactNode }) {
  const [data, setData] = useState<LoadedData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [route, setRoute] = useState<Route>({ name: 'dashboard' })
  const [modal, setModal] = useState<ModalState>(null)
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

  // Moves reset at the learner's local midnight. A one-second check catches the change on time, and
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
    const isPro = data.user.tier === 'pro'
    const streakDays = effectiveStreak(data.streak, data.today)
    const completedRoomIds = new Set(data.rooms.filter((r) => r.completed_at).map((r) => r.room_id))
    const patch = (fn: (d: LoadedData) => LoadedData) => setData((d) => (d ? fn(d) : d))

    const spendMove = async (action: MoveAction, ref: string) => {
      const d = dataRef.current
      if (!d) return false
      if (d.user.tier === 'pro') {
        await repo.recordMove(db, d.today, action, ref, 0)
        return true
      }
      const cost = MOVE_COSTS[action]
      if (d.movesUsed + cost > DAILY_MOVES) {
        setModal({ kind: 'out-of-moves', action })
        return false
      }
      await repo.recordMove(db, d.today, action, ref, cost)
      patch((x) => ({ ...x, movesUsed: x.movesUsed + cost }))
      return true
    }

    return {
      ...data,
      isPro,
      movesLeft: movesRemaining(data.movesUsed, isPro),
      streakDays,
      completedRoomIds,
      discount: computeDiscount({ streak: streakDays, xp: data.user.total_xp, roomsCompleted: completedRoomIds.size }),
      route,
      modal,
      toasts,
      navigate: (r) => {
        setRoute(r)
        setModal(null)
      },
      refresh,
      spendMove,
      chargeLabLaunch: async (roomId) => {
        const d = dataRef.current
        if (!d) return false
        if (await repo.hasMoveEvent(db, d.today, 'launch_lab', roomId)) return true
        return spendMove('launch_lab', roomId)
      },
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
        await repo.setSetting(db, key, val)
        patch((x) => ({ ...x, settings: { ...x.settings, [key]: val } }))
      },
      activateLicense: async (key) => {
        const res = await verifyLicense(key)
        if (res.ok) {
          const p = { tier: 'pro' as const, license_key: key.trim(), license_holder: res.payload.holder, license_expires_at: res.payload.expires }
          await repo.updateUser(db, p)
          patch((x) => ({ ...x, user: { ...x.user, ...p } }))
          setModal(null)
          toast(`Pro Mentor unlocked for ${res.payload.holder}.`, 'success')
        }
        return res
      },
      deactivateLicense: async () => {
        const p = { tier: 'free' as const, license_key: null, license_holder: null, license_expires_at: null }
        await repo.updateUser(db, p)
        patch((x) => ({ ...x, user: { ...x.user, ...p } }))
        toast('License removed from this computer. You are on the Free plan.')
      },
      openUpgrade: (reason) => setModal({ kind: 'upgrade', reason }),
      closeModal: () => setModal(null),
      toast,
    }
  }, [data, route, modal, toasts, refresh, toast])

  // Streaks, XP and finished rooms can all raise the discount, so watch the result instead of each cause.
  const discountPercent = value && !value.isPro ? value.discount.percent : null
  const lastDiscount = useRef<number | null>(null)
  useEffect(() => {
    const before = lastDiscount.current
    lastDiscount.current = discountPercent
    if (before !== null && discountPercent !== null && discountPercent > before) toast(`You've earned ${discountPercent}% off Pro Mentor.`, 'success')
  }, [discountPercent, toast])

  if (!value) return <>{fallback(error)}</>
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
