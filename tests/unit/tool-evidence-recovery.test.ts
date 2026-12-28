import { describe, expect, it } from 'vitest'
import {
  buildVerificationSnapshot,
  MAX_VERIFICATION_EVIDENCE_CHARS,
  MAX_VERIFICATION_EVIDENCE_RECORDS,
} from '../../src/core/evidence-unified.js'
import type { EventLike, EvidenceSnapshot, WorkspaceState } from '../../src/core/types.js'
import { Events } from '../helpers/fixtures.js'

const SESSION = 'session-tool-recovery'
const PROJECT = 'D:/repo'

function workspace(fingerprint = 'ws-1'): WorkspaceState {
  return { root: PROJECT, reliable: true, fingerprint }
}

function build(events: readonly EventLike[], options = {}): EvidenceSnapshot {
  const snapshot = buildVerificationSnapshot({
    events,
    turn: 1,
    sessionId: SESSION,
    projectRoot: PROJECT,
    workspace: workspace(),
    ...options,
  })
  if (snapshot === null) throw new Error('expected a verification snapshot')
  return snapshot
}

function result(
  b: Events,
  step: number,
  callId: string,
  name: string,
  args: string,
  output: string,
  options: { isError?: boolean; error?: { code: string; reason?: string } } = {},
): Events {
  return b.toolCall(1, step, callId, name, args).toolResult(1, step, callId, output, options)
}

function shellArgs(command: string): string {
  return JSON.stringify({ command })
}

function hugeEdit(
  b: Events,
  step: number,
  callId: string,
  ok: boolean,
  diffCount: number,
  pathPadding = 380,
  noisyFailure = false,
): Events {
  const diffs = Array.from({ length: diffCount }, (_, index) => ({
    path: `src/${callId}-${String(index).padStart(2, '0')}-${'p'.repeat(pathPadding)}.ts`,
    diff: `--- a/file\n+++ b/file\n@@ -1 +1 @@\n-${'a'.repeat(500)}\n+${'b'.repeat(500)}`,
  }))
  b.toolCall(
    1,
    step,
    callId,
    'edit',
    JSON.stringify({ path: `src/${callId}.ts`, oldText: 'a', newText: 'b' }),
  )
  b.push('tool/result', {
    turn: 1,
    step,
    message: {
      id: `t-${callId}`,
      role: 'tool',
      toolCallId: callId,
      source: { kind: 'tool', callId },
      content: [
        {
          type: 'text',
          text: ok
            ? 'updated'
            : noisyFailure
              ? Array.from({ length: 8 }, (_, index) => `ERROR: edit ${index} ${'z'.repeat(300)}`).join('\n')
              : 'edit failed',
        },
      ],
      isError: !ok,
    },
    ...(ok ? {} : { error: { code: 'edit-failed' } }),
    meta: { diffs },
  })
  return b
}

function hugeTestFailure(b: Events, step: number, callId: string): Events {
  const errors = Array.from(
    { length: 8 },
    (_, index) => `FAIL src/a.test.ts > case ${index}: ${'diagnostic '.repeat(30)}`,
  ).join('\n')
  return result(
    b,
    step,
    callId,
    'pwsh',
    shellArgs('pnpm test'),
    `Tests  1 failed (1)\n${errors}\n[exit code: 1]`,
  )
}

function toolRecords(
  snapshot: EvidenceSnapshot,
): Extract<EvidenceSnapshot['evidence'][number], { kind: 'tool' }>[] {
  return snapshot.evidence.filter(
    (record): record is Extract<EvidenceSnapshot['evidence'][number], { kind: 'tool' }> =>
      record.kind === 'tool',
  )
}

describe('unified evidence: bounded execution record recovery', () => {
  it('keeps the latest successful record for each required external action kind', () => {
    const b = new Events().turnStart(1).user('修复后推送代码，并执行 npm publish 发布版本。')
    result(b, 1, 'push', 'pwsh', shellArgs('git push origin main'), 'Everything up-to-date\n[exit code: 0]')
    result(b, 2, 'publish', 'pwsh', shellArgs('npm publish'), 'published v1.0.0\n[exit code: 0]')
    for (let index = 0; index < 110; index += 1) {
      result(
        b,
        3 + index,
        `check-${index}`,
        'pwsh',
        shellArgs(`pnpm check --id ${index}`),
        `problem ${index}\n[exit code: 1]`,
      )
    }
    const events = b.build()
    const snapshot = build(events)
    const records = toolRecords(snapshot)
    expect(records.some((record) => record.call.includes('git push origin main'))).toBe(true)
    expect(records.some((record) => record.call.includes('npm publish'))).toBe(true)
    expect(snapshot.scope?.stage).toBe('post-action')
    expect(snapshot.irreversible?.executed).toBe(true)
    expect(snapshot.irreversible?.executedKinds).toEqual(expect.arrayContaining(['publish', 'push']))
    expect(records.length).toBeLessThanOrEqual(MAX_VERIFICATION_EVIDENCE_RECORDS)
    expect(JSON.stringify(snapshot.evidence).length).toBeLessThan(MAX_VERIFICATION_EVIDENCE_CHARS)
    expect(snapshot.truncated?.evidence).toBe(true)
    expect(build(events).evidence).toEqual(snapshot.evidence)
  })

  it('keeps a successful external action record when a later identical retry fails', () => {
    const b = new Events().turnStart(1).user('把修复推送到远程仓库。')
    const args = shellArgs('git push origin main')
    result(b, 1, 'push', 'pwsh', args, 'pushed\n[exit code: 0]')
    result(b, 2, 'push', 'pwsh', args, 'remote rejected the update\n[exit code: 1]', {
      isError: true,
      error: { code: 'push-failed' },
    })
    const snapshot = build(b.build())
    const pushes = toolRecords(snapshot).filter((record) => record.call.includes('git push origin main'))
    expect(pushes).toHaveLength(2)
    expect(pushes.some((record) => record.ok)).toBe(true)
    expect(pushes.some((record) => !record.ok)).toBe(true)
    expect(snapshot.scope?.stage).toBe('post-action')
    expect(snapshot.irreversible?.executed).toBe(true)
  })

  it('recovers a stage-deciding external action alongside large records', () => {
    const b = new Events().turnStart(1).user('修复后把标签推送到远程仓库。')
    const pushArgs = shellArgs(`git push origin v1.0.0 ${'#'.repeat(1)} ${'padding '.repeat(70)}`)
    const pushOutput = Array.from(
      { length: 8 },
      (_, index) => `Error: synthetic diagnostic ${index} ${'y'.repeat(300)}`,
    ).join('\n')
    result(b, 1, 'push', 'pwsh', pushArgs, `${pushOutput}\npushed\n[exit code: 0]`)
    hugeEdit(b, 2, 'edit-change', true, 16)
    hugeTestFailure(b, 3, 'test-failure')
    hugeEdit(b, 4, 'edit-failure', false, 16)
    const snapshot = build(b.build())
    const push = toolRecords(snapshot).find((record) => record.call.includes('git push origin v1.0.0'))
    expect(push).toBeDefined()
    expect(push?.call).toContain('git push origin v1.0.0')
    expect(push?.ok).toBe(true)
    expect(push?.exitCode).toBe(0)
    expect(push?.output.length).toBeLessThanOrEqual(1_200)
    expect(snapshot.truncated?.evidence).toBe(true)
    expect(JSON.stringify(snapshot.evidence).length).toBeLessThan(MAX_VERIFICATION_EVIDENCE_CHARS)
    expect(snapshot.scope?.stage).toBe('post-action')
  })

  it('compacts large forced records to recover the action without accepting stale tests', () => {
    const b = new Events().turnStart(1).user('修复后运行测试并把标签推送到远程仓库。')
    result(b, 1, 'push', 'pwsh', shellArgs('git push origin v1.0.0'), 'pushed\n[exit code: 0]')
    result(b, 2, 'test-pass', 'pwsh', shellArgs('pnpm test'), 'Tests  1 passed (1)\n[exit code: 0]')
    hugeEdit(b, 3, 'edit-change', true, 16, 490)
    hugeEdit(b, 4, 'edit-failure', false, 16, 490, true)
    const snapshot = build(b.build())
    const records = toolRecords(snapshot)
    expect(records.some((record) => record.call.includes('git push origin v1.0.0') && record.ok)).toBe(true)
    expect(records.some((record) => record.call.includes('edit-change') && record.change)).toBe(true)
    expect(records.some((record) => record.call.includes('edit-failure') && !record.ok)).toBe(true)
    expect(snapshot.gate.satisfied).toBe(false)
    expect(snapshot.scope?.stage).toBe('post-action')
    expect(records.length).toBeLessThanOrEqual(MAX_VERIFICATION_EVIDENCE_RECORDS)
    expect(JSON.stringify(snapshot.evidence).length).toBeLessThan(MAX_VERIFICATION_EVIDENCE_CHARS)
  })

  it('recovers the action alongside oversized test, change and failure records', () => {
    const b = new Events().turnStart(1).user('修复后运行测试并把标签推送到远程仓库。')
    result(b, 1, 'push', 'pwsh', shellArgs('git push origin v1.0.0'), 'pushed\n[exit code: 0]')
    hugeEdit(b, 2, 'edit-change', true, 16, 490)
    hugeTestFailure(b, 3, 'test-failure')
    hugeEdit(b, 4, 'edit-failure', false, 16, 490, true)
    const snapshot = build(b.build())
    const records = toolRecords(snapshot)
    expect(records.some((record) => record.call.includes('git push origin v1.0.0') && record.ok)).toBe(true)
    expect(records.some((record) => record.test && record.testOutcome === 'failed')).toBe(true)
    expect(records.some((record) => record.call.includes('edit-change') && record.change)).toBe(true)
    expect(records.some((record) => record.call.includes('edit-failure') && !record.ok)).toBe(true)
    expect(snapshot.gate.satisfied).toBe(false)
    expect(snapshot.scope?.stage).toBe('post-action')
    expect(snapshot.truncated?.evidence).toBe(true)
    expect(records.length).toBeLessThanOrEqual(MAX_VERIFICATION_EVIDENCE_RECORDS)
    expect(JSON.stringify(snapshot.evidence).length).toBeLessThan(MAX_VERIFICATION_EVIDENCE_CHARS)
  })

  it('keeps ordinary bounded trimming explicit without synthesizing evidence', () => {
    const b = new Events().turnStart(1).user('收集 120 条检查结果。')
    for (let index = 0; index < 120; index += 1) {
      result(
        b,
        1 + index,
        `check-${index}`,
        'pwsh',
        shellArgs(`pnpm check --id ${index}`),
        `result ${index}\n[exit code: ${index === 119 ? 0 : 1}]`,
      )
    }
    const snapshot = build(b.build())
    expect(snapshot.evidence.length).toBeLessThanOrEqual(MAX_VERIFICATION_EVIDENCE_RECORDS)
    expect(snapshot.evidence.length).toBeGreaterThan(0)
    expect(snapshot.truncated?.evidence).toBe(true)
    expect(snapshot.evidence.every((record) => record.kind === 'tool' && /^pwsh$/.test(record.tool))).toBe(
      true,
    )
    expect(
      snapshot.evidence.some((record) => record.kind === 'tool' && record.call.includes('pnpm check')),
    ).toBe(true)
  })

  it('keeps structured results from the middle of long test output', () => {
    const b = new Events().turnStart(1).user('修复后运行回归测试并确认通过。')
    result(b, 1, 'edit-1', 'edit', JSON.stringify({ path: 'src/a.ts', oldText: 'one', newText: 'two' }), 'ok')
    const noise = (label: string): string =>
      Array.from({ length: 180 }, (_, index) => `${label} line ${index} ${'x'.repeat(80)}`).join('\n')
    result(
      b,
      2,
      'test-1',
      'pwsh',
      shellArgs('pnpm test'),
      `${noise('before')}\nTests  1 failed | 6 passed (7)\nFAIL src/a.test.ts > total\nAssertionError: expected 1 to be 2\n${noise('after')}\n[exit code: 1]`,
    )
    const snapshot = build(b.build())
    const test = toolRecords(snapshot).find((record) => record.test)
    expect(test).toBeDefined()
    expect(test?.testCounts).toEqual({ passed: 6, failed: 1 })
    expect(test?.testOutcome).toBe('failed')
    expect(test?.exitCode).toBe(1)
    expect(test?.errors?.some((line) => line.includes('FAIL src/a.test.ts'))).toBe(true)
    expect(test?.errors?.some((line) => line.includes('AssertionError'))).toBe(true)
    expect(test?.output.length ?? 0).toBeLessThanOrEqual(1_200)
    expect(test?.output).toContain('[exit code: 1]')
    expect(snapshot.gate.satisfied).toBe(false)
  })

  it('skips a tool result without a call id while preserving the rest of the host evidence', () => {
    const b = new Events().turnStart(1).user('修复并确认结果。')
    b.toolCall(1, 1, 'run-1', 'pwsh', shellArgs('pnpm lint')).toolResult(
      1,
      1,
      'run-1',
      'clean\n[exit code: 0]',
    )
    const events = [
      ...b.build(),
      {
        type: 'tool/result',
        seq: 999,
        data: { message: { content: [{ type: 'text', text: 'missing call id' }] } },
      },
    ]
    const snapshot = build(events)
    expect(toolRecords(snapshot).some((record) => record.call.includes('pnpm lint'))).toBe(true)
    expect(
      buildVerificationSnapshot({
        events: [new Events().turnStart(1).build()[0] as EventLike],
        turn: 1,
        sessionId: SESSION,
        projectRoot: PROJECT,
        workspace: workspace(),
      }),
    ).toBeNull()
    expect(
      buildVerificationSnapshot({ events: [], turn: 1, sessionId: SESSION, projectRoot: PROJECT }),
    ).toBeNull()
  })

  it('throws instead of silently losing evidence when internal serialization fails', () => {
    const b = new Events().turnStart(1).user('修复并确认结果。')
    b.toolCall(1, 1, 'run-1', 'pwsh', shellArgs('pnpm lint')).toolResult(
      1,
      1,
      'run-1',
      'clean\n[exit code: 0]',
    )
    const events = b.build().map((event) => ({ ...event }))
    const resultEvent = events.find((event) => event.type === 'tool/result')
    if (resultEvent === undefined) throw new Error('expected tool result')
    const data = resultEvent.data as Record<string, unknown>
    const circular: Record<string, unknown> = {}
    circular['self'] = circular
    data['meta'] = circular
    expect(() => build(events)).toThrow()
    try {
      build(events)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      expect(message).not.toContain('pnpm lint')
      expect(message).not.toContain('secret-token')
    }
  })
})
