/**
 * Shared value types for the host-agnostic FortisLoop core.
 *
 * Nothing here depends on Cordis, DeepSeek Harness, or a model SDK. The Host
 * adapter maps live Agent Loop objects onto these small structural shapes.
 */

/** Five business verdicts. `ERROR` is a plugin-side outcome, never a model verdict. */
export type VerdictKind = 'PASS' | 'INCOMPLETE' | 'UNVERIFIED' | 'NEEDS_CLARIFICATION' | 'BLOCKED'

/** The public stages shown for a turn. Only `reviewing` is in progress. */
export type ReviewPhase =
  'reviewing' | 'passed' | 'incomplete' | 'unverified' | 'needs-clarification' | 'blocked' | 'error'

export type IssueType = 'missing' | 'incorrect' | 'unverified' | 'blocked'

export interface VerificationIssue {
  type: IssueType
  requirement: string
  finding: string
  suggestion: string
}

export interface Clarification {
  question: string
  reason: string
  options: string[]
  recommendation?: string
}

/** Strict protocol object returned by the verifier model. */
export interface VerificationResult {
  verdict: VerdictKind
  summary: string
  evidence: string[]
  issues: VerificationIssue[]
  clarifications: Clarification[]
}

export type TestOutcome = 'passed' | 'failed' | 'unknown'

/** Kind of one concrete action shown under a verification group row. */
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

/** Runtime failures only; the business UNVERIFIED verdict is not an error code. */
export type ReviewErrorCode =
  | 'request-failed'
  | 'truncated-output'
  | 'invalid-json'
  | 'invalid-verdict'
  | 'invalid-stream'
  | 'steer-failed'

export type Language = 'en' | 'zh'

export interface EvidenceRecordBase {
  id: string
  seq: number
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

/** A real user requirement or decision in chronological order. */
export interface RequirementRecord {
  /** The user's own text, kept in order and not rewritten. */
  text: string
  /**
   * Minimal preceding question/options text needed only to understand a short
   * follow-up such as "the second one". It is context, never a requirement.
   */
  context?: string
}

/** Read-only result from an injected artifact reader; the plugin bounds and redacts it later. */
export interface ArtifactContent {
  content: string
  truncated?: boolean
}

export type ArtifactReader = (requestedPath: string) => ArtifactContent | undefined

export interface FileArtifact {
  path: string
  content: string
  truncated?: boolean
}

export interface EvidenceSnapshot {
  turn: number
  evidence: EvidenceRecord[]
  gate: TestGate
  language: Language
  /**
   * Chronological real-user requirement history assembled by the plugin.
   * Optional for backwards compatibility with unit fixtures that only model one turn.
   */
  requirements?: readonly RequirementRecord[]
  /**
   * The answer text under evaluation. Present only for answer-producing tasks
   * (writing, translation, explanation, Q&A), never a main-Agent self-assessment.
   */
  deliverable?: string
  /** Pending clarification questions previously put to the user, if any. */
  priorClarifications?: readonly Clarification[]
  /** Actual file contents for task-scoped change tools, bounded and redacted. */
  artifacts?: readonly FileArtifact[]
}

/** A compromised or timed-out verification is an ERROR; it is never a pass. */
export interface ReviewMetrics {
  /** Provider-reported cache-read input tokens, when available. */
  cacheReadTokens?: number
  /** Provider-reported cache-write input tokens, when available. */
  cacheWriteTokens?: number
  /** Provider-reported uncached input tokens, when available. */
  uncachedInputTokens?: number
  /** Provider-reported output tokens, when available. */
  outputTokens?: number
  /** Number of model requests made for this verification attempt. */
  requestCount: number
  /** Wall-clock latency of the verification request in milliseconds. */
  latencyMs: number
  /** Actual route selected for this request, when available. */
  route?: { provider: string; model: string }
  /** Verification stage within the turn (1-based), when known to the caller. */
  attempt?: number
}

export interface ReviewOutcomeBase {
  metrics?: ReviewMetrics
}

export type ReviewOutcome =
  | ({ kind: 'verdict'; verdict: VerificationResult } & ReviewOutcomeBase)
  | ({ kind: 'error'; code: ReviewErrorCode } & ReviewOutcomeBase)
  | ({ kind: 'cancelled' } & ReviewOutcomeBase)

/** Kept as a convenient name for existing core call sites. */
export type VerifyResult = ReviewOutcome

/** Short, non-sensitive status publication carried by the log and the in-reply row. */
export interface PublicStatus {
  state: ReviewPhase
  turn: number
  /** User-visible summary and remaining gaps, bounded to a single line. */
  detail?: string
  /** Only set for the plugin-side ERROR state. */
  code?: ReviewErrorCode
  /** Concrete actions retained for optional status-row activity display. */
  activities?: readonly StatusActivity[]
}

export interface LogEntry {
  event: 'status'
  sessionId: string
  turn: number
  state: ReviewPhase
  code?: ReviewErrorCode
  detail?: string
}
