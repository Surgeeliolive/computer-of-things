import { TriangleExclamationPoint } from 'lucide-react'
import type { ReactNode } from 'react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { AcceptTerms } from '../components/Legal'
import { Toasts } from '../components/Toasts'
import { Logo, Titlebar, WindowControls } from '../components/Titlebar'
import { Button } from '../components/ui'
import { ACCEPTED_KEY, hasAccepted } from '../lib/legal'
import { Dashboard } from '../pages/Dashboard'
import { Matcher } from '../pages/Matcher'
import { Onboarding } from '../pages/Onboarding'
import { Roadmap } from '../pages/Roadmap'
import { Settings } from '../pages/Settings'
import { RoomPage } from '../room/RoomPage'
import { useApp } from './context'
import { AppProvider } from './store'

/** A whole window with its own title bar, for when the real one can't be drawn. */
function BareWindow({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div data-tauri-drag-region className="flex h-10 shrink-0 items-center justify-between bg-chrome pl-3">
        <Logo />
        <WindowControls />
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  )
}

function Problem({ title, text, detail, children }: { title: string; text: string; detail: string; children: ReactNode }) {
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <TriangleExclamationPoint size={28} className="text-warn" />
      <h1 className="text-xl font-medium">{title}</h1>
      <p className="max-w-md text-sm leading-relaxed text-ink-dim">{text}</p>
      <p className="selectable max-w-xl break-words font-mono text-xs text-ink-mute">{detail}</p>
      <div className="mt-2 flex gap-3">{children}</div>
    </div>
  )
}

const reload = (variant: 'tool' | 'ghost') => (
  <Button variant={variant} onClick={() => window.location.reload()}>
    Reload the app
  </Button>
)

function Splash({ error }: { error: string | null }) {
  return (
    <BareWindow>
      {error ? (
        <Problem title="Your progress couldn't be loaded" text="Reload the app. If this keeps happening, check that the disk isn't full." detail={error}>
          {reload('tool')}
        </Problem>
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-4">
          <Logo size={56} />
          <p className="text-sm text-ink-dim">Loading your progress…</p>
        </div>
      )}
    </BareWindow>
  )
}

function Page() {
  const app = useApp()
  const r = app.route
  switch (r.name) {
    case 'dashboard':
      return app.user.onboarded ? <Dashboard /> : <Onboarding />
    case 'roadmap':
      return <Roadmap initialTrack={r.track} />
    case 'matcher':
      return <Matcher />
    case 'room':
      return <RoomPage key={r.roomId} roomId={r.roomId} />
    case 'settings':
      return <Settings section={r.section} />
  }
}

/** The current page. A crash in one leaves the title bar working, and moving to another page clears it. */
function Pages() {
  const { route } = useApp()
  return (
    <ErrorBoundary
      key={route.name === 'room' ? route.roomId : route.name}
      fallback={(error, retry) => (
        <Problem title="This page stopped working" text="Everything you'd finished is saved. Try the page again, or open another one from the top bar." detail={error.message}>
          <Button variant="tool" onClick={retry}>
            Try again
          </Button>
          {reload('ghost')}
        </Problem>
      )}
    >
      <Page />
    </ErrorBoundary>
  )
}

/** Nothing else opens before the terms are accepted. */
function Main() {
  const app = useApp()
  if (!hasAccepted(app.settings[ACCEPTED_KEY])) {
    return (
      <BareWindow>
        <AcceptTerms />
      </BareWindow>
    )
  }
  return (
    <div className="flex h-full flex-col">
      <Titlebar />
      <main className="relative min-h-0 flex-1">
        <Pages />
      </main>
      <Toasts />
    </div>
  )
}

export function App() {
  return (
    <ErrorBoundary
      fallback={(error) => (
        <BareWindow>
          <Problem title="Computer of Things stopped working" text="Everything you'd finished is saved. Reloading usually fixes this." detail={error.message}>
            {reload('tool')}
          </Problem>
        </BareWindow>
      )}
    >
      <AppProvider fallback={(error) => <Splash error={error} />}>
        <Main />
      </AppProvider>
    </ErrorBoundary>
  )
}
