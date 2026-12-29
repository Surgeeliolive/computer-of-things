import { Bot, CircleCheck, Code, Eye, EyeOff, KeyRound, LoaderCircle, TriangleExclamationPoint, User } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../app/context'
import { LegalLink } from '../components/Legal'
import { Button, Modal, Rich, moveWithArrows } from '../components/ui'
import { PACES } from '../data/curriculum'
import { TRACK_ORDER, getTrack } from '../data/majors'
import { PROVIDERS, chat, readProviderConfig, type ProviderId } from '../lib/ai/providers'
import * as repo from '../lib/db/repo'
import { REPO_URL, isTauri } from '../lib/platform'
import { clearConversations } from '../room/conversations'
import { clearLabSessions } from '../room/labSession'
import type { Pace, TrackId } from '../types/content'

const APP_VERSION = '1.1.1'

const inputClass =
  'h-10 w-full rounded-md border border-field bg-chrome px-3 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-go disabled:opacity-60'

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
    try {
      await app.setSetting('ai.provider', provider)
      for (const [k, v] of Object.entries(fields)) await app.setSetting(k, v.trim())
      setFields({})
      app.toast('AI tutor settings saved.', 'success')
    } catch (e) {
      setTest({ state: 'error', text: `Couldn't save: ${e instanceof Error ? e.message : String(e)}` })
    }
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
      </p>
      <div className="mt-5 grid grid-cols-2 gap-3" role="radiogroup" aria-label="AI provider" onKeyDown={moveWithArrows}>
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
            <Field label="API key" hint={isTauri() ? 'Encrypted by Windows and stored only on this computer. It is sent only to the provider.' : 'Stored in this browser without encryption. It is sent only to the provider.'}>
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

      {(provider === 'anthropic' || provider === 'openai') && (
        <p className="mt-5 max-w-[75ch] text-sm leading-relaxed text-ink-dim">
          <Rich text="**What you share:** each message you send goes to the provider together with the conversation, the room and task you are on, and the last lines of the practice terminal. Your name is not sent. The provider's own terms, minimum age and prices apply." />{' '}
          The <LegalLink doc="privacy" /> has the details.
        </p>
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
        <p role="alert" className="mt-3 flex gap-2 text-sm text-[#ffb3b3]">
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
          <p className="mt-0.5 text-xs text-ink-mute">Clears your XP, streaks, answers, major and Matcher results. Your name and AI settings stay.</p>
        </div>
        <Button variant="danger" size="sm" onClick={() => setConfirm(true)}>
          Reset progress
        </Button>
      </div>
      <Modal open={confirm} onClose={close} title="Reset all progress?" labelledBy="reset-title">
        <div className="px-6 pb-6 pt-3">
          <p className="text-sm leading-relaxed text-ink-dim">
            This permanently deletes your XP ({app.user.total_xp.toLocaleString()}), your {app.streakDays}-day streak, every answer and your Matcher results. It can't be undone.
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
                await repo.resetProgress(app.db)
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

function About() {
  const file = (name: string) => `${REPO_URL}/blob/main/${name}`
  return (
    <Section id="about" icon={<Code size={18} />} title="Free and open source">
      <p className="mb-3 max-w-[70ch] text-sm leading-relaxed text-ink-dim">
        <Rich text="**This app is for learning only.** It gives you no degree, certificate or academic credit, it doesn't make you an engineer or a computer scientist, and it doesn't promise a job." />
      </p>
      <p className="mb-3 max-w-[70ch] text-sm leading-relaxed text-ink-dim">
        <Rich text="**Made with the help of AI.** The code and the lessons were made with Claude, an AI by Anthropic. Lessons can contain mistakes, so check important things in the official documentation." />
      </p>
      <p className="max-w-[70ch] text-sm leading-relaxed text-ink-dim">
        <Rich
          text={`Every room, walkthrough and lab is free, with no daily limits and no account. You can read, change and share the code: it's [on GitHub](${REPO_URL}), and that's also the place to [report a mistake](${REPO_URL}/issues) or suggest a room. See [what's new and older versions](${REPO_URL}/releases).`}
        />
      </p>
      <p className="mt-3 text-sm text-ink-dim">
        <LegalLink doc="terms">Terms of use</LegalLink>, <LegalLink doc="privacy">privacy and cookies</LegalLink>,{' '}
        <Rich text={`[license](${file('LICENSE')}), [licenses of the parts we use](${file('windows/THIRD-PARTY-NOTICES.txt')})`} />
      </p>
    </Section>
  )
}

export function Settings({ section }: { section?: 'tutor' }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (section) ref.current?.querySelector(`#${section}`)?.scrollIntoView({ block: 'start' })
  }, [section])
  return (
    <div ref={ref} className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 px-8 pb-20 pt-9">
        <h1 className="text-[31px] font-medium tracking-tight">Settings</h1>
        <Profile />
        <Tutor />
        <Data />
        <About />
        <p className="text-xs text-ink-mute">
          Computer of Things {APP_VERSION}, {isTauri() ? 'desktop app' : 'browser preview'}. Labs are simulations that run on your computer.
        </p>
        <p className="max-w-[90ch] text-xs leading-relaxed text-ink-mute">
          The roadmaps follow the topics of open syllabuses, named and linked under each module. Every lesson, question and lab is written for this app. Computer of Things is
          independent: it isn't affiliated with or endorsed by The Open University, MIT, NIST, MITRE, OWASP or any other organisation named here.
        </p>
      </div>
    </div>
  )
}
