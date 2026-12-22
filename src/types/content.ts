// Shared content model for curriculum, rooms, labs and the Major Matcher.
// All of it is plain JSON in src/data so it can be edited without touching UI code.

export type TrackId = 'cce' | 'cs' | 'it'
export type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Insane'
export type Tier = 'free' | 'pro'
export type Pace = 'fast' | 'standard' | 'relaxed'
export type RoomKind = 'walkthrough' | 'challenge' | 'capstone'

/* ------------------------------------------------------------------ */
/* Curriculum (src/data/curriculum/*.json)                             */
/* ------------------------------------------------------------------ */

export interface RoomStub {
  id: string
  title: string
  difficulty: Difficulty
  kind?: RoomKind
  /** Overrides the difficulty-based default. */
  minutes?: number
  xp?: number
  /** Free even though the phase is Pro. */
  free?: boolean
  /** Has full content in src/data/rooms and can be opened. */
  playable?: boolean
}

export interface CurriculumModule {
  id: string
  title: string
  summary: string
  topics: string[]
  /** Where cybersecurity enters this module, and why it sits here. */
  security: string
  rooms: RoomStub[]
}

export interface CurriculumPhase {
  id: string
  index: number
  title: string
  subtitle: string
  level: 'Foundation' | 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert' | 'Extreme'
  /** Length at the standard (2-year) pace. */
  weeks: number
  tier: Tier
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

/* ------------------------------------------------------------------ */
/* Rooms (src/data/rooms/*.json)                                       */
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
  /** Pro Mentor step-by-step walkthrough. */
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
}

export interface SshSpec {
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
  ssh?: SshSpec
}

export interface NetworkSpec {
  localIp: string
  gateway: string
  hosts: HostSpec[]
}

export interface LabSpec {
  hostname: string
  user: string
  home: string
  motd?: string
  filesystem: DirJson
  /** Paths the learner cannot read ("Permission denied"). */
  denied?: string[]
  network: NetworkSpec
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
