import Database from '@tauri-apps/plugin-sql'
import type { DbDriver } from './types'

/** Must match DB_URL in src-tauri/src/lib.rs, which registers the migrations. */
export const DB_URL = 'sqlite:computer_of_things.db'

export async function createTauriDriver(): Promise<DbDriver> {
  // Loading the connection runs any pending migrations (src-tauri/migrations/*.sql).
  const db = await Database.load(DB_URL)
  return {
    kind: 'tauri',
    async select<T>(sql: string, params: unknown[] = []) {
      return db.select<T[]>(sql, params)
    },
    async execute(sql: string, params: unknown[] = []) {
      const result = await db.execute(sql, params)
      return { rowsAffected: result.rowsAffected, lastInsertId: result.lastInsertId }
    },
  }
}
