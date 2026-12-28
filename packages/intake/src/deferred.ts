import { toCsv } from "./csv.js";
import type { IntakeTarget } from "./target.js";
import type { IntakeRowStatus, RawRow, RowValues } from "./types.js";
import { isModelWritten, withoutRowNumbers } from "./words.js";

/**
 * The two pure halves of "what waits, and what goes in": the fix list a
 * person downloads, and the rows a commit may hand the writer. The engine
 * calls both, so a recorded walkthrough built from the same functions writes
 * the same file byte for byte.
 */

/** A waiting row, as the fix list reads it. */
export interface DeferredRow {
  readonly line: number;
  readonly raw: RawRow;
  readonly issueSignatures: readonly string[];
  /** The lines holding it back (`commitTogether`), when it has nothing wrong of its own. */
  readonly heldBy?: readonly number[];
}

/** An open issue group, as the fix list reads it. */
export interface DeferredIssue {
  readonly signature: string;
  readonly message: string;
  readonly guidance: string;
  /**
   * The group's suggestion. A model's own "cannot fix" words come without the
   * row numbers it cited; with `source` "human" or "code", or a downgrade's
   * `reason` (its words are the checker's guidance), they are kept as written.
   */
  readonly proposal?: { readonly kind: string; readonly sourceFixInstructions?: string; readonly source?: string; readonly reason?: string } | null;
}

/** What the fix list says to do about one group. */
function howToFix(issue: DeferredIssue): string {
  const p = issue.proposal;
  if (!p || p.kind !== "cannot_fix" || !p.sourceFixInstructions) return issue.guidance;
  return isModelWritten(p) ? withoutRowNumbers(p.sourceFixInstructions) : p.sourceFixInstructions;
}

function linesText(lines: readonly number[]): string {
  return lines.length === 1 ? `line ${lines[0]}` : `lines ${lines.join(", ")}`;
}

/** The words on a held row: nothing of its own to fix, and the lines it waits for. */
export function heldGuidance(heldBy: readonly number[], noun: string): string {
  return `Nothing to fix on this row; it waits for ${linesText(heldBy)} of the same ${noun}.`;
}

/**
 * Every waiting row as it was uploaded, plus `_row` (its line), `_issues`
 * (what's wrong, in words) and `_how_to_fix` (the deterministic guidance, or
 * a "cannot fix" answer's own instructions, a model's without the row
 * numbers it cited). `issues` are the groups not yet
 * resolved; a signature naming none of them is skipped. `noun` names a held
 * row's group ("product"); default the target's.
 */
export function buildDeferredCsv(
  headers: readonly string[],
  rows: readonly DeferredRow[],
  issues: readonly DeferredIssue[],
  options: { readonly noun?: string } = {},
): string {
  const bySignature = new Map(issues.map((i) => [i.signature, i] as const));
  const noun = options.noun ?? "group";
  const out: (string | number | null)[][] = [[...headers, "_row", "_issues", "_how_to_fix"]];
  for (const r of rows) {
    const rowIssues = r.issueSignatures.map((s) => bySignature.get(s)).filter((i): i is DeferredIssue => i !== undefined);
    const problems = [...new Set(rowIssues.map((g) => g.message))];
    const fixes = [
      ...(r.heldBy && r.heldBy.length > 0 ? [heldGuidance(r.heldBy, noun)] : []),
      ...new Set(rowIssues.map(howToFix)),
    ];
    out.push([...headers.map((h) => r.raw[h] ?? ""), r.line, problems.join(" | "), fixes.join(" | ")]);
  }
  return toCsv(out);
}

/** A row as a commit weighs it. */
export interface CommitCandidate {
  readonly id: string;
  readonly status: IntakeRowStatus;
  readonly values: RowValues | null;
}

/**
 * The rows a commit hands the writer. Ready rows ("ok" or "fixed"), narrowed
 * to `only` when given. With `commitTogether`, whole groups only: `only` is
 * widened to every ready row of a group it touches, and a group with any
 * member still waiting ("issue" or "deferred") is left out entirely. Rows
 * already committed or excluded neither hold a group nor go again. A row
 * with no group value stands alone. Pure.
 */
export function selectCommitRows<R extends CommitCandidate>(target: Pick<IntakeTarget, "commitTogether">, rows: readonly R[], only?: ReadonlySet<string>): R[] {
  const ready = (r: R) => r.status === "ok" || r.status === "fixed";
  const together = target.commitTogether?.field;
  if (!together) return rows.filter((r) => ready(r) && (!only || only.has(r.id)));
  const groupOf = (r: R): string => {
    const value = r.values?.[together];
    return value === null || value === undefined ? "" : String(value).replace(/\s+/g, " ").trim();
  };
  const waiting = new Set<string>();
  const touched = new Set<string>();
  for (const r of rows) {
    const group = groupOf(r);
    if (group === "") continue;
    if (r.status === "issue" || r.status === "deferred") waiting.add(group);
    if (ready(r) && (!only || only.has(r.id))) touched.add(group);
  }
  return rows.filter((r) => {
    if (!ready(r)) return false;
    const group = groupOf(r);
    if (group === "") return !only || only.has(r.id);
    return touched.has(group) && !waiting.has(group);
  });
}
