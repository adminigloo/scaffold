/**
 * @adminigloo/intake/pure: the checks without the engine.
 *
 * Everything here is a pure function of its input: no drizzle, no database,
 * no provider and no clock. A build script that records a walkthrough, or a
 * browser that previews a file, runs the same checks, closed lists, prompts,
 * re-check and fix list as the server, so what it shows is what the server
 * would do. The only I/O is a target's own `resolveRef`, when it has one.
 *
 * A test (src/__tests__/pure.test.ts) reads this entry's module graph and
 * fails if anything here imports drizzle or the engine.
 */

// Targets, described as data.
export { defineIntakeTarget, formatMinor } from "./target.js";
export type {
  BatchFailure,
  BatchInvariant,
  EnumValue,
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

// The ladder and the transforms.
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

// The checks, the re-check, the fix list and the commit's rows.
export { checkTable, coerceValue, describeProposal, INTAKE_COLUMNS, mapColumns } from "./check.js";
export type { CheckTableInput, CheckResult, CheckRow, CheckedRow, Cleanup, ColumnMatch, IssueContext, IssueDraft, LearnedRule, RefCache } from "./check.js";
export { contentHash, issueSignature } from "./signature.js";
export { acceptedFixFor, blockingPlaces, verifyFix } from "./verify.js";
export type { VerifyFixInput, VerifyFixResult } from "./verify.js";
export { buildDeferredCsv, heldGuidance, selectCommitRows } from "./deferred.js";
export type { CommitCandidate, DeferredIssue, DeferredRow } from "./deferred.js";

// Proposals and the pure half of the AI seam (what is asked, and how an answer is read).
export { ADVISORY_KINDS, isAdvisory, meetsConfidence, parseProposal, PROPOSAL_CONFIDENCES, PROPOSAL_KINDS, proposalSchema, readConfidence } from "./proposals.js";
export type { AcceptedFix, Proposal, ProposalConfidence, ProposalKind, StoredProposal } from "./proposals.js";
export {
  allowListFor,
  buildEscalationPrompt,
  checkAgainstAllowList,
  escalationCandidates,
  escalationSamples,
  HOW_TO_CHOOSE_RULE,
  INTAKE_SYSTEM_PROMPT,
  PROMPT_LIMITS,
  readModelJson,
} from "./ai.js";
export type { AllowList, CandidateIssue, EscalationIssue, EscalationPromptOptions, EscalationSample } from "./ai.js";
export { CLOSE_SPELLING_WORDS, isModelWritten, withoutRowNumbers } from "./words.js";
export type { CloseSpellingKind } from "./words.js";

export { FIELD_TYPES, ISSUE_KINDS } from "./types.js";
export type { FieldType, IntakeContext, IssueKind, IssueScope, IssueSeverity, RawRow, RefCandidate, ResolutionMethod, RowValues } from "./types.js";
