import { isTauri } from '../platform'
import type { DbDriver } from './types'

let dbPromise: Promise<DbDriver> | null = null

/** Lazily opens the database once: SQLite file on desktop, sql.js in the browser preview. */
export function getDb(): Promise<DbDriver> {
  if (!dbPromise) {
    dbPromise = isTauri()
      ? import('./tauriDriver').then((m) => m.createTauriDriver())
      : import('./browserDriver').then((m) => m.createBrowserDriver())
  }
  return dbPromise
}

export type { DbDriver, SqlValue } from './types'
