/** Build one bounded, source-tagged steering message from validated gaps only. */

import type { Language, Verdict } from './types.js'

/**
 * The steering body carries the verifier's validated gap sentences and the
 * ids of evidence it cited. It never forwards raw tool output, file content,
 * or a tool instruction.
 */
export function renderSteerMessage(verdict: Verdict, language: Language): string {
  const gaps = verdict.missing.map((item) => `- ${item}`).join('\n')
  const evidence = verdict.evidenceIds.join(language === 'zh' ? '、' : ', ')
  if (language === 'zh') {
    const lines = ['FortisLoop 验收补充：本轮完成证据尚不充分。', '', '仍缺少：', gaps]
    if (evidence.length > 0) lines.push('', `相关证据：${evidence}`)
    lines.push(
      '',
      '请在用户原始要求的范围内只补齐这些缺口，然后再次结束本轮。FortisLoop 会在本轮的验收预算内继续复验。',
    )
    return lines.join('\n')
  }
  const lines = [
    'FortisLoop completion check: this turn does not yet have enough supporting evidence.',
    '',
    'Still missing:',
    gaps,
  ]
  if (evidence.length > 0) lines.push('', `Relevant evidence: ${evidence}`)
  lines.push(
    '',
    "Address only these gaps within the user's original request, then finish the turn again. FortisLoop will keep rechecking within this turn's verification budget.",
  )
  return lines.join('\n')
}
