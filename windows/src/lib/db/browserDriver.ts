// Browser-preview storage: real SQLite compiled to WASM (sql.js), persisted to localStorage.
// It runs the exact same migration file as the desktop app, so every query behaves the same.
import initSqlJs from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import schemaSql from '../../../src-tauri/migrations/0001_init.sql?raw'
import type { DbDriver, SqlValue } from './types'

const STORAGE_KEY = 'cot.sqlite.v1'
const SCHEMA_VERSION = 1

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export async function createBrowserDriver(): Promise<DbDriver> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })

  const saved = localStorage.getItem(STORAGE_KEY)
  const open = () => {
    try {
      return saved ? new SQL.Database(base64ToBytes(saved)) : new SQL.Database()
    } catch {
      return new SQL.Database() // corrupted snapshot: start fresh rather than crash
    }
  }
  const db = open()

  const version = Number(db.exec('PRAGMA user_version')[0]?.values[0]?.[0] ?? 0)
  if (version < SCHEMA_VERSION) {
    db.exec(schemaSql)
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
  }

  // The desktop app always enforces foreign keys, so the preview does too. sql.js forgets the setting
  // on every export, because exporting closes and reopens the database.
  const enforceForeignKeys = () => db.exec('PRAGMA foreign_keys = ON')

  const persistNow = () => {
    try {
      localStorage.setItem(STORAGE_KEY, bytesToBase64(db.export()))
    } catch (err) {
      console.warn('[db] could not persist browser database', err)
    } finally {
      enforceForeignKeys()
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const persistSoon = () => {
    clearTimeout(timer)
    timer = setTimeout(persistNow, 200)
  }
  window.addEventListener('pagehide', persistNow)
  persistNow()

  return {
    kind: 'browser',
    async select<T>(sql: string, params: SqlValue[] = []) {
      const stmt = db.prepare(sql)
      try {
        stmt.bind(params)
        const rows: T[] = []
        while (stmt.step()) rows.push(stmt.getAsObject() as T)
        return rows
      } finally {
        stmt.free()
      }
    },
    async execute(sql: string, params: SqlValue[] = []) {
      db.run(sql, params)
      const rowsAffected = db.getRowsModified()
      const lastInsertId = Number(db.exec('SELECT last_insert_rowid()')[0]?.values[0]?.[0] ?? 0)
      persistSoon()
      return { rowsAffected, lastInsertId }
    },
  }
}
