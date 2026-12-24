/** Defaults and defensive normalisation for the plugin's two configuration fields. */

export const DEFAULT_ENABLED = true
export const DEFAULT_TIMEOUT_MS = 120_000
export const MIN_TIMEOUT_MS = 1
export const MAX_TIMEOUT_MS = 600_000

/** Raw values accepted from a Cordis row (the schema has already coerced YAML types when mounted). */
export interface RawConfig {
  enabled?: unknown
  timeoutMs?: unknown
}

export interface ResolvedConfig {
  enabled: boolean
  timeoutMs: number
}

/**
 * Missing, `null`, and `{}` all resolve to the default-enabled configuration.
 * Invalid values fail loudly instead of silently falling back.
 */
export function resolveConfig(input: unknown): ResolvedConfig {
  if (input === undefined || input === null) {
    return { enabled: DEFAULT_ENABLED, timeoutMs: DEFAULT_TIMEOUT_MS }
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('dsh-fortisloop: config must be an object')
  }
  const raw = input as RawConfig
  const enabled = raw.enabled === undefined ? DEFAULT_ENABLED : raw.enabled
  if (typeof enabled !== 'boolean') {
    throw new Error('dsh-fortisloop: config.enabled must be a boolean')
  }
  const timeoutMs = raw.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : raw.timeoutMs
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < MIN_TIMEOUT_MS ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    throw new Error(
      `dsh-fortisloop: config.timeoutMs must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
    )
  }
  return { enabled, timeoutMs }
}
