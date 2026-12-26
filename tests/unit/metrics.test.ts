import { describe, expect, it } from 'vitest'
import {
  formatCacheHitRate,
  hitRateOf,
  summarizeReviewMetrics,
  summarizeUsageTotals,
  totalInputTokensOf,
} from '../../src/core/metrics.js'
import type { ReviewMetrics } from '../../src/core/types.js'

const full: ReviewMetrics = {
  requestCount: 1,
  latencyMs: 120,
  cacheReadTokens: 40,
  cacheWriteTokens: 0,
  uncachedInputTokens: 20,
  outputTokens: 7,
}

describe('usage aggregation and overall cache hit rate', () => {
  it('uses cache-read hits over the sum of disjoint input buckets', () => {
    expect(totalInputTokensOf(full)).toBe(60)
    expect(hitRateOf(full)).toBeCloseTo(40 / 60, 10)
    expect(formatCacheHitRate(hitRateOf(full))).toBe('66.7%')
    expect(formatCacheHitRate(undefined)).toBe('unknown')
  })

  it('marks the rate unknown for a zero denominator or any missing input counter', () => {
    expect(totalInputTokensOf({ cacheReadTokens: 0, cacheWriteTokens: 0, uncachedInputTokens: 0 })).toBe(0)
    expect(hitRateOf({ cacheReadTokens: 0, cacheWriteTokens: 0, uncachedInputTokens: 0 })).toBeUndefined()
    expect(hitRateOf({ cacheReadTokens: 5, uncachedInputTokens: 5 })).toBeUndefined()
    expect(totalInputTokensOf({ cacheReadTokens: 5, uncachedInputTokens: 5 })).toBeUndefined()
    expect(
      hitRateOf({ cacheReadTokens: Number.NaN, cacheWriteTokens: 0, uncachedInputTokens: 5 }),
    ).toBeUndefined()
    expect(
      totalInputTokensOf({ cacheReadTokens: 1, cacheWriteTokens: -1, uncachedInputTokens: 5 }),
    ).toBeUndefined()
  })

  it('sums complete review metrics across the first verification and recheck', () => {
    const metrics: ReviewMetrics[] = [
      full,
      {
        ...full,
        requestCount: 1,
        latencyMs: 180,
        cacheReadTokens: 60,
        uncachedInputTokens: 40,
        outputTokens: 13,
      },
    ]
    expect(summarizeReviewMetrics(metrics)).toEqual({
      requestCount: 2,
      latencyMs: 300,
      cacheReadTokens: 100,
      cacheWriteTokens: 0,
      uncachedInputTokens: 60,
      outputTokens: 20,
      totalInputTokens: 160,
      cacheHitRate: 100 / 160,
    })
  })

  it('returns an unknown aggregate when a single provider counter is missing', () => {
    const withoutWrite: ReviewMetrics = {
      requestCount: 1,
      latencyMs: 120,
      cacheReadTokens: 40,
      uncachedInputTokens: 20,
      outputTokens: 7,
    }
    const partial: ReviewMetrics[] = [full, withoutWrite]
    const summary = summarizeReviewMetrics(partial)
    expect(summary.cacheReadTokens).toBe(80)
    expect(summary.uncachedInputTokens).toBe(40)
    expect(summary.cacheWriteTokens).toBeUndefined()
    expect(summary.totalInputTokens).toBeUndefined()
    expect(summary.cacheHitRate).toBeUndefined()
    expect(formatCacheHitRate(summary.cacheHitRate)).toBe('unknown')
    expect(
      summarizeUsageTotals({
        cacheReadTokens: 40,
        cacheWriteTokens: 0,
        uncachedInputTokens: 20,
        outputTokens: 7,
      }),
    ).toEqual({
      cacheReadTokens: 40,
      cacheWriteTokens: 0,
      uncachedInputTokens: 20,
      outputTokens: 7,
      totalInputTokens: 60,
      cacheHitRate: 40 / 60,
    })
  })

  it('handles empty and all-unknown collections without fabricating zero', () => {
    expect(summarizeReviewMetrics([])).toEqual({})
    expect(
      summarizeReviewMetrics([
        {
          requestCount: 1,
          latencyMs: 5,
        },
      ]),
    ).toEqual({
      requestCount: 1,
      latencyMs: 5,
    })
    expect(summarizeUsageTotals({ cacheReadTokens: 0, cacheWriteTokens: 0, uncachedInputTokens: 0 })).toEqual(
      {
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        uncachedInputTokens: 0,
        totalInputTokens: 0,
      },
    )
  })
})
