// Settings that hold an API key are encrypted by Windows before they reach the database.
// In memory the app works with the plain key; on disk there is only `dpapi:…`.
import { isTauri } from '../platform'
import * as repo from './repo'
import type { DbDriver } from './types'

export interface Vault {
  seal(text: string): Promise<string>
  open(sealed: string): Promise<string>
}

const PREFIX = 'dpapi:'
const isSecret = (key: string) => key.endsWith('.apiKey')

/** Null in the browser preview, which has no Windows to ask. */
export function getVault(): Vault | null {
  if (!isTauri()) return null
  const call = async (command: string, args: Record<string, string>) => {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>(command, args)
  }
  return { seal: (text) => call('seal_key', { text }), open: (sealed) => call('open_key', { sealed }) }
}

export async function saveSetting(db: DbDriver, vault: Vault | null, key: string, value: string): Promise<void> {
  await repo.setSetting(db, key, vault && value && isSecret(key) ? PREFIX + (await vault.seal(value)) : value)
}

/** Reads the settings with usable keys. A key that an older version saved as plain text is encrypted now. */
export async function loadSettings(db: DbDriver, vault: Vault | null): Promise<Record<string, string>> {
  const settings = await repo.getSettings(db)
  let replaced = false
  for (const [key, value] of Object.entries(settings)) {
    if (!isSecret(key) || !value) continue
    if (value.startsWith(PREFIX)) {
      // This fails after moving to another computer or Windows account. The learner then enters the key again.
      settings[key] = vault ? await vault.open(value.slice(PREFIX.length)).catch(() => '') : ''
    } else if (vault) {
      try {
        await saveSetting(db, vault, key, value)
        replaced = true
      } catch (e) {
        console.error('The saved API key could not be encrypted.', e)
      }
    }
  }
  // SQLite leaves old text in unused parts of the file. Rebuilding the file removes it.
  if (replaced) await db.execute('VACUUM')
  return settings
}
