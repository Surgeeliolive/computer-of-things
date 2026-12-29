// Chat with the configured model: Claude, any OpenAI-compatible endpoint, or a local Ollama model.
// The learner brings their own key; it is stored on this computer and sent only to that provider.
import { isTauri } from '../platform'

export type ProviderId = 'off' | 'anthropic' | 'openai' | 'ollama'

export interface ProviderConfig {
  provider: ProviderId
  apiKey: string
  model: string
  baseUrl: string
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

interface ProviderInfo {
  label: string
  /** Default model. */
  model: string
  baseUrl: string
  needsKey: boolean
  /** Offered as a menu; empty means the learner types a model name. */
  models: { id: string; label: string }[]
}

export const PROVIDERS: Record<Exclude<ProviderId, 'off'>, ProviderInfo> = {
  anthropic: {
    label: 'Claude',
    model: 'claude-opus-5-6',
    baseUrl: 'https://api.anthropic.com',
    needsKey: true,
    models: [
      { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 (recommended)' },
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (costs less)' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (costs the least)' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (most capable)' },
    ],
  },
  openai: { label: 'OpenAI', model: 'gpt-6.1-terra', baseUrl: 'https://api.openai.com', needsKey: true, models: [] },
  ollama: { label: 'Ollama', model: 'llama3.1:8b', baseUrl: 'http://localhost:11434', needsKey: false, models: [] },
}

export function readProviderConfig(settings: Record<string, string>): ProviderConfig {
  const provider = (settings['ai.provider'] as ProviderId | undefined) ?? 'off'
  if (provider === 'off' || !(provider in PROVIDERS)) return { provider: 'off', apiKey: '', model: '', baseUrl: '' }
  const d = PROVIDERS[provider]
  return {
    provider,
    apiKey: settings[`ai.${provider}.apiKey`] ?? '',
    model: settings[`ai.${provider}.model`] || d.model,
    baseUrl: (settings[`ai.${provider}.baseUrl`] || d.baseUrl).replace(/\/+$/, ''),
  }
}

/** "Claude Opus 5.6", "Ollama, llama3.1:8b" or "Offline hints". */
export function providerLabel(cfg: ProviderConfig): string {
  if (cfg.provider === 'off') return 'Offline hints'
  const info = PROVIDERS[cfg.provider]
  const known = info.models.find((m) => m.id === cfg.model)
  return known ? known.label.replace(/ \(.*$/, '') : `${info.label}, ${cfg.model}`
}

/** Something the learner can read and act on. */
export class TutorError extends Error {}

/**
 * In the desktop app requests go through Rust (tauri-plugin-http), past the page's CSP and CORS.
 * The plugin adds `Origin: http://tauri.localhost` to every request, which Ollama answers with 403 and
 * Claude treats as a web page. An empty Origin removes it (needs the plugin's `unsafe-headers` feature).
 */
const appFetch: typeof fetch = async (input, init) => {
  if (!isTauri()) return window.fetch(input, init)
  const { fetch: desktopFetch } = await import('@tauri-apps/plugin-http')
  const headers = new Headers(init?.headers)
  headers.set('Origin', '')
  // A redirect could carry the key to another website, so none is followed.
  return desktopFetch(input, { ...init, headers, maxRedirections: 0 })
}

function explainStatus(status: number, detail: string): TutorError {
  if (status >= 300 && status < 400) return new TutorError('That address sends requests on to another one. Enter the final address in Settings.')
  const more = detail ? ` The provider said: ${detail}` : ''
  if (status === 401 || status === 403) return new TutorError(`The provider rejected the API key. Check it in Settings.${more}`)
  if (status === 402) return new TutorError(`This account has no credit left with the provider.${more}`)
  if (status === 404) return new TutorError(`The provider doesn't know that model or address. Check both in Settings.${more}`)
  if (status === 429) return new TutorError(`Too many requests at once. Wait a moment, then try again.${more}`)
  if (status >= 500) return new TutorError(`The provider is having trouble right now. Try again in a minute.${more}`)
  return new TutorError(`The provider refused the request (${status}).${more}`)
}

function explainConnection(url: string): TutorError {
  const { host, hostname } = new URL(url)
  return hostname === 'localhost' || hostname === '127.0.0.1'
    ? new TutorError(`Nothing is answering at ${host}. Start Ollama, or check the address in Settings.`)
    : new TutorError(`Couldn't reach ${host}. Check your internet connection.`)
}

const STOPPED = 'Stopped.'
const EMPTY = 'The model sent an empty reply. Try asking again.'

/** Claude 5 models. Older ones reject the effort setting. */
const TAKES_EFFORT = /^claude-(opus|sonnet|haiku|fable|mythos)-5/
/** Models that can hand a declined request to another Claude model inside the same call. */
const HAS_FALLBACK = /^claude-(fable-5(-[12])?|mythos-5-[12]|opus-5(-[56])?|sonnet-5-[56])$/

async function chatClaude(cfg: ProviderConfig, system: string, messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic({
    apiKey: cfg.apiKey.trim(),
    baseURL: cfg.baseUrl,
    fetch: appFetch,
    // The key belongs to the person using the app and never leaves their computer except to Anthropic.
    dangerouslyAllowBrowser: true,
    timeout: 120_000,
    maxRetries: 1,
  })
  try {
    // Not streamed on purpose: the whole reply is checked for answers before any of it is shown.
    const reply = await client.beta.messages.create(
      {
        model: cfg.model,
        // Thinking counts towards this limit, so leave room; the prompt keeps replies short.
        max_tokens: 16_000,
        system,
        messages,
        ...(TAKES_EFFORT.test(cfg.model) && { output_config: { effort: 'low' as const } }),
        // Security questions sometimes trip a safety filter by mistake. Let another model answer those.
        ...(HAS_FALLBACK.test(cfg.model) && { fallbacks: 'default' as const, betas: ['server-side-fallback-2026-07-01' as const] }),
      },
      { signal },
    )
    if (reply.stop_reason === 'refusal') {
      throw new TutorError("Claude's safety filter declined this one. Try asking about the idea behind it, or say what you're doing in the lab.")
    }
    const text = reply.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim()
    if (!text) throw new TutorError(EMPTY)
    return text
  } catch (e) {
    if (e instanceof TutorError) throw e
    if (e instanceof Anthropic.APIUserAbortError || signal?.aborted) throw new TutorError(STOPPED)
    if (e instanceof Anthropic.APIConnectionError) throw explainConnection(cfg.baseUrl)
    if (e instanceof Anthropic.APIError && e.status) throw explainStatus(e.status, errorDetail(e.error) ?? '')
    throw new TutorError(e instanceof Error ? e.message : String(e))
  }
}

function errorDetail(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const d = data as { error?: { message?: string } | string; message?: string }
  if (typeof d.error === 'string') return d.error
  return d.error?.message ?? d.message ?? null
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<unknown> {
  let res: Response
  try {
    res = await appFetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal })
  } catch {
    throw signal?.aborted ? new TutorError(STOPPED) : explainConnection(url)
  }
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    /* Not JSON: the raw text still helps in the error below. */
  }
  if (!res.ok) throw explainStatus(res.status, errorDetail(data) ?? text.slice(0, 200))
  return data
}

export async function chat(cfg: ProviderConfig, system: string, messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
  if (cfg.provider === 'off') throw new TutorError('No AI provider is set up.')
  if (PROVIDERS[cfg.provider].needsKey && !cfg.apiKey.trim()) throw new TutorError('Add an API key in Settings first.')
  if (cfg.provider === 'anthropic') return chatClaude(cfg, system, messages, signal)

  const withSystem = [{ role: 'system', content: system }, ...messages]
  if (cfg.provider === 'openai') {
    const data = (await postJson(
      `${cfg.baseUrl.replace(/\/v1$/, '')}/v1/chat/completions`,
      { authorization: `Bearer ${cfg.apiKey.trim()}` },
      { model: cfg.model, messages: withSystem },
      signal,
    )) as { choices?: { message?: { content?: string } }[] }
    const text = data.choices?.[0]?.message?.content?.trim()
    if (!text) throw new TutorError(EMPTY)
    return text
  }

  const data = (await postJson(`${cfg.baseUrl}/api/chat`, {}, { model: cfg.model, messages: withSystem, stream: false }, signal)) as { message?: { content?: string } }
  const text = data.message?.content?.trim()
  if (!text) throw new TutorError(`Ollama sent an empty reply. Download the model first with: ollama pull ${cfg.model}`)
  return text
}
