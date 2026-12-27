/**
 * Test-only in-memory backend for the public `@deepseek-ai/dsh-session-persistence`
 * seam. DSH's local parent-delivered subagents require a mounted
 * `ctx.sessionPersistence`; the repository deliberately does not depend on a
 * concrete production backend, so host tests mount this minimal in-memory
 * implementation. It stores detached copies of the header and contiguous
 * event log for the lifetime of one test context only.
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  SessionLogOffset,
  type SessionEvent,
  type SessionHeader,
  type SessionId,
} from '@deepseek-ai/dsh-session'
import {
  SessionAlreadyExistsError,
  SessionAlreadyOwnedError,
  SessionHandleClosedError,
  SessionPersistence,
  SessionPersistenceNotFoundError,
  SessionPersistenceRevision,
  SessionReadOnlyError,
  type SessionAccess,
  type SessionHandle,
  type SessionHandleReadResult,
  type SessionPersistenceCreateOptions,
  type SessionPersistenceListOptions,
  type SessionPersistenceOpenOptions,
  type SessionPersistenceSnapshot,
  type SessionPersistenceStatOptions,
} from '@deepseek-ai/dsh-session-persistence'

interface StoredSession {
  header: SessionHeader
  events: SessionEvent[]
  inheritedEventCount: SessionLogOffset
  revision: number
  writerOpen: boolean
}

export class MemorySessionPersistence extends SessionPersistence {
  private readonly stored = new Map<string, StoredSession>()

  constructor(ctx: Context) {
    super(ctx)
  }

  override async create(
    header: SessionHeader,
    options: SessionPersistenceCreateOptions = {},
  ): Promise<SessionHandle> {
    options.signal?.throwIfAborted()
    const key = String(header.id)
    if (this.stored.has(key)) throw new SessionAlreadyExistsError(header.id)
    const inheritedEventCount = header.isSeeded
      ? (options.inheritedEventCount ?? SessionLogOffset(0))
      : SessionLogOffset(0)
    const events = options.parentSource === undefined ? [] : [...options.parentSource.events]
    const state: StoredSession = {
      header: structuredClone(header),
      events,
      inheritedEventCount,
      revision: 1,
      writerOpen: true,
    }
    this.stored.set(key, state)
    return this.handle(state, 'write')
  }

  override async open(
    id: SessionId,
    access: SessionAccess,
    options: SessionPersistenceOpenOptions = {},
  ): Promise<SessionHandle> {
    options.signal?.throwIfAborted()
    const state = this.stored.get(String(id))
    if (state === undefined) throw new SessionPersistenceNotFoundError(id)
    if (access === 'write') {
      if (state.writerOpen) throw new SessionAlreadyOwnedError(id)
      state.writerOpen = true
    }
    return this.handle(state, access)
  }

  override async flush(): Promise<void> {
    // Every append is already visible in this process; there is no disk to sync.
  }

  override async stat(
    id: SessionId,
    options: SessionPersistenceStatOptions = {},
  ): Promise<SessionPersistenceSnapshot | undefined> {
    options.signal?.throwIfAborted()
    const state = this.stored.get(String(id))
    return state === undefined ? undefined : this.snapshot(state)
  }

  override async list(
    options: SessionPersistenceListOptions = {},
  ): Promise<readonly SessionPersistenceSnapshot[]> {
    options.signal?.throwIfAborted()
    return [...this.stored.values()].map((state) => this.snapshot(state))
  }

  private snapshot(state: StoredSession): SessionPersistenceSnapshot {
    return {
      header: structuredClone(state.header),
      revision: SessionPersistenceRevision(String(state.revision)),
      eventCount: state.events.length,
    }
  }

  private handle(state: StoredSession, access: SessionAccess): SessionHandle {
    const id = state.header.id
    let closed = false
    const assertOpen = (operation: string): void => {
      if (closed) throw new SessionHandleClosedError(id, operation)
    }
    const assertWritable = (operation: string): void => {
      assertOpen(operation)
      if (access !== 'write') throw new SessionReadOnlyError(id, operation)
    }
    const handle: SessionHandle = {
      id,
      header: state.header,
      inheritedEventCount: state.inheritedEventCount,
      access,
      async read(offset = 0, length?: number): Promise<SessionHandleReadResult> {
        assertOpen('read')
        const start = Math.max(0, offset)
        const end = length === undefined ? state.events.length : start + Math.max(0, length)
        return { eventState: 'detached', events: state.events.slice(start, end) }
      },
      async append(events: readonly SessionEvent[]): Promise<void> {
        assertWritable('append')
        if (events.length === 0) return
        const next = state.events.length
        for (const [index, event] of events.entries()) {
          if (event.seq !== next + index) {
            throw new Error(`non-contiguous memory append: seq ${event.seq}, expected ${next + index}`)
          }
        }
        state.events.push(...events)
        state.revision += 1
      },
      async flush(): Promise<void> {
        assertWritable('flush')
      },
      async close(): Promise<void> {
        if (closed) return
        closed = true
        if (access === 'write') state.writerOpen = false
      },
      async [Symbol.asyncDispose](): Promise<void> {
        await handle.close()
      },
    }
    return handle
  }
}

export default MemorySessionPersistence
