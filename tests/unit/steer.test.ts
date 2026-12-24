import { describe, expect, it } from 'vitest'
import { renderSteerMessage } from '../../src/core/steer.js'
import type { Verdict } from '../../src/core/types.js'

const revise: Verdict = {
  verdict: 'revise',
  reason: 'The test result is missing.',
  evidenceIds: ['E2', 'E4'],
  missing: ['Run the regression test after the latest edit.', 'Report the test result.'],
}

describe('steering message rendering', () => {
  it('renders English gaps, cited evidence, and the bounded recheck notice', () => {
    const message = renderSteerMessage(revise, 'en')
    expect(message).toContain('FortisLoop completion check')
    expect(message).toContain('- Run the regression test after the latest edit.')
    expect(message).toContain('- Report the test result.')
    expect(message).toContain('Relevant evidence: E2, E4')
    expect(message).toContain("keep rechecking within this turn's verification budget")
    expect(message).not.toContain('one remediation chance')
    expect(message).not.toContain(revise.reason)
  })

  it('renders Chinese gaps and evidence separators', () => {
    const message = renderSteerMessage(
      { verdict: 'revise', reason: '缺少测试。', evidenceIds: ['E2', 'E4'], missing: ['补运行相关测试。'] },
      'zh',
    )
    expect(message).toContain('FortisLoop 验收补充')
    expect(message).toContain('- 补运行相关测试。')
    expect(message).toContain('相关证据：E2、E4')
    expect(message).toContain('验收预算内继续复验')
    expect(message).not.toContain('唯一一次')
  })

  it('omits the evidence line when the verifier cited no evidence', () => {
    const message = renderSteerMessage(
      { verdict: 'revise', reason: 'No evidence.', evidenceIds: [], missing: ['Do the work.'] },
      'en',
    )
    expect(message).not.toContain('Relevant evidence')
    expect(message).toContain('- Do the work.')
    expect(message).not.toContain('undefined')
    const zh = renderSteerMessage(
      { verdict: 'revise', reason: '没有证据。', evidenceIds: [], missing: ['请补上相关测试结果。'] },
      'zh',
    )
    expect(zh).not.toContain('相关证据')
    expect(zh).toContain('- 请补上相关测试结果。')
    expect(zh).toContain('验收预算内继续复验')
  })

  it('forwards only validated gap sentences and evidence ids, omitting the verifier reason and raw tool output', () => {
    const marker = 'RAW-TOOL-OUTPUT-DO-NOT-FORWARD'
    const verdict: Verdict = {
      verdict: 'revise',
      reason: marker,
      evidenceIds: ['E7'],
      missing: ['Add the missing regression test.'],
    }
    const message = renderSteerMessage(verdict, 'en')
    expect(message).not.toContain(marker)
    expect(message).not.toContain('file contents')
    expect(message).toContain('Add the missing regression test.')
  })
})
