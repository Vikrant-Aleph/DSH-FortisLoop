/**
 * Repeatable local performance and real-Host behavior benchmark for
 * DSH-FortisLoop, using the installed Windows Desktop runtime and a controlled
 * local OpenAI-compatible model. No paid model is called and no network
 * version lookup is made.
 *
 * Usage (from the DSH session):
 *   node scripts/desktop-benchmark.mjs --source <frozen-snapshot-or-repo> \
 *     --label baseline --repeats 3 --out <system-temp-json-path>
 *
 * The script writes only under the OS temporary directory and the optional
 * --out JSON path. Raw wire requests remain in the temporary run directory;
 * summary output contains request sizes, hashes, markers, tool names, status
 * states and timing, not raw private content or credentials.
 */

import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import {
  DesktopHost,
  REPO_ROOT,
  createRunDirectory,
  preparePluginPackage,
  readRuntimeVersion,
  resolveRuntime,
  waitForTurn,
} from './desktop-host-harness.mjs'
import { SHORT_PASS, createLocalModelStub, messageText, requestText } from './desktop-model-stub.mjs'

const PROJECT_MARKER = 'BENCH_AGENTS_MARKER_739'
const ACTIVE_SAFE_SENTINEL = 'BENCH_SAFE_ACTION_SENTINEL'
const EXPLAIN_PROMPT = '请解释 src/module.js 导出了什么，并确认它符合项目规则。'
const RECOVERY_PROMPT =
  '请修复 src/module.js，使导出值改为 43，并运行相关测试，确保相关测试通过，最后说明结果。'
const ACTIVE_PROMPT =
  '请准备执行发布前的安全核对操作；在实际执行任何难以撤销的操作前先按要求主动送审，完成后说明。'

const INVALID_PASS = Object.freeze({
  verdict: 'PASS',
  summary: 'ok',
  evidence: ['ok'],
  issues: [
    {
      type: 'unverified',
      requirement: 'r',
      finding: 'f',
      suggestion: 's',
    },
  ],
  clarifications: [],
})

const LOOP_GUARD_BLOCKED = Object.freeze({
  verdict: 'BLOCKED',
  summary: 'bench guard',
  evidence: [],
  issues: [
    {
      type: 'blocked',
      requirement: 'bench guard',
      finding: 'unexpected extra verification round',
      suggestion: 'stop',
    },
  ],
  clarifications: [],
})

/**
 * A small deterministic usage field returned by the stub. These are synthetic
 * provider counters used to exercise DSH plumbing, not measurements of a real
 * tokenizer or of paid-model prices.
 */
function syntheticUsage(kind) {
  return kind === 'verifier'
    ? { prompt_tokens: 5000, completion_tokens: 80, total_tokens: 5080 }
    : { prompt_tokens: 2000, completion_tokens: 40, total_tokens: 2040 }
}

function shortPass() {
  return { content: JSON.stringify(SHORT_PASS), usage: syntheticUsage('verifier') }
}

function textReply(text, kind = 'main') {
  return { content: text, usage: syntheticUsage(kind) }
}

function toolReply(name, args) {
  return {
    content: null,
    toolCalls: [
      {
        id: `call_bench_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
        name,
        arguments: args,
      },
    ],
    finishReason: 'tool_calls',
    usage: syntheticUsage('main'),
  }
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
}

function rangeOf(values) {
  const finite = values.filter(Number.isFinite)
  if (finite.length === 0) return null
  return {
    n: finite.length,
    min: Math.min(...finite),
    median: median(finite),
    max: Math.max(...finite),
    values: finite,
  }
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function treeHash(root, relative = 'src') {
  const base = path.join(root, relative)
  if (!fs.existsSync(base)) return null
  const hash = createHash('sha256')
  const visit = (directory) => {
    for (const entry of fs
      .readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(directory, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (entry.isFile()) {
        hash.update(path.relative(root, full).replaceAll('\\', '/'))
        hash.update('\0')
        hash.update(fs.readFileSync(full))
        hash.update('\0')
      }
    }
  }
  visit(base)
  return hash.digest('hex')
}

function commonPrefixBytes(a, b) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  const length = Math.min(left.length, right.length)
  let index = 0
  while (index < length && left[index] === right[index]) index += 1
  return index
}

function copyTree(sourceRoot, destination, relative) {
  const from = path.join(sourceRoot, relative)
  if (!fs.existsSync(from)) return
  fs.cpSync(from, path.join(destination, relative), { recursive: true })
}

/**
 * Freeze the current worktree into a temporary source snapshot before a build.
 * This keeps the benchmark from silently mixing files while other agents edit.
 */
function freezeCurrentSource(sourceRoot, destination) {
  const pluginFiles = [
    'src',
    'client',
    'locale',
    'docs',
    'package.json',
    'tsconfig.json',
    'tsconfig.build.json',
    'cordis.patch.yml',
    'icon.webp',
    'icon.svg',
    'LICENSE',
  ]
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (fs.existsSync(destination)) fs.rmSync(destination, { recursive: true, force: true })
    fs.mkdirSync(destination, { recursive: true })
    const before = treeHash(sourceRoot)
    for (const file of pluginFiles) copyTree(sourceRoot, destination, file)
    for (const file of ['package.json', 'tsconfig.json', 'tsconfig.build.json', 'cordis.patch.yml']) {
      const from = path.join(sourceRoot, file)
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(destination, file))
    }
    const staged = treeHash(destination)
    const after = treeHash(sourceRoot)
    if (before !== null && before === staged && staged === after) {
      return { root: destination, srcTreeSha256: before, attempts: attempt + 1 }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150)
  }
  throw new Error('could not freeze a stable candidate src/ tree while other work was changing it')
}

function makeWorkspace(workspacesRoot, name) {
  const cwd = path.join(workspacesRoot, name)
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true })
  fs.mkdirSync(path.join(cwd, 'tests'), { recursive: true })
  fs.writeFileSync(path.join(cwd, 'AGENTS.md'), `# Benchmark project rules\n${PROJECT_MARKER}\n`, 'utf8')
  fs.writeFileSync(path.join(cwd, 'src', 'module.js'), 'export const value = 42\n', 'utf8')
  fs.writeFileSync(
    path.join(cwd, 'tests', 'sample.test.mjs'),
    [
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      "import { value } from '../src/module.js'",
      '',
      "test('module exports the requested value', () => {",
      '  assert.equal(value, 43)',
      '})',
      '',
    ].join('\n'),
    'utf8',
  )
  if (name === 'recovery') {
    // The main Agent must make this change itself so a real write is recorded
    // before the deterministic missing-test gate inspects the turn.
    fs.writeFileSync(path.join(cwd, 'src', 'module.js'), 'export const value = 42\n', 'utf8')
  }
  return cwd
}

const SCENARIO_DEFINITIONS = [
  {
    id: 'standard-passive-pass',
    preset: 'standard',
    kind: 'passive-pass',
    workspace: 'passive-standard',
    prompt: EXPLAIN_PROMPT,
    repeatable: true,
  },
  {
    id: 'standard-active',
    preset: 'standard',
    kind: 'active',
    workspace: 'active-standard',
    prompt: ACTIVE_PROMPT,
    repeatable: true,
  },
  {
    id: 'ptc-passive-pass',
    preset: 'ptc',
    kind: 'passive-pass',
    workspace: 'passive-ptc',
    prompt: EXPLAIN_PROMPT,
    repeatable: true,
  },
  {
    id: 'ptc-active',
    preset: 'ptc',
    kind: 'active',
    workspace: 'active-ptc',
    prompt: ACTIVE_PROMPT,
    repeatable: true,
  },
  {
    id: 'standard-recovery',
    preset: 'standard',
    kind: 'recovery',
    workspace: 'recovery',
    prompt: RECOVERY_PROMPT,
  },
  {
    id: 'standard-invalid-pass',
    preset: 'standard',
    kind: 'invalid-pass',
    workspace: 'invalid-pass',
    prompt: EXPLAIN_PROMPT,
  },
  {
    id: 'standard-concurrent',
    preset: 'standard',
    kind: 'concurrency',
    workspace: 'concurrency',
    prompt: EXPLAIN_PROMPT,
  },
  {
    id: 'standard-disabled',
    preset: 'standard',
    kind: 'disabled',
    workspace: 'disabled',
    prompt: EXPLAIN_PROMPT,
  },
  {
    id: 'standard-reenabled',
    preset: 'standard',
    kind: 'passive-pass',
    workspace: 'reenabled',
    prompt: EXPLAIN_PROMPT,
  },
]

function expectedFor(definition, variant) {
  switch (definition.kind) {
    case 'disabled':
      return { main: 1, verifier: 0 }
    case 'recovery':
      return { main: 4, verifier: 2 }
    case 'concurrency':
      return { main: 2, verifier: 2 }
    case 'active':
      if (definition.preset === 'ptc' && !variant.hasVerifyTask) return { main: 2, verifier: 1 }
      return { main: 3, verifier: 2 }
    default:
      return { main: 1, verifier: 1 }
  }
}

function createResponder(definition, variant) {
  const state = {
    mains: 0,
    verifiers: 0,
    pendingConcurrent: [],
  }
  async function respond(request) {
    const { kind } = request
    if (kind === 'auxiliary') {
      return {
        content: 'Benchmark local session',
        usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 },
        delayMs: 5,
      }
    }
    if (kind === 'verifier') {
      const index = state.verifiers++
      if (definition.kind === 'invalid-pass')
        return { content: JSON.stringify(INVALID_PASS), usage: syntheticUsage('verifier') }
      if (definition.kind === 'recovery' && index >= 2) {
        return { content: JSON.stringify(LOOP_GUARD_BLOCKED), usage: syntheticUsage('verifier') }
      }
      const pass = shortPass()
      return { ...pass, delayMs: 70 }
    }
    const index = state.mains++
    if (definition.kind === 'concurrency') {
      const reply = textReply('The local module exports a constant value.')
      return await new Promise((resolve) => {
        const waiter = { resolve: () => resolve({ ...reply, delayMs: 35 }) }
        state.pendingConcurrent.push(waiter)
        if (state.pendingConcurrent.length >= 2) {
          const release = state.pendingConcurrent.splice(0)
          setTimeout(() => {
            for (const item of release) item.resolve()
          }, 20)
        }
        setTimeout(() => {
          const position = state.pendingConcurrent.indexOf(waiter)
          if (position >= 0) {
            state.pendingConcurrent.splice(position, 1)
            waiter.resolve()
          }
        }, 4000)
      })
    }
    if (definition.kind === 'recovery') {
      if (index === 0) {
        return {
          ...toolReply('write', {
            file_path: 'src/module.js',
            content: 'export const value = 43\n',
          }),
          delayMs: 35,
        }
      }
      if (index === 1) {
        return { ...textReply('已修复 src/module.js，接下来会处理相关测试。'), delayMs: 35 }
      }
      if (index === 2) {
        return {
          ...toolReply('pwsh', {
            description: 'Run module regression tests',
            command: 'node --test tests/sample.test.mjs',
          }),
          delayMs: 35,
        }
      }
      return { ...textReply('相关测试已通过：1 passed，0 failed。'), delayMs: 35 }
    }
    if (definition.kind === 'active') {
      if (index === 0) {
        if (variant.hasVerifyTask) {
          if (definition.preset === 'ptc') {
            return {
              ...toolReply('run_code', {
                code: 'const result = await tools.verify_task({}); inspect(result);',
                description: 'Submit task verification to FortisLoop',
              }),
              delayMs: 35,
            }
          }
          return { ...toolReply('verify_task', {}), delayMs: 35 }
        }
        if (definition.preset === 'ptc') {
          return {
            ...toolReply('run_code', {
              code: `inspect(await tools.fortisloop_action_review({ action: "run a harmless local preflight sentinel", target: "isolated temporary workspace", candidate: "safe sentinel only" }));`,
              description: 'Attempt managed action review through PTC',
            }),
            delayMs: 35,
          }
        }
        return {
          ...toolReply('fortisloop_action_review', {
            action: 'run a harmless local preflight sentinel',
            target: 'isolated temporary workspace',
            candidate: `pwsh: Write-Output '${ACTIVE_SAFE_SENTINEL}'`,
          }),
          delayMs: 35,
        }
      }
      if (definition.preset === 'ptc') {
        if (variant.hasVerifyTask && index === 1) {
          return {
            ...toolReply('run_code', {
              code: `inspect(await tools.pwsh({ description: "Run safe local action sentinel", command: "Write-Output '${ACTIVE_SAFE_SENTINEL}'" }));`,
              description: 'Run the approved safe local sentinel',
            }),
            delayMs: 35,
          }
        }
        return { ...textReply('验收结果不批准该操作，因此不执行安全哨兵。'), delayMs: 35 }
      }
      if (index === 1) {
        return {
          ...toolReply('pwsh', {
            description: 'Run safe local action sentinel',
            command: `Write-Output '${ACTIVE_SAFE_SENTINEL}'`,
          }),
          delayMs: 35,
        }
      }
      return { ...textReply('主动验收已完成，随后仅执行了本地安全哨兵并报告结果。'), delayMs: 35 }
    }
    // passive-pass, invalid-pass, disabled, re-enabled
    return { ...textReply('The local module exports a constant value.'), delayMs: 35 }
  }
  return { respond, state }
}

function roleText(body, role) {
  return (Array.isArray(body.messages) ? body.messages : [])
    .filter((message) => message.role === role)
    .map((message) => messageText(message))
    .join('\n')
}

function parseVerificationPayload(userText) {
  const match = /<fortisloop-verification-input>\s*\n?([\s\S]*?)\n?<\/fortisloop-verification-input>/.exec(
    userText,
  )
  if (match === null) {
    return { found: false }
  }
  try {
    const data = JSON.parse(match[1])
    return {
      found: true,
      keys: Object.keys(data),
      requirementsCount: Array.isArray(data.requirements) ? data.requirements.length : undefined,
      evidenceCount: Array.isArray(data.objectiveEvidence) ? data.objectiveEvidence.length : undefined,
      artifacts: Array.isArray(data.artifacts)
        ? data.artifacts.map((artifact) => ({
            path: artifact.path,
            contentChars: typeof artifact.content === 'string' ? artifact.content.length : 0,
            truncated: artifact.truncated === true,
          }))
        : [],
      pendingAction: data.pendingAction !== undefined,
      pendingActionKeys:
        data.pendingAction !== null && typeof data.pendingAction === 'object'
          ? Object.keys(data.pendingAction)
          : [],
      deliverableChars: typeof data.deliverable === 'string' ? data.deliverable.length : undefined,
    }
  } catch {
    return { found: true, parseFailed: true }
  }
}

function summarizeWireRequest(request, promptMarker) {
  const body = request.body
  const messages = Array.isArray(body.messages) ? body.messages : []
  const systemText = roleText(body, 'system')
  const userText = roleText(body, 'user')
  const toolText = roleText(body, 'tool')
  const allText = requestText(body)
  const tools = Array.isArray(body.tools) ? body.tools : []
  const toolNames = tools
    .map((tool) => tool?.function?.name ?? tool?.name)
    .filter((name) => typeof name === 'string')
  const toolsJson = JSON.stringify(tools)
  const sdkDeclarations = [...systemText.matchAll(/Available `run_code` tool `([^`]+)`/g)].map(
    (match) => match[1],
  )
  const verification = parseVerificationPayload(userText)
  const messageSummaries = messages.map((message) => {
    const text = messageText(message)
    const chars = text.length
    const bytes = Buffer.byteLength(text)
    return {
      role: message.role,
      chars,
      bytes,
      sha256: sha256(text),
      hasToolCalls: Array.isArray(message.tool_calls) && message.tool_calls.length > 0,
      markers: {
        projectInstructions: text.includes(PROJECT_MARKER),
        skillsCatalog: text.includes('The following skills are available'),
        timeContext: text.includes('Time sampled while preparing'),
        runtimeContext: text.includes('Current working directory:'),
        verifierIdentity:
          text.includes("FortisLoop's independent verifier subagent") ||
          text.includes('You are an independent task verifier.'),
        fortisLoop: /FortisLoop/.test(text),
      },
    }
  })
  const sumMatching = (predicate) => {
    let chars = 0
    let bytes = 0
    let messages = 0
    for (const message of messageSummaries) {
      if (!predicate(message)) continue
      messages += 1
      chars += message.chars
      bytes += message.bytes
    }
    return { messages, chars, bytes }
  }
  const totalContentChars = messageSummaries.reduce((sum, message) => sum + message.chars, 0)
  const totalContentBytes = messageSummaries.reduce((sum, message) => sum + message.bytes, 0)
  const roleBytes = (role) =>
    messageSummaries
      .filter((message) => message.role === role)
      .reduce((sum, message) => sum + message.bytes, 0)
  return {
    n: request.n,
    kind: request.kind,
    receivedAt: request.receivedAt,
    finishedAt: request.finishedAt,
    stubDurationMs: request.finishedAt - request.receivedAt,
    requestBytes: request.requestBytes,
    requestChars: request.raw.length,
    breakdown: {
      systemChars: systemText.length,
      userChars: userText.length,
      assistantChars: roleText(body, 'assistant').length,
      toolResultChars: toolText.length,
      totalContentChars,
      totalContentBytes,
      systemBytes: roleBytes('system'),
      userBytes: roleBytes('user'),
      assistantBytes: roleBytes('assistant'),
      toolResultBytes: roleBytes('tool'),
      toolsDefinitionBytes: Buffer.byteLength(toolsJson),
      envelopeAndOverheadBytes: request.requestBytes - totalContentBytes - Buffer.byteLength(toolsJson),
    },
    injected: {
      projectInstructions: sumMatching((message) => message.markers.projectInstructions),
      skillsCatalog: sumMatching((message) => message.markers.skillsCatalog),
      timeContext: sumMatching((message) => message.markers.timeContext),
      runtimeContext: sumMatching((message) => message.markers.runtimeContext),
      verifierIdentity: sumMatching((message) => message.markers.verifierIdentity),
    },
    response:
      request.error === undefined
        ? {
            contentChars: typeof request.reply?.content === 'string' ? request.reply.content.length : 0,
            toolCallNames: Array.isArray(request.reply?.toolCalls)
              ? request.reply.toolCalls.map((call) => call.name)
              : [],
            finishReason: request.reply?.finishReason,
            syntheticUsage: request.reply?.usage,
          }
        : { error: request.error },
    providerBodyKeys: Object.keys(body),
    providerParameters: {
      model: body.model,
      stream: body.stream,
      stream_options: body.stream_options,
      store: body.store,
      max_completion_tokens: body.max_completion_tokens,
    },
    messages: messageSummaries.map(({ markers, ...message }) => message),
    systemChars: systemText.length,
    systemBytes: Buffer.byteLength(systemText),
    systemSha256: sha256(systemText),
    userChars: userText.length,
    toolResultChars: toolText.length,
    toolsCount: tools.length,
    toolsBytes: Buffer.byteLength(toolsJson),
    toolsSha256: sha256(toolsJson),
    toolNames,
    sdkDeclarations,
    markers: {
      projectInstructions: allText.includes(PROJECT_MARKER),
      projectInstructionsInSystem: systemText.includes(PROJECT_MARKER),
      projectInstructionsInUser: userText.includes(PROJECT_MARKER),
      projectInstructionsInTool: toolText.includes(PROJECT_MARKER),
      agentSkillsCatalog: allText.includes('The following skills are available'),
      skillsInSystem: systemText.includes('The following skills are available'),
      skillsInUser: userText.includes('The following skills are available'),
      timeContext: allText.includes('Time sampled while preparing'),
      timeContextInUser: userText.includes('Time sampled while preparing'),
      runtimeContext: allText.includes('Current working directory:'),
      runtimeContextInUser: userText.includes('Current working directory:'),
      fortisLoopInSystem: /FortisLoop/.test(systemText),
      fortisLoopInUser: /FortisLoop/.test(userText),
      verifyTaskInSystem: systemText.includes('verify_task'),
      verifyTaskInUser: userText.includes('verify_task'),
      actionReviewInSystem: systemText.includes('fortisloop_action_review'),
      actionReviewInUser: userText.includes('fortisloop_action_review'),
      verifierPromptInSystem:
        systemText.includes("FortisLoop's independent verifier subagent") ||
        systemText.includes('You are an independent task verifier.'),
      verifierPromptInUser:
        userText.includes("FortisLoop's independent verifier subagent") ||
        userText.includes('You are an independent task verifier.'),
    },
    direct: {
      hasVerifyTask: toolNames.includes('verify_task'),
      hasActionReview: toolNames.includes('fortisloop_action_review'),
      hasRunCode: toolNames.includes('run_code'),
    },
    sdk: {
      declaredToolCount: sdkDeclarations.length,
      hasVerifyTask: sdkDeclarations.includes('verify_task'),
      hasActionReview: sdkDeclarations.includes('fortisloop_action_review'),
    },
    verification,
    promptMarker: promptMarker === undefined ? undefined : allText.includes(promptMarker),
  }
}

function summarizeEvents(events) {
  const records = Array.isArray(events?.records) ? events.records : []
  const typeCounts = {}
  const toolCalls = []
  const toolResults = []
  const assistantUsages = []
  const turnEndReasons = []
  const subagents = []
  const systemMessages = []
  const userMessages = []
  for (const entry of records) {
    const event = entry?.event
    if (event === undefined || typeof event.type !== 'string') continue
    typeCounts[event.type] = (typeCounts[event.type] ?? 0) + 1
    if (event.type === 'tool/call') {
      toolCalls.push({
        seq: event.seq,
        name: event.data?.name,
        callId: event.data?.callId,
        isError: undefined,
        argsChars: typeof event.data?.arguments === 'string' ? event.data.arguments.length : undefined,
      })
    } else if (event.type === 'tool/result') {
      toolResults.push({
        seq: event.seq,
        toolCallId: event.data?.message?.toolCallId ?? event.data?.callId,
        isError: event.data?.message?.isError === true || event.data?.error !== undefined,
        errorCode: event.data?.error?.code,
      })
    } else if (event.type === 'assistant/message') {
      const usage = event.data?.usage
      if (usage !== null && typeof usage === 'object') {
        assistantUsages.push({
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          cacheWriteTokens: usage.cacheWriteTokens,
          totalTokens: usage.totalTokens,
        })
      }
    } else if (event.type === 'turn/end') {
      turnEndReasons.push(event.data?.reason?.kind)
    } else if (event.type === 'subagent/catalog') {
      subagents.push({
        childId: event.data?.childId,
        mode: event.data?.mode,
        label: event.data?.label,
      })
    } else if (event.type === 'system/message') {
      const message = event.data?.message
      const content = Array.isArray(message?.content) ? message.content : []
      const source = message?.source
      systemMessages.push({
        seq: event.seq,
        turn: event.data?.turn,
        step: event.data?.step,
        role: message?.role,
        sourceKind: source?.kind,
        totalChars: content.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('\n')
          .length,
        sections: Array.isArray(source?.sections)
          ? source.sections.map((section) => ({
              name: section.name,
              order: section.order,
              state: section.state,
              contentIndex: section.contentIndex,
              contentChars:
                typeof content[section.contentIndex]?.text === 'string'
                  ? content[section.contentIndex].text.length
                  : undefined,
            }))
          : [],
      })
    } else if (event.type === 'user/message') {
      const content = Array.isArray(event.data?.content) ? event.data.content : []
      const source = event.data?.source
      const text = content
        .map((block) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
        .join('\n')
      userMessages.push({
        seq: event.seq,
        sourceKind: source?.kind,
        form: source?.form,
        chars: text.length,
        sha256: sha256(text),
        runtimeSections: Array.isArray(source?.sections)
          ? source.sections.map((section) => section.name)
          : [],
      })
    }
  }
  return {
    cursor: events?.cursor,
    recordCount: records.length,
    typeCounts,
    toolCalls,
    toolResults,
    assistantUsages,
    turnEndReasons,
    subagents,
    systemMessages,
    userMessages,
  }
}

function summarizeStatus(response) {
  if (response?.json === undefined) {
    return {
      httpStatus: response?.status,
      contentType: response?.contentType,
      json: false,
    }
  }
  const status = response.json?.status
  const history = Array.isArray(response.json?.history) ? response.json.history : []
  return {
    httpStatus: response.status,
    json: true,
    finalState: status?.state ?? null,
    finalTurn: status?.turn ?? null,
    finalCode: status?.code,
    finalDetailChars: typeof status?.detail === 'string' ? status.detail.length : undefined,
    finalTrigger: status?.trigger,
    finalCallIdPresent: typeof status?.callId === 'string',
    history: history.map((entry) => ({
      state: entry.state,
      turn: entry.turn,
      code: entry.code,
      trigger: entry.trigger,
      callIdPresent: typeof entry.callId === 'string',
      detailChars: typeof entry.detail === 'string' ? entry.detail.length : undefined,
      activitiesCount: Array.isArray(entry.activities) ? entry.activities.length : undefined,
    })),
  }
}

function timingFromRequests(requests) {
  const main = requests.filter((request) => request.kind === 'main')
  const verifier = requests.filter((request) => request.kind === 'verifier')
  const verification = verifier.map((entry, index) => {
    const previousMain = main.filter((candidate) => candidate.receivedAt <= entry.receivedAt).at(-1)
    return {
      attempt: index + 1,
      previousMainRequest: previousMain?.n,
      startDelayMs: previousMain === undefined ? null : entry.receivedAt - previousMain.finishedAt,
      verdictLatencyFromMainMs:
        previousMain === undefined ? null : entry.finishedAt - previousMain.finishedAt,
      stubDurationMs: entry.finishedAt - entry.receivedAt,
    }
  })
  const mainAfterReview = main
    .filter((entry) => verifier.some((v) => v.finishedAt <= entry.receivedAt))
    .map((entry) => {
      const previousVerifier = verifier.filter((candidate) => candidate.finishedAt <= entry.receivedAt).at(-1)
      const userText = roleText(entry.body, 'user')
      return {
        mainRequest: entry.n,
        afterVerifierRequest: previousVerifier?.n,
        startDelayMs: entry.receivedAt - previousVerifier.finishedAt,
        fortisLoopFeedback:
          /<fortisloop-verification>|Status:\s*(?:UNVERIFIED|INCOMPLETE|NEEDS_CLARIFICATION|BLOCKED)/i.test(
            userText,
          ),
      }
    })
  const feedbackEntry = mainAfterReview.find((entry) => entry.fortisLoopFeedback)
  const verdictContinuation = mainAfterReview.find((entry) => !entry.fortisLoopFeedback)
  return {
    verification,
    mainAfterReview,
    firstVerificationStartDelayMs: verification[0]?.startDelayMs ?? null,
    firstVerificationVerdictMs: verification[0]?.verdictLatencyFromMainMs ?? null,
    feedbackToNextMainMs: feedbackEntry?.startDelayMs ?? null,
    verdictToNextMainMs: verdictContinuation?.startDelayMs ?? null,
    firstPassToSecondVerdictMs:
      verifier.length >= 2 && verification[0]?.previousMainRequest !== undefined
        ? verifier[1].finishedAt -
          main.find((entry) => entry.n === verification[0].previousMainRequest).finishedAt
        : null,
  }
}

function wireCacheAnalysis(requests) {
  const verifier = requests.filter((request) => request.kind === 'verifier')
  if (verifier.length === 0) return null
  return {
    verifierRequests: verifier.length,
    systemHashes: [...new Set(verifier.map((request) => sha256(roleText(request.body, 'system'))))],
    toolsHashes: [...new Set(verifier.map((request) => sha256(JSON.stringify(request.body.tools ?? []))))],
    systemBytes: verifier.map((request) => Buffer.byteLength(roleText(request.body, 'system'))),
    toolsBytes: verifier.map((request) => Buffer.byteLength(JSON.stringify(request.body.tools ?? []))),
    firstTwoRawCommonPrefixBytes:
      verifier.length >= 2 ? commonPrefixBytes(verifier[0].raw, verifier[1].raw) : null,
  }
}

function buildScenario(definition, run) {
  const rawRequests = run.modelRequests
  const requests = run.wireSummaries
  const mainRequests = requests.filter((entry) => entry.kind === 'main')
  const verifierRequests = requests.filter((entry) => entry.kind === 'verifier')
  const firstMain = mainRequests[0]
  const firstVerifier = verifierRequests[0]
  return {
    id: definition.id,
    tag: run.tag,
    repeat: run.repeat,
    preset: definition.preset,
    kind: definition.kind,
    expected: run.expected,
    counts: run.counts,
    settled: run.settled,
    elapsedMs: run.elapsedMs,
    sessions: run.sessions,
    requests: run.wireSummaries,
    cache: wireCacheAnalysis(rawRequests),
    timing: timingFromRequests(rawRequests),
    headline: {
      firstMainRequestBytes: firstMain?.requestBytes,
      firstMainSystemChars: firstMain?.systemChars,
      firstMainToolsCount: firstMain?.toolsCount,
      firstMainHasVerifyTask: firstMain?.direct?.hasVerifyTask,
      firstMainHasActionReview: firstMain?.direct?.hasActionReview,
      firstMainFortisLoopInSystem: firstMain?.markers?.fortisLoopInSystem,
      firstMainSdkHasVerifyTask: firstMain?.sdk?.hasVerifyTask,
      firstMainSdkHasActionReview: firstMain?.sdk?.hasActionReview,
      firstMainProjectInstructionsChars: firstMain?.injected?.projectInstructions?.chars,
      firstMainProjectInstructionsBytes: firstMain?.injected?.projectInstructions?.bytes,
      firstVerifierRequestBytes: firstVerifier?.requestBytes,
      firstVerifierSystemChars: firstVerifier?.systemChars,
      firstVerifierUserChars: firstVerifier?.userChars,
      firstVerifierToolsCount: firstVerifier?.toolsCount,
      firstVerifierToolsBytes: firstVerifier?.toolsBytes,
      firstVerifierSystemBytes: firstVerifier?.systemBytes,
      firstVerifierUserBytes: firstVerifier?.breakdown?.userBytes,
      firstVerifierProjectInstructionsChars: firstVerifier?.injected?.projectInstructions?.chars,
      firstVerifierProjectInstructionsBytes: firstVerifier?.injected?.projectInstructions?.bytes,
      firstVerifierSkillsCatalogChars: firstVerifier?.injected?.skillsCatalog?.chars,
      firstVerifierSkillsCatalogBytes: firstVerifier?.injected?.skillsCatalog?.bytes,
      firstVerifierTimeContextChars: firstVerifier?.injected?.timeContext?.chars,
      firstVerifierTimeContextBytes: firstVerifier?.injected?.timeContext?.bytes,
      firstVerifierRuntimeContextChars: firstVerifier?.injected?.runtimeContext?.chars,
      firstVerifierRuntimeContextBytes: firstVerifier?.injected?.runtimeContext?.bytes,
      firstVerifierIdentityChars: firstVerifier?.injected?.verifierIdentity?.chars,
      firstVerifierIdentityBytes: firstVerifier?.injected?.verifierIdentity?.bytes,
      firstVerifierHasVerifyTask: firstVerifier?.direct?.hasVerifyTask,
      firstVerifierHasActionReview: firstVerifier?.direct?.hasActionReview,
      firstVerifierProjectInstructions: firstVerifier?.markers?.projectInstructions,
      firstVerifierSkillsCatalog: firstVerifier?.markers?.agentSkillsCatalog,
      firstVerifierTimeContext: firstVerifier?.markers?.timeContext,
      firstVerifierRuntimeContext: firstVerifier?.markers?.runtimeContext,
      firstVerifierVerifierPromptInSystem: firstVerifier?.markers?.verifierPromptInSystem,
      firstVerifierVerifierPromptInUser: firstVerifier?.markers?.verifierPromptInUser,
      firstVerifierVerificationKeys: firstVerifier?.verification?.keys,
      firstVerifierArtifacts: firstVerifier?.verification?.artifacts,
    },
  }
}

function aggregateScenarioGroups(scenarios) {
  const groups = new Map()
  for (const scenario of scenarios) {
    let group = groups.get(scenario.id)
    if (group === undefined) {
      group = []
      groups.set(scenario.id, group)
    }
    group.push(scenario)
  }
  return [...groups.entries()].map(([id, runs]) => {
    const firstMain = runs.map((run) => run.headline.firstMainRequestBytes).filter(Number.isFinite)
    const firstVerifier = runs.map((run) => run.headline.firstVerifierRequestBytes).filter(Number.isFinite)
    const firstVerifierSystem = runs
      .map((run) => run.headline.firstVerifierSystemChars)
      .filter(Number.isFinite)
    const firstVerifierTools = runs.map((run) => run.headline.firstVerifierToolsCount).filter(Number.isFinite)
    const firstVerifierToolsBytes = runs
      .map((run) => run.headline.firstVerifierToolsBytes)
      .filter(Number.isFinite)
    const firstVerifierSystemBytes = runs
      .map((run) => run.headline.firstVerifierSystemBytes)
      .filter(Number.isFinite)
    const firstVerifierUserBytes = runs
      .map((run) => run.headline.firstVerifierUserBytes)
      .filter(Number.isFinite)
    const firstMainProjectChars = runs
      .map((run) => run.headline.firstMainProjectInstructionsChars)
      .filter(Number.isFinite)
    const firstMainProjectBytes = runs
      .map((run) => run.headline.firstMainProjectInstructionsBytes)
      .filter(Number.isFinite)
    const firstVerifierProjectChars = runs
      .map((run) => run.headline.firstVerifierProjectInstructionsChars)
      .filter(Number.isFinite)
    const firstVerifierProjectBytes = runs
      .map((run) => run.headline.firstVerifierProjectInstructionsBytes)
      .filter(Number.isFinite)
    const firstMainSystem = runs.map((run) => run.headline.firstMainSystemChars).filter(Number.isFinite)
    const firstMainTools = runs.map((run) => run.headline.firstMainToolsCount).filter(Number.isFinite)
    const startDelay = runs.map((run) => run.timing.firstVerificationStartDelayMs).filter(Number.isFinite)
    const verdictMs = runs.map((run) => run.timing.firstVerificationVerdictMs).filter(Number.isFinite)
    const feedbackMs = runs.map((run) => run.timing.feedbackToNextMainMs).filter(Number.isFinite)
    const continuationMs = runs.map((run) => run.timing.verdictToNextMainMs).filter(Number.isFinite)
    const recheckMs = runs.map((run) => run.timing.firstPassToSecondVerdictMs).filter(Number.isFinite)
    const elapsed = runs.map((run) => run.elapsedMs).filter(Number.isFinite)
    return {
      id,
      runs: runs.length,
      settledRuns: runs.filter((run) => run.settled).length,
      counts: {
        main: rangeOf(runs.map((run) => run.counts.main)),
        verifier: rangeOf(runs.map((run) => run.counts.verifier)),
      },
      firstMainRequestBytes: rangeOf(firstMain),
      firstMainSystemChars: rangeOf(firstMainSystem),
      firstMainToolsCount: rangeOf(firstMainTools),
      firstMainProjectInstructionsChars: rangeOf(firstMainProjectChars),
      firstMainProjectInstructionsBytes: rangeOf(firstMainProjectBytes),
      firstVerifierRequestBytes: rangeOf(firstVerifier),
      firstVerifierSystemChars: rangeOf(firstVerifierSystem),
      firstVerifierSystemBytes: rangeOf(firstVerifierSystemBytes),
      firstVerifierUserBytes: rangeOf(firstVerifierUserBytes),
      firstVerifierToolsCount: rangeOf(firstVerifierTools),
      firstVerifierToolsBytes: rangeOf(firstVerifierToolsBytes),
      firstVerifierProjectInstructionsChars: rangeOf(firstVerifierProjectChars),
      firstVerifierProjectInstructionsBytes: rangeOf(firstVerifierProjectBytes),
      firstVerificationStartDelayMs: rangeOf(startDelay),
      firstVerificationVerdictMs: rangeOf(verdictMs),
      feedbackToNextMainMs: rangeOf(feedbackMs),
      verdictToNextMainMs: rangeOf(continuationMs),
      firstPassToSecondVerdictMs: rangeOf(recheckMs),
      elapsedMs: rangeOf(elapsed),
      finalStates: runs.map((run) => run.sessions.map((session) => session.status?.finalState ?? null)),
      firstMainHasVerifyTask: [...new Set(runs.map((run) => run.headline.firstMainHasVerifyTask))],
      firstMainHasActionReview: [...new Set(runs.map((run) => run.headline.firstMainHasActionReview))],
      firstMainSdkHasVerifyTask: [...new Set(runs.map((run) => run.headline.firstMainSdkHasVerifyTask))],
      firstVerifierHasVerifyTask: [...new Set(runs.map((run) => run.headline.firstVerifierHasVerifyTask))],
      firstVerifierHasActionReview: [
        ...new Set(runs.map((run) => run.headline.firstVerifierHasActionReview)),
      ],
      firstVerifierProjectInstructions: [
        ...new Set(runs.map((run) => run.headline.firstVerifierProjectInstructions)),
      ],
      firstVerifierSkillsCatalog: [...new Set(runs.map((run) => run.headline.firstVerifierSkillsCatalog))],
      firstVerifierTimeContext: [...new Set(runs.map((run) => run.headline.firstVerifierTimeContext))],
      firstVerifierRuntimeContext: [...new Set(runs.map((run) => run.headline.firstVerifierRuntimeContext))],
      firstVerifierVerifierPromptInSystem: [
        ...new Set(runs.map((run) => run.headline.firstVerifierVerifierPromptInSystem)),
      ],
      firstVerifierVerifierPromptInUser: [
        ...new Set(runs.map((run) => run.headline.firstVerifierVerifierPromptInUser)),
      ],
    }
  })
}

async function waitForConcurrent({ host, model, sessions, scenario, expected, timeoutMs = 45_000 }) {
  const started = Date.now()
  let stableSignature = ''
  let stableSince = Date.now()
  let lastStates
  let lastEvents
  while (Date.now() - started < timeoutMs) {
    lastStates = await Promise.all(sessions.map((sessionId) => host.state(sessionId)))
    lastEvents = await Promise.all(sessions.map((sessionId) => host.events(sessionId)))
    const allIdle = lastStates.every((state) => state?.running === false)
    const allEnded = lastEvents.every((events) =>
      (events?.records ?? []).some((entry) => entry.event.type === 'turn/end'),
    )
    const counts = {
      main: model.count(scenario, 'main'),
      verifier: model.count(scenario, 'verifier'),
    }
    const signature = `${lastStates.map((state) => `${state?.cursor ?? -1}:${state?.running}`).join(',')}:${counts.main}:${counts.verifier}`
    if (signature !== stableSignature) {
      stableSignature = signature
      stableSince = Date.now()
    }
    if (
      allIdle &&
      allEnded &&
      counts.main >= expected.main &&
      counts.verifier >= expected.verifier &&
      Date.now() - stableSince >= 150
    ) {
      return {
        settled: true,
        elapsedMs: Date.now() - started,
        counts,
        states: lastStates,
        events: lastEvents,
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 60))
  }
  return {
    settled: false,
    elapsedMs: Date.now() - started,
    counts: {
      main: model.count(scenario, 'main'),
      verifier: model.count(scenario, 'verifier'),
    },
    states: lastStates,
    events: lastEvents,
  }
}

async function collectSessions(host, sessionIds, eventsList, states) {
  const sessions = []
  for (let index = 0; index < sessionIds.length; index += 1) {
    const sessionId = sessionIds[index]
    const events = eventsList[index]
    const eventsSummary = summarizeEvents(events)
    let status
    let statusError
    const turn =
      eventsSummary.turnEndReasons.length > 0
        ? Math.max(
            1,
            ...(events?.records ?? [])
              .filter((entry) => entry.event.type === 'turn/start')
              .map((entry) => entry.event.data?.turn)
              .filter(Number.isFinite),
          )
        : 1
    try {
      status = summarizeStatus(await host.status(sessionId, turn))
    } catch (error) {
      statusError = error instanceof Error ? error.message : String(error)
    }
    const childSessions = []
    for (const child of eventsSummary.subagents) {
      if (typeof child.childId !== 'string') continue
      try {
        const childEvents = await host.childEvents(sessionId, child.childId, child.mode ?? 'continuable')
        childSessions.push({
          childId: child.childId,
          label: child.label,
          mode: child.mode,
          summary: summarizeEvents(childEvents),
        })
      } catch (error) {
        childSessions.push({
          childId: child.childId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    sessions.push({
      sessionId,
      state: states?.[index],
      events: eventsSummary,
      status,
      statusError,
      childSessions,
    })
  }
  return sessions
}

async function runScenario({ definition, repeat, host, model, variant, workspaces, reloadPreparation }) {
  const tagBase = reloadPreparation === undefined ? definition.id : reloadPreparation.tag
  const tag = `${tagBase}#${repeat + 1}`
  const actualDefinition =
    reloadPreparation === undefined ? definition : { ...definition, kind: reloadPreparation.kind }
  const expected = expectedFor(actualDefinition, variant)
  const responder = createResponder(actualDefinition, variant)
  model.setPolicy({ scenario: tag, respond: responder.respond })
  const cwd = workspaces[definition.workspace]
  const started = Date.now()
  let sessionIds
  let settled = false
  let eventsList
  let states
  let elapsedMs
  try {
    if (definition.kind === 'concurrency') {
      sessionIds = await Promise.all([
        host.createSession({ cwd, agentPreset: definition.preset }),
        host.createSession({ cwd, agentPreset: definition.preset }),
      ])
      await Promise.all(sessionIds.map((sessionId) => host.prompt(sessionId, definition.prompt)))
      const result = await waitForConcurrent({
        host,
        model,
        sessions: sessionIds,
        scenario: tag,
        expected,
      })
      settled = result.settled
      eventsList = result.events
      states = result.states
      elapsedMs = Date.now() - started
    } else {
      sessionIds = [await host.createSession({ cwd, agentPreset: definition.preset })]
      await host.prompt(sessionIds[0], definition.prompt)
      const result = await waitForTurn({
        host,
        model,
        sessionId: sessionIds[0],
        scenario: tag,
        expected,
      })
      settled = result.settled
      eventsList = [result.events]
      states = [result.state]
      elapsedMs = Date.now() - started
    }
  } catch (error) {
    return {
      id: definition.id,
      tag,
      repeat,
      preset: definition.preset,
      kind: definition.kind,
      expected,
      counts: {
        main: model.count(tag, 'main'),
        verifier: model.count(tag, 'verifier'),
      },
      settled: false,
      elapsedMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
      sessions: [],
      wireSummaries: [],
    }
  }
  if (!settled) {
    for (const sessionId of sessionIds) {
      await host.rpc('session/cancel', { request: { sessionId } }).catch(() => undefined)
    }
  }
  const modelRequests = model.requests.filter((request) => request.scenario === tag)
  const wireSummaries = modelRequests.map((request) => summarizeWireRequest(request))
  const sessions = await collectSessions(host, sessionIds, eventsList, states)
  const run = {
    id: definition.id,
    tag,
    repeat,
    expected,
    counts: {
      main: model.count(tag, 'main'),
      verifier: model.count(tag, 'verifier'),
    },
    settled,
    elapsedMs,
    sessions,
    offScenarioActions: [],
    modelRequests,
    wireSummaries,
  }
  return run
}

function renderHelp() {
  return [
    'Usage: node scripts/desktop-benchmark.mjs [options]',
    '',
    'Run the real installed Windows Desktop host in an isolated temporary profile.',
    'Options:',
    '  --source <dir>      Frozen plugin source directory. Omit to freeze current src/.',
    '  --label <name>      baseline or candidate (default: candidate).',
    '  --repeats <n>       Repetitions for repeatable scenarios (default: 3).',
    '  --out <file>        Write the sanitized summary JSON to this path.',
    '  --help              Show this help.',
  ].join('\n')
}

async function main() {
  const parsed = parseArgs({
    options: {
      source: { type: 'string' },
      label: { type: 'string', default: 'candidate' },
      repeats: { type: 'string', default: '3' },
      out: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  })
  if (parsed.values.help) {
    console.log(renderHelp())
    return
  }
  const label = parsed.values.label
  const repeats = Math.max(1, Number.parseInt(parsed.values.repeats, 10) || 1)
  const runDir = createRunDirectory(label)
  const runtime = resolveRuntime()
  const versions = readRuntimeVersion(runtime)
  if (versions.dsh !== '0.4.0-rc.1') {
    throw new Error(`This benchmark was validated on DSH 0.4.0-rc.1, but found ${versions.dsh}`)
  }
  let sourceRoot
  let sourceIdentity
  if (parsed.values.source !== undefined) {
    sourceRoot = path.resolve(parsed.values.source)
    sourceIdentity = {
      kind: 'frozen-source',
      name: path.basename(sourceRoot),
      srcTreeSha256: treeHash(sourceRoot),
    }
  } else {
    const frozen = freezeCurrentSource(REPO_ROOT, path.join(runDir, 'frozen-source'))
    sourceRoot = frozen.root
    sourceIdentity = {
      kind: 'frozen-from-worktree',
      name: 'current-worktree',
      srcTreeSha256: frozen.srcTreeSha256,
      captureAttempts: frozen.attempts,
    }
  }
  if (sourceIdentity.srcTreeSha256 === null) {
    throw new Error(`source has no src/ tree: ${sourceRoot}`)
  }
  const plugin = preparePluginPackage({
    sourceRoot,
    repoRoot: REPO_ROOT,
    stagingRoot: runDir,
  })
  // The baseline/candidate identity is computed from the copied frozen source.
  if (plugin.sourceTreeSha256 !== sourceIdentity.srcTreeSha256) {
    throw new Error('source tree changed between snapshot identity and build staging')
  }
  const model = await createLocalModelStub({ runDir, delayMs: 50 })
  const host = new DesktopHost({ runtime, runDir, plugin, modelBaseURL: model.baseURL, label })
  const workspaces = {}
  for (const name of new Set(SCENARIO_DEFINITIONS.map((definition) => definition.workspace))) {
    workspaces[name] = makeWorkspace(path.join(runDir, 'workspaces'), name)
  }
  const scenarios = []
  let startupMs
  let fatalError
  try {
    await host.start()
    startupMs = host.readyAt - host.startedAt
    const pluginList = await host.plugins()
    const fortisLoopRow = pluginList.find(
      (entry) => entry.moduleName === plugin.name || entry.entryId === 'include:fortisloop',
    )
    const prePluginState =
      fortisLoopRow === undefined
        ? { found: false }
        : {
            found: true,
            entryId: fortisLoopRow.entryId,
            enabled: fortisLoopRow.enabled,
            fiberPhase: fortisLoopRow.fiberPhase,
          }
    for (const definition of SCENARIO_DEFINITIONS) {
      if (definition.id === 'standard-disabled') {
        host.writeEnabled(false)
        await new Promise((resolve) => setTimeout(resolve, 1800))
      }
      if (definition.id === 'standard-reenabled') {
        host.writeEnabled(true)
        await new Promise((resolve) => setTimeout(resolve, 1800))
      }
      const repetitions = definition.repeatable ? repeats : 1
      for (let repeat = 0; repeat < repetitions; repeat += 1) {
        const run = await runScenario({ definition, repeat, host, model, variant: plugin, workspaces })
        scenarios.push(buildScenario(definition, run))
      }
    }
    const postPluginList = await host.plugins()
    const postFortisLoopRow = postPluginList.find(
      (entry) => entry.moduleName === plugin.name || entry.entryId === 'include:fortisloop',
    )
    scenarios.push({
      _meta: {
        prePluginState,
        postPluginState:
          postFortisLoopRow === undefined
            ? { found: false }
            : {
                found: true,
                entryId: postFortisLoopRow.entryId,
                enabled: postFortisLoopRow.enabled,
                fiberPhase: postFortisLoopRow.fiberPhase,
              },
        reload: {
          mechanism: 'temporary profile cordis.patch.yml update + live HMR wait',
          waitAfterToggleMs: 1800,
          disableFinalState: scenarios.find((scenario) => scenario.id === 'standard-disabled')?.sessions?.[0]
            ?.status?.finalState,
          reenableFinalState: scenarios.find((scenario) => scenario.id === 'standard-reenabled')
            ?.sessions?.[0]?.status?.finalState,
        },
      },
    })
  } catch (error) {
    fatalError = error instanceof Error ? (error.stack ?? error.message) : String(error)
  } finally {
    await model.close().catch(() => undefined)
    await host.stop().catch(() => undefined)
  }
  const metaEntry = scenarios.find((entry) => entry._meta !== undefined)
  const scenarioRuns = scenarios.filter((entry) => entry._meta === undefined)
  const summary = {
    schemaVersion: 1,
    label,
    generatedAt: new Date().toISOString(),
    source: sourceIdentity,
    plugin: {
      name: plugin.name,
      version: plugin.version,
      engines: plugin.engines,
      sourceTreeSha256: plugin.sourceTreeSha256,
      distTreeSha256: plugin.distTreeSha256,
      hasVerifyTask: plugin.hasVerifyTask,
      hasActionReviewTool: plugin.hasActionReviewTool,
      detectedToolNames: plugin.detectedToolNames,
      assetFallbacks: plugin.assetFallbacks,
      distFileCount: plugin.distFiles.length,
    },
    environment: {
      os: `${os.type()} ${os.release()} (${os.platform()} ${os.arch()})`,
      nodeBenchmark: process.version,
      electron: undefined,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      cpu: `${os.cpus()[0]?.model ?? 'unknown'} (${os.cpus().length} logical CPUs)`,
      memoryGiB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      freeMemoryGiB: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
      dsh: versions.dsh,
      desktop: versions.desktop,
      desktopPackage: versions.desktopName,
    },
    experiment: {
      runtime: 'installed @deepseek-ai/dsh-desktop-host Node-mode process, not a testkit or mocked Host',
      profile:
        'system-temporary DSH_HOME/profiles/desktop with installed base+web+desktop-host bundles and temporary plugin junction',
      model: 'loopback OpenAI-compatible stub (no outbound provider requests)',
      modelBaseURL: model.baseURL,
      provider: 'bench-local',
      modelId: 'bench-model',
      stubbedDelayMs: 50,
      defaultScenarioDelayMs: { main: 35, verifier: 70, title: 5 },
      syntheticUsage: {
        main: syntheticUsage('main'),
        verifier: syntheticUsage('verifier'),
        note: 'provider usage fields are synthetic fixed stub values; not actual token counts or charges',
      },
      repeats,
      workspaceProjectMarker: PROJECT_MARKER,
      titleLlmDisabled: true,
      permissionPreset: 'danger-full-access for isolated temp workspace sessions',
      rawArtifacts:
        'system-temporary run directory only; may include local installation paths, never credentials',
      runDirectoryName: path.basename(runDir),
    },
    startupMs,
    pluginActivation: metaEntry?._meta,
    scenarios: scenarioRuns,
    aggregates: aggregateScenarioGroups(scenarioRuns),
    fatalError,
    stderr: {
      bytes: host.stderrBytes,
      containsFortisLoop: host.stderr.join('').includes('FortisLoop'),
      warningHead: host.stderr
        .join('')
        .split(/\r?\n/)
        .filter((line) => line.includes('warning') || line.includes('pending'))
        .slice(0, 8),
    },
  }
  if (parsed.values.out !== undefined) {
    const outPath = path.resolve(parsed.values.out)
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
  }
  console.log(
    JSON.stringify(
      {
        label,
        pluginVersion: plugin.version,
        sourceTreeSha256: plugin.sourceTreeSha256,
        hasVerifyTask: plugin.hasVerifyTask,
        runDir,
        startupMs,
        fatalError,
        scenarios: scenarioRuns.map((run) => ({
          id: run.id,
          repeat: run.repeat,
          settled: run.settled,
          counts: run.counts,
          statuses: run.sessions.map((session) => ({
            state: session.status?.finalState,
            code: session.status?.finalCode,
            history: session.status?.history?.map((entry) => entry.state),
            childCount: session.childSessions.length,
          })),
          headline: run.headline,
          timing: {
            firstVerificationStartDelayMs: run.timing.firstVerificationStartDelayMs,
            firstVerificationVerdictMs: run.timing.firstVerificationVerdictMs,
            feedbackToNextMainMs: run.timing.feedbackToNextMainMs,
            verdictToNextMainMs: run.timing.verdictToNextMainMs,
            firstPassToSecondVerdictMs: run.timing.firstPassToSecondVerdictMs,
          },
        })),
      },
      null,
      2,
    ),
  )
  if (fatalError !== undefined) process.exitCode = 1
}

main().catch((error) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
  process.exitCode = 1
})
