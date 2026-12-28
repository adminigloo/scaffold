import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { tableDdl } from "./__tests__/pglite.js";
import { defineSignupTables } from "./schema.js";

/**
 * sql/signups-0.1.0.sql (the plain-SQL install for a host without
 * drizzle-kit) builds exactly the tables the schema declares — same names,
 * columns, types, defaults and indexes — and running it twice is a no-op
 * (every statement is IF NOT EXISTS).
 */

const SQL_DIR = join(__dirname, "..", "sql");
const read = (name: string) => readFileSync(join(SQL_DIR, name), "utf8");

async function shapeOf(db: PGlite, table: string): Promise<string[]> {
  const columns = await db.query<{ c: string; ty: string; n: string; d: string | null }>(
    `select column_name as c, data_type as ty, is_nullable as n, column_default as d
       from information_schema.columns where table_name = '${table}' order by column_name`,
  );
  const indexes = await db.query<{ def: string }>(`select indexdef as def from pg_indexes where tablename = '${table}' order by indexname`);
  return [...columns.rows.map((r) => `${r.c} ${r.ty} ${r.n} ${r.d ?? ""}`), ...indexes.rows.map((r) => r.def)];
}

describe("sql/signups-0.1.0.sql", () => {
  it("builds subscribers and email_suppressions matching the schema, and running it twice is a no-op", async () => {
    const fromFile = new PGlite();
    await fromFile.exec(read("signups-0.1.0.sql"));
    await fromFile.exec(read("signups-0.1.0.sql"));

    const fromSchema = new PGlite();
    const tables = defineSignupTables();
    for (const statement of tableDdl([tables.subscribers, tables.emailSuppressions])) await fromSchema.exec(statement);

    expect(await shapeOf(fromFile, "subscribers")).toEqual(await shapeOf(fromSchema, "subscribers"));
    expect(await shapeOf(fromFile, "email_suppressions")).toEqual(await shapeOf(fromSchema, "email_suppressions"));

    await fromFile.close();
    await fromSchema.close();
  });

  it("is additive-only — no DROP, ALTER ... DROP, or TRUNCATE", () => {
    const sql = read("signups-0.1.0.sql");
    expect(sql).not.toMatch(/\bDROP\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS/i);
  });
});
