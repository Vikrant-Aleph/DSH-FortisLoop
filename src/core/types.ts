/**
 * Shared value types for the host-agnostic FortisLoop core.
 *
 * Nothing here depends on Cordis, DeepSeek Harness, or a model SDK. The Host
 * adapter maps live Agent Loop objects onto these small structural shapes.
 */

export type VerdictKind = 'pass' | 'revise' | 'blocked'

/** Every state a task can be in, including the two in-progress states. */
export type ReviewPhase = 'reviewing' | 'remediating' | 'passed' | 'not-passed' | 'blocked' | 'unverified'

export type TestOutcome = 'passed' | 'failed' | 'unknown'

/** The short test summary the in-reply status row and log line may carry. */
export type TestSummary = 'verified' | 'not-required'

/** Kind of one concrete action shown under a verification or repair group row. */
export type StatusActivityKind =
  | 'thinking'
  | 'read'
  | 'search'
  | 'edit'
  | 'write'
  | 'commands'
  | 'webSearch'
  | 'webFetch'
  | 'subagents'
  | 'tools'

/** One bounded, non-sensitive activity summary for an expandable status group. */
export interface StatusActivity {
  /** Stable per-call id used to replace a running row with its completed detail. */
  id?: string
  kind: StatusActivityKind
  text: string
  /** Full redacted/bounded reasoning text shown when a thinking row is expanded. */
  detail?: string
  /** Redacted/bounded tool input shown when a tool row is expanded. */
  input?: string
  /** Redacted/bounded tool output shown when a tool row is expanded. */
  output?: string
  /** Settlement of a tool row; absent while the call is still running. */
  state?: 'ok' | 'error'
}

export type ActivityReporter = (activity: StatusActivity) => void

export type UnverifiedCode =
  | 'timeout'
  | 'request-failed'
  | 'invalid-stream'
  | 'truncated-output'
  | 'invalid-json'
  | 'invalid-verdict'
  | 'invalid-references'
  | 'steer-failed'

export type Language = 'en' | 'zh'

export interface Verdict {
  verdict: VerdictKind
  reason: string
  evidenceIds: string[]
  missing: string[]
}

export type EvidenceRecord =
  | { id: string; seq: number; kind: 'user'; text: string }
  | { id: string; seq: number; kind: 'assistant'; text: string }
  | {
      id: string
      seq: number
      kind: 'tool'
      tool: string
      call: string
      ok: boolean
      change: boolean
      test: boolean
      testOutcome: TestOutcome | null
      output: string
    }

export interface TestGate {
  /** True only when a user message in this turn explicitly asks for tests or test passes. */
  required: boolean
  /** True when the latest test evidence after the latest recognised change passed. */
  satisfied: boolean
  latestChangeSeq: number | null
  latestTestSeq: number | null
  latestTestOutcome: TestOutcome | null
}

export interface EvidenceSnapshot {
  turn: number
  evidence: EvidenceRecord[]
  gate: TestGate
  language: Language
}

/** One JSON value in the stream's tool-call delta. Kept lossless. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

/** The subset of a Session event the engine reads. */
export interface EventLike {
  type: string
  seq: number
  data?: unknown
}

/** The authoritative, final result captured from `tools/result` for one call. */
export interface FinalToolOutcome {
  isError: boolean
  exitCode?: number | null
}

/** Short, non-sensitive status publication carried by the log and the in-reply row. */
export interface PublicStatus {
  state: ReviewPhase
  turn: number
  tests?: TestSummary
  /** Bounded, redacted, one-line verdict summary for blocked/revise/not-passed. */
  detail?: string
  /** Concrete actions collected under an in-progress reviewing/remediating group. */
  activities?: readonly StatusActivity[]
}

export type ReviewOutcome =
  { kind: 'verdict'; verdict: Verdict } | { kind: 'unverified'; code: UnverifiedCode }

/** A cancelled verification is discarded; it is neither a verdict nor an unverified result. */
export type VerifyResult = ReviewOutcome | { kind: 'cancelled' }

export interface LogEntry {
  event: 'status'
  sessionId: string
  turn: number
  state: ReviewPhase
  tests?: TestSummary
  code?: UnverifiedCode
  detail?: string
}
