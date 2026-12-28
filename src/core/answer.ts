/**
 * Main-Agent answer extraction for the current root task.
 *
 * Committed public text may accompany a tool call; interrupted, failed,
 * truncated, reasoning and tool text never become answer content. Trusted
 * message content is authoritative; the stream is replayed for confirmed
 * visible text only when that content is missing or damaged.
 */

import { redactSecrets } from './redact.js'
import type { EventLike } from './types.js'

export const MAX_ASSISTANT_RESPONSE_CHARS = 64_000
export const MAIN_ANSWER_BOUNDARY_PREFIX = '<<<FORTISLOOP_RESPONSE '

const CONTROL_TOOLS = new Set(['verify_task', 'fortisloop_action_review'])

type UnknownRecord = Record<string, unknown>
type AnswerEntry = { text: string; afterReview: boolean; withToolCall: boolean }

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

function isBlockIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isControlTool(value: unknown): boolean {
  return typeof value === 'string' && CONTROL_TOOLS.has(value)
}

function readContent(content: unknown): {
  text: string
  usable: boolean
  damaged: boolean
  hasToolCall: boolean
  controlToolCall: boolean
  otherToolCall: boolean
} {
  if (typeof content === 'string') {
    return {
      text: content,
      usable: content.trim().length > 0,
      damaged: false,
      hasToolCall: false,
      controlToolCall: false,
      otherToolCall: false,
    }
  }
  if (!Array.isArray(content)) {
    return {
      text: '',
      usable: false,
      damaged: true,
      hasToolCall: false,
      controlToolCall: false,
      otherToolCall: false,
    }
  }
  const texts: string[] = []
  let damaged = false
  let hasToolCall = false
  let controlToolCall = false
  let otherToolCall = false
  for (const item of content) {
    const block = asRecord(item)
    if (block?.['type'] === 'text') {
      if (typeof block['text'] !== 'string') damaged = true
      else if (block['text'].length > 0) texts.push(block['text'])
    } else if (block?.['type'] === 'tool-call') {
      hasToolCall = true
      if (isControlTool(block['name'])) controlToolCall = true
      else if (typeof block['name'] === 'string') otherToolCall = true
    }
  }
  const text = texts.join('\n')
  return { text, usable: text.trim().length > 0, damaged, hasToolCall, controlToolCall, otherToolCall }
}

/** Fast structural scan used for normal content; no text is assembled. */
function readHints(stream: unknown): {
  finishKind?: string
  hasToolCall: boolean
  controlToolCall: boolean
  otherToolCall: boolean
} {
  let finishKind: string | undefined
  let hasToolCall = false
  let controlToolCall = false
  let otherToolCall = false
  for (const item of Array.isArray(stream) ? stream : []) {
    const record = asRecord(item)
    if (record === undefined) continue
    if (record['type'] === 'tool-call-chunks') {
      hasToolCall = true
      if (isControlTool(record['name'])) controlToolCall = true
      else if (typeof record['name'] === 'string') otherToolCall = true
      continue
    }
    if (record['type'] !== 'chunk') continue
    const chunk = asRecord(record['chunk'])
    if (chunk === undefined) continue
    if (chunk['type'] === 'finish') {
      const reason = asRecord(chunk['reason'])
      if (typeof reason?.['kind'] === 'string') finishKind = reason['kind']
    } else if (chunk['type'] === 'tool-call-delta') {
      hasToolCall = true
      if (isControlTool(chunk['name'])) controlToolCall = true
      else if (typeof chunk['name'] === 'string') otherToolCall = true
    } else if (chunk['type'] === 'block-start' && chunk['blockType'] === 'tool-call') {
      hasToolCall = true
    } else if (chunk['type'] === 'block-end') {
      const block = asRecord(chunk['block'])
      if (block?.['type'] === 'tool-call') {
        hasToolCall = true
        if (isControlTool(block['name'])) controlToolCall = true
        else if (typeof block['name'] === 'string') otherToolCall = true
      }
    }
  }
  return {
    ...(finishKind === undefined ? {} : { finishKind }),
    hasToolCall,
    controlToolCall,
    otherToolCall,
  }
}

/**
 * Replay confirmed visible text from the stream: text-chunks are deltas of an
 * open text block and block-end is authoritative. Closed blocks ignore later
 * deltas, and reasoning indexes are never read.
 */
function recoverStreamText(stream: unknown): {
  text: string
  malformed: boolean
} {
  let malformed = false
  const blocks = new Map<number, { text: string; closed: boolean }>()
  const ignored = new Set<number>()
  const textBlock = (index: number): { text: string; closed: boolean } | undefined => {
    if (ignored.has(index)) return undefined
    let block = blocks.get(index)
    if (block === undefined) {
      block = { text: '', closed: false }
      blocks.set(index, block)
    }
    return block
  }
  for (const item of Array.isArray(stream) ? stream : []) {
    const record = asRecord(item)
    if (record === undefined) continue
    const type = record['type']
    if (type === 'reasoning-chunks') {
      if (isBlockIndex(record['index'])) ignored.add(record['index'])
      continue
    }
    if (type === 'text-chunks') {
      const texts = record['texts']
      if (
        !Array.isArray(texts) ||
        !texts.every((text): text is string => typeof text === 'string') ||
        !isBlockIndex(record['index'])
      ) {
        malformed = true
        continue
      }
      const block = textBlock(record['index'])
      if (block !== undefined && !block.closed) block.text += (texts as readonly string[]).join('')
      continue
    }
    if (type !== 'chunk') continue
    const chunk = asRecord(record['chunk'])
    if (chunk === undefined) continue
    if (chunk['type'] === 'block-start') {
      const index = chunk['index']
      if (isBlockIndex(index)) {
        if (chunk['blockType'] === 'text') textBlock(index)
        else ignored.add(index)
      }
    } else if (chunk['type'] === 'block-end') {
      const block = asRecord(chunk['block'])
      if (block === undefined) continue
      const index = chunk['index']
      if (!isBlockIndex(index)) {
        if (block['type'] === 'text') malformed = true
        continue
      }
      if (block['type'] === 'text') {
        const partial = textBlock(index)
        if (partial === undefined) continue
        if (typeof block['text'] === 'string') partial.text = block['text']
        else malformed = true
        partial.closed = true
      } else {
        ignored.add(index)
      }
    } else if (chunk['type'] === 'reasoning-delta' && isBlockIndex(chunk['index'])) {
      ignored.add(chunk['index'])
    } else if (chunk['type'] === 'text-delta') {
      const index = chunk['index']
      const text = chunk['text']
      if (typeof text === 'string' && isBlockIndex(index)) {
        const block = textBlock(index)
        if (block !== undefined && !block.closed) block.text += text
      } else {
        malformed = true
      }
    }
  }
  const parts: string[] = []
  for (const [index, block] of blocks) {
    if (!ignored.has(index) && block.text.length > 0) parts.push(block.text)
  }
  const text = parts.join('\n')
  return { text, malformed }
}

/**
 * Extract actual main-Agent answers in chronological order. Returns
 * `undefined` when there is no valid final answer; throws a plain,
 * non-sensitive Error only for unrecoverable final content or a transcript
 * over the hard size limit.
 */
export function extractMainAnswers(events: readonly EventLike[]): string | undefined {
  const entries: AnswerEntry[] = []
  let reviewPending = false
  for (const event of events) {
    const data = asRecord(event.data)
    if (data === undefined) {
      if (event.type === 'assistant/message') {
        throw new Error('fortisloop: main answer content could not be recovered')
      }
      continue
    }
    if (event.type === 'user/message') {
      const kind = asRecord(data['source'])?.['kind']
      if (kind === 'fortisloop-review') reviewPending = true
      else if (kind === 'user' || kind === 'user-question-reply') reviewPending = false
      continue
    }
    if (
      event.type === 'tool/call' ||
      event.type === 'tool/ptc-dispatch-start' ||
      event.type === 'tool/ptc-dispatch'
    ) {
      if (isControlTool(data['name'])) reviewPending = true
      continue
    }
    if (event.type !== 'assistant/message' || data['interrupted'] === true) continue
    const message = asRecord(data['message']) ?? {}
    if (message['role'] !== undefined && message['role'] !== 'assistant') continue
    const source = asRecord(message['source'])
    if (source?.['kind'] !== undefined && source['kind'] !== 'model') continue
    const content = readContent(message['content'])
    const hints = readHints(data['stream'])
    const afterReview = reviewPending
    const controlToolCall = hints.controlToolCall || content.controlToolCall
    if (controlToolCall) {
      reviewPending = true
      if (!hints.otherToolCall && !content.otherToolCall) continue
    }
    const withToolCall = hints.hasToolCall || content.hasToolCall || hints.finishKind === 'tool-calls'
    if (hints.finishKind !== undefined && hints.finishKind !== 'stop' && hints.finishKind !== 'tool-calls')
      continue
    let answerText: string
    if (content.usable && !content.damaged) {
      answerText = content.text
    } else {
      const recovered = recoverStreamText(data['stream'])
      if (recovered.text.trim().length > 0) {
        if (recovered.malformed) {
          throw new Error('fortisloop: main answer content could not be recovered')
        }
        answerText = recovered.text
      } else {
        if (content.damaged || recovered.malformed) {
          throw new Error('fortisloop: main answer content could not be recovered')
        }
        continue
      }
    }
    entries.push({ text: redactSecrets(answerText), afterReview, withToolCall })
    reviewPending = controlToolCall
  }
  if (entries.length === 0) return undefined
  const transcript =
    entries.length === 1 && !entries[0]?.withToolCall
      ? (entries[0] as AnswerEntry).text
      : entries
          .map((entry, index) => {
            const annotation = `${entry.afterReview ? ' | after-review' : ''}${entry.withToolCall ? ' | with-tool-call' : ''}`
            return `${MAIN_ANSWER_BOUNDARY_PREFIX}${index + 1}${annotation}>>>\n${entry.text}`
          })
          .join('\n\n')
  if (transcript.length > MAX_ASSISTANT_RESPONSE_CHARS) {
    throw new Error('fortisloop: main answer exceeds the supported size limit')
  }
  return transcript
}
