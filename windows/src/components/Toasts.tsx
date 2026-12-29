// Short messages in the corner of the window.
import { CircleCheck, Info, TriangleExclamationPoint } from 'lucide-react'
import { useApp } from '../app/context'

export function Toasts() {
  const app = useApp()
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
      {app.toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-panel px-4 py-3 text-sm shadow-xl shadow-black/40 animate-drawer ${
            t.tone === 'success' ? 'border-go/40' : t.tone === 'error' ? 'border-danger/50' : 'border-line'
          }`}
        >
          {t.tone === 'success' ? (
            <CircleCheck size={17} className="mt-px shrink-0 text-go" />
          ) : t.tone === 'error' ? (
            <TriangleExclamationPoint size={17} className="mt-px shrink-0 text-danger" />
          ) : (
            <Info size={17} className="mt-px shrink-0 text-tool" />
          )}
          <span className="text-ink">{t.message}</span>
        </div>
      ))}
    </div>
  )
}
