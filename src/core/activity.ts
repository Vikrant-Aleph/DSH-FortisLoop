/**
 * Build bounded, redacted activity rows for FortisLoop verification and repair
 * groups. Each thinking row keeps its complete (bounded) reasoning for
 * expansion; each tool row keeps a compact summary plus bounded input/output
 * and is updated with its result under the same stable id.
 */

import { redactSecrets } from './redact.js'
import { cleanText, oneLine, safeExcerpt } from './text.js'
import type { EventLike, EvidenceSnapshot, StatusActivity, StatusActivityKind } from './types.js'

export const MAX_ACTIVITY_TEXT_CHARS = 240
export const MAX_ACTIVITY_REASONING_CHARS = 8_000
export const MAX_ACTIVITY_INPUT_CHARS = 4_000
export const MAX_ACTIVITY_OUTPUT_CHARS = 4_000

type UnknownRecord = Record<string, unknown>

interface ActivityCollector {
  consume(event: EventLike): StatusActivity[]
}

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** One redacted, single-line collapsed summary with a plain ellipsis (no omission marker). */
function preview(value: unknown, maxChars = MAX_ACTIVITY_TEXT_CHARS): string {
  if (typeof value !== 'string') return ''
  const line = oneLine(cleanText(redactSecrets(value)))
  return line.length <= maxChars ? line : `${line.slice(0, maxChars).trimEnd()}…`
}

/** Redacted, newline-preserving body text for an expanded disclosure. */
function body(value: unknown, maxChars: number): string {
  if (typeof value !== 'string') return ''
  return safeExcerpt(value, maxChars).trim()
}

function firstLinePreview(value: unknown): string {
  if (typeof value !== 'string') return ''
  for (const rawLine of cleanText(redactSecrets(value)).split('\n')) {
    const line = preview(rawLine)
    if (line.length > 0) return line
  }
  return ''
}

function parseArgs(raw: unknown): UnknownRecord | undefined {
  if (typeof raw !== 'string' || raw.trim().length === 0) return undefined
  try {
    return asRecord(JSON.parse(raw))
  } catch {
    return undefined
  }
}

function firstRaw(args: UnknownRecord | undefined, names: readonly string[]): string {
  if (args === undefined) return ''
  for (const name of names) {
    const value = args[name]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return ''
}

interface ToolPresentation {
  kind: StatusActivityKind
  text: string
  input: string
}

const FALLBACK_FIELDS = [
  'command',
  'cmd',
  'path',
  'file_path',
  'filePath',
  'pattern',
  'query',
  'url',
  'name',
] as const

function toolActivity(name: string, rawArgs: unknown): ToolPresentation {
  const args = parseArgs(rawArgs)
  const lower = name.toLowerCase()
  const rawText = typeof rawArgs === 'string' ? rawArgs : ''
  const fallback = firstRaw(args, FALLBACK_FIELDS) || rawText
  if (/^(?:read|read_file|readfile|cat|view|open_file)$/.test(lower)) {
    const selected = firstRaw(args, ['path', 'file_path', 'filePath', 'file', 'target'])
    return {
      kind: 'read',
      text: preview(selected || fallback),
      input: body(rawText || selected, MAX_ACTIVITY_INPUT_CHARS),
    }
  }
  if (
    /^(?:search|grep|rg|glob|find|find_files|findfiles|grep_search|search_files|search_code|text_search|ripgrep|list_dir|list_files)$/.test(
      lower,
    )
  ) {
    const selected = firstRaw(args, [
      'pattern',
      'query',
      'glob',
      'path',
      'file_path',
      'filePath',
      'directory',
    ])
    return {
      kind: 'search',
      text: preview(selected || fallback),
      input: body(rawText || selected, MAX_ACTIVITY_INPUT_CHARS),
    }
  }
  if (/^(?:write|write_file|writefile|create_file|createfile)$/.test(lower)) {
    const selected = firstRaw(args, ['path', 'file_path', 'filePath', 'file', 'target'])
    return {
      kind: 'write',
      text: preview(selected || fallback),
      input: body(rawText || selected, MAX_ACTIVITY_INPUT_CHARS),
    }
  }
  if (/^(?:edit|edit_file|editfile|apply_patch|patch|replace|str_replace_editor)$/.test(lower)) {
    const selected = firstRaw(args, ['path', 'file_path', 'filePath', 'file', 'target'])
    return {
      kind: 'edit',
      text: preview(selected || fallback),
      input: body(rawText || selected, MAX_ACTIVITY_INPUT_CHARS),
    }
  }
  if (
    /^(?:pwsh|powershell|bash|sh|zsh|shell|terminal|exec|execute|command|run_command|run_shell|run_terminal_cmd)$/.test(
      lower,
    )
  ) {
    const selected = firstRaw(args, ['command', 'cmd', 'script', 'input'])
    return {
      kind: 'commands',
      text: preview(selected || fallback),
      input: body(selected || rawText, MAX_ACTIVITY_INPUT_CHARS),
    }
  }
  if (/^(?:web_search|websearch|search_web|searchweb)$/.test(lower)) {
    const selected = firstRaw(args, ['query', 'q', 'search', 'url'])
    return {
      kind: 'webSearch',
      text: preview(selected || fallback),
      input: body(rawText || selected, MAX_ACTIVITY_INPUT_CHARS),
    }
  }
  if (/^(?:web_fetch|webfetch|fetch_url|fetchurl|browse|open_url|openurl)$/.test(lower)) {
    const selected = firstRaw(args, ['url', 'uri'])
    return {
      kind: 'webFetch',
      text: preview(selected || fallback),
      input: body(rawText || selected, MAX_ACTIVITY_INPUT_CHARS),
    }
  }
  if (
    /^(?:subagent|subagents|agent|agents|agent_team|agentteam|spawn_agent|fork_agent|create_agent)$/.test(
      lower,
    )
  ) {
    const selected = firstRaw(args, ['name', 'label', 'prompt', 'task', 'description'])
    return {
      kind: 'subagents',
      text: preview(selected || name),
      input: body(rawText || selected, MAX_ACTIVITY_INPUT_CHARS),
    }
  }
  return {
    kind: 'tools',
    text: preview(`${name}${fallback.length > 0 ? ` · ${fallback}` : ''}`),
    input: body(rawText || fallback, MAX_ACTIVITY_INPUT_CHARS),
  }
}

function callIdOf(data: UnknownRecord): string | undefined {
  const message = asRecord(data['message'])
  const fromMessage = asString(message?.['toolCallId'])
  if (fromMessage !== undefined) return fromMessage
  const source = asRecord(message?.['source'])
  const fromSource = asString(source?.['callId'])
  if (fromSource !== undefined) return fromSource
  return asString(data['callId'])
}

function resultOf(data: UnknownRecord): { output?: string; state: 'ok' | 'error' } {
  const message = asRecord(data['message'])
  const content = Array.isArray(message?.['content']) ? message['content'] : []
  const text = content
    .map((rawBlock) => asRecord(rawBlock))
    .filter((block): block is UnknownRecord => block?.['type'] === 'text')
    .map((block) => asString(block['text']) ?? '')
    .join('')
  const output = body(text, MAX_ACTIVITY_OUTPUT_CHARS)
  return {
    ...(output.length === 0 ? {} : { output }),
    state: message?.['isError'] === true ? 'error' : 'ok',
  }
}

/**
 * Stateful per-group collector. A tool call emits immediately with its input;
 * its matching result later replaces that same-id activity with the output and
 * settlement state. Reasoning is emitted as immutable thinking rows.
 */
export function createActivityCollector(): ActivityCollector {
  const pendingCalls = new Map<string, StatusActivity>()
  return {
    consume(event) {
      const data = asRecord(event.data)
      if (data === undefined) return []
      if (event.type === 'assistant/message') {
        const message = asRecord(data['message'])
        const content = Array.isArray(message?.['content']) ? message['content'] : []
        const activities: StatusActivity[] = []
        for (const rawBlock of content) {
          const block = asRecord(rawBlock)
          if (block?.['type'] !== 'reasoning') continue
          const text = firstLinePreview(block['text'])
          const detail = body(block['text'], MAX_ACTIVITY_REASONING_CHARS)
          if (text.length > 0) activities.push({ kind: 'thinking', text, detail })
        }
        return activities
      }
      if (event.type === 'tool/call') {
        const name = typeof data['name'] === 'string' ? data['name'] : ''
        if (name.length === 0) return []
        const presentation = toolActivity(name, data['arguments'])
        if (presentation.text.length === 0) return []
        const callId = callIdOf(data)
        const activity: StatusActivity = {
          ...(callId === undefined ? {} : { id: `tool:${callId}` }),
          kind: presentation.kind,
          text: presentation.text,
          ...(presentation.input.length === 0 ? {} : { input: presentation.input }),
        }
        if (activity.id !== undefined) pendingCalls.set(activity.id, activity)
        return [activity]
      }
      if (event.type === 'tool/result') {
        const callId = callIdOf(data)
        const id = callId === undefined ? undefined : `tool:${callId}`
        const previous = id === undefined ? undefined : pendingCalls.get(id)
        if (id === undefined || previous === undefined) return []
        const updated: StatusActivity = { ...previous, ...resultOf(data) }
        pendingCalls.set(id, updated)
        return [updated]
      }
      return []
    },
  }
}

/** Single-event convenience wrapper for reasoning and tool-call extraction. */
export function extractActivities(event: EventLike): StatusActivity[] {
  return createActivityCollector().consume(event)
}

/**
 * One expandable `read` row describing the verification input the direct
 * verifier actually received. The detail is bounded/redacted like every
 * activity body; it does not include file contents or raw tool output.
 */
export function verifierInputActivity(snapshot: EvidenceSnapshot): StatusActivity {
  const zh = snapshot.language === 'zh'
  const requirements = snapshot.requirements ?? []
  const priorClarifications = snapshot.priorClarifications ?? []
  const toolEvidence = snapshot.evidence.filter(
    (record): record is Extract<typeof record, { kind: 'tool' }> => record.kind === 'tool',
  )
  const artifacts = snapshot.artifacts ?? []
  const workspaceChanges = snapshot.workspaceChanges ?? []
  const previousFindings = snapshot.previousFindings ?? []
  const truncated = snapshot.truncated
  const scope = snapshot.scope
  const irreversible = snapshot.irreversible
  const counts: string[] = []
  if (requirements.length > 0)
    counts.push(zh ? `${requirements.length} 条需求` : `${requirements.length} requirement(s)`)
  if (priorClarifications.length > 0) {
    counts.push(
      zh ? `${priorClarifications.length} 条澄清` : `${priorClarifications.length} clarification(s)`,
    )
  }
  if (scope !== undefined) {
    counts.push(zh ? `${scope.stage}/${scope.mode}` : `${scope.stage}/${scope.mode}`)
  }
  if (irreversible !== undefined) {
    counts.push(zh ? '不可逆操作状态' : 'irreversible-action state')
  }
  if (previousFindings.length > 0) {
    counts.push(
      zh ? `${previousFindings.length} 条未解决` : `${previousFindings.length} unresolved finding(s)`,
    )
  }
  if (truncated !== undefined && Object.values(truncated).some((value) => value === true)) {
    counts.push(zh ? '输入已截断' : 'truncated input')
  }
  if (toolEvidence.length > 0) {
    counts.push(zh ? `${toolEvidence.length} 条工具证据` : `${toolEvidence.length} tool evidence record(s)`)
  }
  if (workspaceChanges.length > 0) {
    counts.push(zh ? `${workspaceChanges.length} 个文件变化` : `${workspaceChanges.length} changed file(s)`)
  }
  if (artifacts.length > 0) counts.push(zh ? `${artifacts.length} 个文件` : `${artifacts.length} file(s)`)
  if (snapshot.deliverable !== undefined) counts.push(zh ? '交付文本' : 'deliverable text')
  const text = preview(
    counts.length > 0 ? counts.join(zh ? '，' : ', ') : zh ? '验收输入' : 'verification input',
  )

  const lines: string[] = []
  if (requirements.length > 0) {
    lines.push(zh ? '需求：' : 'Requirements:')
    requirements.forEach((record, index) => {
      lines.push(
        `${index + 1}. ${record.id === undefined ? '' : `${record.id} `}${record.text}${record.context === undefined ? '' : ` [${record.context}]`}`,
      )
    })
  }
  if (priorClarifications.length > 0) {
    lines.push(zh ? '先前澄清：' : 'Prior clarifications:')
    priorClarifications.forEach((item, index) => {
      lines.push(`${index + 1}. ${item.question}`)
    })
  }
  if (scope !== undefined) {
    lines.push(
      zh
        ? `验收范围：阶段=${scope.stage}，模式=${scope.mode}，需求=${scope.requirementIds.join(', ')}`
        : `Scope: stage=${scope.stage}, mode=${scope.mode}, requirements=${scope.requirementIds.join(', ')}`,
    )
    const focus = [
      scope.focus.unresolved.length > 0
        ? `${zh ? '未解决' : 'unresolved'}=${scope.focus.unresolved.join(', ')}`
        : undefined,
      scope.focus.added.length > 0 ? `${zh ? '新增' : 'added'}=${scope.focus.added.join(', ')}` : undefined,
      scope.focus.affected.length > 0
        ? `${zh ? '受影响' : 'affected'}=${scope.focus.affected.join(', ')}`
        : undefined,
    ].filter((item): item is string => item !== undefined)
    if (focus.length > 0) lines.push(`${zh ? '复验重点' : 'Focus'}: ${focus.join(zh ? '；' : '; ')}`)
  }
  if (previousFindings.length > 0) {
    lines.push(zh ? '此前未解决发现（不是新要求）：' : 'Previous unresolved findings (not new requirements):')
    for (const finding of previousFindings) {
      lines.push(
        `${finding.requirementId === undefined ? '' : `${finding.requirementId} `}${finding.requirement} [${finding.type ?? '?'}]: ${finding.finding} → ${finding.suggestion}`,
      )
    }
  }
  if (truncated !== undefined) {
    const flags = Object.entries(truncated)
      .filter(([, value]) => value === true)
      .map(([name]) => name)
    if (flags.length > 0) lines.push(`${zh ? '截断的输入' : 'Truncated input'}: ${flags.join(', ')}`)
  }
  if (irreversible !== undefined) {
    lines.push(
      zh
        ? `不可逆操作：需要=${irreversible.required ? '是' : '否'}，已执行=${irreversible.executed ? '是' : '否'}，类型=${irreversible.kinds.join(', ')}${irreversible.summary === undefined ? '' : `，${irreversible.summary}`}`
        : `Irreversible action: required=${irreversible.required ? 'yes' : 'no'}, executed=${irreversible.executed ? 'yes' : 'no'}, kinds=${irreversible.kinds.join(', ')}${irreversible.summary === undefined ? '' : `, ${irreversible.summary}`}`,
    )
  }
  if (toolEvidence.length > 0) {
    lines.push(zh ? '工具证据：' : 'Tool evidence:')
    for (const record of toolEvidence) {
      lines.push(
        `${record.id} ${record.tool} ${record.call}${record.testOutcome === null ? '' : ` test=${record.testOutcome}`}`,
      )
    }
  }
  if (workspaceChanges.length > 0) {
    lines.push(zh ? '工作区变化：' : 'Workspace changes:')
    for (const change of workspaceChanges) {
      lines.push(`${change.path} (${change.change})`)
    }
  }
  if (artifacts.length > 0) {
    lines.push(zh ? '文件：' : 'Files:')
    for (const artifact of artifacts) {
      lines.push(`${artifact.path}${artifact.truncated === true ? ' (truncated)' : ''}`)
    }
  }
  if (snapshot.deliverable !== undefined) {
    lines.push(
      zh
        ? `交付文本：${snapshot.deliverable.length} 字符`
        : `Deliverable: ${snapshot.deliverable.length} characters`,
    )
  }
  const input = body(lines.join('\n'), MAX_ACTIVITY_INPUT_CHARS)
  return { id: 'verifier:input', kind: 'read', text, ...(input.length > 0 ? { input } : {}) }
}

/**
 * One expandable `thinking` row built from streamed verifier reasoning. The
 * collapsed text is its first non-empty line; expanding shows the bounded,
 * redacted reasoning excerpt. Empty reasoning produces no row.
 */
export function reasoningActivity(text: string, id?: string): StatusActivity | undefined {
  const summary = firstLinePreview(text)
  if (summary.length === 0) return undefined
  const detail = body(text, MAX_ACTIVITY_REASONING_CHARS)
  if (detail.length === 0) return undefined
  return { ...(id === undefined ? {} : { id }), kind: 'thinking', text: summary, detail }
}
