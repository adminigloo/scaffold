import { index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt, idColumn } from "@adminigloo/db";

/**
 * Two tables, under a prefix the app chooses — `defineSignupTables({ prefix })`,
 * the same shape as `@adminigloo/search-console`'s `defineSearchConsoleTables`.
 * Default prefix `""`: plain names, `subscribers` and `email_suppressions`.
 *
 *   subscribers        one row per address that ever signed up. `source` and
 *                      `sourcePath` are kept from the FIRST sign-up; later
 *                      sign-ups only move `lastSignedUpAt`. `unsubscribedAt`
 *                      is set for display/admin filtering (the "unsubscribed
 *                      since" column) — it is NOT what a send checks.
 *   emailSuppressions  the single source of truth for "never mail this
 *                      address again", platform-wide (no tenant: a visitor
 *                      who signed up is not yet anyone's customer). Keyed by
 *                      email, not by a row in `subscribers` — an address can
 *                      be suppressed (a hard bounce, a complaint) before it
 *                      ever appears there.
 *
 * KEPT SEPARATE ON PURPOSE. An earlier app's first design put `isActive` /
 * `unsubscribedAt` on the subscriber row itself, and its own public sign-up
 * form "helpfully" switched `isActive` back to `true` on a fresh submit —
 * reactivating a real unsubscribe, because anyone can type anyone else's
 * address into a public form. The fix (in that app) was to check
 * for an existing row FIRST and never update it from that form again. Two
 * tables makes the same mistake impossible to reintroduce by accident: the
 * public sign-up path (`./index`'s `createSignups`) never writes
 * `emailSuppressions`, and nothing that checks `isSuppressed` ever reads
 * `subscribers` — so a developer who touches only `subscribers` cannot
 * un-suppress anyone, and a developer who touches only the suppression table
 * cannot invent a subscriber.
 */

export const DEFAULT_SIGNUPS_PREFIX = "";

/** Postgres truncates identifiers past 63 bytes, which makes drizzle-kit see a rename on every push. */
const PG_MAX_IDENTIFIER = 63;

export interface DefineSignupTablesOptions {
  /**
   * Prepended to both table names (and their indexes). Default `""` — plain
   * `subscribers` / `email_suppressions`. Lower-case letters, digits and
   * underscores, at most 32 characters; end it with `_` yourself if you want
   * one (`"aig_"` -> `aig_subscribers`, not `aigsubscribers`).
   */
  prefix?: string;
}

function assertValidPrefix(prefix: string): void {
  const empty = prefix.length === 0;
  const shaped = /^[a-z_][a-z0-9_]*$/.test(prefix);
  if (typeof prefix !== "string" || prefix.length > 32 || !(empty || shaped)) {
    throw new Error(
      `@adminigloo/signups: table prefix must be empty, or lower-case letters, digits and underscores starting with a letter or underscore, at most 32 characters (got ${JSON.stringify(prefix)}).`,
    );
  }
}

/** Who may send a bulk category email to this address, until they say otherwise. */
export type SuppressionReason = "unsubscribed" | "bounced" | "complained" | "manual";

/** How the suppression was recorded — RFC 8058's one-click header, the confirm page's link, or a staff action. */
export type SuppressionMethod = "link" | "one-click" | "manual";

/** The signups tables under `prefix`. Every table and index name is built from it. */
export function defineSignupTables(options: DefineSignupTablesOptions = {}) {
  const prefix = options.prefix ?? DEFAULT_SIGNUPS_PREFIX;
  assertValidPrefix(prefix);
  const name = (suffix: string) => {
    const full = `${prefix}${suffix}`;
    if (full.length > PG_MAX_IDENTIFIER) {
      throw new Error(
        `@adminigloo/signups: table/index name "${full}" is longer than Postgres' ${PG_MAX_IDENTIFIER}-character limit. Use a shorter prefix.`,
      );
    }
    return full;
  };

  /**
   * One row per address. `email` is normalized (trimmed, lower-cased) the
   * same way everywhere it's read or written — `./normalize.ts`'s
   * `normalizeEmail` — so `Sam@Example.com` and `sam@example.com` are the
   * same row.
   */
  const subscribers = pgTable(
    name("subscribers"),
    {
      id: idColumn(),
      email: text("email").notNull(),
      /** Where they first signed up — an app-chosen, allow-listed string (e.g. "home", "blog"). */
      source: text("source").notNull(),
      /** The page they first signed up on, path only. Null when the app doesn't track it. */
      sourcePath: text("source_path"),
      createdAt: createdAt(),
      /** Bumped by every later sign-up with the same address. */
      lastSignedUpAt: timestamp("last_signed_up_at", { withTimezone: true }).notNull().defaultNow(),
      /**
       * Set when `suppress()` is called for this address, for the admin
       * screen's "unsubscribed" column and filter. Display only — see the
       * module comment for why enforcement never reads this column.
       */
      unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
    },
    (t) => [
      uniqueIndex(name("subscribers_email_idx")).on(t.email),
      index(name("subscribers_created_idx")).on(t.createdAt),
      index(name("subscribers_source_idx")).on(t.source),
    ],
  );

  /**
   * The suppression list. One row per address; `email` IS the primary key
   * (no surrogate id — nothing ever references a suppression row, and the
   * only query shape is "is this address in the table").
   */
  const emailSuppressions = pgTable(name("email_suppressions"), {
    email: text("email").primaryKey(),
    reason: text("reason").$type<SuppressionReason>().notNull(),
    method: text("method").$type<SuppressionMethod>(),
    createdAt: createdAt(),
  });

  return { subscribers, emailSuppressions };
}

/** The default-prefix tables, ready to import directly. */
export const { subscribers, emailSuppressions } = defineSignupTables();

export type SignupTables = ReturnType<typeof defineSignupTables>;
export type SubscriberRow = typeof subscribers.$inferSelect;
export type NewSubscriberRow = typeof subscribers.$inferInsert;
export type EmailSuppressionRow = typeof emailSuppressions.$inferSelect;
export type NewEmailSuppressionRow = typeof emailSuppressions.$inferInsert;
