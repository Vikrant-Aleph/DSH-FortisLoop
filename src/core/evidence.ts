/**
 * Turn-scoped evidence extraction and the deterministic test gate.
 *
 * The engine prefers durable Session events because they are the source of
 * truth across live work and resumes. The thin adapter may additionally pass
 * final `tools/result` outcomes keyed by call id; those supply authoritative
 * error flags and shell exit codes when a tool result arrives.
 */

import { redactSecrets } from './redact.js'
import { cleanText, oneLine, safeExcerpt, truncateMiddle } from './text.js'
import type {
  ArtifactContent,
  ArtifactReader,
  EventLike,
  EvidenceRecord,
  EvidenceSnapshot,
  FileArtifact,
  FinalToolOutcome,
  Language,
  PendingAction,
  RequirementRecord,
  RequirementSource,
  TestGate,
  TestOutcome,
} from './types.js'

export const MAX_EVIDENCE_RECORDS = 80
export const MAX_EVIDENCE_CHARS = 32_000
export const MAX_USER_CHARS = 3_000
export const MAX_ASSISTANT_CHARS = 2_000
export const MAX_CALL_CHARS = 400
export const MAX_OUTPUT_CHARS = 1_200
export const MAX_FILE_ARTIFACTS = 6
export const MAX_FILE_ARTIFACT_CHARS = 4_000
export const MAX_ARTIFACT_PATH_CHARS = 500
/** Bounds for the main Agent's pending-action submission; it is separate untrusted data. */
export const MAX_PENDING_ACTION_CHARS = 1_000
export const MAX_PENDING_ACTION_TARGET_CHARS = 4_000
export const MAX_PENDING_ACTION_CANDIDATE_CHARS = 12_000

const ARTIFACT_PATH_KEYS = ['path', 'file_path', 'filePath', 'file', 'filename', 'target'] as const
/** The FortisLoop control tool is never a test run or a workspace mutation. */
const ACTION_REVIEW_TOOL_NAME = 'fortisloop_action_review'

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
 * A user-role message authored by subagent orchestration rather than the human.
 * These messages may continue a task without supplying a new requirement.
 */
export function isSubagentMessageSourceKind(kind: unknown): boolean {
  return kind === 'subagent-settled' || kind === 'agent-message'
}

/** True when the current turn contains a subagent notice/message and no human message. */
function hasSubagentContinuationMessage(slice: readonly EventLike[]): boolean {
  for (const event of slice) {
    if (event.type !== 'user/message') continue
    const source = asRecord(dataRecord(event)?.['source'])
    if (isSubagentMessageSourceKind(source?.['kind'])) return true
  }
  return false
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
  // The managed action-review call only submits a candidate for review. Its
  // arguments can mention tests, deploy commands or files; none of that was
  // executed by this tool, so it must not enter the deterministic test gate.
  if (name === ACTION_REVIEW_TOOL_NAME) return { call: summary, isTest: false, isChange: false }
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

const ASK_USER_TOOL_NAME = 'ask_user_question'

function parseJsonRecordText(text: string): UnknownRecord | undefined {
  try {
    return asRecord(JSON.parse(text))
  } catch {
    return undefined
  }
}

function questionDefinitions(value: unknown): unknown[] {
  return [...asArray(asRecord(value)?.['questions'])]
}

function rememberAskCall(store: Map<string, unknown[]>, callId: unknown, rawArguments: unknown): void {
  if (typeof callId !== 'string' || typeof rawArguments !== 'string') return
  const parsed = parseJsonRecordText(rawArguments)
  const questions = questionDefinitions(parsed)
  if (questions.length > 0) store.set(callId, questions)
}

interface UserAnswerSummary {
  text: string
  context?: string
}

/**
 * Turn a structured user-question answer batch into the user's original
 * choices plus minimal question context. Skips (empty selection/comment) do
 * not become positive requirements. This covers both a blocking tool result
 * and a late `user-question-reply` message.
 */
function summarizeUserAnswers(parsed: UnknownRecord, definitions: unknown[]): UserAnswerSummary | undefined {
  const questionById = new Map<string, string>()
  for (const definition of definitions) {
    const record = asRecord(definition)
    const id = asString(record?.['id'])
    const question = asString(record?.['question'])
    if (id !== undefined && question !== undefined && question.trim().length > 0) {
      questionById.set(id, question.trim())
    }
  }
  const answerValues: string[] = []
  const questions: string[] = []
  for (const item of asArray(parsed['answers'])) {
    const answer = asRecord(item)
    if (answer === undefined) continue
    const values = asArray(answer['selected']).filter(
      (value): value is string => typeof value === 'string' && value.trim().length > 0,
    )
    const custom = asString(answer['custom'])?.trim()
    if (custom !== undefined && custom.length > 0 && !values.includes(custom)) values.push(custom)
    if (values.length === 0) continue
    answerValues.push(values.join(' / '))
    const question = questionById.get(asString(answer['id']) ?? '')
    if (question !== undefined && !questions.includes(question)) questions.push(question)
  }
  if (answerValues.length === 0) return undefined
  return {
    text: answerValues.join('\n'),
    ...(questions.length === 0 ? {} : { context: questions.join('\n') }),
  }
}

function answerFromToolResult(
  data: UnknownRecord,
  definitions: unknown[] | undefined,
): UserAnswerSummary | undefined {
  if (definitions === undefined) return undefined
  const message = asRecord(data['message'])
  if (message?.['isError'] === true || data['error'] !== undefined) return undefined
  const parsed = parseJsonRecordText(readContent(message?.['content']).text)
  if (parsed === undefined || parsed['pending'] === true) return undefined
  return summarizeUserAnswers(parsed, definitions)
}

function userQuestionReplyFromMessage(data: UnknownRecord): UserAnswerSummary | undefined {
  const parsed = parseJsonRecordText(readContent(data['content']).text)
  if (parsed?.['kind'] !== 'answer_to_pending_question') return undefined
  return summarizeUserAnswers(parsed, questionDefinitions(parsed))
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
  const askCalls = new Map<string, unknown[]>()
  const registerAssistantCalls = (data: UnknownRecord): void => {
    const content = asArray(asRecord(data['message'])?.['content'])
    for (const block of content) {
      const record = asRecord(block)
      if (record?.['type'] === 'tool-call' && record['name'] === ASK_USER_TOOL_NAME) {
        rememberAskCall(askCalls, record['id'], record['arguments'])
      }
    }
  }
  for (const event of slice) {
    const data = dataRecord(event)
    if (data === undefined) continue
    if (event.type === 'user/message') {
      const source = asRecord(data['source'])
      if (source?.['kind'] === 'user') {
        userEventCount += 1
        texts.push(readContent(data['content']).text)
      } else if (source?.['kind'] === 'user-question-reply') {
        userEventCount += 1
        const summary = userQuestionReplyFromMessage(data)
        texts.push(summary?.text ?? readContent(data['content']).text)
      }
    } else if (event.type === 'assistant/message') {
      registerAssistantCalls(data)
    } else if (event.type === 'tool/call') {
      if (data['name'] === ASK_USER_TOOL_NAME) rememberAskCall(askCalls, data['callId'], data['arguments'])
    } else if (event.type === 'tool/result') {
      const summary = answerFromToolResult(data, askCalls.get(getCallId(data) ?? ''))
      if (summary !== undefined) {
        userEventCount += 1
        texts.push(summary.text)
      }
    }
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

const ANSWER_TASK_PATTERN =
  /(翻译|译成|译文|润色|改写|重写|校对|proofread|rewrite|polish|写作|撰写|文章|故事|诗歌|作文|论文|邮件|小说|文案|写[^，,。！？!?；;\n]{0,18}(?:诗|词|故事|文章|作文|邮件|信|文案|小说|报告|演讲稿|散文|短文|歌词|对联|口号|标题|句子|祝福|通知)|总结|摘要|概括|解释|说明|分析|回答|答复|如何|怎么|怎样|为什么|为何|哪里|哪儿|哪个|哪些|什么|是否|\btranslate\b|\btranslation\b|\bhow\b|\bwhy\b|\bwhere\b|\bwhat\b|\bwhich\b|\bwho\b|\bwhen\b|\b(?:write|compose|draft)\s+(?:a|an|the)?\s*(?:poem|story|essay|email|letter|article|post|summary|report|speech|song|haiku|paragraph|caption|tweet)\b|\b(?:explain|describe|summari[sz]e|answer|reply|analy[sz]e)\b)/i
const EXECUTION_TASK_PATTERN =
  /(修复|修好|修改代码|改代码|实现|重构|调试|添加|删除|移除|安装|部署|运行测试|跑测试|导出|上传|保存|创建|写入|修改文件|编辑文件|\bfix\b|\bdebug\b|\bimplement\b|\brefactor\b|\bmodify\b|\bchange\b|\bedit\b|\badd\b|\bremove\b|\bdelete\b|\binstall\b|\bdeploy\b|\bexport\b|\bupload\b|\bcreate\b|\btests?\b)/i
const MAX_REQUIREMENTS = 24
const MAX_REQUIREMENT_TEXT_CHARS = 4_000
const MAX_REQUIREMENT_CONTEXT_CHARS = 1_600
const MAX_DELIVERABLE_CHARS = 12_000

/**
 * Best-effort task-kind classification used only to decide whether the
 * assistant's final text is the deliverable under evaluation. Explicit
 * execution requests win; an answer-producing task does not require tests or
 * code changes just because those are generally useful.
 */
export function isAnswerTask(texts: readonly string[]): boolean {
  const joined = texts.join('\n')
  if (!ANSWER_TASK_PATTERN.test(joined)) return false
  // An explanation/writing request may name an execution verb inside its
  // subject ("explain how to fix ...", "解释修复步骤"). Remove only those
  // explained targets; a real remaining instruction ("fix it, then explain")
  // still marks the task as execution.
  const remainingExecution = joined
    .replace(/(?:如何|怎么|怎样|为什么|为何)[^，,。！？!?；;\n]*/g, ' ')
    .replace(/\bhow(?:\s+to)?\b[^,.;!?\n]*/gi, ' ')
    .replace(/\bwhy\b[^,.;!?\n]*/gi, ' ')
    .replace(
      /(?:修复|修改|实现|调试|安装|部署|排查|测试|重构|更新|创建|删除|添加)[^，,。！？!?；;\n]{0,12}?(?:的)?(?:步骤|方案|方法|原因|过程|流程|思路|原理|方式|教程|指南)/g,
      ' ',
    )
    .replace(
      /\b(?:fix|debug|implement|deploy|install|refactor|modify|update|change|remove|delete|add|test)\b[^,.;!?\n]{0,32}?\b(?:steps?|plans?|methods?|approaches?|guides?|tutorials?|reasons?|causes?|process(?:es)?|ways?)\b/gi,
      ' ',
    )
  return !EXECUTION_TASK_PATTERN.test(remainingExecution)
}

function looksLikeQuestionOrOptions(text: string): boolean {
  return /[?？]/.test(text) || /^\s*(?:\d+[.)、]|[-*])\s+/m.test(text)
}

const CHINESE_ORDINALS: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
}

function ordinalNumber(value: string): number | undefined {
  if (/^\d+$/.test(value)) return Number(value)
  if (value.length === 1) return CHINESE_ORDINALS[value]
  const match = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value)
  if (match === null) return undefined
  const tens = match[1] ? (CHINESE_ORDINALS[match[1]] as number) : 1
  const ones = match[2] ? (CHINESE_ORDINALS[match[2]] as number) : 0
  return tens * 10 + ones
}

function selectedOptionIndex(reply: string): number | undefined {
  const normalized = cleanText(reply).toLowerCase()
  const chinese = /第\s*([一二两三四五六七八九十\d]+)\s*(?:个|项|条|种|款|号)?/.exec(normalized)
  if (chinese?.[1] !== undefined) return ordinalNumber(chinese[1])
  const numeric = /\b(?:option|choice|number|#)\s*(\d{1,2})\b/.exec(normalized)
  if (numeric?.[1] !== undefined) return Number(numeric[1])
  const words: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 }
  const word = /\b(first|second|third|fourth|fifth)\b/.exec(normalized)
  return word?.[1] === undefined ? undefined : words[word[1]]
}

function looksLikeReferenceReply(text: string): boolean {
  return (
    selectedOptionIndex(text) !== undefined ||
    /(就按|照你|按你说|同前|同上|只改这个|这个方案|选这一个|go with (?:that|it|this)|as you (?:said|suggested)|same as (?:before|above))/i.test(
      text,
    )
  )
}

function offeredOptions(text: string): { index: number; label: string }[] {
  const options: { index: number; label: string }[] = []
  const numbered =
    /(?:^|[\s,，;；])(\d+)\s*[.)、:：]\s*(.+?)(?=(?:[,，;；]|\s+\d+\s*[.)、:：]|[。？！?]|\.(?=\s)|\n|$))/g
  for (const match of text.matchAll(numbered)) {
    const index = Number(match[1])
    const label = (match[2] ?? '').trim()
    if (label.length > 0) options.push({ index, label })
  }
  if (options.length > 0) return options
  const bullets = /^\s*[-*]\s+(.+)$/gm
  let order = 0
  for (const match of text.matchAll(bullets)) {
    order += 1
    const label = (match[1] ?? '').trim()
    if (label.length > 0) options.push({ index: order, label })
  }
  return options
}

/**
 * Turn a short reference reply such as "第二个" into minimal, source-labelled
 * option context. Only the selected option is retained; unselected options and
 * main-Agent preferences are excluded. A vague adoption such as "就按你说的"
 * carries only the explicitly referenced recommendation sentence; when that
 * cannot be isolated, no context is guessed.
 */
function referencedProposal(previous: string): string | undefined {
  const marker =
    /(我推荐|我建议|建议使用|建议采用|建议选|推荐使用|推荐选|我倾向于|我认为可以|I recommend|I suggest|I(?:'d| would) recommend|we should use|let(?:'s| us) use|go with)/i
  const match = marker.exec(previous)
  if (match === null) return undefined
  const before = previous.slice(0, match.index)
  const start = [...before.matchAll(/[。.!！？?\n]/g)].at(-1)
  const candidate = previous.slice(start === undefined ? 0 : (start.index ?? 0) + 1)
  const end = candidate.search(/[。！？]|[.!?](?=\s|$)|\n/)
  const sentence =
    end < 0 ? candidate : candidate.slice(0, end + (/[。！？]/.test(candidate[end] ?? '') ? 1 : 0))
  return truncateMiddle(cleanText(sentence.trim()), 400)
}

function minimalReferenceContext(reply: string, previous: string): string | undefined {
  if (!looksLikeReferenceReply(reply)) return undefined
  const index = selectedOptionIndex(reply)
  if (index !== undefined) {
    const selected = offeredOptions(previous).find((option) => option.index === index)
    if (selected !== undefined) {
      return `Selected from the preceding main-Agent options: option ${index} = ${truncateMiddle(cleanText(selected.label), 400)}`
    }
  }
  const proposal = referencedProposal(previous)
  if (proposal !== undefined)
    return `Referenced main-Agent proposal explicitly adopted by the user: ${proposal}`
  return undefined
}

/**
 * A requirement turn can be a modification, addition, explicit reference, or
 * structured answer to an immediately preceding task. An unmarked new request
 * is always a task pivot: topic overlap alone never merges an older task.
 */
export function isContinuationRequirementText(text: string): boolean {
  const trimmed = text.trim()
  if (looksLikeReferenceReply(trimmed)) return true
  if (
    trimmed.length <= 60 &&
    /(?:改成|改为|改回|换成|改成|switch back|revert to|change .* back to)/i.test(trimmed)
  ) {
    return true
  }
  if (
    /^(?:请|麻烦|帮我)?(?:只|仅|再|还|另外|顺便|同时|然后|接着|并且|而且|不要|别|保留|加上|补充|去掉|删除|除了|不用|不需要|按|照|同上|同前)/.test(
      trimmed,
    )
  ) {
    return true
  }
  if (
    /^(?:please\s+)?(?:also|only|just|and|but|instead|keep|remove|drop|don't|do not|no need to|same|still|again|then|next|switch|revert|use|apply|continue|follow up|change (?:it|that|this|the format|the output|the answer))\b/i.test(
      trimmed,
    )
  ) {
    return true
  }
  return /\b(?:switch back|change .* back to|go back to|as (?:above|before)|same as (?:before|above)|based on (?:the )?(?:previous|above))\b/i.test(
    trimmed,
  )
}

interface RequirementEntry {
  seq: number
  turn: number
  continuation: boolean
  /** True when the requirement came from a structured answer to the Agent's question. */
  reply: boolean
  record: RequirementRecord
}

function requirementEntry(
  seq: number,
  turn: number,
  continuation: boolean,
  reply: boolean,
  record: RequirementRecord,
): RequirementEntry {
  return { seq, turn, continuation, reply, record }
}

/**
 * Keep requirements for the current task only. Entries from the current turn
 * are always included. If every current-turn entry is a continuation/reference/
 * answer, walk earlier turns backwards only through that chain until its first
 * substantive anchor. If the current turn contains an unmarked new request,
 * that request starts a new task: earlier turns are never absorbed, even when
 * they share topic words. This is a deterministic heuristic, not semantic
 * classification.
 */
function selectCurrentTaskEntries(entries: readonly RequirementEntry[], turn: number): RequirementEntry[] {
  const current = entries.filter((entry) => entry.turn === turn)
  if (current.length === 0) return []
  const selected = [...current]
  if (!current.every((entry) => entry.continuation)) {
    return selected.sort((left, right) => left.seq - right.seq)
  }
  const firstCurrentIndex = entries.findIndex((entry) => entry.turn === turn)
  for (let index = firstCurrentIndex - 1; index >= 0; index -= 1) {
    const candidate = entries[index]
    if (candidate === undefined) continue
    selected.push(candidate)
    if (!candidate.continuation) break
  }
  return selected.sort((left, right) => left.seq - right.seq)
}

/**
 * The latest task's real-user requirement chain: the most recent substantive
 * (non-continuation) user entry and every continuation entry after it. If the
 * history contains only continuation-marked entries, all of them belong to
 * that chain, matching the backward walk of `selectCurrentTaskEntries`.
 */
function selectLatestRequirementChain(entries: readonly RequirementEntry[]): RequirementEntry[] {
  if (entries.length === 0) return []
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const candidate = entries[index]
    if (candidate !== undefined && !candidate.continuation) return entries.slice(index)
  }
  return [...entries]
}

/**
 * Collect real-user requirement history in chronological order. Only host
 * message sources that are actual user input (not plugin feedback) count;
 * assistant claims and tool output never become requirements. A preceding
 * main-Agent question/option message is retained only as clearly separate
 * reference context for a short reply such as "the second one".
 */
function collectRequirementEntries(
  events: readonly EventLike[],
  forcedContinuationTurns?: ReadonlySet<number>,
  limits: { text?: number; context?: number } = {},
): RequirementEntry[] {
  const textLimit = limits.text ?? MAX_REQUIREMENT_TEXT_CHARS
  const contextLimit = limits.context ?? MAX_REQUIREMENT_CONTEXT_CHARS
  const entries: RequirementEntry[] = []
  let questionContext: string | undefined
  const askCalls = new Map<string, unknown[]>()
  let currentTurn = 0
  for (const event of events) {
    const data = dataRecord(event)
    if (data === undefined) continue
    if (event.type === 'turn/start' && typeof data['turn'] === 'number') {
      currentTurn = data['turn']
      continue
    }
    if (event.type === 'assistant/message') {
      const message = asRecord(data['message'])
      for (const block of asArray(message?.['content'])) {
        const record = asRecord(block)
        if (record?.['type'] === 'tool-call' && record['name'] === ASK_USER_TOOL_NAME) {
          rememberAskCall(askCalls, record['id'], record['arguments'])
        }
      }
      const text = readContent(message?.['content']).text.trim()
      questionContext = text.length > 0 && looksLikeQuestionOrOptions(text) ? text : undefined
      continue
    }
    if (event.type === 'tool/call') {
      if (data['name'] === ASK_USER_TOOL_NAME) rememberAskCall(askCalls, data['callId'], data['arguments'])
      continue
    }
    if (event.type === 'tool/result') {
      const definitions = askCalls.get(getCallId(data) ?? '')
      const summary = answerFromToolResult(data, definitions)
      if (summary !== undefined) {
        entries.push(
          requirementEntry(event.seq, currentTurn, true, true, {
            text: truncateMiddle(redactSecrets(summary.text), textLimit),
            ...(summary.context === undefined
              ? {}
              : { context: truncateMiddle(redactSecrets(summary.context), contextLimit) }),
          }),
        )
        questionContext = undefined
      }
      continue
    }
    if (event.type !== 'user/message') continue
    const source = asRecord(data['source'])?.['kind']
    if (source !== 'user' && source !== 'user-question-reply') continue
    const content = readContent(data['content'])
    const text = withNonTextMarker(content.text, content.nonText).trim()
    if (text.length === 0) continue
    const replySummary = source === 'user-question-reply' ? userQuestionReplyFromMessage(data) : undefined
    const requirementText = replySummary?.text ?? text
    const referenceContext =
      replySummary?.context ??
      (questionContext === undefined ? undefined : minimalReferenceContext(text, questionContext))
    entries.push(
      requirementEntry(
        event.seq,
        currentTurn,
        source === 'user-question-reply' ||
          forcedContinuationTurns?.has(currentTurn) === true ||
          isContinuationRequirementText(requirementText),
        source === 'user-question-reply',
        {
          text: truncateMiddle(redactSecrets(requirementText), textLimit),
          ...(referenceContext === undefined
            ? {}
            : { context: truncateMiddle(redactSecrets(referenceContext), contextLimit) }),
        },
      ),
    )
    questionContext = undefined
  }
  return entries
}

/** Full chronological real-user requirement history (used by diagnostics/tests). */
export function collectRequirementRecords(events: readonly EventLike[]): RequirementRecord[] {
  return collectRequirementEntries(events)
    .map((entry) => entry.record)
    .slice(-MAX_REQUIREMENTS)
}

/** One real-user requirement history entry with stable identity for recheck scopes. */
export interface RequirementHistoryEntry {
  id: string
  seq: number
  turn: number
  continuation: boolean
  record: RequirementRecord
}

/**
 * Lossless requirement history for the unified builder: real user words are
 * not pre-truncated here (the builder compresses only after all effective
 * constraints and total bounds are known). Ids are stable for the same event
 * history so focus groups and prior PASS scopes can reference `R1`, `R2`, ... .
 */
export function collectRequirementHistory(
  events: readonly EventLike[],
  forcedContinuationTurns?: ReadonlySet<number>,
): RequirementHistoryEntry[] {
  const entries = collectRequirementEntries(events, forcedContinuationTurns, {
    text: 10_000_000,
    context: 10_000_000,
  })
  return entries.map((entry, index) => {
    const id = `R${index + 1}`
    const source: RequirementSource = entry.continuation
      ? entry.reply
        ? 'clarification'
        : 'correction'
      : 'original'
    return {
      id,
      seq: entry.seq,
      turn: entry.turn,
      continuation: entry.continuation,
      record: {
        ...entry.record,
        id,
        turn: entry.turn,
        seq: entry.seq,
        source,
      },
    }
  })
}

/**
 * Extract the current turn's evidence in durable order and assign contiguous
 * evidence ids. Returns `null` when the turn has no real user-authored input.
 */
export function buildEvidenceSnapshot(
  events: readonly EventLike[],
  turn: number,
  finalOutcomes?: ReadonlyMap<string, FinalToolOutcome>,
  options: {
    forceContinuation?: boolean
    continuationTurns?: readonly number[]
    readArtifact?: ArtifactReader
  } = {},
): EvidenceSnapshot | null {
  const slice = getTurnEvents(events, turn)
  if (slice === null) return null
  const { texts: userTexts, userEventCount } = extractTextRequirements(slice)
  const subagentContinuation = userEventCount === 0 && hasSubagentContinuationMessage(slice)
  if (userEventCount === 0 && !subagentContinuation) return null
  const forcedTurns = new Set<number>(options.continuationTurns ?? [])
  if (options.forceContinuation === true) forcedTurns.add(turn)
  const collectedEntries = collectRequirementEntries(events, forcedTurns)
  const scopedEntries = subagentContinuation
    ? selectLatestRequirementChain(collectedEntries)
    : selectCurrentTaskEntries(collectedEntries, turn)
  // A notification/message can only continue an existing task; without a real
  // user requirement there is nothing to anchor verification to.
  if (subagentContinuation && scopedEntries.length === 0) return null
  const requirements = scopedEntries.map((entry) => entry.record).slice(-MAX_REQUIREMENTS)
  const taskTurns = new Set<number>(scopedEntries.map((entry) => entry.turn))
  if (subagentContinuation) {
    // A notice-only intermediate turn is still part of the same task. Keep the
    // whole contiguous range from the selected chain's first turn so its root
    // change/test evidence is included, without reaching earlier tasks.
    let firstTurn = turn
    for (const entry of scopedEntries) {
      if (entry.turn < firstTurn) firstTurn = entry.turn
    }
    for (let taskTurn = firstTurn; taskTurn <= turn; taskTurn += 1) {
      taskTurns.add(taskTurn)
    }
  }
  taskTurns.add(turn)
  const taskSlice = [...taskTurns]
    .sort((left, right) => left - right)
    .flatMap((taskTurn) => getTurnEvents(events, taskTurn) ?? [])
  const currentTurnSeqs = new Set(slice.map((event) => event.seq))
  const requirementTexts = requirements.map((record) => record.text)
  const requiresTests = detectTestRequirement(requirementTexts.length > 0 ? requirementTexts : userTexts)
  const language = detectLanguage(requirementTexts.length > 0 ? requirementTexts : userTexts)
  const answerTask = isAnswerTask(requirementTexts.length > 0 ? requirementTexts : userTexts)

  // Calls may be recorded by their own `tool/call` event or only as a
  // tool-call block of the assistant message. Both carry name and raw args.
  const calls = new Map<string, { name: string; rawArguments: string }>()
  for (const event of taskSlice) {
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

  const artifacts: FileArtifact[] = []
  if (options.readArtifact !== undefined) {
    const seenArtifactPaths = new Set<string>()
    for (const call of calls.values()) {
      if (artifacts.length >= MAX_FILE_ARTIFACTS) break
      if (!classifyToolCall(call.name, call.rawArguments).isChange) continue
      const parsed = parseJsonRecordText(call.rawArguments)
      if (parsed === undefined) continue
      let requestedPath: string | undefined
      for (const key of ARTIFACT_PATH_KEYS) {
        const value = asString(parsed[key])?.trim()
        if (value !== undefined && value.length > 0) {
          requestedPath = value
          break
        }
      }
      if (requestedPath === undefined || seenArtifactPaths.has(requestedPath)) continue
      seenArtifactPaths.add(requestedPath)
      let source: ArtifactContent | undefined
      try {
        source = options.readArtifact(requestedPath)
      } catch {
        source = undefined
      }
      if (source === undefined) continue
      const redacted = redactSecrets(source.content)
      const truncated = source.truncated === true || redacted.length > MAX_FILE_ARTIFACT_CHARS
      artifacts.push({
        path: truncateMiddle(redactSecrets(requestedPath), MAX_ARTIFACT_PATH_CHARS),
        content: truncateMiddle(redacted, MAX_FILE_ARTIFACT_CHARS),
        ...(truncated ? { truncated: true } : {}),
      })
    }
  }

  const drafts: Draft[] = []
  let order = 0
  const push = (draft: NewDraft): void => {
    drafts.push({ ...draft, order } as Draft)
    order += 1
  }
  for (const event of taskSlice) {
    if (!isFiniteSeq(event.seq)) continue
    const data = dataRecord(event)
    if (
      (event.type === 'user/message' || event.type === 'assistant/message') &&
      !currentTurnSeqs.has(event.seq)
    ) {
      continue
    }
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

  let records: DraftRecord[] = drafts.map((draft) => {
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

  // A later task-turn change makes earlier tests stale evidence; drop only
  // those tests, retaining prior writes/checks and the new passing evidence.
  const latestChangeSeq = records.findLast((record) => record.kind === 'tool' && record.change)?.seq
  if (latestChangeSeq !== undefined) {
    records = records.filter(
      (record) => !(record.kind === 'tool' && record.test && record.seq <= latestChangeSeq),
    )
  }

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
  let deliverable: string | undefined
  if (answerTask) {
    let rawDeliverable: string | undefined
    for (const event of taskSlice) {
      if (event.type !== 'assistant/message') continue
      const text = readContent(asRecord(dataRecord(event)?.['message'])?.['content']).text
      if (text.trim().length > 0) rawDeliverable = text
    }
    if (rawDeliverable !== undefined) {
      deliverable = truncateMiddle(redactSecrets(rawDeliverable), MAX_DELIVERABLE_CHARS)
    }
  }
  return {
    turn,
    evidence,
    gate,
    language,
    ...(requirements.length === 0 ? {} : { requirements }),
    ...(deliverable === undefined ? {} : { deliverable }),
    ...(artifacts.length === 0 ? {} : { artifacts }),
  }
}

/**
 * Redact and bound the submitted pending action. The three fields are kept
 * exactly enough to identify the candidate; empty fields make the submission
 * unusable, which the caller reports as "not started" rather than starting a
 * review of a different operation.
 */
export function normalizePendingAction(pendingAction: PendingAction): PendingAction | null {
  if (typeof pendingAction !== 'object' || pendingAction === null) return null
  const { action, target, candidate } = pendingAction
  if (typeof action !== 'string' || typeof target !== 'string' || typeof candidate !== 'string') return null
  const normalized: PendingAction = {
    action: safeExcerpt(action, MAX_PENDING_ACTION_CHARS),
    target: safeExcerpt(target, MAX_PENDING_ACTION_TARGET_CHARS),
    candidate: safeExcerpt(candidate, MAX_PENDING_ACTION_CANDIDATE_CHARS),
  }
  return normalized.action.length > 0 && normalized.target.length > 0 && normalized.candidate.length > 0
    ? normalized
    : null
}

/**
 * Build the evidence for a pre-execution action review. It reuses the passive
 * snapshot (real user requirements, continuation history, tool records,
 * artifacts and the deterministic test gate) but deliberately removes the
 * deliverable: an intermediate assistant message is not an approved artifact
 * for an action that has not happened yet. The pending action is attached only
 * as untrusted review input, never merged into requirements or evidence.
 */
export function buildActionReviewSnapshot(
  events: readonly EventLike[],
  turn: number,
  pendingAction: PendingAction,
  finalOutcomes?: ReadonlyMap<string, FinalToolOutcome>,
  options: {
    forceContinuation?: boolean
    continuationTurns?: readonly number[]
    readArtifact?: ArtifactReader
  } = {},
): EvidenceSnapshot | null {
  const normalized = normalizePendingAction(pendingAction)
  if (normalized === null) return null
  const snapshot = buildEvidenceSnapshot(events, turn, finalOutcomes, options)
  if (snapshot === null) return null
  const actionSnapshot: EvidenceSnapshot = { ...snapshot, pendingAction: normalized }
  delete actionSnapshot.deliverable
  return actionSnapshot
}

/** Build a concise, non-sensitive one-line summary of a tool call for logs or tests. */
export function oneLineCallSummary(name: string, rawArguments: string): string {
  return oneLine(truncateMiddle(classifyToolCall(name, rawArguments).call, MAX_CALL_CHARS))
}
