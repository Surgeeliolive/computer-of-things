export type SqlValue = string | number | null

export interface ExecResult {
  rowsAffected: number
  lastInsertId?: number
}

/**
 * The tiny surface the app needs from SQLite. Two implementations:
 *  - tauriDriver:   tauri-plugin-sql (real SQLite file in %APPDATA%)
 *  - browserDriver: sql.js (WASM SQLite persisted to localStorage) for the browser preview
 * Use `?` placeholders; both drivers bind positionally.
 */
export interface DbDriver {
  readonly kind: 'tauri' | 'browser'
  select<T>(sql: string, params?: SqlValue[]): Promise<T[]>
  execute(sql: string, params?: SqlValue[]): Promise<ExecResult>
}
