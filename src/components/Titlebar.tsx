// Custom dark Windows titlebar: navigation, streak, major selector and window controls.
import { Check, ChevronDown, Compass, Copy, Flame, LayoutDashboard, Map as MapIcon, Minus, Settings, Square, X } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useApp, type Route } from '../app/context'
import { TRACK_ORDER, getTrack } from '../data/majors'
import { streakAtRisk } from '../lib/gamification'
import { isTauri } from '../lib/platform'
import { useDismiss } from './ui'

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="7" fill="#16223a" />
      <g stroke="#88cc14" strokeWidth="1.6" strokeLinecap="round">
        <path d="M12 5v3M16 5v3M20 5v3M12 24v3M16 24v3M20 24v3M5 12h3M5 16h3M5 20h3M24 12h3M24 16h3M24 20h3" />
      </g>
      <rect x="8.5" y="8.5" width="15" height="15" rx="2.5" fill="#111927" stroke="#9ad81f" strokeWidth="1.4" />
      <path d="M12.2 13l3 3-3 3" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16.6 19.2h3.4" stroke="#88cc14" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

/** A titlebar button with a panel. The outside-click area includes the button, so clicking it again closes the panel. */
function Popover({
  label,
  triggerClass,
  trigger,
  width = 'w-80',
  children,
}: {
  label: string
  triggerClass: string
  trigger: ReactNode
  width?: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`flex h-7 items-center rounded-md px-2 hover:bg-raised ${open ? 'bg-raised' : ''} ${triggerClass}`}
      >
        {trigger}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={label}
          className={`absolute right-0 top-[calc(100%+6px)] z-40 ${width} whitespace-normal rounded-lg border border-line bg-panel p-4 text-sm shadow-2xl shadow-black/60 animate-fade`}
        >
          {children(close)}
        </div>
      )}
    </div>
  )
}

function StreakPill() {
  const app = useApp()
  const days = app.streakDays
  const risk = streakAtRisk(app.streak, app.today)
  const activeToday = app.streak.lastActiveDay === app.today
  return (
    <Popover
      label={`${days}-day streak`}
      width="w-72"
      triggerClass="gap-1.5"
      trigger={
        <>
          <Flame size={16} className={activeToday ? 'fill-[#f97316] text-[#fb923c]' : days > 0 ? 'text-[#fb923c]' : 'text-ink-mute'} />
          <span className={`text-xs ${days > 0 ? 'text-ink' : 'text-ink-mute'}`}>{days}</span>
        </>
      }
    >
      {() => (
        <>
          <p className="font-medium text-ink">{days > 0 ? `${days}-day streak` : 'No streak yet'}</p>
          <p className="mt-1 text-ink-dim">
            {activeToday
              ? 'Today counts. Come back tomorrow to keep it going.'
              : risk
                ? 'Solve a question or open a lab today to keep your streak alive.'
                : 'Solve a question or open a lab to start a streak.'}
          </p>
          <p className="mt-3 text-xs text-ink-mute">
            Longest streak: {app.streak.longest} {app.streak.longest === 1 ? 'day' : 'days'}
          </p>
        </>
      )}
    </Popover>
  )
}

function MajorSelector() {
  const app = useApp()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  const active = app.user.active_track ? getTrack(app.user.active_track) : null
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex h-7 items-center gap-2 rounded-md border border-line px-2.5 text-xs hover:border-line-strong hover:bg-raised"
      >
        <span className="h-2 w-2 rounded-full" style={{ background: active?.color ?? '#6f7a8c' }} />
        <span className="text-ink">{active ? active.short : 'Choose major'}</span>
        <ChevronDown size={14} className="text-ink-mute" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-40 w-80 overflow-hidden whitespace-normal rounded-lg border border-line bg-panel py-1.5 shadow-2xl shadow-black/60 animate-fade">
          {TRACK_ORDER.map((id) => {
            const t = getTrack(id)
            const selected = app.user.active_track === id
            return (
              <button
                key={id}
                role="menuitemradio"
                aria-checked={selected}
                type="button"
                onClick={async () => {
                  setOpen(false)
                  if (!selected) {
                    await app.updateUser({ active_track: id, onboarded: 1 })
                    app.toast(`Your roadmap is now ${t.name}.`, 'success')
                  }
                }}
                className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left -outline-offset-2 hover:bg-raised"
              >
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: t.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-ink">{t.name}</span>
                  <span className="block text-xs text-ink-mute">{t.tagline}</span>
                </span>
                {selected && <Check size={15} className="mt-1 text-go" />}
              </button>
            )
          })}
          <div className="mx-3 my-1.5 border-t border-line" />
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              app.navigate({ name: 'matcher' })
            }}
            className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-sm text-tool -outline-offset-2 hover:bg-raised"
          >
            <Compass size={15} /> {TRACK_ORDER.length > 1 ? 'Not sure? Take the Major Matcher' : 'Take the Major Matcher'}
          </button>
        </div>
      )}
    </div>
  )
}

export function WindowControls() {
  const [maximized, setMaximized] = useState(false)
  const desktop = isTauri()
  useEffect(() => {
    if (!desktop) return
    let unlisten: (() => void) | undefined
    let alive = true
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      const w = getCurrentWindow()
      setMaximized(await w.isMaximized())
      const off = await w.onResized(async () => setMaximized(await w.isMaximized()))
      if (alive) unlisten = off
      else off()
    })
    return () => {
      alive = false
      unlisten?.()
    }
  }, [desktop])
  const act = (fn: 'minimize' | 'toggleMaximize' | 'close') => async () => {
    if (!desktop) return
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    await getCurrentWindow()[fn]()
  }
  const base = 'flex h-10 w-[46px] items-center justify-center text-ink-dim transition-colors'
  const hint = desktop ? undefined : 'Window controls work in the desktop app'
  return (
    <div className="flex h-full">
      <button type="button" aria-label="Minimize" title={hint} onClick={act('minimize')} className={`${base} hover:bg-raised hover:text-ink`}>
        <Minus size={16} />
      </button>
      <button type="button" aria-label={maximized ? 'Restore' : 'Maximize'} title={hint} onClick={act('toggleMaximize')} className={`${base} hover:bg-raised hover:text-ink`}>
        {maximized ? <Copy size={13} className="-scale-x-100" /> : <Square size={13} />}
      </button>
      <button type="button" aria-label="Close" title={hint} onClick={act('close')} className={`${base} hover:bg-[#e81123] hover:text-white`}>
        <X size={17} />
      </button>
    </div>
  )
}

const NAV: { label: string; route: Route; icon: typeof LayoutDashboard; match: Route['name'][] }[] = [
  { label: 'Dashboard', route: { name: 'dashboard' }, icon: LayoutDashboard, match: ['dashboard'] },
  { label: 'Roadmap', route: { name: 'roadmap' }, icon: MapIcon, match: ['roadmap', 'room'] },
  { label: 'Major Matcher', route: { name: 'matcher' }, icon: Compass, match: ['matcher'] },
]

export function Titlebar() {
  const app = useApp()
  return (
    // Labels never wrap. When the window is narrow, the icons beside the page names go first.
    <header data-tauri-drag-region className="relative z-30 flex h-10 shrink-0 items-center whitespace-nowrap border-b border-line/60 bg-chrome pl-3">
      <button type="button" onClick={() => app.navigate({ name: 'dashboard' })} className="flex items-center gap-2 rounded-md py-1 pl-0.5 pr-2 hover:bg-raised" aria-label="Computer of Things home">
        <Logo />
        <span className="text-[13px] font-medium tracking-tight text-ink">Computer of Things</span>
      </button>
      <nav className="ml-4 flex h-full items-stretch max-[1180px]:ml-1" aria-label="Main">
        {NAV.map((item) => {
          const active = item.match.includes(app.route.name)
          const Icon = item.icon
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => app.navigate(item.route)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex items-center gap-1.5 px-3 text-[13px] transition-colors max-[1180px]:px-2 ${active ? 'text-ink' : 'text-ink-mute hover:text-ink'}`}
            >
              <Icon size={15} className="max-[1180px]:hidden" />
              {item.label}
              {active && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-go max-[1180px]:inset-x-2" />}
            </button>
          )
        })}
      </nav>
      <div data-tauri-drag-region className="h-full min-w-6 flex-1" />
      <div className="flex items-center gap-1 pr-1.5">
        <StreakPill />
        <div className="mx-1 h-5 w-px bg-line" />
        <MajorSelector />
        <button
          type="button"
          aria-label="Settings"
          onClick={() => app.navigate({ name: 'settings' })}
          className={`ml-0.5 flex h-7 w-7 items-center justify-center rounded-md hover:bg-raised ${app.route.name === 'settings' ? 'text-ink' : 'text-ink-mute'}`}
        >
          <Settings size={16} />
        </button>
      </div>
      <WindowControls />
    </header>
  )
}
