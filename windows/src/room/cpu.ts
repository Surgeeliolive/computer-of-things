// The tiny computer behind the fetch-decode-execute diagram: 7 memory cells, 3 registers, 4 instructions.

export type Stage = 'fetch' | 'decode' | 'execute'
export const STAGES: Stage[] = ['fetch', 'decode', 'execute']

export interface TinyCpu {
  /** Program counter: address of the next instruction. */
  pc: number
  /** Instruction register: the instruction being worked on. */
  ir: string | null
  /** Accumulator: where arithmetic happens. */
  acc: number
  memory: (string | number)[]
  /** The stage that was just carried out (null before the first step). */
  last: Stage | null
  halted: boolean
  /** What the last step did, in words. */
  note: string
  /** Memory address the last step touched. */
  touched: number | null
}

export const PROGRAM: (string | number)[] = ['LOAD 4', 'ADD 5', 'STORE 6', 'HALT', 7, 5, 0]

export function bootCpu(): TinyCpu {
  return {
    pc: 0,
    ir: null,
    acc: 0,
    memory: [...PROGRAM],
    last: null,
    halted: false,
    note: 'The program sits in memory at addresses 0 to 3, and its data at 4 to 6. Press Step to run it one stage at a time.',
    touched: null,
  }
}

export function stepCpu(c: TinyCpu): TinyCpu {
  if (c.halted) return c
  if (c.last === null || c.last === 'execute') {
    const instruction = String(c.memory[c.pc])
    return {
      ...c,
      ir: instruction,
      pc: c.pc + 1,
      last: 'fetch',
      touched: c.pc,
      note: `The CPU copies the instruction at address ${c.pc} into the instruction register, then moves the program counter on to ${c.pc + 1}.`,
    }
  }
  const [op, arg] = (c.ir ?? '').split(' ')
  const addr = Number(arg)
  if (c.last === 'fetch') {
    const meaning: Record<string, string> = {
      LOAD: `copy the number at address ${arg} into the accumulator`,
      ADD: `add the number at address ${arg} to the accumulator`,
      STORE: `write the accumulator to address ${arg}`,
      HALT: 'stop the program',
    }
    return { ...c, last: 'decode', touched: null, note: `The control unit works out what ${c.ir} means: ${meaning[op]}.` }
  }
  switch (op) {
    case 'LOAD': {
      const value = Number(c.memory[addr])
      return { ...c, acc: value, last: 'execute', touched: addr, note: `Address ${addr} holds ${value}, so the accumulator is now ${value}.` }
    }
    case 'ADD': {
      const value = Number(c.memory[addr])
      return { ...c, acc: c.acc + value, last: 'execute', touched: addr, note: `The ALU adds ${c.acc} + ${value}. The accumulator is now ${c.acc + value}.` }
    }
    case 'STORE': {
      const memory = [...c.memory]
      memory[addr] = c.acc
      return { ...c, memory, last: 'execute', touched: addr, note: `The CPU writes ${c.acc} to address ${addr}. The result is safely in memory.` }
    }
    default:
      return { ...c, last: 'execute', touched: null, halted: true, note: `The program stops. It took ${3 * c.pc} stages to add two numbers; a real CPU does this billions of times a second.` }
  }
}
