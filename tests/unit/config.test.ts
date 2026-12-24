import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ENABLED,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  resolveConfig,
} from '../../src/core/config.js'

describe('resolveConfig', () => {
  it('defaults to enabled for undefined, null, empty and unrelated keys', () => {
    for (const raw of [undefined, null, {}, { unrelated: true }]) {
      expect(resolveConfig(raw)).toEqual({ enabled: true, timeoutMs: 120_000 })
    }
    expect(DEFAULT_ENABLED).toBe(true)
    expect(DEFAULT_TIMEOUT_MS).toBe(120_000)
  })

  it('keeps enabled true when only timeoutMs is given', () => {
    expect(resolveConfig({ timeoutMs: 25 })).toEqual({ enabled: true, timeoutMs: 25 })
  })

  it('honours explicit values and boundary limits', () => {
    expect(resolveConfig({ enabled: false, timeoutMs: 1 })).toEqual({ enabled: false, timeoutMs: 1 })
    expect(resolveConfig({ enabled: true, timeoutMs: MAX_TIMEOUT_MS })).toEqual({
      enabled: true,
      timeoutMs: MAX_TIMEOUT_MS,
    })
    expect(MIN_TIMEOUT_MS).toBe(1)
  })

  it.each([
    ['non-object', 'yes', /must be an object/],
    ['array', [], /must be an object/],
    ['enabled string', { enabled: 'false' }, /enabled must be a boolean/],
    ['enabled number', { enabled: 1 }, /enabled must be a boolean/],
    ['enabled null', { enabled: null }, /enabled must be a boolean/],
    ['timeout zero', { timeoutMs: 0 }, /timeoutMs must be an integer/],
    ['timeout negative', { timeoutMs: -1 }, /timeoutMs must be an integer/],
    ['timeout fractional', { timeoutMs: 1.5 }, /timeoutMs must be an integer/],
    ['timeout string', { timeoutMs: '15000' }, /timeoutMs must be an integer/],
    ['timeout NaN', { timeoutMs: Number.NaN }, /timeoutMs must be an integer/],
    ['timeout Infinity', { timeoutMs: Number.POSITIVE_INFINITY }, /timeoutMs must be an integer/],
    ['timeout too big', { timeoutMs: MAX_TIMEOUT_MS + 1 }, /timeoutMs must be an integer/],
    ['timeout null', { timeoutMs: null }, /timeoutMs must be an integer/],
  ])('fails loudly for invalid config: %s', (_label, raw, pattern) => {
    expect(() => resolveConfig(raw)).toThrow(pattern)
  })
})
