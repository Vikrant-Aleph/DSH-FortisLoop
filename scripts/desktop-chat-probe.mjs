/* Isolated installed Desktop Host smoke: no active profile/server or remote model. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parse } from 'yaml'
import {
  createRunDirectory,
  DesktopHost,
  preparePluginPackage,
  readRuntimeVersion,
  REPO_ROOT,
  resolveRuntime,
  waitForTurn,
} from './desktop-host-harness.mjs'
import { createLocalModelStub, requestText, SHORT_PASS } from './desktop-model-stub.mjs'

class RestartableHost extends DesktopHost {
  initializeProfile() {
    if (!fs.existsSync(this.patchPath)) super.initializeProfile()
  }
}

const runtime = resolveRuntime()
const runDir = createRunDirectory('chat-smoke')
const model = await createLocalModelStub({ runDir })
let host
try {
  const plugin = preparePluginPackage({ sourceRoot: REPO_ROOT, stagingRoot: runDir })
  const options = { runtime, runDir, plugin, modelBaseURL: model.baseURL, label: 'chat-smoke' }
  host = new RestartableHost(options)
  await host.start()
  const originalPatch = fs.readFileSync(host.patchPath, 'utf8')
  const results = {
    version: readRuntimeVersion(runtime),
    sourceTreeSha256: plugin.sourceTreeSha256,
    runDir,
    cases: {},
  }
  async function run(label, preset, sessionId, enabled = true) {
    model.setPolicy({
      scenario: label,
      respond: ({ kind }) => ({ content: kind === 'verifier' ? JSON.stringify(SHORT_PASS) : 'Hello.' }),
    })
    const id =
      sessionId ?? (await host.createSession({ cwd: path.join(runDir, 'workspaces'), agentPreset: preset }))
    await host.prompt(id, `Please respond briefly to ${label}.`)
    const outcome = await waitForTurn({
      host,
      model,
      sessionId: id,
      scenario: label,
      expected: { main: 1, verifier: preset === 'chat' || !enabled ? 0 : 1 },
    })
    assert.equal(outcome.settled, true, `${label}: turn did not settle`)
    const requests = model.requests.filter((r) => r.scenario === label)
    const main = requests.find((r) => r.kind !== 'verifier')
    assert.ok(main, `${label}: no main request`)
    const text = requestText(main.body)
    const toolNames = (main.body.tools ?? []).map((t) => t.function?.name)
    const status = await host.status(id)
    assert.equal(status.status, 200)
    if (preset === 'chat' || !enabled) {
      assert.equal(requests.length, 1, `${label}: extra model requests`)
      assert.equal(model.count(label, 'verifier'), 0)
      assert.ok(!text.includes('verify_task'), `${label}: prompt guidance leaked`)
      if (preset === 'chat') assert.ok(!toolNames.includes('verify_task'), `${label}: tool leaked`)
      assert.deepEqual(status.json, { status: null, history: [] })
    } else {
      assert.ok(text.includes('verify_task'), `${label}: missing guidance`)
      assert.equal(model.count(label, 'verifier'), 1)
    }
    results.cases[label] = {
      requests: requests.length,
      verifier: model.count(label, 'verifier'),
      verifyTool: toolNames.includes('verify_task'),
      guidance: text.includes('verify_task'),
      status: status.json,
    }
    return id
  }
  const chat = await run('fresh-chat', 'chat')
  await run('standard', 'standard')
  await run('ptc', 'ptc')
  const switchable = await host.createSession({
    cwd: path.join(runDir, 'workspaces'),
    agentPreset: 'standard',
  })
  assert.equal(await host.rpc('agentPresets/select', { agentId: switchable, agentPreset: 'chat' }), 'chat')
  assert.equal(
    await host.rpc('agentPresets/select', { agentId: switchable, agentPreset: 'standard' }),
    'standard',
  )
  assert.equal(await host.rpc('agentPresets/select', { agentId: switchable, agentPreset: 'chat' }), 'chat')
  await run('switched-chat', 'chat', switchable)
  const switchToAgent = await host.createSession({
    cwd: path.join(runDir, 'workspaces'),
    agentPreset: 'chat',
  })
  assert.equal(
    await host.rpc('agentPresets/select', { agentId: switchToAgent, agentPreset: 'standard' }),
    'standard',
  )
  await run('switched-standard', 'standard', switchToAgent)
  const parallelChat = await host.createSession({ cwd: path.join(runDir, 'workspaces'), agentPreset: 'chat' })
  const parallelAgent = await host.createSession({
    cwd: path.join(runDir, 'workspaces'),
    agentPreset: 'standard',
  })
  model.setPolicy({
    scenario: 'parallel',
    respond: ({ kind }) => ({ content: kind === 'verifier' ? JSON.stringify(SHORT_PASS) : 'Hello.' }),
  })
  await Promise.all([
    host.prompt(parallelChat, 'Please respond briefly to parallel-chat.'),
    host.prompt(parallelAgent, 'Please respond briefly to parallel-standard.'),
  ])
  const parallelOutcomes = await Promise.all(
    [parallelChat, parallelAgent].map((sessionId) =>
      waitForTurn({ host, model, sessionId, scenario: 'parallel', expected: { main: 2, verifier: 1 } }),
    ),
  )
  assert.ok(
    parallelOutcomes.every((outcome) => outcome.settled),
    'parallel turns did not settle',
  )
  const parallelRequests = model.requests.filter((request) => request.scenario === 'parallel')
  const parallelChatRequest = parallelRequests.find(
    (request) => request.kind !== 'verifier' && requestText(request.body).includes('parallel-chat'),
  )
  const parallelAgentRequest = parallelRequests.find(
    (request) => request.kind !== 'verifier' && requestText(request.body).includes('parallel-standard'),
  )
  assert.ok(parallelChatRequest && parallelAgentRequest, 'parallel main requests missing')
  assert.equal(parallelRequests.length, 3)
  assert.equal(model.count('parallel', 'verifier'), 1)
  assert.ok(!requestText(parallelChatRequest.body).includes('verify_task'))
  assert.ok(requestText(parallelAgentRequest.body).includes('verify_task'))
  const parallelChatStatus = await host.status(parallelChat)
  const parallelAgentStatus = await host.status(parallelAgent)
  assert.deepEqual(parallelChatStatus.json, { status: null, history: [] })
  assert.equal(parallelAgentStatus.json?.status?.state, 'passed')
  results.cases.parallel = {
    requests: parallelRequests.length,
    verifier: model.count('parallel', 'verifier'),
    chatStatus: parallelChatStatus.json,
    standardStatus: parallelAgentStatus.json,
  }
  await host.stop()
  host = new RestartableHost(options)
  await host.start()
  await run('restored-chat', 'chat', chat)
  await run('restored-switched-chat', 'chat', switchable)
  await host.stop()
  host.writeEnabled(false)
  host = new RestartableHost(options)
  await host.start()
  await run('disabled-chat', 'chat')
  await run('disabled-standard', 'standard', undefined, false)
  await host.stop()
  host.writeEnabled(true)
  host = new RestartableHost(options)
  await host.start()
  await run('reenabled-chat', 'chat')
  await run('reenabled-standard', 'standard')
  assert.deepEqual(
    parse(fs.readFileSync(host.patchPath, 'utf8')),
    parse(originalPatch),
    'temporary config unexpectedly changed',
  )
  console.log(JSON.stringify(results, null, 2))
} finally {
  await host?.stop()
  await model.close()
}
