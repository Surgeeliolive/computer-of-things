import { describe, expect, it } from 'vitest'
import { bootCpu, stepCpu, type TinyCpu } from './cpu'

function run(n: number): TinyCpu {
  let c = bootCpu()
  for (let i = 0; i < n; i++) c = stepCpu(c)
  return c
}

describe('fetch-decode-execute diagram', () => {
  it('walks through one instruction in three stages', () => {
    expect(run(1)).toMatchObject({ last: 'fetch', ir: 'LOAD 4', pc: 1, acc: 0 })
    expect(run(2)).toMatchObject({ last: 'decode', pc: 1, acc: 0 })
    expect(run(3)).toMatchObject({ last: 'execute', acc: 7, touched: 4 })
  })

  it('adds 7 + 5, stores 12 and halts after four instructions', () => {
    expect(run(9).memory[6]).toBe(12)
    const end = run(12)
    expect(end.halted).toBe(true)
    expect(end.note).toContain('12 stages')
    expect(stepCpu(end)).toBe(end)
  })
})
