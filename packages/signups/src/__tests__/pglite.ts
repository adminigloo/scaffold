import { PGlite } from "@electric-sql/pglite";
import { is, SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { getTableConfig, PgDialect, type PgTable } from "drizzle-orm/pg-core";
import { defineSignupTables, type SignupTables } from "../schema.js";
import type { SignupsDb } from "../suppression.js";

/**
 * A REAL Postgres for the store/suppression/signup suites — PGlite is
 * Postgres compiled to WASM, in-process, so `pnpm test` runs the actual SQL
 * (the unique index behind the on-conflict-do-update upsert, the `xmax = 0`
 * "did this just insert" check) with nothing set up.
 *
 * COPIED from `@adminigloo/search-console`'s `src/__tests__/pglite.ts` (its
 * own comment: "the same call other kit packages make"), which keeps its own
 * tiny DDL generator rather than depending on another package for one.
 */

const dialect = new PgDialect();

function render(value: SQL): string {
  const query = dialect.sqlToQuery(value);
  if (query.params.length) throw new Error(`signups test db: DDL expression has parameters: ${query.sql}`);
  return query.sql;
}

function literal(value: unknown): string {
  if (is(value, SQL)) return render(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  throw new Error(`signups test db: no literal for default ${String(value)}`);
}

function quote(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

/** DDL for plain tables: columns, defaults, primary keys and (unique) indexes. */
export function tableDdl(tables: readonly PgTable[]): string[] {
  const statements: string[] = [];
  const later: string[] = [];
  for (const table of tables) {
    const config = getTableConfig(table);
    const lines = config.columns.map((column) => {
      let line = `${quote(column.name)} ${column.getSQLType()}`;
      if (column.primary) line += " PRIMARY KEY";
      else if (column.notNull) line += " NOT NULL";
      if (column.default !== undefined) line += ` DEFAULT ${literal(column.default)}`;
      return line;
    });
    statements.push(`CREATE TABLE ${quote(config.name)} (\n  ${lines.join(",\n  ")}\n)`);
    for (const index of config.indexes) {
      const columns = index.config.columns.map((c) => quote((c as { name: string }).name)).join(", ");
      later.push(
        `CREATE ${index.config.unique ? "UNIQUE " : ""}INDEX ${quote(index.config.name ?? `${config.name}_idx_${later.length}`)} ON ${quote(config.name)} (${columns})`,
      );
    }
  }
  return [...statements, ...later];
}

export interface TestDb {
  db: SignupsDb;
  client: PGlite;
  tables: SignupTables;
  close: () => Promise<void>;
}

/** A fresh in-memory Postgres with the default-prefix signups tables. */
export async function createTestDb(): Promise<TestDb> {
  const tables = defineSignupTables();
  const client = new PGlite();
  for (const statement of tableDdl([tables.subscribers, tables.emailSuppressions])) await client.exec(statement);
  const db = drizzle({ client }) as unknown as SignupsDb;
  let closed = false;
  return {
    db,
    client,
    tables,
    // Idempotent: a test that deliberately closes the client early (to force
    // a store error) would otherwise make the suite's own `afterEach` throw
    // "PGlite is closed" on its second call.
    close: async () => {
      if (closed) return;
      closed = true;
      await client.close();
    },
  };
}
