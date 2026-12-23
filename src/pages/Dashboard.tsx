import { ArrowRight, Clock, Compass, Crown, Flame, Map as MapIcon, Trophy, Zap } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useApp } from '../app/context'
import { RoomRow } from '../components/RoomRow'
import { Countdown, MoveBits } from '../components/Moves'
import { Button, DifficultyBadge, ProgressBar } from '../components/ui'
import { DAILY_MOVES, PRO_PRICE, STREAK_DISCOUNTS } from '../config/economy'
import { PACES, monthRange, phaseTimeline, trackRooms } from '../data/curriculum'
import { TRACK_ORDER, getRoom, getTrack } from '../data/majors'
import * as repo from '../lib/db/repo'
import { addDays, applyDiscount, formatPrice, rankFor } from '../lib/gamification'

function greeting(): string {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-line bg-panel p-5 ${className}`}>
      {title && <h2 className="mb-3 text-sm font-medium text-ink-dim">{title}</h2>}
      {children}
    </section>
  )
}

const WEEKS = 16

function ActivityGrid({ rows, today }: { rows: repo.ActivityRow[]; today: string }) {
  const byDay = useMemo(() => new Map(rows.map((r) => [r.day, r])), [rows])
  const weekday = new Date(`${today}T12:00:00`).getDay()
  const start = addDays(today, -(7 * (WEEKS - 1) + weekday))
  const columns = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)))
  const level = (day: string) => {
    const r = byDay.get(day)
    if (!r || (!r.actions && !r.xp_earned)) return 0
    if (r.xp_earned >= 80) return 3
    if (r.xp_earned >= 30) return 2
    return 1
  }
  const shades = ['bg-line/70', 'bg-go/35', 'bg-go/65', 'bg-go shadow-[0_0_6px_rgba(136,204,20,0.5)]']
  return (
    <div className="flex gap-[3px]" role="img" aria-label="Your activity over the last 16 weeks">
      {columns.map((col, i) => (
        <div key={i} className="flex flex-col gap-[3px]">
          {col.map((day) => {
            const r = byDay.get(day)
            return (
              <span
                key={day}
                title={day > today ? '' : `${day}: ${r ? `${r.actions} actions, ${r.xp_earned} XP` : 'no activity'}`}
                className={`h-[11px] w-[11px] rounded-[2px] ${day > today ? 'opacity-0' : shades[level(day)]} ${day === today ? 'ring-1 ring-ink-dim' : ''}`}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** For a learner whose major isn't in this build. Without it, the page would act as if they had picked the first one. */
function PickMajor() {
  const app = useApp()
  return (
    <section className="mt-8 rounded-lg border border-line bg-card p-6" aria-labelledby="pick-major">
      <h2 id="pick-major" className="text-[25px] font-medium leading-snug">
        Choose a major to continue
      </h2>
      <p className="mt-1.5 max-w-[60ch] text-[15px] leading-relaxed text-ink-dim">
        The major you were studying isn't in this version of the app. Everything you finished in it is saved, and shows up again in a version that includes it.
      </p>
      <div className="mt-5 space-y-2.5">
        {TRACK_ORDER.map((id) => {
          const t = getTrack(id)
          return (
            <button
              key={id}
              type="button"
              onClick={() => void app.updateUser({ active_track: id })}
              className="flex w-full items-center gap-4 rounded-lg border border-line bg-panel px-4 py-3.5 text-left transition-colors hover:border-line-strong hover:bg-raised"
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: t.color }} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t.name}</span>
                <span className="block text-sm text-ink-dim">{t.tagline}</span>
              </span>
              <ArrowRight size={16} className="shrink-0 text-ink-mute" />
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function Dashboard() {
  const app = useApp()
  const chosen = app.user.active_track !== null
  const trackId = app.user.active_track ?? TRACK_ORDER[0]
  const track = getTrack(trackId)
  const rooms = useMemo(() => trackRooms(trackId), [trackId])
  // What the learner can open comes first, so a Free learner isn't sent to a Pro room while Free ones are left.
  const waiting = rooms.filter((r) => r.playable && !app.completedRoomIds.has(r.id))
  const next = waiting.find((r) => app.isPro || r.tier === 'free') ?? waiting[0] ?? rooms.find((r) => !app.completedRoomIds.has(r.id)) ?? rooms[0]
  const content = getRoom(next.id)
  const needsPro = next.tier === 'pro' && !app.isPro
  const total = content ? content.tasks.reduce((n, t) => n + t.questions.length, 0) : 0
  const solved = app.solvedByRoom[next.id] ?? 0
  const timeline = phaseTimeline(track, app.user.pace)
  const phaseWindow = timeline[next.phaseIndex]
  const phase = phaseWindow.phase
  const phaseRooms = rooms.filter((r) => r.phaseIndex === phase.index)
  const phaseDone = phaseRooms.filter((r) => app.completedRoomIds.has(r.id)).length
  const rank = rankFor(app.user.total_xp)

  const [activity, setActivity] = useState<repo.ActivityRow[]>([])
  useEffect(() => {
    let alive = true
    void repo.getActivity(app.db, addDays(app.today, -7 * WEEKS - 7)).then((rows) => alive && setActivity(rows))
    return () => {
      alive = false
    }
  }, [app.db, app.today, app.user.total_xp, app.streak])

  const firstName = app.user.display_name.split(' ')[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_20rem] gap-8 px-8 pb-16 pt-9">
        <div className="min-w-0">
          <h1 className="text-[31px] font-medium tracking-tight">
            {greeting()}, {firstName}
          </h1>
          {chosen ? (
            <p className="mt-1 text-ink-dim">
              {track.name}, {PACES[app.user.pace].label.toLowerCase()} pace
            </p>
          ) : (
            <PickMajor />
          )}

          {chosen && (
            <>
              <section className="mt-8 overflow-hidden rounded-lg border border-line bg-card">
                <div className="flex items-stretch">
                  <div className="w-1.5 shrink-0 bg-go" />
                  <div className="flex flex-1 items-center gap-8 p-6">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-ink-dim">{solved > 0 ? 'Continue where you left off' : app.completedRoomIds.size ? 'Up next' : 'Start here'}</p>
                      <h2 className="mt-1.5 text-[25px] font-medium leading-snug">{next.title}</h2>
                      {content && <p className="mt-1.5 max-w-[60ch] text-[15px] leading-relaxed text-ink-dim">{content.description}</p>}
                      <div className="mt-4 flex flex-wrap items-center gap-4 text-sm text-ink-dim">
                        <DifficultyBadge difficulty={next.difficulty} />
                        <span className="flex items-center gap-1.5">
                          <Clock size={15} /> {next.minutes} min
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Zap size={15} /> {next.xp} XP
                        </span>
                      </div>
                      {total > 0 && (
                        <div className="mt-5 max-w-md">
                          <ProgressBar value={solved / total} label="Room progress" />
                          <p className="mt-1.5 text-xs text-ink-mute">
                            {solved} of {total} questions answered
                          </p>
                        </div>
                      )}
                    </div>
                    {content && needsPro ? (
                      <Button variant="go" size="lg" onClick={() => app.openUpgrade('this room')}>
                        <Crown size={16} /> See Pro Mentor
                      </Button>
                    ) : content ? (
                      <Button variant="go" size="lg" onClick={() => app.navigate({ name: 'room', roomId: next.id })}>
                        {solved > 0 ? 'Resume room' : 'Start room'}
                      </Button>
                    ) : (
                      <p className="w-48 text-sm text-ink-mute">This room is in development. New rooms arrive with app updates.</p>
                    )}
                  </div>
                </div>
              </section>

              <section className="mt-10">
                <div className="flex items-end justify-between gap-4">
                  <div>
                    <p className="text-sm text-ink-dim">
                      Phase {phase.index}, {monthRange(phaseWindow.startMonth, phaseWindow.endMonth).toLowerCase()}
                    </p>
                    <h2 className="mt-1 text-xl font-medium">{phase.title}</h2>
                    <p className="mt-1 text-sm text-ink-dim">{phase.subtitle}</p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => app.navigate({ name: 'roadmap', track: trackId })}>
                    <MapIcon size={15} /> Full roadmap
                  </Button>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <ProgressBar value={phaseRooms.length ? phaseDone / phaseRooms.length : 0} className="max-w-xs flex-1" label="Phase progress" />
                  <span className="text-xs text-ink-mute">
                    {phaseDone} of {phaseRooms.length} rooms
                  </span>
                </div>
                <div className="mt-5 space-y-5">
                  {phase.modules.map((m) => (
                    <div key={m.id} className="rounded-lg border border-line bg-panel px-2 pb-2 pt-4">
                      <div className="px-3">
                        <h3 className="font-medium">{m.title}</h3>
                        <p className="mt-0.5 text-sm text-ink-dim">{m.summary}</p>
                      </div>
                      <div className="mt-2">
                        {rooms
                          .filter((r) => r.moduleId === m.id)
                          .map((r) => (
                            <RoomRow key={r.id} room={r} />
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>

        <aside className="space-y-4">
          <Card title="Today">
            {app.isPro ? (
              <p className="flex items-center gap-2 text-[15px]">
                <Crown size={17} className="text-go" /> Unlimited moves with Pro Mentor
              </p>
            ) : (
              <>
                <div className="flex items-center gap-4">
                  <MoveBits left={app.movesLeft} size="lg" />
                  <p className="text-[15px]">
                    <span className="text-xl font-medium">{app.movesLeft}</span>
                    <span className="text-ink-dim"> of {DAILY_MOVES} moves left</span>
                  </p>
                </div>
                <p className="mt-3 text-sm text-ink-dim">
                  Refill in <Countdown className="text-ink" />
                </p>
                <p className="mt-2 text-xs leading-relaxed text-ink-mute">Submitting an answer, unlocking a task early or opening a room's lab each use one move.</p>
              </>
            )}
          </Card>

          <Card title="Streak">
            <div className="flex items-baseline gap-2">
              <Flame size={20} className={app.streak.lastActiveDay === app.today ? 'self-center fill-[#f97316] text-[#fb923c]' : 'self-center text-ink-mute'} />
              <span className="text-2xl font-medium">{app.streakDays}</span>
              <span className="text-ink-dim">{app.streakDays === 1 ? 'day' : 'days'}</span>
              <span className="ml-auto text-xs text-ink-mute">Longest {app.streak.longest}</span>
            </div>
            <div className="mt-4">
              <ActivityGrid rows={activity} today={app.today} />
            </div>
          </Card>

          {!app.isPro && (
            <Card title="Your discount">
              {app.discount.percent > 0 ? (
                <p className="text-[15px]">
                  <span className="text-xl font-medium text-go">{app.discount.percent}% off</span>
                  <span className="text-ink-dim"> Pro Mentor, {formatPrice(applyDiscount(PRO_PRICE.yearly, app.discount.percent))} a year</span>
                </p>
              ) : (
                <p className="text-[15px] text-ink-dim">Keep a {STREAK_DISCOUNTS[0].label} to earn {STREAK_DISCOUNTS[0].percent}% off Pro Mentor.</p>
              )}
              {app.discount.next && (
                <div className="mt-3">
                  <div className="flex justify-between text-xs text-ink-dim">
                    <span>Next: {app.discount.next.description}</span>
                    <span>+{app.discount.next.percent}%</span>
                  </div>
                  <ProgressBar value={app.discount.next.progress} className="mt-1.5" label={app.discount.next.description} />
                </div>
              )}
              <Button variant="ghost" size="sm" className="mt-4 w-full" onClick={() => app.openUpgrade()}>
                See Pro Mentor
              </Button>
            </Card>
          )}

          <Card title="Rank">
            <div className="flex items-center gap-3">
              <Trophy size={20} className="text-medium" />
              <span className="text-xl font-medium">{rank.name}</span>
              <span className="ml-auto text-sm text-ink-dim">{app.user.total_xp.toLocaleString()} XP</span>
            </div>
            {rank.nextName && rank.nextAt !== null && (
              <>
                <ProgressBar value={rank.progress} className="mt-3" label="Rank progress" />
                <p className="mt-1.5 text-xs text-ink-mute">
                  {(rank.nextAt - app.user.total_xp).toLocaleString()} XP to {rank.nextName}
                </p>
              </>
            )}
          </Card>

          <Card title="Major Matcher">
            {app.matcher ? (
              <>
                <p className="text-[15px]">
                  Your best match was <span style={{ color: getTrack(app.matcher.recommended).color }}>{getTrack(app.matcher.recommended).name}</span>.
                </p>
                <button type="button" onClick={() => app.navigate({ name: 'matcher' })} className="mt-3 flex items-center gap-1.5 text-sm text-tool hover:underline">
                  See the breakdown or retake <ArrowRight size={14} />
                </button>
              </>
            ) : (
              <>
                <p className="text-[15px] text-ink-dim">{TRACK_ORDER.length > 1 ? `Not sure ${chosen ? `${track.short} is right for you` : 'which one to choose'}? 30 questions show which major fits how you think.` : `30 questions show how well ${track.short} fits the way you think.`}</p>
                <Button variant="tool" size="sm" className="mt-4 w-full" onClick={() => app.navigate({ name: 'matcher' })}>
                  <Compass size={15} /> Take the Major Matcher
                </Button>
              </>
            )}
          </Card>
        </aside>
      </div>
    </div>
  )
}
