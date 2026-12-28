import { text, timestamp } from "drizzle-orm/pg-core";
import { uuidv7 } from "uuidv7";

/**
 * COPIED FROM @adminigloo/estimator's columns.ts (itself a copy of
 * @adminigloo/db's); change all three or none.
 *
 * A copy and not an import for the estimator's reason: `@adminigloo/db`'s
 * entry point also builds the Neon client, and a host on any other driver
 * would then need a database driver it never uses. These helpers need only
 * drizzle and `uuidv7`.
 */

/** UUID v7: sortable by creation time, safe to expose in a URL. */
export const newId = (): string => uuidv7();

/** Primary key for an entity table. */
export const idColumn = () => text("id").primaryKey().$defaultFn(newId);

export const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
