import { z } from "zod";
import { FIELD_TYPES, type FieldType } from "./types.js";
import type { TransformName } from "./transforms.js";

/**
 * WHAT A FIX CAN BE: a closed list. The AI (or a person) picks one of these
 * and fills in its blanks; code does the work.
 *
 *   remap_column    this column is that field
 *   map_value       this raw value means that choice (an enum value or a ref id)
 *   transform       run one of the built-in transforms on this field
 *   new_enum_value  ADVISORY: add a new choice (a person adds it in the app)
 *   new_field       ADVISORY: keep this column as a new field
 *   leave_out       these rows aren't going ahead (cancelled, lost): leave them
 *                   out. Offered only on a field with `offerLeaveOut`, and
 *                   like every fix, done only once a person accepts it
 *   cannot_fix      the data itself is wrong; here is how to fix it at the source
 *
 * Any of them may carry the model's `confidence` ("high", "medium" or "low"):
 * kept on the suggestion for a screen, and weighed against the host's
 * `minConfidence` floor when one is set.
 *
 * Advisory proposals are never applied by code: creating a choice or a field
 * changes the app's own data, so a person decides. Everything else is
 * re-checked by the same validators before anyone may apply it.
 */
export type Proposal =
  | { readonly kind: "remap_column"; readonly column: string; readonly field: string; readonly explanation?: string; readonly confidence?: ProposalConfidence }
  | {
      readonly kind: "map_value";
      readonly field: string;
      readonly raw: string;
      /** For an enum field: the choice's value. */
      readonly value?: string;
      /** For a ref field: the candidate's id. */
      readonly refId?: string;
      readonly explanation?: string;
      readonly confidence?: ProposalConfidence;
    }
  | {
      readonly kind: "transform";
      readonly field: string;
      readonly transform: TransformName;
      readonly params?: Readonly<Record<string, unknown>>;
      /** For an invariant: the rows (row indexes) to apply it to, from the issue's own rows. */
      readonly rows?: readonly number[];
      readonly explanation?: string;
      readonly confidence?: ProposalConfidence;
    }
  | {
      readonly kind: "new_enum_value";
      readonly field: string;
      readonly value: string;
      readonly label?: string;
      readonly explanation?: string;
      readonly confidence?: ProposalConfidence;
    }
  | {
      readonly kind: "new_field";
      readonly column: string;
      readonly suggestedKey: string;
      readonly type: FieldType;
      readonly explanation?: string;
      readonly confidence?: ProposalConfidence;
    }
  | {
      /** The rows whose value for `field` is `raw` aren't going ahead: leave them out (0.3). */
      readonly kind: "leave_out";
      readonly field: string;
      readonly raw: string;
      readonly explanation?: string;
      readonly confidence?: ProposalConfidence;
    }
  | { readonly kind: "cannot_fix"; readonly sourceFixInstructions: string; readonly explanation?: string; readonly confidence?: ProposalConfidence };

export type ProposalKind = Proposal["kind"];
export const PROPOSAL_KINDS: readonly ProposalKind[] = ["remap_column", "map_value", "transform", "new_enum_value", "new_field", "leave_out", "cannot_fix"];

/** How sure the model said it was of a suggestion. */
export type ProposalConfidence = "high" | "medium" | "low";
export const PROPOSAL_CONFIDENCES: readonly ProposalConfidence[] = ["high", "medium", "low"];

/**
 * Whether a suggestion clears a host's floor. A suggestion with no
 * confidence counts as "low": with a floor of "medium" or "high" set, the
 * model has to say how sure it is.
 */
export function meetsConfidence(confidence: ProposalConfidence | undefined, floor: ProposalConfidence): boolean {
  const rank = (c: ProposalConfidence) => (c === "high" ? 2 : c === "medium" ? 1 : 0);
  return rank(confidence ?? "low") >= rank(floor);
}
export const ADVISORY_KINDS: readonly ProposalKind[] = ["new_enum_value", "new_field"];

export function isAdvisory(proposal: Pick<Proposal, "kind">): boolean {
  return ADVISORY_KINDS.includes(proposal.kind);
}

/**
 * A proposal as it is kept on an issue group: who made it, whether it may be
 * applied, and (for one that was downgraded) what it was and why it failed.
 */
export type StoredProposal = Proposal & {
  /** "code" is a close spelling the ladder found on a `fuzzy: "suggest"` field or column: a person says yes or no. */
  readonly source: "ai" | "human" | "code";
  /** True only for a non-advisory proposal that passed the re-check. */
  readonly applyable: boolean;
  readonly advisory: boolean;
  /** Why a proposal was downgraded to cannot_fix (the validator's words). */
  readonly reason?: string;
  readonly downgradedFrom?: Proposal;
  /** The model that answered, when the AI did. */
  readonly model?: string;
};

/** A fix someone accepted, as the checks apply it on every later run. */
export interface AcceptedFix {
  readonly proposal: Proposal;
  /** The issue group it was accepted on: an invalid_type transform applies to cells with this signature. */
  readonly signature: string;
  readonly source: "ai" | "human";
  /** For an invariant fix: the rows it applies to. For a leave_out: the rows it left out. */
  readonly rows?: readonly number[];
}

const explanation = z.string().max(2000).optional();
/** Read leniently by `parseProposal` ("High", " low "); a word it doesn't know is dropped, never a reason to refuse the answer. */
const confidence = z.unknown().optional();
const text = (max: number) => z.string().min(1).max(max);

/**
 * The shape a model's answer must have (zod 3.25+ and 4 alike). Anything else
 * — prose, a missing blank, a kind not on the list — is not a proposal.
 */
export const proposalSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("remap_column"), column: text(500), field: text(200), explanation, confidence }),
  z.object({
    kind: z.literal("map_value"),
    field: text(200),
    raw: z.string().max(2000),
    value: z.string().max(500).optional(),
    refId: z.string().max(500).optional(),
    explanation,
    confidence,
  }),
  z.object({
    kind: z.literal("transform"),
    field: text(200),
    transform: text(60),
    params: z.record(z.string(), z.unknown()).optional(),
    rows: z.array(z.number().int().nonnegative()).max(10_000).optional(),
    explanation,
    confidence,
  }),
  z.object({ kind: z.literal("new_enum_value"), field: text(200), value: text(200), label: z.string().max(200).optional(), explanation, confidence }),
  z.object({
    kind: z.literal("new_field"),
    column: text(500),
    suggestedKey: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
    type: z.enum(FIELD_TYPES),
    explanation,
    confidence,
  }),
  z.object({ kind: z.literal("leave_out"), field: text(200), raw: z.string().max(2000), explanation, confidence }),
  z.object({ kind: z.literal("cannot_fix"), sourceFixInstructions: text(2000), explanation, confidence }),
]);

/** "High", " low " as the word it is; anything else as nothing. */
export function readConfidence(value: unknown): ProposalConfidence | undefined {
  if (typeof value !== "string") return undefined;
  const word = value.trim().toLowerCase();
  return (PROPOSAL_CONFIDENCES as readonly string[]).includes(word) ? (word as ProposalConfidence) : undefined;
}

/** A proposal, or null when `input` isn't one (the reason is not needed: the caller downgrades). */
export function parseProposal(input: unknown): Proposal | null {
  const candidate = Array.isArray(input) ? input[0] : input;
  const parsed = proposalSchema.safeParse(candidate);
  if (!parsed.success) return null;
  const { confidence: said, ...rest } = parsed.data as Record<string, unknown>;
  const confidence = readConfidence(said);
  return (confidence ? { ...rest, confidence } : rest) as unknown as Proposal;
}
