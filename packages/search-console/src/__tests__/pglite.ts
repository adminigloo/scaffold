import { PGlite } from "@electric-sql/pglite";
import { is, SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";
import { defineSearchConsoleTables, type SearchConsoleTables } from "../schema.js";
import type { SearchConsoleDb } from "../types.js";

/**
 * A REAL Postgres for the db-touching suites (ingest, url-inspection) —
 * PGlite is Postgres compiled to WASM, in-process, so `pnpm test` runs the
 * actual SQL (the unique index behind the idempotent-day contract, the
 * url_status upsert) with nothing set up. Only two small tables and no
 * foreign keys or enums, so this keeps its own tiny DDL generator rather
 * than depending on another package for one — the same call other kit
 * packages make (see @adminigloo/notifications' src/__tests__/pglite.ts,
 * "a promotion... Analytics keeps its own copy, deliberately untouched").
 */

const dialect = new PgDialect();

function render(value: SQL): string {
  const query = dialect.sqlToQuery(value);
  if (query.params.length) throw new Error(`search-console test db: DDL expression has parameters: ${query.sql}`);
  return query.sql;
}

function literal(value: unknown): string {
  if (is(value, SQL)) return render(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  throw new Error(`search-console test db: no literal for default ${String(value)}`);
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
  db: SearchConsoleDb;
  client: PGlite;
  tables: SearchConsoleTables;
  close: () => Promise<void>;
}

/** A fresh in-memory Postgres with the default-prefix search-console tables. */
export async function createTestDb(): Promise<TestDb> {
  const tables = defineSearchConsoleTables();
  const client = new PGlite();
  for (const statement of tableDdl([tables.gscDaily, tables.gscUrlStatus])) await client.exec(statement);
  const db = drizzle({ client }) as unknown as SearchConsoleDb;
  return { db, client, tables, close: () => client.close() };
}
