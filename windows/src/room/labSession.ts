// One simulated lab per room, kept for the whole app session: leaving a room and coming back keeps
// the terminal, the Code Sandbox and the ticked objectives.
import { Shell } from '../lib/terminal/shell'
import type { RoomContent } from '../types/content'

export interface CodeRun {
  text: string
  /** null while the program waits for input(). */
  exitCode: number | null
  ms: number
}

export interface LabSession {
  shell: Shell
  /** Terminal scrollback, ANSI codes included. The last line is the live prompt. */
  output: string
  /** Ticked objectives as `${taskId}:${index}`. */
  objectivesDone: Set<string>
  code: string
  /** What the Code Sandbox holds before the learner types anything. */
  starter: string
  codeRun: CodeRun | null
}

const STARTER_CODE = `# Python runs right here in the lab, so there is nothing to install.
# Press Ctrl+Enter to run. open("welcome.txt") reads a file from your lab home.

bits = "01001000 01101001 00100001"
text = "".join(chr(int(byte, 2)) for byte in bits.split())
print("Those bits spell:", text)

name = input("What's your name? ")
for letter in name:
    print(letter, "=", format(ord(letter), "08b"))
`

const sessions = new Map<string, LabSession>()

function freshOutput(shell: Shell): string {
  const banner = shell.banner().replace(/\n+$/, '')
  return `${banner ? `${banner}\n\n` : ''}${shell.prompt}`
}

export function getLabSession(room: RoomContent): LabSession {
  let s = sessions.get(room.id)
  if (!s) {
    const shell = new Shell(room.lab)
    const starter = room.lab.starter ?? STARTER_CODE
    s = { shell, output: freshOutput(shell), objectivesDone: new Set(), code: starter, starter, codeRun: null }
    sessions.set(room.id, s)
  }
  return s
}

/** Boots a brand-new machine: files, history and connections reset. Objectives and code stay. */
export function resetLab(room: RoomContent): void {
  const s = getLabSession(room)
  s.shell = new Shell(room.lab)
  s.output = freshOutput(s.shell)
}

/** Everything, for "Reset my progress". */
export function clearLabSessions(): void {
  sessions.clear()
}
