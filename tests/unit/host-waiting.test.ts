import { describe, expect, it } from 'vitest'
import { activeWaitingQuestionsFromView } from '../../src/index.js'

describe('host userQuestions projection view', () => {
  it('skips only user questions whose host wait is still open', () => {
    const view = {
      active: [
        {
          callId: 'open-call',
          state: 'open',
          questions: [{ id: 'q1', question: 'Which export format?' }],
        },
        {
          callId: 'continued-call',
          state: 'continued',
          questions: [{ id: 'q2', question: 'Which month? (answerable later)' }],
        },
        {
          callId: 'legacy-open',
          questions: [{ id: 'q3', question: 'Legacy projected question?' }],
        },
      ],
      settled: [{ callId: 'old', answers: [] }],
    }
    expect(activeWaitingQuestionsFromView(view)).toEqual([
      'Which export format?',
      'Legacy projected question?',
    ])
    expect(
      activeWaitingQuestionsFromView({
        active: [{ state: 'continued', questions: [{ id: 'q', question: 'Not a current wait?' }] }],
      }),
    ).toEqual([])
  })

  it('is defensive about missing/malformed projection data', () => {
    expect(activeWaitingQuestionsFromView(undefined)).toEqual([])
    expect(activeWaitingQuestionsFromView({ active: 'none' })).toEqual([])
    expect(
      activeWaitingQuestionsFromView({
        active: [
          null,
          { state: 'open', questions: 'bad' },
          { state: 'open', questions: [{}, { question: ' ' }] },
        ],
      }),
    ).toEqual([])
  })
})
