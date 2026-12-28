import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { normalizeEmail } from "./normalize.js";
import type { SignupTables, SuppressionMethod, SuppressionReason } from "./schema.js";

/** The minimal drizzle handle every function here takes — a `PgDatabase`, as `@adminigloo/feedback`'s `FeedbackDb` and `@adminigloo/analytics`'s `AnalyticsDb` do. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SignupsDb = PgDatabase<any, any, any>;

/** Is this address on the suppression list? The ONLY question the welcome send and any bulk campaign need to ask. */
export async function isSuppressed(db: SignupsDb, tables: SignupTables, email: string): Promise<boolean> {
  const normalized = normalizeEmail(email);
  const rows = await db
    .select({ email: tables.emailSuppressions.email })
    .from(tables.emailSuppressions)
    .where(eq(tables.emailSuppressions.email, normalized))
    .limit(1);
  return rows.length > 0;
}

export interface SuppressInput {
  readonly reason: SuppressionReason;
  readonly method?: SuppressionMethod | null;
}

/**
 * Suppress an address, for good. Safe to call more than once — the first
 * reason/method recorded for an address is kept; a later `bounced` after an
 * already-`unsubscribed` row changes nothing (the address was already never
 * going to be mailed again).
 *
 * Also moves `subscribers.unsubscribedAt`, best-effort, for the admin
 * screen's column — see `./schema.ts`'s module comment for why this is
 * display only and never what gating reads.
 */
export async function suppress(db: SignupsDb, tables: SignupTables, email: string, input: SuppressInput): Promise<void> {
  const normalized = normalizeEmail(email);
  await db
    .insert(tables.emailSuppressions)
    .values({ email: normalized, reason: input.reason, method: input.method ?? null })
    .onConflictDoNothing({ target: tables.emailSuppressions.email });
  await db
    .update(tables.subscribers)
    .set({ unsubscribedAt: new Date() })
    .where(eq(tables.subscribers.email, normalized));
}
