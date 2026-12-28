import { describe, expect, it } from 'vitest'
import { getRoom } from '../data/majors'
import { objectiveMet, parseObjective } from './objectives'
import { Shell } from './terminal/shell'

const room = getRoom('room-01')!
const objectives = (taskId: string) => room.tasks.find((t) => t.id === taskId)!.lab!.objectives

function harness(taskId: string) {
  const shell = new Shell(room.lab)
  const specs = objectives(taskId).map((o) => parseObjective(o, (n) => shell.isCommand(n)))
  const done = new Set<number>()
  return {
    shell,
    specs,
    run(line: string) {
      const events = shell.submit(line).events
      specs.forEach((s, i) => {
        if (objectiveMet(s, events, room.lab.home)) done.add(i)
      })
      return [...done].sort()
    },
  }
}

describe('lab objectives', () => {
  it('reads commands, flags and paths out of the sentence', () => {
    const shell = new Shell(room.lab)
    const isCmd = (n: string) => shell.isCommand(n)
    expect(parseObjective('Read `flag1.txt` with `cat`', isCmd)).toMatchObject({ command: 'cat', paths: ['flag1.txt'] })
    expect(parseObjective('Use `ls -a` inside `~/documents` to reveal the hidden file', isCmd)).toMatchObject({
      command: 'ls',
      shortFlags: ['a'],
      paths: ['~/documents'],
    })
    expect(parseObjective('Read `~/notes/todo.txt`', isCmd)).toMatchObject({ command: null, paths: ['~/notes/todo.txt'] })
  })

  it('ticks Task 4 as the learner explores', () => {
    const h = harness('t4')
    expect(h.run('whoami')).toEqual([0])
    expect(h.run('pwd')).toEqual([0, 1])
    expect(h.run('cat flag.txt')).toEqual([0, 1])
    expect(h.run('ls')).toEqual([0, 1, 2])
    expect(h.run('cat flag1.txt')).toEqual([0, 1, 2, 3])
  })

  it('needs -a inside the right folder for Task 5', () => {
    const h = harness('t5')
    expect(h.run('ls -a')).toEqual([])
    expect(h.run('cd notes && cat todo.txt')).toEqual([0])
    expect(h.run('ls -la ~/documents')).toEqual([0, 1])
    expect(h.run('grep flag /var/log/syslog')).toEqual([0, 1])
    expect(h.run('cat /var/log/syslog | grep COT')).toEqual([0, 1, 2])
  })

  it('follows the network hop in Task 6', () => {
    const h = harness('t6')
    const target = room.lab.network.hosts[0]
    const [user, account] = Object.entries(target.ssh!.users)[0]
    expect(h.run(`nmap ${target.ip}`)).toEqual([0])
    expect(h.run(`curl http://${target.ip}/`)).toEqual([0])
    expect(h.run(`curl -s http://${target.ip}/robots.txt`)).toEqual([0, 1])
    expect(h.run(`ssh ${user}@${target.ip}`)).toEqual([0, 1])
    expect(h.run('yes')).toEqual([0, 1])
    expect(h.run(account.password)).toEqual([0, 1, 2])
    expect(h.run('exit')).toEqual([0, 1, 2, 3])
  })
})
