/**
 * @adminigloo/intake: upload is not import.
 *
 *   .        the engine (createIntake), its handler (createIntakeHandlers), the
 *            pure pieces it is built from (CSV, the matching ladder, the
 *            transforms, the checks), the AI seam, the structured errors, the
 *            route table and the permission keys
 *   ./pure   only the pure pieces (no drizzle, no engine), for a build script
 *            or a browser that checks a file the way the server does
 *   ./schema the drizzle pgTables, for an app's drizzle config to glob
 *
 * A file lands in a holding cell and is checked by code. Only the issue
 * groups code couldn't settle go to an AI the host plugs in (and only when
 * the host says this company may); the AI picks from a closed list, and every
 * pick is re-checked by the same code before anyone can apply it. Good rows
 * are imported; the rest wait, with plain words on how to fix them.
 */

// Targets: what a file can be imported into.
export { defineIntakeTarget, formatMinor } from "./target.js";
export type {
  BatchFailure,
  BatchInvariant,
  EnumValue,
  IntakeCommitContext,
  IntakeField,
  IntakeInvariant,
  IntakeTarget,
  IntakeTargetDefinition,
  InvariantRow,
  ReadyRow,
  RowInvariant,
} from "./target.js";

// Reading a file.
export { cleanHeaders, csvCell, detectHeaderRow, parseCsv, parseRows, readCsvRecords, sniffDelimiter, toCsv, unguardCsvCell } from "./csv.js";
export type { CsvDelimiter, ParsedTable } from "./csv.js";

// The deterministic ladder (pure, no I/O).
export {
  editDistance,
  FUZZY_MARGIN,
  FUZZY_THRESHOLD,
  isNearSpelling,
  jaroWinkler,
  matchKey,
  nearSpellingEdits,
  normalize,
  resolveLadder,
  similarity,
  valueShape,
} from "./ladder.js";
export type { LadderCandidate, LadderOptions, LadderResult } from "./ladder.js";

// The built-in transforms (the AI may only choose one; code runs it).
export {
  applyTransform,
  applyTransforms,
  isTransformName,
  isoDate,
  parseBoolean,
  parseDateWithFormat,
  parseMoney,
  TRANSFORM_DESCRIPTIONS,
  TRANSFORM_NAMES,
  TRANSFORMS_FOR_TYPE,
  validateTransformStep,
} from "./transforms.js";
export type { CellValue, TransformFailureCode, TransformName, TransformResult, TransformStep } from "./transforms.js";

// The checks, as one pure pass (the server's, and a screen's preview).
export { checkTable, coerceValue, describeProposal, INTAKE_COLUMNS, mapColumns } from "./check.js";
export type { CheckTableInput, CheckResult, CheckRow, CheckedRow, Cleanup, ColumnMatch, IssueContext, IssueDraft, LearnedRule, RefCache } from "./check.js";

// The re-check, the fix list and the commit's rows, pure (the engine's and a walkthrough's are the same code).
export { acceptedFixFor, blockingPlaces, verifyFix } from "./verify.js";
export type { VerifyFixInput, VerifyFixResult } from "./verify.js";
export { buildDeferredCsv, heldGuidance, selectCommitRows } from "./deferred.js";
export type { CommitCandidate, DeferredIssue, DeferredRow } from "./deferred.js";
export { contentHash, issueSignature } from "./signature.js";

// Proposals: the closed list of fixes.
export { ADVISORY_KINDS, isAdvisory, meetsConfidence, parseProposal, PROPOSAL_CONFIDENCES, PROPOSAL_KINDS, proposalSchema, readConfidence } from "./proposals.js";
export type { AcceptedFix, Proposal, ProposalConfidence, ProposalKind, StoredProposal } from "./proposals.js";

// The AI seam (no SDK, no client, no key).
export {
  aiCostMicros,
  allowListFor,
  buildEscalationPrompt,
  checkAgainstAllowList,
  escalationCandidates,
  escalationSamples,
  HOW_TO_CHOOSE_RULE,
  INTAKE_AI_DEFAULTS,
  INTAKE_SYSTEM_PROMPT,
  PROMPT_LIMITS,
  readModelJson,
} from "./ai.js";
export type {
  AiCallOutcome,
  AllowList,
  CandidateIssue,
  EscalationIssue,
  EscalationPromptOptions,
  EscalationSample,
  IntakeAiCallUsage,
  IntakeAiOptions,
  IntakeAiProvider,
  IntakeAiUsage,
  IntakeTokenRate,
} from "./ai.js";
// Words a person reads: a close spelling's explanation, and AI words without row numbers.
export { CLOSE_SPELLING_WORDS, isModelWritten, withoutRowNumbers } from "./words.js";
export type { CloseSpellingKind } from "./words.js";
// Pacing for the AI step: a fixed number of calls at once, each with a deadline.
export { DeadlineError, settleWithLimit, withDeadline } from "./pool.js";

// The engine.
export { createIntake } from "./engine.js";
export type {
  CommitResult,
  CorrectionsResult,
  CreateIntakeOptions,
  EscalationResult,
  Intake,
  IntakeWords,
  IssueGroup,
  ReviewResult,
  RowView,
  RuleView,
  UploadDetail,
  UploadInput,
  UploadSummary,
} from "./engine.js";
export { canTransition, REVIEWABLE_STATUSES, transitionUpload, UPLOAD_TRANSITIONS } from "./status.js";
export type { TransitionInput } from "./status.js";

// Structured errors.
export { INTAKE_ERROR_STATUS, INTAKE_ERROR_TYPES, IntakeError, parseIntakeError } from "./errors.js";
export type { BlockingIssueSummary, IntakeErrorPayload, IntakeErrorType } from "./errors.js";

// HTTP: the handler, the route table, the permission keys.
export { createIntakeHandlers, isCrossSiteRequest, matchIntakeRoute } from "./handlers.js";
export type { CreateIntakeHandlersOptions, IntakeAuthorizeResult, IntakeHandlerAiOptions, IntakeHandlers } from "./handlers.js";
export { INTAKE_ADMIN_ROUTE_PERMISSIONS, INTAKE_ADMIN_ROUTES, INTAKE_PROBE_CSV } from "./routes.js";
export type { IntakeAdminRouteKind, IntakeRoute } from "./routes.js";
export { intakePermissions } from "./permissions.js";
export type { IntakePermission, IntakePermissionDefinition } from "./permissions.js";

// Shared types.
export { FIELD_TYPES, ISSUE_KINDS, ISSUE_STATUSES, ROW_STATUSES, UPLOAD_STATUSES } from "./types.js";
export type {
  FieldType,
  IntakeContext,
  IntakeCounts,
  IntakeDb,
  IntakeRowStatus,
  IssueKind,
  IssueScope,
  IssueSeverity,
  IssueStatus,
  RawRow,
  RefCandidate,
  ResolutionMethod,
  RowValues,
  UploadStatus,
} from "./types.js";

// The tables (also at "@adminigloo/intake/schema").
export { intakeColumnMaps, intakeEvents, intakeIssues, intakeRows, intakeRules, intakeUploads } from "./schema.js";
export type { IntakeColumnMapRow, IntakeEventRow, IntakeIssueRow, IntakeRowRow, IntakeRuleRow, IntakeUploadRow } from "./schema.js";

// Delete a company: every row of one company, children first.
export { forgetTenant } from "./forget.js";
