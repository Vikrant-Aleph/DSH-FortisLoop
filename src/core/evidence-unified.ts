/**
 * Unified task evidence for the passive completion review and the no-argument
 * verify_task tool. Both entries feed the same durable Session events and the
 * same Host-observed workspace state; stop requests always check completion.
 *
 * The builder is deliberately deterministic: it selects the current task's real
 * user requirement chain, keeps objective execution facts, drops assistant
 * self-report, stale tests and superseded duplicate calls, and derives the
 * review stage conservatively without treating category matches as execution.
 */

import { createHash } from 'node:crypto'
import { extractMainAnswers, MAX_ASSISTANT_RESPONSE_CHARS } from './answer.js'
import type { RequirementHistoryEntry } from './evidence.js'
import {
  classifyToolCall,
  collectRequirementHistory,
  computeTestGate,
  detectLanguage,
  detectTestRequirement,
  getTurnEvents,
  isSubagentMessageSourceKind,
} from './evidence.js'
import { redactSecrets } from './redact.js'
import { cleanText, oneLine, safeExcerpt, truncateMiddle } from './text.js'
import type {
  ArtifactContent,
  EventLike,
  EvidenceFileChange,
  EvidenceFingerprint,
  EvidenceFingerprintInput,
  EvidencePassBaseline,
  EvidenceRecheckFocus,
  EvidenceRecord,
  EvidenceReuseBlocker,
  EvidenceSnapshot,
  EvidenceTestCounts,
  EvidenceTruncation,
  FileArtifact,
  FinalToolOutcome,
  IrreversibleKind,
  IrreversibleState,
  IssueType,
  Language,
  PriorFinding,
  RequirementRecord,
  RequirementSource,
  ReviewScope,
  TestOutcome,
  VerificationMode,
  VerificationSnapshotInput,
  VerificationStage,
  WorkspaceState,
} from './types.js'

/** Bounds for the unified snapshot. The legacy 32k snapshot remains unchanged. */
export const MAX_VERIFICATION_REQUIREMENT_CHARS = 16_000
export const MAX_VERIFICATION_REQUIREMENTS_TOTAL_CHARS = 40_000
export const MAX_VERIFICATION_REQUIREMENT_CONTEXT_CHARS = 2_000
export const MAX_VERIFICATION_EVIDENCE_RECORDS = 96
export const MAX_VERIFICATION_EVIDENCE_CHARS = 48_000
export const MAX_VERIFICATION_CALL_CHARS = 600
export const MAX_VERIFICATION_OUTPUT_CHARS = 1_200
export const MAX_VERIFICATION_DELIVERABLE_CHARS = MAX_ASSISTANT_RESPONSE_CHARS
export const MAX_VERIFICATION_WORKSPACE_CHANGES = 32
export const MAX_VERIFICATION_WORKSPACE_DIFF_CHARS = 1_000
export const MAX_VERIFICATION_WORKSPACE_TOTAL_CHARS = 12_000
export const MAX_VERIFICATION_ERRORS = 6
export const MAX_VERIFICATION_ERROR_CHARS = 300
export const MAX_VERIFICATION_FILE_ARTIFACTS = 4
export const MAX_VERIFICATION_FILE_ARTIFACT_CHARS = 4_000
export const MAX_VERIFICATION_WORKSPACE_FILES = 64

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

function parseJsonRecord(text: string): UnknownRecord | undefined {
  try {
    return asRecord(JSON.parse(text))
  } catch {
    return undefined
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

// ---------------------------------------------------------------------------
// Shell / command classification
// ---------------------------------------------------------------------------

interface ShellInvocation {
  program: string
  args: string[]
  raw: string
}

const SHELL_TOOL_NAME =
  /^(?:pwsh|powershell|bash|zsh|sh|shell|terminal|exec|execute|command|run_command|execute_command|run_shell|run_shell_command|run_code)$/i

const MENTION_PROGRAM = new Set([
  'echo',
  'printf',
  'write-output',
  'write-host',
  'write-verbose',
  'true',
  'false',
  ':',
  'rem',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'findstr',
  'select-string',
  'cat',
  'get-content',
  'gc',
  'type',
  'head',
  'tail',
  'more',
  'less',
  'sed',
  'awk',
  'ls',
  'dir',
  'get-childitem',
  'gci',
  'pwd',
  'get-location',
])

const SHELL_WRAPPER = new Set(['bash', 'sh', 'zsh', 'pwsh', 'powershell', 'cmd'])
const PACKAGE_MANAGER = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const PACKAGE_EXEC = new Set(['npx', 'pnpx', 'bunx'])

function pushSegment(segments: string[], current: string): string {
  const trimmed = current.trim()
  if (trimmed.length > 0) segments.push(trimmed)
  return ''
}

/** Split a shell command on unquoted separators and comments. */
function splitShellSegments(input: string): string[] {
  const segments: string[] = []
  let current = ''
  let quote: string | null = null
  let escaped = false
  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index] ?? ''
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (quote !== null) {
      current += ch
      if (ch === '\\' && quote === '"') escaped = true
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      current += ch
      continue
    }
    if (ch === '#') {
      const previous = current.at(-1)
      if (current.length === 0 || previous === undefined || /\s/.test(previous)) {
        while (index + 1 < input.length && input[index + 1] !== '\n') index += 1
        continue
      }
      current += ch
      continue
    }
    const next = input[index + 1]
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      current = pushSegment(segments, current)
      index += 1
      continue
    }
    if (ch === ';' || ch === '\n' || ch === '|') {
      current = pushSegment(segments, current)
      continue
    }
    current += ch
  }
  pushSegment(segments, current)
  return segments
}

function tokenizeShell(segment: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: string | null = null
  let escaped = false
  const flush = (): void => {
    if (current.length > 0) tokens.push(current)
    current = ''
  }
  for (let index = 0; index < segment.length; index += 1) {
    const ch = segment[index] ?? ''
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (quote !== null) {
      if (ch === '\\' && quote === '"') {
        const next = segment[index + 1]
        // Only \" and \\ are escapes in double quotes. Windows executable paths
        // such as "C:\Program Files\nodejs\node.exe" keep their separators.
        if (next === '"' || next === '\\') {
          escaped = true
          continue
        }
        current += ch
        continue
      }
      if (ch === quote) {
        quote = null
        continue
      }
      current += ch
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      flush()
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    current += ch
  }
  flush()
  return tokens
}

const WRAPPER_WITH_VALUE = new Map<string, Set<string>>([
  ['npx', new Set(['-p', '--package', '-c', '--call'])],
  ['pnpm', new Set(['-C', '--dir', '--filter', '-F'])],
  ['npm', new Set(['--prefix', '--workspace', '-w'])],
  ['yarn', new Set(['--cwd'])],
  ['bun', new Set(['--cwd'])],
  ['sudo', new Set(['-u', '-g', '-h', '-p'])],
])

function skipLeadingWrapper(tokens: string[]): string[] {
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index] ?? ''
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      index += 1
      continue
    }
    const lower = token.toLowerCase()
    if (lower === '&' || lower === '.' || lower === 'call') {
      index += 1
      continue
    }
    if (lower === 'sudo' || lower === 'env' || lower === 'command' || lower === 'nohup' || lower === 'time') {
      index += 1
      const takesValue = WRAPPER_WITH_VALUE.get(lower)
      while (index < tokens.length && (tokens[index] ?? '').startsWith('-')) {
        const flag = tokens[index] ?? ''
        index += 1
        if (takesValue?.has(flag) && index < tokens.length) index += 1
      }
      continue
    }
    break
  }
  return tokens.slice(index)
}

function basenameProgram(token: string): string {
  const normalized = token.replaceAll('\\', '/')
  const base = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase()
  return base.replace(/\.(?:exe|cmd|bat|ps1)$/, '')
}

function expandShellInvocation(tokens: string[], raw: string): ShellInvocation[] {
  let current = skipLeadingWrapper(tokens)
  for (let guard = 0; guard < 3 && current.length > 0; guard += 1) {
    const program = basenameProgram(current[0] ?? '')
    if (PACKAGE_EXEC.has(program)) {
      let index = 1
      while (index < current.length && (current[index] ?? '').startsWith('-')) {
        const flag = current[index] ?? ''
        index += 1
        if (flag === '-c' || flag === '--call') {
          const inner = current.slice(index).join(' ')
          if (inner.trim().length > 0) {
            const nested = splitShellSegments(inner).flatMap((segment) => {
              const nestedTokens = tokenizeShell(segment)
              return nestedTokens.length === 0 ? [] : expandShellInvocation(nestedTokens, segment)
            })
            if (nested.length > 0) return nested
          }
        }
        if (flag === '-p' || flag === '--package') {
          if (index < current.length) index += 1
        }
      }
      if (index < current.length) {
        current = current.slice(index)
        continue
      }
    }
    if (PACKAGE_MANAGER.has(program)) {
      const sub = current[1]?.toLowerCase()
      if (sub === 'exec' || sub === 'dlx' || sub === 'x') {
        let index = 2
        while (index < current.length && (current[index] ?? '').startsWith('-')) {
          const flag = current[index] ?? ''
          index += 1
          const takesValue = WRAPPER_WITH_VALUE.get(program)
          if (takesValue?.has(flag) && index < current.length) index += 1
        }
        if (index < current.length) {
          current = current.slice(index)
          continue
        }
      }
    }
    if (SHELL_WRAPPER.has(program)) {
      let index = 1
      while (index < current.length) {
        const token = current[index] ?? ''
        const lower = token.toLowerCase()
        if (
          lower === '-c' ||
          lower === '-lc' ||
          lower === '/c' ||
          lower === '-command' ||
          lower === '-commandwithargs'
        ) {
          const inner = current.slice(index + 1).join(' ')
          if (inner.trim().length > 0) {
            const nested = splitShellSegments(inner).flatMap((segment) => {
              const nestedTokens = tokenizeShell(segment)
              return nestedTokens.length === 0 ? [] : expandShellInvocation(nestedTokens, segment)
            })
            if (nested.length > 0) return nested
          }
        }
        index += 1
      }
    }
    break
  }
  if (current.length === 0) return []
  return [{ program: basenameProgram(current[0] ?? ''), args: current.slice(1), raw }]
}

function analyzeShellCommand(command: string): ShellInvocation[] {
  const invocations: ShellInvocation[] = []
  for (const segment of splitShellSegments(command)) {
    const tokens = tokenizeShell(segment)
    if (tokens.length === 0) continue
    invocations.push(...expandShellInvocation(tokens, segment))
  }
  return invocations
}

function invocationText(invocations: readonly ShellInvocation[]): string {
  return invocations.map((item) => item.raw).join(' ; ')
}

/**
 * True only when an actual executable invocation runs tests. Quoted executable
 * paths (for example `& 'C:\\Program Files\\nodejs\\node.exe' --test`) are
 * already tokenized into program + args and must stay recognized, while quoted
 * mentions in `echo`, comments, `grep` or `node -e "..."` are not.
 */
function invocationRunsTest(invocation: ShellInvocation): boolean {
  const { program, args } = invocation
  if (MENTION_PROGRAM.has(program)) return false
  if (
    program === 'vitest' ||
    program === 'jest' ||
    program === 'pytest' ||
    program === 'mocha' ||
    program === 'ava' ||
    program === 'tap'
  ) {
    return true
  }
  if (program === 'playwright') return args.includes('test')
  if (program === 'cypress') return args.includes('run') || args.includes('open')
  if (program === 'node' || program === 'nodejs') {
    let testOption = false
    let evalMode = false
    const valueOptions = new Set([
      '-r',
      '--require',
      '--import',
      '--loader',
      '--experimental-loader',
      '--env-file',
      '--conditions',
      '-C',
      '--input-type',
      '--title',
    ])
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index] as string
      // Arguments after -- or after the first script path are the script's,
      // never Node test-runner options.
      if (arg === '--' || arg === '-' || !arg.startsWith('-')) break
      if (arg === '--test') {
        testOption = true
        continue
      }
      if (arg.startsWith('--test-')) {
        if (
          arg === '--test-reporter' ||
          arg === '--test-name-pattern' ||
          arg === '--test-concurrency' ||
          arg === '--test-reporter-destination' ||
          arg === '--test-shard' ||
          arg === '--test-timeout'
        ) {
          index += 1
        }
        continue
      }
      if (arg === '-e' || arg === '--eval' || arg === '-p' || arg === '--print') {
        evalMode = true
        index += 1
        continue
      }
      if (arg.startsWith('--eval=') || arg.startsWith('--print=')) {
        evalMode = true
        continue
      }
      if (/^-e./.test(arg) || /^-p./.test(arg)) {
        evalMode = true
        continue
      }
      if (valueOptions.has(arg)) index += 1
    }
    return testOption && !evalMode
  }
  if (program === 'python' || program === 'python3') {
    const moduleIndex = args.indexOf('-m')
    return moduleIndex >= 0 && basenameProgram(args[moduleIndex + 1] ?? '').toLowerCase() === 'pytest'
  }
  if (program === 'poetry' || program === 'uv') {
    return args[0] === 'run' && basenameProgram(args[1] ?? '').toLowerCase() === 'pytest'
  }
  if (program === 'deno') return args[0] === 'test'
  if (['go', 'cargo', 'dotnet', 'mvn', 'gradle', 'gradlew'].includes(program)) {
    return args.includes('test')
  }
  if (PACKAGE_MANAGER.has(program)) {
    const { subcommand, rest } = packageManagerSubcommand(args)
    if (subcommand !== undefined && /^tests?(?:$|[:._-])/i.test(subcommand)) return true
    if (subcommand === 'run' || subcommand === 'run-script') {
      const script = rest.find((arg) => !arg.startsWith('-'))
      return script !== undefined && /^tests?(?:$|[:._-])/i.test(script)
    }
  }
  return false
}

interface StrictClassification {
  call: string
  isTest: boolean
  isChange: boolean
}

function commandFromArguments(rawArguments: string): string | undefined {
  const fields = parseJsonRecord(rawArguments)
  return firstString(fields, ['command', 'cmd', 'script', 'code'])
}

/**
 * Re-classify shell-like calls from their actual invocations. Mention-only
 * programs (echo/grep/cat) and quoted argument text never count as executing
 * a test or a mutation.
 */
function classifyStrict(name: string, rawArguments: string): StrictClassification {
  const base = classifyToolCall(name, rawArguments)
  const command = commandFromArguments(rawArguments)
  if (command === undefined) return base
  if (!SHELL_TOOL_NAME.test(name) && !/command|shell|exec|run_code|terminal/i.test(name)) return base
  const invocations = analyzeShellCommand(command)
  const effective = invocations.filter((item) => !MENTION_PROGRAM.has(item.program))
  const shellLike = SHELL_TOOL_NAME.test(name) || /command|shell|exec|run_code|terminal/i.test(name)
  const isTest =
    invocations.length === 0 ? (shellLike ? false : base.isTest) : effective.some(invocationRunsTest)
  const changeClass = classifyToolCall(name, JSON.stringify({ command: invocationText(effective) }))
  return { call: base.call, isTest, isChange: changeClass.isChange }
}

// ---------------------------------------------------------------------------
// Irreversible external actions
// ---------------------------------------------------------------------------

interface ActionMatch {
  kinds: IrreversibleKind[]
  tagPush: boolean
  label: string
}

const IRREVERSIBLE_ORDER: readonly IrreversibleKind[] = [
  'release',
  'deploy',
  'publish',
  'push',
  'send',
  'upload',
  'delete',
  'payment',
  'other',
]

function orderedKinds(kinds: Iterable<IrreversibleKind>): IrreversibleKind[] {
  const set = new Set(kinds)
  return IRREVERSIBLE_ORDER.filter((kind) => set.has(kind))
}

function pushKinds(matches: readonly ActionMatch[]): IrreversibleKind[] {
  return orderedKinds(matches.flatMap((match) => match.kinds))
}

function uniqueMatches(matches: ActionMatch[]): ActionMatch[] {
  const result: ActionMatch[] = []
  for (const match of matches) {
    if (match.kinds.length === 0) continue
    result.push({ kinds: orderedKinds(match.kinds), tagPush: match.tagPush, label: match.label })
  }
  return result
}

function hasDryRunFlag(args: readonly string[]): boolean {
  return args.some(
    (arg) =>
      /^--dry-run(?:=|$)/i.test(arg) ||
      /^--check\b/i.test(arg) ||
      /^--plan-only\b/i.test(arg) ||
      arg === '--what-if',
  )
}

function hasHelpFlag(args: readonly string[]): boolean {
  return args.some((arg) => arg === '--help' || arg === '-h' || arg === '/?')
}

function packageManagerSubcommand(args: readonly string[]): { subcommand?: string; rest: string[] } {
  let index = 0
  while (index < args.length) {
    const token = args[index] ?? ''
    if (!token.startsWith('-')) break
    index += 1
    if (/^(?:-C|--dir|--filter|-F|--prefix|--workspace|-w|--cwd)$/.test(token) && index < args.length) {
      index += 1
    }
  }
  const subcommand = args[index]?.toLowerCase()
  return { ...(subcommand === undefined ? {} : { subcommand }), rest: args.slice(index + 1) }
}

function gitSubcommand(args: readonly string[]): { subcommand?: string; rest: string[] } {
  let index = 0
  const valueOptions = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'])
  while (index < args.length) {
    const token = args[index] ?? ''
    if (!token.startsWith('-')) break
    index += 1
    if (valueOptions.has(token) && index < args.length) index += 1
  }
  const subcommand = args[index]?.toLowerCase()
  return { ...(subcommand === undefined ? {} : { subcommand }), rest: args.slice(index + 1) }
}

function gitTagPush(args: readonly string[]): boolean {
  if (args.some((arg) => arg === '--tags' || arg === '--follow-tags' || arg === '--mirror')) return true
  let sawRemote = false
  for (const arg of args) {
    if (arg.startsWith('-')) continue
    if (!sawRemote) {
      sawRemote = true
      continue
    }
    if (arg === 'tag' || /^refs\/tags\//.test(arg)) return true
    if (/^v?\d+\.\d+(?:\.\d+)?(?:[-.][A-Za-z0-9._-]+)?$/.test(arg)) return true
  }
  return false
}

function gitPushMatch(args: readonly string[]): ActionMatch | undefined {
  if (hasHelpFlag(args) || hasDryRunFlag(args) || args.some((arg) => arg === '-n')) return undefined
  const deleting = args.some((arg) => arg === '--delete' || arg === '-d')
  const tagPush = gitTagPush(args)
  const kinds: IrreversibleKind[] = ['push']
  if (deleting) kinds.push('delete')
  return {
    kinds,
    tagPush,
    label: `git push${tagPush ? ' (tag)' : ''}${deleting ? ' (delete)' : ''}`,
  }
}

function ghReleaseMatch(args: readonly string[]): ActionMatch | undefined {
  if (hasHelpFlag(args) || hasDryRunFlag(args)) return undefined
  // `gh release create ...`: the caller already removed the `release` token.
  const first = args[0]?.toLowerCase()
  const verb =
    first !== undefined && !first.startsWith('-')
      ? first
      : args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
  if (verb === 'create' || verb === 'publish')
    return { kinds: ['release'], tagPush: false, label: `gh release ${verb}` }
  if (verb === 'edit') return { kinds: ['release'], tagPush: false, label: 'gh release edit' }
  if (verb === 'upload') return { kinds: ['upload'], tagPush: false, label: 'gh release upload' }
  if (verb === 'delete') return { kinds: ['delete'], tagPush: false, label: 'gh release delete' }
  return undefined
}

function ghExternalMatch(args: readonly string[]): ActionMatch | undefined {
  if (hasHelpFlag(args) || hasDryRunFlag(args)) return undefined
  const group = args[0]?.toLowerCase()
  const verb = args
    .slice(1)
    .find((arg) => !arg.startsWith('-'))
    ?.toLowerCase()
  if (group === 'pr' || group === 'issue') {
    if (verb === 'create' || verb === 'comment' || verb === 'review' || verb === 'close') {
      return { kinds: ['send'], tagPush: false, label: `gh ${group} ${verb}` }
    }
  }
  if (group === 'api') {
    let method: string | undefined
    let hasField = false
    for (let index = 1; index < args.length; index += 1) {
      const arg = args[index] ?? ''
      if (arg === '-X' || arg === '--method') {
        method = args[index + 1]?.toUpperCase()
        index += 1
        continue
      }
      if (arg.startsWith('--method=')) {
        method = arg.slice('--method='.length).toUpperCase()
        continue
      }
      const attachedMethod = /^-X([A-Za-z]+)$/.exec(arg)
      if (attachedMethod !== null) {
        method = attachedMethod[1]?.toUpperCase()
        continue
      }
      if (arg === '-f' || arg === '-F' || arg === '--field' || arg === '--raw-field') {
        hasField = true
        index += 1
        continue
      }
      if (arg.startsWith('--field=') || arg.startsWith('--raw-field=') || /^-[fF].+/.test(arg)) {
        hasField = true
      }
    }
    // gh api defaults to POST only when fields are supplied; an explicit
    // method (including GET) always overrides that default.
    const effectiveMethod = method ?? (hasField ? 'POST' : undefined)
    if (effectiveMethod !== undefined && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(effectiveMethod)) {
      return { kinds: ['send'], tagPush: false, label: `gh api ${effectiveMethod}` }
    }
  }
  return undefined
}

function scriptNameAction(script: string): ActionMatch | undefined {
  const lower = script.toLowerCase()
  if (/^(?:release|publish)$/.test(lower)) {
    return {
      kinds: [lower === 'release' ? 'release' : 'publish'],
      tagPush: false,
      label: `package script ${script}`,
    }
  }
  if (lower === 'deploy') return { kinds: ['deploy'], tagPush: false, label: 'package script deploy' }
  return undefined
}

function curlMatch(args: readonly string[]): ActionMatch | undefined {
  if (hasHelpFlag(args)) return undefined
  let method: string | undefined
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''
    if (arg === '-X' || arg === '--request') {
      method = args[index + 1]?.toUpperCase()
      index += 1
    } else if (/^-X[A-Za-z]+$/.test(arg)) {
      method = arg.slice(2).toUpperCase()
    }
  }
  const hasBody = args.some(
    (arg) =>
      arg === '-d' ||
      arg === '--data' ||
      arg === '--data-raw' ||
      arg === '--data-binary' ||
      arg === '--form' ||
      arg === '-F' ||
      arg.startsWith('--data=') ||
      arg.startsWith('--form='),
  )
  const effectiveMethod = method ?? (hasBody ? 'POST' : 'GET')
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(effectiveMethod)) {
    return { kinds: ['send'], tagPush: false, label: `curl ${effectiveMethod}` }
  }
  return undefined
}

function invokeRestMatch(args: readonly string[]): ActionMatch | undefined {
  let method = 'GET'
  let hasBody = false
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''
    const lower = arg.toLowerCase()
    if (lower === '-method') {
      method = (args[index + 1] ?? '').toUpperCase()
      index += 1
    } else if (lower === '-body' || lower === '-form') {
      hasBody = true
      index += 1
      method = 'POST'
    }
  }
  if (hasBody && method === 'GET') method = 'POST'
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return { kinds: ['send'], tagPush: false, label: `Invoke-RestMethod ${method}` }
  }
  return undefined
}

function actionForInvocation(invocation: ShellInvocation): ActionMatch[] {
  const { program, args } = invocation
  if (MENTION_PROGRAM.has(program)) return []
  if (hasHelpFlag(args) && program !== 'git') return []
  if (program === 'git') {
    const git = gitSubcommand(args)
    if (git.subcommand === 'push') {
      const match = gitPushMatch(git.rest)
      return match === undefined ? [] : [match]
    }
    if (git.subcommand === 'send-email' && !hasDryRunFlag(git.rest)) {
      return [{ kinds: ['send'], tagPush: false, label: 'git send-email' }]
    }
    return []
  }
  if (program === 'gh') {
    if (args[0]?.toLowerCase() === 'release') {
      const match = ghReleaseMatch(args.slice(1))
      return match === undefined ? [] : [match]
    }
    const match = ghExternalMatch(args)
    return match === undefined ? [] : [match]
  }
  if (PACKAGE_MANAGER.has(program)) {
    const { subcommand, rest } = packageManagerSubcommand(args)
    if (subcommand === 'publish') {
      if (hasDryRunFlag(rest)) return []
      return [{ kinds: ['publish'], tagPush: false, label: `${program} publish` }]
    }
    if (subcommand === 'deploy') {
      if (hasDryRunFlag(rest)) return []
      return [{ kinds: ['deploy'], tagPush: false, label: `${program} deploy` }]
    }
    if (subcommand === 'run' || subcommand === 'run-script' || subcommand === undefined) {
      const script =
        subcommand === 'run' || subcommand === 'run-script'
          ? rest.find((arg) => !arg.startsWith('-'))
          : subcommand === undefined
            ? args.find((arg) => !arg.startsWith('-'))
            : undefined
      if (script !== undefined && !hasDryRunFlag(rest)) {
        const match = scriptNameAction(script)
        return match === undefined ? [] : [match]
      }
    }
    if (subcommand !== undefined && !hasDryRunFlag(rest)) {
      const match = scriptNameAction(subcommand)
      if (match !== undefined) return [match]
    }
    return []
  }
  if (program === 'poetry' || program === 'uv' || program === 'cargo') {
    if (hasDryRunFlag(args)) return []
    const verb = args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
    if (verb === 'publish') {
      return [{ kinds: ['publish'], tagPush: false, label: `${program} publish` }]
    }
    return []
  }
  if (program === 'glab') {
    if (args[0]?.toLowerCase() === 'release') {
      const verb = args
        .slice(1)
        .find((arg) => !arg.startsWith('-'))
        ?.toLowerCase()
      if (verb === 'create') return [{ kinds: ['release'], tagPush: false, label: 'glab release create' }]
    }
    return []
  }
  if (program === 'kubectl') {
    if (hasDryRunFlag(args)) return []
    const verb = args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
    if (
      verb === 'apply' ||
      verb === 'create' ||
      verb === 'replace' ||
      verb === 'patch' ||
      verb === 'set' ||
      verb === 'rollout'
    ) {
      return [{ kinds: ['deploy'], tagPush: false, label: `kubectl ${verb}` }]
    }
    if (verb === 'delete') return [{ kinds: ['delete'], tagPush: false, label: 'kubectl delete' }]
    return []
  }
  if (program === 'helm') {
    if (hasDryRunFlag(args)) return []
    const verb = args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
    if (verb === 'install' || verb === 'upgrade' || verb === 'rollback') {
      return [{ kinds: ['deploy'], tagPush: false, label: `helm ${verb}` }]
    }
    if (verb === 'uninstall') return [{ kinds: ['delete'], tagPush: false, label: 'helm uninstall' }]
    return []
  }
  if (program === 'terraform' || program === 'tofu') {
    if (hasDryRunFlag(args)) return []
    const verb = args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
    if (verb === 'apply' || verb === 'import')
      return [{ kinds: ['deploy'], tagPush: false, label: `${program} ${verb}` }]
    if (verb === 'destroy') return [{ kinds: ['delete'], tagPush: false, label: `${program} destroy` }]
    return []
  }
  if (
    [
      'serverless',
      'sls',
      'vercel',
      'netlify',
      'firebase',
      'fly',
      'flyctl',
      'wrangler',
      'render',
      'railway',
    ].includes(program)
  ) {
    if (hasDryRunFlag(args)) return []
    const verb = args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
    if (verb === 'deploy' || verb === 'publish' || verb === 'up') {
      return [{ kinds: ['deploy'], tagPush: false, label: `${program} ${verb}` }]
    }
    if (verb === 'destroy' || verb === 'delete' || verb === 'unpublish') {
      return [{ kinds: ['delete'], tagPush: false, label: `${program} ${verb}` }]
    }
    return []
  }
  if (program === 'aws') {
    const service = args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
    const indexOf = args.findIndex((arg) => arg.toLowerCase() === service)
    const action =
      indexOf >= 0
        ? args
            .slice(indexOf + 1)
            .find((arg) => !arg.startsWith('-'))
            ?.toLowerCase()
        : undefined
    if (service === 's3' && (action === 'cp' || action === 'sync' || action === 'mv')) {
      if (hasDryRunFlag(args)) return []
      const destination = args[args.length - 1] ?? ''
      const remote = destination.startsWith('s3://')
      return [{ kinds: [remote ? 'upload' : 'deploy'], tagPush: false, label: `aws s3 ${action}` }]
    }
    if (service === 's3' && action === 'rm') {
      if (hasDryRunFlag(args)) return []
      return [{ kinds: ['delete'], tagPush: false, label: 'aws s3 rm' }]
    }
    if (action === 'deploy' || action === 'publish') {
      if (hasDryRunFlag(args)) return []
      return [{ kinds: ['deploy'], tagPush: false, label: `aws ${service ?? ''} ${action}` }]
    }
    return []
  }
  if (program === 'gcloud' || program === 'az') {
    if (hasDryRunFlag(args)) return []
    const verb = args.find((arg) => !arg.startsWith('-') && /^(?:deploy|publish)$/i.test(arg))
    if (verb !== undefined) {
      return [{ kinds: ['deploy'], tagPush: false, label: `${program} ${verb.toLowerCase()}` }]
    }
    return []
  }
  if (program === 'docker' || program === 'podman') {
    if (hasDryRunFlag(args)) return []
    const verb = args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
    if (verb === 'push') return [{ kinds: ['upload'], tagPush: false, label: `${program} push` }]
    return []
  }
  if (program === 'twine' && args[0]?.toLowerCase() === 'upload') {
    if (hasDryRunFlag(args)) return []
    return [{ kinds: ['upload'], tagPush: false, label: 'twine upload' }]
  }
  if (program === 'scp' || program === 'rsync') {
    const destinations = args.filter((arg) => !arg.startsWith('-') && arg.includes(':'))
    if (destinations.length > 0) {
      return [{ kinds: ['upload'], tagPush: false, label: `${program} remote` }]
    }
    return []
  }
  if (program === 'curl') {
    const match = curlMatch(args)
    return match === undefined ? [] : [match]
  }
  if (
    program === 'invoke-restmethod' ||
    program === 'invoke-webrequest' ||
    program === 'irm' ||
    program === 'iwr'
  ) {
    const match = invokeRestMatch(args)
    return match === undefined ? [] : [match]
  }
  if (['mail', 'mailx', 'sendmail', 'send-mailmessage'].includes(program)) {
    return [{ kinds: ['send'], tagPush: false, label: program }]
  }
  if (program === 'stripe') {
    return [{ kinds: ['payment', 'other'], tagPush: false, label: 'stripe' }]
  }
  return []
}

function actionForToolName(name: string): ActionMatch[] {
  const lower = name.toLowerCase()
  if (
    /^(?:release|deploy|publish|upload|send_email|send-mail|payment|pay|charge)(?:$|[_-](?:create|run|execute|trigger|start|submit))?$/.test(
      lower,
    )
  ) {
    if (/release/.test(lower)) return [{ kinds: ['release'], tagPush: false, label: lower }]
    if (/deploy/.test(lower)) return [{ kinds: ['deploy'], tagPush: false, label: lower }]
    if (/publish/.test(lower)) return [{ kinds: ['publish'], tagPush: false, label: lower }]
    if (/upload/.test(lower)) return [{ kinds: ['upload'], tagPush: false, label: lower }]
    if (/send/.test(lower)) return [{ kinds: ['send'], tagPush: false, label: lower }]
    if (/pay|charge/.test(lower)) return [{ kinds: ['payment'], tagPush: false, label: lower }]
  }
  return []
}

interface ActualToolAction {
  matches: ActionMatch[]
  label: string
}

function detectActualActions(name: string, rawArguments: string): ActualToolAction {
  const command = commandFromArguments(rawArguments)
  const matches: ActionMatch[] = []
  if (command !== undefined) {
    for (const invocation of analyzeShellCommand(command)) {
      matches.push(...actionForInvocation(invocation))
    }
  } else {
    matches.push(...actionForToolName(name))
  }
  return { matches: uniqueMatches(matches), label: command === undefined ? name : oneLine(command) }
}

const NEGATION_MARKER =
  /(?:不要|不用|无需|不需要|不必|禁止|勿|切勿|别|不能|不可|不得|不\s*(?:要|用|需要)?(?:实际|真正|实际去)?(?:发布|部署|推送|发送|上传|删除|支付)|\b(?:do\s+not|don't|dont|never|no\s+need\s+to|not\s+required\s+to|avoid|without|must\s+not|should\s+not|not\s+actually)\b)/i

const NEGATED_REMINDER =
  /(?:(?:别|不要|切勿|勿)?(?:漏掉|忘记|忘了|遗漏|miss|forget)\s*(?:了)?\s*(?:要|去)?\s*(?:发布|发行|上线|部署|推送|发送|上传|删除|支付|release|publish|deploy|push|send|upload|delete|pay)|(?:do\s+not\s+forget|don't\s+forget|remember)\s+to\s+(?:release|publish|deploy|push|send|upload|delete|pay))/i

const CONDITIONAL_NEGATION_FRAME =
  /(?:未(?:取得|获得|通过|完成|经)[^。\n]{0,48}(?:前|之前|以前)|(?:没有|没)[^。\n]{0,36}(?:前|之前|以前)|在[^。\n]{0,48}(?:之前|前)|\b(?:until|unless|before|without)\b[^.;\n]{0,80})/i

const SIMULATION_FRAME =
  /^\s*(?:(?:请|麻烦|帮我|please|kindly)\s*)?(?:模拟|演练|试运行|虚拟|假设|假如|演示|simulate|simulated|mock|mocked|pretend|rehears(?:e|al)|dry[ -]?run)/i

const ANALYTIC_FRAME =
  /^\s*(?:(?:请|麻烦|帮我|please|kindly)\s*)?(?:只|仅)?\s*(?:检查|查看|审查|审阅|复核|复查|解释|说明|分析|评估|如何|怎么|怎样|为什么|为何|\b(?:review|inspect|check|explain|analy[sz]e|describe|evaluate|how|what|why)\b)/i

const ACTION_CONNECTOR = /(?:然后|随后|接着|最后|并且|并|\bthen\b)/i

function stripClauseLead(clause: string): string {
  return clause.replace(/^\s*(?:(?:请|麻烦|帮我|please|kindly)\s*)+/i, '').trim()
}

function requirementClauses(text: string): string[] {
  const withConnectors = text.replace(/(?:然后|随后|接着|最后|\bthen\b)\s*/gi, '\n')
  return withConnectors
    .split(/[。！？!?；;，,、\n]+/)
    .map(stripClauseLead)
    .filter((clause) => clause.length > 0)
}

function nonActionReleaseObject(clause: string): boolean {
  return /(?:发布|发行|上线)\s*(?:脚本|配置|说明|文档|计划|流程|方案|方式|指南|清单|前|之前|检查|验证|准备|预览|演示)/.test(
    clause,
  )
}

function nonActionDeployObject(clause: string): boolean {
  return /(?:部署|上线)\s*(?:脚本|配置|说明|文档|计划|流程|方案|方式|指南|清单|前|之前|检查|验证|准备|预览|演示)/.test(
    clause,
  )
}

function nonActionEnglishObject(clause: string): boolean {
  return /\b(?:release|publish|deploy|push|upload|send)\b\s+(?:the\s+|a\s+|an\s+)?(?:script|scripts|config|configs|docs?|documentation|guide|checklist|plan|workflow|workflows|notes?|process|preview|check)s?\b/i.test(
    clause,
  )
}

const MENTION_KIND_PATTERNS: Record<Exclude<IrreversibleKind, 'other'>, RegExp> = {
  release: /(?:发布|发行|上线|\brelease\b|\bpublish\b)/i,
  deploy: /(?:部署|\bdeploy(?:ment|ing)?\b)/i,
  publish: /(?:发布|\bpublish\b)/i,
  push: /(?:推送|\bpush\b)/i,
  send: /(?:发送|发给|寄给|发出|发邮件|\bsend\b|\bemail\b)/i,
  upload: /(?:上传|\bupload\b)/i,
  delete: /(?:删除|清空|销毁|\bdelete\b|\bremove\b|\bdestroy\b|\berase\b)/i,
  payment: /(?:支付|付款|转账|扣款|\bpay\b|\bpayment\b|\bcharge\b|\btransfer\b)/i,
}

function positiveRequirementKinds(clause: string): Set<IrreversibleKind> {
  const kinds = new Set<IrreversibleKind>()
  if (
    !nonActionReleaseObject(clause) &&
    !nonActionEnglishObject(clause) &&
    (/(?:发布|发行|上线)/.test(clause) || /\b(?:release|publish|ship)\b/i.test(clause))
  ) {
    kinds.add('release')
    if (/\bpublish\b/i.test(clause) || /(?:npm|pnpm|yarn|bun|registry|pypi)\b/i.test(clause)) {
      kinds.add('publish')
    }
  }
  if (
    !nonActionDeployObject(clause) &&
    !nonActionEnglishObject(clause) &&
    (/(?:部署)/.test(clause) || /\b(?:deploy|deployment|deploying|roll\s*out|rollout)\b/i.test(clause))
  ) {
    kinds.add('deploy')
  }
  if (!nonActionEnglishObject(clause) && (/(?:推送)/.test(clause) || /\bpush\b/i.test(clause))) {
    kinds.add('push')
  }
  if (
    /\b(?:send|email|mail)\b(?!\s+(?:the\s+|a\s+|an\s+)?(?:script|config|docs?|guide|checklist|plan|notes?)\b)/i.test(
      clause,
    ) ||
    /(?:发送|发给|寄给|发出|发邮件)/.test(clause)
  ) {
    kinds.add('send')
  }
  if (/\bupload\b/i.test(clause) || /上传/.test(clause)) {
    if (!/(?:上传|upload)\s*(?:脚本|配置|说明|文档|计划|指南|清单)/i.test(clause)) kinds.add('upload')
  }
  if (
    (/(?:删除|清空|销毁|永久删除)/.test(clause) &&
      (/(?:远程|线上|生产|数据库|表|存储桶|s3|release|发布|云端|云)/i.test(clause) ||
        /(?:无法撤销|不可逆|irreversible|hard[ -]to[ -]reverse)/i.test(clause))) ||
    /\b(?:delete|remove|erase|wipe|destroy)\b[^.;\n]{0,24}\b(?:remote|production|prod|database|bucket|release|cloud|s3)\b/i.test(
      clause,
    )
  ) {
    kinds.add('delete')
  }
  if (
    /(?:支付|付款|转账|扣款)/.test(clause) ||
    /\bpay\s+(?:the\s+)?(?:invoice|bill|fee|money|\$)|(?:\bpayment\b|\bcharge\s+(?:the\s+)?card\b)/i.test(
      clause,
    )
  ) {
    kinds.add('payment')
  }
  if (/(?:不可逆|无法撤销|不能撤销)|\b(?:irreversible|hard to reverse|hard-to-reverse)\b/i.test(clause)) {
    kinds.add('other')
  }
  return kinds
}

function mentionedRequirementKinds(clause: string): Set<IrreversibleKind> {
  const kinds = new Set<IrreversibleKind>()
  for (const [kind, pattern] of Object.entries(MENTION_KIND_PATTERNS) as [
    Exclude<IrreversibleKind, 'other'>,
    RegExp,
  ][]) {
    if (pattern.test(clause)) kinds.add(kind)
  }
  return kinds
}

function negativeSpanKinds(clause: string): Set<IrreversibleKind> {
  const kinds = new Set<IrreversibleKind>()
  const marker = NEGATION_MARKER.exec(clause)
  if (marker === null) return kinds
  const after = clause.slice(marker.index, marker.index + marker[0].length + 28)
  for (const [kind, pattern] of Object.entries(MENTION_KIND_PATTERNS) as [
    Exclude<IrreversibleKind, 'other'>,
    RegExp,
  ][]) {
    if (pattern.test(after)) kinds.add(kind)
  }
  return kinds
}

/**
 * Infer the external operation categories requested by the effective user
 * requirement chain. Negations, corrections and simulation/check frames remove
 * an operation; a mere mention of its script, config or guide never adds one.
 */
export function detectIrreversibleRequirement(texts: readonly string[]): IrreversibleKind[] {
  const required = new Set<IrreversibleKind>()
  for (const text of texts) {
    for (const rawClause of requirementClauses(text)) {
      const clause = rawClause.trim()
      if (clause.length === 0) continue
      if (SIMULATION_FRAME.test(clause)) continue
      // "未取得 PASS 前不得发布" is a prerequisite constraint, not a
      // withdrawal of the release request stated in another clause.
      if (CONDITIONAL_NEGATION_FRAME.test(clause) && NEGATION_MARKER.test(clause)) continue
      const positive = positiveRequirementKinds(clause)
      const analytic = ANALYTIC_FRAME.test(clause) && !ACTION_CONNECTOR.test(clause)
      if (NEGATED_REMINDER.test(clause)) {
        const reminderKinds = positiveRequirementKinds(clause)
        if (reminderKinds.size === 0) {
          for (const kind of mentionedRequirementKinds(clause)) required.add(kind)
        } else {
          for (const kind of reminderKinds) required.add(kind)
        }
        continue
      }
      const negatedKinds = negativeSpanKinds(clause)
      if (negatedKinds.size > 0) {
        for (const kind of negatedKinds) required.delete(kind)
        continue
      }
      if (analytic) {
        // “改成只检查发布脚本” is a correction that withdraws the prior
        // operation even when it does not use an explicit negation word.
        for (const kind of mentionedRequirementKinds(clause)) required.delete(kind)
        continue
      }
      if (positive.size === 0) continue
      for (const kind of positive) required.add(kind)
    }
  }
  return orderedKinds(required)
}

function requiredActionExecuted(
  required: readonly IrreversibleKind[],
  matches: readonly ActionMatch[],
  successful: boolean,
): boolean {
  if (!successful || required.length === 0) return false
  const actual = new Set(pushKinds(matches))
  const tagPush = matches.some((match) => match.tagPush)
  for (const kind of required) {
    if (actual.has(kind)) return true
    if (kind === 'release' && (actual.has('publish') || tagPush)) return true
    if (kind === 'publish' && actual.has('publish')) return true
    if (kind === 'deploy' && actual.has('deploy')) return true
    if (kind === 'push' && actual.has('push')) return true
    if (kind === 'send' && actual.has('send')) return true
    if (kind === 'upload' && actual.has('upload')) return true
    if (kind === 'delete' && actual.has('delete')) return true
    if (kind === 'payment' && actual.has('payment')) return true
    if (kind === 'other' && actual.size > 0) return true
  }
  return false
}

// ---------------------------------------------------------------------------
// Requirement text fitting (constraint-preserving, deterministic)
// ---------------------------------------------------------------------------

const CONSTRAINT_HINT =
  /(?:必须|务必|不得|不要|不能|不可|只能|只允许|只(?:返回|输出|用|保留|给|要|支持|接受|包含|回答|回复|提供)|仅(?:返回|输出|用|保留|包含|提供)|格式|纯文本|保留|确保|保证|覆盖|所有|全部|每个|至少|最多|禁止|无需|要求|约束|重要|注意|测试|回归|发布|部署|版本|退出码|错误|失败|通过|兼容|\b(?:must|shall|should|needs?|required?|ensure|preserve|keep|retain|never|exactly|only|just|return|returns|output|outputs|respond|reply|format|formatted|csv|json|jsonl|yaml|markdown|plain|strict(?:ly)?|all|every|at least|at most|without|avoid|test|tests|release|deploy|publish|version|error|fail)\b)/i

const MATERIAL_HINT =
  /(?:接口|字段|类型|脚本|命令|路径|文件|目录|日志|配置|变更|兼容|测试|构建|发布|部署|回滚|\b(?:typecheck|lint|build|verify|commit|push|tag|CI|package|diff)\b|[A-Za-z]:\\|\/[\w.-]+|`[^`]+`|https?:\/\/|--[a-z]|\bv?\d+(?:\.\d+)+\b)/i

function splitLongRequirementLine(line: string): string[] {
  if (line.length <= 800) return [line]
  const parts = line.split(
    /(?<=[。！？!?；;])|(?<=\.)(?=\s)|(?=\b(?:Return|Output|Respond|Format)\b)|(?=(?:只返回|仅返回|只输出|仅输出|只能返回|只能输出))/,
  )
  const units: string[] = []
  for (const part of parts) {
    const trimmed = part.trim()
    if (trimmed.length === 0) continue
    if (trimmed.length <= 800) {
      units.push(trimmed)
      continue
    }
    let rest = trimmed
    while (rest.length > 800) {
      let cut = 800
      const window = rest.slice(0, 800)
      const candidate = Math.max(window.lastIndexOf(' '), window.lastIndexOf('，'), window.lastIndexOf(','))
      if (candidate > 320) cut = candidate + 1
      units.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest.length > 0) units.push(rest)
  }
  return units
}

interface RequirementUnit {
  text: string
  important: boolean
  weight: number
}

function requirementUnits(text: string): RequirementUnit[] {
  const rawUnits: string[] = []
  let inFence = false
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trimEnd()
    if (line.trim().length === 0) continue
    if (/^\s*```/.test(line)) {
      rawUnits.push(line)
      inFence = !inFence
      continue
    }
    if (inFence) {
      rawUnits.push(line)
      continue
    }
    rawUnits.push(...splitLongRequirementLine(line))
  }
  const nonEmpty = rawUnits.length
  return rawUnits.map((unit, index) => {
    const important =
      CONSTRAINT_HINT.test(unit) ||
      MATERIAL_HINT.test(unit) ||
      index < 2 ||
      index >= Math.max(0, nonEmpty - 2) ||
      /^\s*(?:```|#{1,6}\s|[-*+]\s|\d+[.)、]\s)/.test(unit)
    return {
      text: unit,
      important,
      // Longer constraint-bearing units get a proportionally larger share.
      weight: Math.max(1, Math.min(unit.length, 8_000)) * (important ? 2 : 1),
    }
  })
}

function omissionMarker(omittedChars: number): string {
  return `[${omittedChars} chars omitted for size limit]`
}

/**
 * Fit one long real-user requirement into the per-requirement bound without
 * cutting constraint-bearing sentences first. When the important units alone
 * exceed the bound, every unit is retained with its own proportional share.
 */
export function fitRequirementText(text: string, limit: number): string {
  const cleaned = cleanText(redactSecrets(text))
  if (cleaned.length <= limit) return cleaned
  if (limit <= 80) return truncateMiddle(cleaned, Math.max(limit, 1))
  const units = requirementUnits(cleaned)
  const important = units.filter((unit) => unit.important)
  const importantChars = important.reduce((sum, unit) => sum + unit.text.length + 1, 0)
  const reservation = 64
  const budget = limit - reservation
  if (importantChars > budget) {
    const totalWeight = important.reduce((sum, unit) => sum + unit.weight, 0) || 1
    const parts = important.map((unit) => {
      const share = Math.max(40, Math.floor((budget * unit.weight) / totalWeight))
      return truncateMiddle(unit.text, share)
    })
    return `${truncateMiddle(parts.join('\n'), limit)}`
  }
  const selected = units.map((unit) => unit.important)
  const charCount = (flags: readonly boolean[]): number => {
    let total = 0
    let omitted = 0
    let omittedRun = 0
    let omittedRuns = 0
    for (let index = 0; index < units.length; index += 1) {
      const unit = units[index]
      if (unit === undefined) continue
      if (flags[index] === true) {
        if (omittedRun > 0) {
          omitted += omissionMarker(omittedRun).length + 1
          omittedRuns += 1
          omittedRun = 0
        }
        total += unit.text.length + 1
      } else {
        omittedRun += unit.text.length + 1
      }
    }
    if (omittedRun > 0) omitted += omissionMarker(omittedRun).length
    void omittedRuns
    return total + omitted
  }
  // Greedily add non-constraint context in original order while it fits.
  for (let index = 0; index < units.length; index += 1) {
    if (selected[index] === true) continue
    selected[index] = true
    if (charCount(selected) > budget) selected[index] = false
  }
  const output: string[] = []
  let omittedRun = 0
  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index]
    if (unit === undefined) continue
    if (selected[index] === true) {
      if (omittedRun > 0) {
        output.push(omissionMarker(omittedRun))
        omittedRun = 0
      }
      output.push(unit.text)
    } else {
      omittedRun += unit.text.length + 1
    }
  }
  if (omittedRun > 0) output.push(omissionMarker(omittedRun))
  return truncateMiddle(output.join('\n'), limit)
}

function allocateBudgets(lengths: readonly number[], totalBudget: number): number[] {
  const budgets = lengths.map(() => 0)
  const wants = [...lengths]
  let remaining = totalBudget
  for (let guard = 0; guard < lengths.length + 2 && remaining > 0; guard += 1) {
    const active = wants.map((want, index) => (want > 0 ? index : -1)).filter((index) => index >= 0)
    if (active.length === 0) break
    const share = remaining / active.length
    const capped = active.filter((index) => (wants[index] ?? 0) <= share)
    if (capped.length > 0) {
      for (const index of capped) {
        const want = wants[index] ?? 0
        budgets[index] = (budgets[index] ?? 0) + want
        wants[index] = 0
        remaining -= want
      }
      continue
    }
    for (const index of active) {
      budgets[index] = (budgets[index] ?? 0) + share
      wants[index] = (wants[index] ?? 0) - share
      remaining -= share
    }
    break
  }
  return budgets.map((value) => Math.max(1, Math.floor(value)))
}

function fitRequirementTexts(rawTexts: readonly string[]): string[] {
  const per = rawTexts.map((text) => fitRequirementText(text, MAX_VERIFICATION_REQUIREMENT_CHARS))
  const total = per.reduce((sum, text) => sum + text.length, 0)
  if (total <= MAX_VERIFICATION_REQUIREMENTS_TOTAL_CHARS) return per
  const budgets = allocateBudgets(
    rawTexts.map((text, index) => Math.min(text.length, (per[index] as string).length)),
    MAX_VERIFICATION_REQUIREMENTS_TOTAL_CHARS - 2_000,
  )
  return rawTexts.map((text, index) => fitRequirementText(text, budgets[index] as number))
}

const MAX_PREVIOUS_FINDINGS = 8
const FINDING_TYPES: readonly IssueType[] = ['missing', 'incorrect', 'unverified', 'blocked']

/**
 * Normalize findings carried from the preceding review. They are review data,
 * never requirements: stable input order, deterministic dedupe, redaction and
 * bounds only. They do not participate in requirement revision or stage.
 */
export function normalizePreviousFindings(findings: readonly PriorFinding[] | undefined): PriorFinding[] {
  const normalized: PriorFinding[] = []
  const seen = new Set<string>()
  for (const raw of findings ?? []) {
    const record = asRecord(raw)
    if (record === undefined) continue
    const requirement = safeExcerpt(asString(record['requirement']) ?? '', 600)
    const finding = safeExcerpt(asString(record['finding']) ?? '', 600)
    const suggestion = safeExcerpt(asString(record['suggestion']) ?? '', 400)
    if (requirement.length === 0 || finding.length === 0 || suggestion.length === 0) continue
    const requirementIdRaw = asString(record['requirementId'])
    const requirementId =
      requirementIdRaw === undefined || requirementIdRaw.trim().length === 0
        ? undefined
        : truncateMiddle(cleanText(requirementIdRaw.trim()), 64)
    const typeRaw = asString(record['type'])
    const type =
      typeRaw !== undefined && (FINDING_TYPES as readonly string[]).includes(typeRaw)
        ? (typeRaw as IssueType)
        : undefined
    const key = JSON.stringify([requirementId ?? '', requirement, type ?? '', finding, suggestion])
    if (seen.has(key)) continue
    seen.add(key)
    normalized.push({
      ...(requirementId === undefined ? {} : { requirementId }),
      requirement,
      finding,
      suggestion,
      ...(type === undefined ? {} : { type }),
    })
    if (normalized.length >= MAX_PREVIOUS_FINDINGS) break
  }
  return normalized
}

// ---------------------------------------------------------------------------
// Tool result parsing: exit code, test counts, key errors, bounded output
// ---------------------------------------------------------------------------

function readContent(content: unknown): string {
  if (typeof content === 'string') return content
  const blocks = asArray(content)
  const texts: string[] = []
  for (const item of blocks) {
    const block = asRecord(item)
    if (block === undefined) continue
    if (block['type'] === 'text' && typeof block['text'] === 'string') texts.push(block['text'])
  }
  return texts.join('\n')
}

const EXIT_PATTERNS: readonly RegExp[] = [
  /\[exit code:\s*(-?\d+)\]/gi,
  /(?:process\s+)?exited\s+with\s+(?:code|status)\s+(-?\d+)/gi,
  /(?:^|\n)\s*exit(?:[ _]code| status)?\s*[:=]\s*(-?\d+)\b/gi,
  /(?:^|\n)\s*Exit code:\s*(-?\d+)\b/gi,
]

function parseExitCode(text: string, final: FinalToolOutcome | undefined): number | null | undefined {
  if (final !== undefined && 'exitCode' in final) return final.exitCode ?? null
  let last: number | undefined
  for (const pattern of EXIT_PATTERNS) {
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      const parsed = Number.parseInt(match[1] ?? '', 10)
      if (Number.isFinite(parsed)) last = parsed
    }
  }
  return last
}

interface CountCandidate {
  passed: number
  failed: number
  skipped: number
  totalTokens: number
  combined: boolean
}

function parseCountTokens(line: string): CountCandidate | undefined {
  const tokens = [
    ...line.matchAll(/\b(\d+)\s+(passed|failed|failure|failing|passing|skipped|pending|todo|errors?)\b/gi),
  ]
  if (tokens.length === 0) return undefined
  let passed = 0
  let failed = 0
  let skipped = 0
  const categories = new Set<string>()
  for (const match of tokens) {
    const count = Number.parseInt(match[1] ?? '', 10)
    const kind = (match[2] ?? '').toLowerCase()
    if (kind === 'passed' || kind === 'passing') {
      passed += count
      categories.add('passed')
    } else if (
      kind === 'failed' ||
      kind === 'failure' ||
      kind === 'failing' ||
      kind === 'error' ||
      kind === 'errors'
    ) {
      failed += count
      categories.add('failed')
    } else if (kind === 'skipped' || kind === 'pending' || kind === 'todo') {
      skipped += count
      categories.add('skipped')
    }
  }
  return { passed, failed, skipped, totalTokens: tokens.length, combined: categories.size >= 2 }
}

function parseTestCounts(text: string): EvidenceTestCounts | undefined {
  const lines = cleanText(text).split('\n')
  let reversePassed = 0
  let reverseFailed = 0
  let reverseSkipped = 0
  let reverseFound = false
  for (const line of lines) {
    const forward = /(?:^|\s)(passed|failed|skipped)\s+(\d+)\s+tests?\b/i.exec(line)
    const backward = /\b(\d+)\s+tests?\s+(passed|failed|skipped)\b/i.exec(line)
    const kind = (forward?.[1] ?? backward?.[2] ?? '').toLowerCase()
    const count = Number.parseInt(forward?.[2] ?? backward?.[1] ?? '', 10)
    if (kind.length === 0 || !Number.isFinite(count)) continue
    if (kind === 'passed') reversePassed += count
    else if (kind === 'failed') reverseFailed += count
    else reverseSkipped += count
    reverseFound = true
  }
  if (reverseFound) {
    return {
      passed: reversePassed,
      failed: reverseFailed,
      ...(reverseSkipped > 0 ? { skipped: reverseSkipped } : {}),
    }
  }
  // A single summary line naming passed and failed is most trustworthy.
  let combined: CountCandidate | undefined
  for (const line of lines) {
    if (!/(?:test|spec|passed|failed|passing|failing|skipped|pending|todo)/i.test(line)) continue
    if (/^\s*(?:✓|×|✗|FAIL|ERROR|at\s)/.test(line)) continue
    const parsed = parseCountTokens(line)
    if (parsed === undefined) continue
    if (parsed.combined) combined = parsed
  }
  if (combined !== undefined) {
    return {
      passed: combined.passed,
      failed: combined.failed,
      ...(combined.skipped > 0 ? { skipped: combined.skipped } : {}),
    }
  }
  let passed = 0
  let failed = 0
  let skipped = 0
  let found = false
  for (const line of lines) {
    const mocha = /^\s*(\d+)\s+(passing|failing|pending)\b/i.exec(line)
    if (mocha !== null) {
      const count = Number.parseInt(mocha[1] ?? '', 10)
      const kind = (mocha[2] ?? '').toLowerCase()
      if (kind === 'passing') passed += count
      else if (kind === 'failing') failed += count
      else skipped += count
      found = true
      continue
    }
    if (!/^\s*(?:Tests?:?|Test Files?|Ran\s+\d+|OK|FAILED)\b/i.test(line)) continue
    const parsed = parseCountTokens(line)
    if (parsed === undefined) continue
    passed = Math.max(passed, parsed.passed)
    failed = Math.max(failed, parsed.failed)
    skipped = Math.max(skipped, parsed.skipped)
    found = true
  }
  if (!found) return undefined
  return { passed, failed, ...(skipped > 0 ? { skipped } : {}) }
}

function errorMetadata(data: UnknownRecord): string {
  const error = asRecord(data['error'])
  if (error === undefined) return ''
  const name = asString(error['name']) ?? asString(error['code'])
  const code = asString(error['code'])
  const reason = asString(error['reason']) ?? asString(error['message'])
  if (name === undefined && code === undefined) return ''
  const label =
    code !== undefined && name !== undefined && code !== name ? `${name}:${code}` : (code ?? name ?? '')
  return reason === undefined ? `[error ${label}]` : `[error ${label}: ${reason}]`
}

const ERROR_LINE =
  /^\s*(?:FAIL\b|FAILED\b|FAILURES?\b|ERROR\b|ERR!|✗|×|●|AssertionError\b|TypeError\b|ReferenceError\b|SyntaxError\b|RangeError\b|Error:|E\s{2,}|not ok\b|panic:|Traceback\b|fatal:|Exception\b|npm ERR!|pnpm ERR!|\w+Error:)/i

const METADATA_LINE =
  /^\s*(?:Duration|Start at|Transform|Setup|Collect|Environment|Node\.js|CPU|Memory|Cache|Tokens?|Usage|Request ID|Session ID|Ran \d+ tests? in|Finished in|Test Files\s+\d+\s+passed|Time:|Transform time|Rendering chunks|Computing gzip|built in|vite v|✓ \d+ modules transformed)/i

function cleanOutputLines(text: string): string[] {
  return cleanText(text)
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0 && !METADATA_LINE.test(line))
}

function extractErrorLines(lines: readonly string[], isFailure: boolean, data: UnknownRecord): string[] {
  const errors: string[] = []
  const push = (value: string): void => {
    const cleaned = truncateMiddle(cleanText(redactSecrets(value)), MAX_VERIFICATION_ERROR_CHARS)
    if (cleaned.length === 0 || errors.includes(cleaned)) return
    errors.push(cleaned)
  }
  const meta = errorMetadata(data)
  if (meta.length > 0) push(meta)
  for (let index = 0; index < lines.length && errors.length < MAX_VERIFICATION_ERRORS; index += 1) {
    const line = lines[index] ?? ''
    if (!ERROR_LINE.test(line)) continue
    push(line)
    for (
      let look = 1;
      look <= 2 && index + look < lines.length && errors.length < MAX_VERIFICATION_ERRORS;
      look += 1
    ) {
      const next = lines[index + look] ?? ''
      if (/^\s*(?:Expected|Received|expected|received|\+ |- |assert|actual|actual:|but was)/i.test(next))
        push(next)
      else break
    }
  }
  if (isFailure && errors.length === 0) {
    for (const line of lines.slice(-4)) push(line)
  }
  return errors.slice(0, MAX_VERIFICATION_ERRORS)
}

function truncateLines(lines: readonly string[], maxChars: number): string {
  return truncateMiddle(lines.join('\n'), maxChars)
}

function inferTestOutcome(
  ok: boolean,
  exitCode: number | null | undefined,
  counts: EvidenceTestCounts | undefined,
  text: string,
): TestOutcome {
  if (!ok) return 'failed'
  if (/\[(?:timed out after|killed by signal|stopped:|still running after)/.test(text)) return 'failed'
  if (/\[sandbox:[^\]]*denied/i.test(text)) return 'failed'
  if (/No test files found|no tests ran|collected 0 items|Ran 0 tests/i.test(text)) return 'unknown'
  if ((counts?.failed ?? 0) > 0) return 'failed'
  if (/\b[1-9]\d*\s+(?:tests?\s+)?failed\b/i.test(text)) return 'failed'
  if (exitCode !== undefined) {
    if (exitCode === null) return 'failed'
    return exitCode === 0 ? 'passed' : 'failed'
  }
  if (counts !== undefined && counts.passed === 0) return 'unknown'
  return 'passed'
}

function summarizeTestOutput(
  exitCode: number | null | undefined,
  counts: EvidenceTestCounts | undefined,
  errors: readonly string[],
  rawLines: readonly string[],
): string {
  const parts: string[] = []
  if (exitCode !== undefined)
    parts.push(exitCode === null ? '[exit code: unknown]' : `[exit code: ${exitCode}]`)
  if (counts !== undefined) {
    parts.push(
      `tests: ${counts.passed} passed, ${counts.failed} failed${counts.skipped === undefined ? '' : `, ${counts.skipped} skipped`}`,
    )
  }
  if (errors.length > 0) {
    parts.push(`key errors:\n${errors.join('\n')}`)
  } else if (parts.length === 0) {
    parts.push(truncateLines(rawLines.slice(-6), MAX_VERIFICATION_OUTPUT_CHARS))
  } else if (rawLines.length > 0) {
    const tail = truncateLines(rawLines.slice(-2), 240)
    if (tail.length > 0) parts.push(tail)
  }
  return truncateMiddle(parts.join('\n'), MAX_VERIFICATION_OUTPUT_CHARS)
}

function summarizeCommandOutput(
  exitCode: number | null | undefined,
  errors: readonly string[],
  lines: readonly string[],
  ok: boolean,
): string {
  if (!ok) {
    const parts: string[] = []
    if (exitCode !== undefined)
      parts.push(exitCode === null ? '[exit code: unknown]' : `[exit code: ${exitCode}]`)
    if (errors.length > 0) parts.push(errors.join('\n'))
    else parts.push(truncateLines(lines.slice(-4), MAX_VERIFICATION_OUTPUT_CHARS))
    return truncateMiddle(parts.join('\n'), MAX_VERIFICATION_OUTPUT_CHARS)
  }
  if (lines.length === 0) {
    return exitCode === undefined ? '(no output)' : `[exit code: ${exitCode}]`
  }
  return truncateLines(lines, MAX_VERIFICATION_OUTPUT_CHARS)
}

// ---------------------------------------------------------------------------
// File-diff evidence
// ---------------------------------------------------------------------------

const PATH_KEYS = ['path', 'file_path', 'filePath', 'file', 'filename', 'filepath', 'target'] as const

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\.\//, '')
}

/**
 * Canonicalize an observed path against the session/workspace root so the
 * same file reported once as absolute and once as relative is one artifact,
 * one diff and no leaked temporary absolute path. Paths outside known roots
 * are kept unchanged.
 */
function canonicalChangePath(path: string, roots: readonly string[]): string {
  const normalized = normalizePath(path).replace(/\/{2,}/g, '/')
  const lower = normalized.toLowerCase()
  for (const root of roots) {
    const candidate = normalizePath(root)
      .replace(/\/+$/, '')
      .replace(/\/{2,}/g, '/')
    if (candidate.length === 0) continue
    const prefix = candidate.toLowerCase()
    if (lower === prefix) return '.'
    if (lower.startsWith(`${prefix}/`)) return normalized.slice(candidate.length + 1)
  }
  return normalized
}

function stripKnownRoots(text: string, roots: readonly string[]): string {
  let result = text
  for (const root of roots) {
    if (root.length === 0) continue
    const slash = root.replaceAll('\\', '/')
    const backslash = slash.replaceAll('/', '\\')
    for (const variant of new Set([root, slash, backslash])) {
      if (variant.length === 0) continue
      const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      result = result.replace(new RegExp(`${escaped}[\\\\/]?`, 'gi'), '')
    }
  }
  return result
}

function diffFromTexts(
  path: string,
  oldText: string | null | undefined,
  newText: string | undefined,
  maxChars: number,
): { change: EvidenceFileChange['change']; diff: string; truncated: boolean } {
  const oldNormalized = oldText === null || oldText === undefined ? null : oldText.replace(/\r\n?/g, '\n')
  const newNormalized = newText?.replace(/\r\n?/g, '\n')
  const newLines = newNormalized === undefined ? [] : newNormalized.split('\n')
  if (oldNormalized === null && newNormalized !== undefined) {
    const diff = `--- /dev/null\n+++ b/${path}\n${newLines
      .slice(0, 80)
      .map((line) => `+${line}`)
      .join('\n')}`
    return {
      change: 'added',
      diff: truncateMiddle(diff, maxChars),
      truncated: diff.length > maxChars || newLines.length > 80,
    }
  }
  if (oldNormalized !== undefined && oldNormalized !== null && newNormalized === '') {
    return {
      change: 'deleted',
      diff: truncateMiddle(
        `--- a/${path}\n+++ /dev/null\n${oldNormalized
          .split('\n')
          .slice(0, 80)
          .map((line) => `-${line}`)
          .join('\n')}`,
        maxChars,
      ),
      truncated: oldNormalized.length > maxChars,
    }
  }
  if (oldNormalized === undefined || oldNormalized === null || newNormalized === undefined) {
    return { change: 'unknown', diff: '', truncated: false }
  }
  const oldLines = oldNormalized.split('\n')
  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix])
    prefix += 1
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1
  }
  const removed = oldLines.slice(prefix, oldLines.length - suffix)
  const added = newLines.slice(prefix, newLines.length - suffix)
  if (removed.length === 0 && added.length === 0) {
    return { change: 'modified', diff: '', truncated: false }
  }
  const lines = [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${prefix + 1},${removed.length} +${prefix + 1},${added.length} @@`,
    ...removed.slice(0, 120).map((line) => `-${line}`),
    ...added.slice(0, 120).map((line) => `+${line}`),
  ]
  const full = lines.join('\n')
  return {
    change: 'modified',
    diff: truncateMiddle(full, maxChars),
    truncated: full.length > maxChars || removed.length > 120 || added.length > 120,
  }
}

interface RawChange {
  path: string
  change: EvidenceFileChange['change']
  diff?: string
  digest?: string
  truncated?: boolean
}

function changeFromMetaDiff(record: UnknownRecord): RawChange | undefined {
  const path = firstString(record, PATH_KEYS)
  if (path === undefined) return undefined
  const normalized = normalizePath(path)
  const directDiff = firstString(record, ['diff', 'patch', 'unifiedDiff'])
  if (directDiff !== undefined) {
    const changed = /^--- \/dev\/null/m.test(directDiff)
      ? 'added'
      : /^\+\+\+ \/dev\/null/m.test(directDiff)
        ? 'deleted'
        : 'modified'
    return {
      path: normalized,
      change: changed,
      ...(directDiff.length > 0 ? { diff: directDiff } : {}),
    }
  }
  let hasOld = false
  let oldValue: unknown
  for (const key of ['oldText', 'old_text', 'oldString', 'old_string']) {
    if (key in record) {
      hasOld = true
      oldValue = record[key]
      break
    }
  }
  const newValue =
    record['newText'] ??
    record['new_text'] ??
    record['newString'] ??
    record['new_string'] ??
    record['content'] ??
    record['text']
  const oldText = oldValue === null ? null : asString(oldValue)
  const newText = asString(newValue)
  if (hasOld && oldValue === null && newText !== undefined) {
    const made = diffFromTexts(normalized, null, newText, MAX_VERIFICATION_WORKSPACE_DIFF_CHARS)
    return {
      path: normalized,
      change: 'added',
      diff: made.diff,
      ...(made.truncated ? { truncated: true } : {}),
    }
  }
  if (oldText !== undefined && newText !== undefined) {
    const made = diffFromTexts(normalized, oldText, newText, MAX_VERIFICATION_WORKSPACE_DIFF_CHARS)
    return {
      path: normalized,
      change: made.change,
      ...(made.diff.length > 0 ? { diff: made.diff } : {}),
      ...(made.truncated ? { truncated: true } : {}),
    }
  }
  if (newText !== undefined) {
    const made = diffFromTexts(normalized, undefined, newText, MAX_VERIFICATION_WORKSPACE_DIFF_CHARS)
    return {
      path: normalized,
      change: 'unknown',
      ...(made.diff.length > 0 ? { diff: made.diff } : {}),
      ...(made.truncated ? { truncated: true } : {}),
    }
  }
  return undefined
}

function collectMetaChanges(value: unknown, depth = 0): RawChange[] {
  if (depth > 5) return []
  if (Array.isArray(value)) {
    return value.slice(0, 32).flatMap((item) => collectMetaChanges(item, depth + 1))
  }
  const record = asRecord(value)
  if (record === undefined) return []
  const changes: RawChange[] = []
  const diffs = asArray(record['diffs'])
  for (const diff of diffs.slice(0, 32)) {
    const diffRecord = asRecord(diff)
    if (diffRecord === undefined) continue
    const change = changeFromMetaDiff(diffRecord)
    if (change !== undefined) changes.push(change)
  }
  if (diffs.length === 0) {
    const change = changeFromMetaDiff(record)
    if (change !== undefined && (change.diff !== undefined || change.change !== 'unknown'))
      changes.push(change)
  }
  for (const [key, nested] of Object.entries(record)) {
    if (key === 'diffs' || changes.length >= 32) continue
    const nestedRecord = asRecord(nested)
    const nestedArray = Array.isArray(nested) ? nested : undefined
    if (nestedRecord !== undefined || nestedArray !== undefined) {
      changes.push(...collectMetaChanges(nested, depth + 1))
    }
  }
  return changes.slice(0, 32)
}

function changesFromArguments(name: string, rawArguments: string): RawChange[] {
  const args = parseJsonRecord(rawArguments)
  if (args === undefined) return []
  const path = firstString(args, PATH_KEYS)
  if (path === undefined) return []
  const normalized = normalizePath(path)
  const lower = name.toLowerCase()
  const directDiff = firstString(args, ['diff', 'patch', 'unifiedDiff'])
  if (directDiff !== undefined) {
    return [
      {
        path: normalized,
        change: 'modified',
        diff: truncateMiddle(directDiff, MAX_VERIFICATION_WORKSPACE_DIFF_CHARS),
      },
    ]
  }
  const newValue =
    args['content'] ??
    args['text'] ??
    args['newText'] ??
    args['new_text'] ??
    args['newString'] ??
    args['new_string'] ??
    args['new_str'] ??
    args['contents']
  const oldValue =
    args['oldText'] ?? args['old_text'] ?? args['oldString'] ?? args['old_string'] ?? args['old_str']
  const newText = asString(newValue)
  const oldText = asString(oldValue)
  if (/delete|remove|unlink/.test(lower)) {
    return [
      {
        path: normalized,
        change: 'deleted',
        ...(oldText === undefined
          ? {}
          : { diff: truncateMiddle(oldText, MAX_VERIFICATION_WORKSPACE_DIFF_CHARS) }),
      },
    ]
  }
  if (oldText !== undefined && newText !== undefined) {
    const made = diffFromTexts(normalized, oldText, newText, MAX_VERIFICATION_WORKSPACE_DIFF_CHARS)
    return [
      {
        path: normalized,
        change: 'modified',
        ...(made.diff.length > 0 ? { diff: made.diff } : {}),
        ...(made.truncated ? { truncated: true } : {}),
      },
    ]
  }
  if (newText !== undefined) {
    const created = /create|new|write/.test(lower) && !/edit|replace/.test(lower)
    const made = diffFromTexts(
      normalized,
      created ? null : undefined,
      newText,
      MAX_VERIFICATION_WORKSPACE_DIFF_CHARS,
    )
    return [
      {
        path: normalized,
        change: created ? 'added' : 'unknown',
        ...(made.diff.length > 0 ? { diff: made.diff } : {}),
        ...(made.truncated ? { truncated: true } : {}),
      },
    ]
  }
  return []
}

function changesFromWorkspace(workspace: WorkspaceState | undefined, roots: readonly string[]): RawChange[] {
  if (workspace?.reliable !== true) return []
  const changes: RawChange[] = []
  for (const file of (workspace.files ?? []).slice(0, MAX_VERIFICATION_WORKSPACE_FILES)) {
    const path = canonicalChangePath(file.path, roots)
    if (path.length === 0) continue
    if (file.change === 'unchanged') continue
    changes.push({
      path,
      change: file.change ?? 'unknown',
      ...(file.digest === undefined ? {} : { digest: file.digest }),
    })
  }
  return changes
}

function mergeFinalChanges(
  workspaceChanges: readonly RawChange[],
  callChanges: readonly { seq: number; changes: readonly RawChange[] }[],
  maxChanges: number,
): { changes: EvidenceFileChange[]; truncated: boolean } {
  interface Entry {
    path: string
    change: EvidenceFileChange['change']
    diff?: string
    digest?: string
    truncated?: boolean
    lastSeq: number
  }
  const entries = new Map<string, Entry>()
  for (const raw of workspaceChanges) {
    entries.set(raw.path, {
      path: raw.path,
      change: raw.change,
      ...(raw.diff === undefined ? {} : { diff: raw.diff }),
      ...(raw.digest === undefined ? {} : { digest: raw.digest }),
      ...(raw.truncated === true ? { truncated: true } : {}),
      lastSeq: 0,
    })
  }
  for (const group of callChanges) {
    for (const raw of group.changes) {
      const existing = entries.get(raw.path)
      entries.set(raw.path, {
        path: raw.path,
        change:
          existing !== undefined && existing.change !== 'unknown' && raw.change === 'unknown'
            ? existing.change
            : raw.change,
        ...(raw.diff !== undefined
          ? { diff: raw.diff, ...(raw.truncated === true ? { truncated: true } : {}) }
          : existing?.diff !== undefined
            ? { diff: existing.diff, ...(existing.truncated === true ? { truncated: true } : {}) }
            : {}),
        ...(raw.digest !== undefined
          ? { digest: raw.digest }
          : existing?.digest !== undefined
            ? { digest: existing.digest }
            : {}),
        lastSeq: group.seq,
      })
    }
  }
  const sorted = [...entries.values()].sort(
    (left, right) => left.lastSeq - right.lastSeq || left.path.localeCompare(right.path),
  )
  const kept = sorted.slice(-maxChanges)
  let truncated = sorted.length > kept.length
  let diffBudget = MAX_VERIFICATION_WORKSPACE_TOTAL_CHARS
  const changes: EvidenceFileChange[] = []
  for (const entry of [...kept].reverse()) {
    const rawDiff = entry.diff ?? ''
    const allowance = Math.max(0, Math.min(MAX_VERIFICATION_WORKSPACE_DIFF_CHARS, diffBudget))
    const diff = rawDiff.length === 0 || allowance === 0 ? '' : truncateMiddle(rawDiff, allowance)
    if (diff.length > 0) diffBudget -= diff.length
    const cut = entry.truncated === true || (rawDiff.length > 0 && rawDiff.length > diff.length)
    if (cut) truncated = true
    changes.push({
      path: entry.path,
      change: entry.change,
      ...(diff.length > 0 ? { diff } : {}),
      ...(entry.digest === undefined ? {} : { digest: entry.digest }),
      ...(cut ? { truncated: true } : {}),
    })
  }
  changes.reverse()
  return { changes, truncated }
}

// ---------------------------------------------------------------------------
// Unified builder
// ---------------------------------------------------------------------------

interface CallInfo {
  name: string
  rawArguments: string
}

interface RawResult {
  seq: number
  callId: string
  name: string
  rawArguments: string
  data: UnknownRecord
  text: string
  contentIncomplete: boolean
  isErrorEvent: boolean
  final: FinalToolOutcome | undefined
}

// These exact built-in tools are observations, not commands or generic code.
// Unknown tools, shells, delegation and writes remain potentially consequential.
const READ_ONLY_OBSERVATION_TOOLS = new Set([
  'read',
  'read_file',
  'read_image',
  'glob',
  'grep',
  'web_search',
  'web_fetch',
  'exa_search',
  'exa_fetch',
  'exa_answer',
  'exa_search_advanced',
  'exa_find_similar',
  'websearch',
  'search_web',
  'searchweb',
  'grep_search',
  'search_files',
  'search_code',
  'text_search',
  'ripgrep',
  'rg',
  'find_files',
  'findfiles',
  'list_dir',
  'list_files',
])

function isPotentialOperation(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    !READ_ONLY_OBSERVATION_TOOLS.has(lower) &&
    !/^(?:todo|todo_write|update_plan|plan|think|reasoning|scratchpad)(?:_|$)/.test(lower)
  )
}

function hasCompleteTextContent(content: unknown): boolean {
  if (typeof content === 'string') return true
  return (
    Array.isArray(content) &&
    content.every((item) => {
      const block = asRecord(item)
      return block?.['type'] === 'text' && typeof block['text'] === 'string'
    })
  )
}

function resultCallId(data: UnknownRecord): string | undefined {
  const message = asRecord(data['message'])
  const fromMessage = asString(message?.['toolCallId'])
  if (fromMessage !== undefined) return fromMessage
  const fromSource = asString(asRecord(message?.['source'])?.['callId'])
  if (fromSource !== undefined) return fromSource
  return asString(data['callId']) ?? asString(data['subCallId'])
}

function ptcArguments(data: UnknownRecord): string {
  const raw = data['arguments']
  if (typeof raw === 'string') return raw
  if (raw === undefined) return ''
  try {
    return JSON.stringify(raw)
  } catch {
    return ''
  }
}

function selectTaskHistory(
  events: readonly EventLike[],
  turn: number,
  forcedTurns: ReadonlySet<number>,
): {
  selected: RequirementHistoryEntry[]
  all: RequirementHistoryEntry[]
  taskTurns: number[]
  subagentContinuation: boolean
} | null {
  const slice = getTurnEvents(events, turn)
  if (slice === null) return null
  const all = collectRequirementHistory(events, forcedTurns)
  const current = all.filter((entry) => entry.turn === turn)
  if (current.length > 0) {
    if (!current.every((entry) => entry.continuation)) {
      return {
        selected: [...current].sort((left, right) => left.seq - right.seq),
        all,
        taskTurns: [...new Set([...current.map((entry) => entry.turn), turn])],
        subagentContinuation: false,
      }
    }
    const selected = [...current]
    const firstCurrentIndex = all.findIndex((entry) => entry.turn === turn)
    for (let index = firstCurrentIndex - 1; index >= 0; index -= 1) {
      const candidate = all[index]
      if (candidate === undefined) continue
      selected.push(candidate)
      if (!candidate.continuation) break
    }
    selected.sort((left, right) => left.seq - right.seq)
    return {
      selected,
      all,
      taskTurns: [...new Set([...selected.map((entry) => entry.turn), turn])],
      subagentContinuation: false,
    }
  }
  const incoming = slice.some((event) => {
    if (event.type !== 'user/message') return false
    const source = asRecord(asRecord(event.data)?.['source'])
    return isSubagentMessageSourceKind(source?.['kind'])
  })
  if (!incoming || all.length === 0) return null
  let anchorIndex = 0
  for (let index = all.length - 1; index >= 0; index -= 1) {
    const candidate = all[index]
    if (candidate !== undefined && !candidate.continuation) {
      anchorIndex = index
      break
    }
  }
  const selected = all.slice(anchorIndex)
  const firstTurn = Math.min(...selected.map((entry) => entry.turn), turn)
  const taskTurns: number[] = []
  for (let taskTurn = firstTurn; taskTurn <= turn; taskTurn += 1) taskTurns.push(taskTurn)
  return { selected, all, taskTurns, subagentContinuation: true }
}

function taskKeyFor(selected: readonly RequirementHistoryEntry[]): string {
  const anchor = selected.find((entry) => !entry.continuation) ?? (selected[0] as RequirementHistoryEntry)
  return `T${anchor.turn}:${anchor.seq}`
}

interface DraftTool {
  seq: number
  tool: string
  call: string
  ok: boolean
  change: boolean
  test: boolean
  testOutcome: TestOutcome | null
  output: string
  exitCode?: number | null
  testCounts?: EvidenceTestCounts
  errors?: readonly string[]
  changes?: readonly EvidenceFileChange[]
}

function draftIsFailure(draft: DraftTool): boolean {
  return !draft.ok || draft.testOutcome === 'failed' || (draft.exitCode !== undefined && draft.exitCode !== 0)
}

function toolEvidenceRecord(draft: DraftTool, id: string): Extract<EvidenceRecord, { kind: 'tool' }> {
  return {
    id,
    seq: draft.seq,
    kind: 'tool',
    tool: draft.tool,
    call: draft.call,
    ok: draft.ok,
    change: draft.change,
    test: draft.test,
    testOutcome: draft.testOutcome,
    output: draft.output,
    ...(draft.exitCode === undefined ? {} : { exitCode: draft.exitCode }),
    ...(draft.testCounts === undefined ? {} : { testCounts: draft.testCounts }),
    ...(draft.errors === undefined ? {} : { errors: draft.errors }),
    ...(draft.changes === undefined ? {} : { changes: draft.changes }),
  }
}

const RECOVERY_COMPACT_CHARS = 240
const RECOVERY_ERROR_COUNT = 2
const RECOVERY_ERROR_CHARS = 120

/**
 * Bounded fallback for a stage-deciding external-action record that does not
 * fit the remaining evidence budget. It keeps the identifying command,
 * outcome, exit code and structured test fields without adding any new data.
 */
function compactDraftForRecovery(draft: DraftTool): DraftTool {
  const errors = draft.errors
    ?.slice(0, RECOVERY_ERROR_COUNT)
    .map((line) => truncateMiddle(line, RECOVERY_ERROR_CHARS))
  return {
    seq: draft.seq,
    tool: draft.tool,
    call: truncateMiddle(draft.call, RECOVERY_COMPACT_CHARS),
    ok: draft.ok,
    change: draft.change,
    test: draft.test,
    testOutcome: draft.testOutcome,
    output: truncateMiddle(draft.output, RECOVERY_COMPACT_CHARS),
    ...(draft.exitCode === undefined ? {} : { exitCode: draft.exitCode }),
    ...(draft.testCounts === undefined ? {} : { testCounts: draft.testCounts }),
    ...(errors === undefined || errors.length === 0 ? {} : { errors }),
  }
}

function draftToolFromResult(raw: RawResult, outcome: FinalToolOutcome | undefined): DraftTool {
  const strict = classifyStrict(raw.name, raw.rawArguments)
  const message = asRecord(raw.data['message'])
  const isErrorEvent =
    message?.['isError'] === true || raw.data['isError'] === true || raw.data['error'] !== undefined
  const ok = outcome !== undefined ? !outcome.isError : !isErrorEvent
  const exitCode = parseExitCode(raw.text, outcome)
  const counts = strict.isTest ? parseTestCounts(raw.text) : undefined
  const lines = cleanOutputLines(raw.text)
  const exitFailure = exitCode !== undefined && exitCode !== 0
  const errors = extractErrorLines(lines, !ok || exitFailure || (counts?.failed ?? 0) > 0, raw.data)
  let output = strict.isTest
    ? summarizeTestOutput(exitCode, counts, errors, lines)
    : summarizeCommandOutput(exitCode, errors, lines, ok && !exitFailure)
  if (!ok && raw.data['error'] !== undefined && !output.includes('[error ')) {
    const meta = errorMetadata(raw.data)
    if (meta.length > 0) output = `${output}\n${meta}`
  }
  const testOutcome = strict.isTest ? inferTestOutcome(ok, exitCode, counts, raw.text) : null
  const meta = raw.data['meta']
  const metaChanges = strict.isChange ? collectMetaChanges(meta) : []
  const argChanges = strict.isChange ? changesFromArguments(raw.name, raw.rawArguments) : []
  const rawChanges = [...metaChanges, ...argChanges].slice(0, 16)
  const callChanges: EvidenceFileChange[] = rawChanges.map((change) => ({
    path: truncateMiddle(cleanText(redactSecrets(change.path)), 500),
    change: change.change,
    ...(change.diff === undefined
      ? {}
      : { diff: truncateMiddle(cleanText(redactSecrets(change.diff)), 800) }),
    ...(change.digest === undefined ? {} : { digest: change.digest }),
    ...(change.truncated === true ? { truncated: true } : {}),
  }))
  const draft: DraftTool = {
    seq: raw.seq,
    tool: raw.name,
    call: truncateMiddle(cleanText(redactSecrets(strict.call)), MAX_VERIFICATION_CALL_CHARS),
    ok,
    change: ok && strict.isChange,
    test: strict.isTest,
    testOutcome,
    output,
    ...(exitCode === undefined ? {} : { exitCode }),
    ...(counts === undefined ? {} : { testCounts: counts }),
    ...(errors.length === 0 ? {} : { errors }),
    ...(callChanges.length === 0 ? {} : { changes: callChanges }),
  }
  return draft
}

function isExcludedToolName(name: string): boolean {
  const lower = name.toLowerCase()
  if (lower === 'fortisloop_action_review' || lower === 'verify_task') return true
  if (lower === 'ask_user_question' || lower === 'ask_user') return true
  if (
    /^(?:subagent|spawn_subagent|subagent_spawn|delegate|delegate_task|send_message|agent_message|task|call_subagent|subagent_call|workflow)$/.test(
      lower,
    )
  ) {
    return true
  }
  return /^(?:todo|todo_write|update_plan|plan|think|reasoning|scratchpad)(?:_|$)/.test(lower)
}

const READ_ONLY_TOOL_NAME =
  /^(?:read|read_file|read_text|readfile|view|view_file|cat|ls|list_dir|list_files|listdir|glob|grep|search|search_files|search_web|web_search|webfetch|web_fetch|fetch|open|query|stat|show|inspect|get_file|find_files)(?:_|$|\b)/i

function isTrivialMentionOnlyCommand(rawArguments: string): boolean {
  const command = commandFromArguments(rawArguments)
  if (command === undefined) return false
  const invocations = analyzeShellCommand(command)
  if (invocations.length === 0) return false
  return invocations.every((item) => MENTION_PROGRAM.has(item.program))
}

function resultMayBeEvidence(raw: RawResult, strict: StrictClassification, excluded: boolean): boolean {
  if (excluded) return false
  const message = asRecord(raw.data['message'])
  const isErrorEvent =
    message?.['isError'] === true || raw.data['isError'] === true || raw.data['error'] !== undefined
  const ok = raw.final !== undefined ? !raw.final.isError : !isErrorEvent
  if (!ok) return true // decisive failures and counterexamples stay.
  if (strict.isTest || strict.isChange) return true
  if (detectActualActions(raw.name, raw.rawArguments).matches.length > 0) return true
  const lower = raw.name.toLowerCase()
  if (READ_ONLY_TOOL_NAME.test(lower) && !SHELL_TOOL_NAME.test(lower)) return false
  if (isTrivialMentionOnlyCommand(raw.rawArguments)) return false
  if (raw.name.toLowerCase() === 'run_code') return false
  return true
}

interface ControlFilter {
  explicit: Set<string>
  roots: Set<string>
}

const VERIFICATION_CONTROL_TOOLS = new Set(['verify_task', 'fortisloop_action_review'])

/**
 * Identify events created by the verification request itself: the native or
 * PTC verify_task/action_review calls, their nested verifier work, the outer
 * run_code wrapper that only hosts a verification call, and subagent catalog
 * bookkeeping. None of these may advance the stable work boundary or count as
 * task execution evidence.
 */
function verificationControlFilter(events: readonly EventLike[]): ControlFilter {
  const explicit = new Set<string>()
  const roots = new Set<string>()
  for (let pass = 0; pass < 6; pass += 1) {
    let changed = false
    for (const event of events) {
      const data = asRecord(event.data)
      if (data === undefined) continue
      if (event.type === 'tool/call') {
        const name = asString(data['name'])
        const callId = asString(data['callId'])
        if (
          name !== undefined &&
          callId !== undefined &&
          VERIFICATION_CONTROL_TOOLS.has(name.toLowerCase())
        ) {
          if (!explicit.has(callId)) {
            explicit.add(callId)
            changed = true
          }
        }
      } else if (event.type.startsWith('tool/ptc-dispatch')) {
        const name = asString(data['name'])?.toLowerCase()
        const sub = asString(data['subCallId'])
        const root = asString(data['rootCallId'])
        const parent = asString(data['parentCallId'])
        if (sub !== undefined && name !== undefined && VERIFICATION_CONTROL_TOOLS.has(name)) {
          if (!explicit.has(sub)) {
            explicit.add(sub)
            changed = true
          }
          if (root !== undefined && !roots.has(root)) {
            roots.add(root)
            changed = true
          }
        }
        if (
          sub !== undefined &&
          !explicit.has(sub) &&
          ((parent !== undefined && explicit.has(parent)) || (root !== undefined && explicit.has(root)))
        ) {
          explicit.add(sub)
          changed = true
        }
      }
    }
    if (!changed) break
  }
  return { explicit, roots }
}

function isVerificationControlEvent(event: EventLike, filter: ControlFilter): boolean {
  if (/^(?:subagent\/|fortisloop)/i.test(event.type)) return true
  const data = asRecord(event.data)
  if (data === undefined) return false
  if (event.type === 'tool/call' || event.type === 'tool/result') {
    if (
      event.type === 'tool/call' &&
      VERIFICATION_CONTROL_TOOLS.has((asString(data['name']) ?? '').toLowerCase())
    ) {
      return true
    }
    const callId =
      asString(data['callId']) ?? resultCallId(data) ?? asString(asRecord(data['message'])?.['toolCallId'])
    return callId !== undefined && (filter.explicit.has(callId) || filter.roots.has(callId))
  }
  if (event.type.startsWith('tool/ptc-dispatch')) {
    const sub = asString(data['subCallId'])
    const root = asString(data['rootCallId'])
    const parent = asString(data['parentCallId'])
    return (
      asString(data['name'])?.toLowerCase() === 'verify_task' ||
      asString(data['name'])?.toLowerCase() === 'fortisloop_action_review' ||
      (sub !== undefined && filter.explicit.has(sub)) ||
      (root !== undefined && filter.explicit.has(root)) ||
      (parent !== undefined && filter.explicit.has(parent))
    )
  }
  return false
}

export interface VerificationTaskTurns {
  taskKey: string
  turns: number[]
  subagentContinuation: boolean
}

export interface VerificationTaskEvents extends VerificationTaskTurns {
  events: EventLike[]
  requirements: RequirementRecord[]
  requirementIds: string[]
}

export interface VerificationTaskSelectionOptions {
  forceContinuation?: boolean
  continuationTurns?: readonly number[]
}

function forcedTurnSet(turn: number, options: VerificationTaskSelectionOptions): Set<number> {
  const forced = new Set<number>(options.continuationTurns ?? [])
  if (options.forceContinuation === true) forced.add(turn)
  return forced
}

/**
 * Pure helper for adapters that need the current task's turns without
 * reimplementing the requirement-chain selection. Control events never alter
 * the result, and earlier unrelated tasks are not included.
 */
export function selectVerificationTaskTurns(
  events: readonly EventLike[],
  turn: number,
  options: VerificationTaskSelectionOptions = {},
): VerificationTaskTurns | null {
  const history = selectTaskHistory(events, turn, forcedTurnSet(turn, options))
  if (history === null || history.selected.length === 0) return null
  return {
    taskKey: taskKeyFor(history.selected),
    turns: [...new Set([...history.taskTurns, turn])].sort((left, right) => left - right),
    subagentContinuation: history.subagentContinuation,
  }
}

/**
 * Current task's durable events with verification-control records removed.
 * Adapter path collection can inspect only these events, avoiding file reads
 * for unrelated earlier tasks and for the verifier's own calls.
 */
export function selectVerificationTaskEvents(
  events: readonly EventLike[],
  turn: number,
  options: VerificationTaskSelectionOptions = {},
): VerificationTaskEvents | null {
  const history = selectTaskHistory(events, turn, forcedTurnSet(turn, options))
  if (history === null || history.selected.length === 0) return null
  const control = verificationControlFilter(events)
  const turns = [...new Set([...history.taskTurns, turn])].sort((left, right) => left - right)
  const scopedEvents = turns
    .flatMap((taskTurn) => getTurnEvents(events, taskTurn) ?? [])
    .filter((event) => !isVerificationControlEvent(event, control))
  const requirements = history.selected.map((entry) => entry.record)
  return {
    taskKey: taskKeyFor(history.selected),
    turns,
    subagentContinuation: history.subagentContinuation,
    events: scopedEvents,
    requirements,
    requirementIds: requirements.map((record) => record.id as string),
  }
}

/**
 * Build the unified evidence snapshot for either entry point. Returns null when
 * the current turn has no real user requirement chain to anchor a review to.
 */
export function buildVerificationSnapshot(input: VerificationSnapshotInput): EvidenceSnapshot | null {
  const { events, turn } = input
  if (getTurnEvents(events, turn) === null) return null
  const forcedTurns = new Set<number>(input.continuationTurns ?? [])
  if (input.forceContinuation === true) forcedTurns.add(turn)
  const history = selectTaskHistory(events, turn, forcedTurns)
  if (history === null || history.selected.length === 0) return null
  const { selected, taskTurns } = history
  const taskSlice = [...new Set([...taskTurns, turn])]
    .sort((left, right) => left - right)
    .flatMap((taskTurn) => getTurnEvents(events, taskTurn) ?? [])
  const rawRequirements = selected.map((entry) => entry.record)
  const rawTexts = rawRequirements.map((record) => record.text)
  const fittedTexts = fitRequirementTexts(rawTexts)
  const requirements: RequirementRecord[] = rawRequirements.map((record, index) => ({
    id: record.id as string,
    text: fittedTexts[index] as string,
    ...(record.context === undefined
      ? {}
      : {
          context: truncateMiddle(redactSecrets(record.context), MAX_VERIFICATION_REQUIREMENT_CONTEXT_CHARS),
        }),
    turn: record.turn as number,
    seq: record.seq as number,
    source: record.source as RequirementSource,
  }))
  const requirementIds = requirements.map((record) => record.id as string)
  const requirementTruncated =
    rawTexts.some((rawText, index) => {
      const fitted = fittedTexts[index] as string
      const cleaned = cleanText(redactSecrets(rawText))
      // Any difference (neutral omission marker, proportional truncation or
      // middle cut) means the displayed requirement is not the complete source.
      return cleaned !== fitted
    }) ||
    rawRequirements.some(
      (record) =>
        record.context !== undefined &&
        cleanText(redactSecrets(record.context)).length > MAX_VERIFICATION_REQUIREMENT_CONTEXT_CHARS,
    )
  const taskKey = taskKeyFor(selected)
  const requiresTests = detectTestRequirement(rawTexts)
  const language: Language = detectLanguage(rawTexts)
  const requiredIrreversible = detectIrreversibleRequirement(rawTexts)
  const previousFindings = normalizePreviousFindings(input.previousFindings ?? input.unresolvedFindings)

  // Collect call definitions and results, including PTC child dispatches.
  const calls = new Map<string, CallInfo>()
  const ptcStarts = new Map<string, CallInfo>()
  const ptcRoots = new Set<string>()
  for (const event of taskSlice) {
    const data = asRecord(event.data)
    if (data === undefined) continue
    if (event.type === 'tool/call') {
      const callId = asString(data['callId'])
      const name = asString(data['name'])
      if (callId !== undefined && name !== undefined) {
        calls.set(callId, { name, rawArguments: asString(data['arguments']) ?? '' })
      }
    } else if (event.type === 'assistant/message') {
      for (const block of asArray(asRecord(data['message'])?.['content'])) {
        const record = asRecord(block)
        if (record?.['type'] !== 'tool-call') continue
        const id = asString(record['id'])
        const name = asString(record['name'])
        if (id !== undefined && name !== undefined && !calls.has(id)) {
          calls.set(id, { name, rawArguments: asString(record['arguments']) ?? '' })
        }
      }
    } else if (event.type === 'tool/ptc-dispatch-start') {
      const subCallId = asString(data['subCallId'])
      const name = asString(data['name'])
      const root = asString(data['rootCallId'])
      if (subCallId !== undefined && name !== undefined) {
        ptcStarts.set(subCallId, { name, rawArguments: ptcArguments(data) })
      }
      if (root !== undefined) ptcRoots.add(root)
    } else if (event.type === 'tool/ptc-dispatch') {
      const subCallId = asString(data['subCallId'])
      const name = asString(data['name'])
      const root = asString(data['rootCallId'])
      if (subCallId !== undefined && name !== undefined && !ptcStarts.has(subCallId)) {
        ptcStarts.set(subCallId, { name, rawArguments: ptcArguments(data) })
      }
      if (root !== undefined) ptcRoots.add(root)
    }
  }
  const ptcCallRoots = new Map<string, string>()
  for (const event of taskSlice) {
    if (event.type !== 'tool/ptc-dispatch' && event.type !== 'tool/ptc-dispatch-start') continue
    const data = asRecord(event.data)
    const subCallId = asString(data?.['subCallId'])
    const root = asString(data?.['rootCallId'])
    if (subCallId !== undefined && root !== undefined) ptcCallRoots.set(subCallId, root)
  }

  const rawResults: RawResult[] = []
  const controlFilter = verificationControlFilter(taskSlice)
  let operationHistoryIncomplete = false
  for (const event of taskSlice) {
    if (!Number.isFinite(event.seq)) continue
    if (isVerificationControlEvent(event, controlFilter)) continue
    const data = asRecord(event.data)
    if (data === undefined) continue
    if (event.type === 'tool/result') {
      const callId = resultCallId(data)
      if (callId === undefined) {
        operationHistoryIncomplete = true
        continue
      }
      if (ptcRoots.has(callId)) continue // the outer run_code result duplicates child dispatches
      const call = calls.get(callId)
      const message = asRecord(data['message'])
      const text = readContent(message?.['content'])
      rawResults.push({
        seq: event.seq,
        callId,
        name: call?.name ?? 'unknown',
        rawArguments: call?.rawArguments ?? '',
        data,
        text,
        contentIncomplete: !hasCompleteTextContent(message?.['content']),
        isErrorEvent: message?.['isError'] === true || data['error'] !== undefined,
        final: input.finalOutcomes?.get(callId),
      })
    } else if (event.type === 'tool/ptc-dispatch') {
      const subCallId = asString(data['subCallId'])
      if (subCallId === undefined) {
        operationHistoryIncomplete = true
        continue
      }
      const start = ptcStarts.get(subCallId)
      const name = asString(data['name']) ?? start?.name
      if (name === undefined) {
        operationHistoryIncomplete = true
        continue
      }
      const rawArguments = ptcArguments(data).length > 0 ? ptcArguments(data) : (start?.rawArguments ?? '')
      const text = readContent(data['content'])
      rawResults.push({
        seq: event.seq,
        callId: subCallId,
        name,
        rawArguments,
        data,
        text,
        contentIncomplete: !hasCompleteTextContent(data['content']),
        isErrorEvent: data['isError'] === true || data['error'] !== undefined,
        final: input.finalOutcomes?.get(subCallId),
      })
    }
  }
  rawResults.sort((left, right) => left.seq - right.seq)
  const settledCalls = new Set(rawResults.map((raw) => raw.callId))
  for (const [id, call] of [...calls, ...ptcStarts]) {
    if (controlFilter.explicit.has(id) || controlFilter.roots.has(id) || ptcRoots.has(id)) continue
    if (isPotentialOperation(call.name) && !settledCalls.has(id)) operationHistoryIncomplete = true
  }
  // Full raw objective results (before filtering, truncation or trimming)
  // participate in the freshness revision so two different full transcripts
  // that happen to expose the same truncated fragment never share a cache key.
  // Verification-control calls are excluded so verify_task's own events keep
  // the work-state revision stable across in-flight/duplicate calls.
  const rawObjectiveDigest = sha256(
    JSON.stringify(
      rawResults
        .filter((raw) =>
          resultMayBeEvidence(raw, classifyStrict(raw.name, raw.rawArguments), isExcludedToolName(raw.name)),
        )
        .map((raw) => [
          raw.seq,
          raw.callId,
          raw.name,
          raw.rawArguments,
          raw.text,
          raw.isErrorEvent,
          raw.final?.isError ?? null,
          raw.final?.exitCode ?? null,
          raw.data['meta'] ?? null,
        ]),
    ),
  )

  const parsedDrafts: DraftTool[] = []
  for (const raw of rawResults) {
    const excluded = isExcludedToolName(raw.name)
    const strict = classifyStrict(raw.name, raw.rawArguments)
    if (!resultMayBeEvidence(raw, strict, excluded)) continue
    const outcome = raw.final ?? (raw.isErrorEvent ? { isError: true } : undefined)
    parsedDrafts.push(draftToolFromResult(raw, outcome))
  }
  const pathRoots = [input.projectRoot, input.workspace?.root].flatMap((root) =>
    root === undefined || root.length === 0 ? [] : [root],
  )
  for (const draft of parsedDrafts) {
    draft.call = stripKnownRoots(draft.call, pathRoots)
    if (draft.changes !== undefined) {
      draft.changes = draft.changes.map((change) => ({
        ...change,
        path: canonicalChangePath(change.path, pathRoots),
      }))
    }
  }

  // Stage / irreversible state uses all actual tool results, including
  // read-only inspections, but only successful external action commands count.
  const allIrreversibleAttempts: {
    seq: number
    matches: ActionMatch[]
    ok: boolean
    name: string
    output: string
  }[] = []
  for (const raw of rawResults) {
    if (isExcludedToolName(raw.name)) continue
    const matches = detectActualActions(raw.name, raw.rawArguments).matches
    if (matches.length === 0) continue
    const message = asRecord(raw.data['message'])
    const isErrorEvent =
      message?.['isError'] === true || raw.data['isError'] === true || raw.data['error'] !== undefined
    const attemptExit = parseExitCode(raw.text, raw.final)
    const ok =
      (raw.final !== undefined ? !raw.final.isError : !isErrorEvent) &&
      (attemptExit === undefined || attemptExit === 0)
    allIrreversibleAttempts.push({
      seq: raw.seq,
      matches,
      ok,
      name: raw.name,
      output: raw.text,
    })
  }
  // Successful external-action results decide the post-action stage. Keep the
  // latest success for every actual or required action kind so different
  // action kinds cannot crowd each other out. Attempts are already in seq order,
  // so overwriting each kind's entry retains the latest success.
  const latestSuccessByKind = new Map<IrreversibleKind, number>()
  const latestRequiredByKind = new Map<IrreversibleKind, number>()
  for (const attempt of allIrreversibleAttempts) {
    if (!attempt.ok) continue
    for (const kind of pushKinds(attempt.matches)) {
      latestSuccessByKind.set(kind, attempt.seq)
    }
    for (const requiredKind of requiredIrreversible) {
      if (!requiredActionExecuted([requiredKind], attempt.matches, true)) continue
      latestRequiredByKind.set(requiredKind, attempt.seq)
    }
  }
  const stageCriticalActionSeqs = new Set<number>(latestRequiredByKind.values())
  const protectedActionSeqs = new Set<number>([...stageCriticalActionSeqs, ...latestSuccessByKind.values()])
  const executedActual = allIrreversibleAttempts.filter((attempt) => attempt.ok)
  const executedKinds = orderedKinds(
    executedActual.flatMap((attempt) => attempt.matches.flatMap((match) => match.kinds)),
  )
  // A category match cannot prove that a particular requested target or
  // candidate was executed. Leave correspondence to the verifier, which sees
  // the actual observations below; a successful unrelated push is not enough.
  const executed = false
  const irreversibleRequired = requiredIrreversible.length > 0
  const stage: VerificationStage =
    input.trigger !== 'completion' && input.pendingAction !== undefined ? 'pre-action' : 'completion'
  let irreversible: IrreversibleState | undefined
  if (irreversibleRequired || allIrreversibleAttempts.length > 0) {
    const summaryParts: string[] = []
    if (irreversibleRequired) {
      summaryParts.push(`Requirement asks for: ${requiredIrreversible.join(', ')}.`)
      if (executed) {
        const actual = executedActual.flatMap((attempt) => attempt.matches.flatMap((match) => match.kinds))
        summaryParts.push(`Observed successful external action evidence: ${orderedKinds(actual).join(', ')}.`)
        if (executedActual.some((attempt) => attempt.matches.some((match) => match.tagPush))) {
          summaryParts.push(
            'A successful tag push proves only the push; it does not prove CI or Release completion.',
          )
        }
      } else if (allIrreversibleAttempts.some((attempt) => !attempt.ok)) {
        summaryParts.push(
          'No successful execution of the requested operation was observed; a failed attempt is retained as evidence.',
        )
      } else {
        summaryParts.push(
          'Correspondence between the requested operation and observed calls is not established; inspect the actual evidence.',
        )
      }
    } else {
      summaryParts.push('Irreversible external actions were observed although the user did not request one.')
    }
    irreversible = {
      required: irreversibleRequired,
      executed,
      kinds: requiredIrreversible,
      ...(executedKinds.length === 0 ? {} : { executedKinds }),
      evidenceSeqs: [...new Set(allIrreversibleAttempts.map((attempt) => attempt.seq))].sort((a, b) => a - b),
      summary: summaryParts.join(' '),
    }
  }

  // Build drafts and invalidate tests made stale by a later successful change.
  let drafts: DraftTool[] = parsedDrafts
  const latestChangeSeq = drafts
    .filter((draft) => draft.change)
    .reduce((latest, draft) => Math.max(latest, draft.seq), Number.NEGATIVE_INFINITY)
  if (Number.isFinite(latestChangeSeq)) {
    drafts = drafts.filter((draft) => !(draft.test && draft.seq <= latestChangeSeq))
  }

  // Deterministic duplicate handling: keep the latest success for a repeated
  // call, retain each distinct failure signature (up to four per call), and
  // drop earlier successes if a later identical call failed.
  const groupOrder: string[] = []
  const groups = new Map<string, DraftTool[]>()
  for (const draft of drafts) {
    const key = `${draft.tool}\0${draft.call}`
    const group = groups.get(key)
    if (group === undefined) {
      groups.set(key, [draft])
      groupOrder.push(key)
    } else {
      group.push(draft)
    }
  }
  const deduped: DraftTool[] = []
  for (const key of groupOrder) {
    const group = groups.get(key) as DraftTool[]
    if (group.length === 1) {
      deduped.push(group[0] as DraftTool)
      continue
    }
    const failures = group.filter(draftIsFailure)
    const successes = group.filter((draft) => !draftIsFailure(draft))
    const failureSignatures = new Map<string, DraftTool>()
    for (const failure of failures) {
      const signature = sha256(
        JSON.stringify([failure.exitCode ?? null, failure.testOutcome, failure.output, failure.errors ?? []]),
      )
      if (!failureSignatures.has(signature)) failureSignatures.set(signature, failure)
    }
    const uniqueFailures = [...failureSignatures.values()]
    const retainedFailures =
      uniqueFailures.length <= 4 ? uniqueFailures : [uniqueFailures[0], ...uniqueFailures.slice(-3)]
    for (const failure of retainedFailures) deduped.push(failure as DraftTool)
    const latestSuccess = successes.at(-1)
    const latestFailureSeq = failures.at(-1)?.seq ?? Number.NEGATIVE_INFINITY
    if (
      latestSuccess !== undefined &&
      (latestSuccess.seq > latestFailureSeq || protectedActionSeqs.has(latestSuccess.seq))
    ) {
      deduped.push(latestSuccess)
    }
  }
  // Older successful change calls wholly superseded by later changes of the
  // same paths are covered by the final path-keyed workspace state/diffs.
  const coveredPaths = new Set<string>()
  const keepChange = new Set<number>()
  for (let index = deduped.length - 1; index >= 0; index -= 1) {
    const draft = deduped[index] as DraftTool
    if (!draft.change) continue
    const paths = (draft.changes ?? []).map((change) => change.path)
    if (paths.length === 0) {
      keepChange.add(draft.seq)
      continue
    }
    const addsNew = paths.some((path) => !coveredPaths.has(path))
    if (addsNew) keepChange.add(draft.seq)
    for (const path of paths) coveredPaths.add(path)
  }
  drafts = deduped.filter(
    (draft) =>
      !draft.change || keepChange.has(draft.seq) || draft.ok === false || protectedActionSeqs.has(draft.seq),
  )
  drafts.sort((left, right) => left.seq - right.seq)

  // Merge workspace observations with actual mutating calls.
  const workspaceAvailable = input.workspace?.reliable === true
  const callChangeGroups = drafts
    .filter((draft) => draft.change)
    .flatMap((draft) =>
      (draft.changes ?? []).map((change) => ({
        seq: draft.seq,
        change,
      })),
    )
    .reduce<{ seq: number; changes: RawChange[] }[]>((groups, item) => {
      const last = groups.at(-1)
      if (last !== undefined && last.seq === item.seq) last.changes.push(item.change)
      else groups.push({ seq: item.seq, changes: [item.change] })
      return groups
    }, [])
  const { changes: workspaceChanges, truncated: workspaceTruncated } = mergeFinalChanges(
    changesFromWorkspace(workspaceAvailable ? input.workspace : undefined, pathRoots),
    callChangeGroups,
    MAX_VERIFICATION_WORKSPACE_CHANGES,
  )

  // Artifacts are read only for paths touched by successful changes.
  const artifacts: FileArtifact[] = []
  const fullArtifactHashes: string[] = []
  if (input.readArtifact !== undefined) {
    const seen = new Set<string>()
    for (const draft of [...drafts].reverse()) {
      if (artifacts.length >= MAX_VERIFICATION_FILE_ARTIFACTS) break
      if (!draft.change) continue
      for (const change of draft.changes ?? []) {
        if (artifacts.length >= MAX_VERIFICATION_FILE_ARTIFACTS) break
        if (seen.has(change.path)) continue
        seen.add(change.path)
        let source: ArtifactContent | undefined
        try {
          source = input.readArtifact(change.path)
        } catch {
          source = undefined
        }
        if (source === undefined) continue
        const redacted = redactSecrets(source.content)
        fullArtifactHashes.push(sha256(redacted))
        const truncated = source.truncated === true || redacted.length > MAX_VERIFICATION_FILE_ARTIFACT_CHARS
        artifacts.push({
          path: truncateMiddle(redactSecrets(change.path), 500),
          content: truncateMiddle(redacted, MAX_VERIFICATION_FILE_ARTIFACT_CHARS),
          ...(truncated ? { truncated: true } : {}),
        })
      }
    }
  }

  // Keep the actual main-Agent answer text in order, regardless of task kind.
  const deliverable = extractMainAnswers(taskSlice)

  // Reserve compact stage-critical actions and latest test/change/failure/last
  // before upgrading any to full size. Preserve the latest change for the gate.
  const latestTest = drafts.findLast((draft) => draft.test)
  const latestChange = drafts.findLast((draft) => draft.change)
  const latestFailure = drafts.findLast(draftIsFailure)
  const requiredIndices = new Set<number>()
  for (let index = 0; index < drafts.length; index += 1) {
    if (stageCriticalActionSeqs.has((drafts[index] as DraftTool).seq)) requiredIndices.add(index)
  }
  for (const draft of [latestTest, latestChange, latestFailure]) {
    if (draft !== undefined) requiredIndices.add(drafts.lastIndexOf(draft))
  }
  if (drafts.length > 0) requiredIndices.add(drafts.length - 1)
  const evidenceBudget = MAX_VERIFICATION_EVIDENCE_CHARS - 1_024
  const priorityOrder: number[] = []
  const ordered = new Set<number>()
  const addOrder = (predicate: (draft: DraftTool) => boolean): void => {
    for (let index = drafts.length - 1; index >= 0; index -= 1) {
      const draft = drafts[index] as DraftTool
      if (ordered.has(index) || !predicate(draft)) continue
      ordered.add(index)
      priorityOrder.push(index)
    }
  }
  addOrder((draft) => protectedActionSeqs.has(draft.seq))
  addOrder(draftIsFailure)
  addOrder((draft) => draft.test)
  addOrder((draft) => draft.change)
  addOrder(() => true)
  const keptIndices = new Set<number>()
  const compactedDrafts = new Map<number, DraftTool>()
  const compactCosts = new Map<number, number>()
  let evidenceBytes = 0
  for (const index of requiredIndices) {
    const draft = drafts[index] as DraftTool
    const recovered = compactDraftForRecovery(draft)
    const cost = JSON.stringify(toolEvidenceRecord(recovered, 'E000')).length + 1
    if (keptIndices.size >= MAX_VERIFICATION_EVIDENCE_RECORDS || evidenceBytes + cost > evidenceBudget) {
      throw new Error('verification snapshot: required evidence exceeds budget')
    }
    keptIndices.add(index)
    compactedDrafts.set(index, recovered)
    compactCosts.set(index, cost)
    evidenceBytes += cost
  }
  for (const index of requiredIndices) {
    const draft = drafts[index] as DraftTool
    const extra =
      JSON.stringify(toolEvidenceRecord(draft, 'E000')).length + 1 - (compactCosts.get(index) as number)
    if (evidenceBytes + extra <= evidenceBudget) {
      compactedDrafts.delete(index)
      evidenceBytes += extra
    }
  }
  for (const index of priorityOrder) {
    if (keptIndices.has(index)) continue
    if (keptIndices.size >= MAX_VERIFICATION_EVIDENCE_RECORDS) break
    const draft = drafts[index] as DraftTool
    const cost = JSON.stringify(toolEvidenceRecord(draft, 'E000')).length + 1
    if (evidenceBytes + cost <= evidenceBudget) {
      keptIndices.add(index)
      evidenceBytes += cost
    }
  }
  const evidenceTruncated = keptIndices.size < drafts.length || compactedDrafts.size > 0
  drafts = drafts.flatMap((draft, index) => {
    if (!keptIndices.has(index)) return []
    return [compactedDrafts.get(index) ?? draft]
  })
  const evidence: EvidenceRecord[] = drafts.map((draft, index) => toolEvidenceRecord(draft, `E${index + 1}`))
  const gate = computeTestGate(evidence, requiresTests)

  // Reserve history for all potentially consequential calls before adding
  // ordinary reads. Names/arguments, not command keywords, define coverage;
  // these are observations, never proof of the intended downstream effect.
  const observationResults = rawResults
  const consequential = observationResults.filter((raw) => isPotentialOperation(raw.name))
  const readOnly = observationResults.filter((raw) => !isPotentialOperation(raw.name))
  const toObservation = (raw: RawResult) => {
    const exitCode = parseExitCode(raw.text, raw.final)
    const callId = safeExcerpt(raw.callId, 200)
    const tool = safeExcerpt(raw.name, 200)
    const observedInput = safeExcerpt(raw.rawArguments, 1200)
    const output = safeExcerpt(raw.text, 1200)
    const incompleteIdentity =
      callId.length === 0 ||
      tool.length === 0 ||
      observedInput.length === 0 ||
      callId !== cleanText(raw.callId) ||
      tool !== cleanText(raw.name) ||
      observedInput !== cleanText(raw.rawArguments)
    if (isPotentialOperation(raw.name) && incompleteIdentity) operationHistoryIncomplete = true
    return {
      seq: raw.seq,
      callId,
      tool,
      input: observedInput,
      output,
      ok: !(raw.final?.isError ?? raw.isErrorEvent) && (exitCode === undefined || exitCode === 0),
      ...(incompleteIdentity || raw.contentIncomplete || output !== cleanText(raw.text)
        ? { truncated: true }
        : {}),
    }
  }
  type Observation = ReturnType<typeof toObservation>
  const consequentialEntries: { observation: Observation; raw: RawResult }[] = []
  for (const raw of consequential) {
    if (consequentialEntries.length >= 96) {
      operationHistoryIncomplete = true
      continue
    }
    consequentialEntries.push({ observation: toObservation(raw), raw })
  }
  const compactObservation = (entry: { observation: Observation; raw: RawResult }): Observation => {
    const output = safeExcerpt(entry.raw.text, 80)
    return output === entry.observation.output
      ? entry.observation
      : { ...entry.observation, output, truncated: true }
  }
  const measure = (observation: Observation): number => JSON.stringify(observation).length + 1
  const observationLimit = 48_000
  // Compact output across the retained inventory before dropping a record.
  // Otherwise early verbose output can falsely imply that later complete calls
  // (including ordinary tests) cannot be represented within the same budget.
  let retainedConsequential = consequentialEntries.map((entry) => entry.observation)
  const fullBytes = retainedConsequential.reduce((total, observation) => total + measure(observation), 0)
  let remainingObservationBudget = observationLimit - fullBytes
  if (remainingObservationBudget < 0) {
    retainedConsequential = consequentialEntries.map(compactObservation)
    remainingObservationBudget =
      observationLimit - retainedConsequential.reduce((total, observation) => total + measure(observation), 0)
  }
  const operationObservations: Observation[] = []
  if (remainingObservationBudget >= 0) {
    operationObservations.push(...retainedConsequential)
  } else {
    for (const observation of retainedConsequential) {
      const size = measure(observation)
      if (remainingObservationBudget < size) {
        operationHistoryIncomplete = true
        continue
      }
      operationObservations.push(observation)
      remainingObservationBudget -= size
    }
  }
  let observationBytes = operationObservations.reduce((total, observation) => total + measure(observation), 0)
  for (const raw of readOnly.slice(-24)) {
    const observation = toObservation(raw)
    const size = JSON.stringify(observation).length + 1
    if (observationBytes + size > observationLimit) continue
    operationObservations.push(observation)
    observationBytes += size
  }
  operationObservations.sort((a, b) => a.seq - b.seq)
  const candidateSource =
    input.candidateObservation === undefined ? undefined : safeExcerpt(input.candidateObservation.source, 200)
  const candidateContent =
    input.candidateObservation === undefined
      ? undefined
      : safeExcerpt(input.candidateObservation.content, 4000)
  const candidateIdentity =
    input.candidateObservation?.stableIdentity === undefined
      ? undefined
      : safeExcerpt(input.candidateObservation.stableIdentity, 256)
  const candidateObservation =
    input.candidateObservation === undefined
      ? undefined
      : {
          source: candidateSource as string,
          content: candidateContent as string,
          ...(candidateIdentity === undefined ? {} : { stableIdentity: candidateIdentity }),
          reliable:
            input.candidateObservation.reliable &&
            candidateSource === cleanText(input.candidateObservation.source) &&
            candidateContent === cleanText(input.candidateObservation.content) &&
            (input.candidateObservation.stableIdentity === undefined ||
              candidateIdentity === cleanText(input.candidateObservation.stableIdentity)),
        }
  const operationKey = input.pendingAction === undefined ? undefined : sha256(input.pendingAction.description)
  const pendingDescription =
    input.pendingAction === undefined ? undefined : safeExcerpt(input.pendingAction.description, 4000)

  // Prior PASS reuse and recheck groups.
  const evidenceRevision = sha256(
    JSON.stringify({
      evidence: evidence.map((record) => ({ ...record, id: undefined })),
      workspaceChanges,
      artifacts,
      rawObjectiveDigest,
      operationHistoryIncomplete,
      observations: observationResults.map((raw) => [
        raw.seq,
        raw.callId,
        raw.name,
        raw.rawArguments,
        raw.text,
        raw.isErrorEvent,
        raw.final ?? null,
      ]),
      candidateObservation: input.candidateObservation ?? null,
      operationKey: operationKey ?? null,
      fullArtifactHashes,
      deliverable: deliverable ?? null,
    }),
  )
  const requirementRevision = sha256(
    JSON.stringify(
      rawRequirements.map((record) => [
        record.id,
        cleanText(redactSecrets(record.text)),
        record.context === undefined ? '' : cleanText(redactSecrets(record.context)),
        record.source,
      ]),
    ),
  )
  // Stable work boundary: effective requirements and actual tool observations
  // advance it. Verification controls and raw step/turn metadata never do.
  // Include observations not selected as conventional evidence so an unknown
  // third-party operation can be referenced without a command allowlist.
  const boundarySeq = Math.max(
    -1,
    ...requirements.map((record) => record.seq as number),
    ...evidence.map((record) => record.seq),
    ...observationResults.map((record) => record.seq),
  )
  const workspaceReliable =
    workspaceAvailable &&
    typeof input.workspace?.fingerprint === 'string' &&
    input.workspace.fingerprint.length > 0
  const workspaceDigest = workspaceReliable ? input.workspace?.fingerprint : undefined
  const previousPass = input.previousPass
  const sameIdentity =
    previousPass !== undefined &&
    previousPass.scope.taskKey === taskKey &&
    previousPass.scope.stage === stage &&
    previousPass.scope.operationKey === operationKey &&
    previousPass.fingerprint.verifierKey === input.verifierKey &&
    input.sessionId !== undefined &&
    input.projectRoot !== undefined &&
    previousPass.fingerprint.sessionId === input.sessionId &&
    previousPass.fingerprint.projectRoot === input.projectRoot
  const sameWindow =
    previousPass !== undefined &&
    previousPass.fingerprint.evidenceRevision === evidenceRevision &&
    previousPass.fingerprint.boundarySeq === boundarySeq
  const canReuseBaseline = !input.forceFull && sameIdentity && (workspaceReliable || sameWindow)
  const mode: VerificationMode = canReuseBaseline ? 'incremental' : 'full'
  const sinceSeq =
    mode === 'incremental' && previousPass !== undefined ? previousPass.scope.boundarySeq : null
  const unresolvedIds = [...new Set((input.unresolved ?? []).filter((id) => requirementIds.includes(id)))]
  const addedIds =
    mode === 'incremental' && previousPass !== undefined
      ? requirementIds.filter((id) => !previousPass.scope.requirementIds.includes(id))
      : []
  const focus: EvidenceRecheckFocus = { unresolved: unresolvedIds, added: addedIds, affected: [] }
  if (mode === 'incremental' && previousPass !== undefined) {
    const baseline = previousPass.scope.boundarySeq
    const newEvidence = evidence.filter((record) => record.seq > baseline)
    const workspaceChanged =
      workspaceReliable &&
      previousPass.fingerprint.cacheable &&
      previousPass.fingerprint.workspace !== undefined &&
      previousPass.fingerprint.workspace !== workspaceDigest
    const irreversibleAfter = [...allIrreversibleAttempts]
      .filter((attempt) => attempt.seq > baseline && attempt.ok)
      .some((attempt) => requiredActionExecuted(requiredIrreversible, attempt.matches, true))
    const evidenceChanged = previousPass.fingerprint.evidenceRevision !== evidenceRevision
    if (newEvidence.length > 0 || workspaceChanged || irreversibleAfter || evidenceChanged) {
      const alreadyFocused = new Set([...unresolvedIds, ...addedIds])
      const candidates = requirementIds.filter((id) => !alreadyFocused.has(id))
      const matched: string[] = []
      if (!workspaceChanged && !irreversibleAfter && newEvidence.length > 0) {
        const haystack = newEvidence
          .map((record) => {
            if (record.kind !== 'tool') return ''
            return [
              record.tool,
              record.call,
              record.output,
              ...(record.errors ?? []),
              ...(record.changes ?? []).flatMap((change) => [change.path, change.diff ?? '']),
            ].join('\n')
          })
          .join('\n')
          .toLowerCase()
        for (const requirement of requirements) {
          const id = requirement.id as string
          if (alreadyFocused.has(id)) continue
          const text = requirement.text
          const tokens = new Set<string>()
          for (const match of text.matchAll(/[`"']([^`"']{2,80})[`"']/g)) {
            const token = (match[1] as string).trim().toLowerCase()
            tokens.add(token)
          }
          for (const match of text.matchAll(/[A-Za-z0-9_./\\-]{3,}/g)) {
            const token = (match[0] as string).toLowerCase()
            tokens.add(token)
          }
          const requirementMentionsTests = detectTestRequirement([text])
          const testEvidenceExists = newEvidence.some((record) => record.kind === 'tool' && record.test)
          const requirementKinds = detectIrreversibleRequirement([text])
          const actionEvidenceExists = newEvidence.some(
            (record) =>
              record.kind === 'tool' &&
              allIrreversibleAttempts.some((attempt) => attempt.seq === record.seq && attempt.ok),
          )
          const relevant =
            (requirementMentionsTests && testEvidenceExists) ||
            (requirementKinds.length > 0 && actionEvidenceExists) ||
            [...tokens].some((token) => haystack.includes(token))
          if (relevant) matched.push(id)
        }
      }
      // Answer-only changes have no tool tokens to map; cover remaining requirements.
      focus.affected = matched.length > 0 && !workspaceChanged && !irreversibleAfter ? matched : candidates
    }
  }
  const scope: ReviewScope = {
    taskKey,
    ...(operationKey === undefined ? {} : { operationKey }),
    stage,
    mode,
    requirementIds,
    boundarySeq,
    sinceSeq,
    focus,
  }
  const fingerprint = computeEvidenceFingerprint({
    scope,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.projectRoot === undefined ? {} : { projectRoot: input.projectRoot }),
    requirementRevision,
    evidenceRevision,
    gate,
    operationHistoryIncomplete,
    ...(input.workspace === undefined
      ? {}
      : {
          workspace:
            candidateObservation?.reliable === false
              ? { ...input.workspace, reliable: false }
              : input.workspace,
        }),
    ...(input.verifierKey === undefined ? {} : { verifierKey: input.verifierKey }),
  })
  const truncated: EvidenceTruncation = {
    requirements: requirementTruncated,
    evidence: evidenceTruncated,
    workspace: workspaceTruncated,
    deliverable: false,
    artifacts: artifacts.some((artifact) => artifact.truncated === true),
  }
  const truncatedAny = Object.values(truncated).some(Boolean)

  return {
    turn,
    evidence,
    gate,
    language,
    requirements,
    ...(deliverable === undefined ? {} : { deliverable }),
    ...(artifacts.length === 0 ? {} : { artifacts }),
    ...(workspaceChanges.length === 0 ? {} : { workspaceChanges }),
    ...(irreversible === undefined ? {} : { irreversible }),
    ...(pendingDescription === undefined ? {} : { pendingAction: { description: pendingDescription } }),
    ...(input.pendingAction !== undefined && pendingDescription !== cleanText(input.pendingAction.description)
      ? { pendingActionTruncated: true as const }
      : {}),
    ...(operationObservations.length === 0 ? {} : { operationObservations }),
    ...(operationHistoryIncomplete ? { operationHistoryIncomplete: true as const } : {}),
    ...(candidateObservation === undefined ? {} : { candidateObservation }),
    ...(previousFindings.length === 0 ? {} : { previousFindings }),
    ...(truncatedAny ? { truncated } : {}),
    scope,
    fingerprint,
  }
}

/**
 * Pure fingerprint computation shared by the builder and the service. A PASS is
 * safely cacheable across execution windows only when the session, project and
 * an actual reliable workspace fingerprint are all present.
 */
export function computeEvidenceFingerprint(input: EvidenceFingerprintInput): EvidenceFingerprint {
  const blockers: EvidenceReuseBlocker[] = []
  if (input.sessionId === undefined || input.sessionId.length === 0) blockers.push('different-session')
  if (input.projectRoot === undefined || input.projectRoot.length === 0) blockers.push('different-project')
  const workspaceReliable =
    input.workspace?.reliable === true &&
    typeof input.workspace.fingerprint === 'string' &&
    input.workspace.fingerprint.length > 0
  if (!workspaceReliable) blockers.push('workspace-unavailable')
  if (input.gate.required && !input.gate.satisfied) blockers.push('gate-changed')
  if (input.operationHistoryIncomplete === true) blockers.push('incomplete-pass-scope')
  const workspace = workspaceReliable ? input.workspace?.fingerprint : undefined
  const gateState: EvidenceFingerprint['gate'] = !input.gate.required
    ? 'not-required'
    : input.gate.satisfied
      ? 'satisfied'
      : 'unsatisfied'
  const cacheable = blockers.length === 0
  const key = sha256(
    JSON.stringify({
      sessionId: input.sessionId ?? null,
      projectRoot: input.projectRoot ?? null,
      taskKey: input.scope.taskKey,
      operationKey: input.scope.operationKey ?? null,
      stage: input.scope.stage,
      requirementIds: input.scope.requirementIds,
      requirementRevision: input.requirementRevision,
      evidenceRevision: input.evidenceRevision,
      workspace: workspace ?? null,
      boundarySeq: input.scope.boundarySeq,
      gate: gateState,
      operationHistoryIncomplete: input.operationHistoryIncomplete === true,
      focus: input.scope.focus,
      ...(input.verifierKey === undefined ? {} : { verifierKey: input.verifierKey }),
    }),
  )
  return {
    key,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.projectRoot === undefined ? {} : { projectRoot: input.projectRoot }),
    taskKey: input.scope.taskKey,
    stage: input.scope.stage,
    requirementRevision: input.requirementRevision,
    evidenceRevision: input.evidenceRevision,
    ...(workspace === undefined ? {} : { workspace }),
    ...(input.verifierKey === undefined ? {} : { verifierKey: input.verifierKey }),
    boundarySeq: input.scope.boundarySeq,
    gate: gateState,
    ...(input.operationHistoryIncomplete === true ? { operationHistoryIncomplete: true } : {}),
    cacheable,
    blockers,
  }
}

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/**
 * Decide whether a prior PASS can be reused for the current snapshot. Without
 * a reliable workspace fingerprint only the exact same execution window is
 * eligible; cross-session and cross-project reuse is always blocked.
 */
export function canReusePass(
  previous: EvidencePassBaseline,
  current: EvidenceSnapshot,
  options: { allowSameWindow?: boolean } = {},
): { reusable: boolean; blockers: readonly EvidenceReuseBlocker[] } {
  const blockers = new Set<EvidenceReuseBlocker>()
  if (current.scope === undefined || current.fingerprint === undefined) {
    return { reusable: false, blockers: ['scope-changed'] }
  }
  const prevScope = previous.scope
  const prevFp = previous.fingerprint
  const scope = current.scope
  const fp = current.fingerprint
  if (prevFp.sessionId === undefined || fp.sessionId === undefined || prevFp.sessionId !== fp.sessionId) {
    blockers.add('different-session')
  }
  if (
    prevFp.projectRoot === undefined ||
    fp.projectRoot === undefined ||
    prevFp.projectRoot !== fp.projectRoot
  ) {
    blockers.add('different-project')
  }
  if (prevScope.taskKey !== scope.taskKey || prevFp.taskKey !== scope.taskKey) blockers.add('task-changed')
  if (prevFp.requirementRevision !== fp.requirementRevision) blockers.add('requirements-changed')
  if (!sameStringArray(prevScope.requirementIds, scope.requirementIds)) blockers.add('scope-changed')
  if (prevScope.operationKey !== scope.operationKey) blockers.add('scope-changed')
  // A pre-action PASS only reviewed prerequisites. It can never serve as a
  // post-action PASS after the real action ran, even if other factors match.
  if (prevScope.stage !== scope.stage) {
    blockers.add('stage-incompatible')
  }
  if (prevFp.gate !== fp.gate) blockers.add('gate-changed')
  if (fp.gate === 'unsatisfied') blockers.add('gate-changed')
  if (prevFp.verifierKey !== fp.verifierKey) blockers.add('verifier-changed')
  if (scope.focus.unresolved.length > 0) blockers.add('unresolved-findings')
  if (prevScope.focus.unresolved.length > 0) blockers.add('unresolved-findings')
  if ((current.previousFindings?.length ?? 0) > 0) blockers.add('unresolved-findings')
  if (current.pendingActionTruncated === true) blockers.add('incomplete-pass-scope')
  if (fp.operationHistoryIncomplete === true || prevFp.operationHistoryIncomplete === true) {
    blockers.add('incomplete-pass-scope')
  }
  const sameWindow =
    prevFp.evidenceRevision === fp.evidenceRevision &&
    prevFp.boundarySeq === fp.boundarySeq &&
    prevFp.requirementRevision === fp.requirementRevision &&
    prevScope.taskKey === scope.taskKey
  if (!sameWindow) blockers.add('evidence-changed')
  // A prior/current scope that does not enumerate all its requirements is not
  // safe to reuse even when the two empty/short arrays happen to match.
  if (prevScope.requirementIds.length === 0) blockers.add('incomplete-pass-scope')
  if (prevFp.cacheable && fp.cacheable) {
    if (prevFp.workspace === undefined || fp.workspace === undefined || prevFp.workspace !== fp.workspace) {
      blockers.add('workspace-changed')
      if (fp.workspace === undefined) blockers.add('workspace-unavailable')
    }
  } else if (options.allowSameWindow && sameWindow) {
    // Explicit same-execution-window fallback for adapters that cannot provide
    // a reliable workspace fingerprint. It is never enabled by default.
  } else {
    blockers.add('workspace-unavailable')
    if (!sameWindow) blockers.add('evidence-changed')
  }
  return { reusable: blockers.size === 0, blockers: [...blockers] }
}

/** Build a concise deterministic one-line summary for logs/tests. */
export function summarizeVerificationScope(snapshot: EvidenceSnapshot): string {
  if (snapshot.scope === undefined)
    return oneLine(snapshot.turn === 0 ? 'scope missing' : `turn ${snapshot.turn}`)
  return oneLine(
    `${snapshot.scope.stage}/${snapshot.scope.mode} requirements=${snapshot.scope.requirementIds.join(',') || '-'}`,
  )
}
