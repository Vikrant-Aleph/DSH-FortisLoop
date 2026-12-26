import type { EventLike, FinalToolOutcome, VerdictKind } from '../../src/core/types.js'

export const CART_TASK =
  '修复购物车中数量为 0 时仍计算运费的问题。\n请补一个回归测试，运行相关测试，并说明结果。'

export const CART_TASK_EN =
  'Fix the cart bug where quantity 0 still charges shipping, add a regression test, run the tests, and report the result.'

export function event(type: string, seq: number, data: unknown): EventLike {
  return { type, seq, data }
}

export function userMessageEvent(seq: number, text: string, sourceKind = 'user'): EventLike {
  return event('user/message', seq, {
    id: `u-${seq}`,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: sourceKind },
  })
}

export function assistantEvent(
  seq: number,
  turn: number,
  step: number,
  text: string | undefined,
  options: {
    toolCalls?: readonly { id: string; name: string; arguments: string }[]
    finish?: 'stop' | 'max-tokens' | 'error' | 'aborted' | 'tool-calls' | 'missing'
  } = {},
): EventLike {
  const content: Record<string, unknown>[] = []
  if (text !== undefined) content.push({ type: 'text', text })
  for (const call of options.toolCalls ?? []) {
    content.push({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments })
  }
  const finish = options.finish ?? 'stop'
  const stream =
    finish === 'missing'
      ? undefined
      : [
          {
            type: 'chunk',
            time: 1,
            chunk: {
              type: 'finish',
              reason: finish === 'stop' ? { kind: 'stop' } : { kind: finish },
            },
          },
        ]
  return event('assistant/message', seq, {
    turn,
    step,
    message: {
      id: `a-${seq}`,
      role: 'assistant',
      content,
      source: { kind: 'model', provider: 'test-provider', model: 'test-model' },
    },
    ...(stream === undefined ? {} : { stream }),
  })
}

export function toolCallEvent(
  seq: number,
  turn: number,
  step: number,
  callId: string,
  name: string,
  args: string,
): EventLike {
  return event('tool/call', seq, { turn, step, callId, name, arguments: args })
}

export function toolResultEvent(
  seq: number,
  turn: number,
  step: number,
  callId: string,
  output: string,
  options: { isError?: boolean; error?: { name?: string; code: string; reason?: string } } = {},
): EventLike {
  return event('tool/result', seq, {
    turn,
    step,
    message: {
      id: `t-${seq}`,
      role: 'tool',
      toolCallId: callId,
      source: { kind: 'tool', callId },
      content: [{ type: 'text', text: output }],
      isError: options.isError ?? false,
    },
    ...(options.error === undefined ? {} : { error: options.error }),
  })
}

/** Small sequential event builder used by the core tests. */
export class Events {
  private readonly items: EventLike[] = []
  private nextSeq: number

  constructor(start = 1) {
    this.nextSeq = start
  }

  get seq(): number {
    return this.nextSeq - 1
  }

  push(type: string, data: unknown): this {
    this.items.push(event(type, this.nextSeq, data))
    this.nextSeq += 1
    return this
  }

  turnStart(turn = 1): this {
    return this.push('turn/start', { turn })
  }

  user(text: string, sourceKind = 'user'): this {
    return this.push('user/message', {
      id: `u-${this.nextSeq}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: sourceKind },
    })
  }

  assistant(
    turn: number,
    step: number,
    text: string | undefined,
    options: {
      toolCalls?: readonly { id: string; name: string; arguments: string }[]
      finish?: 'stop' | 'max-tokens' | 'error' | 'aborted' | 'tool-calls' | 'missing'
    } = {},
  ): this {
    this.items.push(assistantEvent(this.nextSeq, turn, step, text, options))
    this.nextSeq += 1
    return this
  }

  toolCall(turn: number, step: number, callId: string, name: string, args: string): this {
    this.items.push(toolCallEvent(this.nextSeq, turn, step, callId, name, args))
    this.nextSeq += 1
    return this
  }

  toolResult(
    turn: number,
    step: number,
    callId: string,
    output: string,
    options: { isError?: boolean; error?: { name?: string; code: string; reason?: string } } = {},
  ): this {
    this.items.push(toolResultEvent(this.nextSeq, turn, step, callId, output, options))
    this.nextSeq += 1
    return this
  }

  turnEnd(turn = 1): this {
    return this.push('turn/end', { turn, reason: { kind: 'completed' } })
  }

  build(): readonly EventLike[] {
    return [...this.items]
  }
}

export function validVerdictJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    verdict: 'PASS',
    summary: 'The reply answers the request.',
    evidence: ['The final answer addresses the request.'],
    issues: [],
    clarifications: [],
    ...overrides,
  })
}

export function verdictObject(
  kind: VerdictKind = 'PASS',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const issue =
    kind === 'INCOMPLETE'
      ? [
          {
            type: 'incorrect',
            requirement: 'Fix the regression.',
            finding: 'The regression remains.',
            suggestion: 'Fix it and verify.',
          },
        ]
      : kind === 'UNVERIFIED'
        ? [
            {
              type: 'unverified',
              requirement: 'Confirm the regression test passes.',
              finding: 'No passing test result is present.',
              suggestion: 'Run the test first.',
            },
          ]
        : kind === 'BLOCKED'
          ? [
              {
                type: 'blocked',
                requirement: 'Run the integration test.',
                finding: 'The environment is unavailable.',
                suggestion: 'Grant access to the environment.',
              },
            ]
          : []
  const clarifications =
    kind === 'NEEDS_CLARIFICATION'
      ? [
          {
            question: 'Which format should be used?',
            reason: 'The choice changes the result.',
            options: ['CSV', 'JSON'],
          },
        ]
      : []
  return {
    verdict: kind,
    summary:
      kind === 'PASS' ? 'Evidence supports the requested result.' : 'The request is not fully verified.',
    evidence: ['A recorded test result exists.'],
    issues: issue,
    clarifications,
    ...overrides,
  }
}

export function outcomeMap(
  entries: readonly [string, FinalToolOutcome][],
): ReadonlyMap<string, FinalToolOutcome> {
  return new Map(entries)
}

/** Build the task-book example turn: edit, claim done, optional test after claim. */
export function cartTurn(options: { test: boolean; testPasses?: boolean }): Events {
  const b = new Events()
  b.turnStart(1).user(CART_TASK)
  b.assistant(1, 1, '已定位运费逻辑，先修改。', {
    toolCalls: [{ id: 'call-edit', name: 'write', arguments: '{"path":"src/cart.ts","content":"fixed"}' }],
  })
  b.toolCall(1, 1, 'call-edit', 'write', '{"path":"src/cart.ts","content":"fixed"}')
  b.toolResult(1, 1, 'call-edit', 'Updated src/cart.ts')
  if (options.test) {
    b.assistant(1, 2, '已补回归测试，现在运行。', {
      toolCalls: [{ id: 'call-test', name: 'pwsh', arguments: '{"command":"pnpm test"}' }],
    })
    b.toolCall(1, 2, 'call-test', 'pwsh', '{"command":"pnpm test"}')
    b.toolResult(
      1,
      2,
      'call-test',
      options.testPasses === false
        ? ' FAIL  tests/cart.test.ts\n Tests  1 failed | 4 passed\n[exit code: 1]'
        : ' ✓ tests/cart.test.ts (5 tests)\n Tests  5 passed (5)',
    )
    b.assistant(1, 3, '已修复运费逻辑，并补了回归测试；相关测试 5 项全部通过。')
  } else {
    b.assistant(1, 2, '已修复。')
  }
  return b
}
