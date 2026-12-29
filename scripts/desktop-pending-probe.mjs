/* Isolated actual Desktop Host native/PTC transport probe; all model output is scripted. */
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  createRunDirectory,
  DesktopHost,
  preparePluginPackage,
  REPO_ROOT,
  resolveRuntime,
  waitForTurn,
} from './desktop-host-harness.mjs'
import { createLocalModelStub, messageText, requestText, SHORT_PASS } from './desktop-model-stub.mjs'

const runtime = resolveRuntime()
const runDir = createRunDirectory('pending-transport')
const model = await createLocalModelStub({ runDir })
let host
try {
  const plugin = preparePluginPackage({ sourceRoot: REPO_ROOT, stagingRoot: runDir })
  host = new DesktopHost({ runtime, runDir, plugin, modelBaseURL: model.baseURL, label: 'pending-transport' })
  await host.start()
  for (const preset of ['standard', 'ptc']) {
    const proposal = `Send the authorized ${preset} fixture message to its local target.`
    let main = 0
    model.setPolicy({
      scenario: preset,
      respond: ({ body, kind }) => {
        if (kind === 'verifier') {
          const match = /<fortisloop-verification-input>\n([\s\S]*?)\n<\/fortisloop-verification-input>/.exec(
            requestText(body),
          )
          assert.ok(match, 'verifier input missing')
          const input = JSON.parse(match[1])
          if (input.scope?.stage !== 'pre-action') return { content: JSON.stringify(SHORT_PASS) }
          assert.deepEqual(input.pendingAction, { description: proposal })
          return {
            content: JSON.stringify({
              result: SHORT_PASS,
              stageAssessment: {
                kind: 'pre-action-ready',
                operationKey: input.scope.operationKey,
                observationSeqs: (input.operationObservations ?? []).map((item) => item.seq),
              },
            }),
          }
        }
        if (kind !== 'main') return { content: 'Fixture' }
        if (main++ === 0) {
          const call =
            preset === 'ptc'
              ? {
                  name: 'run_code',
                  arguments: {
                    code: `inspect(await tools.verify_task(${JSON.stringify({ pending_action: proposal })}));`,
                    description: 'Verify fixture proposal',
                  },
                }
              : { name: 'verify_task', arguments: { pending_action: proposal } }
          return { toolCalls: [call] }
        }
        return { content: 'Fixture completed without an external action.' }
      },
    })
    const sessionId = await host.createSession({ cwd: path.join(runDir, 'workspaces'), agentPreset: preset })
    await host.prompt(sessionId, `Check this authorized fixture operation before acting: ${proposal}`)
    const outcome = await waitForTurn({
      host,
      model,
      sessionId,
      scenario: preset,
      expected: { main: 2, verifier: 2 },
    })
    assert.equal(outcome.settled, true, `${preset}: did not settle`)
    const calls = model.requests.filter((item) => item.scenario === preset)
    const reviews = calls.filter((item) => item.kind === 'verifier')
    assert.equal(reviews.length, 2, `${preset}: expected active and completion verifier requests`)
    const laterMain = calls.filter((item) => item.kind === 'main')[1]
    const toolText = laterMain.body.messages
      .filter((item) => item.role === 'tool')
      .map(messageText)
      .join('\n')
    assert.ok(toolText.includes('"verdict":"PASS"'), `${preset}: no public PASS tool result: ${toolText}`)
    for (const key of ['summary', 'evidence', 'issues', 'clarifications'])
      assert.ok(toolText.includes(`"${key}"`))
    assert.ok(!toolText.includes('stageAssessment'), `${preset}: private metadata leaked`)
    process.stdout.write(
      `${preset}: pending proposal reached real verifier; five-field PASS returned; completion reviewed\n`,
    )
  }
} finally {
  if (host !== undefined) await host.stop()
  await model.close()
}
