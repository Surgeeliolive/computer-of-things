import type { AnswerMode, Question } from '../types/content'
import { FLAG_PREFIX } from '../config/economy'

/**
 * Answers never ship in plaintext: room JSON stores SHA-256(`${questionId}:${normalized}`).
 * The salt-by-question-id means identical answers in different questions hash differently.
 *
 * Keep in sync with scripts/hash-answer.mjs (content authors use it to produce hashes).
 *
 *   exact → trimmed, case-sensitive (flags)
 *   ci    → lower-cased, whitespace collapsed (paths, options like "-a")
 *   loose → lower-cased, punctuation becomes spaces ("Fetch-Decode-Execute" == "fetch decode execute")
 */
export function normalizeAnswer(raw: string, mode: AnswerMode): string {
  const s = raw.normalize('NFKC').trim()
  if (mode === 'exact') return s
  const lower = s.toLowerCase()
  if (mode === 'ci') return lower.replace(/\s+/g, ' ')
  return lower.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function hashAnswer(questionId: string, raw: string, mode: AnswerMode): Promise<string> {
  return sha256Hex(`${questionId}:${normalizeAnswer(raw, mode)}`)
}

export async function checkAnswer(question: Question, raw: string): Promise<boolean> {
  if (question.kind === 'none') return true
  if (!question.answer) return false
  const hash = await hashAnswer(question.id, raw, question.answer.mode)
  return question.answer.hashes.includes(hash)
}

const FLAG_RE = new RegExp(`^${FLAG_PREFIX}\\{[^{}\\s]+\\}$`)

/** Cheap client-side format check so a typo'd flag doesn't count as an attempt. */
export function formatProblem(question: Question, raw: string): string | null {
  const value = raw.trim()
  if (!value) return 'Type an answer first.'
  if (question.kind === 'flag' && !FLAG_RE.test(value)) {
    return `Flags look like ${FLAG_PREFIX}{...}. Copy the whole thing, braces included.`
  }
  return null
}

/**
 * Whether an answer has the shape the question shows, such as "*****-******". Any separator will do.
 * Only meaningful for wrong answers: some questions also accept a synonym of another length.
 */
export function fitsFormat(question: Question, raw: string): boolean {
  if (!question.format) return true
  const value = raw.trim()
  const words = (s: string) => (s.match(/[\p{L}\p{N}*]+/gu) ?? []).map((w) => w.length).join()
  return value.length === question.format.length || words(value) === words(question.format)
}

/** Matches any flag-shaped string, e.g. to highlight it in terminal output or redact AI replies. */
export const FLAG_PATTERN = new RegExp(`${FLAG_PREFIX}\\{[^{}\\s]{1,80}\\}`, 'g')
