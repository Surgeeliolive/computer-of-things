// The interactive diagrams used inside lessons. Motion only ever answers a click.
import { AppWindow, ArrowRight, ArrowUpDown, Check, Cpu, DoorClosed, HardDrive, Keyboard, Laptop, Minus, Monitor, Network, Pause, Play, Plus, RotateCcw, Server, StepForward, Terminal } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '../components/ui'
import type { RoomContent, WidgetId } from '../types/content'
import { STAGES, bootCpu, stepCpu, type Stage } from './cpu'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function Figure({ title, controls, children }: { title: string; controls?: ReactNode; children: ReactNode }) {
  return (
    <figure className="rounded-lg border border-line bg-chrome/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <figcaption className="text-sm font-medium">{title}</figcaption>
        {controls && <div className="flex flex-wrap items-center gap-2">{controls}</div>}
      </div>
      <div className="mt-5">{children}</div>
    </figure>
  )
}

function Choice({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`h-8 rounded-md border px-3 text-[13px] transition-colors ${active ? 'border-tool bg-tool/15 text-ink' : 'border-line-strong text-ink-dim hover:text-ink'}`}
    >
      {children}
    </button>
  )
}

/* ------------------------------------------------------------------ */
/* Input, processing, output and storage                               */
/* ------------------------------------------------------------------ */

const IPO = [
  {
    label: 'Typing a letter',
    input: 'The keyboard reports that the A key went down.',
    process: 'The CPU works out which letter that is and where it belongs.',
    storage: 'The letter sits in memory, and on the SSD once you save.',
    output: 'The screen draws an A.',
  },
  {
    label: 'Taking a photo',
    input: 'The camera sensor measures light at millions of points.',
    process: 'The CPU turns those numbers into a picture.',
    storage: 'The photo is written to flash storage.',
    output: 'It appears in your gallery.',
  },
  {
    label: 'A thermostat',
    input: 'A sensor reads 17 °C.',
    process: 'The program compares that with your 20 °C setting.',
    storage: 'It remembers the setting and your weekly schedule.',
    output: 'It switches the heating on.',
  },
]

function IpoDiagram() {
  const [scenario, setScenario] = useState(0)
  const [lit, setLit] = useState(4)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearInterval(timer.current), [])

  const pick = (i: number) => {
    setScenario(i)
    window.clearInterval(timer.current)
    if (reducedMotion()) {
      setLit(4)
      return
    }
    let n = 1
    setLit(1)
    timer.current = window.setInterval(() => {
      n++
      setLit(n)
      if (n >= 4) window.clearInterval(timer.current)
    }, 480)
  }

  const s = IPO[scenario]
  const box = (order: number, icon: ReactNode, name: string, text: string) => (
    <div
      className={`flex-1 rounded-md border p-3.5 transition-[border-color,background-color,opacity] duration-300 ${
        lit >= order ? 'border-go/50 bg-go/[0.06]' : 'border-line opacity-45'
      }`}
    >
      <p className={`flex items-center gap-2 text-sm font-medium ${lit >= order ? 'text-go' : 'text-ink-dim'}`}>
        {icon}
        {name}
      </p>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-dim">{text}</p>
    </div>
  )
  const arrow = (order: number) => <ArrowRight size={18} className={`shrink-0 self-center transition-colors ${lit >= order ? 'text-go' : 'text-line-strong'}`} />

  return (
    <Figure
      title="Follow one job through a computer"
      controls={IPO.map((x, i) => (
        <Choice key={x.label} active={i === scenario} onClick={() => pick(i)}>
          {x.label}
        </Choice>
      ))}
    >
      <div className="flex gap-3">
        {box(1, <Keyboard size={16} />, 'Input', s.input)}
        {arrow(2)}
        {box(2, <Cpu size={16} />, 'Processing', s.process)}
        {arrow(4)}
        {box(4, <Monitor size={16} />, 'Output', s.output)}
      </div>
      <div className="mt-2 flex flex-col items-center gap-2">
        <ArrowUpDown size={18} className={`transition-colors ${lit >= 3 ? 'text-go' : 'text-line-strong'}`} />
        <div className="flex w-full max-w-80">{box(3, <HardDrive size={16} />, 'Storage', s.storage)}</div>
      </div>
    </Figure>
  )
}

/* ------------------------------------------------------------------ */
/* Eight switches, one byte                                            */
/* ------------------------------------------------------------------ */

const PLACES = [128, 64, 32, 16, 8, 4, 2, 1]
const TARGETS = [5, 10, 42, 100, 200, 255]

function asciiName(v: number): string {
  if (v === 32) return 'space'
  if (v > 32 && v < 127) return String.fromCharCode(v)
  return v > 127 ? 'not in ASCII' : 'control code'
}

function BinarySwitches() {
  const [value, setValue] = useState(0)
  const [target, setTarget] = useState(0)
  const bits = value.toString(2).padStart(8, '0')
  const on = PLACES.filter((p) => value & p)
  const goal = TARGETS[target]
  const hit = value === goal

  return (
    <Figure
      title="One byte: flip the switches"
      controls={
        <>
          <Button variant="ghost" size="sm" aria-label="Subtract one" onClick={() => setValue((v) => (v + 255) % 256)}>
            <Minus size={14} />1
          </Button>
          <Button variant="ghost" size="sm" aria-label="Add one" onClick={() => setValue((v) => (v + 1) % 256)}>
            <Plus size={14} />1
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setValue(0)}>
            Clear
          </Button>
        </>
      }
    >
      <div className="flex max-w-md justify-between gap-1">
        {PLACES.map((p, i) => {
          const lit = (value & p) !== 0
          return (
            <button
              key={p}
              type="button"
              role="switch"
              aria-checked={lit}
              aria-label={`Bit worth ${p}`}
              onClick={() => setValue((v) => v ^ p)}
              className="flex flex-col items-center gap-2 rounded-md px-1 pb-1"
            >
              <span className={`font-mono text-xs ${lit ? 'text-go' : 'text-ink-mute'}`}>{p}</span>
              <span className={`relative block h-14 w-8 rounded-md border transition-colors ${lit ? 'border-go/60 bg-go/10' : 'border-line-strong bg-chrome'}`}>
                <span
                  className={`absolute left-1 right-1 top-1 h-6 rounded-[4px] transition-transform duration-150 ${
                    lit ? 'bg-go shadow-[0_0_12px_rgba(47,214,181,0.5)]' : 'translate-y-[22px] bg-line-strong'
                  }`}
                />
              </span>
              <span className={`font-mono text-lg font-semibold ${lit ? 'text-go' : 'text-ink-mute'}`}>{bits[i]}</span>
            </button>
          )
        })}
      </div>

      <dl className="mt-5 grid max-w-md grid-cols-4 gap-3 border-t border-line pt-4">
        {(
          [
            ['Decimal', String(value)],
            ['Binary', `${bits.slice(0, 4)} ${bits.slice(4)}`],
            ['Hex', `0x${value.toString(16).toUpperCase().padStart(2, '0')}`],
            ['ASCII', asciiName(value)],
          ] as const
        ).map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-ink-mute">{k}</dt>
            <dd className={`mt-0.5 ${k === 'ASCII' && v.length > 1 ? 'pt-0.5 text-sm text-ink-dim' : 'font-mono text-[15px]'}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 min-h-5 font-mono text-[13px] text-ink-dim" aria-live="polite">
        {on.length > 1 ? `${on.join(' + ')} = ${value}` : ''}
      </p>

      <div className="mt-3 flex min-h-9 flex-wrap items-center gap-3 rounded-md bg-panel px-3.5 py-2 text-sm">
        {hit ? (
          <>
            <Check size={16} className="text-go animate-pop" />
            <span>That's {goal}.</span>
            {target + 1 < TARGETS.length ? (
              <button type="button" onClick={() => setTarget(target + 1)} className="text-tool hover:underline">
                Try another number
              </button>
            ) : (
              <span className="text-ink-dim">Every switch on is the biggest number a byte can hold.</span>
            )}
          </>
        ) : (
          <span className="text-ink-dim">
            Can you make <span className="font-medium text-ink">{goal}</span>?
          </span>
        )}
      </div>
    </Figure>
  )
}

/* ------------------------------------------------------------------ */
/* Fetch, decode, execute                                              */
/* ------------------------------------------------------------------ */

const STAGE_NAME: Record<Stage, string> = { fetch: 'Fetch', decode: 'Decode', execute: 'Execute' }

function FdeCycle() {
  const [cpu, setCpu] = useState(bootCpu)
  const [playing, setPlaying] = useState(false)
  const { halted } = cpu
  useEffect(() => {
    if (!playing || halted) return
    const t = window.setInterval(() => setCpu(stepCpu), 1500)
    return () => window.clearInterval(t)
  }, [playing, halted])

  const register = (name: string, label: string, value: string, active: boolean) => (
    <div className={`rounded-md border px-3 py-2 transition-colors ${active ? 'border-go/60 bg-go/[0.07]' : 'border-line'}`}>
      <p className="text-xs text-ink-mute">{label}</p>
      <p className="mt-0.5 flex items-baseline justify-between gap-3 font-mono text-[15px]">
        <span className="text-xs text-ink-dim">{name}</span>
        {value}
      </p>
    </div>
  )

  return (
    <Figure
      title="A tiny CPU adding two numbers"
      controls={
        <>
          <Button variant="tool" size="sm" disabled={halted || playing} onClick={() => setCpu(stepCpu)}>
            <StepForward size={14} /> Step
          </Button>
          <Button variant="ghost" size="sm" disabled={halted} onClick={() => setPlaying((p) => !p)}>
            {playing && !halted ? <Pause size={14} /> : <Play size={14} />}
            {playing && !halted ? 'Pause' : 'Run'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setPlaying(false)
              setCpu(bootCpu())
            }}
          >
            <RotateCcw size={14} /> Reset
          </Button>
        </>
      }
    >
      <ol className="grid grid-cols-3 gap-2">
        {STAGES.map((s) => {
          const active = cpu.last === s
          return (
            <li key={s} aria-current={active ? 'step' : undefined} className="flex flex-col gap-1.5">
              <span className={`h-1.5 rounded-full transition-colors ${active ? 'bg-go shadow-[0_0_8px_rgba(47,214,181,0.55)]' : 'bg-line'}`} />
              <span className={`text-sm ${active ? 'font-medium text-go' : 'text-ink-mute'}`}>{STAGE_NAME[s]}</span>
            </li>
          )
        })}
      </ol>
      <p className="mt-3 min-h-[3.2em] text-sm leading-relaxed text-ink-dim" aria-live="polite">
        {cpu.note}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-5">
        <div>
          <p className="mb-2 text-sm font-medium">Memory</p>
          <ol start={0} className="overflow-hidden rounded-md border border-line font-mono text-[13px]">
            {cpu.memory.map((cell, i) => {
              const touched = cpu.touched === i
              const next = !halted && cpu.pc === i && (cpu.last === null || cpu.last === 'execute')
              return (
                <li key={i} className={`flex items-center gap-3 border-b border-line/70 px-3 py-1.5 last:border-0 transition-colors ${touched ? 'bg-go/15 text-go' : next ? 'bg-raised' : ''}`}>
                  <span className="w-3 text-ink-mute">{i}</span>
                  <span className="flex-1">{cell}</span>
                  {next && <span className="font-sans text-xs text-ink-mute">next</span>}
                </li>
              )
            })}
          </ol>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Registers in the CPU</p>
          <div className="space-y-2">
            {register('PC', 'Program counter', String(cpu.pc), cpu.last === 'fetch')}
            {register('IR', 'Instruction register', cpu.ir ?? '–', cpu.last === 'fetch' || cpu.last === 'decode')}
            {register('ACC', 'Accumulator', String(cpu.acc), cpu.last === 'execute' && !halted)}
          </div>
        </div>
      </div>
    </Figure>
  )
}

/* ------------------------------------------------------------------ */
/* Programs, shell, kernel, hardware                                   */
/* ------------------------------------------------------------------ */

const LAYERS = [
  { name: 'Programs', icon: AppWindow, text: 'Browsers, games, editors, and small tools such as cat and ls.' },
  { name: 'Shell', icon: Terminal, text: 'A program that reads what you type and starts other programs for you.' },
  { name: 'Kernel', icon: Cpu, text: 'The only software allowed to touch the hardware. Everyone else has to ask it.' },
  { name: 'Hardware', icon: HardDrive, text: 'The CPU, memory, disks and network card themselves.' },
] as const

const TRACE = [
  { layer: 1, text: 'You type cat notes.txt. The shell reads the line and looks for a program called cat.' },
  { layer: 2, text: 'The shell makes a system call: "kernel, please start this program for me."' },
  { layer: 0, text: 'cat is running. It makes a system call of its own: "please open notes.txt."' },
  { layer: 2, text: 'The kernel checks that your user is allowed to read the file.' },
  { layer: 3, text: 'You are, so the kernel tells the disk to fetch the bytes and puts them in memory.' },
  { layer: 0, text: 'cat gets the text and asks the kernel to print it. It appears in your terminal.' },
]

function OsLayers() {
  const [step, setStep] = useState<number | null>(null)
  const active = step === null ? null : TRACE[step].layer
  const last = step === TRACE.length - 1
  return (
    <Figure
      title="What happens when you run a command"
      controls={
        <>
          {step !== null && (
            <span className="text-xs text-ink-mute">
              Step {step + 1} of {TRACE.length}
            </span>
          )}
          <Button variant="tool" size="sm" onClick={() => setStep(step === null || last ? 0 : step + 1)}>
            {step === null ? <Play size={14} /> : last ? <RotateCcw size={14} /> : <StepForward size={14} />}
            {step === null ? 'Follow a command down' : last ? 'Start again' : 'Next step'}
          </Button>
        </>
      }
    >
      <div>
        {LAYERS.map((l, i) => {
          const Icon = l.icon
          const on = active === i
          return (
            <div key={l.name}>
              {i === 2 && (
                <div className="my-2 flex items-center gap-3 text-xs text-ink-mute">
                  <span className="h-px flex-1 border-t border-dashed border-line-strong" />
                  system calls cross here
                  <span className="h-px flex-1 border-t border-dashed border-line-strong" />
                </div>
              )}
              <div
                className={`flex items-center gap-4 rounded-md border px-4 py-3 transition-colors duration-200 ${i > 0 && i !== 2 ? 'mt-1.5' : ''} ${
                  on ? 'border-go/60 bg-go/[0.08]' : 'border-line bg-panel'
                }`}
              >
                <Icon size={18} className={on ? 'text-go' : 'text-ink-mute'} />
                <p className={`w-24 shrink-0 text-[15px] font-medium ${on ? 'text-go' : ''}`}>{l.name}</p>
                <p className="text-[13px] leading-relaxed text-ink-dim">{l.text}</p>
              </div>
            </div>
          )
        })}
      </div>
      <p className="mt-4 min-h-[3.2em] text-sm leading-relaxed" aria-live="polite">
        {step === null ? <span className="text-ink-mute">Press the button to watch one command travel through the layers.</span> : TRACE[step].text}
      </p>
    </Figure>
  )
}

/* ------------------------------------------------------------------ */
/* Two machines on a network                                           */
/* ------------------------------------------------------------------ */

const TOOLS = [
  { id: 'ping', ports: [] as number[], how: 'No port needed (ICMP)', ask: 'Are you there?', reply: 'Yes, I am.' },
  { id: 'nmap', ports: [22, 80, 443], how: 'Knocks on about a thousand TCP ports', ask: 'Is anyone behind this door? And this one?', reply: 'Some doors open, the rest stay shut. Run it in the lab to see which.' },
  { id: 'curl', ports: [80], how: 'TCP port 80 (HTTP)', ask: 'GET / HTTP/1.1', reply: 'HTTP/1.1 200 OK, and here is the page.' },
  { id: 'ssh', ports: [22], how: 'TCP port 22 (encrypted)', ask: 'I would like to log in.', reply: 'Here is my key fingerprint. What is the password?' },
]

function NetworkPath({ room }: { room: RoomContent }) {
  const [tool, setTool] = useState(0)
  const [run, setRun] = useState(0)
  const t = TOOLS[tool]
  // Some labs have only your own machine. The picture then shows the other one without an address.
  const target = room.lab.network.hosts.at(0)
  const send = (i: number) => {
    setTool(i)
    setRun((n) => n + 1)
  }
  return (
    <Figure
      title="Send something to another machine"
      controls={TOOLS.map((x, i) => (
        <Choice key={x.id} active={i === tool && run > 0} onClick={() => send(i)}>
          <span className="font-mono">{x.id}</span>
        </Choice>
      ))}
    >
      <div className="relative">
        <span className="absolute left-[16%] right-[16%] top-7 h-px bg-line-strong" aria-hidden="true" />
        {run > 0 && (
          <span
            key={run}
            aria-hidden="true"
            className="absolute left-[16%] top-7 -ml-1.5 -mt-1.5 h-3 w-3 rounded-full bg-tool opacity-0"
            style={{ animation: 'packet 2.2s ease-in-out' }}
          />
        )}
        <div className="relative grid grid-cols-3 text-center">
          <div>
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-lg border border-line-strong bg-panel">
              <Laptop size={24} />
            </span>
            <p className="mt-2 text-sm font-medium">Your lab machine</p>
            <p className="font-mono text-xs text-ink-mute">{room.lab.network.localIp}</p>
          </div>
          <div>
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-lg border border-line bg-panel text-ink-dim">
              <Network size={22} />
            </span>
            <p className="mt-2 text-sm font-medium">Switch</p>
            <p className="text-xs text-ink-mute">passes traffic along</p>
          </div>
          <div>
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-lg border border-line-strong bg-panel">
              <Server size={24} />
            </span>
            <p className="mt-2 text-sm font-medium">{target ? 'The target' : 'The other machine'}</p>
            {target && <p className="font-mono text-xs text-ink-mute">{target.ip}</p>}
            <div className="mt-2 flex justify-center gap-1.5">
              {[22, 80, 443].map((p) => {
                const used = run > 0 && t.ports.includes(p)
                return (
                  <span
                    key={p}
                    className={`flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] transition-colors ${used ? 'border-tool bg-tool/15 text-ink' : 'border-line text-ink-mute'}`}
                  >
                    <DoorClosed size={11} />
                    {p}
                  </span>
                )
              })}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-5 min-h-[5.5rem] rounded-md bg-panel px-4 py-3 text-sm leading-relaxed" aria-live="polite">
        {run === 0 ? (
          <p className="text-ink-mute">Pick a tool above to see what it asks the other machine, and which door it knocks on.</p>
        ) : (
          <>
            <p className="text-xs text-ink-mute">{t.how}</p>
            <p className="mt-1">
              <span className="text-tool">You ask: </span>
              {t.ask}
            </p>
            <p key={run} className="animate-[fade_300ms_ease-out_1100ms_backwards]">
              <span className="text-go">It answers: </span>
              {t.reply}
            </p>
          </>
        )}
      </div>
    </Figure>
  )
}

export function Widget({ id, room }: { id: WidgetId; room: RoomContent }) {
  switch (id) {
    case 'ipo-diagram':
      return <IpoDiagram />
    case 'binary-switches':
      return <BinarySwitches />
    case 'fde-cycle':
      return <FdeCycle />
    case 'os-layers':
      return <OsLayers />
    case 'network-path':
      return <NetworkPath room={room} />
  }
}
