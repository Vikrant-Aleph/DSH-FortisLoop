/** Defaults and defensive normalisation for the plugin's configuration. */

export const DEFAULT_ENABLED = true

/** Raw values accepted from a Cordis row (the schema has already coerced YAML types when mounted). */
export interface RawConfig {
  enabled?: unknown
}

export interface ResolvedConfig {
  enabled: boolean
}

/**
 * Missing, `null`, and `{}` all resolve to the default-enabled configuration.
 * Invalid `enabled` values fail loudly instead of silently falling back.
 * Legacy `timeoutMs` keys are ignored: verification has no plugin-imposed deadline.
 */
export function resolveConfig(input: unknown): ResolvedConfig {
  if (input === undefined || input === null) {
    return { enabled: DEFAULT_ENABLED }
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('dsh-fortisloop: config must be an object')
  }
  const raw = input as RawConfig
  const enabled = raw.enabled === undefined ? DEFAULT_ENABLED : raw.enabled
  if (typeof enabled !== 'boolean') {
    throw new Error('dsh-fortisloop: config.enabled must be a boolean')
  }
  return { enabled }
}
