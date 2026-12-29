import { describe, expect, it } from 'vitest'
import { isWebLink } from '../platform'
import { loadSettings, saveSetting, type Vault } from './secrets'
import type { DbDriver, SqlValue } from './types'

const KEY = 'ai.openai.apiKey'
const vault: Vault = {
  seal: async (t) => [...t].reverse().join(''),
  open: async (t) => {
    if (t === 'other-computer') throw new Error('refused')
    return [...t].reverse().join('')
  },
}

function fakeDb(rows: Record<string, string>) {
  const ran: string[] = []
  const db: DbDriver = {
    kind: 'tauri',
    select: async <T>() => Object.entries(rows).map(([key, value]) => ({ key, value })) as T[],
    execute: async (sql: string, params: SqlValue[] = []) => {
      ran.push(sql)
      if (sql.startsWith('INSERT INTO settings')) rows[String(params[0])] = String(params[1])
      return { rowsAffected: 1 }
    },
  }
  return { db, rows, ran }
}

describe('saved API keys', () => {
  it('saves a key encrypted and reads it back', async () => {
    const { db, rows, ran } = fakeDb({})
    await saveSetting(db, vault, KEY, 'made-up-key')
    expect(rows[KEY]).toBe('dpapi:yek-pu-edam')
    expect((await loadSettings(db, vault))[KEY]).toBe('made-up-key')
    expect(ran).not.toContain('VACUUM')
  })
  it('encrypts a key from an older version and cleans the file', async () => {
    const { db, rows, ran } = fakeDb({ [KEY]: 'made-up-key', 'ai.provider': 'openai' })
    expect(await loadSettings(db, vault)).toEqual({ [KEY]: 'made-up-key', 'ai.provider': 'openai' })
    expect(rows).toEqual({ [KEY]: 'dpapi:yek-pu-edam', 'ai.provider': 'openai' })
    expect(ran.at(-1)).toBe('VACUUM')
  })
  it('asks for the key again when Windows refuses, and leaves the saved one alone', async () => {
    const { db, rows } = fakeDb({ [KEY]: 'dpapi:other-computer' })
    expect((await loadSettings(db, vault))[KEY]).toBe('')
    expect(rows[KEY]).toBe('dpapi:other-computer')
  })
  it('never saves the key as plain text when encrypting fails', async () => {
    const { db, rows } = fakeDb({})
    const broken: Vault = { ...vault, seal: async () => Promise.reject(new Error('no')) }
    await expect(saveSetting(db, broken, KEY, 'made-up-key')).rejects.toThrow('no')
    expect(rows).toEqual({})
  })
})

describe('links', () => {
  it('opens ordinary web addresses only', () => {
    expect(isWebLink('https://example.com/a?b=c')).toBe(true)
    for (const bad of ['http://example.com', 'javascript:alert(1)', 'file:///C:/Windows', 'ms-settings:', 'mailto:a@example.com', '//example.com', 'x']) expect(isWebLink(bad), bad).toBe(false)
  })
})
