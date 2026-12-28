#!/usr/bin/env node
// Content-authoring helper: produce the hash to paste into a room's `answer.hashes` array.
//
//   npm run hash-answer -- <questionId> <exact|ci|loose> "<answer>"
//   npm run hash-answer -- t4-q4 exact "COT{h3ll0_fr0m_th3_sh3ll}"
//
// The normalisation MUST match normalizeAnswer() in src/lib/answers.ts.
import { createHash } from 'node:crypto'

function normalizeAnswer(raw, mode) {
  const s = raw.normalize('NFKC').trim()
  if (mode === 'exact') return s
  const lower = s.toLowerCase()
  if (mode === 'ci') return lower.replace(/\s+/g, ' ')
  return lower.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function hashAnswer(questionId, raw, mode) {
  return createHash('sha256').update(`${questionId}:${normalizeAnswer(raw, mode)}`, 'utf8').digest('hex')
}

const [questionId, mode, ...rest] = process.argv.slice(2)
if (!questionId || !mode || rest.length === 0) {
  console.log('usage: npm run hash-answer -- <questionId> <exact|ci|loose> "<answer>"')
  process.exit(1)
}
if (!['exact', 'ci', 'loose'].includes(mode)) {
  console.error('mode must be one of: exact, ci, loose')
  process.exit(1)
}
const answer = rest.join(' ')
console.log(
  JSON.stringify({ questionId, mode, normalized: normalizeAnswer(answer, mode), hash: hashAnswer(questionId, answer, mode) }, null, 2),
)
