// Offline Pro Mentor license verification (Ed25519 via WebCrypto).
// Key format: COT1.<base64url(payload JSON)>.<base64url(signature over "COT1.<payload>")>
// Keys are issued with `npm run license -- issue --holder "Name"` (see scripts/license.mjs).
import { LICENSE_PUBLIC_KEY } from '../config/license'
import { localDay } from './gamification'

export interface LicensePayload {
  v: 1
  tier: 'pro'
  holder: string
  issued: string
  expires: string | null
  id: string
}

export type LicenseResult = { ok: true; payload: LicensePayload } | { ok: false; reason: string }

function b64urlDecode(input: string): Uint8Array<ArrayBuffer> {
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=')
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export async function verifyLicense(rawKey: string, now: Date = new Date()): Promise<LicenseResult> {
  const key = rawKey.trim()
  const parts = key.split('.')
  if (parts.length !== 3 || parts[0] !== 'COT1') {
    return { ok: false, reason: "That doesn't look like a Computer of Things license key (it should start with COT1.)." }
  }

  let payload: LicensePayload
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1]))) as LicensePayload
  } catch {
    return { ok: false, reason: 'This license key is damaged. Copy it again, in full.' }
  }

  let valid = false
  try {
    const publicKey = await crypto.subtle.importKey('raw', b64urlDecode(LICENSE_PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify'])
    valid = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, b64urlDecode(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`))
  } catch {
    return { ok: false, reason: 'License checks need a newer WebView2 runtime (Ed25519 support). Please update Windows.' }
  }

  if (!valid) return { ok: false, reason: 'This license key is not valid.' }
  if (payload.tier !== 'pro') return { ok: false, reason: 'This key is not a Pro Mentor license.' }
  if (payload.expires && payload.expires < localDay(now)) {
    return { ok: false, reason: `This license expired on ${payload.expires}.` }
  }
  return { ok: true, payload }
}
