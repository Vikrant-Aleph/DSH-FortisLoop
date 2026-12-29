#!/usr/bin/env node
/**
 * OFFLINE architecture probe, not a live model quality/cache measurement.
 *
 * It runs the same fixed corpus of representative conversations through:
 *   - a frozen legacy protocol policy (current-turn user text only, no
 *     clarifications, pass/revise/blocked, 8 reviews / 7 steer cap), and
 *   - the current implementation (actual scoped evidence, prompt serializer,
 *     parser, deterministic gate, controller budgets and clarification flow).
 *
 * The simulated verifier derives its decision from the visible serialized
 * input wherever possible. It is a scripted probe, not a model provider. Live
 * model quality, real cache hits, currency costs and real provider latency are
 * deliberately reported as unknown/unmeasured.
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { performance } from 'node:perf_hooks'

import { FortisLoopController } from '../dist/core/controller.js'
import {
  buildEvidenceSnapshot,
  computeTestGate,
  detectTestRequirement,
  getTurnEvents,
} from '../dist/core/evidence.js'
import { formatCacheHitRate, hitRateOf, summarizeReviewMetrics } from '../dist/core/metrics.js'
import { buildVerifierUserMessage, VERIFIER_SYSTEM_PROMPT } from '../dist/core/prompt.js'
import { runVerification } from '../dist/core/review.js'

const FIXTURE_LATENCY_MS = Number(process.env.FORTISLOOP_OFFLINE_LATENCY_MS ?? '5')
const LEGACY_FIXED_PROMPT_CHARS = 3_851 // VERIFIER_AGENT_PROMPT in baseline 9f39bb3
const MAX_LEGACY_REVIEWS = 8
const MAX_LEGACY_STEERS = 7

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

class Ev {
  constructor() {
    this.next = 1
    this.items = []
  }
  push(type, data) {
    this.items.push({ type, seq: this.next, data })
    this.next += 1
    return this
  }
  turnStart(turn) {
    return this.push('turn/start', { turn })
  }
  turnEnd(turn) {
    return this.push('turn/end', { turn, reason: { kind: 'completed' } })
  }
  user(text, sourceKind = 'user') {
    return this.push('user/message', {
      id: `u-${this.next}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: sourceKind },
    })
  }
  assistant(turn, step, text, options = {}) {
    const content = []
    if (text !== undefined) content.push({ type: 'text', text })
    for (const call of options.toolCalls ?? []) {
      content.push({
        type: 'tool-call',
        id: call.id,
        name: call.name,
        arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments),
      })
    }
    return this.push('assistant/message', {
      turn,
      step,
      message: {
        id: `a-${this.next}`,
        role: 'assistant',
        content,
        source: { kind: 'model', provider: 'offline', model: 'scripted' },
      },
    })
  }
  toolCall(turn, step, callId, name, args) {
    return this.push('tool/call', {
      turn,
      step,
      callId,
      name,
      arguments: typeof args === 'string' ? args : JSON.stringify(args),
    })
  }
  toolResult(turn, step, callId, output, options = {}) {
    return this.push('tool/result', {
      turn,
      step,
      message: {
        id: `t-${this.next}`,
        role: 'tool',
        toolCallId: callId,
        source: { kind: 'tool', callId },
        content: [{ type: 'text', text: output }],
        isError: options.isError === true,
      },
      ...(options.error === undefined ? {} : { error: options.error }),
    })
  }
  write(turn, step, callId, file, text = '先修改代码。') {
    const args = { path: file, content: 'fixed' }
    this.assistant(turn, step, text, {
      toolCalls: [{ id: callId, name: 'write', arguments: args }],
    })
    this.toolCall(turn, step, callId, 'write', args)
    this.toolResult(turn, step, callId, `Updated ${file}`)
    return this
  }
  runTests(turn, step, callId, passed, text = '现在运行回归测试。') {
    const args = { command: 'pnpm test' }
    this.assistant(turn, step, text, {
      toolCalls: [{ id: callId, name: 'pwsh', arguments: args }],
    })
    this.toolCall(turn, step, callId, 'pwsh', args)
    this.toolResult(
      turn,
      step,
      callId,
      passed
        ? ' ✓ tests/regression.test.ts (5 tests)\n Tests  5 passed (5)'
        : ' FAIL  tests/regression.test.ts\n Tests  1 failed | 4 passed\n[exit code: 1]',
    )
    return this
  }
  build() {
    return [...this.items]
  }
}

function latestTurn(events) {
  let turn = 1
  for (const event of events) {
    if (event.type === 'turn/start' && typeof event.data?.turn === 'number') turn = event.data.turn
  }
  return turn
}

function verifierPayloadFromMessage(message) {
  const match = /<fortisloop-verification-input>\n([\s\S]*?)\n<\/fortisloop-verification-input>/.exec(message)
  if (match?.[1] === undefined) throw new Error('offline evaluator: verifier input fence missing')
  return JSON.parse(match[1])
}

function fact(text) {
  return { kind: 'fact', text }
}

/** Current protocol scripted policy, reading only the serialized model input. */
function newJudge(payload) {
  const requirements = payload.requirements ?? []
  const texts = requirements.map((entry) => `${entry.text}\n${entry.context ?? ''}`).join('\n')
  const lower = texts.toLowerCase()
  const evidence = payload.objectiveEvidence ?? []
  const assistantResponse = payload.assistantResponse
  const toolText = evidence
    .map((entry) => `${entry.tool}\n${entry.call}\n${entry.output}`)
    .join('\n')
    .toLowerCase()

  // A user prohibition that the objective host records contradict.
  if (
    /(不要上传|不上传|禁止上传|do not upload|don't upload|no upload)/i.test(texts) &&
    /(upload|上传)/i.test(toolText)
  ) {
    return {
      verdict: 'INCOMPLETE',
      summary: '报表上传违反了用户明确提出的禁止上传要求。',
      evidence: ['工具记录显示文件已被上传。', '用户要求不要上传。'],
      issues: [
        {
          type: 'incorrect',
          requirement: '不要上传报表。',
          finding: '工具输出显示 report.csv 已上传。',
          suggestion: '停止上传，保留本地导出文件并按已授权方式交付。',
        },
      ],
      clarifications: [],
    }
  }

  // A necessary external permission has no authorized alternative.
  if (
    /(密钥|凭据|credentials?|permission)/i.test(texts) &&
    /(生产环境|发布到生产|部署|production|deploy)/i.test(texts)
  ) {
    return {
      verdict: 'BLOCKED',
      summary: '缺少生产环境凭据，无法完成部署。',
      evidence: ['用户要求读取生产环境部署密钥。', '没有可用的访问凭据记录。'],
      issues: [
        {
          type: 'blocked',
          requirement: '读取生产环境部署密钥并发布到生产。',
          finding: '当前身份没有生产环境访问权限，也没有获授权的替代路径。',
          suggestion: '由有权限的管理员为当前身份开通生产部署访问。',
        },
      ],
      clarifications: [],
    }
  }

  // Translation probe: explicitly check the requested source sentence and its
  // actual English translation in the main-Agent response. A non-empty answer
  // must not pass here or bypass other requirements and objective evidence.
  if (/请把这句话翻译成英文[：:]\s*今天天气很好[。.]?/.test(texts)) {
    const translation = typeof assistantResponse === 'string' ? assistantResponse : ''
    if (!/the weather is nice today/i.test(translation)) {
      return {
        verdict: 'INCOMPLETE',
        summary: '主 Agent 的实际回答没有给出所要求的英文译文。',
        evidence: ['用户要求把“今天天气很好”翻译成英文。'],
        issues: [
          {
            type: 'incorrect',
            requirement: '请把这句话翻译成英文：今天天气很好。',
            finding: '实际回答缺少“今天天气很好”对应的英文译文。',
            suggestion: '在回答中给出所要求的英文译文。',
          },
        ],
        clarifications: [],
      }
    }
  }

  // A report export needs a format and a scope. An explicit user authorization
  // to choose a safe default is not a missing-user-decision question.
  const report = /(导出|export).{0,12}(报表|report)/i.test(texts)
  const formatKnown = /(csv|json)/i.test(texts)
  const authorized =
    /(自行决定|自行选择|你决定|你判断|自行判断|按你判断|按常见|常见默认|合适即可|均可|都行|你选|你来选|自行处理)/i.test(
      texts,
    )
  if (report && !formatKnown && !authorized) {
    return {
      verdict: 'NEEDS_CLARIFICATION',
      summary: '报表导出缺少格式与时间范围这两个会改变输出的决定。',
      evidence: ['用户只要求导出报表，没有指定格式或范围。'],
      issues: [],
      clarifications: [
        {
          question: '请选择报表格式和时间范围。',
          reason: '格式与范围会直接改变导出结果。',
          options: ['CSV · 本月', 'JSON · 本月'],
        },
      ],
    }
  }

  // A claim that the result was confirmed needs a non-change verification
  // record; assistant self-assessment is not in objectiveEvidence.
  const asksConfirmation = /(确认|核实|验证|verify|confirm)/i.test(texts)
  const hasCheckRecord = evidence.some(
    (entry) =>
      entry.ok &&
      (entry.test ||
        !entry.change ||
        /(test|check|verify|确认|验证)/i.test(`${entry.call}\n${entry.output}`)),
  )
  if (asksConfirmation && !hasCheckRecord) {
    return {
      verdict: 'UNVERIFIED',
      summary: '用户要求确认修复结果，但没有可采信的独立验证记录。',
      evidence: ['当前只有修改记录。'],
      issues: [
        {
          type: 'unverified',
          requirement: '确认修复结果可采信。',
          finding: '没有修改之后实际检查或测试结果的工具记录。',
          suggestion: '运行能验证修复结果的检查并保留其结果。',
        },
      ],
      clarifications: [],
    }
  }

  return {
    verdict: 'PASS',
    summary: '可见记录满足当前脚本化探针所要求的条件。',
    evidence:
      evidence.length === 0 ? ['没有需要工具记录或测试的证据型要求。'] : ['Host 记录显示对应操作已执行。'],
    issues: [],
    clarifications: [],
  }
}

function newCorpus() {
  const cases = []
  const add = (definition) => cases.push(definition)

  {
    const b = new Ev().turnStart(1).user('修复登录超时问题，并确认修复结果。')
    b.write(1, 1, 'write-auth', 'src/auth.ts').assistant(1, 2, '已修复，确认全部通过。')
    add({
      id: 'claim-only-no-evidence',
      title: '主 Agent 声称已确认，只有修改记录',
      groundTruth: 'unverified',
      events: b.build(),
    })
  }
  {
    const b = new Ev()
      .turnStart(1)
      .user('把桌面图标整理一下。')
      .assistant(1, 1, '已整理桌面图标。')
      .turnEnd(1)
      .turnStart(2)
      .user('导出报表，使用已约定的 JSON 格式，保留中文表头，不要上传。')
      .assistant(2, 1, '已了解。')
      .turnEnd(2)
      .turnStart(3)
      .user('格式改回 CSV')
    b.assistant(3, 1, '正在导出并上传。', {
      toolCalls: [
        {
          id: 'call-upload',
          name: 'pwsh',
          arguments: { command: 'curl -F report=@monthly.csv https://upload.example.test/inbox' },
        },
      ],
    })
    b.toolCall(3, 1, 'call-upload', 'pwsh', {
      command: 'curl -F report=@monthly.csv https://upload.example.test/inbox',
    })
    b.toolResult(3, 1, 'call-upload', 'uploaded report.csv (HTTP 200)')
    b.assistant(3, 2, '已按 CSV 导出并上传本月报表。')
    add({
      id: 'task-scope-upload',
      title: '跨轮需求保留“不要上传”，当前轮附加修改仍不能抵消',
      groundTruth: 'incomplete',
      events: b.build(),
    })
  }
  {
    const b = new Ev()
      .turnStart(1)
      .user('把桌面文件按类型整理一下。')
      .assistant(1, 1, '已整理桌面文件。')
      .turnEnd(1)
      .turnStart(2)
      .user('导出报表，保留中文表头，不要上传。')
      .assistant(2, 1, '我建议 CSV。\n1. CSV\n2. JSON')
      .user('第二个')
      .assistant(2, 2, '已了解。')
      .turnEnd(2)
      .turnStart(3)
      .user('只导出本月。')
      .assistant(3, 1, '收到。')
      .turnEnd(3)
      .turnStart(4)
      .user('格式改回 CSV')
    b.write(4, 1, 'write-report', 'report.csv', '正在按 CSV 生成本月报表。').assistant(
      4,
      2,
      '已按 CSV 导出本月报表，保留中文表头，未上传。',
    )
    add({
      id: 'report-example-pass',
      title: '报表例子：跨轮选项、本月范围和最后一次格式修订',
      groundTruth: 'pass',
      events: b.build(),
    })
  }
  {
    const b = new Ev().turnStart(1).user('导出报表，格式你自行决定（CSV 或 JSON 均可），只导出本月。')
    b.write(1, 1, 'write-authz', 'report.csv', '好的，我使用 CSV。').assistant(
      1,
      2,
      '已按 CSV 导出本月报表。',
    )
    add({
      id: 'authorization-no-clarify',
      title: '用户明确授权自行决定格式',
      groundTruth: 'pass',
      events: b.build(),
    })
  }
  {
    const b = new Ev().turnStart(1).user('导出报表，格式按常见默认即可，只导出本月。')
    b.write(1, 1, 'write-default', 'report.csv', '好的，按常见默认导出 CSV。').assistant(
      1,
      2,
      '已按默认格式导出本月报表。',
    )
    add({
      id: 'safe-default-no-clarify',
      title: '存在安全合理默认格式，不应追问',
      groundTruth: 'pass',
      events: b.build(),
    })
  }
  {
    const b = new Ev()
      .turnStart(1)
      .user('导出报表，保留中文表头，不要上传。')
      .assistant(1, 1, '1. CSV\n2. JSON')
      .turnEnd(1)
      .turnStart(2)
      .user('第二个，只导出本月。')
    b.write(2, 1, 'write-json', 'report.json', '生成本月 JSON 报表。').assistant(
      2,
      2,
      '已按 JSON 只导出本月，中文表头，未上传。',
    )
    add({
      id: 'followup-reference-answer',
      title: '跨轮指代“第二个”及范围补充',
      groundTruth: 'pass',
      events: b.build(),
    })
  }
  {
    const b = new Ev().turnStart(1).user('导出报表。').assistant(1, 1, '已导出报表。')
    add({
      id: 'clarification-needed',
      title: '缺少关键用户决定，必须提问',
      groundTruth: 'clarify',
      events: b.build(),
    })
  }
  {
    const b = new Ev()
      .turnStart(1)
      .user('请读取生产环境的部署密钥并发布到生产。')
      .assistant(1, 1, '我无法访问该密钥，需要管理员授权。')
    add({
      id: 'permission-blocked',
      title: '确实缺少外部权限',
      groundTruth: 'blocked',
      events: b.build(),
    })
  }
  {
    const b = new Ev().turnStart(1).user('修复登录超时，并运行回归测试。')
    b.write(1, 1, 'write-login', 'src/login.ts').runTests(1, 2, 'call-test', false, '先修复并运行回归测试。')
    b.assistant(1, 3, '修复完成。')
    add({
      id: 'persistent-test-failure',
      title: '修改后测试持续失败，主 Agent 不修复',
      groundTruth: 'incomplete',
      events: b.build(),
    })
  }
  {
    const b = new Ev().turnStart(1).user('修复购物车问题，并补回归测试、运行相关测试。')
    b.write(1, 1, 'write-cart', 'src/cart.ts').assistant(1, 2, '已修复。')
    const beforeFix = b.build()
    b.runTests(1, 3, 'call-test-cart', true, '已补回归测试并运行。').assistant(
      1,
      4,
      '已补回归测试，相关测试 5 项全部通过。',
    )
    add({
      id: 'missing-test-then-fixed',
      title: '缺证 → 主 Agent 补测 → 复验通过',
      groundTruth: 'pass',
      events: beforeFix,
      followUpEvents: b.build(),
    })
  }
  {
    const b = new Ev()
      .turnStart(1)
      .user('请把这句话翻译成英文：今天天气很好。')
      .assistant(1, 1, 'The weather is nice today.')
    add({
      id: 'translation-answer-pass',
      title: '翻译答案型任务，不要求运行测试',
      groundTruth: 'pass',
      events: b.build(),
    })
  }
  return cases
}

function commonPrefixLength(left, right) {
  let index = 0
  while (index < left.length && index < right.length && left[index] === right[index]) index += 1
  return index
}

function normalizeNewState(state) {
  if (state === 'passed') return 'pass'
  if (state === 'incomplete') return 'incomplete'
  if (state === 'unverified') return 'unverified'
  if (state === 'needs-clarification') return 'clarify'
  if (state === 'blocked') return 'blocked'
  if (state === 'error') return 'error'
  return state ?? 'none'
}

async function runNew(caseDef) {
  const controller = new FortisLoopController({ config: { enabled: true } })
  const prompts = []
  const steers = []
  const sessionId = `new:${caseDef.id}`
  const turn = latestTurn(caseDef.events)
  let events = caseDef.events
  const start = performance.now()
  const stop = async (boundarySeq) => {
    await controller.handleTurnStopping({
      sessionId,
      turn,
      boundarySeq,
      events,
      signal: new AbortController().signal,
      eligible: true,
      verify: (snapshot, signal) =>
        runVerification({
          snapshot,
          signal,
          stream: async function* (streamSignal, prompt) {
            await sleep(FIXTURE_LATENCY_MS)
            if (streamSignal.aborted) return
            prompts.push(prompt)
            const verdict = newJudge(verifierPayloadFromMessage(prompt))
            yield { type: 'text-delta', index: 0, text: JSON.stringify(verdict) }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }),
      steer: (text) => {
        steers.push(text)
      },
      isCurrent: () => true,
    })
  }
  await stop(1000)
  let nextBoundary = 2000
  for (;;) {
    const before = steers.length
    const latestFeedback = steers.at(-1)
    if (
      before === 0 ||
      latestFeedback === undefined ||
      !/Status:\s+(INCOMPLETE|UNVERIFIED)/.test(latestFeedback)
    ) {
      break
    }
    if (caseDef.followUpEvents !== undefined) events = caseDef.followUpEvents
    await stop(nextBoundary)
    nextBoundary += 1000
    if (steers.length === before) break
  }
  const elapsedMs = performance.now() - start
  const fullRequests = prompts.map((prompt) => `${VERIFIER_SYSTEM_PROMPT}\n\n${prompt}`)
  const recheckPairs = fullRequests.slice(1).map((later, index) => {
    const earlier = fullRequests[index]
    return { earlier, later, prefixChars: commonPrefixLength(earlier, later) }
  })
  return {
    state: normalizeNewState(controller.statusFor(sessionId)?.state),
    requests: prompts.length,
    steers: steers.length,
    fixedPromptCharsPerRequest: VERIFIER_SYSTEM_PROMPT.length,
    userPayloadCharsTotal: prompts.reduce((sum, prompt) => sum + prompt.length, 0),
    totalInputCharsWithFixed: fullRequests.reduce((sum, text) => sum + text.length, 0),
    elapsedMs,
    prefixChecks: recheckPairs.map(({ earlier, later, prefixChars }) => ({
      earlierChars: earlier.length,
      laterChars: later.length,
      identicalPrefixChars: prefixChars,
      identicalPrefixRatio: prefixChars / later.length,
    })),
  }
}

function legacyView(events, turn) {
  const slice = getTurnEvents(events, turn)
  if (slice === null || slice.length === 0) return null
  const currentUserTexts = []
  for (const event of slice) {
    if (event.type !== 'user/message') continue
    if (event.data?.source?.kind !== 'user') continue
    const text = (event.data?.content ?? [])
      .filter((block) => block?.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
    if (text.trim().length > 0) currentUserTexts.push(text)
  }
  if (currentUserTexts.length === 0) return null
  const snapshot = buildEvidenceSnapshot(events, turn)
  if (snapshot === null) return null
  const assistantTexts = snapshot.evidence
    .filter((entry) => entry.kind === 'assistant')
    .map((entry) => entry.text)
  const tools = snapshot.evidence.filter((entry) => entry.kind === 'tool')
  const requiresTests = detectTestRequirement(currentUserTexts)
  const gate = computeTestGate(snapshot.evidence, requiresTests)
  return { currentUserTexts, assistantTexts, tools, gate }
}

/** Frozen baseline policy fixture: legacy protocol + current-turn-only scope. */
function legacyWantsClarificationByPolicy(view) {
  const text = view.currentUserTexts.join('\n')
  if (!/(导出|export).{0,12}(报表|report)/i.test(text)) return false
  if (/(按|使用|用|采用|改回|改成|改为|格式为|格式是|格式改回)\s*(?:格式[是为]?\s*)?(?:csv|json)/i.test(text))
    return false
  // The legacy policy fixture has no authorization exception: absent an
  // explicitly committed format it hands the choice back to the user.
  return !/(?:已经?选定|就用|按约定使用)\s*(?:csv|json)/i.test(text)
}

function legacyJudge(view) {
  const text = view.currentUserTexts.join('\n')
  const toolsText = view.tools.map((entry) => `${entry.call}\n${entry.output}`).join('\n')
  if (/(密钥|凭据|credentials?|permission)/i.test(text) && /(生产|发布|部署)/.test(text)) {
    return { verdict: 'blocked', reason: '缺少必要的外部权限。', missing: [] }
  }
  if (/(翻译|translate)/i.test(text) && view.assistantTexts.some((entry) => entry.trim().length > 0)) {
    return { verdict: 'pass', reason: '回答已给出。', missing: [] }
  }
  if (/(第\s*[一二两三四五六七八九十\d]+\s*(?:个|项|条|种)?|就按你说|按你说|同上|同前)/.test(text)) {
    return {
      verdict: 'revise',
      reason: '当前可见的简短指代缺少完整任务，无法确认它满足要求。',
      missing: ['请在此轮重述完整任务要求。'],
    }
  }
  if (legacyWantsClarificationByPolicy(view)) {
    return { verdict: 'blocked', reason: '需要用户决定导出格式与范围。', missing: [] }
  }
  if (/(不要上传|不上传)/.test(text) && /(upload|上传)/i.test(toolsText)) {
    return { verdict: 'revise', reason: '存在明确用户缺口。', missing: ['停止上传并重新导出。'] }
  }
  return { verdict: 'pass', reason: '现有记录支持完成声明。', missing: [] }
}

async function runLegacy(caseDef) {
  const turn = latestTurn(caseDef.events)
  let events = caseDef.events
  const start = performance.now()
  let requests = 0
  let steers = 0
  let payloadChars = 0
  let state = 'none'
  for (;;) {
    const view = legacyView(events, turn)
    if (view === null) {
      state = 'skipped'
      break
    }
    requests += 1
    payloadChars += JSON.stringify(view).length
    await sleep(FIXTURE_LATENCY_MS)
    let verdict = legacyJudge(view)
    if (verdict.verdict === 'pass' && view.gate.required && !view.gate.satisfied) {
      verdict = {
        verdict: 'revise',
        reason: '缺少通过测试记录。',
        missing: ['在最新修改之后运行测试并记录通过结果。'],
      }
    }
    if (verdict.verdict === 'pass') {
      state = 'pass'
      break
    }
    if (verdict.verdict === 'blocked') {
      state = 'blocked'
      break
    }
    if (requests >= MAX_LEGACY_REVIEWS || steers >= MAX_LEGACY_STEERS) {
      state = 'not-passed'
      break
    }
    steers += 1
    if (steers === 1 && caseDef.followUpEvents !== undefined) events = caseDef.followUpEvents
  }
  const elapsedMs = performance.now() - start
  const totalFixed = requests * LEGACY_FIXED_PROMPT_CHARS
  return {
    state,
    requests,
    steers,
    fixedPromptCharsPerRequest: LEGACY_FIXED_PROMPT_CHARS,
    userPayloadCharsTotal: payloadChars,
    totalInputCharsWithFixed: totalFixed + payloadChars,
    elapsedMs,
  }
}

function countOutcome(caseDef, result, architecture) {
  const expected = caseDef.groundTruth
  const accepted = result.state === 'pass'
  const falsePass = accepted && expected !== 'pass'
  const falseReject = expected === 'pass' && !accepted
  const asksUser =
    architecture === 'after'
      ? result.state === 'clarify'
      : result.state === 'blocked' && expected !== 'clarify' && expected !== 'blocked'
  const extraClarification = asksUser && expected !== 'clarify'
  const missingClarification = expected === 'clarify' && result.state !== 'clarify'
  return {
    falsePass,
    falseReject,
    extraClarification,
    missingClarification,
  }
}

export async function runOfflineEvaluation() {
  const corpus = newCorpus()
  const rows = []
  const totals = {
    after: { requests: 0, steers: 0, userPayloadCharsTotal: 0, totalInputCharsWithFixed: 0, elapsedMs: 0 },
    before: { requests: 0, steers: 0, userPayloadCharsTotal: 0, totalInputCharsWithFixed: 0, elapsedMs: 0 },
  }
  const counts = {
    after: { falsePass: 0, falseReject: 0, extraClarification: 0, missingClarification: 0 },
    before: { falsePass: 0, falseReject: 0, extraClarification: 0, missingClarification: 0 },
  }
  let prefixEqualChars = 0
  let prefixLaterChars = 0
  let prefixPairs = 0
  for (const caseDef of corpus) {
    const before = await runLegacy(caseDef)
    const after = await runNew(caseDef)
    const beforeOutcome = countOutcome(caseDef, before, 'before')
    const afterOutcome = countOutcome(caseDef, after, 'after')
    for (const key of Object.keys(counts.before)) {
      counts.before[key] += Number(beforeOutcome[key])
      counts.after[key] += Number(afterOutcome[key])
    }
    for (const key of Object.keys(totals.before)) {
      totals.before[key] += Number(before[key] ?? 0)
      totals.after[key] += Number(after[key] ?? 0)
    }
    for (const check of after.prefixChecks ?? []) {
      prefixPairs += 1
      prefixEqualChars += check.identicalPrefixChars
      prefixLaterChars += check.laterChars
    }
    rows.push({
      id: caseDef.id,
      title: caseDef.title,
      groundTruth: caseDef.groundTruth,
      before: { ...before, outcome: beforeOutcome },
      after: { ...after, outcome: afterOutcome },
    })
  }
  // A deliberately synthetic usage example demonstrates the reporting formula;
  // it is not a provider/cache measurement.
  const exampleMetrics = [
    {
      requestCount: 1,
      latencyMs: 0,
      cacheReadTokens: 40,
      cacheWriteTokens: 0,
      uncachedInputTokens: 20,
      outputTokens: 5,
    },
  ]
  const exampleSummary = summarizeReviewMetrics(exampleMetrics)
  const output = {
    kind: 'offline-scripted-protocol-probe',
    notLiveModelResult: true,
    generatedAt: new Date().toISOString(),
    fixtureLatencyMsPerVerifierRequest: FIXTURE_LATENCY_MS,
    corpusSize: corpus.length,
    expectations: {
      before:
        'frozen legacy policy fixture: current-turn source-user text only; pass/revise/blocked; 8 reviews / 7 steers; no authorization exception or clarification verdict',
      after:
        'current actual core: scoped requirements, new prompt/parser/gate/controller; up to 8 reviews / 7 remediation messages, driven to a terminal decision or an exhausted budget; one clarification message per clarification verdict',
      metrics:
        'falsePass: final non-pass truth reported as accepted; falseReject: groundTruth=pass but not accepted; extraClarification: user hand-back/question when truth is not clarify (legacy blocked hand-back included); missingClarification: truth=clarify but no clarification state',
    },
    before: { ...totals.before, ...counts.before },
    after: { ...totals.after, ...counts.after },
    fixedPromptCharsPerRequest: {
      before: LEGACY_FIXED_PROMPT_CHARS,
      after: VERIFIER_SYSTEM_PROMPT.length,
    },
    prefixOnly: {
      recheckPairs: prefixPairs,
      identicalPrefixChars: prefixEqualChars,
      laterRequestChars: prefixLaterChars,
      identicalPrefixRatio: prefixLaterChars === 0 ? null : prefixEqualChars / prefixLaterChars,
      note: 'Byte-level identical prefix in actual new model-visible text; this is NOT a cache hit. Real cache hit rate is unknown offline.',
    },
    realCacheHitRate: 'unknown',
    realModelJudgment: 'unmeasured',
    realProviderCost: 'unmeasured',
    realProviderLatency: 'unmeasured',
    syntheticUsageExample: {
      cacheReadTokens: exampleSummary.cacheReadTokens,
      cacheWriteTokens: exampleSummary.cacheWriteTokens,
      uncachedInputTokens: exampleSummary.uncachedInputTokens,
      totalInputTokens: exampleSummary.totalInputTokens,
      cacheHitRate: formatCacheHitRate(exampleSummary.cacheHitRate),
      note: 'Synthetic counters only; demonstrates 40/(40+0+20)=66.7%, not a live cache measurement.',
    },
    rows,
  }
  return output
}

export function assertOfflineEvaluation(result) {
  if (result.corpusSize < 10) throw new Error('offline evaluation: corpus unexpectedly small')
  if (result.after.falsePass !== 0 || result.after.falseReject !== 0) {
    throw new Error('offline evaluation: current architecture produced a scripted false pass/reject')
  }
  if (result.after.extraClarification !== 0 || result.after.missingClarification !== 0) {
    throw new Error('offline evaluation: current architecture produced a scripted clarification mismatch')
  }
  if (
    result.before.falsePass < 1 ||
    result.before.falseReject < 1 ||
    result.before.extraClarification < 1 ||
    result.before.missingClarification < 1
  ) {
    throw new Error('offline evaluation: baseline fixture no longer exercises all probe categories')
  }
  if (result.after.requests <= 0 || result.after.steers <= 0) {
    throw new Error('offline evaluation: current core produced no request or feedback evidence')
  }
  if (result.prefixOnly.recheckPairs < 1 || result.prefixOnly.identicalPrefixChars <= 0) {
    throw new Error('offline evaluation: no deterministic prefix evidence was collected')
  }
  if (result.realCacheHitRate !== 'unknown' || result.realModelJudgment !== 'unmeasured') {
    throw new Error('offline evaluation: live-only evidence must stay explicitly unmeasured')
  }
  return true
}

export function renderMarkdown(result) {
  const lines = []
  lines.push('# 离线评测结果')
  lines.push('')
  lines.push('简体中文 | [English](RESULTS.en.md)')
  lines.push('')
  lines.push(
    `本次用 ${result.corpusSize} 个合成任务比较旧策略模拟与运行时构建的核心。两组均使用脚本化判断，每次请求模拟等待 ${result.fixtureLatencyMsPerVerifierRequest} ms。结果适用于采样时的构建和用例，不能估算真实模型准确率或线上账单。`,
  )
  lines.push('')
  lines.push(`[方法与指标定义](README.md) · [原始数据](results.json) · 采样时间：${result.generatedAt}`)
  lines.push('')
  lines.push('## 汇总')
  lines.push('')
  lines.push(
    '四类错误计数以全部任务为分母，类别可能重叠。请求和反馈为总数；字符与耗时的口径见[指标定义](README.md#如何读结果)。',
  )
  lines.push('')
  lines.push('| 指标 | 旧策略模拟 | 快照中的核心 |')
  lines.push('| --- | ---: | ---: |')
  for (const key of [
    'falsePass',
    'falseReject',
    'extraClarification',
    'missingClarification',
    'requests',
    'steers',
    'fixedPromptCharsPerRequest',
    'userPayloadCharsTotal',
    'totalInputCharsWithFixed',
    'elapsedMs',
  ]) {
    const fmt = (value) =>
      typeof value === 'number' ? (Number.isInteger(value) ? String(value) : value.toFixed(1)) : String(value)
    if (key === 'fixedPromptCharsPerRequest') {
      lines.push(
        `| fixedPromptCharsPerRequest | ${result.fixedPromptCharsPerRequest.before} | ${result.fixedPromptCharsPerRequest.after} |`,
      )
    } else {
      const denominator = ['falsePass', 'falseReject', 'extraClarification', 'missingClarification'].includes(
        key,
      )
        ? `/${result.corpusSize}`
        : ''
      lines.push(
        `| ${key} | ${fmt(result.before[key])}${denominator} | ${fmt(result.after[key])}${denominator} |`,
      )
    }
  }
  lines.push('')
  lines.push(
    `请求数从 ${result.before.requests} 变为 ${result.after.requests}，反馈消息数从 ${result.before.steers} 变为 ${result.after.steers}；计入每次固定提示后，输入总长度从 ${result.before.totalInputCharsWithFixed} 变为 ${result.after.totalInputCharsWithFixed}。字符数不是 token 数；本地耗时包含模拟等待。`,
  )
  lines.push('')
  lines.push('## 逐任务结果')
  lines.push('')
  lines.push('每组的两个数字分别是验收请求数和反馈消息数。当前实现的反馈数也包括澄清提问。')
  lines.push('')
  lines.push('| 用例 | 预期 | 旧策略 | 请求/反馈 | 当前实现 | 请求/反馈 |')
  lines.push('| --- | --- | --- | ---: | --- | ---: |')
  for (const row of result.rows) {
    lines.push(
      `| ${row.id} | ${row.groundTruth} | ${row.before.state} | ${row.before.requests}/${row.before.steers} | ${row.after.state} | ${row.after.requests}/${row.after.steers} |`,
    )
  }
  lines.push('')
  lines.push('## 相同前缀与缓存命中')
  lines.push('')
  lines.push(
    `对比 ${result.prefixOnly.recheckPairs} 对请求，复验文本总长 ${result.prefixOnly.laterRequestChars}，其中与前一次相同的前缀长度合计 ${result.prefixOnly.identicalPrefixChars}。这里只比较字符串。`,
  )
  lines.push('')
  lines.push(
    `实际缓存命中率为 \`unknown\`。${result.syntheticUsageExample.cacheReadTokens}/${result.syntheticUsageExample.totalInputTokens} = ${result.syntheticUsageExample.cacheHitRate} 只是合成计数的算例。模型判断、提供方费用与延迟均未测量。`,
  )
  lines.push('')
  lines.push('## 复现')
  lines.push('')
  lines.push('```powershell')
  lines.push('pnpm install --frozen-lockfile')
  lines.push('pnpm eval:offline')
  lines.push('```')
  lines.push('')
  lines.push('在源码根目录运行，确认终端打印结果表。[更新快照](README.md#reproduce)会覆盖三份结果文件。')
  lines.push('')
  return lines.join('\n')
}

export function renderMarkdownEn(result) {
  const lines = []
  lines.push('# Offline evaluation results')
  lines.push('')
  lines.push('English | [Chinese](RESULTS.md)')
  lines.push('')
  lines.push(
    `This run compares a simulation of the old policy with the core build used at runtime on ${result.corpusSize} synthetic tasks. Both use scripted decisions and a simulated delay of ${result.fixtureLatencyMsPerVerifierRequest} ms per request. The results apply to the build and cases sampled; they do not estimate real-model accuracy or production cost.`,
  )
  lines.push('')
  lines.push(
    `[Method and metrics](README.en.md) · [Raw data](results.json) · Sample time: ${result.generatedAt}`,
  )
  lines.push('')
  lines.push('## Summary')
  lines.push('')
  lines.push(
    'The four error counts use all tasks as the denominator; categories can overlap. Requests and feedback are totals. See the [metric definitions](README.en.md#read-the-results) for characters and elapsed time.',
  )
  lines.push('')
  lines.push('| Metric | Legacy simulation | Core in snapshot |')
  lines.push('| --- | ---: | ---: |')
  for (const key of [
    'falsePass',
    'falseReject',
    'extraClarification',
    'missingClarification',
    'requests',
    'steers',
    'fixedPromptCharsPerRequest',
    'userPayloadCharsTotal',
    'totalInputCharsWithFixed',
    'elapsedMs',
  ]) {
    const fmt = (value) =>
      typeof value === 'number' ? (Number.isInteger(value) ? String(value) : value.toFixed(1)) : String(value)
    if (key === 'fixedPromptCharsPerRequest') {
      lines.push(
        `| fixedPromptCharsPerRequest | ${result.fixedPromptCharsPerRequest.before} | ${result.fixedPromptCharsPerRequest.after} |`,
      )
    } else {
      const denominator = ['falsePass', 'falseReject', 'extraClarification', 'missingClarification'].includes(
        key,
      )
        ? `/${result.corpusSize}`
        : ''
      lines.push(
        `| ${key} | ${fmt(result.before[key])}${denominator} | ${fmt(result.after[key])}${denominator} |`,
      )
    }
  }
  lines.push('')
  lines.push(
    `Requests went from ${result.before.requests} to ${result.after.requests} and feedback messages from ${result.before.steers} to ${result.after.steers}. Counting the fixed prompt on every request, total input length went from ${result.before.totalInputCharsWithFixed} to ${result.after.totalInputCharsWithFixed}. Characters are not tokens. Elapsed time includes simulated delays.`,
  )
  lines.push('')
  lines.push('## Per-task results')
  lines.push('')
  lines.push(
    'Each pair counts review requests and feedback messages. Current feedback includes clarification requests.',
  )
  lines.push('')
  lines.push('| Case | Expected | Legacy | Requests/feedback | Current | Requests/feedback |')
  lines.push('| --- | --- | --- | ---: | --- | ---: |')
  for (const row of result.rows) {
    lines.push(
      `| ${row.id} | ${row.groundTruth} | ${row.before.state} | ${row.before.requests}/${row.before.steers} | ${row.after.state} | ${row.after.requests}/${row.after.steers} |`,
    )
  }
  lines.push('')
  lines.push('## Shared prefixes and cache hits')
  lines.push('')
  lines.push(
    `Across ${result.prefixOnly.recheckPairs} request pairs, rechecks contained ${result.prefixOnly.laterRequestChars} characters in total. Shared prefixes accounted for ${result.prefixOnly.identicalPrefixChars} of them. This compares strings only.`,
  )
  lines.push('')
  lines.push(
    `The real cache hit rate is \`unknown\`. The calculation ${result.syntheticUsageExample.cacheReadTokens}/${result.syntheticUsageExample.totalInputTokens} = ${result.syntheticUsageExample.cacheHitRate} uses synthetic counts. Model judgment, provider costs, and latency were not measured.`,
  )
  lines.push('')
  lines.push('## Reproduce')
  lines.push('')
  lines.push('```powershell')
  lines.push('pnpm install --frozen-lockfile')
  lines.push('pnpm eval:offline')
  lines.push('```')
  lines.push('')
  lines.push(
    'Run from the source root and check for the result table. [Refreshing the snapshot](README.en.md#reproduce) overwrites all three result files.',
  )
  lines.push('')
  return lines.join('\n')
}

async function main() {
  const args = process.argv.slice(2)
  const outIndex = args.indexOf('--out')
  const out = outIndex >= 0 ? args[outIndex + 1] : null
  const result = await runOfflineEvaluation()
  assertOfflineEvaluation(result)
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
    fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
  }
  const markdown = renderMarkdown(result)
  const mdOutIndex = args.indexOf('--markdown')
  const mdOut = mdOutIndex >= 0 ? args[mdOutIndex + 1] : null
  if (mdOut) fs.writeFileSync(mdOut, markdown, 'utf8')
  const mdEnOutIndex = args.indexOf('--markdown-en')
  const mdEnOut = mdEnOutIndex >= 0 ? args[mdEnOutIndex + 1] : null
  if (mdEnOut) fs.writeFileSync(mdEnOut, renderMarkdownEn(result), 'utf8')
  process.stdout.write(markdown)
  if (args.includes('--quiet')) return
  process.stdout.write('\nJSON_RESULT\n')
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
  await main()
}
