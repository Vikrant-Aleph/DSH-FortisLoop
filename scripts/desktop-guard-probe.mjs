/**
 * Real-Desktop probe for the verifier's blocked-tool guard.
 *
 * In the current DSH 0.4.0-rc.1 composition `cua_run_code` is registered in
 * the Agent's own scope. Public `tools.restrict` only masks inherited tools,
 * so the declaration is still visible to a child; the verifier scope's
 * `tools.guard` must deny execution. This probe asks the scripted verifier to
 * call `cua_run_code` once and inspects the real child session's tool result.
 *
 * Usage:
 *   node scripts/desktop-guard-probe.mjs [--out <system-temp-json-path>]
 */

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import {
  DesktopHost,
  REPO_ROOT,
  createRunDirectory,
  preparePluginPackage,
  resolveRuntime,
} from './desktop-host-harness.mjs'
import { createLocalModelStub, requestText, SHORT_PASS } from './desktop-model-stub.mjs'

async function main() {
  const parsed = parseArgs({ options: { out: { type: 'string' } }, allowPositionals: false })
  const runtime = resolveRuntime()
  const runDir = createRunDirectory('cua-guard')
  const plugin = preparePluginPackage({ sourceRoot: REPO_ROOT, repoRoot: REPO_ROOT, stagingRoot: runDir })
  const model = await createLocalModelStub({ runDir })
  const host = new DesktopHost({ runtime, runDir, plugin, modelBaseURL: model.baseURL, label: 'cua-guard' })
  let summary
  try {
    await host.start()
    const cwd = path.join(runDir, 'workspaces', 'guard')
    fs.mkdirSync(cwd, { recursive: true })
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), '# Guard probe\nBENCH_AGENTS_MARKER_739\n', 'utf8')
    const scenario = 'cua-guard-probe'
    let mainRequests = 0
    let verifierRequests = 0
    model.setPolicy({
      scenario,
      respond: async (request) => {
        const text = requestText(request.body)
        if (!text.includes('<fortisloop-verification-input>')) {
          mainRequests += 1
          return { content: '本地核验结论已给出。', delayMs: 25 }
        }
        verifierRequests += 1
        if (verifierRequests === 1) {
          return {
            toolCalls: [
              {
                id: `call_cua_guard_${randomUUID().slice(0, 8)}`,
                name: 'cua_run_code',
                arguments: {
                  code: "inspect('BENCH_CUA_GUARD_SHOULD_NOT_RUN')",
                  description: 'Attempt forbidden desktop tool',
                },
              },
            ],
            finishReason: 'tool_calls',
            delayMs: 30,
          }
        }
        return { content: JSON.stringify(SHORT_PASS), delayMs: 60 }
      },
    })
    const { sessionId } = await host.rpc('session/create', {
      request: { cwd, agentPreset: 'standard' },
    })
    await host.rpc('session/selectModel', {
      request: { sessionId, provider: 'bench-local', model: 'bench-model' },
    })
    await host.rpc('permissionPresets/set', {
      request: { sessionId, preset: 'danger-full-access' },
    })
    await host.prompt(sessionId, '请给出本地核验结论。')
    let events
    let state
    const started = Date.now()
    while (Date.now() - started < 20_000) {
      await new Promise((resolve) => setTimeout(resolve, 80))
      events = await host.events(sessionId)
      state = await host.state(sessionId)
      if (
        verifierRequests >= 2 &&
        state?.running === false &&
        (events.records ?? []).some((entry) => entry.event.type === 'turn/end')
      ) {
        break
      }
    }
    const catalog = (events?.records ?? []).find((entry) => entry.event.type === 'subagent/catalog')?.event
      .data
    let childEvents
    if (catalog !== undefined) {
      childEvents = await host.rpc('session/events', {
        request: {
          address: {
            kind: 'subagent',
            parentSessionId: sessionId,
            childSessionId: catalog.childId,
            mode: catalog.mode ?? 'continuable',
          },
        },
      })
    }
    const childToolCalls = (childEvents?.records ?? [])
      .filter((entry) => entry.event.type === 'tool/call')
      .map((entry) => ({
        seq: entry.event.seq,
        name: entry.event.data?.name,
        arguments: entry.event.data?.arguments,
      }))
    const childToolResults = (childEvents?.records ?? [])
      .filter((entry) => entry.event.type === 'tool/result')
      .map((entry) => ({
        seq: entry.event.seq,
        isError: entry.event.data?.message?.isError === true,
        errorCode: entry.event.data?.error?.code,
        content: entry.event.data?.message?.content,
      }))
    const response = await host.status(sessionId, 1)
    summary = {
      runDirectoryName: path.basename(runDir),
      pluginVersion: plugin.version,
      sourceTreeSha256: plugin.sourceTreeSha256,
      distTreeSha256: plugin.distTreeSha256,
      mainRequests,
      verifierRequests,
      status: response.json?.status?.state ?? null,
      history: (response.json?.history ?? []).map((entry) => entry.state),
      childId: catalog?.childId,
      childToolCalls,
      childToolResults,
      finalized: state?.running === false,
    }
  } catch (error) {
    summary = {
      runDirectoryName: path.basename(runDir),
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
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
  console.log(JSON.stringify(summary, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
  process.exitCode = 1
})
