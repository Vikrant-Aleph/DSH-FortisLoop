/**
 * Project Session events into the small, bounded activity rows shown under an
 * expandable FortisLoop verification or repair group. Only call arguments and
 * short reasoning excerpts are kept; full tool outputs and prompts never are.
 */

import { oneLine, safeExcerpt } from './text.js'
import type { EventLike, StatusActivity, StatusActivityKind } from './types.js'

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

function excerpt(value: unknown, maxChars = 180): string {
  if (typeof value !== 'string') return ''
  return oneLine(safeExcerpt(value, maxChars))
}

function parseArgs(raw: unknown): UnknownRecord | undefined {
  if (typeof raw !== 'string' || raw.trim().length === 0) return undefined
  try {
    return asRecord(JSON.parse(raw))
  } catch {
    return undefined
  }
}

function firstField(args: UnknownRecord | undefined, names: readonly string[]): string {
  if (args === undefined) return ''
  for (const name of names) {
    const value = args[name]
    if (typeof value === 'string' && value.trim().length > 0) return excerpt(value)
  }
  return ''
}

interface ToolPresentation {
  kind: StatusActivityKind
  text: string
}

function toolActivity(name: string, rawArgs: unknown): ToolPresentation {
  const args = parseArgs(rawArgs)
  const lower = name.toLowerCase()
  const fallback =
    firstField(args, [
      'command',
      'cmd',
      'path',
      'file_path',
      'filePath',
      'pattern',
      'query',
      'url',
      'name',
    ]) || excerpt(typeof rawArgs === 'string' ? rawArgs : '', 160)
  if (/^(?:read|read_file|readfile|cat|view|open_file)$/.test(lower)) {
    return {
      kind: 'read',
      text: firstField(args, ['path', 'file_path', 'filePath', 'file', 'target']) || fallback,
    }
  }
  if (
    /^(?:search|grep|rg|glob|find|find_files|findfiles|grep_search|search_files|search_code|text_search|ripgrep|list_dir|list_files)$/.test(
      lower,
    )
  ) {
    return {
      kind: 'search',
      text:
        firstField(args, ['pattern', 'query', 'glob', 'path', 'file_path', 'filePath', 'directory']) ||
        fallback,
    }
  }
  if (/^(?:write|write_file|writefile|create_file|createfile)$/.test(lower)) {
    return {
      kind: 'write',
      text: firstField(args, ['path', 'file_path', 'filePath', 'file', 'target']) || fallback,
    }
  }
  if (/^(?:edit|edit_file|editfile|apply_patch|patch|replace|str_replace_editor)$/.test(lower)) {
    return {
      kind: 'edit',
      text: firstField(args, ['path', 'file_path', 'filePath', 'file', 'target']) || fallback,
    }
  }
  if (
    /^(?:pwsh|powershell|bash|sh|zsh|shell|terminal|exec|execute|command|run_command|run_shell|run_terminal_cmd)$/.test(
      lower,
    )
  ) {
    return { kind: 'commands', text: firstField(args, ['command', 'cmd', 'script', 'input']) || fallback }
  }
  if (/^(?:web_search|websearch|search_web|searchweb)$/.test(lower)) {
    return { kind: 'webSearch', text: firstField(args, ['query', 'q', 'search', 'url']) || fallback }
  }
  if (/^(?:web_fetch|webfetch|fetch_url|fetchurl|browse|open_url|openurl)$/.test(lower)) {
    return { kind: 'webFetch', text: firstField(args, ['url', 'uri']) || fallback }
  }
  if (
    /^(?:subagent|subagents|agent|agents|agent_team|agentteam|spawn_agent|fork_agent|create_agent)$/.test(
      lower,
    )
  ) {
    return {
      kind: 'subagents',
      text: firstField(args, ['name', 'label', 'prompt', 'task', 'description']) || name,
    }
  }
  return { kind: 'tools', text: name + (fallback.length > 0 ? ` · ${fallback}` : '') }
}

/**
 * Extract bounded activity rows from one Session event. Unrelated events and
 * plain assistant prose return no rows. Reasoning blocks become `thinking`;
 * tool calls use a compact call summary without their output.
 */
export function extractActivities(event: EventLike): StatusActivity[] {
  const data = asRecord(event.data)
  if (data === undefined) return []
  if (event.type === 'assistant/message') {
    const message = asRecord(data['message'])
    const content = Array.isArray(message?.['content']) ? message['content'] : []
    const activities: StatusActivity[] = []
    for (const rawBlock of content) {
      const block = asRecord(rawBlock)
      if (block?.['type'] !== 'reasoning') continue
      const text = excerpt(block['text'])
      if (text.length > 0) activities.push({ kind: 'thinking', text })
    }
    return activities
  }
  if (event.type === 'tool/call') {
    const name = typeof data['name'] === 'string' ? data['name'] : ''
    if (name.length === 0) return []
    const activity = toolActivity(name, data['arguments'])
    return activity.text.length === 0 ? [] : [activity]
  }
  return []
}
