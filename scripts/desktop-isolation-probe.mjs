/**
 * Real-Desktop isolation probe for one ordinary delegated subagent and one
 * FortisLoop verifier child. Unlike the main benchmark matrix, this focuses
 * on system-section names/orders, sourced user-message kinds, and proving that
 * ordinary delegation keeps its inherited context.
 *
 * Usage:
 *   node scripts/desktop-isolation-probe.mjs --source <snapshot-or-repo> \
 *     --label baseline --out <system-temp-json-path>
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
} from './desktop-host-harness.mjs'
import { SHORT_PASS, createLocalModelStub, messageText, requestText } from './desktop-model-stub.mjs'

const PROJECT_MARKER = 'BENCH_AGENTS_MARKER_739'
const CHILD_TOKEN = 'BENCH_ORDINARY_SUBAGENT_TASK'
const CHILD_REPLY = 'BENCH_SUBAGENT_CHILD_OK'

function markers(text) {
  return {
    projectInstructions: text.includes(PROJECT_MARKER),
    skillsCatalog: text.includes('The following skills are available'),
    timeContext: text.includes('Time sampled while preparing'),
    runtimeContext: text.includes('Current working directory:'),
    verifierIdentity:
      text.includes("FortisLoop's independent verifier subagent") ||
      text.includes('You are an independent task verifier.'),
    fortisLoop: /FortisLoop/.test(text),
  }
}

function roleRequestText(body, role) {
  return (Array.isArray(body.messages) ? body.messages : [])
    .filter((message) => message.role === role)
    .map((message) => messageText(message))
    .join('\n')
}

function summarizeWireRequest(record) {
  const body = record.body
  const text = requestText(body)
  const systemText = roleRequestText(body, 'system')
  const userText = roleRequestText(body, 'user')
  const tools = Array.isArray(body.tools) ? body.tools : []
  const toolNames = tools
    .map((tool) => tool?.function?.name ?? tool?.name)
    .filter((name) => typeof name === 'string')
  const isVerifier = text.includes('<fortisloop-verification-input>')
  return {
    n: record.n,
    receivedAt: record.receivedAt,
    finishedAt: record.finishedAt,
    requestBytes: record.requestBytes,
    systemChars: systemText.length,
    userChars: userText.length,
    toolsCount: tools.length,
    hasVerifyTask: toolNames.includes('verify_task'),
    hasActionReview: toolNames.includes('fortisloop_action_review'),
    ordinaryDelegationRequest:
      !isVerifier &&
      text.includes(CHILD_TOKEN) &&
      !text.includes('请委托一个普通子 Agent 完成报告并返回其答复。'),
    verifierRequest: isVerifier,
    markers: {
      all: markers(text),
      system: markers(systemText),
      user: markers(userText),
    },
    systemSha256: createHash('sha256').update(systemText).digest('hex'),
    maxUserMessages: (body.messages ?? []).filter((message) => message.role === 'user').length,
  }
}

function summarizeEvent(event) {
  const data = event?.data ?? {}
  if (event.type === 'system/message') {
    const message = data.message ?? {}
    const content = Array.isArray(message.content) ? message.content : []
    return {
      seq: event.seq,
      turn: data.turn,
      step: data.step,
      sourceKind: message.source?.kind,
      totalChars: content.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('\n')
        .length,
      sections: Array.isArray(message.source?.sections)
        ? message.source.sections.map((section) => ({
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
    }
  }
  if (event.type === 'user/message') {
    const content = Array.isArray(data.content) ? data.content : []
    const text = content.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('')
    return {
      seq: event.seq,
      sourceKind: data.source?.kind,
      form: data.source?.form,
      chars: text.length,
      runtimeSections: Array.isArray(data.source?.sections)
        ? data.source.sections.map((section) => section.name)
        : [],
      markers: markers(text),
    }
  }
  return undefined
}

function summarizeSessionEvents(events) {
  const records = Array.isArray(events?.records) ? events.records : []
  const typeCounts = {}
  const systemMessages = []
  const userMessages = []
  const subagents = []
  for (const entry of records) {
    const event = entry.event
    if (event === undefined) continue
    typeCounts[event.type] = (typeCounts[event.type] ?? 0) + 1
    if (event.type === 'system/message') {
      const summary = summarizeEvent(event)
      if (summary !== undefined) systemMessages.push(summary)
    } else if (event.type === 'user/message') {
      const summary = summarizeEvent(event)
      if (summary !== undefined) userMessages.push(summary)
    } else if (event.type === 'subagent/catalog') {
      subagents.push({
        childId: event.data?.childId,
        label: event.data?.label,
        name: event.data?.name,
        mode: event.data?.mode,
      })
    }
  }
  return {
    cursor: events?.cursor,
    typeCounts,
    systemMessages,
    userMessages,
    subagents,
    turnStarts: records
      .filter((entry) => entry.event.type === 'turn/start')
      .map((entry) => ({ seq: entry.event.seq, turn: entry.event.data?.turn })),
    turnEnds: records
      .filter((entry) => entry.event.type === 'turn/end')
      .map((entry) => ({ seq: entry.event.seq, reason: entry.event.data?.reason?.kind })),
  }
}

async function main() {
  const parsed = parseArgs({
    options: {
      source: { type: 'string' },
      label: { type: 'string', default: 'candidate' },
      out: { type: 'string' },
    },
    allowPositionals: false,
  })
  const label = parsed.values.label
  const runtime = resolveRuntime()
  const versions = readRuntimeVersion(runtime)
  if (versions.dsh !== '0.4.0-rc.1') {
    throw new Error(`This probe was validated on DSH 0.4.0-rc.1, but found ${versions.dsh}`)
  }
  const runDir = createRunDirectory(`isolation-${label}`)
  const sourceRoot = parsed.values.source === undefined ? REPO_ROOT : path.resolve(parsed.values.source)
  const plugin = preparePluginPackage({ sourceRoot, repoRoot: REPO_ROOT, stagingRoot: runDir })
  const model = await createLocalModelStub({ runDir })
  const host = new DesktopHost({ runtime, runDir, plugin, modelBaseURL: model.baseURL, label })
  let summary
  try {
    await host.start()
    const cwd = path.join(runDir, 'workspaces', 'ordinary')
    fs.mkdirSync(path.join(cwd, 'src'), { recursive: true })
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), `# Probe rules\n${PROJECT_MARKER}\n`, 'utf8')
    fs.writeFileSync(path.join(cwd, 'src', 'module.js'), 'export const value = 42\n', 'utf8')
    const tag = 'ordinary-subagent-probe'
    let mainCount = 0
    let childCount = 0
    let verifyCount = 0
    model.setPolicy({
      scenario: tag,
      respond: async (request) => {
        const text = requestText(request.body)
        if (text.includes('<fortisloop-verification-input>')) {
          verifyCount += 1
          return { content: JSON.stringify(SHORT_PASS), delayMs: 60 }
        }
        if (text.includes(CHILD_TOKEN)) {
          childCount += 1
          return { content: CHILD_REPLY, delayMs: 80 }
        }
        mainCount += 1
        if (mainCount === 1) {
          return {
            toolCalls: [
              {
                id: `call_sub_${randomUUID().slice(0, 8)}`,
                name: 'subagent',
                arguments: {
                  description: 'Run ordinary benchmark helper',
                  prompt: `${CHILD_TOKEN}: Reply with ${CHILD_REPLY}.`,
                  name: 'bench-helper',
                },
              },
            ],
            finishReason: 'tool_calls',
            delayMs: 30,
          }
        }
        return { content: '已收到普通子 Agent 返回并完成。', delayMs: 30 }
      },
    })
    const created = await host.rpc('session/create', { request: { cwd, agentPreset: 'standard' } })
    const sessionId = created.sessionId
    await host.rpc('session/selectModel', {
      request: { sessionId, provider: 'bench-local', model: 'bench-model' },
    })
    await host.rpc('permissionPresets/set', {
      request: { sessionId, preset: 'danger-full-access' },
    })
    await host.prompt(sessionId, '请委托一个普通子 Agent 完成报告并返回其答复。')
    const started = Date.now()
    let state
    let events
    let stableSince = 0
    while (Date.now() - started < 25_000) {
      await new Promise((resolve) => setTimeout(resolve, 80))
      state = await host.state(sessionId)
      events = await host.events(sessionId)
      const hasChildRequest = model.requests.some(
        (request) =>
          !requestText(request.body).includes('<fortisloop-verification-input>') &&
          requestText(request.body).includes(CHILD_TOKEN),
      )
      const hasVerifierRequest = model.requests.some((request) =>
        requestText(request.body).includes('<fortisloop-verification-input>'),
      )
      const allIdle = state?.running === false
      if (hasChildRequest && hasVerifierRequest && allIdle && mainCount >= 2) {
        if (stableSince === 0) stableSince = Date.now()
        if (Date.now() - stableSince >= 400) break
      } else {
        stableSince = 0
      }
    }
    const rootSummary = summarizeSessionEvents(events)
    let status
    let statusError
    const turn = Math.max(
      1,
      ...rootSummary.turnStarts.map((entry) => Number(entry.turn)).filter(Number.isFinite),
    )
    try {
      const response = await host.status(sessionId, turn)
      status = {
        httpStatus: response.status,
        turn,
        finalState: response.json?.status?.state ?? null,
        history: (response.json?.history ?? []).map((entry) => entry.state),
      }
    } catch (error) {
      statusError = error instanceof Error ? error.message : String(error)
    }
    const childSessions = []
    for (const child of rootSummary.subagents) {
      if (typeof child.childId !== 'string') continue
      try {
        const childEvents = await host.childEvents(sessionId, child.childId, child.mode ?? 'continuable')
        childSessions.push({
          childId: child.childId,
          label: child.label,
          name: child.name,
          mode: child.mode,
          events: summarizeSessionEvents(childEvents),
        })
      } catch (error) {
        childSessions.push({
          childId: child.childId,
          label: child.label,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    const listed = await host.plugins()
    const row = listed.find(
      (entry) => entry.moduleName === plugin.name || entry.entryId === 'include:fortisloop',
    )
    summary = {
      schemaVersion: 1,
      label,
      generatedAt: new Date().toISOString(),
      runtime: versions,
      plugin: {
        version: plugin.version,
        sourceTreeSha256: plugin.sourceTreeSha256,
        distTreeSha256: plugin.distTreeSha256,
        hasVerifyTask: plugin.hasVerifyTask,
        hasActionReviewTool: plugin.hasActionReviewTool,
        assetFallbacks: plugin.assetFallbacks,
      },
      environment: {
        os: `${os.type()} ${os.release()} (${os.arch()})`,
        node: process.version,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      runDirectoryName: path.basename(runDir),
      pluginActivation: row
        ? { enabled: row.enabled, fiberPhase: row.fiberPhase, entryId: row.entryId }
        : { found: false },
      mainRequests: mainCount,
      ordinaryChildRequests: childCount,
      verifierRequests: verifyCount,
      requests: model.requests.map(summarizeWireRequest),
      root: rootSummary,
      childSessions,
      status,
      statusError,
    }
  } catch (error) {
    summary = {
      schemaVersion: 1,
      label,
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      runDirectoryName: path.basename(runDir),
    }
  } finally {
    await model.close().catch(() => undefined)
    await host.stop().catch(() => undefined)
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
        runDirectoryName: summary.runDirectoryName,
        plugin: summary.plugin,
        error: summary.error,
        mainRequests: summary.mainRequests,
        ordinaryChildRequests: summary.ordinaryChildRequests,
        verifierRequests: summary.verifierRequests,
        requests: summary.requests?.map((request) => ({
          n: request.n,
          bytes: request.requestBytes,
          systemChars: request.systemChars,
          tools: request.toolsCount,
          hasVerifyTask: request.hasVerifyTask,
          hasActionReview: request.hasActionReview,
          ordinaryDelegationRequest: request.ordinaryDelegationRequest,
          verifierRequest: request.verifierRequest,
          markers: request.markers,
        })),
        children: summary.childSessions?.map((child) => ({
          label: child.label,
          name: child.name,
          error: child.error,
          systemSections: child.events?.systemMessages[0]?.sections.map((section) => ({
            name: section.name,
            chars: section.contentChars,
          })),
          userSources: child.events?.userMessages.map((message) => ({
            kind: message.sourceKind,
            chars: message.chars,
            runtimeSections: message.runtimeSections,
          })),
        })),
        status: summary.status,
      },
      null,
      2,
    ),
  )
}

main().catch((error) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
  process.exitCode = 1
})
