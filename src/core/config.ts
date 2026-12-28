/** Defaults and defensive normalisation for the plugin's configuration. */

export const DEFAULT_ENABLED = true

/** Raw values accepted from a Cordis row (the schema has already coerced YAML types when mounted). */
export interface RawConfig {
  enabled?: unknown
}

export interface ResolvedConfig {
  enabled: boolean
}

/** One exact provider/model route selected for independent verification. */
export interface AcceptanceModelOverride {
  provider: string
  model: string
}

/** Live acceptance overrides. An absent field inherits the current Session's value. */
export interface VerifierSettings {
  model?: AcceptanceModelOverride
  reasoningEffort?: string
}

export type VerifierSettingsResult = { ok: true; settings: VerifierSettings } | { ok: false; error: string }

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * Parse the two optional live overrides without silently turning a bad user
 * value into "follow the session". Only an absent (`undefined`) field means
 * inherit; the explicit string `off` is a real reasoning effort.
 */
export function parseVerifierSettings(input: {
  acceptanceModel?: unknown
  acceptanceReasoningEffort?: unknown
}): VerifierSettingsResult {
  let model: AcceptanceModelOverride | undefined
  if (input.acceptanceModel !== undefined) {
    if (
      typeof input.acceptanceModel !== 'object' ||
      input.acceptanceModel === null ||
      Array.isArray(input.acceptanceModel)
    ) {
      return { ok: false, error: 'acceptanceModel must be an object with provider and model' }
    }
    const candidate = input.acceptanceModel as Record<string, unknown>
    if (!nonEmptyText(candidate['provider']) || !nonEmptyText(candidate['model'])) {
      return { ok: false, error: 'acceptanceModel requires non-empty provider and model strings' }
    }
    model = { provider: candidate['provider'], model: candidate['model'] }
  }
  let reasoningEffort: string | undefined
  if (input.acceptanceReasoningEffort !== undefined) {
    if (!nonEmptyText(input.acceptanceReasoningEffort)) {
      return { ok: false, error: 'acceptanceReasoningEffort must be a non-empty string' }
    }
    reasoningEffort = input.acceptanceReasoningEffort
  }
  return {
    ok: true,
    settings: {
      ...(model === undefined ? {} : { model }),
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    },
  }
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
