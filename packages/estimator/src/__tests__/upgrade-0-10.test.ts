import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { schemaDdl } from "./pglite.js";

/**
 * UPGRADING FROM 0.9 (0.10): the README's `upgrade-0.10-sql` block, run on a
 * 0.9 database, gives exactly the package's tables; it adds only nullable or
 * defaulted columns and backfills nothing (a 0.9 line reads as an item, a 0.9
 * estimate has no terms); and it can run twice.
 */

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The 0.10 columns, by table, that a 0.9 database doesn't have. */
const NEW_COLUMNS: Record<string, string[]> = {
  estimator_settings: ["estimate_rules"],
  estimator_estimates: ["use_type", "customer_company_band", "modifiers", "minimum_cents", "recurring", "terms"],
  estimator_estimate_items: ["line_kind", "modifier_id"],
};

describe("the 0.10 upgrade SQL", () => {
  it("turns a 0.9 database into the package's tables, keeps its rows as they were, and runs twice", async () => {
    const readme = readFileSync(join(packageRoot, "README.md"), "utf8");
    const block = /<!-- upgrade-0\.10-sql -->\s*```sql\n([\s\S]*?)```/.exec(readme);
    expect(block, "the README has the 0.10 upgrade SQL").not.toBeNull();
    const sql = block![1]!;
    // Every statement adds a column: nullable, or NOT NULL with a default.
    for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) {
      expect(statement).toMatch(/^ALTER TABLE "estimator_[a-z_]+" ADD COLUMN IF NOT EXISTS "[a-z_]+" (jsonb|text|bigint)( NOT NULL DEFAULT '[a-z]+')?$/);
    }

    const { PGlite } = await import("@electric-sql/pglite");
    const old = new PGlite();
    const current = new PGlite();
    try {
      for (const statement of schemaDdl()) {
        await old.exec(statement);
        await current.exec(statement);
      }
      // 0.9: the tables without the 0.10 columns.
      for (const [table, columns] of Object.entries(NEW_COLUMNS)) {
        for (const column of columns) await old.exec(`ALTER TABLE "${table}" DROP COLUMN "${column}"`);
      }
      await old.exec(`INSERT INTO estimator_settings (id, tenant_id) VALUES ('s1', 't1')`);
      await old.exec(`INSERT INTO estimator_estimates (id, tenant_id, estimate_number) VALUES ('e1', 't1', 'EST-2026-0001')`);
      await old.exec(`INSERT INTO estimator_estimate_items (id, estimate_id, description, total) VALUES ('i1', 'e1', 'A line', 1000)`);

      await old.exec(sql);
      await old.exec(sql);

      const columns = async (db: InstanceType<typeof PGlite>) =>
        (
          await db.query<{ t: string; c: string; d: string; n: string; v: string | null }>(
            "select table_name as t, column_name as c, data_type as d, is_nullable as n, column_default as v from information_schema.columns where table_schema = 'public' order by 1, 2",
          )
        ).rows;
      expect(await columns(old)).toEqual(await columns(current));

      const item = (await old.query<{ line_kind: string; modifier_id: string | null }>("select line_kind, modifier_id from estimator_estimate_items")).rows[0];
      expect(item).toEqual({ line_kind: "item", modifier_id: null });
      const estimate = (
        await old.query<Record<string, unknown>>("select use_type, customer_company_band, modifiers, minimum_cents, recurring, terms from estimator_estimates")
      ).rows[0];
      expect(estimate).toEqual({ use_type: null, customer_company_band: null, modifiers: null, minimum_cents: null, recurring: null, terms: null });
      expect((await old.query<{ estimate_rules: unknown }>("select estimate_rules from estimator_settings")).rows[0]).toEqual({ estimate_rules: null });
    } finally {
      await old.close();
      await current.close();
    }
  });
});
