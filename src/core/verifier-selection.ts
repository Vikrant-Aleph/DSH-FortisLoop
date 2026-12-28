/**
 * Resolve the verifier's child-Agent route and effort from the two independent
 * acceptance settings. This module has no Host dependency: the adapter supplies
 * the parent selection and the exact-model config resolver.
 */

import type { VerifierSettings } from './config.js'

export interface VerifierRoute {
  provider: string
  model: string
  reasoningEffort?: string
}

/** Structural subset of DSH AgentOptions passed to the spawn provider. */
export interface VerifierAgentOptions {
  provider?: string
  model?: string
  reasoningEffort?: string | undefined
}

export interface VerifierCallConfig {
  provider: string
  model: string
  reasoningEffort?: string
}

export type ResolveVerifierCallConfig = (
  config: VerifierCallConfig,
  signal?: AbortSignal,
) => Promise<VerifierCallConfig>

export interface PrepareVerifierSelectionInput {
  settings: VerifierSettings
  /** The parent Session's current selection, when it has a complete route. */
  parent?: VerifierRoute | undefined
  /** Effective effort observed from the parent's matching request header, if any. */
  parentObservedEffort?: string | undefined
  /** Exact-model resolver from the live LLM service, when available. */
  resolveCallConfig?: ResolveVerifierCallConfig | undefined
  signal?: AbortSignal | undefined
}

export interface VerifierSelectionPlan {
  /** False when the configured override cannot be resolved; the verifier must not start. */
  ok: boolean
  /** Omitted entirely when both settings inherit and no override is needed. */
  agentOptions?: VerifierAgentOptions
  /** Effective route used for metrics and the PASS-cache identity. */
  route?: VerifierRoute
  /** Stable identity mixed into the evidence fingerprint so a route change invalidates PASS. */
  verifierKey: string
  error?: string
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function effortFrom(config: VerifierCallConfig | undefined): string | undefined {
  return config !== undefined && nonEmptyText(config.reasoningEffort) ? config.reasoningEffort : undefined
}

function errorCode(error: unknown): string | undefined {
  let current = error
  for (let depth = 0; depth < 3; depth += 1) {
    if (current === null || typeof current !== 'object') return undefined
    const record = current as { code?: unknown; cause?: unknown }
    if (typeof record.code === 'string') return record.code
    current = record.cause
  }
  return undefined
}

function isUnsupportedEffort(error: unknown): boolean {
  return errorCode(error) === 'UNSUPPORTED_REASONING_EFFORT'
}

function configuredKey(settings: VerifierSettings): {
  model: { provider: string; model: string } | null
  reasoningEffort: string | null
} {
  return {
    model:
      settings.model === undefined
        ? null
        : { provider: settings.model.provider, model: settings.model.model },
    reasoningEffort: settings.reasoningEffort === undefined ? null : settings.reasoningEffort,
  }
}

function success(
  settings: VerifierSettings,
  plan: {
    agentOptions?: VerifierAgentOptions
    route?: VerifierRoute
  },
): VerifierSelectionPlan {
  const { agentOptions, route } = plan
  return {
    ok: true,
    ...(agentOptions === undefined ? {} : { agentOptions }),
    ...(route === undefined ? {} : { route }),
    verifierKey: JSON.stringify({
      v: 1,
      configured: configuredKey(settings),
      agentOptions: agentOptions ?? null,
      route: route ?? null,
    }),
  }
}

function failure(settings: VerifierSettings, error: string): VerifierSelectionPlan {
  return {
    ok: false,
    error,
    verifierKey: JSON.stringify({
      v: 1,
      configured: configuredKey(settings),
      error: 'selection-unavailable',
    }),
  }
}

/**
 * Resolve one verifier attempt. The model/provider selected by the user is
 * never replaced. Only an inherited effort may fall back to the selected
 * model's native default when that exact model does not support it.
 */
export async function prepareVerifierSelection(
  input: PrepareVerifierSelectionInput,
): Promise<VerifierSelectionPlan> {
  const { settings, parent, signal } = input
  const { model: modelOverride, reasoningEffort: explicitEffort } = settings
  const resolve = input.resolveCallConfig

  let parentEffort = parent?.reasoningEffort ?? input.parentObservedEffort
  // Resolve the parent's adapter default only when a selected different model
  // actually needs the inherited effort. Pure inheritance and explicit
  // overrides must not add any extra model-resolution work.
  if (
    modelOverride !== undefined &&
    explicitEffort === undefined &&
    parentEffort === undefined &&
    parent !== undefined &&
    resolve !== undefined
  ) {
    try {
      parentEffort = effortFrom(await resolve({ provider: parent.provider, model: parent.model }, signal))
    } catch {
      // The parent route's default is advisory here. The explicit model
      // override may still be valid, so do not make it unavailable because
      // the old parent route could not be resolved.
    }
  }

  if (modelOverride === undefined) {
    if (explicitEffort !== undefined) {
      return success(settings, {
        agentOptions: { reasoningEffort: explicitEffort },
        ...(parent === undefined
          ? {}
          : {
              route: {
                provider: parent.provider,
                model: parent.model,
                reasoningEffort: explicitEffort,
              },
            }),
      })
    }
    return success(settings, {
      ...(parent === undefined
        ? {}
        : {
            route: {
              provider: parent.provider,
              model: parent.model,
              ...(parentEffort === undefined ? {} : { reasoningEffort: parentEffort }),
            },
          }),
    })
  }

  if (explicitEffort !== undefined) {
    const agentOptions: VerifierAgentOptions = {
      provider: modelOverride.provider,
      model: modelOverride.model,
      reasoningEffort: explicitEffort,
    }
    return success(settings, {
      agentOptions,
      route: {
        provider: modelOverride.provider,
        model: modelOverride.model,
        reasoningEffort: explicitEffort,
      },
    })
  }

  let passedEffort: string | undefined
  let effectiveEffort: string | undefined = parentEffort
  let clearInheritedEffort = false

  if (parentEffort !== undefined && resolve !== undefined) {
    try {
      const resolved = await resolve(
        {
          provider: modelOverride.provider,
          model: modelOverride.model,
          reasoningEffort: parentEffort,
        },
        signal,
      )
      passedEffort = effortFrom(resolved) ?? parentEffort
      effectiveEffort = passedEffort
    } catch (error) {
      if (!isUnsupportedEffort(error)) {
        return failure(settings, 'verification model selection could not be resolved')
      }
      // The effort was inherited, not explicitly chosen. Keep the selected
      // model and omit the effort so it uses its own native default.
      passedEffort = undefined
      effectiveEffort = undefined
      clearInheritedEffort = true
    }
  } else if (parentEffort !== undefined) {
    // Without an exact-model resolver we cannot check support. Preserve the
    // inherited effort and let DSH's spawn preflight validate it.
    passedEffort = parentEffort
  }

  const agentOptions: VerifierAgentOptions = {
    provider: modelOverride.provider,
    model: modelOverride.model,
    ...(passedEffort !== undefined
      ? { reasoningEffort: passedEffort }
      : clearInheritedEffort
        ? { reasoningEffort: undefined }
        : {}),
  }
  return success(settings, {
    agentOptions,
    route: {
      provider: modelOverride.provider,
      model: modelOverride.model,
      ...(effectiveEffort === undefined ? {} : { reasoningEffort: effectiveEffort }),
    },
  })
}
