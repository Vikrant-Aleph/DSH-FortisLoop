import { describe, expect, it, vi } from 'vitest'
import { parseVerifierSettings } from '../../src/core/config.js'
import { buildVerificationSnapshot, canReusePass } from '../../src/core/evidence-unified.js'
import type { EventLike, EvidenceSnapshot } from '../../src/core/types.js'
import { prepareVerifierSelection, type VerifierCallConfig } from '../../src/core/verifier-selection.js'
import { Events } from '../helpers/fixtures.js'

const SESSION = 'acceptance-session'
const PROJECT = 'D:/repo'

function snapshot(
  verifierKey?: string,
  previousPass?: NonNullable<Parameters<typeof buildVerificationSnapshot>[0]['previousPass']>,
): EvidenceSnapshot {
  const events: readonly EventLike[] = new Events(1).turnStart(1).user('Fix the reported bug.').build()
  const result = buildVerificationSnapshot({
    events,
    turn: 1,
    sessionId: SESSION,
    projectRoot: PROJECT,
    workspace: { root: PROJECT, reliable: true, fingerprint: 'ws-1' },
    ...(verifierKey === undefined ? {} : { verifierKey }),
    ...(previousPass === undefined ? {} : { previousPass }),
  })
  if (result === null) throw new Error('expected a verification snapshot')
  return result
}

function baselineOf(value: EvidenceSnapshot): NonNullable<Parameters<typeof canReusePass>[0]> {
  if (value.scope === undefined || value.fingerprint === undefined) {
    throw new Error('expected a complete verification baseline')
  }
  return { scope: value.scope, fingerprint: value.fingerprint }
}

function unsupportedEffort(): Error & { code: string } {
  return Object.assign(new Error('effort is not supported'), { code: 'UNSUPPORTED_REASONING_EFFORT' })
}

describe('parseVerifierSettings', () => {
  it('treats absent fields as inheritance and keeps explicit off', () => {
    expect(parseVerifierSettings({})).toEqual({ ok: true, settings: {} })
    expect(parseVerifierSettings({ acceptanceReasoningEffort: 'off' })).toEqual({
      ok: true,
      settings: { reasoningEffort: 'off' },
    })
    expect(
      parseVerifierSettings({
        acceptanceModel: { provider: 'provider-a', model: 'model-a' },
        acceptanceReasoningEffort: 'high',
      }),
    ).toEqual({
      ok: true,
      settings: {
        model: { provider: 'provider-a', model: 'model-a' },
        reasoningEffort: 'high',
      },
    })
  })

  it.each([
    ['null model', { acceptanceModel: null }],
    ['array model', { acceptanceModel: [] }],
    ['string model', { acceptanceModel: 'provider/model' }],
    ['missing provider', { acceptanceModel: { model: 'm' } }],
    ['missing model', { acceptanceModel: { provider: 'p' } }],
    ['empty provider', { acceptanceModel: { provider: '', model: 'm' } }],
    ['whitespace model', { acceptanceModel: { provider: 'p', model: '   ' } }],
    ['null effort', { acceptanceReasoningEffort: null }],
    ['numeric effort', { acceptanceReasoningEffort: 1 }],
    ['empty effort', { acceptanceReasoningEffort: '' }],
    ['whitespace effort', { acceptanceReasoningEffort: '  ' }],
  ])('fails closed for invalid settings: %s', (_label, input) => {
    expect(parseVerifierSettings(input).ok).toBe(false)
  })
})

describe('prepareVerifierSelection', () => {
  it('passes no agent options when both fields inherit', async () => {
    const parent = { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'high' }
    const plan = await prepareVerifierSelection({ settings: {}, parent })
    expect(plan.ok).toBe(true)
    expect(plan.agentOptions).toBeUndefined()
    expect(plan.route).toEqual(parent)
  })

  it('overrides only the explicit effort, including off, and inherits the parent route', async () => {
    for (const effort of ['off', 'low', 'max']) {
      const plan = await prepareVerifierSelection({
        settings: { reasoningEffort: effort },
        parent: { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'high' },
      })
      expect(plan.ok).toBe(true)
      expect(plan.agentOptions).toEqual({ reasoningEffort: effort })
      expect(plan.route).toEqual({
        provider: 'parent-provider',
        model: 'parent-model',
        reasoningEffort: effort,
      })
    }
  })

  it('keeps the selected provider/model and inherited effort when the target supports it', async () => {
    const resolved: VerifierCallConfig[] = []
    const resolveCallConfig = vi.fn(async (config: VerifierCallConfig) => {
      resolved.push(config)
      return config
    })
    const plan = await prepareVerifierSelection({
      settings: { model: { provider: 'target-provider', model: 'target-model' } },
      parent: { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'high' },
      resolveCallConfig,
    })
    expect(resolved).toEqual([
      { provider: 'target-provider', model: 'target-model', reasoningEffort: 'high' },
    ])
    expect(plan.ok).toBe(true)
    expect(plan.agentOptions).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'high',
    })
    expect(plan.route).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'high',
    })
  })

  it('keeps the selected model and uses its native default when inherited effort is unsupported', async () => {
    const resolved: VerifierCallConfig[] = []
    const resolveCallConfig = vi.fn(async (config: VerifierCallConfig) => {
      resolved.push(config)
      if (config.reasoningEffort === 'high') throw unsupportedEffort()
      return { ...config, reasoningEffort: 'low' }
    })
    const plan = await prepareVerifierSelection({
      settings: { model: { provider: 'target-provider', model: 'target-model' } },
      parent: { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'high' },
      resolveCallConfig,
    })
    expect(resolved).toEqual([
      { provider: 'target-provider', model: 'target-model', reasoningEffort: 'high' },
    ])
    expect(plan.ok).toBe(true)
    expect(plan.agentOptions).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: undefined,
    })
    expect(Object.hasOwn(plan.agentOptions ?? {}, 'reasoningEffort')).toBe(true)
    expect(plan.route).toEqual({
      provider: 'target-provider',
      model: 'target-model',
    })
  })

  it('fails closed for an unavailable explicit model instead of using another route', async () => {
    const resolveCallConfig = vi.fn(async () => {
      throw Object.assign(new Error('unknown model'), { code: 'UNKNOWN_MODEL' })
    })
    const plan = await prepareVerifierSelection({
      settings: { model: { provider: 'missing-provider', model: 'missing-model' } },
      parent: { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'high' },
      resolveCallConfig,
    })
    expect(plan.ok).toBe(false)
    expect(plan.agentOptions).toBeUndefined()
    expect(plan.route).toBeUndefined()
  })

  it('does not retry an explicit effort against a different effort or model', async () => {
    const resolveCallConfig = vi.fn(async () => {
      throw unsupportedEffort()
    })
    const plan = await prepareVerifierSelection({
      settings: {
        model: { provider: 'target-provider', model: 'target-model' },
        reasoningEffort: 'off',
      },
      parent: { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'high' },
      resolveCallConfig,
    })
    expect(resolveCallConfig).not.toHaveBeenCalled()
    expect(plan.ok).toBe(true)
    expect(plan.agentOptions).toEqual({
      provider: 'target-provider',
      model: 'target-model',
      reasoningEffort: 'off',
    })
  })

  it('resolves the parent route default for inheritance before checking the target', async () => {
    const resolved: VerifierCallConfig[] = []
    const resolveCallConfig = vi.fn(async (config: VerifierCallConfig) => {
      resolved.push(config)
      if (config.provider === 'parent-provider') return { ...config, reasoningEffort: 'medium' }
      return config
    })
    const plan = await prepareVerifierSelection({
      settings: { model: { provider: 'target-provider', model: 'target-model' } },
      parent: { provider: 'parent-provider', model: 'parent-model' },
      resolveCallConfig,
    })
    expect(resolved).toEqual([
      { provider: 'parent-provider', model: 'parent-model' },
      { provider: 'target-provider', model: 'target-model', reasoningEffort: 'medium' },
    ])
    expect(plan.agentOptions?.reasoningEffort).toBe('medium')
  })

  it('does not resolve a parent default when both inherit or an explicit effort is set', async () => {
    const resolveCallConfig = vi.fn(async (config: VerifierCallConfig) => config)
    const parent = { provider: 'parent-provider', model: 'parent-model' }
    const inherit = await prepareVerifierSelection({ settings: {}, parent, resolveCallConfig })
    expect(inherit.ok).toBe(true)
    expect(resolveCallConfig).not.toHaveBeenCalled()
    expect(inherit.agentOptions).toBeUndefined()

    const explicitEffort = await prepareVerifierSelection({
      settings: { reasoningEffort: 'high' },
      parent,
      resolveCallConfig,
    })
    expect(explicitEffort.ok).toBe(true)
    expect(resolveCallConfig).not.toHaveBeenCalled()

    const explicitBoth = await prepareVerifierSelection({
      settings: {
        model: { provider: 'target-provider', model: 'target-model' },
        reasoningEffort: 'off',
      },
      parent,
      resolveCallConfig,
    })
    expect(explicitBoth.ok).toBe(true)
    expect(resolveCallConfig).not.toHaveBeenCalled()
  })

  it('resolves only the parent default, not a target default, when a model override has no inherited effort', async () => {
    const resolveCallConfig = vi.fn(async (config: VerifierCallConfig) => config)
    const plan = await prepareVerifierSelection({
      settings: { model: { provider: 'target-provider', model: 'target-model' } },
      parent: { provider: 'parent-provider', model: 'parent-model' },
      resolveCallConfig,
    })
    expect(resolveCallConfig).toHaveBeenCalledTimes(1)
    expect(resolveCallConfig).toHaveBeenCalledWith(
      { provider: 'parent-provider', model: 'parent-model' },
      undefined,
    )
    expect(plan.ok).toBe(true)
    expect(plan.agentOptions).toEqual({ provider: 'target-provider', model: 'target-model' })
  })

  it('changes the identity when the effective selection changes', async () => {
    const parent = { provider: 'parent-provider', model: 'parent-model', reasoningEffort: 'high' }
    const base = await prepareVerifierSelection({ settings: {}, parent })
    const same = await prepareVerifierSelection({ settings: {}, parent })
    const changedEffort = await prepareVerifierSelection({
      settings: {},
      parent: { ...parent, reasoningEffort: 'low' },
    })
    const changedModel = await prepareVerifierSelection({
      settings: { model: { provider: 'target-provider', model: 'target-model' } },
      parent,
    })
    expect(base.verifierKey).toBe(same.verifierKey)
    expect(base.verifierKey).not.toBe(changedEffort.verifierKey)
    expect(base.verifierKey).not.toBe(changedModel.verifierKey)
  })
})

describe('verifier identity in PASS reuse', () => {
  it('reuses an unchanged PASS and rejects one produced or checked under another verifier', () => {
    const before = snapshot('verifier-a')
    const same = snapshot('verifier-a')
    const changed = snapshot('verifier-b')
    const baseline = baselineOf(before)

    expect(before.fingerprint?.verifierKey).toBe('verifier-a')
    expect(canReusePass(baseline, same).reusable).toBe(true)
    const reuse = canReusePass(baseline, changed)
    expect(reuse.reusable).toBe(false)
    expect(reuse.blockers).toContain('verifier-changed')
    expect(changed.fingerprint?.key).not.toBe(before.fingerprint?.key)

    const fullReview = snapshot('verifier-b', baseline)
    expect(fullReview.scope?.mode).toBe('full')
    expect(fullReview.scope?.sinceSeq).toBeNull()
  })

  it('leaves the legacy fingerprint shape unchanged when no verifier identity is supplied', () => {
    const legacy = snapshot()
    expect(legacy.fingerprint).not.toHaveProperty('verifierKey')
    const baseline = baselineOf(legacy)
    expect(canReusePass(baseline, legacy).reusable).toBe(true)
  })
})
