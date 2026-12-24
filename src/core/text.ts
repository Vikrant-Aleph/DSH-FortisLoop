/** Small, deterministic text helpers shared by evidence and verdict handling. */

import { redactSecrets } from './redact.js'

const ESCAPE = String.fromCharCode(0x1b)
const ANSI_ESCAPE = new RegExp(`${ESCAPE}\\[[0-9;?]*[ -/]*[@-~]`, 'g')

/** Normalise line endings, drop NULs and terminal colour codes, and trim outer whitespace. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replaceAll('\u0000', '')
    .replace(ANSI_ESCAPE, '')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

/** Collapse every whitespace run to one space. Used for one-line labels and steer bullets. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Redact secrets, clean text, then collapse it to one line. */
export function safeOneLine(text: string): string {
  return oneLine(redactSecrets(cleanText(text)))
}

/**
 * Keep the head and tail of a long string, with an explicit omission marker.
 * The result is guaranteed to be at most `maxChars` characters.
 */
export function truncateMiddle(text: string, maxChars: number): string {
  if (!Number.isFinite(maxChars) || maxChars <= 0) return ''
  if (text.length <= maxChars) return text
  const markerFor = (omitted: number): string => `…[${omitted} chars omitted]…`
  const budget = maxChars - markerFor(text.length).length
  if (budget < 2) return text.slice(0, maxChars)
  const headLength = Math.floor(budget * 0.4)
  const tailLength = budget - headLength
  const head = text.slice(0, headLength).trimEnd()
  const tail = tailLength > 0 ? text.slice(-tailLength).trimStart() : ''
  const omitted = Math.max(0, text.length - head.length - tail.length)
  return `${head}${markerFor(omitted)}${tail}`
}

/** Redact, clean, and bound free text before it enters evidence or a model-facing message. */
export function safeExcerpt(text: string, maxChars: number): string {
  return truncateMiddle(cleanText(redactSecrets(text)), maxChars)
}
