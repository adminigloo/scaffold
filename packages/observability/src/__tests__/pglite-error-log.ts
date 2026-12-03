import { sql } from "drizzle-orm";
import type { PgliteDatabase } from "drizzle-orm/pglite";

/**
 * `error_log`, by hand, matching `schema.ts` column for column. Not generated
 * from the Drizzle table object — that would need `drizzle-orm/pg-core`'s
 * `pgTable` VALUE, which this package deliberately keeps out of its own
 * runtime graph (see the comment at the bottom of `index.ts`) — so the two
 * are kept in step by eye. `reporter.test.ts`'s drift test is what actually
 * guards column names against `schema.ts`; this exists only to give the
 * reporter and the query helpers a real table to run their real SQL against.
 */
export async function createErrorLogTable(db: PgliteDatabase): Promise<void> {
  await db.execute(sql`
    create table "error_log" (
      "id" bigserial primary key,
      "fingerprint" text not null,
      "message" text not null,
      "stack" text,
      "source" text,
      "tenant_id" text,
      "user_id" text,
      "context" jsonb,
      "occurrences" integer not null default 1,
      "first_seen_at" timestamptz not null default now(),
      "last_seen_at" timestamptz not null default now(),
      "resolved_at" timestamptz
    )
  `);
  await db.execute(sql`create unique index "error_log_fingerprint_idx" on "error_log" ("fingerprint")`);
}
