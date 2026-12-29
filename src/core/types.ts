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

/**
 * When in the task lifecycle a review is requested. Explicit proposals are
 * pre-action; stop checks completion. Post-action requires grounded matching.
 */
export type VerificationStage = 'completion' | 'pre-action' | 'post-action'

/** Full coverage, or incremental recheck that may reuse an unchanged prior PASS. */
export type VerificationMode = 'full' | 'incremental'

/** Hard-to-reverse external action categories recognised by the evidence layer. */
export type IrreversibleKind =
  'release' | 'deploy' | 'publish' | 'push' | 'send' | 'upload' | 'delete' | 'payment' | 'other'

/** Why a prior PASS must not be reused for the current review. */
export type EvidenceReuseBlocker =
  | 'no-previous-pass'
  | 'different-session'
  | 'different-project'
  | 'task-changed'
  | 'requirements-changed'
  | 'scope-changed'
  | 'stage-incompatible'
  | 'workspace-unavailable'
  | 'workspace-changed'
  | 'evidence-changed'
  | 'gate-changed'
  | 'unresolved-findings'
  | 'incomplete-pass-scope'
  | 'verifier-changed'

export type RequirementSource = 'original' | 'clarification' | 'correction'

/** A requirement id that belongs to one of the recheck priority groups. */
export interface EvidenceRecheckFocus {
  /** Requirement ids with unresolved findings from the preceding review. */
  unresolved: string[]
  /** Requirement ids added or amended since the reused PASS. */
  added: string[]
  /** Requirement ids whose supporting execution evidence changed since the reused PASS. */
  affected: string[]
}

/** One unresolved finding carried forward from the immediately preceding review. */
export interface PriorFinding {
  requirementId?: string
  requirement: string
  finding: string
  suggestion: string
  type?: IssueType
}

/** Compatibility alias for callers that already imported the earlier name. */
export type EvidenceUnresolvedFinding = PriorFinding

/** Which inputs were shortened or dropped by the deterministic bounds. */
export interface EvidenceTruncation {
  requirements: boolean
  evidence: boolean
  workspace: boolean
  deliverable: boolean
  artifacts: boolean
}

/**
 * The scope a review must account for. `requirementIds` is always the complete
 * effective requirement set, not a subset; mode/focus only affect how a recheck
 * may reuse evidence and which gaps are presented first.
 */
export interface ReviewScope {
  /** Stable identity of the requirement chain (task). New substantive requests replace it. */
  taskKey: string
  /** Opaque identity of the complete proposed action, not proof of authorization. */
  operationKey?: string
  stage: VerificationStage
  mode: VerificationMode
  requirementIds: string[]
  boundarySeq: number
  /** Prior PASS boundary used by incremental recheck; null for full reviews. */
  sinceSeq: number | null
  focus: EvidenceRecheckFocus
}

export interface WorkspaceFileState {
  path: string
  digest?: string
  change?: 'added' | 'modified' | 'deleted' | 'unchanged' | 'unknown'
}

/**
 * Actual workspace observation supplied by the Host adapter. `reliable` must
 * only be true when the fingerprint was computed from a complete, stable read;
 * truncated content or a list of paths is not a substitute.
 */
export interface WorkspaceState {
  root?: string
  fingerprint?: string
  reliable: boolean
  /** Optional observed-changes subset (at most 64 entries), never a full manifest. */
  files?: readonly WorkspaceFileState[]
  /** Session seq at which the observation was made and remained unchanged. */
  boundarySeq?: number
  reason?: string
}

/** Reliable inputs required before a PASS may be reused across execution windows. */
export interface EvidenceFingerprint {
  key: string
  sessionId?: string
  projectRoot?: string
  taskKey: string
  stage: VerificationStage
  requirementRevision: string
  evidenceRevision: string
  /** Present only when the adapter supplied a reliable workspace fingerprint. */
  workspace?: string
  /** Identity of the effective verifier route/effort that produced or is checking this PASS. */
  verifierKey?: string
  boundarySeq: number
  gate: 'not-required' | 'satisfied' | 'unsatisfied'
  /** True when potentially consequential task observations could not all be inspected. */
  operationHistoryIncomplete?: boolean
  /** True only when every factor needed for safe cross-window reuse is actual and reliable. */
  cacheable: boolean
  blockers: readonly EvidenceReuseBlocker[]
}

/** Inputs for the pure fingerprint computation used by the service and adapter. */
export interface EvidenceFingerprintInput {
  scope: ReviewScope
  sessionId?: string
  projectRoot?: string
  requirementRevision: string
  evidenceRevision: string
  gate: TestGate
  operationHistoryIncomplete?: boolean
  workspace?: WorkspaceState
  verifierKey?: string
}

/** A prior PASS whose unchanged scope may be reused. */
export interface EvidencePassBaseline {
  scope: ReviewScope
  fingerprint: EvidenceFingerprint
}

/** Path-keyed workspace change with its key diff or observation digest. */
export interface EvidenceFileChange {
  path: string
  change: 'added' | 'modified' | 'deleted' | 'renamed' | 'unknown'
  diff?: string
  digest?: string
  truncated?: boolean
}

/**
 * State of an irreversible external operation inferred from real requirements
 * and successful tool results. A pre-action PASS means prerequisites were
 * reviewed; it never means the operation was executed.
 */
export interface IrreversibleState {
  required: boolean
  executed: boolean
  /** Required operation categories inferred from the real user requirements. */
  kinds: readonly IrreversibleKind[]
  /** Actual categories observed in successful tool evidence; never downstream CI/release completion. */
  executedKinds?: readonly IrreversibleKind[]
  evidenceSeqs: readonly number[]
  summary?: string
}

export interface EvidenceTestCounts {
  passed: number
  failed: number
  skipped?: number
}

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
  | 'stage-inconsistent'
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
      /** Exit status when the call is a shell/test command and one is authoritative or visible. */
      exitCode?: number | null
      /** Parsed pass/fail/skip counts for test runs, only when the output states them. */
      testCounts?: EvidenceTestCounts
      /** Key error/failure lines, bounded and redacted. Never the full verbose log. */
      errors?: readonly string[]
      /** Path-keyed observed changes for a mutating call. */
      changes?: readonly EvidenceFileChange[]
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
  /** Stable id (`R1`, `R2`, ...) used by scope/focus across rechecks. */
  id?: string
  /** The user's own text, kept in order and not rewritten. */
  text: string
  /**
   * Minimal preceding question/options text needed only to understand a short
   * follow-up such as "the second one". It is context, never a requirement.
   */
  context?: string
  /** Turn in which the requirement was stated. */
  turn?: number
  /** Session event seq where the requirement was stated. */
  seq?: number
  source?: RequirementSource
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

/**
 * The exact pending operation a main Agent asks FortisLoop to review before
 * executing it. This is untrusted review input, never a user requirement or
 * evidence that anything has been executed.
 */
export interface PendingAction {
  action: string
  target: string
  candidate: string
}

/** Freeform, untrusted proposal supplied to the active verification tool. */
export interface PendingActionProposal {
  description: string
}

/** Bounded actual tool observation; its relevance and effects require verification. */
export interface OperationObservation {
  seq: number
  callId: string
  tool: string
  input: string
  output: string
  /** Tool settlement, not proof that an intended external effect occurred. */
  ok: boolean
  truncated?: boolean
}

/** Read-only candidate state observed by the host, not evidence of execution. */
export interface CandidateObservation {
  source: string
  content: string
  reliable: boolean
  /** Host-derived stable identity, excluding observed operation effects. */
  stableIdentity?: string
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
   * Committed public main-Agent text in order, including text accompanying
   * tool calls, revisions and post-review follow-ups. It may include progress
   * narration or unverified self-claims, but not reasoning, tool blocks,
   * results or plugin feedback. The verifier identifies the deliverable.
   */
  deliverable?: string
  /** Pending clarification questions previously put to the user, if any. */
  priorClarifications?: readonly Clarification[]
  /** Actual file contents for task-scoped change tools, bounded and redacted. */
  artifacts?: readonly FileArtifact[]
  /** Complete review scope computed for the unified builder. Optional for legacy fixtures. */
  scope?: ReviewScope
  /** Freshness/reuse fingerprint computed for the unified builder. */
  fingerprint?: EvidenceFingerprint
  /** Inferred irreversible-operation state, present when the task requires one. */
  irreversible?: IrreversibleState
  /** Final observed workspace changes, path-keyed and bounded. */
  workspaceChanges?: readonly EvidenceFileChange[]
  /** Unresolved findings from the preceding review; data, never new requirements. */
  previousFindings?: readonly PriorFinding[]
  /** Set when bounds shortened or dropped input material that a PASS must not silently ignore. */
  truncated?: EvidenceTruncation
  /**
   * Present only for a pre-execution action authorization gate. It is data the
   * main Agent proposes to execute, not one of the requirements or evidence.
   * Legacy structured input or the current freeform proposal.
   */
  pendingAction?: PendingAction | PendingActionProposal
  pendingActionTruncated?: true
  operationObservations?: readonly OperationObservation[]
  /** Potentially consequential task history was omitted or cannot be represented faithfully. */
  operationHistoryIncomplete?: true
  candidateObservation?: CandidateObservation
  postActionBaseline?: import('./post-action.js').PostActionBaseline
  priorOperations?: readonly {
    proposal: PendingActionProposal
    operationKey: string
    requirementRevision: string
    workspace?: string
    boundStableCandidateId?: string
    candidate?: CandidateObservation
    observations: readonly OperationObservation[]
  }[]
  /** Internal verifier retry instruction, not a requirement. */
  stageCorrection?: true
}

/** Unified input for both the passive entry point and the verify_task tool. */
export interface VerificationSnapshotInput {
  events: readonly EventLike[]
  turn: number
  boundarySeq?: number | undefined
  finalOutcomes?: ReadonlyMap<string, FinalToolOutcome> | undefined
  /** Session identity for cache isolation. */
  sessionId?: string | undefined
  /** Canonical project root (session cwd) for cache isolation. */
  projectRoot?: string | undefined
  /** Actual workspace observation from the adapter; absence is treated as unreliable. */
  workspace?: WorkspaceState | undefined
  /** Prior PASS whose unchanged scope may be reused. */
  previousPass?: EvidencePassBaseline | undefined
  /** Requirement ids carrying unresolved findings from the preceding review. */
  unresolved?: readonly string[] | undefined
  /** Structured unresolved findings carried forward from the preceding review. */
  previousFindings?: readonly PriorFinding[] | undefined
  /** Deprecated input alias accepted for compatibility; normalized into previousFindings. */
  unresolvedFindings?: readonly PriorFinding[] | undefined
  readArtifact?: ArtifactReader | undefined
  forceContinuation?: boolean | undefined
  continuationTurns?: readonly number[] | undefined
  /** Disable incremental reuse and recompute a full scope. */
  forceFull?: boolean | undefined
  /** Completion explicitly requests a full completion review. */
  trigger?: ReviewTrigger | undefined
  pendingAction?: PendingActionProposal | undefined
  candidateObservation?: CandidateObservation | undefined
  /** Effective verifier identity; changes invalidate a prior PASS without touching task state. */
  verifierKey?: string | undefined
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
  | ({
      kind: 'verdict'
      verdict: VerificationResult
      stageInconsistency?: { kind: 'pending-action-deferral'; requirementId: string; operationKey: string }
      stageAssessment?: {
        kind: 'pre-action-ready'
        operationKey: string
        observationSeqs: number[]
        /** Verifier assertion, not independent proof that unobserved inputs are unchanged. */
        boundStableCandidateId?: string
      }
      postActionCorrespondence?: import('./post-action.js').PostActionCorrespondence
    } & ReviewOutcomeBase)
  | ({ kind: 'error'; code: ReviewErrorCode } & ReviewOutcomeBase)
  | ({ kind: 'cancelled' } & ReviewOutcomeBase)

/** Kept as a convenient name for existing core call sites. */
export type VerifyResult = ReviewOutcome

/** Which entry point published a status row. Missing means the passive completion check. */
export type ReviewTrigger = 'completion' | 'action'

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
  /** Explicit only for the managed action-review entry point. */
  trigger?: ReviewTrigger
  /** Calling tool call id, explicit only for the managed action-review entry point. */
  callId?: string
}

export interface LogEntry {
  event: 'status'
  sessionId: string
  turn: number
  state: ReviewPhase
  code?: ReviewErrorCode
  detail?: string
  trigger?: ReviewTrigger
  callId?: string
}
