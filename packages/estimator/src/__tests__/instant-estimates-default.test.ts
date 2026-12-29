import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEstimatorHandlers } from "../handlers.js";
import { catalogSettingsAsSaved, publicConfigFromCatalog } from "../public-config.js";
import { catalogIds, loadCatalog, loadSampleCatalog, SAMPLE_CATALOGS } from "../sample.js";
import { estimatorSettings } from "../schema.js";
import { DEFAULT_ESTIMATOR_SETTINGS, getEstimatorSettings, publicEstimatesOpen, updateEstimatorSettings } from "../settings.js";
import { PUBLIC_BASE, readJson, request } from "./fixtures.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * 0.9: INSTANT ESTIMATES ARE OFF UNTIL THE OWNER SWITCHES THEM ON (igloo
 * upstream #3, from a back office). Before 0.9 the column defaulted to true, so a
 * new business's public estimate page opened the moment its settings were
 * first saved. Now a new row is off, whoever writes it, and a row that already
 * exists keeps what it holds: only the column DEFAULT changed.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = join(here, "..", "..");

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.close();
});

const stored = async (db: TestDb, tenantId: string) =>
  (await db.client.query<{ on: boolean }>("select instant_estimates_enabled as on from estimator_settings where tenant_id = $1", [tenantId])).rows[0]?.on;

const SAVED = { businessName: "Summit Ramps", taxRateBp: 725 };

describe("a new business: off until switched on", () => {
  it("the defaults and the schema's column default say off", async () => {
    expect(DEFAULT_ESTIMATOR_SETTINGS.instantEstimatesEnabled).toBe(false);
    const column = getTableConfig(estimatorSettings).columns.find((c) => c.name === "instant_estimates_enabled");
    expect(column?.default).toBe(false);
    const none = await getEstimatorSettings(t.db, tenant());
    expect(none.instantEstimatesEnabled).toBe(false);
  });

  it("the first save (name and tax rate) leaves the public page closed; switching it on opens it, and a later save keeps it", async () => {
    const tenantId = tenant();
    await loadSampleCatalog(t.db, tenantId, { showInEstimator: true });
    const saved = await updateEstimatorSettings(t.db, tenantId, SAVED);
    expect(saved.instantEstimatesEnabled).toBe(false);
    expect(publicEstimatesOpen(saved)).toBe(false);
    const handlers = createEstimatorHandlers({ db: t.db, tenantId });
    const closed = await readJson(await handlers.handle(request("GET", `${PUBLIC_BASE}/v1/config`)));
    expect(closed).toMatchObject({ instantEstimatesEnabled: false, products: [] });

    await updateEstimatorSettings(t.db, tenantId, { instantEstimatesEnabled: true });
    const open = await readJson(await handlers.handle(request("GET", `${PUBLIC_BASE}/v1/config`)));
    expect(open.instantEstimatesEnabled).toBe(true);
    expect((open.products as unknown[]).length).toBeGreaterThan(0);

    // A save that doesn't name the switch never moves it.
    expect((await updateEstimatorSettings(t.db, tenantId, { quoteValidDays: 14 })).instantEstimatesEnabled).toBe(true);
  });

  it("loadCatalog writes it off unless its settings name it; publicConfigFromCatalog reads the same", async () => {
    const off = tenant();
    const on = tenant();
    const catalog = SAMPLE_CATALOGS.ramps;
    await loadCatalog(t.db, off, catalog, { ids: catalogIds(`est_${off}`), showInEstimator: true, settings: SAVED });
    await loadCatalog(t.db, on, catalog, { ids: catalogIds(`est_${on}`), showInEstimator: true, settings: { ...SAVED, instantEstimatesEnabled: true } });
    expect(await stored(t, off)).toBe(false);
    expect(await stored(t, on)).toBe(true);
    expect(catalogSettingsAsSaved(SAVED).instantEstimatesEnabled).toBe(false);
    expect(publicConfigFromCatalog(catalog, SAVED, { ids: catalogIds(`est_${off}`) })).toMatchObject({ instantEstimatesEnabled: false, products: [] });
    expect(publicConfigFromCatalog(catalog, { ...SAVED, instantEstimatesEnabled: true }, { ids: catalogIds(`est_${on}`) }).instantEstimatesEnabled).toBe(true);
  });
});

describe("rows that already exist keep what they hold", () => {
  it("a pre-0.9 row that is on stays on through a save, the sample catalog and a catalog load", async () => {
    const tenantId = tenant();
    // A row written before 0.9, saved with the old default (on).
    await t.client.query(
      "insert into estimator_settings (id, tenant_id, business_name, instant_estimates_enabled, saved_at) values ($1, $2, 'Old Ramps', true, now())",
      [`set_${tenantId}`, tenantId],
    );
    await updateEstimatorSettings(t.db, tenantId, { taxRateBp: 600 });
    expect(await stored(t, tenantId)).toBe(true);
    await loadSampleCatalog(t.db, tenantId, { showInEstimator: true });
    expect(await stored(t, tenantId)).toBe(true);
    const other = tenant();
    await t.client.query("insert into estimator_settings (id, tenant_id, instant_estimates_enabled) values ($1, $2, true)", [`set_${other}`, other]);
    await loadCatalog(t.db, other, SAMPLE_CATALOGS.ramps, { ids: catalogIds(`est_${other}`), settings: SAVED });
    expect(await stored(t, other)).toBe(true);
  });
});

describe("a database still on the old column default (before its migration runs)", () => {
  let old: TestDb;
  beforeAll(async () => {
    old = await createTestDb();
    await old.client.exec(`ALTER TABLE "estimator_settings" ALTER COLUMN "instant_estimates_enabled" SET DEFAULT true`);
  });
  afterAll(async () => {
    await old.close();
  });

  it("the package's own inserts still write new rows switched off", async () => {
    const saved = tenant();
    await updateEstimatorSettings(old.db, saved, SAVED);
    expect(await stored(old, saved)).toBe(false);
    const sample = tenant();
    await loadSampleCatalog(old.db, sample, {});
    expect(await stored(old, sample)).toBe(false);
    const loaded = tenant();
    await loadCatalog(old.db, loaded, SAMPLE_CATALOGS.ramps, { ids: catalogIds(`est_${loaded}`) });
    expect(await stored(old, loaded)).toBe(false);
  });

  it("the README's upgrade SQL changes only the DEFAULT: every existing row keeps its value", async () => {
    const readme = readFileSync(join(packageRoot, "README.md"), "utf8");
    const block = /<!-- upgrade-0\.9-sql -->\s*```sql\n([\s\S]*?)```/.exec(readme);
    expect(block, "the README has the 0.9 upgrade SQL").not.toBeNull();
    const statements = block![1]!.split(";").map((s) => s.trim()).filter(Boolean);
    expect(statements).toEqual([`ALTER TABLE "estimator_settings" ALTER COLUMN "instant_estimates_enabled" SET DEFAULT false`]);

    const wasOn = tenant();
    const wasOff = tenant();
    await old.client.query("insert into estimator_settings (id, tenant_id) values ($1, $2)", [`set_${wasOn}`, wasOn]);
    await old.client.query("insert into estimator_settings (id, tenant_id, instant_estimates_enabled) values ($1, $2, false)", [`set_${wasOff}`, wasOff]);
    expect(await stored(old, wasOn)).toBe(true);

    await old.client.exec(block![1]!);
    expect(await stored(old, wasOn)).toBe(true);
    expect(await stored(old, wasOff)).toBe(false);
    const fresh = tenant();
    await old.client.query("insert into estimator_settings (id, tenant_id) values ($1, $2)", [`set_${fresh}`, fresh]);
    expect(await stored(old, fresh)).toBe(false);
  });
});
