import { checkTable, type CheckResult, type CheckTableInput } from "./check.js";
import type { EscalationIssue } from "./ai.js";
import type { AcceptedFix, Proposal } from "./proposals.js";

/**
 * RE-VERIFY, as one pure function: the server's re-check, a recorded
 * walkthrough's and (later) a screen's are this same code.
 *
 * The fix is applied in a sandbox: every row of the upload (so a batch
 * check sees whole groups), every fix already accepted, and this one. Then
 * the same checks run again. It passes only when the group's own problem is
 * gone AND no blocking problem appears that wasn't there before (a new
 * problem, or an old one on a new row). Nothing is written; the only I/O is
 * the host's `resolveRef`, through the shared cache.
 *
 * A `leave_out` is tried the same way: the group's rows are left out of the
 * sandbox (as `excludeRows` would), so a batch check that needs one of them
 * (a group that must go in whole) says so before anyone accepts it.
 */

export interface VerifyFixInput {
  /** The upload as the checks see it, without the fixes. */
  readonly check: Omit<CheckTableInput, "fixes">;
  /** Fixes already accepted on this upload. */
  readonly fixes: readonly AcceptedFix[];
  /** The group the fix is for (its rows: what a leave_out leaves out). */
  readonly issue: Pick<EscalationIssue, "signature"> & { readonly rowIndexes?: readonly number[] };
  readonly proposal: Proposal;
  readonly source: "ai" | "human";
  /**
   * The check with the accepted fixes only, when the caller already has it:
   * one upload's proposals share one "before", so N proposals cost N + 1
   * checks, not 2N.
   */
  readonly before?: CheckResult | Promise<CheckResult>;
}

export type VerifyFixResult =
  | { readonly ok: true; readonly fix: AcceptedFix; readonly after: CheckResult }
  | { readonly ok: false; readonly reason: string };

/** Each blocking problem, per row it covers ("signature␟row"), or by signature alone for a whole-file one. */
export function blockingPlaces(result: CheckResult): Set<string> {
  const places = new Set<string>();
  for (const issue of result.issues) {
    if (issue.severity === "warning") continue;
    if (issue.rowIndexes.length === 0) places.add(issue.signature);
    for (const row of issue.rowIndexes) places.add(`${issue.signature}\u001f${row}`);
  }
  return places;
}

/** The fix as the checks would apply it on every later run. */
export function acceptedFixFor(proposal: Proposal, signature: string, source: "ai" | "human"): AcceptedFix {
  return {
    proposal,
    signature,
    source,
    ...(proposal.kind === "transform" && proposal.rows ? { rows: proposal.rows } : {}),
  };
}

export async function verifyFix(input: VerifyFixInput): Promise<VerifyFixResult> {
  let fix = acceptedFixFor(input.proposal, input.issue.signature, input.source);
  let rows = input.check.rows;
  if (input.proposal.kind === "leave_out") {
    const out = new Set(input.issue.rowIndexes ?? []);
    const leaving = rows.filter((r) => out.has(r.rowIndex) && r.status !== "committed" && r.status !== "excluded").map((r) => r.rowIndex);
    if (leaving.length === 0) return { ok: false, reason: "There are no rows of this problem left to leave out." };
    fix = { ...fix, rows: leaving };
    const gone = new Set(leaving);
    rows = rows.map((r) => (gone.has(r.rowIndex) ? { ...r, status: "excluded" as const } : r));
  }
  const before = await (input.before ?? checkTable({ ...input.check, fixes: input.fixes }));
  const after = await checkTable({ ...input.check, rows, fixes: [...input.fixes, fix] });
  const still = after.issues.find((i) => i.signature === input.issue.signature);
  if (still) return { ok: false, reason: `With that fix the problem is still there: ${still.message}` };
  const had = blockingPlaces(before);
  const fresh = after.issues.find(
    (i) =>
      i.severity !== "warning" &&
      (i.rowIndexes.length === 0 ? !had.has(i.signature) : i.rowIndexes.some((row) => !had.has(`${i.signature}\u001f${row}`))),
  );
  if (fresh) return { ok: false, reason: `With that fix the rows still don't pass: ${fresh.message}` };
  return { ok: true, fix, after };
}
