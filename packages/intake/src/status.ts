import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { IntakeError } from "./errors.js";
import { intakeUploads, type IntakeUploadRow } from "./schema.js";
import type { IntakeCounts, IntakeDb, UploadStatus } from "./types.js";

/**
 * AN UPLOAD'S LIFE, as data: which status may follow which. `transitionUpload`
 * is the only code that writes `intake_upload.status`, and it refuses any move
 * not listed here (a programming error) before it touches the database.
 *
 *   uploaded → parsed → checking → needs_review | ready
 *   needs_review | ready | partially_committed → checking   (a decision, a correction, the AI)
 *   needs_review | ready | partially_committed → committing (a commit claims it)
 *   committing → committed | partially_committed            (done; or rows left deferred)
 *   committing → needs_review | ready | partially_committed (a commit that was refused or failed lets go)
 *   checking → needs_review | ready | partially_committed   (a check that failed lets go)
 *   uploaded | parsed | checking → failed                   (the file couldn't be read)
 *
 * A claim ("checking", "committing") whose process died is let go by the
 * engine once it's older than `claimTimeoutMs`, through the same moves
 * (checking | committing → needs_review | partially_committed), with
 * `staleBefore` so only a claim that is still that old is taken.
 */
export const UPLOAD_TRANSITIONS: Readonly<Record<UploadStatus, readonly UploadStatus[]>> = {
  uploaded: ["parsed", "failed"],
  parsed: ["checking", "failed"],
  checking: ["needs_review", "ready", "partially_committed", "failed"],
  needs_review: ["checking", "committing"],
  ready: ["checking", "committing"],
  partially_committed: ["checking", "committing"],
  committing: ["committed", "partially_committed", "needs_review", "ready"],
  committed: [],
  failed: [],
};

/** The statuses a person can still work on: decide, correct, ask the AI, commit. */
export const REVIEWABLE_STATUSES: readonly UploadStatus[] = ["needs_review", "ready", "partially_committed"];

export function canTransition(from: UploadStatus, to: UploadStatus): boolean {
  return UPLOAD_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface TransitionInput {
  readonly tenantId: string;
  readonly uploadId: string;
  /** The statuses the upload may be in for this move; any other is a STATUS_CONFLICT. */
  readonly from: readonly UploadStatus[];
  readonly to: UploadStatus;
  readonly patch?: {
    readonly counts?: IntakeCounts;
    readonly headers?: string[];
    readonly error?: string | null;
    readonly committedAt?: Date;
  };
  readonly now?: Date;
  /** Move only when the upload hasn't changed since this moment (taking over a claim whose process died). */
  readonly staleBefore?: Date;
}

/**
 * Move one upload from one status to the next, ATOMICALLY: a single
 * `UPDATE … WHERE id = ? AND tenant_id = ? AND status IN (…) RETURNING`.
 * Two requests racing for the same upload (two commits, a commit and a
 * correction) — exactly one wins; the other gets STATUS_CONFLICT naming the
 * status it found. An upload that isn't the tenant's is NOT_FOUND.
 */
export async function transitionUpload(db: IntakeDb, input: TransitionInput): Promise<IntakeUploadRow> {
  for (const from of input.from) {
    if (!canTransition(from, input.to)) throw new Error(`transitionUpload: ${from} → ${input.to} isn't a move an upload makes`);
  }
  const patch = input.patch ?? {};
  const [row] = await db
    .update(intakeUploads)
    .set({
      status: input.to,
      updatedAt: input.now ?? sql`now()`,
      ...(patch.counts ? { counts: patch.counts } : {}),
      ...(patch.headers ? { headers: patch.headers } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      ...(patch.committedAt ? { committedAt: patch.committedAt } : {}),
    })
    .where(
      and(
        eq(intakeUploads.id, input.uploadId),
        eq(intakeUploads.tenantId, input.tenantId),
        inArray(intakeUploads.status, [...input.from]),
        ...(input.staleBefore ? [lt(intakeUploads.updatedAt, input.staleBefore)] : []),
      ),
    )
    .returning();
  if (row) return row as IntakeUploadRow;
  const [current] = await db
    .select({ status: intakeUploads.status })
    .from(intakeUploads)
    .where(and(eq(intakeUploads.id, input.uploadId), eq(intakeUploads.tenantId, input.tenantId)));
  if (!current) throw new IntakeError("NOT_FOUND", "That upload isn't here.", { uploadId: input.uploadId });
  throw new IntakeError("STATUS_CONFLICT", statusConflictMessage(current.status as UploadStatus), {
    uploadId: input.uploadId,
    status: current.status,
    expected: [...input.from],
  });
}

function statusConflictMessage(status: UploadStatus): string {
  switch (status) {
    case "committing":
      return "This upload is being imported right now. Wait for that to finish, then look again.";
    case "checking":
      return "This upload is being checked right now. Wait a moment, then try again.";
    case "committed":
      return "This upload has already been imported in full.";
    case "failed":
      return "This file couldn't be read, so there's nothing to do with it. Upload it again.";
    default:
      return `This upload is ${status.replace(/_/g, " ")}, so that can't be done now. Refresh and try again.`;
  }
}
