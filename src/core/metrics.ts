/**
 * Small, deterministic usage aggregation shared by Host telemetry and offline
 * evaluation. Provider counters are treated as disjoint input buckets:
 * cache reads (hits), uncached input, and cache writes. Missing counters are
 * unknown, never silently replaced by zero.
 */

import type { ReviewMetrics } from './types.js'

export interface UsageTotals {
  cacheReadTokens?: number
  cacheWriteTokens?: number
  uncachedInputTokens?: number
  outputTokens?: number
}

export interface UsageSummary extends UsageTotals {
  requestCount?: number
  latencyMs?: number
  totalInputTokens?: number
  /** Fraction in [0, 1]; undefined means unavailable or an empty denominator. */
  cacheHitRate?: number
}

type UsageRecord = UsageTotals & { requestCount?: number; latencyMs?: number }

function sumIfComplete(values: readonly (number | undefined)[]): number | undefined {
  if (values.length === 0) return undefined
  let sum = 0
  for (const value of values) {
    if (value === undefined || !Number.isFinite(value) || value < 0) return undefined
    sum += value
  }
  return sum
}

export function totalInputTokensOf(totals: UsageTotals): number | undefined {
  return sumIfComplete([totals.cacheReadTokens, totals.cacheWriteTokens, totals.uncachedInputTokens])
}

/**
 * Overall hit rate = total cache-read input / (cache-read + cache-write +
 * uncached input). A zero denominator or any missing input bucket is unknown.
 */
export function hitRateOf(totals: UsageTotals): number | undefined {
  const total = totalInputTokensOf(totals)
  if (total === undefined || total <= 0 || totals.cacheReadTokens === undefined) return undefined
  return totals.cacheReadTokens / total
}

function summarize(records: readonly UsageRecord[]): UsageSummary {
  if (records.length === 0) return {}
  const optionalSum = (key: keyof UsageTotals): number | undefined =>
    sumIfComplete(records.map((record) => record[key]))
  const result: UsageSummary = {
    ...optionalField('cacheReadTokens', optionalSum('cacheReadTokens')),
    ...optionalField('cacheWriteTokens', optionalSum('cacheWriteTokens')),
    ...optionalField('uncachedInputTokens', optionalSum('uncachedInputTokens')),
    ...optionalField('outputTokens', optionalSum('outputTokens')),
    ...optionalField('requestCount', sumIfComplete(records.map((record) => record.requestCount))),
    ...optionalField('latencyMs', sumIfComplete(records.map((record) => record.latencyMs))),
  }
  const total = totalInputTokensOf(result)
  if (total !== undefined) result.totalInputTokens = total
  const rate = hitRateOf(result)
  if (rate !== undefined) result.cacheHitRate = rate
  return result
}

function optionalField<Key extends keyof UsageSummary>(
  key: Key,
  value: UsageSummary[Key] | undefined,
): Partial<UsageSummary> {
  return value === undefined ? {} : ({ [key]: value } as Pick<UsageSummary, Key>)
}

export function summarizeReviewMetrics(metrics: readonly ReviewMetrics[]): UsageSummary {
  return summarize(metrics)
}

/** Aggregate a single pre-summed usage snapshot (for example main-flow usage). */
export function summarizeUsageTotals(totals: UsageTotals): UsageSummary {
  return summarize([totals])
}

export function formatCacheHitRate(rate: number | undefined): string {
  return rate === undefined ? 'unknown' : `${(rate * 100).toFixed(1)}%`
}
