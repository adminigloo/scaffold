import { eq, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { intakeColumnMaps, intakeEvents, intakeIssues, intakeRows, intakeRules, intakeUploads } from "./schema.js";

/**
 * FORGET ONE COMPANY (create-app's "delete a company"): every upload the
 * company made — its rows, column maps, issue groups and events (the AI
 * metering included) — and the rules it learned. Children first, each
 * statement filtered by the company's id. Run it on the deletion's
 * transaction. The host's own imported records are the host's to delete.
 *
 * Returns how many rows went from each table. Refuses an empty id and the
 * site's own ("*"): those are never one company's.
 */
export async function forgetTenant(db: PgDatabase<any, any, any>, tenantId: string): Promise<Readonly<Record<string, number>>> {
  if (typeof tenantId !== "string" || tenantId.trim() === "" || tenantId === "*") {
    throw new Error("forgetTenant needs one company's id; the site's own rows (\"*\") are never forgotten.");
  }
  const one = { one: sql<number>`1` };
  const counts: Record<string, number> = {};
  counts["intake_event"] = (await db.delete(intakeEvents).where(eq(intakeEvents.tenantId, tenantId)).returning(one)).length;
  counts["intake_issue"] = (await db.delete(intakeIssues).where(eq(intakeIssues.tenantId, tenantId)).returning(one)).length;
  counts["intake_column_map"] = (await db.delete(intakeColumnMaps).where(eq(intakeColumnMaps.tenantId, tenantId)).returning(one)).length;
  counts["intake_row"] = (await db.delete(intakeRows).where(eq(intakeRows.tenantId, tenantId)).returning(one)).length;
  counts["intake_rule"] = (await db.delete(intakeRules).where(eq(intakeRules.tenantId, tenantId)).returning(one)).length;
  counts["intake_upload"] = (await db.delete(intakeUploads).where(eq(intakeUploads.tenantId, tenantId)).returning(one)).length;
  return counts;
}
