import { eq, getTableName, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { reviewsTables, type ReviewsTables } from "./schema.js";

/**
 * FORGET ONE COMPANY (create-app's "delete a company"): every review it
 * left. One statement, filtered by the company's id. Run it on the
 * deletion's transaction. `tables`: the set the project defined
 * (`defineReviewsTables`), default the plain `reviews` name.
 *
 * Returns how many rows went. Refuses an empty id and the site's own ("*"):
 * those are never one company's.
 */
export async function forgetTenant(
  db: PgDatabase<any, any, any>,
  tenantId: string,
  options: { readonly tables?: ReviewsTables } = {},
): Promise<Readonly<Record<string, number>>> {
  if (typeof tenantId !== "string" || tenantId.trim() === "" || tenantId === "*") {
    throw new Error("forgetTenant needs one company's id; the site's own rows (\"*\") are never forgotten.");
  }
  const t = options.tables ?? reviewsTables;
  const one = { one: sql<number>`1` };
  const counts: Record<string, number> = {};
  counts[getTableName(t.reviews)] = (await db.delete(t.reviews).where(eq(t.reviews.tenantId, tenantId)).returning(one)).length;
  return counts;
}
