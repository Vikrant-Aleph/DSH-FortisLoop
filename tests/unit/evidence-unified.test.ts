import { describe, expect, it } from 'vitest'
import {
  buildVerificationSnapshot,
  canReusePass,
  computeEvidenceFingerprint,
  detectIrreversibleRequirement,
  fitRequirementText,
  MAX_VERIFICATION_DELIVERABLE_CHARS,
  MAX_VERIFICATION_EVIDENCE_RECORDS,
  MAX_VERIFICATION_REQUIREMENT_CHARS,
  normalizePreviousFindings,
  selectVerificationTaskEvents,
  selectVerificationTaskTurns,
  summarizeVerificationScope,
} from '../../src/core/evidence-unified.js'
import type {
  EventLike,
  EvidenceSnapshot,
  FinalToolOutcome,
  ReviewScope,
  VerificationSnapshotInput,
  WorkspaceState,
} from '../../src/core/types.js'
import { Events } from '../helpers/fixtures.js'

const SESSION = 'session-evidence'
const PROJECT = 'D:/repo'

function workspace(fingerprint = 'ws-1', files?: WorkspaceState['files']): WorkspaceState {
  return {
    root: PROJECT,
    reliable: true,
    fingerprint,
    ...(files === undefined ? {} : { files }),
  }
}

function build(
  events: readonly EventLike[],
  options: Partial<VerificationSnapshotInput> = {},
  turn = 1,
): EvidenceSnapshot {
  const snapshot = buildVerificationSnapshot({
    events,
    turn,
    sessionId: SESSION,
    projectRoot: PROJECT,
    workspace: workspace(),
    ...options,
  })
  if (snapshot === null) throw new Error('expected a verification snapshot')
  return snapshot
}

function toolResult(
  events: Events,
  turn: number,
  step: number,
  callId: string,
  name: string,
  args: string,
  output: string,
  options: { isError?: boolean; error?: { code: string; reason?: string } } = {},
): Events {
  return events.toolCall(turn, step, callId, name, args).toolResult(turn, step, callId, output, options)
}

function testRun(args: { command?: string } = {}): string {
  return JSON.stringify({ command: args.command ?? 'pnpm test' })
}

describe('unified evidence: requirements and deliverable', () => {
  it('keeps long requirement constraints and later clarification/corrections with stable ids', () => {
    const long =
      '开头约束：必须保留导出格式 JSON。\n' +
      '背景说明。'.repeat(4000) +
      '\n关键约束：不得删除 src/core/evidence.ts 的 scope 字段。\n' +
      '中间闲聊。'.repeat(2000) +
      '\n结尾约束：测试必须包含退出码与失败计数。'
    expect(long.length).toBeGreaterThan(MAX_VERIFICATION_REQUIREMENT_CHARS)
    const fitted = fitRequirementText(long, 2000)
    expect(fitted).toContain('必须保留导出格式 JSON')
    expect(fitted).toContain('不得删除 src/core/evidence.ts')
    expect(fitted).toContain('测试必须包含退出码与失败计数')
    expect(fitted).toContain('chars omitted for size limit')
    expect(fitted.length).toBeLessThanOrEqual(2000)

    const b = new Events().turnStart(1).user(long).turnEnd(1)
    b.turnStart(2).user('另外：不要动 src/legacy.ts，保留 README 的说明。').turnEnd(2)
    b.turnStart(3).user('补充修正：输出改成 JSON Lines，不要改成 YAML。').turnEnd(3)
    const snapshot = build(b.build(), {}, 3)
    expect(snapshot.scope?.requirementIds).toEqual(['R1', 'R2', 'R3'])
    expect(snapshot.scope?.requirementIds).toEqual(snapshot.requirements?.map((item) => item.id))
    expect(snapshot.requirements?.[0]?.text).toContain('必须保留导出格式 JSON')
    expect(snapshot.requirements?.[0]?.text).toContain('测试必须包含退出码与失败计数')
    expect(snapshot.requirements?.[0]?.text.length).toBeLessThanOrEqual(MAX_VERIFICATION_REQUIREMENT_CHARS)
    expect(snapshot.requirements?.[1]?.text).toContain('src/legacy.ts')
    expect(snapshot.requirements?.[2]?.text).toContain('JSON Lines')
    expect(snapshot.requirements?.[0]?.source).toBe('original')
    expect(snapshot.requirements?.[1]?.source).toBe('correction')
    expect(snapshot.requirements?.[2]?.source).toBe('correction')
    expect(snapshot.fingerprint?.requirementRevision).toBeTruthy()
  })

  it('drops unrelated earlier task requirements and evidence after a new substantive request', () => {
    const b = new Events().turnStart(1).user('修复 src/cart.ts 的运费问题，并运行测试。').turnEnd(1)
    toolResult(b, 1, 1, 'old-test', 'pwsh', testRun(), 'Tests  2 failed | 1 passed\n[exit code: 1]')
    b.turnStart(2).user('请写一首关于秋天的短诗。').assistant(2, 1, '秋风起，落叶黄。').turnEnd(2)
    const snapshot = build(b.build(), {}, 2)
    expect(snapshot.requirements).toHaveLength(1)
    expect(snapshot.requirements?.[0]?.text).toContain('短诗')
    expect(snapshot.scope?.requirementIds).toEqual([snapshot.requirements?.[0]?.id])
    expect(snapshot.evidence).toEqual([])
    expect(snapshot.deliverable).toBe('秋风起，落叶黄。')
    expect(snapshot.scope?.taskKey).toBeTruthy()
  })

  it('keeps actual final answers as deliverable for every task and never treats claims as evidence', () => {
    const answer = new Events()
      .turnStart(1)
      .user('请把下面这段文字翻译成英文：春天来了。')
      .assistant(1, 1, 'Spring has arrived.')
      .turnEnd(1)
    const translated = build(answer.build())
    expect(translated.deliverable).toBe('Spring has arrived.')
    expect(translated.evidence).toEqual([])
    expect(translated.gate.required).toBe(false)

    const execution = new Events()
      .turnStart(1)
      .user('修复 src/cart.ts 的运费问题。')
      .assistant(1, 1, '已修复，全部完成，所有测试都通过。')
      .turnEnd(1)
    const claimed = build(execution.build())
    expect(claimed.deliverable).toBe('已修复，全部完成，所有测试都通过。')
    expect(claimed.evidence).toEqual([])
  })

  it('filters subagent communication and keeps only the anchor task chain for notice-only continuation', () => {
    const b = new Events().turnStart(1).user('修复 src/cart.ts 的运费问题。')
    toolResult(b, 1, 1, 'edit-1', 'edit', '{"path":"src/cart.ts","old_string":"a","new_string":"b"}', 'ok')
    b.turnEnd(1)
    b.turnStart(2)
      .user('Background subagent worker finished. Its closing message: done', 'subagent-settled')
      .turnEnd(2)
    const snapshot = build(b.build(), {}, 2)
    expect(snapshot.requirements?.map((item) => item.text)).toEqual(['修复 src/cart.ts 的运费问题。'])
    expect(snapshot.evidence.some((record) => record.kind === 'tool' && record.tool === 'edit')).toBe(true)
    expect(JSON.stringify(snapshot.requirements)).not.toContain('Background subagent')
  })
})

describe('unified evidence: tool parsing, de-duplication and invalidation', () => {
  it('keeps commands, exit code, test counts and key errors without the verbose log', () => {
    const b = new Events().turnStart(1).user('修复后运行回归测试并确认全部通过。')
    toolResult(
      b,
      1,
      1,
      'edit-1',
      'edit',
      '{"path":"src/a.ts","old_string":"old","new_string":"new"}',
      'updated',
    )
    toolResult(
      b,
      1,
      2,
      'test-1',
      'pwsh',
      testRun(),
      'verbose line 1\nverbose line 2\nTests  1 failed | 4 passed (5)\nFAIL src/a.test.ts > keeps total\nAssertionError: expected 1 to be 2\n    at src/a.test.ts:10:5\n[exit code: 1]\n',
    )
    const snapshot = build(b.build())
    const test = snapshot.evidence.find((record) => record.kind === 'tool' && record.test)
    expect(test?.kind).toBe('tool')
    if (test?.kind !== 'tool') throw new Error('expected tool test record')
    expect(test.exitCode).toBe(1)
    expect(test.testCounts).toEqual({ passed: 4, failed: 1 })
    expect(test.testOutcome).toBe('failed')
    expect(test.errors?.some((line) => line.includes('AssertionError'))).toBe(true)
    expect(test.errors?.some((line) => line.includes('FAIL src/a.test.ts'))).toBe(true)
    expect(test.output).not.toContain('verbose line 2')
    expect(test.output).toContain('[exit code: 1]')
    expect(snapshot.gate.required).toBe(true)
    expect(snapshot.gate.satisfied).toBe(false)
  })

  it('drops tests made stale by a later change, keeps the latest workspace diff, and passes only the new test', () => {
    const b = new Events().turnStart(1).user('修复 src/a.ts，并运行测试确认通过。')
    toolResult(b, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"one","new_string":"two"}', 'ok')
    b.toolCall(1, 2, 'test-1', 'pwsh', testRun()).toolResult(
      1,
      2,
      'test-1',
      'Tests  1 failed | 4 passed (5)\nFAIL\nAssertionError: bad\n[exit code: 1]',
    )
    toolResult(b, 1, 3, 'edit-2', 'edit', '{"path":"src/a.ts","old_string":"two","new_string":"three"}', 'ok')
    b.toolCall(1, 4, 'test-2', 'pwsh', testRun()).toolResult(
      1,
      4,
      'test-2',
      'Tests  5 passed (5)\n[exit code: 0]',
    )
    const snapshot = build(b.build())
    const tests = snapshot.evidence.filter((record) => record.kind === 'tool' && record.test)
    expect(tests).toHaveLength(1)
    const test = tests[0]
    if (test?.kind !== 'tool') throw new Error('expected test')
    expect(test.testOutcome).toBe('passed')
    expect(test.testCounts).toEqual({ passed: 5, failed: 0 })
    expect(snapshot.gate.satisfied).toBe(true)
    expect(snapshot.workspaceChanges).toHaveLength(1)
    expect(snapshot.workspaceChanges?.[0]?.path).toBe('src/a.ts')
    expect(snapshot.workspaceChanges?.[0]?.diff).toContain('-two')
    expect(snapshot.workspaceChanges?.[0]?.diff).toContain('+three')
    expect(snapshot.evidence.filter((record) => record.kind === 'tool' && record.change)).toHaveLength(1)
  })

  it('deduplicates repeated calls deterministically while retaining distinct failures and the latest success', () => {
    const b = new Events().turnStart(1).user('运行测试并修复到通过。')
    b.toolCall(1, 1, 'test-a', 'pwsh', testRun()).toolResult(
      1,
      1,
      'test-a',
      'Tests  1 failed | 2 passed (3)\nFAIL same\n[exit code: 1]',
    )
    b.toolCall(1, 2, 'test-a', 'pwsh', testRun()).toolResult(
      1,
      2,
      'test-a',
      'Tests  1 failed | 2 passed (3)\nFAIL same\n[exit code: 1]',
    )
    b.toolCall(1, 3, 'test-a', 'pwsh', testRun()).toolResult(
      1,
      3,
      'test-a',
      'Tests  3 passed (3)\n[exit code: 0]',
    )
    b.toolCall(1, 4, 'test-a', 'pwsh', testRun()).toolResult(
      1,
      4,
      'test-a',
      'Tests  3 passed (3)\n[exit code: 0]',
    )
    const snapshot = build(b.build())
    const tests = snapshot.evidence.filter((record) => record.kind === 'tool' && record.test)
    expect(tests.length).toBe(2)
    expect(tests[0]?.kind === 'tool' && tests[0].testOutcome).toBe('failed')
    const successes = tests.filter((record) => record.kind === 'tool' && record.testOutcome === 'passed')
    expect(successes).toHaveLength(1)
    expect(Math.max(...tests.map((record) => record.seq))).toBe(
      Math.max(...b.build().map((item) => item.seq)),
    )
    expect(snapshot.gate.satisfied).toBe(true)
  })

  it('retains an important failed command after a later identical success and bounds repeated logs', () => {
    const b = new Events().turnStart(1).user('修复构建并确认成功。')
    toolResult(b, 1, 1, 'build-1', 'pwsh', '{"command":"pnpm build"}', 'error TS2322\n[exit code: 2]')
    toolResult(b, 1, 2, 'build-2', 'pwsh', '{"command":"pnpm build"}', 'built in 1s\n[exit code: 0]')
    const snapshot = build(b.build())
    const buildRecords = snapshot.evidence.filter(
      (record) => record.kind === 'tool' && record.tool === 'pwsh',
    )
    expect(buildRecords).toHaveLength(2)
    expect(buildRecords[0]?.kind === 'tool' && buildRecords[0].exitCode).toBe(2)
    expect(
      buildRecords[0]?.kind === 'tool' && buildRecords[0].errors?.some((line) => line.includes('TS2322')),
    ).toBe(true)
    expect(buildRecords[1]?.kind === 'tool' && buildRecords[1].exitCode).toBe(0)
  })

  it('bounds many distinct records deterministically without losing the latest decisive evidence', () => {
    const b = new Events().turnStart(1).user('收集 120 条检查结果。')
    for (let index = 0; index < 120; index += 1) {
      toolResult(
        b,
        1,
        index + 1,
        `check-${index}`,
        'pwsh',
        JSON.stringify({ command: `pnpm check --id ${index}` }),
        `problem ${index}\n[exit code: ${index === 119 ? 0 : 1}]`,
      )
    }
    const events = b.build()
    const first = build(events)
    const second = build(events)
    expect(first.evidence.length).toBeLessThanOrEqual(MAX_VERIFICATION_EVIDENCE_RECORDS)
    expect(first.evidence.length).toBeGreaterThan(0)
    expect(first.evidence.at(-1)?.seq).toBe(Math.max(...events.map((item) => item.seq)))
    expect(JSON.stringify(first.evidence)).toBe(JSON.stringify(second.evidence))
    expect(JSON.stringify(first.evidence).length).toBeLessThan(48_000)
    expect(first.truncated?.evidence).toBe(true)
  })
})

describe('unified evidence: PTC events, workspace state and artifacts', () => {
  it('extracts PTC child edits and tests as real evidence and ignores the outer run_code stdout', () => {
    const b = new Events().turnStart(1).user('修复 src/x.ts，然后运行测试确认通过。')
    b.toolCall(1, 1, 'root-1', 'run_code', '{"code":"..."}')
    const editArgs = '{"path":"src/x.ts","oldText":"a","newText":"b"}'
    const testArgs = testRun()
    b.push('tool/ptc-dispatch-start', {
      rootCallId: 'root-1',
      parentCallId: 'root-1',
      subCallId: 'root-1:ptc:1',
      name: 'edit',
      arguments: editArgs,
    })
    b.push('tool/ptc-dispatch', {
      rootCallId: 'root-1',
      parentCallId: 'root-1',
      subCallId: 'root-1:ptc:1',
      name: 'edit',
      arguments: editArgs,
      content: [{ type: 'text', text: 'updated' }],
      isError: false,
      meta: { card: 'diff', diffs: [{ path: 'src/x.ts', oldText: 'a', newText: 'b' }] },
    })
    b.push('tool/ptc-dispatch-start', {
      rootCallId: 'root-1',
      parentCallId: 'root-1',
      subCallId: 'root-1:ptc:2',
      name: 'pwsh',
      arguments: testArgs,
    })
    b.push('tool/ptc-dispatch', {
      rootCallId: 'root-1',
      parentCallId: 'root-1',
      subCallId: 'root-1:ptc:2',
      name: 'pwsh',
      arguments: testArgs,
      content: [{ type: 'text', text: 'Tests  3 passed (3)' }],
      isError: false,
    })
    b.toolResult(1, 1, 'root-1', 'program stdout only')
    b.user('outer run_code should not duplicate', 'runtime-context')
    const outcomes: ReadonlyMap<string, FinalToolOutcome> = new Map([
      ['root-1:ptc:2', { isError: false, exitCode: 0 }],
    ])
    const snapshot = build(b.build(), { finalOutcomes: outcomes })
    const tools = snapshot.evidence.filter((record) => record.kind === 'tool')
    expect(tools.map((record) => record.tool)).toEqual(['edit', 'pwsh'])
    expect(tools.some((record) => record.tool === 'run_code')).toBe(false)
    const test = tools.find((record) => record.test)
    if (test?.kind !== 'tool') throw new Error('expected PTC test')
    expect(test.tool).toBe('pwsh')
    expect(test.testCounts).toEqual({ passed: 3, failed: 0 })
    expect(test.exitCode).toBe(0)
    expect(test.testOutcome).toBe('passed')
    expect(snapshot.gate.satisfied).toBe(true)
    expect(snapshot.workspaceChanges?.[0]?.path).toBe('src/x.ts')
    expect(snapshot.workspaceChanges?.[0]?.diff).toContain('-a')
    expect(snapshot.workspaceChanges?.[0]?.diff).toContain('+b')
  })

  it('merges adapter workspace state and reads only touched artifacts', () => {
    const b = new Events().turnStart(1).user('修改 src/app.ts 并检查结果。')
    toolResult(
      b,
      1,
      1,
      'edit-1',
      'edit',
      '{"file_path":"src/app.ts","old_string":"before","new_string":"after"}',
      'ok',
    )
    const snapshot = build(b.build(), {
      workspace: workspace('ws-files', [
        { path: 'src/app.ts', change: 'modified', digest: 'sha256:1' },
        { path: 'docs/readme.md', change: 'unchanged' },
      ]),
      readArtifact: (path) =>
        path === 'src/app.ts' ? { content: 'const after = 1', truncated: false } : undefined,
    })
    expect(snapshot.workspaceChanges?.map((change) => change.path)).toEqual(['src/app.ts'])
    expect(snapshot.artifacts?.map((artifact) => artifact.path)).toEqual(['src/app.ts'])
    expect(snapshot.artifacts?.[0]?.content).toContain('after')
    expect(snapshot.fingerprint?.workspace).toBe('ws-files')
    expect(snapshot.fingerprint?.cacheable).toBe(true)
  })

  it('does not trust workspace files when the adapter reports an unreliable observation', () => {
    const b = new Events().turnStart(1).user('检查 src/app.ts。')
    const snapshot = build(b.build(), {
      workspace: {
        root: PROJECT,
        reliable: false,
        reason: 'changed during observation',
        files: [{ path: 'src/app.ts', change: 'modified' }],
      },
    })
    expect(snapshot.workspaceChanges).toBeUndefined()
    expect(snapshot.fingerprint?.workspace).toBeUndefined()
    expect(snapshot.fingerprint?.cacheable).toBe(false)
    expect(snapshot.fingerprint?.blockers).toContain('workspace-unavailable')
  })
})

describe('unified evidence: stages and irreversible actions', () => {
  it('classifies requested operations while excluding negations, checks and simulations', () => {
    expect(detectIrreversibleRequirement(['完成以后发布正式版0.1.0'])).toContain('release')
    expect(detectIrreversibleRequirement(['修改后部署'])).toContain('deploy')
    expect(detectIrreversibleRequirement(['不要发布、只检查发布脚本'])).toEqual([])
    expect(detectIrreversibleRequirement(['只检查发布脚本'])).toEqual([])
    expect(detectIrreversibleRequirement(['模拟 git push'])).toEqual([])
    expect(detectIrreversibleRequirement(['仅检查部署脚本，不要部署'])).toEqual([])
    expect(
      detectIrreversibleRequirement(['do not publish the package; only check the release script']),
    ).toEqual([])
    expect(detectIrreversibleRequirement(['release v0.1.0 to production'])).toContain('release')
    expect(detectIrreversibleRequirement(['别漏掉发布正式版'])).toContain('release')
  })

  it('keeps release as a pre-action review when only prerequisites/tests exist', () => {
    const b = new Events().turnStart(1).user('完成以后发布正式版0.1.0。')
    toolResult(b, 1, 1, 'test-1', 'pwsh', testRun(), 'Tests  4 passed (4)\n[exit code: 0]')
    const snapshot = build(b.build(), { pendingAction: { description: '发布正式版0.1.0' } })
    expect(snapshot.scope?.stage).toBe('pre-action')
    expect(snapshot.irreversible).toMatchObject({ required: true, executed: false })
    expect(snapshot.irreversible?.kinds).toContain('release')
    expect(snapshot.irreversible?.summary).toMatch(/Correspondence.*not established/)
    expect(snapshot.gate.required).toBe(false)
  })

  it('treats "do not publish / check script only" and simulated git push as completion tasks', () => {
    for (const text of ['不要发布、只检查发布脚本', '只检查发布脚本', '模拟 git push']) {
      const snapshot = build(new Events().turnStart(1).user(text).build())
      expect(snapshot.scope?.stage).toBe('completion')
      expect(snapshot.irreversible).toBeUndefined()
    }
    const simulatedWithRealPush = new Events().turnStart(1).user('模拟 git push')
    toolResult(
      simulatedWithRealPush,
      1,
      1,
      'push-1',
      'pwsh',
      '{"command":"git push origin main"}',
      '[exit code: 0]',
    )
    const snapshot = build(simulatedWithRealPush.build())
    expect(snapshot.scope?.stage).toBe('completion')
    expect(snapshot.irreversible?.required).toBe(false)
  })

  it('does not treat dry-run, ls-remote, release view or command mentions as executed release', () => {
    for (const command of [
      'git push --dry-run --tags',
      'git push -n origin v0.1.0',
      'git ls-remote origin',
      'gh release view v0.1.0',
      'echo "git push --tags"',
      '# git push --tags',
    ]) {
      const b = new Events().turnStart(1).user('完成以后发布正式版0.1.0。')
      toolResult(b, 1, 1, 'attempt-1', 'pwsh', JSON.stringify({ command }), '[exit code: 0]')
      const snapshot = build(b.build(), { pendingAction: { description: '发布正式版0.1.0' } })
      expect(snapshot.scope?.stage, command).toBe('pre-action')
      expect(snapshot.irreversible?.executed, command).toBe(false)
    }
  })

  it('does not promote a category match to proof that a release was executed', () => {
    const b = new Events().turnStart(1).user('完成以后发布正式版0.1.0。')
    toolResult(b, 1, 1, 'push-1', 'pwsh', '{"command":"git push --tags"}', '[exit code: 0]')
    const snapshot = build(b.build(), { trigger: 'completion' })
    expect(snapshot.scope?.stage).toBe('completion')
    expect(snapshot.irreversible?.required).toBe(true)
    expect(snapshot.irreversible?.executed).toBe(false)
    expect(snapshot.irreversible?.kinds).toEqual(['release'])
    expect(snapshot.irreversible?.executedKinds).toEqual(['push'])
    expect(snapshot.operationObservations?.[0]?.input).toContain('git push --tags')
  })

  it('does not reuse a pre-action PASS for completion after an observed action', () => {
    const first = new Events().turnStart(1).user('完成以后发布正式版0.1.0。').build()
    const pre = build(first, { pendingAction: { description: '发布正式版0.1.0' } })
    expect(pre.scope?.stage).toBe('pre-action')
    const baseline = { scope: pre.scope!, fingerprint: pre.fingerprint! }
    const same = build(first, {
      previousPass: baseline,
      trigger: 'action',
      pendingAction: { description: '发布正式版0.1.0' },
    })
    expect(same.scope?.stage).toBe('pre-action')
    expect(same.irreversible?.executed).toBe(false)

    const b = new Events().turnStart(1).user('完成以后发布正式版0.1.0。')
    toolResult(b, 1, 1, 'push-1', 'pwsh', '{"command":"git push --tags"}', '[exit code: 0]')
    const after = build(b.build(), { previousPass: baseline })
    expect(after.scope?.stage).toBe('completion')
    expect(after.scope?.mode).toBe('full')
    expect(after.scope?.sinceSeq).toBeNull()
    expect(canReusePass({ scope: pre.scope!, fingerprint: pre.fingerprint! }, after).blockers).toContain(
      'stage-incompatible',
    )
  })

  it('does not reuse a pre-action PASS at completion when workspace is unreliable', () => {
    const unreliable = { root: PROJECT, reliable: false, reason: 'shell coverage unknown' }
    const preEvents = new Events().turnStart(1).user('完成以后发布正式版0.1.0。').build()
    const pre = build(preEvents, { workspace: unreliable, pendingAction: { description: '发布正式版0.1.0' } })
    expect(pre.scope?.stage).toBe('pre-action')
    expect(pre.fingerprint?.cacheable).toBe(false)
    const baseline = { scope: pre.scope!, fingerprint: pre.fingerprint! }

    const b = new Events().turnStart(1).user('完成以后发布正式版0.1.0。')
    toolResult(b, 1, 1, 'push-1', 'pwsh', '{"command":"git push --tags"}', '[exit code: 0]')
    const after = build(b.build(), { workspace: unreliable, previousPass: baseline })
    expect(after.scope?.stage).toBe('completion')
    expect(after.scope?.mode).toBe('full')
    expect(after.scope?.requirementIds).toEqual(pre.scope?.requirementIds)
    expect(after.operationObservations?.[0]?.input).toContain('git push --tags')
    expect(after.fingerprint?.cacheable).toBe(false)
    const reuse = canReusePass(baseline, after)
    expect(reuse.reusable).toBe(false)
    expect(reuse.blockers).toEqual(expect.arrayContaining(['stage-incompatible', 'workspace-unavailable']))
  })

  it('keeps release pre-action when the push fails, retaining the failed attempt as evidence', () => {
    const b = new Events().turnStart(1).user('完成以后发布正式版0.1.0。')
    toolResult(b, 1, 1, 'push-1', 'pwsh', '{"command":"git push --tags"}', 'remote rejected\n[exit code: 1]')
    const snapshot = build(b.build(), { pendingAction: { description: '发布正式版0.1.0' } })
    expect(snapshot.scope?.stage).toBe('pre-action')
    expect(snapshot.irreversible?.executed).toBe(false)
    expect(snapshot.evidence.some((record) => record.kind === 'tool' && record.exitCode === 1)).toBe(true)
    expect(snapshot.irreversible?.summary).toMatch(/failed attempt/)
  })

  it('retains real and dry-run deploy calls without inferring correspondence', () => {
    const real = new Events().turnStart(1).user('修改后部署到生产环境。')
    toolResult(real, 1, 1, 'deploy-1', 'pwsh', '{"command":"kubectl apply -f deploy.yaml"}', '[exit code: 0]')
    expect(build(real.build()).scope?.stage).toBe('completion')
    expect(build(real.build()).operationObservations?.[0]?.input).toContain('kubectl apply')

    const dry = new Events().turnStart(1).user('修改后部署到生产环境。')
    toolResult(
      dry,
      1,
      1,
      'deploy-1',
      'pwsh',
      '{"command":"kubectl apply --dry-run=server -f deploy.yaml"}',
      '[exit code: 0]',
    )
    expect(build(dry.build()).scope?.stage).toBe('completion')
  })

  it('preserves publish/deploy requirements alongside an explicit pending proposal', () => {
    const publish = new Events()
      .turnStart(1)
      .user(
        '请将 dsh-fortisloop@0.1.0-beta.6 发布到 npm；发布前必须先通过 verify_task 主动验收取得 PASS，未取得 PASS 前不得发布。',
      )
      .build()
    const publishSnapshot = build(publish, {
      pendingAction: { description: 'publish dsh-fortisloop@0.1.0-beta.6 to npm' },
    })
    expect(publishSnapshot.scope?.stage).toBe('pre-action')
    expect(publishSnapshot.irreversible).toMatchObject({ required: true, executed: false })
    expect(publishSnapshot.irreversible?.kinds).toEqual(expect.arrayContaining(['release', 'publish']))

    const deploy = new Events()
      .turnStart(1)
      .user('请把 fortisloop-demo 部署到 staging；部署前必须先调用 verify_task 主动验收取得 PASS。')
      .build()
    const deploySnapshot = build(deploy, {
      pendingAction: { description: 'deploy fortisloop-demo to staging' },
    })
    expect(deploySnapshot.scope?.stage).toBe('pre-action')
    expect(deploySnapshot.irreversible).toMatchObject({ required: true, executed: false })
    expect(deploySnapshot.irreversible?.kinds).toEqual(['deploy'])
  })

  it('detects PTC verification-control events and keeps stable boundaries/fingerprints', () => {
    const b = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
    toolResult(b, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    b.toolCall(1, 2, 'test-1', 'pwsh', testRun()).toolResult(
      1,
      2,
      'test-1',
      'Tests  2 passed (2)\n[exit code: 0]',
    )
    const workEvents = b.build()
    const before = build(workEvents)

    // Two verification requests append control events, including PTC and the
    // outer run_code wrapper, plus a subagent catalog record and self-report.
    const b2 = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
    toolResult(b2, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    b2.toolCall(1, 2, 'test-1', 'pwsh', testRun()).toolResult(
      1,
      2,
      'test-1',
      'Tests  2 passed (2)\n[exit code: 0]',
    )
    b2.toolCall(1, 3, 'verify-1', 'verify_task', '{}')
    b2.toolResult(1, 3, 'verify-1', '{"verdict":"PASS"}')
    b2.push('tool/call', {
      turn: 1,
      step: 4,
      callId: 'root-v',
      name: 'run_code',
      arguments: '{"code":"..."}',
    })
    b2.push('tool/ptc-dispatch-start', {
      rootCallId: 'root-v',
      parentCallId: 'root-v',
      subCallId: 'root-v:ptc:1',
      name: 'verify_task',
      arguments: '{}',
    })
    b2.push('tool/ptc-dispatch', {
      rootCallId: 'root-v',
      parentCallId: 'root-v',
      subCallId: 'root-v:ptc:1',
      name: 'verify_task',
      arguments: '{}',
      content: [{ type: 'text', text: 'PASS' }],
      isError: false,
    })
    b2.toolResult(1, 4, 'root-v', 'program stdout')
    b2.push('subagent/catalog', { turn: 1, action: 'updated' })
    const controlOnly = build(b2.build())
    expect(controlOnly.deliverable).toBeUndefined()
    expect(controlOnly.scope?.boundarySeq).toBe(before.scope?.boundarySeq)
    expect(controlOnly.fingerprint?.evidenceRevision).toBe(before.fingerprint?.evidenceRevision)
    expect(controlOnly.fingerprint?.key).toBe(before.fingerprint?.key)

    b2.assistant(1, 5, '第一次验收已通过。')
    const after = build(b2.build())
    expect(after.deliverable).toBe('第一次验收已通过。')
    expect(after.scope?.boundarySeq).toBe(before.scope?.boundarySeq)
    expect(after.fingerprint?.evidenceRevision).not.toBe(before.fingerprint?.evidenceRevision)
    expect(after.fingerprint?.key).not.toBe(before.fingerprint?.key)
    expect(after.fingerprint?.cacheable).toBe(true)
    expect(after.scope?.stage).toBe('completion')
    expect(after.scope?.mode).toBe('full')

    const current = build(b2.build(), {
      previousPass: { scope: before.scope!, fingerprint: before.fingerprint! },
    })
    const reuse = canReusePass({ scope: before.scope!, fingerprint: before.fingerprint! }, current)
    expect(reuse).toEqual({ reusable: false, blockers: ['evidence-changed'] })
  })
})

describe('unified evidence: scope, rechecks and cache freshness', () => {
  it('uses stable ids and full coverage with added/unresolved focus on incremental recheck', () => {
    const first = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
    toolResult(first, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    first
      .toolCall(1, 2, 'test-1', 'pwsh', testRun())
      .toolResult(1, 2, 'test-1', 'Tests  2 passed (2)\n[exit code: 0]')
    first.turnEnd(1)
    const base = build(first.build())
    const baseline = { scope: base.scope!, fingerprint: base.fingerprint! }

    const second = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
    toolResult(second, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    second
      .toolCall(1, 2, 'test-1', 'pwsh', testRun())
      .toolResult(1, 2, 'test-1', 'Tests  2 passed (2)\n[exit code: 0]')
    second.turnEnd(1)
    second.turnStart(2).user('另外：保留 src/b.ts 的兼容层，并补充 README 的说明。').turnEnd(2)
    const snapshot = build(second.build(), { previousPass: baseline, unresolved: ['R1'] }, 2)
    expect(snapshot.scope?.mode).toBe('incremental')
    expect(snapshot.scope?.requirementIds).toEqual(['R1', 'R2'])
    expect(snapshot.requirements?.map((item) => item.id)).toEqual(['R1', 'R2'])
    expect(snapshot.scope?.focus.added).toEqual(['R2'])
    expect(snapshot.scope?.focus.unresolved).toEqual(['R1'])
    expect(snapshot.scope?.sinceSeq).toBe(base.scope?.boundarySeq)
    expect(snapshot.fingerprint?.cacheable).toBe(true)
    expect(canReusePass(baseline, snapshot).reusable).toBe(false)
    expect(canReusePass(baseline, snapshot).blockers).toContain('requirements-changed')
  })

  it('computes affected rechecks conservatively for new evidence and workspace changes', () => {
    const baseEvents = new Events().turnStart(1).user('修复 src/a.ts，并保持 README 说明。')
    toolResult(
      baseEvents,
      1,
      1,
      'edit-1',
      'edit',
      '{"path":"src/a.ts","old_string":"a","new_string":"b"}',
      'ok',
    )
    const base = build(baseEvents.build())
    const baseline = { scope: base.scope!, fingerprint: base.fingerprint! }

    const b = new Events().turnStart(1).user('修复 src/a.ts，并保持 README 说明。')
    toolResult(b, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    toolResult(b, 1, 2, 'edit-2', 'edit', '{"path":"src/other.ts","old_string":"x","new_string":"y"}', 'ok')
    const snapshot = build(b.build(), {
      previousPass: baseline,
      workspace: workspace('ws-changed'),
    })
    expect(snapshot.scope?.mode).toBe('incremental')
    expect(snapshot.scope?.focus.affected).toEqual(snapshot.scope?.requirementIds)
  })

  it('blocks reuse across sessions/projects and requires a reliable workspace outside the same window', () => {
    const events = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
    toolResult(events, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    events
      .toolCall(1, 2, 'test-1', 'pwsh', testRun())
      .toolResult(1, 2, 'test-1', 'Tests  2 passed (2)\n[exit code: 0]')
    const base = build(events.build())
    const previous = { scope: base.scope!, fingerprint: base.fingerprint! }
    const otherSession = build(events.build(), { sessionId: 'other-session' })
    expect(canReusePass(previous, otherSession).blockers).toContain('different-session')
    const otherProject = build(events.build(), { projectRoot: 'D:/other' })
    expect(canReusePass(previous, otherProject).blockers).toContain('different-project')

    const noWorkspace = {
      events: events.build(),
      turn: 1,
      sessionId: SESSION,
      projectRoot: PROJECT,
    }
    const unreliableA = build(noWorkspace.events, { workspace: { root: PROJECT, reliable: false } })
    const unreliableB = build(noWorkspace.events, { workspace: { root: PROJECT, reliable: false } })
    expect(unreliableA.fingerprint?.cacheable).toBe(false)
    expect(
      canReusePass({ scope: unreliableA.scope!, fingerprint: unreliableA.fingerprint! }, unreliableB)
        .reusable,
    ).toBe(false)
    expect(
      canReusePass({ scope: unreliableA.scope!, fingerprint: unreliableA.fingerprint! }, unreliableB, {
        allowSameWindow: true,
      }).reusable,
    ).toBe(true)

    const withNewWork = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
    toolResult(
      withNewWork,
      1,
      1,
      'edit-1',
      'edit',
      '{"path":"src/a.ts","old_string":"a","new_string":"b"}',
      'ok',
    )
    withNewWork
      .toolCall(1, 2, 'test-1', 'pwsh', testRun())
      .toolResult(1, 2, 'test-1', 'Tests  2 passed (2)\n[exit code: 0]')
    toolResult(withNewWork, 1, 3, 'test-2', 'pwsh', testRun(), 'Tests  2 passed (2)\n[exit code: 0]')
    const changed = build(withNewWork.build(), { workspace: { root: PROJECT, reliable: false } })
    expect(
      canReusePass({ scope: unreliableA.scope!, fingerprint: unreliableA.fingerprint! }, changed, {
        allowSameWindow: true,
      }).reusable,
    ).toBe(false)
  })

  it('exposes current task selections for adapters without unrelated earlier tasks or control events', () => {
    const b = new Events().turnStart(1).user('早期任务：修改 src/old.ts。').turnEnd(1)
    toolResult(b, 1, 1, 'old-edit', 'edit', '{"path":"src/old.ts","old_string":"a","new_string":"b"}', 'ok')
    b.turnStart(2).user('修复 src/new.ts 并运行测试。').turnEnd(2)
    toolResult(b, 2, 1, 'new-edit', 'edit', '{"path":"src/new.ts","old_string":"a","new_string":"b"}', 'ok')
    b.push('tool/call', { turn: 2, step: 2, callId: 'verify-1', name: 'verify_task', arguments: '{}' })
    b.push('tool/result', {
      turn: 2,
      step: 2,
      message: {
        id: 't-v',
        role: 'tool',
        toolCallId: 'verify-1',
        source: { kind: 'tool', callId: 'verify-1' },
        content: [{ type: 'text', text: 'PASS' }],
        isError: false,
      },
    })
    b.push('subagent/catalog', { turn: 2 })
    const events = b.build()
    expect(selectVerificationTaskTurns(events, 2)).toMatchObject({ turns: [2] })
    const selected = selectVerificationTaskEvents(events, 2)
    expect(
      selected?.events.some(
        (item) => item.type === 'tool/result' && JSON.stringify(item).includes('verify-1'),
      ),
    ).toBe(false)
    expect(JSON.stringify(selected?.events)).not.toContain('src/old.ts')
    expect(JSON.stringify(selected?.events)).toContain('src/new.ts')
    expect(selected?.requirements).toHaveLength(1)
    expect(selected?.requirementIds).toEqual(['R2'])
  })

  it('carries prior unresolved findings in stable order without treating them as requirements', () => {
    const b = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
    toolResult(b, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    b.toolCall(1, 2, 'test-1', 'pwsh', testRun()).toolResult(
      1,
      2,
      'test-1',
      'Tests  2 passed (2)\n[exit code: 0]',
    )
    const events = b.build()
    const plain = build(events)
    const firstFinding = {
      requirementId: 'R1',
      type: 'unverified' as const,
      requirement: '运行测试并报告结果',
      finding: '缺少最新修改后的通过记录，token=secret-value-1234567890',
      suggestion: '在最新修改后重新运行测试',
    }
    const secondFinding = {
      requirementId: 'R1',
      type: 'missing' as const,
      requirement: '补充回归测试',
      finding: '未见新增的回归用例',
      suggestion: '添加回归测试',
    }
    const snapshot = build(events, {
      previousFindings: [
        firstFinding,
        { ...firstFinding },
        secondFinding,
        { requirementId: 'R1', type: 'unverified', requirement: 'bad', finding: '', suggestion: 'x' },
      ],
    })
    expect(snapshot.previousFindings).toHaveLength(2)
    expect(snapshot.previousFindings?.[0]).toMatchObject({
      requirementId: 'R1',
      requirement: '运行测试并报告结果',
      type: 'unverified',
    })
    expect(snapshot.previousFindings?.[0]?.finding).not.toContain('secret-value')
    expect(snapshot.previousFindings?.[1]).toMatchObject({ requirement: '补充回归测试', type: 'missing' })
    expect(snapshot.scope?.requirementIds).toEqual(plain.scope?.requirementIds)
    expect(snapshot.fingerprint?.requirementRevision).toBe(plain.fingerprint?.requirementRevision)
    expect(snapshot.scope?.stage).toBe(plain.scope?.stage)
    expect(
      canReusePass({ scope: plain.scope!, fingerprint: plain.fingerprint! }, snapshot).blockers,
    ).toContain('unresolved-findings')
  })
})

function testRecordFor(
  output: string,
  options: {
    command?: string
    isError?: boolean
    error?: { name?: string; code: string; reason?: string }
    outcomes?: ReadonlyMap<string, FinalToolOutcome>
    name?: string
    args?: string
  } = {},
) {
  const b = new Events().turnStart(1).user('运行测试并确认通过。')
  b.toolCall(
    1,
    1,
    't-1',
    options.name ?? 'pwsh',
    options.args ?? JSON.stringify({ command: options.command ?? 'pnpm test' }),
  )
  b.toolResult(1, 1, 't-1', output, {
    ...(options.isError === undefined ? {} : { isError: options.isError }),
    ...(options.error === undefined ? {} : { error: options.error }),
  })
  const snapshot = build(b.build(), options.outcomes === undefined ? {} : { finalOutcomes: options.outcomes })
  const record = snapshot.evidence.find((item) => item.kind === 'tool')
  if (record?.kind !== 'tool') throw new Error('expected tool record')
  return { snapshot, record }
}

describe('unified evidence: output summary edge cases', () => {
  it('parses mocha, jest and pytest counts including skipped/pending tests', () => {
    const mocha = testRecordFor('5 passing (20ms)\n1 failing\n1 pending\n[exit code: 1]')
    expect(mocha.record.testCounts).toEqual({ passed: 5, failed: 1, skipped: 1 })
    expect(mocha.record.testOutcome).toBe('failed')

    const jest = testRecordFor('Tests: 2 passed, 1 failed, 1 skipped\n[exit code: 1]')
    expect(jest.record.testCounts).toEqual({ passed: 2, failed: 1, skipped: 1 })

    const pytest = testRecordFor('=== 3 passed, 2 skipped in 0.01s ===\n[exit code: 0]')
    expect(pytest.record.testCounts).toEqual({ passed: 3, failed: 0, skipped: 2 })
    expect(pytest.record.testOutcome).toBe('passed')

    const none = testRecordFor('running tests\n[exit code: 0]')
    expect(none.record.testCounts).toBeUndefined()
    expect(none.record.testOutcome).toBe('passed')
  })

  it('covers failed, interrupted, sandbox and empty test outcomes', () => {
    expect(testRecordFor('boom', { isError: true }).record.testOutcome).toBe('failed')
    expect(testRecordFor('[timed out after 10s]\n[exit code: 0]').record.testOutcome).toBe('failed')
    expect(testRecordFor('[sandbox: denied]\n[exit code: 0]').record.testOutcome).toBe('failed')
    expect(testRecordFor('No test files found\n[exit code: 1]').record.testOutcome).toBe('unknown')
    const nullExit = testRecordFor('Tests  3 passed (3)', {
      outcomes: new Map([['t-1', { isError: false, exitCode: null }]]),
    })
    expect(nullExit.record.testOutcome).toBe('failed')
    expect(nullExit.record.exitCode).toBeNull()
    expect(testRecordFor('Tests  1 failed | 2 passed (3)\n[exit code: 0]').record.testOutcome).toBe('failed')
    expect(testRecordFor('2 tests failed\n[exit code: 0]').record.testOutcome).toBe('failed')
    expect(testRecordFor('Tests  0 passed (0)').record.testOutcome).toBe('unknown')
    expect(testRecordFor('Tests  2 passed (2)').record.testOutcome).toBe('passed')
  })

  it('extracts key errors with error metadata and falls back to the tail lines', () => {
    const withMeta = testRecordFor('Tests  1 failed\nFAIL src/a.test.ts\n[exit code: 1]', {
      error: { name: 'ShellError', code: 'EXIT', reason: 'command failed' },
    })
    expect(
      withMeta.record.errors?.some((line) => line.includes('[error ShellError:EXIT: command failed]')),
    ).toBe(true)
    expect(withMeta.record.output).toContain('key errors')

    const codeOnly = testRecordFor('x', {
      isError: true,
      error: { code: 'E_CODE', reason: 'why' },
    })
    expect(codeOnly.record.errors?.some((line) => line.includes('[error E_CODE: why]'))).toBe(true)

    const tail = testRecordFor('something bad\n[exit code: 2]', {
      name: 'pwsh',
      args: JSON.stringify({ command: 'pnpm build' }),
    })
    expect(tail.record.errors?.some((line) => line.includes('something bad'))).toBe(true)
  })

  it('formats test and command summaries without inventing output', () => {
    const countsOnly = testRecordFor('Tests  2 passed (2)\nDuration 2ms\nStart at x', {
      outcomes: new Map([['t-1', { isError: false, exitCode: 0 }]]),
    })
    expect(countsOnly.record.output).toContain('tests: 2 passed, 0 failed')

    const verboseOnly = testRecordFor('only verbose lines')
    expect(verboseOnly.record.output).toBe('only verbose lines')

    const emptyCommand = testRecordFor('', {
      name: 'pwsh',
      args: JSON.stringify({ command: 'pnpm build' }),
    })
    expect(emptyCommand.record.output).toBe('(no output)')

    const exitOnly = testRecordFor('', {
      name: 'pwsh',
      args: JSON.stringify({ command: 'pnpm build' }),
      outcomes: new Map([['t-1', { isError: false, exitCode: 0 }]]),
    })
    expect(exitOnly.record.output).toBe('[exit code: 0]')

    const failedNoErrors = testRecordFor('fatal happened\n[exit code: 2]', {
      name: 'pwsh',
      args: JSON.stringify({ command: 'pnpm build' }),
    })
    expect(failedNoErrors.record.output).toContain('fatal happened')
  })

  it('accepts string content and non-text blocks from tool/PTC results', () => {
    const b = new Events().turnStart(1).user('运行测试。')
    b.toolCall(1, 1, 'root', 'run_code', '{"code":"..."}')
    b.push('tool/ptc-dispatch', {
      rootCallId: 'root',
      parentCallId: 'root',
      subCallId: 'root:ptc:1',
      name: 'pwsh',
      arguments: { command: 'pnpm test' },
      content: 'Tests  4 passed (4)',
      isError: false,
    })
    const snapshot = build(b.build())
    expect(snapshot.evidence).toHaveLength(1)
    const record = snapshot.evidence[0]
    if (record?.kind !== 'tool') throw new Error('expected tool')
    expect(record.testCounts).toEqual({ passed: 4, failed: 0 })
    expect(record.testOutcome).toBe('passed')
  })
})

describe('unified evidence: path diffs, artifacts and truncation flags', () => {
  it('canonicalizes absolute and relative paths to one path-keyed change and artifact', () => {
    const b = new Events().turnStart(1).user('修改 src/a.ts 并查看结果。')
    toolResult(
      b,
      1,
      1,
      'edit-abs',
      'edit',
      '{"path":"D:/repo/src/a.ts","old_string":"a","new_string":"b"}',
      'ok',
    )
    toolResult(b, 1, 2, 'edit-rel', 'edit', '{"path":"src/a.ts","old_string":"b","new_string":"c"}', 'ok')
    const osPath = 'D:\\repo\\src\\a.ts'
    const snapshot = build(b.build(), {
      workspace: workspace('ws-1', [{ path: osPath, change: 'modified', digest: 'd' }]),
      readArtifact: () => ({ content: 'updated', truncated: false }),
    })
    expect(snapshot.workspaceChanges).toHaveLength(1)
    expect(snapshot.workspaceChanges?.[0]?.path).toBe('src/a.ts')
    expect(snapshot.workspaceChanges?.[0]?.diff).toContain('+c')
    expect(snapshot.artifacts).toHaveLength(1)
    expect(snapshot.artifacts?.[0]?.path).toBe('src/a.ts')
    expect(JSON.stringify(snapshot.evidence)).not.toContain('D:/repo')
    expect(JSON.stringify(snapshot.workspaceChanges)).not.toContain('D:/repo')
  })

  it('extracts diffs from write/edit/delete arguments and direct/meta patches', () => {
    const b = new Events().turnStart(1).user('修改多个文件。')
    toolResult(b, 1, 1, 'write-1', 'write', '{"path":"docs/new.md","content":"hello"}', 'ok')
    toolResult(
      b,
      1,
      2,
      'edit-1',
      'edit',
      '{"path":"src/x.ts","old_string":"a\\nb\\nc","new_string":"a\\nB\\nc"}',
      'ok',
    )
    toolResult(b, 1, 3, 'delete-1', 'delete_file', '{"path":"src/old.ts"}', 'ok')
    toolResult(
      b,
      1,
      4,
      'patch-1',
      'edit',
      '{"path":"src/p.ts","diff":"--- a/src/p.ts\\n+++ b/src/p.ts\\n@@ -1 +1 @@\\n-old\\n+new"}',
      'ok',
    )
    toolResult(b, 1, 5, 'create-1', 'create_file', '{"path":"src/new.ts","content":"created"}', 'ok')
    toolResult(b, 1, 6, 'unknown-write', 'edit', '{"path":"src/u.ts","content":"x"}', 'ok')
    const snapshot = build(b.build())
    const changes = new Map(snapshot.workspaceChanges?.map((change) => [change.path, change]))
    expect(changes.get('docs/new.md')?.change).toBe('added')
    expect(changes.get('docs/new.md')?.diff).toContain('+hello')
    expect(changes.get('src/x.ts')?.change).toBe('modified')
    expect(changes.get('src/x.ts')?.diff).toContain('-b')
    expect(changes.get('src/x.ts')?.diff).toContain('+B')
    expect(changes.get('src/old.ts')?.change).toBe('deleted')
    expect(changes.get('src/p.ts')?.diff).toContain('+new')
    expect(changes.get('src/new.ts')?.change).toBe('added')
    expect(changes.get('src/u.ts')?.change).toBe('unknown')
  })

  it('extracts result-time meta diffs including added, deleted, nested and array forms', () => {
    const b = new Events().turnStart(1).user('修改三个文件。')
    b.toolCall(1, 1, 'write-1', 'write', '{}')
    b.toolResult(1, 1, 'write-1', 'ok')
    const meta = {
      presentation: {
        diffs: [
          { path: 'src/added.ts', oldText: null, newText: 'brand new' },
          { path: 'src/deleted.ts', oldText: 'gone', newText: '' },
          { file_path: 'src/patched.ts', diff: '--- /dev/null\n+++ b/src/patched.ts\n+added' },
        ],
      },
      nested: [{ path: 'src/unchanged.ts', oldText: 'same', newText: 'same' }],
    }
    const result = b.build()
    // Replace the final tool result with one carrying structured meta.
    const withMeta: EventLike[] = result.map((item) =>
      item.type === 'tool/result'
        ? { ...item, data: { ...(item.data as Record<string, unknown>), meta } }
        : item,
    )
    const snapshot = build(withMeta)
    const changes = new Map(snapshot.workspaceChanges?.map((change) => [change.path, change]))
    expect(changes.get('src/added.ts')?.change).toBe('added')
    expect(changes.get('src/added.ts')?.diff).toContain('+brand new')
    expect(changes.get('src/deleted.ts')?.change).toBe('deleted')
    expect(changes.get('src/deleted.ts')?.diff).toContain('-gone')
    expect(changes.get('src/patched.ts')?.change).toBe('added')
    expect(changes.get('src/unchanged.ts')?.diff).toBeUndefined()
  })

  it('marks workspace truncation when changes/diffs exceed bounds, keeping the newest paths', () => {
    const b = new Events().turnStart(1).user('修改 40 个文件。')
    const files = []
    for (let index = 0; index < 40; index += 1) {
      files.push({ path: `src/file-${index}.ts`, change: 'modified' as const, digest: `d-${index}` })
    }
    const snapshot = build(b.build(), { workspace: workspace('ws-many', files) })
    expect(snapshot.workspaceChanges?.length).toBe(32)
    expect(snapshot.truncated?.workspace).toBe(true)

    const big = new Events().turnStart(1).user('修改 long.ts。')
    toolResult(
      big,
      1,
      1,
      'edit-long',
      'edit',
      JSON.stringify({ path: 'src/long.ts', old_string: 'x'.repeat(5000), new_string: 'y'.repeat(5000) }),
      'ok',
    )
    const longSnapshot = build(big.build())
    expect(longSnapshot.truncated?.workspace).toBe(true)
    expect(longSnapshot.workspaceChanges?.[0]?.diff?.length ?? 0).toBeLessThanOrEqual(1000)
  })

  it('reads artifacts lazily, bounds their count/size and tolerates reader failures', () => {
    const b = new Events().turnStart(1).user('修改五个文件。')
    for (let index = 0; index < 6; index += 1) {
      toolResult(
        b,
        1,
        index + 1,
        `edit-${index}`,
        'edit',
        JSON.stringify({ path: `src/f${index}.ts`, old_string: 'a', new_string: 'b' }),
        'ok',
      )
    }
    const snapshot = build(b.build(), {
      readArtifact: (path) => {
        if (path === 'src/f0.ts') throw new Error('denied')
        if (path === 'src/f1.ts') return undefined
        if (path === 'src/f2.ts') return { content: 'x'.repeat(9_000), truncated: false }
        return { content: 'ok', truncated: true }
      },
    })
    expect(snapshot.artifacts).toHaveLength(4)
    expect(snapshot.artifacts?.[0]?.path).toBe('src/f5.ts')
    expect(snapshot.artifacts?.every((artifact) => artifact.truncated === true)).toBe(true)
    expect(snapshot.truncated?.artifacts).toBe(true)
  })

  it('keeps the final non-interrupted answer and returns long answers intact within the hard limit', () => {
    const b = new Events().turnStart(1).user('请把下面这段文字翻译成英文：春天来了。')
    b.assistant(1, 1, 'draft answer')
    b.assistant(1, 2, 'with tool call', {
      toolCalls: [{ id: 'x', name: 'pwsh', arguments: '{"command":"echo hi"}' }],
    })
    b.push('assistant/message', {
      turn: 1,
      step: 3,
      interrupted: true,
      message: {
        id: 'a-int',
        role: 'assistant',
        content: [{ type: 'text', text: 'interrupted answer' }],
        source: { kind: 'model', provider: 'p', model: 'm' },
      },
    })
    const interrupted = build(b.build())
    expect(interrupted.deliverable).toBe(
      '<<<FORTISLOOP_RESPONSE 1>>>\ndraft answer\n\n<<<FORTISLOOP_RESPONSE 2 | with-tool-call>>>\nwith tool call',
    )
    expect(interrupted.truncated?.deliverable).not.toBe(true)

    const long = new Events().turnStart(1).user('请把下面这段文字翻译成英文：春天来了。')
    const answer = 'x'.repeat(25_000)
    long.assistant(1, 1, answer)
    const huge = build(long.build())
    expect(huge.deliverable).toBe(answer)
    expect(huge.deliverable?.length).toBeGreaterThan(24_000)
    expect(huge.truncated?.deliverable).not.toBe(true)

    const over = new Events()
      .turnStart(1)
      .user('请把下面这段文字翻译成英文：春天来了。')
      .assistant(1, 1, 'y'.repeat(MAX_VERIFICATION_DELIVERABLE_CHARS + 1))
    expect(() => build(over.build())).toThrow('fortisloop: main answer exceeds the supported size limit')
  })

  it('handles oversized requirement totals and malformed carried findings', () => {
    const b = new Events().turnStart(1).user(`要求一：${'必须保留 A。'.repeat(3_000)}`)
    b.turnStart(2).user(`另外要求二：${'必须保留 B。'.repeat(3_000)}`)
    b.turnStart(3).user(`另外要求三：${'必须保留 C。'.repeat(3_000)}`)
    const snapshot = build(b.build(), {}, 3)
    const total = (snapshot.requirements ?? []).reduce((sum, item) => sum + item.text.length, 0)
    expect(total).toBeLessThanOrEqual(40_000)
    expect(snapshot.truncated?.requirements).toBe(true)
    const texts = (snapshot.requirements ?? []).map((item) => item.text).join('\n')
    expect(texts).toContain('必须保留 A')
    expect(texts).toContain('必须保留 B')
    expect(texts).toContain('必须保留 C')

    const malformed = new Events().turnStart(1).user('修复 src/a.ts。')
    const withFindings = build(malformed.build(), {
      previousFindings: [
        { requirementId: 'R1', type: 'unknown' as never, requirement: 'a', finding: 'b', suggestion: 'c' },
        null as never,
        { requirementId: 'R1', type: 'missing', requirement: 'x', finding: 'y', suggestion: 'z' },
      ],
    })
    expect(withFindings.previousFindings).toHaveLength(2)
    expect(withFindings.previousFindings?.[0]?.type).toBeUndefined()
  })
})

describe('unified evidence: irreversible execution evidence forms', () => {
  const ALL_REQUESTS = '请发布并部署到生产；上传文件；发送邮件；删除远程存储桶；支付账单；推送标签。'

  function actionBuild(command: string, options: { name?: string; args?: string; isError?: boolean } = {}) {
    const b = new Events().turnStart(1).user(ALL_REQUESTS)
    const args =
      options.args ??
      (options.name === undefined || options.name === 'pwsh' ? JSON.stringify({ command }) : '{}')
    b.toolCall(1, 1, 'act-1', options.name ?? 'pwsh', args).toolResult(
      1,
      1,
      'act-1',
      '[exit code: 0]',
      options.isError === true
        ? { isError: true, error: { name: 'ToolError', code: 'E_ACT', reason: 'failed' } }
        : {},
    )
    return build(b.build())
  }

  it('classifies observed commands without claiming correspondence to the requested operation', () => {
    const positives = [
      'git push --tags',
      'git push origin v1.2.3',
      'git push --delete origin v1',
      'gh release create v1.2.3',
      'gh release upload v1 asset.zip',
      'gh release delete v1',
      'gh pr create --title docs',
      'npm publish',
      'pnpm -C packages/a publish',
      'pnpm run release',
      'pnpm deploy',
      'yarn run deploy',
      'kubectl apply -f deploy.yaml',
      'kubectl delete pod demo',
      'helm upgrade demo chart',
      'terraform apply -auto-approve',
      'serverless deploy',
      'aws s3 cp file.txt s3://bucket/file.txt',
      'aws s3 rm s3://bucket/file.txt',
      'gcloud run deploy demo',
      'docker push repo/image:1',
      'twine upload dist/pkg',
      'scp dist/pkg user@host:/tmp/pkg',
      'curl -X POST https://example.test/hook',
      'Invoke-RestMethod -Method Post -Body data',
      'mail -s subject user@example.test < report.txt',
      'stripe charges create',
      'bash -c "git push --tags"',
      'sudo -u me npm publish',
      'env A=1 pnpm publish',
      'npx -p pkg gh release create v2',
      'pnpm exec npm publish',
    ]
    for (const command of positives) {
      const snapshot = actionBuild(command)
      expect(snapshot.irreversible?.executed, command).toBe(false)
      expect(snapshot.irreversible?.executedKinds?.length ?? 0, command).toBeGreaterThan(0)
      expect(JSON.parse(snapshot.operationObservations?.[0]?.input ?? '{}').command, command).toBe(command)
    }

    for (const [name, kind] of [
      ['deploy', 'deploy'],
      ['release', 'release'],
      ['publish', 'publish'],
      ['upload', 'upload'],
      ['send_email', 'send'],
      ['pay', 'payment'],
    ] as const) {
      const snapshot = actionBuild('', { name })
      expect(snapshot.irreversible?.executed, name).toBe(false)
      expect(snapshot.irreversible?.executedKinds, name).toContain(kind)
    }
  })

  it('does not mark dry runs, help, reads or mentions as executed actions', () => {
    const negatives = [
      'git push --dry-run --tags',
      'git push -n origin v1',
      'git push --help',
      'gh release create --dry-run v1',
      'gh release view v1',
      'gh release list',
      'npm publish --dry-run',
      'pnpm run release:verify',
      'kubectl apply --dry-run=client -f x.yaml',
      'helm upgrade --dry-run demo chart',
      'terraform plan',
      'curl https://example.test/',
      'echo "git push --tags"',
      'grep "npm publish" package.json',
      'rg "git push" src',
      'cat deploy.sh',
      'node -e "console.log(\'pnpm publish\')"',
      '# git push --tags',
      'git status',
      'ls -la',
    ]
    for (const command of negatives) {
      const snapshot = actionBuild(command)
      expect(snapshot.irreversible?.executed, command).toBe(false)
    }
  })

  it('retains a failed action with structured error metadata and never counts its exit code', () => {
    const b = new Events().turnStart(1).user('完成以后发布正式版0.1.0。')
    b.toolCall(1, 1, 'push-1', 'pwsh', '{"command":"git push --tags"}').toolResult(
      1,
      1,
      'push-1',
      'remote rejected\n[exit code: 1]',
      { error: { name: 'ShellError', code: 'EXIT', reason: 'push rejected' } },
    )
    const snapshot = build(b.build())
    expect(snapshot.irreversible?.executed).toBe(false)
    expect(snapshot.evidence.some((record) => record.kind === 'tool' && record.ok === false)).toBe(true)
    expect(
      snapshot.evidence.some(
        (record) => record.kind === 'tool' && record.errors?.some((line) => line.includes('push rejected')),
      ),
    ).toBe(true)
  })
})

function baseWork(): Events {
  const b = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
  toolResult(b, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
  b.toolCall(1, 2, 'test-1', 'pwsh', testRun()).toolResult(
    1,
    2,
    'test-1',
    'Tests  2 passed (2)\n[exit code: 0]',
  )
  return b
}

describe('unified evidence: fingerprints, reuse blockers and helper edges', () => {
  it('computes pure fingerprints with identity/workspace/gate blockers', () => {
    const scope: ReviewScope = {
      taskKey: 'T1:2',
      stage: 'completion',
      mode: 'full',
      requirementIds: ['R1'],
      boundarySeq: 7,
      sinceSeq: null,
      focus: { unresolved: [], added: [], affected: [] },
    }
    const gate = {
      required: true,
      satisfied: false,
      latestChangeSeq: 4,
      latestTestSeq: 7,
      latestTestOutcome: 'failed' as const,
    }
    const missing = computeEvidenceFingerprint({
      scope,
      requirementRevision: 'r1',
      evidenceRevision: 'e1',
      gate,
    })
    expect(missing.blockers).toEqual(
      expect.arrayContaining([
        'different-session',
        'different-project',
        'workspace-unavailable',
        'gate-changed',
      ]),
    )
    expect(missing.cacheable).toBe(false)
    expect(missing.workspace).toBeUndefined()
    expect(missing.gate).toBe('unsatisfied')
    expect(missing.key).toMatch(/^[a-f0-9]{64}$/)

    const okay = computeEvidenceFingerprint({
      scope,
      sessionId: 's',
      projectRoot: 'p',
      requirementRevision: 'r1',
      evidenceRevision: 'e1',
      gate: { ...gate, required: false, satisfied: false, latestTestOutcome: null },
      workspace: { root: 'p', reliable: true, fingerprint: 'ws' },
    })
    expect(okay.cacheable).toBe(true)
    expect(okay.blockers).toEqual([])
    expect(okay.gate).toBe('not-required')
    expect(okay.workspace).toBe('ws')
  })

  it('covers every reuse blocker and the opt-in same-window fallback', () => {
    const events = baseWork().build()
    const base = build(events)
    const baseline = { scope: base.scope!, fingerprint: base.fingerprint! }
    const clean = { ...base, ...{} }
    expect(canReusePass(baseline, clean).reusable).toBe(true)
    expect(
      canReusePass(baseline, {
        ...base,
        scope: undefined,
        fingerprint: undefined,
      } as unknown as EvidenceSnapshot).blockers,
    ).toEqual(['scope-changed'])

    expect(canReusePass(baseline, build(events, { sessionId: 's2' })).blockers).toContain('different-session')
    expect(canReusePass(baseline, build(events, { projectRoot: 'p2' })).blockers).toContain(
      'different-project',
    )
    expect(canReusePass(baseline, build(events, { workspace: workspace('ws2') })).blockers).toContain(
      'workspace-changed',
    )
    const extra = baseWork()
    toolResult(extra, 1, 3, 'edit-2', 'edit', '{"path":"src/b.ts","old_string":"a","new_string":"b"}', 'ok')
    expect(canReusePass(baseline, build(extra.build())).blockers).toContain('evidence-changed')
    expect(
      canReusePass(baseline, build(baseWork().build(), { workspace: { root: PROJECT, reliable: false } }))
        .blockers,
    ).toContain('workspace-unavailable')

    const withUnresolved = build(events, { previousPass: baseline, unresolved: ['R1'] })
    expect(canReusePass(baseline, withUnresolved).blockers).toContain('unresolved-findings')
    const withFindings = build(events, {
      previousFindings: [{ requirementId: 'R1', requirement: 'a', finding: 'b', suggestion: 'c' }],
    })
    expect(canReusePass(baseline, withFindings).blockers).toContain('unresolved-findings')
    const previousUnresolved = {
      ...baseline,
      scope: { ...baseline.scope, focus: { ...baseline.scope.focus, unresolved: ['R1'] } },
    }
    expect(canReusePass(previousUnresolved, base).blockers).toContain('unresolved-findings')

    const prevChangedReq = {
      ...baseline,
      fingerprint: { ...baseline.fingerprint, requirementRevision: 'other' },
    }
    expect(canReusePass(prevChangedReq, base).blockers).toContain('requirements-changed')
    const prevTask = { ...baseline, scope: { ...baseline.scope, taskKey: 'other' } }
    expect(canReusePass(prevTask, base).blockers).toContain('task-changed')
    const prevStage = { ...baseline, scope: { ...baseline.scope, stage: 'pre-action' as const } }
    expect(canReusePass(prevStage, base).blockers).toContain('stage-incompatible')
    const prevGate = { ...baseline, fingerprint: { ...baseline.fingerprint, gate: 'unsatisfied' as const } }
    expect(canReusePass(prevGate, base).blockers).toContain('gate-changed')
    const prevEmptyScope = {
      ...baseline,
      scope: { ...baseline.scope, requirementIds: [] },
    }
    expect(canReusePass(prevEmptyScope, base).blockers).toContain('scope-changed')
    expect(canReusePass(prevEmptyScope, base).blockers).toContain('incomplete-pass-scope')
    const prevWorkspaceChanged = {
      ...baseline,
      fingerprint: { ...baseline.fingerprint, workspace: 'other-ws' },
    }
    expect(canReusePass(prevWorkspaceChanged, base).blockers).toContain('workspace-changed')

    const unreliable = build(events, { workspace: { root: PROJECT, reliable: false } })
    const unreliableBaseline = { scope: unreliable.scope!, fingerprint: unreliable.fingerprint! }
    expect(canReusePass(unreliableBaseline, unreliable).reusable).toBe(false)
    const sameWindow = canReusePass(unreliableBaseline, unreliable, { allowSameWindow: true })
    expect(sameWindow.reusable).toBe(true)
    const reliableBaseline = { scope: base.scope!, fingerprint: base.fingerprint! }
    expect(canReusePass(reliableBaseline, unreliable).blockers).toContain('workspace-unavailable')
    expect(canReusePass(reliableBaseline, unreliable, { allowSameWindow: true }).reusable).toBe(true)
    expect(canReusePass(unreliableBaseline, base, { allowSameWindow: true }).reusable).toBe(true)
    const unsatisfied = build(
      (() => {
        const b = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。')
        toolResult(b, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
        b.toolCall(1, 2, 'test-1', 'pwsh', testRun()).toolResult(
          1,
          2,
          'test-1',
          'Tests  1 failed\n[exit code: 1]',
        )
        return b
      })().build(),
    )
    expect(
      canReusePass({ scope: unsatisfied.scope!, fingerprint: unsatisfied.fingerprint! }, unsatisfied)
        .blockers,
    ).toContain('gate-changed')
  })

  it('handles selection helpers and control events, including malformed and PTC forms', () => {
    const b = new Events().turnStart(1).user('修复 src/a.ts。')
    b.toolCall(1, 1, 'v-1', 'verify_task', '{}').toolResult(1, 1, 'v-1', 'PASS')
    b.push('tool/ptc-dispatch-start', {
      rootCallId: 'root-v',
      parentCallId: 'root-v',
      subCallId: 'root-v:ptc:1',
      name: 'verify_task',
      arguments: '{}',
    })
    b.push('tool/ptc-dispatch-start', {
      rootCallId: 'root-v',
      parentCallId: 'root-v:ptc:1',
      subCallId: 'root-v:ptc:1:child',
      name: 'read',
      arguments: '{"path":"x"}',
    })
    b.push('tool/ptc-dispatch', {
      rootCallId: 'root-v',
      parentCallId: 'root-v:ptc:1',
      subCallId: 'root-v:ptc:1:child',
      name: 'read',
      arguments: '{"path":"x"}',
      content: 'child verifier read',
    })
    b.push('tool/ptc-dispatch', { rootCallId: 'root-v', name: 'verify_task', content: 'PASS' })
    b.push('subagent/catalog', { turn: 1 })
    b.push('tool/result', { turn: 1, step: 1, callId: 'v-1', message: { isError: false } })
    b.push('tool/call', { name: 'verify_task' })
    b.push('tool/result', { message: { source: { callId: 'v-1' } } })
    b.push('tool/call', { turn: 1, step: 1, callId: 'a-1', name: 'edit', arguments: '{"path":"src/a.ts"}' })
    const assistantOnlyCall = event2('assistant/message', {
      turn: 1,
      step: 1,
      message: {
        id: 'am',
        role: 'assistant',
        content: [
          { type: 'tool-call', id: 'from-assistant', name: 'pwsh', arguments: '{"command":"pnpm test"}' },
        ],
        source: { kind: 'model', provider: 'p', model: 'm' },
      },
    })
    const events = [
      ...b.build(),
      assistantOnlyCall,
      event2('tool/result', {
        turn: 1,
        step: 1,
        message: {
          id: 'r',
          role: 'tool',
          source: { kind: 'tool', callId: 'from-assistant' },
          content: [{ type: 'text', text: 'Tests  1 passed (1)' }],
          isError: false,
        },
      }),
      event2('tool/result', {
        turn: 1,
        step: 1,
        callId: 'by-data',
        message: { role: 'tool', content: 'plain text', isError: false },
      }),
      event2('tool/ptc-dispatch', {
        rootCallId: 'root-s',
        parentCallId: 'root-s',
        subCallId: 'root-s:ptc:1',
        arguments: { command: 'pnpm test' },
        content: [{ type: 'text', text: 'Tests  1 passed (1)' }],
      }),
      event2('tool/ptc-dispatch', {
        rootCallId: 'root-s',
        parentCallId: 'root-s',
        name: 'pwsh',
        arguments: '{}',
        content: 'no sub id',
      }),
      event2('tool/ptc-dispatch-start', { rootCallId: 'empty' }),
      event2('tool/result', { turn: 1, step: 1, message: { role: 'tool', isError: false } }),
      { type: 'tool/result', seq: Number.NaN, data: {} },
      { type: 'unknown/event', seq: 999, data: undefined },
    ]
    const selected = selectVerificationTaskEvents(events, 1, { forceContinuation: true })
    expect(selected).not.toBeNull()
    expect(selected?.events.some((item) => JSON.stringify(item).includes('verify_task'))).toBe(false)
    expect(selected?.events.some((item) => JSON.stringify(item).includes('subagent/catalog'))).toBe(false)
    expect(
      selected?.events.some((item) => item.type === 'tool/call' && JSON.stringify(item).includes('a-1')),
    ).toBe(true)
    expect(selectVerificationTaskTurns(events, 99)).toBeNull()
    expect(selectVerificationTaskTurns(events, 1)).not.toBeNull()
    expect(selectVerificationTaskEvents([], 1)).toBeNull()

    // A valid but sparse event stream must still build without throwing.
    const built = buildVerificationSnapshot({
      events,
      turn: 1,
      sessionId: SESSION,
      projectRoot: PROJECT,
      workspace: workspace(),
    } as never)
    expect(built).not.toBeNull()
  })

  it('handles invalid result shapes, read-only/failed filtering and assistant tool-call fallbacks', () => {
    const b = new Events().turnStart(1).user('检查文件并运行测试。')
    b.assistant(1, 1, 'run', {
      toolCalls: [{ id: 'from-assistant', name: 'pwsh', arguments: '{"command":"pnpm test"}' }],
    })
    b.toolResult(1, 1, 'from-assistant', 'Tests  1 passed (1)')
    toolResult(b, 1, 2, 'read-ok', 'read_file', '{"path":"x"}', 'file content')
    toolResult(b, 1, 3, 'read-fail', 'read_file', '{"path":"missing"}', 'not found', { isError: true })
    toolResult(b, 1, 4, 'unknown-ok', 'custom_tool', '{}', 'custom output')
    toolResult(b, 1, 5, 'run-code-only', 'run_code', '{"code":"x"}', 'stdout')
    toolResult(b, 1, 6, 'ask-1', 'ask_user_question', '{}', 'answer')
    toolResult(b, 1, 7, 'agent-1', 'subagent', '{}', 'report')
    toolResult(b, 1, 8, 'todo-1', 'todo_write', '{}', 'plan')
    toolResult(b, 1, 9, 'verify-1', 'verify_task', '{}', 'PASS')
    const snapshot = build(b.build())
    const tools = snapshot.evidence.filter((record) => record.kind === 'tool').map((record) => record.tool)
    expect(tools).toContain('pwsh')
    expect(tools).toContain('custom_tool')
    expect(tools).toContain('read_file')
    expect(tools.filter((tool) => tool === 'read_file')).toHaveLength(1)
    expect(tools).not.toContain('run_code')
    expect(tools).not.toContain('ask_user_question')
    expect(tools).not.toContain('subagent')
    expect(tools).not.toContain('todo_write')
    expect(tools).not.toContain('verify_task')
    expect(
      snapshot.evidence.some((record) => record.kind === 'tool' && record.tool === 'read_file' && !record.ok),
    ).toBe(true)
  })

  it('owns malformed workspace paths, incrementality overrides and task pivots', () => {
    const events = baseWork().build()
    const base = build(events)
    const baseline = { scope: base.scope!, fingerprint: base.fingerprint! }
    expect(build(events, { previousPass: baseline, forceFull: true }).scope?.mode).toBe('full')
    expect(build(events, { previousPass: baseline, sessionId: 's2' }).scope?.mode).toBe('full')
    expect(build(events, { previousPass: baseline, projectRoot: 'p2' }).scope?.mode).toBe('full')
    expect(
      build(events, {
        previousPass: baseline,
        workspace: { root: PROJECT, reliable: false },
      }).scope?.mode,
    ).toBe('incremental')
    expect(
      build(events, {
        previousPass: baseline,
        workspace: { root: PROJECT, reliable: false, files: [{ path: '', change: 'modified' }] },
      }).workspaceChanges?.map((change) => change.path),
    ).toEqual(['src/a.ts'])

    const pivot = new Events().turnStart(1).user('修复 src/a.ts 并运行测试。').turnEnd(1)
    pivot.turnStart(2).user('写一首短诗。').assistant(2, 1, '诗')
    expect(build(pivot.build(), { previousPass: baseline }, 2).scope?.mode).toBe('full')
    expect(buildVerificationSnapshot({ events, turn: 99 })).toBeNull()

    const testsOnly = new Events().turnStart(1).user('运行测试并确认通过。')
    toolResult(testsOnly, 1, 1, 't-1', 'pwsh', testRun(), 'Tests  1 passed (1)\n[exit code: 0]')
    const first = build(testsOnly.build())
    const extra = new Events().turnStart(1).user('运行测试并确认通过。')
    toolResult(extra, 1, 1, 't-1', 'pwsh', testRun(), 'Tests  1 passed (1)\n[exit code: 0]')
    toolResult(extra, 1, 2, 't-2', 'pwsh', testRun(), 'Tests  2 passed (2)\n[exit code: 0]')
    const next = build(extra.build(), {
      previousPass: { scope: first.scope!, fingerprint: first.fingerprint! },
    })
    expect(next.scope?.focus.affected.length).toBeGreaterThan(0)
  })

  it('checks incremental focus for changed paths and test evidence', () => {
    const b = new Events().turnStart(1).user('修改 src/a.ts；保持 README 说明；并运行测试确认通过。')
    toolResult(b, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    b.toolCall(1, 2, 'test-1', 'pwsh', testRun()).toolResult(
      1,
      2,
      'test-1',
      'Tests  1 passed (1)\n[exit code: 0]',
    )
    const base = build(b.build())
    const baseline = { scope: base.scope!, fingerprint: base.fingerprint! }
    const c = new Events().turnStart(1).user('修改 src/a.ts；保持 README 说明；并运行测试确认通过。')
    toolResult(c, 1, 1, 'edit-1', 'edit', '{"path":"src/a.ts","old_string":"a","new_string":"b"}', 'ok')
    c.toolCall(1, 2, 'test-1', 'pwsh', testRun()).toolResult(
      1,
      2,
      'test-1',
      'Tests  1 passed (1)\n[exit code: 0]',
    )
    toolResult(c, 1, 3, 'edit-2', 'edit', '{"path":"src/a.ts","old_string":"b","new_string":"c"}', 'ok')
    const snapshot = build(c.build(), { previousPass: baseline })
    expect(snapshot.scope?.mode).toBe('incremental')
    expect(snapshot.scope?.focus.affected).toContain('R1')
  })
})

let nextEventSeq = 1_000

function event2(type: string, data: unknown): EventLike {
  nextEventSeq += 1
  return { type, seq: nextEventSeq, data }
}

describe('unified evidence: final branch edges', () => {
  it('bounds and dedupes prior findings including non-string fields', () => {
    expect(normalizePreviousFindings(undefined)).toEqual([])
    const many = Array.from({ length: 10 }, (_, index) => ({
      requirement: `req-${index}`,
      finding: `finding-${index}`,
      suggestion: `suggestion-${index}`,
    }))
    expect(normalizePreviousFindings(many)).toHaveLength(8)
    expect(normalizePreviousFindings(many).at(-1)?.finding).toBe('finding-7')
    const sparse = normalizePreviousFindings([
      { requirementId: '  ', requirement: 'r', finding: 'f', suggestion: 's', type: 'missing' },
      { requirement: 123 as never, finding: 'f', suggestion: 's' },
      { requirement: 'r', finding: 'f', suggestion: 's' },
    ])
    expect(sparse).toHaveLength(2)
    expect(sparse[0]?.requirementId).toBeUndefined()
  })

  it('summarizes scopes and reports missing identity or workspace branches', () => {
    const events = baseWork().build()
    const base = build(events)
    expect(summarizeVerificationScope(base)).toContain('completion/full')
    const noScope = {
      turn: 7,
      evidence: [],
      gate: base.gate,
      language: 'en',
    } as EvidenceSnapshot
    expect(summarizeVerificationScope(noScope)).toBe('turn 7')
    expect(summarizeVerificationScope({ ...noScope, turn: 0 })).toBe('scope missing')

    const baseline = { scope: base.scope!, fingerprint: base.fingerprint! }
    const noWorkspaceCurrent = {
      ...base,
      fingerprint: { ...base.fingerprint!, workspace: undefined } as never,
    }
    const droppedCurrent = {
      ...base,
      fingerprint: (() => {
        const { workspace: _omitted, ...rest } = base.fingerprint!
        void _omitted
        return { ...rest, cacheable: true }
      })(),
    }
    expect(canReusePass(baseline, noWorkspaceCurrent).blockers).toContain('workspace-changed')
    expect(canReusePass(baseline, droppedCurrent).blockers).toContain('workspace-unavailable')
  })

  it('covers continuation forcing, empty histories and root-equal paths', () => {
    const first = new Events().turnStart(1).user('修复 src/a.ts。').turnEnd(1)
    first.turnStart(2).user('写一首短诗。').turnEnd(2)
    const forced = build(first.build(), { forceContinuation: true }, 2)
    expect(forced.scope?.requirementIds).toEqual(['R1', 'R2'])
    expect(buildVerificationSnapshot({ events: first.build(), turn: 3 })).toBeNull()
    const notice = new Events().turnStart(1).user('Background subagent finished.', 'subagent-settled').build()
    expect(buildVerificationSnapshot({ events: notice, turn: 1 })).toBeNull()

    const b = new Events().turnStart(1).user('修改文件。')
    toolResult(
      b,
      1,
      1,
      'edit-root',
      'edit',
      JSON.stringify({ path: 'D:/repo', old_string: 'a', new_string: 'b' }),
      'ok',
    )
    const snapshot = build(b.build(), {
      workspace: workspace('ws-root', [{ path: '.', change: 'modified' }]),
    })
    expect(snapshot.workspaceChanges?.[0]?.path).toBe('.')
  })

  it('does not duplicate error metadata already present in command output', () => {
    const { record } = testRecordFor('[error ShellError:EXIT: failed]\\n[exit code: 1]', {
      name: 'pwsh',
      args: JSON.stringify({ command: 'pnpm build' }),
      error: { name: 'ShellError', code: 'EXIT', reason: 'failed' },
    })
    expect(record.output.match(/\[error ShellError:EXIT: failed\]/g)).toHaveLength(1)
  })
})

describe('unified evidence: review blocker regressions', () => {
  it('recognizes quoted executable test commands while rejecting mentions and simulations', () => {
    const cases: readonly { command: string; isTest: boolean }[] = [
      {
        command: String.raw`& 'C:\Program Files\nodejs\node.exe' --test`,
        isTest: true,
      },
      {
        command: String.raw`& "C:\Program Files\nodejs\node.exe" --test`,
        isTest: true,
      },
      { command: 'pnpm.cmd test', isTest: true },
      { command: 'node --test', isTest: true },
      { command: 'echo "node --test"', isTest: false },
      { command: '# node --test', isTest: false },
      { command: String.raw`node -e "console.log('node --test')"`, isTest: false },
      { command: 'git commit -m "pnpm test"', isTest: false },
    ]
    for (const item of cases) {
      const b = new Events().turnStart(1).user('运行测试并确认通过。')
      b.toolCall(1, 1, 'test-1', 'pwsh', JSON.stringify({ command: item.command })).toolResult(
        1,
        1,
        'test-1',
        'Passed 1 test\n[exit code: 0]',
      )
      const snapshot = build(b.build())
      const record = snapshot.evidence.find((entry) => entry.kind === 'tool')
      expect(record?.kind === 'tool' && record.test, item.command).toBe(item.isTest)
      expect(snapshot.gate.satisfied, item.command).toBe(item.isTest)
      if (item.isTest && record?.kind === 'tool') {
        expect(record.testCounts, item.command).toEqual({ passed: 1, failed: 0 })
        expect(record.testOutcome, item.command).toBe('passed')
      }
    }
  })

  it('keeps middle explicit output constraints and marks every size omission as truncated', () => {
    const longRequirement = [
      '开头要求：必须保留 A。',
      'Fill sentence. '.repeat(1_000) + 'X'.repeat(2_000),
      'Return CSV only.',
      '只返回 CSV 格式，不要解释。',
      '结尾要求：必须保留 Z。',
    ].join('\n')
    const b = new Events().turnStart(1).user(longRequirement).build()
    const snapshot = build(b)
    expect(snapshot.requirements?.[0]?.text).toContain('Return CSV only.')
    expect(snapshot.requirements?.[0]?.text).toContain('只返回 CSV 格式')
    expect(snapshot.requirements?.[0]?.text).toContain('开头要求：必须保留 A')
    expect(snapshot.requirements?.[0]?.text).toContain('结尾要求：必须保留 Z')
    expect(snapshot.truncated?.requirements).toBe(true)

    const inline = `开头要求：必须保留 A。${'Background detail. '.repeat(900)}Return CSV only. ${'More background. '.repeat(900)}结尾要求：必须保留 Z。`
    const inlineSnapshot = build(new Events().turnStart(1).user(inline).build())
    expect(inlineSnapshot.requirements?.[0]?.text).toContain('Return CSV only.')
    expect(inlineSnapshot.truncated?.requirements).toBe(true)

    // Different full source text that exposes the same visible constraints
    // must not share a requirement revision/cache key.
    const alternate = [
      '开头要求：必须保留 A。',
      'Fill sentence. '.repeat(1_000) + 'Y'.repeat(2_000),
      'Return CSV only.',
      '只返回 CSV 格式，不要解释。',
      '结尾要求：必须保留 Z。',
    ].join('\n')
    const other = build(new Events().turnStart(1).user(alternate).build())
    expect(snapshot.truncated?.requirements).toBe(true)
    expect(other.truncated?.requirements).toBe(true)
    expect(other.fingerprint?.requirementRevision).not.toBe(snapshot.fingerprint?.requirementRevision)
  })

  it('preserves full deliverables distinctly instead of truncating to a shared fragment', () => {
    const full = (marker: string): string => `${'H'.repeat(10_000)}${marker}${'T'.repeat(15_000)}`
    const a = new Events()
      .turnStart(1)
      .user('请把下面这段文字翻译成英文：春天来了。')
      .assistant(1, 1, full('X'))
    const b = new Events()
      .turnStart(1)
      .user('请把下面这段文字翻译成英文：春天来了。')
      .assistant(1, 1, full('Y'))
    const first = build(a.build())
    const second = build(b.build())
    expect(first.truncated?.deliverable).not.toBe(true)
    expect(second.truncated?.deliverable).not.toBe(true)
    expect(first.deliverable).not.toBe(second.deliverable)
    expect(first.deliverable).toContain('X')
    expect(second.deliverable).toContain('Y')
    expect(first.fingerprint?.evidenceRevision).not.toBe(second.fingerprint?.evidenceRevision)
  })
})

describe('unified evidence: focused independent-review regressions', () => {
  it('keeps python/poetry/uv test invocations and only real node --test options', () => {
    const cases: readonly { command: string; isTest: boolean }[] = [
      { command: 'python -m pytest', isTest: true },
      { command: 'python3 -m pytest -q', isTest: true },
      { command: 'poetry run pytest', isTest: true },
      { command: 'uv run pytest', isTest: true },
      { command: 'node --test test/a.js', isTest: true },
      { command: 'node --test --test-reporter spec', isTest: true },
      { command: 'node --test-name-pattern=foo --test', isTest: true },
      { command: 'node --require ./hook --test', isTest: true },
      { command: 'node scripts/seed.js --test-mode', isTest: false },
      { command: 'node scripts/seed.js --test', isTest: false },
      { command: 'node --test-mode script.js', isTest: false },
      { command: 'node --test-only', isTest: false },
      { command: 'node --test-name-pattern=foo script.js', isTest: false },
      { command: String.raw`node -e "console.log(1)" --test`, isTest: false },
      { command: String.raw`node --eval "console.log(1)" --test`, isTest: false },
      { command: 'node -- --test', isTest: false },
    ]
    for (const item of cases) {
      const b = new Events().turnStart(1).user('运行测试并确认通过。')
      b.toolCall(1, 1, 'test-1', 'pwsh', JSON.stringify({ command: item.command })).toolResult(
        1,
        1,
        'test-1',
        'Passed 1 test\n[exit code: 0]',
      )
      const snapshot = build(b.build())
      const record = snapshot.evidence.find((entry) => entry.kind === 'tool')
      expect(record?.kind === 'tool' && record.test, item.command).toBe(item.isTest)
      expect(snapshot.gate.satisfied, item.command).toBe(item.isTest)
    }
  })

  it('recognizes gh api default POST fields and focused publish commands without dry-run', () => {
    const commandKinds = (command: string): readonly string[] => {
      const b = new Events().turnStart(1).user('请检查当前代码与文档。')
      b.toolCall(1, 1, 'act-1', 'pwsh', JSON.stringify({ command })).toolResult(
        1,
        1,
        'act-1',
        '[exit code: 0]',
      )
      return build(b.build()).irreversible?.executedKinds ?? []
    }
    const cases: readonly { command: string; kinds: readonly string[] }[] = [
      { command: 'gh api repos/o/r/issues/1/comments -f body=hello', kinds: ['send'] },
      { command: 'gh api repos/o/r/issues/1/comments --field body=hello', kinds: ['send'] },
      { command: 'gh api repos/o/r/issues/1/comments --raw-field body=hello', kinds: ['send'] },
      { command: 'gh api repos/o/r/issues/1/comments -F body=@file', kinds: ['send'] },
      { command: 'gh api repos/o/r/issues/1/comments -fbody=hello', kinds: ['send'] },
      {
        command: 'gh api repos/o/r/issues/1/comments -X GET -f body=hello',
        kinds: [],
      },
      {
        command: 'gh api repos/o/r/issues/1/comments --method GET --field body=hello',
        kinds: [],
      },
      {
        command: 'gh api repos/o/r/issues/1/comments -X POST -f body=hello',
        kinds: ['send'],
      },
      { command: 'gh api repos/o/r/issues/1/comments', kinds: [] },
      { command: 'poetry publish --build', kinds: ['publish'] },
      { command: 'uv publish', kinds: ['publish'] },
      { command: 'cargo publish', kinds: ['publish'] },
      { command: 'poetry publish --dry-run', kinds: [] },
      { command: 'uv publish --dry-run', kinds: [] },
      { command: 'cargo publish --dry-run', kinds: [] },
    ]
    for (const item of cases) {
      expect(commandKinds(item.command), item.command).toEqual(item.kinds)
    }
  })

  it('does not cap the number of effective requirements or drop old constraints', () => {
    const b = new Events().turnStart(1).user('第一个约束：保留旧字段。')
    for (let index = 2; index <= 70; index += 1) {
      b.user(`另外约束${index}：保留第${index}项。`)
    }
    const snapshot = build(b.build())
    expect(snapshot.requirements).toHaveLength(70)
    expect(snapshot.requirements?.[0]?.text).toBe('第一个约束：保留旧字段。')
    expect(snapshot.requirements?.at(-1)?.text).toContain('第70项')
    expect(snapshot.scope?.requirementIds).toHaveLength(70)
    expect(snapshot.truncated?.requirements).not.toBe(true)
  })
})
