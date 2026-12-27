/**
 * Minimal test-only `ctx.sessionQuery` implementation for the one operation
 * SubagentRuntime.listDescendants() uses when a historical child Session is no
 * longer live: observeSession(id).projections.values.subagentCatalog.
 *
 * It reads the stored log through the real SessionData service and folds the
 * real subagentCatalog projection through the real SessionProjectionRegistry.
 * The repository does not depend on the production session-query package, so
 * host tests provide this narrow, read-only fixture to reproduce the Host
 * composition used in a full DSH installation.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'

export function provideStoredSessionQuery(ctx: Context): void {
  const raw = ctx as unknown as {
    sessionData: {
      open(id: SessionId, options: { readonly mode: 'read'; readonly signal?: AbortSignal }): Promise<unknown>
    }
    sessionProjections: {
      getProjections(subject: unknown, keys: readonly string[]): unknown
    }
    provide(name: string, value: unknown): unknown
  }
  const service = {
    async observeSession(id: SessionId, options: { readonly signal?: AbortSignal } = {}) {
      const data = await raw.sessionData.open(id, {
        mode: 'read',
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
      return {
        projections: raw.sessionProjections.getProjections(data, ['subagentCatalog']),
        async [Symbol.asyncDispose](): Promise<void> {
          // The read-open data owns no persistence handle; nothing is retained.
        },
      }
    },
  }
  raw.provide('sessionQuery', service)
}
