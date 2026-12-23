// App-level dialogs (Pro Mentor upgrade, out of moves) and toasts.
import { Check, CircleCheck, Crown, Info, KeyRound, LoaderCircle, Minus, TriangleExclamationPoint } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../app/context'
import { DAILY_MOVES, FREE_AI_MESSAGES_PER_DAY, PRO_PRICE, STORE_URL } from '../config/economy'
import { applyDiscount, formatPrice } from '../lib/gamification'
import { openExternal } from '../lib/platform'
import { Countdown, MoveBits } from './Moves'
import { Button, Modal } from './ui'

const storeUrl: string = STORE_URL

const FREE_FEATURES = [
  'Phase 0: What is a Computer?',
  "Every major's introductory rooms, with terminal labs",
  'The 30-question Major Matcher',
  'Automated hints',
  `${DAILY_MOVES} moves per day`,
  `${FREE_AI_MESSAGES_PER_DAY} AI tutor messages per day`,
]

const PRO_FEATURES = [
  'Stages 1 to 3 of the 1–3 year roadmaps, at university-degree depth',
  'Unlimited moves',
  'Step-by-step walkthroughs',
  'Unlimited AI tutor',
  "Hard and Insane challenge rooms, as they're released",
  'Everything in Free',
]

function Price({ amount, percent, per }: { amount: number; percent: number; per: string }) {
  return (
    <span className="flex items-baseline gap-2">
      <span className="text-2xl font-medium text-ink">{formatPrice(applyDiscount(amount, percent))}</span>
      {percent > 0 && <span className="text-sm text-ink-mute line-through">{formatPrice(amount)}</span>}
      <span className="text-sm text-ink-dim">/{per}</span>
    </span>
  )
}

export function UpgradeModal() {
  const app = useApp()
  const open = app.modal?.kind === 'upgrade'
  const reason = app.modal?.kind === 'upgrade' ? app.modal.reason : undefined
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState(false)
  const percent = app.discount.percent

  const activate = async () => {
    setBusy(true)
    setError(null)
    const res = await app.activateLicense(key)
    setBusy(false)
    if (!res.ok) setError(res.reason)
    else setKey('')
  }

  return (
    <Modal open={open} onClose={app.closeModal} width="max-w-3xl" labelledBy="upgrade-title">
      <div className="px-8 pb-8 pt-7">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-go/15 text-go">
            <Crown size={22} />
          </span>
          <div>
            <h2 id="upgrade-title" className="text-xl font-medium">
              {reason ? `Pro Mentor includes ${reason}` : 'Upgrade to Pro Mentor'}
            </h2>
            <p className="text-sm text-ink-dim">Learn at your own speed, with the whole roadmap and a tutor that never runs out.</p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-4">
          <div className="rounded-lg border border-line p-5">
            <p className="font-medium">Free Teacher</p>
            <p className="mt-1 text-sm text-ink-dim">What you have now</p>
            <ul className="mt-4 space-y-2 text-sm text-ink-dim">
              {FREE_FEATURES.map((f) => (
                <li key={f} className="flex gap-2">
                  <Minus size={15} className="mt-0.5 shrink-0 text-ink-mute" />
                  {f}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border border-go/50 bg-go/[0.04] p-5">
            <p className="font-medium text-go">Pro Mentor</p>
            <div className="mt-2 flex flex-wrap items-end gap-x-5 gap-y-1">
              <Price amount={PRO_PRICE.yearly} percent={percent} per="year" />
              <span className="text-sm text-ink-mute">or {formatPrice(applyDiscount(PRO_PRICE.monthly, percent))}/month</span>
            </div>
            {percent > 0 && <p className="mt-1 text-xs text-go">Your {percent}% learning discount is applied.</p>}
            <ul className="mt-4 space-y-2 text-sm">
              {PRO_FEATURES.map((f) => (
                <li key={f} className="flex gap-2">
                  <Check size={15} className="mt-0.5 shrink-0 text-go" />
                  {f}
                </li>
              ))}
            </ul>
            <Button
              variant="go"
              size="lg"
              className="mt-5 w-full"
              onClick={() => {
                if (storeUrl) void openExternal(`${storeUrl}${storeUrl.includes('?') ? '&' : '?'}discount=${percent}`)
                else setNotice(true)
              }}
            >
              Get Pro Mentor
            </Button>
            {notice && (
              <p className="mt-3 flex gap-2 text-xs text-ink-dim">
                <Info size={14} className="mt-0.5 shrink-0 text-tool" />
                Online checkout isn't connected in this build. If your school or the publisher gave you a license key, enter it below.
              </p>
            )}
          </div>
        </div>

        <div className="mt-6 rounded-lg border border-line bg-base/60 p-5">
          <label htmlFor="license-key" className="flex items-center gap-2 text-sm font-medium">
            <KeyRound size={16} className="text-ink-dim" /> Have a license key?
          </label>
          <div className="mt-3 flex gap-2">
            <input
              id="license-key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || !key.trim()) return
                e.preventDefault()
                void activate()
              }}
              placeholder="COT1.…"
              spellCheck={false}
              className="h-10 min-w-0 flex-1 rounded-md border border-line-strong bg-chrome px-3 font-mono text-sm text-ink outline-none placeholder:text-ink-mute focus:border-go"
            />
            <Button variant="tool" size="md" className="h-10" disabled={!key.trim() || busy} onClick={activate}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
              Activate
            </Button>
          </div>
          {error && (
            <p role="alert" className="mt-2 flex gap-2 text-sm text-[#fca5a5]">
              <TriangleExclamationPoint size={15} className="mt-0.5 shrink-0" />
              {error}
            </p>
          )}
          <p className="mt-2 text-xs text-ink-mute">Keys are checked on this computer. Nothing is sent anywhere.</p>
        </div>
      </div>
    </Modal>
  )
}

export function OutOfMovesModal() {
  const app = useApp()
  const open = app.modal?.kind === 'out-of-moves'
  return (
    <Modal open={open} onClose={app.closeModal} width="max-w-md" labelledBy="moves-title">
      <div className="px-7 pb-7 pt-8 text-center">
        <div className="flex justify-center">
          <MoveBits left={0} size="lg" />
        </div>
        <h2 id="moves-title" className="mt-5 text-xl font-medium">
          You've used today's moves
        </h2>
        <p className="mt-2 text-sm text-ink-dim">
          They refill at midnight, in <Countdown className="text-ink" />.
        </p>
        <p className="mt-4 text-sm text-ink-dim">
          You can still read every task, reveal hints and keep working in labs you already opened today. Submitting answers, unlocking tasks early and opening a new lab use moves.
        </p>
        <div className="mt-6 flex flex-col gap-2">
          <Button variant="go" size="lg" onClick={() => app.openUpgrade('unlimited moves')}>
            <Crown size={16} /> Get unlimited moves
          </Button>
          <Button variant="quiet" onClick={app.closeModal}>
            Keep reading
          </Button>
        </div>
      </div>
    </Modal>
  )
}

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
