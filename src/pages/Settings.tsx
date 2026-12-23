import { Bot, CircleCheck, Crown, Eye, EyeOff, KeyRound, LoaderCircle, TriangleExclamationPoint, User } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../app/context'
import { Button, Modal } from '../components/ui'
import { DAILY_MOVES, FREE_AI_MESSAGES_PER_DAY } from '../config/economy'
import { PACES } from '../data/curriculum'
import { TRACK_ORDER, getTrack } from '../data/majors'
import { PROVIDERS, chat, readProviderConfig, type ProviderId } from '../lib/ai/providers'
import * as repo from '../lib/db/repo'
import { isTauri } from '../lib/platform'
import { clearConversations } from '../room/conversations'
import { clearLabSessions } from '../room/labSession'
import type { Pace, TrackId } from '../types/content'

const APP_VERSION = '0.1.0'

const inputClass =
  'h-10 w-full rounded-md border border-line-strong bg-chrome px-3 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-go disabled:opacity-60'

function Section({ id, icon, title, children }: { id: string; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 rounded-lg border border-line bg-panel p-6">
      <h2 className="flex items-center gap-2.5 text-lg font-medium">
        <span className="text-ink-dim">{icon}</span>
        {title}
      </h2>
      <div className="mt-5">{children}</div>
    </section>
  )
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm text-ink-dim">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="mt-1.5 block text-xs leading-relaxed text-ink-mute">{hint}</span>}
    </label>
  )
}

/** '2027-12-21' in the learner's own date style. */
const formatDay = (day: string) => new Date(`${day}T00:00`).toLocaleDateString(undefined, { dateStyle: 'long' })

function Profile() {
  const app = useApp()
  const [name, setName] = useState(app.user.display_name)
  const dirty = name.trim() !== app.user.display_name && name.trim().length > 0
  return (
    <Section id="profile" icon={<User size={18} />} title="Profile">
      <div className="grid grid-cols-[1fr_1.45fr_1fr] gap-4">
        <Field label="Name">
          <div className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={inputClass} />
            {dirty && (
              <Button
                variant="go"
                className="h-10"
                onClick={async () => {
                  await app.updateUser({ display_name: name.trim() })
                  app.toast('Name saved.', 'success')
                }}
              >
                Save
              </Button>
            )}
          </div>
        </Field>
        <Field label="Major">
          <select value={app.user.active_track ?? ''} onChange={(e) => void app.updateUser({ active_track: e.target.value as TrackId, onboarded: 1 })} className={inputClass}>
            {!app.user.active_track && (
              <option value="" disabled>
                Not chosen yet
              </option>
            )}
            {TRACK_ORDER.map((id) => (
              <option key={id} value={id}>
                {getTrack(id).name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Pace">
          <select value={app.user.pace} onChange={(e) => void app.updateUser({ pace: e.target.value as Pace })} className={inputClass}>
            {(Object.keys(PACES) as Pace[]).map((p) => (
              <option key={p} value={p}>
                {PACES[p].label} ({PACES[p].hoursPerWeek})
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Section>
  )
}

function Plan() {
  const app = useApp()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  return (
    <Section id="license" icon={<Crown size={18} />} title="Plan and license">
      {app.isPro ? (
        <div className="flex items-center justify-between gap-6">
          <div>
            <p className="flex items-center gap-2 font-medium text-go">
              <CircleCheck size={17} /> Pro Mentor
            </p>
            <p className="mt-1 text-sm text-ink-dim">
              Licensed to {app.user.license_holder ?? 'you'}
              {app.user.license_expires_at ? `, valid until ${formatDay(app.user.license_expires_at)}` : ', no expiry date'}.
            </p>
          </div>
          <Button variant="danger" size="sm" onClick={() => setConfirm(true)}>
            Remove license from this computer
          </Button>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-6">
            <div>
              <p className="font-medium">Free Teacher</p>
              <p className="mt-1 text-sm text-ink-dim">Phase 0, every major's introductory rooms, the Major Matcher, automated hints and {DAILY_MOVES} moves a day.</p>
            </div>
            <Button variant="go" size="sm" onClick={() => app.openUpgrade()}>
              <Crown size={14} /> See Pro Mentor
            </Button>
          </div>
          <div className="mt-5 border-t border-line pt-5">
            <Field label="License key" hint="Keys are verified on this computer; nothing is sent anywhere.">
              <div className="flex gap-2">
                <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="COT1.…" spellCheck={false} className={`${inputClass} font-mono`} />
                <Button
                  variant="tool"
                  className="h-10"
                  disabled={!key.trim() || busy}
                  onClick={async () => {
                    setBusy(true)
                    setError(null)
                    const res = await app.activateLicense(key)
                    setBusy(false)
                    if (!res.ok) setError(res.reason)
                    else setKey('')
                  }}
                >
                  {busy && <LoaderCircle size={15} className="animate-spin" />}
                  Activate
                </Button>
              </div>
            </Field>
            {error && (
              <p role="alert" className="mt-2 flex gap-2 text-sm text-[#fca5a5]">
                <TriangleExclamationPoint size={15} className="mt-0.5 shrink-0" />
                {error}
              </p>
            )}
          </div>
        </>
      )}
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Remove the license?" labelledBy="remove-license">
        <div className="px-6 pb-6 pt-3">
          <p className="text-sm leading-relaxed text-ink-dim">This computer goes back to the Free plan. Your progress stays. You can activate the same key again later.</p>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="quiet" onClick={() => setConfirm(false)} data-autofocus>
              Keep Pro Mentor
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                setConfirm(false)
                await app.deactivateLicense()
              }}
            >
              Remove license
            </Button>
          </div>
        </div>
      </Modal>
    </Section>
  )
}

function Tutor() {
  const app = useApp()
  const saved = readProviderConfig(app.settings)
  const [provider, setProvider] = useState<ProviderId>(saved.provider)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [showKey, setShowKey] = useState(false)
  const [test, setTest] = useState<{ state: 'idle' | 'busy' | 'ok' | 'error'; text?: string }>({ state: 'idle' })

  const get = (field: 'apiKey' | 'model' | 'baseUrl') => {
    if (provider === 'off') return ''
    const k = `ai.${provider}.${field}`
    return fields[k] ?? app.settings[k] ?? ''
  }
  const set = (field: 'apiKey' | 'model' | 'baseUrl', value: string) => {
    if (provider === 'off') return
    setFields((f) => ({ ...f, [`ai.${provider}.${field}`]: value }))
    setTest({ state: 'idle' })
  }
  const dirty = provider !== saved.provider || Object.entries(fields).some(([k, v]) => (app.settings[k] ?? '') !== v)

  const save = async () => {
    await app.setSetting('ai.provider', provider)
    for (const [k, v] of Object.entries(fields)) await app.setSetting(k, v.trim())
    setFields({})
    app.toast('AI tutor settings saved.', 'success')
  }

  const runTest = async () => {
    if (provider === 'off') return
    setTest({ state: 'busy' })
    const d = PROVIDERS[provider]
    try {
      const reply = await chat(
        { provider, apiKey: get('apiKey'), model: get('model') || d.model, baseUrl: (get('baseUrl') || d.baseUrl).replace(/\/+$/, '') },
        'You are a connection test. Reply with exactly: Ready.',
        [{ role: 'user', content: 'Are you there?' }],
      )
      setTest({ state: 'ok', text: reply.slice(0, 120) })
    } catch (e) {
      setTest({ state: 'error', text: e instanceof Error ? e.message : String(e) })
    }
  }

  const options: { id: ProviderId; label: string; text: string }[] = [
    { id: 'off', label: 'Offline hints only', text: 'No account needed. Explains common errors and walks through each room’s hints.' },
    { id: 'anthropic', label: 'Claude', text: 'Uses your Anthropic API key.' },
    { id: 'openai', label: 'OpenAI or compatible', text: 'Any service with an OpenAI-style chat API.' },
    { id: 'ollama', label: 'Ollama', text: 'Runs a model on this computer. Works offline.' },
  ]

  return (
    <Section id="tutor" icon={<Bot size={18} />} title="AI tutor">
      <p className="max-w-[70ch] text-sm leading-relaxed text-ink-dim">
        The tutor explains concepts, breaks down error messages and gives step-by-step hints. It never gives away answers or flags: rooms don't contain the answers in a
        readable form, and replies are checked before you see them.
        {!app.isPro && ` On the Free plan you get ${FREE_AI_MESSAGES_PER_DAY} AI messages a day, then the offline hints take over.`}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-3" role="radiogroup" aria-label="AI provider">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={provider === o.id}
            onClick={() => {
              setProvider(o.id)
              setTest({ state: 'idle' })
            }}
            className={`flex flex-col rounded-lg border px-4 py-3 text-left transition-colors ${provider === o.id ? 'border-go bg-go/[0.05]' : 'border-line hover:border-line-strong'}`}
          >
            <span className="block text-sm font-medium">{o.label}</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-ink-mute">{o.text}</span>
          </button>
        ))}
      </div>

      {provider !== 'off' && (
        <div className="mt-5 grid grid-cols-2 gap-4">
          {PROVIDERS[provider].needsKey && (
            <Field label="API key" hint="Stored only on this computer. Messages go straight from here to the provider.">
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={get('apiKey')}
                  onChange={(e) => set('apiKey', e.target.value)}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={provider === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
                  className={`${inputClass} pr-10 font-mono`}
                />
                <button
                  type="button"
                  aria-label={showKey ? 'Hide key' : 'Show key'}
                  onClick={() => setShowKey((s) => !s)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-mute hover:text-ink"
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
          )}
          <Field label="Model" hint={provider === 'ollama' ? <>Download it first with <code className="inline-code">ollama pull {get('model') || PROVIDERS.ollama.model}</code>.</> : undefined}>
            {PROVIDERS[provider].models.length ? (
              <select value={get('model') || PROVIDERS[provider].model} onChange={(e) => set('model', e.target.value)} className={inputClass}>
                {PROVIDERS[provider].models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            ) : (
              <input value={get('model')} onChange={(e) => set('model', e.target.value)} placeholder={PROVIDERS[provider].model} className={`${inputClass} font-mono`} />
            )}
          </Field>
          {provider !== 'anthropic' && (
            <Field label="Base URL">
              <input value={get('baseUrl')} onChange={(e) => set('baseUrl', e.target.value)} placeholder={PROVIDERS[provider].baseUrl} className={`${inputClass} font-mono`} />
            </Field>
          )}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button variant="go" disabled={!dirty} onClick={() => void save()}>
          Save changes
        </Button>
        {provider !== 'off' && (
          <Button variant="ghost" disabled={test.state === 'busy'} onClick={() => void runTest()}>
            {test.state === 'busy' && <LoaderCircle size={15} className="animate-spin" />}
            Test connection
          </Button>
        )}
        {test.state === 'ok' && (
          <span className="flex items-center gap-1.5 text-sm text-go">
            <CircleCheck size={15} /> Connected. The model replied “{test.text}”
          </span>
        )}
      </div>
      {test.state === 'error' && (
        <p role="alert" className="mt-3 flex gap-2 text-sm text-[#fca5a5]">
          <TriangleExclamationPoint size={15} className="mt-0.5 shrink-0" />
          {test.text}
        </p>
      )}
    </Section>
  )
}

function Data() {
  const app = useApp()
  const [confirm, setConfirm] = useState(false)
  const [typed, setTyped] = useState('')
  const close = () => {
    setConfirm(false)
    setTyped('')
  }
  return (
    <Section id="data" icon={<KeyRound size={18} />} title="Your data">
      <p className="max-w-[70ch] text-sm leading-relaxed text-ink-dim">
        {isTauri()
          ? 'Your progress is saved in a database on this computer. Nothing is uploaded.'
          : 'This is the browser preview: progress is saved in this browser only. The desktop app keeps it in a database on your computer.'}
      </p>
      <div className="mt-5 flex items-center justify-between gap-6 rounded-md border border-danger/30 px-4 py-3">
        <div>
          <p className="text-sm font-medium">Reset my progress</p>
          <p className="mt-0.5 text-xs text-ink-mute">Clears your XP, streaks, answers, major and Matcher results. Your name, license and AI settings stay.</p>
        </div>
        <Button variant="danger" size="sm" onClick={() => setConfirm(true)}>
          Reset progress
        </Button>
      </div>
      <Modal open={confirm} onClose={close} title="Reset all progress?" labelledBy="reset-title">
        <div className="px-6 pb-6 pt-3">
          <p className="text-sm leading-relaxed text-ink-dim">
            This permanently deletes your XP ({app.user.total_xp.toLocaleString()}), your {app.streakDays}-day streak, every answer and your Matcher results. It can't be undone.
            {!app.isPro && ' Moves you used today still count.'}
          </p>
          <div className="mt-5">
            <Field label="Type RESET to confirm">
              <input value={typed} onChange={(e) => setTyped(e.target.value)} className={`${inputClass} font-mono`} autoComplete="off" spellCheck={false} data-autofocus />
            </Field>
          </div>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="quiet" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={typed !== 'RESET'}
              onClick={async () => {
                close()
                await repo.resetProgress(app.db, app.today)
                clearLabSessions()
                clearConversations()
                await app.refresh()
                app.toast('Progress reset. Welcome back to the start.')
                app.navigate({ name: 'dashboard' })
              }}
            >
              Delete my progress
            </Button>
          </div>
        </div>
      </Modal>
    </Section>
  )
}

export function Settings({ section }: { section?: 'tutor' | 'license' }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (section) ref.current?.querySelector(`#${section}`)?.scrollIntoView({ block: 'start' })
  }, [section])
  return (
    <div ref={ref} className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 px-8 pb-20 pt-9">
        <h1 className="text-[31px] font-medium tracking-tight">Settings</h1>
        <Profile />
        <Plan />
        <Tutor />
        <Data />
        <p className="text-xs text-ink-mute">
          Computer of Things {APP_VERSION}, {isTauri() ? 'desktop app' : 'browser preview'}. Labs are simulations that run on your computer.
        </p>
        <p className="max-w-[90ch] text-xs leading-relaxed text-ink-mute">
          The roadmaps follow the topics of open syllabuses, named and linked under each module. Every lesson, question and lab is written for this app. Computer of Things is
          independent: it isn't affiliated with or endorsed by The Open University, MIT, NIST, MITRE, OWASP or any other organisation named here, and it awards no academic credit.
        </p>
      </div>
    </div>
  )
}
