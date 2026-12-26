import { describe, expect, it } from 'vitest'
import { DEFAULT_ENABLED, resolveConfig } from '../../src/core/config.js'

describe('resolveConfig', () => {
  it('defaults to enabled for undefined, null, empty and unrelated keys', () => {
    for (const raw of [undefined, null, {}, { unrelated: true }]) {
      expect(resolveConfig(raw)).toEqual({ enabled: true })
    }
    expect(DEFAULT_ENABLED).toBe(true)
  })

  it('ignores the removed timeoutMs key', () => {
    expect(resolveConfig({ timeoutMs: 25 })).toEqual({ enabled: true })
    expect(resolveConfig({ enabled: false, timeoutMs: 1 })).toEqual({ enabled: false })
  })

  it('honours explicit enabled values', () => {
    expect(resolveConfig({ enabled: false })).toEqual({ enabled: false })
    expect(resolveConfig({ enabled: true })).toEqual({ enabled: true })
  })

  it.each([
    ['non-object', 'yes', /must be an object/],
    ['array', [], /must be an object/],
    ['enabled string', { enabled: 'false' }, /enabled must be a boolean/],
    ['enabled number', { enabled: 1 }, /enabled must be a boolean/],
    ['enabled null', { enabled: null }, /enabled must be a boolean/],
  ])('fails loudly for invalid config: %s', (_label, raw, pattern) => {
    expect(() => resolveConfig(raw)).toThrow(pattern)
  })
})
