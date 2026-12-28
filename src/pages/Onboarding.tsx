// First run: name, major and pace. The Major Matcher is one click away for undecided students.
import { Check, Compass } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useApp } from '../app/context'
import { Logo } from '../components/Titlebar'
import { Button, Rich, moveWithArrows } from '../components/ui'
import { PACES, totalMonths, trackStats } from '../data/curriculum'
import { TRACK_ORDER, getTrack } from '../data/majors'
import { REPO_URL } from '../lib/platform'
import type { Pace, TrackId } from '../types/content'

const ROADMAPS = ['One roadmap takes', 'Two roadmaps take', 'Three roadmaps take'][TRACK_ORDER.length - 1]
/** Written out in full, because Tailwind only keeps class names it can read in the source. */
const COLUMNS = ['grid-cols-1', 'grid-cols-2', 'grid-cols-3'][TRACK_ORDER.length - 1]

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-[2.25rem_1fr] gap-x-4">
      <span className="flex h-8 w-8 items-center justify-center rounded-full border border-line-strong text-sm text-ink-dim">{n}</span>
      <div>
        <h2 className="pt-1 text-lg font-medium">{title}</h2>
        <div className="mt-4">{children}</div>
      </div>
    </section>
  )
}

export function Onboarding() {
  const app = useApp()
  const suggested = app.matcher?.recommended ?? null
  const [name, setName] = useState(app.user.display_name === 'Student' ? '' : app.user.display_name)
  const [track, setTrack] = useState<TrackId | null>(app.user.active_track ?? suggested)
  const [pace, setPace] = useState<Pace>(app.user.pace)
  const [busy, setBusy] = useState(false)

  const start = async () => {
    if (!track) return
    setBusy(true)
    await app.updateUser({ display_name: name.trim() || 'Student', active_track: track, pace, onboarded: 1 })
    setBusy(false)
    app.navigate({ name: 'dashboard' })
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-10 pb-20 pt-12">
        <div className="grid grid-cols-[1fr_auto] items-end gap-10">
          <div>
            <Logo size={40} />
            <h1 className="mt-6 max-w-[20ch] text-[39px] font-medium leading-[1.15] tracking-tight">Learn how computers work. Then learn to break in and defend them.</h1>
            <p className="mt-4 max-w-[60ch] text-[17px] leading-relaxed text-ink-dim">
              {ROADMAPS} you from "what is a computer?" to advanced security topics, at a pace of one to three years. Every lab runs inside this app, so there are no virtual
              machines to install.
            </p>
          </div>
          <div aria-hidden="true" className="w-72 rounded-lg border border-line bg-chrome p-4 font-mono text-[13px] leading-6">
            <p>
              <span className="font-semibold text-go">student@cot-lab</span>:<span className="font-semibold text-tool">~</span>$ ls majors/
            </p>
            <p className="whitespace-pre">
              <span className="font-semibold text-tool">{TRACK_ORDER.map((id) => `${id}/`).join('  ')}</span>
            </p>
            <p>
              <span className="font-semibold text-go">student@cot-lab</span>:<span className="font-semibold text-tool">~</span>$ <span className="inline-block h-4 w-2 translate-y-0.5 bg-ink animate-blink" />
            </p>
          </div>
        </div>

        <div className="mt-14 space-y-12">
          <Step n={1} title="What should we call you?">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              // Saved straight away, so a detour through the Major Matcher doesn't lose it.
              onBlur={() => void app.updateUser({ display_name: name.trim() || 'Student' })}
              maxLength={40}
              aria-label="Your first name"
              placeholder="Your first name"
              className="h-11 w-80 rounded-md border border-field bg-chrome px-3.5 text-[15px] text-ink outline-none placeholder:text-ink-mute focus:border-go"
            />
            <p className="mt-2 text-sm text-ink-mute">Optional, and it can be anything. It stays on this computer.</p>
          </Step>

          <Step n={2} title={TRACK_ORDER.length > 1 ? 'Pick your major' : 'Your major'}>
            <div className={`grid gap-4 ${COLUMNS}`} role="radiogroup" aria-label="Major" onKeyDown={moveWithArrows}>
              {TRACK_ORDER.map((id) => {
                const t = getTrack(id)
                const stats = trackStats(id)
                const selected = track === id
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setTrack(id)}
                    className={`relative flex flex-col rounded-lg border bg-card p-5 text-left transition-colors ${selected ? 'border-go' : 'border-line hover:border-line-strong'}`}
                  >
                    <span className="h-1 w-10 rounded-full" style={{ background: t.color }} />
                    <span className="mt-4 text-[17px] font-medium leading-snug">{t.name}</span>
                    <span className="mt-2 text-sm leading-relaxed text-ink-dim">{t.tagline}</span>
                    <span className="mt-4 text-xs leading-relaxed text-ink-mute">Used in: {t.careers.slice(0, 3).join(', ')}</span>
                    <span className="mt-4 text-xs text-ink-mute">
                      {stats.ready} of {stats.rooms} rooms are ready
                    </span>
                    {suggested === id && <span className="mt-3 self-start rounded-full bg-tool/15 px-2 py-0.5 text-xs text-tool">Matcher's pick for you</span>}
                    {selected && (
                      <span className="absolute right-4 top-4 flex h-6 w-6 items-center justify-center rounded-full bg-go text-chrome">
                        <Check size={15} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            <button type="button" onClick={() => app.navigate({ name: 'matcher' })} className="mt-4 flex items-center gap-2 text-sm text-tool hover:underline">
              <Compass size={16} /> {TRACK_ORDER.length > 1 ? 'Not sure? Take the free 30-question Major Matcher' : 'See how well it fits you with the free 30-question Major Matcher'}
            </button>
          </Step>

          <Step n={3} title="How fast do you want to go?">
            <div className="grid grid-cols-3 gap-4" role="radiogroup" aria-label="Pace" onKeyDown={moveWithArrows}>
              {(Object.keys(PACES) as Pace[]).map((p) => {
                const info = PACES[p]
                const selected = pace === p
                return (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setPace(p)}
                    className={`rounded-lg border bg-card px-5 py-4 text-left transition-colors ${selected ? 'border-go' : 'border-line hover:border-line-strong'}`}
                  >
                    <span className="flex items-center justify-between">
                      <span className="font-medium">{info.label}</span>
                      {selected && <Check size={16} className="text-go" />}
                    </span>
                    <span className="mt-1 block text-sm text-ink-dim">{info.hoursPerWeek}</span>
                    <span className="mt-0.5 block text-sm text-ink-mute">
                      {track ? `About ${totalMonths(getTrack(track), p)} months` : info.total}
                    </span>
                  </button>
                )
              })}
            </div>
            <p className="mt-3 text-sm text-ink-mute">{TRACK_ORDER.length > 1 ? 'You can change your major and pace whenever you like.' : 'You can change your pace whenever you like.'}</p>
          </Step>
        </div>

        <div className="mt-12 max-w-[75ch] pl-[3.25rem] text-sm leading-relaxed text-ink-dim">
          <p>
            <Rich text="**This app is for learning only.** It gives you no degree, certificate or academic credit, it doesn't make you an engineer or a computer scientist, and it doesn't promise a job. Only test systems that belong to you or that you have written permission to test." />
          </p>
          <p className="mt-2">
            <Rich text={`Before you start, please read the [terms of use](${REPO_URL}/blob/main/TERMS.md) and the [privacy policy](${REPO_URL}/blob/main/PRIVACY.md).`} />
          </p>
        </div>

        <div className="mt-6 flex items-center gap-4 pl-[3.25rem]">
          <Button variant="go" size="lg" disabled={!track || busy} onClick={() => void start()}>
            Start learning
          </Button>
          {!track && <span className="text-sm text-ink-mute">Pick a major to continue.</span>}
        </div>
      </div>
    </div>
  )
}
