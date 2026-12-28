import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { schemaDdl } from "./pglite.js";

/**
 * THE SHIPPED SQL (0.1.0): sql/reviews-0.1.0.sql builds exactly the table
 * the code queries, and is safe to run twice.
 */

const SQL_DIR = join(__dirname, "..", "..", "sql");
const read = (name: string) => readFileSync(join(SQL_DIR, name), "utf8");

async function shapeOf(db: PGlite): Promise<string[]> {
  const columns = await db.query<{ t: string; c: string; ty: string; n: string; d: string | null }>(
    `select table_name as t, column_name as c, data_type as ty, is_nullable as n, column_default as d
       from information_schema.columns where table_name like 'reviews%' order by table_name, column_name`,
  );
  const indexes = await db.query<{ def: string }>(`select indexdef as def from pg_indexes where tablename like 'reviews%' order by indexname`);
  const checks = await db.query<{ def: string }>(
    `select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'reviews'::regclass and contype = 'c' order by conname`,
  );
  return [...columns.rows.map((r) => `${r.t}.${r.c} ${r.ty} ${r.n} ${r.d ?? ""}`), ...indexes.rows.map((r) => r.def), ...checks.rows.map((r) => r.def)];
}

describe("sql/reviews-0.1.0.sql", () => {
  it("builds the same table as the schema, and runs twice", async () => {
    const fromFile = new PGlite();
    await fromFile.exec(read("reviews-0.1.0.sql"));
    await fromFile.exec(read("reviews-0.1.0.sql"));
    const fromSchema = new PGlite();
    for (const statement of schemaDdl()) await fromSchema.exec(statement);
    expect(await shapeOf(fromFile)).toEqual(await shapeOf(fromSchema));
    await fromFile.close();
    await fromSchema.close();
  });

  it("really does refuse a bad rating once run from the file alone", async () => {
    const db = new PGlite();
    await db.exec(read("reviews-0.1.0.sql"));
    await expect(db.exec(`insert into reviews (id, tenant_id, rating, reviewer_name) values ('r1', 'co1', 9, 'Jane Doe')`)).rejects.toThrow();
    await db.close();
  });
});
