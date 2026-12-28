// Shared content model for curriculum, rooms, labs and the Major Matcher.
// The content itself lives in src/data, so it can be edited without touching UI code.
import type { SourceId } from '../data/majors/sources'

export type TrackId = 'cce' | 'cs' | 'it'
export type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Insane'
export type Pace = 'fast' | 'standard' | 'relaxed'
export type RoomKind = 'walkthrough' | 'challenge' | 'capstone'

/* ------------------------------------------------------------------ */
/* Curriculum (src/data/majors/*.ts)                                   */
/* ------------------------------------------------------------------ */

export interface RoomStub {
  id: string
  title: string
  difficulty: Difficulty
  kind?: RoomKind
  /** Overrides the difficulty-based default. */
  minutes?: number
  xp?: number
}

export interface CurriculumModule {
  id: string
  title: string
  summary: string
  topics: string[]
  /** Where cybersecurity enters this module, and why it sits here. */
  security: string
  /** The open syllabuses this module takes its topics from. */
  sources: SourceId[]
  rooms: RoomStub[]
}

/** 0 is the shared foundation; 1 to 3 follow the three stages of an Open University degree. */
export type Stage = 0 | 1 | 2 | 3

export interface CurriculumPhase {
  id: string
  index: number
  stage: Stage
  title: string
  subtitle: string
  level: 'Foundation' | 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert' | 'Extreme'
  /** Length at the standard (2-year) pace. */
  weeks: number
  outcomes: string[]
  certs?: string[]
  capstone: string
  modules: CurriculumModule[]
}

export interface Track {
  id: TrackId
  name: string
  short: string
  tagline: string
  description: string
  color: string
  careers: string[]
  phases: CurriculumPhase[]
}

/** One major's own file: its phases after the shared Phase 0, and the rooms it brings along. */
export interface Major extends Track {
  rooms: RoomContent[]
}

/* ------------------------------------------------------------------ */
/* Rooms (src/data/majors/<major>/*.json)                              */
/* ------------------------------------------------------------------ */

export type CalloutVariant = 'info' | 'tip' | 'warning' | 'success' | 'ethics'
export type WidgetId = 'ipo-diagram' | 'binary-switches' | 'fde-cycle' | 'os-layers' | 'network-path'

export type Block =
  | { type: 'p'; text: string }
  | { type: 'h'; text: string }
  | { type: 'list'; items: string[]; ordered?: boolean }
  | { type: 'code'; code: string; lang?: string; caption?: string }
  | { type: 'callout'; variant: CalloutVariant; title?: string; text: string }
  | { type: 'video'; youtubeId: string; title: string; channel: string }
  | { type: 'widget'; widget: WidgetId }
  | { type: 'table'; headers: string[]; rows: string[][] }
  /** "By the end you'll be able to...", at the top of a room. */
  | { type: 'outcomes'; items: string[] }
  /** A question to answer in your head, then reveal. Earns no XP. */
  | { type: 'selfcheck'; prompt: string; answer: string }
  /** The same topic as each major sees it. Only the majors in this build are shown. */
  | { type: 'perspectives'; views: Record<TrackId, string> }

export type AnswerMode = 'exact' | 'ci' | 'loose'

export interface Question {
  id: string
  prompt: string
  /** 'none' = "No answer needed" (TryHackMe-style acknowledgement). */
  kind: 'answer' | 'flag' | 'none'
  /** Answer mask shown in the input, e.g. THM{*****}. */
  format?: string
  /** SHA-256 of `${questionId}:${normalize(answer, mode)}`; plaintext answers never ship. */
  answer?: { mode: AnswerMode; hashes: string[] }
  hints?: string[]
  xp: number
}

export interface Walkthrough {
  steps: string[]
  youtubeId?: string
}

export interface Task {
  id: string
  title: string
  /** The task in a few plain sentences, for the offline tutor. Must not give an answer away. */
  gist?: string
  blocks: Block[]
  /** Shows the green "Launch Lab Exercise" button with these objectives. */
  lab?: { objectives: string[] }
  /** Step-by-step walkthrough. */
  walkthrough?: Walkthrough
  questions: Question[]
}

/** Directories are objects, files are strings. */
export interface DirJson {
  [name: string]: string | DirJson
}

export interface HttpResponseSpec {
  status?: number
  contentType?: string
  headers?: Record<string, string>
  body: string
}

export interface PortSpec {
  port: number
  proto: 'tcp' | 'udp'
  service: string
  version?: string
  /** Listens on 127.0.0.1 only, so other machines can't see it. */
  local?: boolean
}

/** What a lab machine can do beyond the usual commands. */
export interface MachineSpec {
  /**
   * Exact command lines and what they print, for programs the terminal doesn't have. An output that starts
   * with "[exit 1]" on its own line sets the exit code.
   */
  commands?: Record<string, string>
  /** A Windows machine: the prompt looks like PowerShell's, and capital letters in `commands` don't matter. */
  windows?: boolean
  /** Programs written in Python for this lab, by command name. Learners can run them, not read them. */
  tools?: Record<string, string>
  /** Other accounts on the machine, for `su`. */
  accounts?: Record<string, { password?: string; home?: string; denied?: string[] }>
  /** What `sudo -l` shows, such as "(root) NOPASSWD: /usr/bin/find". */
  sudo?: string[]
  /** Permission bits for single files, such as "-rwsr-xr-x". */
  modes?: Record<string, string>
  /** Path to "user" or "user:group", for a whole folder tree. */
  owners?: Record<string, string>
  /** Files that look bigger than they are (path to bytes), for `ls -l`, `du` and `find -size`. */
  sizes?: Record<string, number>
  /** How many days ago a file was last changed, for `ls -l`, `stat` and `find -mtime`. */
  ages?: Record<string, number>
  /** Command lines root runs after everything the learner does, as cron would every minute. */
  cron?: string[]
}

export interface SshSpec extends MachineSpec {
  users: Record<string, { password: string; home: string }>
  motd?: string
  filesystem: DirJson
  denied?: string[]
}

export interface HostSpec {
  ip: string
  hostname: string
  os: string
  latencyMs?: number
  ports: PortSpec[]
  /** port -> path -> response */
  http?: Record<string, Record<string, HttpResponseSpec>>
  /** Only reachable from other machines in the lab, not from the learner's own. */
  internal?: boolean
  /** Routers on the way there, for `traceroute`: "203.0.113.1" or "name (203.0.113.1)". */
  hops?: string[]
  /** Answers of its own when this host is asked directly (`dig @host`): an outdated name server or a fake one. */
  dns?: Record<string, Record<string, string[]>>
  ssh?: SshSpec
}

export interface NetworkSpec {
  localIp: string
  gateway: string
  hosts: HostSpec[]
  /** The learner's own machine, when something listens on it. */
  self?: HostSpec
  /** DNS records: name, then type, then the values. AXFR holds the lines of an open zone transfer, TTL the lifetime, RRSIG the signatures. */
  dns?: Record<string, Record<string, string[]>>
}

export interface LabSpec extends MachineSpec {
  hostname: string
  user: string
  home: string
  motd?: string
  filesystem: DirJson
  /** Paths the learner cannot read ("Permission denied"). */
  denied?: string[]
  network: NetworkSpec
  /** The program waiting in the Code Sandbox. Without one, the learner gets a general example. */
  starter?: string
}

export interface RoomContent {
  id: string
  code: string
  title: string
  subtitle: string
  description: string
  difficulty: Difficulty
  minutes: number
  tags: string[]
  completionXp: number
  lab: LabSpec
  tasks: Task[]
}

/* ------------------------------------------------------------------ */
/* Major Matcher (src/data/matcher.json)                               */
/* ------------------------------------------------------------------ */

export interface MatcherQuestion {
  id: string
  section: 'cce' | 'it'
  topic: string
  prompt: string
  code?: string
  options: string[]
  correct: number
  explanation: string
  /** How strongly this question signals affinity for each major (0..1). */
  weights: Record<TrackId, number>
  /** Seconds a confident learner needs; drives the speed score. */
  targetSeconds: number
}

export interface StylePrompt {
  id: string
  prompt: string
  options: { text: string; track: TrackId }[]
}

export interface MatcherBank {
  version: number
  questions: MatcherQuestion[]
  style: StylePrompt[]
}
