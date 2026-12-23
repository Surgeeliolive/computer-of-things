// The 1–3 year roadmaps: phases on a timeline that follows the chosen pace, grouped into three stages.
import { Award, BookOpen, Check, ChevronDown, Crown, Shield } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { useApp } from '../app/context'
import { RoomRow } from '../components/RoomRow'
import { Button, Chip, ProgressBar } from '../components/ui'
import { PACES, STAGES, monthRange, phaseTimeline, totalMonths, trackRooms, trackStats } from '../data/curriculum'
import { TRACK_ORDER, getTrack } from '../data/majors'
import { SOURCES } from '../data/majors/sources'
import { openExternal } from '../lib/platform'
import type { Pace, TrackId } from '../types/content'

export function Roadmap({ initialTrack }: { initialTrack?: TrackId }) {
  const app = useApp()
  const [trackId, setTrackId] = useState<TrackId>(initialTrack ?? app.user.active_track ?? TRACK_ORDER[0])
  const track = getTrack(trackId)
  const pace = app.user.pace
  const timeline = phaseTimeline(track, pace)
  const stats = trackStats(trackId)
  const rooms = trackRooms(trackId)
  /** The first phase with rooms left to finish. */
  const currentPhase = (id: TrackId) => {
    const next = trackRooms(id).find((r) => !app.completedRoomIds.has(r.id))
    const { phases } = getTrack(id)
    return phases.find((p) => p.index === next?.phaseIndex) ?? phases[0]
  }
  const [open, setOpen] = useState<Set<string>>(() => new Set([currentPhase(trackId).id]))
  const show = (id: TrackId) => {
    setTrackId(id)
    setOpen(new Set([currentPhase(id).id]))
  }
  useEffect(() => {
    if (initialTrack && initialTrack !== trackId) show(initialTrack)
    // Only when the page is opened for another major, not when a tab is clicked.
  }, [initialTrack])
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 pb-20 pt-8">
        <div className={`gap-1 rounded-lg border border-line bg-panel p-1 ${TRACK_ORDER.length > 1 ? 'flex' : 'hidden'}`} role="tablist" aria-label="Majors">
          {TRACK_ORDER.map((id) => {
            const t = getTrack(id)
            const active = id === trackId
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => show(id)}
                className={`flex flex-auto items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors ${active ? 'bg-raised text-ink' : 'text-ink-dim hover:text-ink'}`}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />
                {t.name}
                {app.user.active_track === id && <Check size={15} className="text-go" aria-label="Your major" />}
              </button>
            )
          })}
        </div>

        <header className="mt-8 grid grid-cols-[minmax(0,1fr)_auto] gap-8">
          <div>
            <h1 className="text-[31px] font-medium leading-tight tracking-tight">{track.name}</h1>
            <p className="mt-3 max-w-[65ch] text-[15px] leading-relaxed text-ink-dim">{track.description}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {track.careers.map((c) => (
                <Chip key={c}>{c}</Chip>
              ))}
            </div>
          </div>
          <div className="w-64 space-y-4">
            {app.user.active_track === trackId ? (
              <p className="flex items-center gap-2 text-sm text-go">
                <Check size={16} /> This is your major
              </p>
            ) : (
              <Button
                variant="go"
                className="w-full"
                onClick={async () => {
                  await app.updateUser({ active_track: trackId, onboarded: 1 })
                  app.toast(`Your major is now ${track.name}.`, 'success')
                }}
              >
                Make this my major
              </Button>
            )}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-line bg-panel p-4 text-sm">
              <div>
                <dt className="text-xs text-ink-mute">Rooms</dt>
                <dd>{stats.rooms}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-mute">Modules</dt>
                <dd>{stats.modules}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-mute">Hands-on hours</dt>
                <dd>{stats.hours}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-mute">Total XP</dt>
                <dd>{stats.xp.toLocaleString()}</dd>
              </div>
            </dl>
          </div>
        </header>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <span className="text-sm text-ink-dim">Pace</span>
          <div className="flex gap-1 rounded-lg border border-line bg-panel p-1" role="radiogroup" aria-label="Pace">
            {(Object.keys(PACES) as Pace[]).map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={pace === p}
                onClick={() => void app.updateUser({ pace: p })}
                className={`rounded-md px-3 py-1.5 text-sm transition-colors ${pace === p ? 'bg-raised text-ink' : 'text-ink-dim hover:text-ink'}`}
              >
                {PACES[p].label}
                <span className="ml-1.5 text-xs text-ink-mute">{PACES[p].hoursPerWeek}</span>
              </button>
            ))}
          </div>
          <span className="text-sm text-ink-dim">
            About <span className="text-ink">{totalMonths(track, pace)} months</span> from zero to extreme mastery
          </span>
        </div>

        <ol className="mt-10">
          {timeline.map(({ phase, startMonth, endMonth }, i) => {
            const phaseRooms = rooms.filter((r) => r.phaseIndex === phase.index)
            const done = phaseRooms.filter((r) => app.completedRoomIds.has(r.id)).length
            const isOpen = open.has(phase.id)
            const locked = phase.tier === 'pro' && !app.isPro
            const complete = phaseRooms.length > 0 && done === phaseRooms.length
            return (
              <Fragment key={phase.id}>
              {phase.stage > 0 && phase.stage !== timeline[i - 1]?.phase.stage && (
                <li className="mb-3 mt-9">
                  <h2 className="text-xl font-medium">{STAGES[phase.stage].title}</h2>
                  <p className="mt-0.5 text-sm text-ink-dim">{STAGES[phase.stage].subtitle}</p>
                </li>
              )}
              <li className="group/phase relative mb-4 pl-12">
                <span className="absolute -bottom-8 left-[15px] top-4 w-px bg-line group-last/phase:hidden" aria-hidden="true" />
                <span
                  className={`absolute left-0 top-4 flex h-8 w-8 items-center justify-center rounded-full border text-sm ${
                    complete ? 'border-go bg-go text-chrome' : done > 0 ? 'border-go bg-base text-go' : 'border-line-strong bg-base text-ink-dim'
                  }`}
                >
                  {complete ? <Check size={16} strokeWidth={3} /> : phase.index}
                </span>
                <div className="rounded-lg border border-line bg-panel">
                  <button type="button" onClick={() => toggle(phase.id)} aria-expanded={isOpen} className="flex w-full items-start gap-4 px-5 py-4 text-left">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-mute">
                        <span>Phase {phase.index}</span>
                        <span className="rounded-full bg-raised px-2 py-0.5 text-ink-dim">{phase.level}</span>
                        <span>{monthRange(startMonth, endMonth)}</span>
                      </div>
                      <h3 className="mt-1.5 text-lg font-medium">{phase.title}</h3>
                      <p className="mt-0.5 text-sm text-ink-dim">{phase.subtitle}</p>
                      <div className="mt-3 flex items-center gap-3">
                        <ProgressBar value={phaseRooms.length ? done / phaseRooms.length : 0} className="w-48" label={`${phase.title} progress`} />
                        <span className="text-xs text-ink-mute">
                          {done} of {phaseRooms.length} rooms
                        </span>
                      </div>
                    </div>
                    {phase.tier === 'free' ? (
                      <span className="rounded-full bg-go/15 px-2.5 py-1 text-xs text-go">Free</span>
                    ) : (
                      <span className="flex items-center gap-1 rounded-full bg-medium/15 px-2.5 py-1 text-xs text-medium">
                        <Crown size={12} /> Pro
                      </span>
                    )}
                    <ChevronDown size={18} className={`mt-1 shrink-0 text-ink-mute transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {isOpen && (
                    <div className="border-t border-line px-5 pb-5 pt-4">
                      {locked && (
                        <div className="mb-5 flex items-center justify-between gap-4 rounded-md border border-medium/30 bg-medium/[0.06] px-4 py-3">
                          <p className="text-sm text-ink-dim">
                            This phase is part of Pro Mentor, with step-by-step walkthroughs and unlimited AI tutoring.
                            {!phaseRooms.some((r) => r.playable) && ' Its rooms are still in development.'}
                          </p>
                          <Button variant="go" size="sm" onClick={() => app.openUpgrade(`Phase ${phase.index}`)}>
                            <Crown size={14} /> See Pro Mentor
                          </Button>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-6">
                        <div>
                          <h3 className="text-sm font-medium text-ink-dim">You'll be able to</h3>
                          <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
                            {phase.outcomes.map((o) => (
                              <li key={o} className="flex gap-2.5">
                                <span className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-[2px] ${complete ? 'bg-go' : 'bg-line-strong'}`} aria-hidden="true" />
                                {o}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <h3 className="text-sm font-medium text-ink-dim">Capstone</h3>
                          <p className="mt-2 text-sm leading-relaxed">{phase.capstone}</p>
                          {phase.certs && phase.certs.length > 0 && (
                            <>
                              <h3 className="mt-4 flex items-center gap-1.5 text-sm font-medium text-ink-dim">
                                <Award size={15} /> Prepares you for
                              </h3>
                              <div className="mt-2 flex flex-wrap gap-2">
                                {phase.certs.map((c) => (
                                  <Chip key={c}>{c}</Chip>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="mt-6 space-y-4">
                        {phase.modules.map((m) => (
                          <div key={m.id} className="rounded-md border border-line bg-base/50 px-2 pb-2 pt-4">
                            <div className="px-3">
                              <h3 className="font-medium">{m.title}</h3>
                              <p className="mt-1 text-sm leading-relaxed text-ink-dim">{m.summary}</p>
                              <div className="mt-2.5 flex flex-wrap gap-1.5">
                                {m.topics.map((t) => (
                                  <span key={t} className="rounded bg-raised px-2 py-0.5 text-xs text-ink-dim">
                                    {t}
                                  </span>
                                ))}
                              </div>
                              <p className="mt-3 flex gap-2 text-sm leading-relaxed text-ink-dim">
                                <Shield size={15} className="mt-0.5 shrink-0 text-tool" />
                                <span>
                                  <span className="text-ink">Where security comes in: </span>
                                  {m.security}
                                </span>
                              </p>
                              <p className="mt-2 flex gap-2 text-sm leading-relaxed text-ink-dim">
                                <BookOpen size={15} className="mt-0.5 shrink-0 text-ink-mute" />
                                <span>
                                  Follows the topics of{' '}
                                  {m.sources.map((id, n) => (
                                    <Fragment key={id}>
                                      {n > 0 && ', '}
                                      <button type="button" title={SOURCES[id].title} onClick={() => void openExternal(SOURCES[id].url)} className="text-tool hover:underline">
                                        {SOURCES[id].label}
                                      </button>
                                    </Fragment>
                                  ))}
                                </span>
                              </p>
                            </div>
                            <div className="mt-3">
                              {rooms
                                .filter((r) => r.moduleId === m.id && r.phaseIndex === phase.index)
                                .map((r) => (
                                  <RoomRow key={r.id} room={r} />
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </li>
              </Fragment>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
