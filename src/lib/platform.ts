export const REPO_URL = 'https://github.com/Surgeeliolive/computer-of-things'

/** True inside the Tauri desktop shell; false in a plain browser (the `npm run dev` preview). */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** Links can come from an AI reply, so only ordinary web addresses are ever opened. */
export function isWebLink(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

/** Opens a URL in the user's default browser (desktop) or a new tab (browser preview). */
export async function openExternal(url: string): Promise<void> {
  if (!isWebLink(url)) return
  if (isTauri()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url)
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}
