/**
 * Turn-scoped evidence extraction and the deterministic test gate.
 *
 * The engine prefers durable Session events because they are the source of
 * truth across live work and resumes. The thin adapter may additionally pass
 * final `tools/result` outcomes keyed by call id; those supply authoritative
 * error flags and shell exit codes when a tool result arrives.
 */

import { cleanText, oneLine, safeExcerpt, truncateMiddle } from './text.js'
import type {
  EventLike,
  EvidenceRecord,
  EvidenceSnapshot,
  FinalToolOutcome,
  Language,
  TestGate,
  TestOutcome,
} from './types.js'

export const MAX_EVIDENCE_RECORDS = 80
export const MAX_EVIDENCE_CHARS = 32_000
export const MAX_USER_CHARS = 3_000
export const MAX_ASSISTANT_CHARS = 2_000
export const MAX_CALL_CHARS = 400
export const MAX_OUTPUT_CHARS = 1_200

type Draft =
  | { seq: number; order: number; kind: 'user'; text: string }
  | { seq: number; order: number; kind: 'assistant'; text: string }
  | {
      seq: number
      order: number
      kind: 'tool'
      tool: string
      call: string
      ok: boolean
      change: boolean
      test: boolean
      testOutcome: TestOutcome | null
      output: string
    }

type DistributiveOmit<T, K extends PropertyKey> = T extends T ? Omit<T, K> : never

type DraftRecord = DistributiveOmit<EvidenceRecord, 'id'>

type NewDraft =
  | { seq: number; kind: 'user'; text: string }
  | { seq: number; kind: 'assistant'; text: string }
  | {
      seq: number
      kind: 'tool'
      tool: string
      call: string
      ok: boolean
      change: boolean
      test: boolean
      testOutcome: TestOutcome | null
      output: string
    }

export interface ToolCallClassification {
  call: string
  isTest: boolean
  isChange: boolean
}

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function firstString(record: UnknownRecord | undefined, keys: readonly string[]): string | undefined {
  if (record === undefined) return undefined
  for (const key of keys) {
    const value = asString(record[key])
    if (value !== undefined && value.length > 0) return value
  }
  return undefined
}

function dataRecord(event: EventLike): UnknownRecord | undefined {
  return asRecord(event.data)
}

function isFiniteSeq(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** True for a top-level Agent session. Missing optional header fields do not disqualify a turn. */
export function isMainAgentHeader(header: unknown): boolean {
  const record = asRecord(header)
  if (record === undefined) return true
  if (record['origin'] === 'subagent' || record['origin'] === 'side') return false
  const depth = record['delegationDepth']
  if (typeof depth === 'number' && depth > 0) return false
  return true
}

/**
 * Return the current turn's event slice, from its last matching `turn/start`
 * to (but excluding) a matching `turn/end` when one is already present.
 */
export function getTurnEvents(events: readonly EventLike[], turn: number): EventLike[] | null {
  let startIndex = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === undefined) continue
    if (event.type === 'turn/start' && dataRecord(event)?.['turn'] === turn) {
      startIndex = index
      break
    }
  }
  if (startIndex < 0) return null
  let endIndex = events.length
  for (let index = startIndex + 1; index < events.length; index += 1) {
    const event = events[index]
    if (event !== undefined && event.type === 'turn/end' && dataRecord(event)?.['turn'] === turn) {
      endIndex = index
      break
    }
  }
  return events.slice(startIndex, endIndex)
}

/**
 * Detect an output-truncated turn from durable stream records. Missing or
 * unrecognised stream shapes are not treated as truncation.
 */
export function isTruncatedTurn(events: readonly EventLike[], turn: number): boolean {
  const slice = getTurnEvents(events, turn)
  if (slice === null) return false
  for (const event of slice) {
    if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') continue
    const stream = asArray(dataRecord(event)?.['stream'])
    for (const item of stream) {
      const record = asRecord(item)
      if (record === undefined) continue
      const chunk = record['type'] === 'chunk' ? asRecord(record['chunk']) : undefined
      if (chunk === undefined || chunk['type'] !== 'finish') continue
      const reason = asRecord(chunk['reason'])
      if (reason?.['kind'] === 'max-tokens') return true
    }
  }
  return false
}

const NEGATED_TEST_REQUEST =
  /(?:不要|不用|无需|不需要|不必|别|禁止|勿)[^。\n]{0,20}(?:测试|test)|(?:do\s+not|don't|dont|without|no\s+need\s+to|not\s+required\s+to)[^\n]{0,48}\btests?\b|(?:never\s+mind|no\s+more)[^\n]{0,48}\btests?\b/i

const MUST_NOT_SKIP_TESTS =
  /(?:不要|别)(?:跳过|忽略|漏掉|省掉)[^。\n]{0,8}(?:测试|回归测试)|(?:do\s+not|don't|dont)\s+(?:skip|forget|omit|neglect)\b[^\n]{0,30}\btests?\b/i

const TEST_REQUESTS: readonly RegExp[] = [
  /(?:运行|跑|执行|补|补齐|添加|加|写|编写|确保|确认|验证|复跑|重跑|做到|保证)[^。\n]{0,24}(?:测试|回归测试|test)/i,
  /\b(?:run|execute|add|write|make|ensure|verify|check|confirm|re-?run)\b[^\n]{0,60}\b(?:tests?|test\s+suites?|regression\s+tests?)\b/i,
  /\b(?:need|needs|want|wants|require|requires)\b[^\n]{0,30}\b(?:tests?|test\s+suites?|regression\s+tests?)\b[^\n]{0,16}\b(?:to\s+)?(?:pass|be\s+green)\b/i,
  // An explicit pass/green requirement, never a descriptive mention of a past result.
  /\b(?:tests?|unit\s+tests?|regression\s+tests?|test\s+suites?)\s+(?:must|should|shall|need\s+to|have\s+to|are\s+expected\s+to|are\s+required\s+to)\s+(?:all\s+)?(?:pass|passes?|be\s+green|go\s+green|succeed)\b/i,
  /(?:测试|回归测试)[^。\n]{0,12}(?:必须|应当|应该|需要|需|都要|一定要|务必)[^。\n]{0,6}(?:通过|全绿|成功|pass)/i,
  /(?:测试|回归测试)[^。\n]{0,8}(?:通过|全绿|成功)[^。\n]{0,8}(?:后|之后|时)[^。\n]{0,16}(?:告诉|报告|说明|通知|回复|反馈)/i,
  /^test\s+(?:it|this|that|the|these|your|our|whether|if)\b/i,
  /^测试(?:一下|这个|那个|修复|它|该)/,
]

/** Clause-opening words that do not change whether the clause requests or explains something. */
const CLAUSE_PREFIX =
  /^(?:(?:please|kindly|simply|just|only|also|and|then|so|now|请|麻烦|只|仅|也|再|并|然后|同时)\s*[,，:：]?\s*)+/i

/** Explanations and questions about tests are analysis requests, not test-run requests. */
const ANALYTIC_FRAME =
  /^(?:explain|analy[sz]e|describe|clarify|interpret|why\b|how\s+come\b|what\s+(?:does|is|are|do)\b|tell\s+me\s+why\b|解释|分析|说明|描述|讲解|为什么|为何|是什么原因)/i

/**
 * Whether the user's text asks for tests to be run or to pass.
 * Clauses are applied in order, so a later correction can withdraw an earlier
 * test request. Negated clauses and explanation frames never add a request.
 */
export function detectTestRequirement(texts: readonly string[]): boolean {
  let required = false
  for (const text of texts) {
    for (const rawClause of text.split(/[。！？!?；;，,\n]+|\.(?=\s|$)/)) {
      const clause = rawClause.trim().replace(CLAUSE_PREFIX, '')
      if (clause.length === 0) continue
      if (MUST_NOT_SKIP_TESTS.test(clause)) {
        required = true
        continue
      }
      if (NEGATED_TEST_REQUEST.test(clause)) {
        required = false
        continue
      }
      if (ANALYTIC_FRAME.test(clause)) continue
      if (TEST_REQUESTS.some((pattern) => pattern.test(clause))) required = true
    }
  }
  return required
}

export function detectLanguage(texts: readonly string[]): Language {
  return /[\u3400-\u9fff]/.test(texts.join('\n')) ? 'zh' : 'en'
}

const TEST_COMMAND =
  /\b(?:vitest|jest|pytest|mocha|ava|tap|(?:pnpm|npm|yarn|bun)\s+(?:-\S+\s+)*(?:run\s+)?test(?::[\w:-]+)?|node\s+--test|go\s+test|cargo\s+test|dotnet\s+test|mvn\s+test|(?:gradle|gradlew)\s+test|deno\s+test|playwright\s+test|cypress\s+(?:run|open))\b/i

const TEST_TOOL_NAME =
  /^(?:run[_-]?)?tests?(?:[_-](?:suite|runner))?$|^(?:run[_-]?)?test[_-](?:suite|runner)$/i

const FILE_WRITING_TOOL =
  /^(?:(?:fs|file)[_-])?(?:write|edit|patch|replace|delete|remove|move|rename|create)(?:_file|_files|_text|_path)?$/i
const EXTRA_WRITING_TOOLS = new Set([
  'apply_patch',
  'str_replace_editor',
  'str_replace_based_edit_tool',
  'multiedit',
  'apply_patch_file',
])

const SHELL_TOOL =
  /^(?:pwsh|powershell|bash|zsh|sh|shell|terminal|exec|execute|command|run_command|execute_command|run_shell|run_shell_command|run_code)$/i

const MUTATION_COMMANDS: readonly RegExp[] = [
  /\b(?:out-file|set-content|add-content|clear-content|remove-item|move-item|copy-item|rename-item|new-item|set-itemproperty)\b/i,
  /\b(?:apply_patch|git\s+apply)\b/i,
  /\b(?:rm|rmdir|del|erase|mv|cp|copy|move|ren|rename|touch|mkdir|md|chmod|chown|ln|tee|dd|truncate)\s+/i,
  /\bsed\s+(?:-i|--in-place)\b/i,
  /\bperl\s+-[a-z]*i\b/i,
  /\bgit\s+(?:add|commit|checkout|switch|reset|clean|merge|rebase|restore|rm|mv|stash|cherry-pick|am|apply|pull)\b/i,
  /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|remove|rm|uninstall|update|up|upgrade|link)\b/i,
  /\b(?:pip|pip3|python\s+-m\s+pip|uv)\s+(?:install|add|remove|uninstall)\b/i,
  /(?<![0-9])>{1,2}\s*(?!\$?null\b|\/dev\/null\b)[^\s&]/i,
  /\b(?:writeFile|writeFileSync|appendFile|appendFileSync)\(/i,
  /\b(?:write_text|write_text_file|write_bytes)\(/i,
  /\bopen\([^)]*['"]w/i,
]

/**
 * Summarise a logged tool call and assign the two coarse classifications the
 * deterministic gate needs. These are heuristics, not a security boundary.
 */
export function classifyToolCall(name: string, rawArguments: string): ToolCallClassification {
  let parsed: unknown
  try {
    parsed = rawArguments.trim() === '' ? undefined : JSON.parse(rawArguments)
  } catch {
    parsed = undefined
  }
  const fields = asRecord(parsed)
  const command = firstString(fields, ['command', 'cmd', 'script', 'code'])
  const summaryKeys = [
    'command',
    'cmd',
    'path',
    'file',
    'file_path',
    'filePath',
    'target',
    'query',
    'url',
    'pattern',
    'code',
  ]
  let summary = ''
  if (fields !== undefined) {
    const parts: string[] = []
    for (const key of summaryKeys) {
      const value = fields[key]
      if (typeof value === 'string' && value.length > 0) parts.push(`${key}=${value}`)
      else if (typeof value === 'number' || typeof value === 'boolean') parts.push(`${key}=${String(value)}`)
    }
    if (parts.length > 0) summary = parts.join(' ')
    else {
      try {
        summary = JSON.stringify(fields) ?? ''
      } catch {
        summary = rawArguments
      }
    }
  } else {
    summary = rawArguments
  }
  summary = cleanText(summary)
  if (summary.length === 0) summary = '(no arguments)'

  const commandOrSummary = command ?? summary
  const isShell = SHELL_TOOL.test(name)
  const isTest = TEST_COMMAND.test(commandOrSummary) || TEST_TOOL_NAME.test(name)
  let isChange = EXTRA_WRITING_TOOLS.has(name.toLowerCase()) || FILE_WRITING_TOOL.test(name)
  if (!isChange && (isShell || command !== undefined)) {
    if (MUTATION_COMMANDS.some((pattern) => pattern.test(commandOrSummary))) isChange = true
  }
  if (isTest && /\s(?:--update(?:-snapshots?)?|-u)\b/i.test(commandOrSummary)) isChange = true
  return { call: summary, isTest, isChange }
}

interface ContentSummary {
  text: string
  nonText: number
}

function readContent(content: unknown): ContentSummary {
  const blocks = asArray(content)
  const texts: string[] = []
  let nonText = 0
  for (const item of blocks) {
    const block = asRecord(item)
    if (block === undefined) continue
    if (block['type'] === 'text' && typeof block['text'] === 'string') texts.push(block['text'])
    else if (block['type'] !== 'text') nonText += 1
  }
  return { text: texts.join('\n'), nonText }
}

function withNonTextMarker(base: string, nonText: number): string {
  if (nonText === 0) return base
  const marker = `[${nonText} non-text block${nonText === 1 ? '' : 's'} omitted]`
  return base.length > 0 ? `${base}\n${marker}` : marker
}

function describeError(error: unknown): string {
  const record = asRecord(error)
  if (record === undefined) return ''
  const code = asString(record['code']) ?? asString(record['name'])
  const reason = asString(record['reason'])
  if (code === undefined) return ''
  return reason === undefined ? `[error ${code}]` : `[error ${code}: ${reason}]`
}

function inferTestOutcome(ok: boolean, final: FinalToolOutcome | undefined, output: string): TestOutcome {
  if (!ok) return 'failed'
  if (/\[(?:timed out after|killed by signal|stopped:|still running after)/.test(output)) return 'failed'
  if (/\[sandbox:[^\]]*denied/i.test(output)) return 'failed'
  if (final !== undefined && 'exitCode' in final) {
    if (final.exitCode === null || final.exitCode === undefined) return 'failed'
    if (final.exitCode !== 0) return 'failed'
    // A zero exit with an explicit failure summary is contradictory; do not count it as passed.
    if (/\b[1-9]\d*\s+(?:tests?\s+)?failed\b/i.test(output)) return 'failed'
    return 'passed'
  }
  const exitCodes = [...output.matchAll(/\[exit code: (-?\d+)\]/g)]
  const lastExit = exitCodes.at(-1)
  if (lastExit !== undefined) {
    const code = Number.parseInt(lastExit[1] ?? '', 10)
    return code === 0 ? 'passed' : 'failed'
  }
  if (/\b[1-9]\d*\s+(?:tests?\s+)?failed\b/i.test(output)) return 'failed'
  return 'passed'
}

function getCallId(data: UnknownRecord | undefined): string | undefined {
  if (data === undefined) return undefined
  const message = asRecord(data['message'])
  const fromMessage = asString(message?.['toolCallId'])
  if (fromMessage !== undefined) return fromMessage
  const source = asRecord(message?.['source'])
  const fromSource = asString(source?.['callId'])
  if (fromSource !== undefined) return fromSource
  return asString(data['callId'])
}

function extractTextRequirements(slice: readonly EventLike[]): { texts: string[]; userEventCount: number } {
  const texts: string[] = []
  let userEventCount = 0
  for (const event of slice) {
    if (event.type !== 'user/message') continue
    const data = dataRecord(event)
    const source = asRecord(data?.['source'])
    if (source?.['kind'] !== 'user') continue
    userEventCount += 1
    const content = readContent(data?.['content'])
    texts.push(content.text)
  }
  return { texts, userEventCount }
}

export function computeTestGate(records: readonly EvidenceRecord[], required: boolean): TestGate {
  const tools = records.filter(
    (record): record is Extract<EvidenceRecord, { kind: 'tool' }> => record.kind === 'tool',
  )
  let latestChangeSeq: number | null = null
  for (const record of tools) {
    if (record.change) latestChangeSeq = record.seq
  }
  let latestTest: Extract<EvidenceRecord, { kind: 'tool' }> | null = null
  for (const record of tools) {
    if (!record.test) continue
    if (latestChangeSeq !== null && record.seq <= latestChangeSeq) continue
    latestTest = record
  }
  const satisfied =
    latestTest !== null && latestTest.seq !== null && latestTest.testOutcome === 'passed' && latestTest.ok
  return {
    required,
    satisfied,
    latestChangeSeq,
    latestTestSeq: latestTest?.seq ?? null,
    latestTestOutcome: latestTest?.testOutcome ?? null,
  }
}

/**
 * Extract the current turn's evidence in durable order and assign contiguous
 * evidence ids. Returns `null` when the turn has no real user-authored input.
 */
export function buildEvidenceSnapshot(
  events: readonly EventLike[],
  turn: number,
  finalOutcomes?: ReadonlyMap<string, FinalToolOutcome>,
): EvidenceSnapshot | null {
  const slice = getTurnEvents(events, turn)
  if (slice === null) return null
  const { texts: userTexts, userEventCount } = extractTextRequirements(slice)
  if (userEventCount === 0) return null
  const requiresTests = detectTestRequirement(userTexts)
  const language = detectLanguage(userTexts)

  // Calls may be recorded by their own `tool/call` event or only as a
  // tool-call block of the assistant message. Both carry name and raw args.
  const calls = new Map<string, { name: string; rawArguments: string }>()
  for (const event of slice) {
    if (event.type === 'tool/call') {
      const data = dataRecord(event)
      const callId = asString(data?.['callId'])
      const name = asString(data?.['name'])
      if (callId !== undefined && name !== undefined) {
        calls.set(callId, { name, rawArguments: asString(data?.['arguments']) ?? '' })
      }
    } else if (event.type === 'assistant/message') {
      for (const block of asArray(asRecord(dataRecord(event)?.['message'])?.['content'])) {
        const record = asRecord(block)
        if (record?.['type'] !== 'tool-call') continue
        const id = asString(record['id'])
        const name = asString(record['name'])
        if (id !== undefined && name !== undefined && !calls.has(id)) {
          calls.set(id, { name, rawArguments: asString(record['arguments']) ?? '' })
        }
      }
    }
  }

  const drafts: Draft[] = []
  let order = 0
  const push = (draft: NewDraft): void => {
    drafts.push({ ...draft, order } as Draft)
    order += 1
  }
  for (const event of slice) {
    if (!isFiniteSeq(event.seq)) continue
    const data = dataRecord(event)
    if (event.type === 'user/message') {
      const source = asRecord(data?.['source'])
      if (source?.['kind'] !== 'user') continue
      const content = readContent(data?.['content'])
      const text = withNonTextMarker(content.text, content.nonText)
      push({ seq: event.seq, kind: 'user', text: text.trim().length > 0 ? text : '(no text)' })
    } else if (event.type === 'assistant/message') {
      const message = asRecord(data?.['message'])
      const content = readContent(message?.['content'])
      if (content.text.trim().length > 0) {
        push({ seq: event.seq, kind: 'assistant', text: content.text })
      }
    } else if (event.type === 'tool/result') {
      const message = asRecord(data?.['message'])
      const callId = getCallId(data) ?? `unknown:${event.seq}`
      const call = calls.get(callId)
      const toolName = call?.name ?? 'unknown'
      const rawArguments = call?.rawArguments ?? ''
      const classification = classifyToolCall(toolName, rawArguments)
      const content = readContent(message?.['content'])
      const isErrorEvent =
        message?.['isError'] === true || (data?.['error'] !== undefined && data?.['error'] !== null)
      const final = finalOutcomes?.get(callId)
      const ok = final !== undefined ? !final.isError : !isErrorEvent
      let output = withNonTextMarker(content.text, content.nonText)
      if (output.length === 0) output = '(no output)'
      const errorSuffix = describeError(data?.['error'])
      if (!ok && errorSuffix.length > 0 && !output.includes('[error ')) output = `${output}\n${errorSuffix}`
      const testOutcome = classification.isTest ? inferTestOutcome(ok, final, content.text) : null
      push({
        seq: event.seq,
        kind: 'tool',
        tool: toolName,
        call: classification.call,
        ok,
        change: ok && classification.isChange,
        test: classification.isTest,
        testOutcome,
        output,
      })
    }
  }

  drafts.sort((left, right) => left.seq - right.seq || left.order - right.order)

  const records: DraftRecord[] = drafts.map((draft) => {
    if (draft.kind === 'user') {
      return { seq: draft.seq, kind: 'user', text: safeExcerpt(draft.text, MAX_USER_CHARS) }
    }
    if (draft.kind === 'assistant') {
      return { seq: draft.seq, kind: 'assistant', text: safeExcerpt(draft.text, MAX_ASSISTANT_CHARS) }
    }
    return {
      seq: draft.seq,
      kind: 'tool',
      tool: draft.tool,
      call: safeExcerpt(draft.call, MAX_CALL_CHARS),
      ok: draft.ok,
      change: draft.change,
      test: draft.test,
      testOutcome: draft.testOutcome,
      output: safeExcerpt(draft.output, MAX_OUTPUT_CHARS),
    }
  })

  // Keep user requests and the latest decisive records while trimming older
  // optional context to the byte bound.
  const lastAssistantIndex = records.findLastIndex((record) => record.kind === 'assistant')
  const lastChangeIndex = records.findLastIndex((record) => record.kind === 'tool' && record.change)
  const lastTestIndex = records.findLastIndex((record) => record.kind === 'tool' && record.test)
  const withIds = (items: DraftRecord[]): (DraftRecord & { id: string })[] =>
    items.map((record, index) => ({ ...record, id: `E${index + 1}` }))
  // Reserve room for the snapshot envelope (turn, gate, language, tags).
  const evidenceBudget = MAX_EVIDENCE_CHARS - 512
  while (
    records.length > 0 &&
    (records.length > MAX_EVIDENCE_RECORDS || JSON.stringify(withIds(records)).length > evidenceBudget)
  ) {
    let dropIndex = -1
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index]
      if (record === undefined) continue
      if (record.kind === 'user') continue
      if (record.kind === 'assistant' && index === lastAssistantIndex) continue
      if (record.kind === 'tool' && (index === lastChangeIndex || index === lastTestIndex)) continue
      dropIndex = index
      break
    }
    if (dropIndex < 0) {
      // All remaining records are protected: drop the oldest user message other than the newest one.
      const newestUserIndex = records.findLastIndex((record) => record.kind === 'user')
      dropIndex = records.findIndex((record, index) => record.kind === 'user' && index !== newestUserIndex)
    }
    if (dropIndex < 0) break
    records.splice(dropIndex, 1)
  }

  const evidence: EvidenceRecord[] = records.map((record, index) => {
    const id = `E${index + 1}`
    if (record.kind === 'user') return { ...record, id }
    if (record.kind === 'assistant') return { ...record, id }
    return { ...record, id }
  })
  const gate = computeTestGate(evidence, requiresTests)
  return { turn, evidence, gate, language }
}

/** Build a concise, non-sensitive one-line summary of a tool call for logs or tests. */
export function oneLineCallSummary(name: string, rawArguments: string): string {
  return oneLine(truncateMiddle(classifyToolCall(name, rawArguments).call, MAX_CALL_CHARS))
}
