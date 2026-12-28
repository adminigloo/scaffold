import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEstimatorHandlers, type CreateEstimatorHandlersOptions } from "../handlers.js";
import { publicConfigFor, publicConfigFromCatalog } from "../public-config.js";
import { catalogIds, catalogSlug, loadCatalog, SAMPLE_CATALOGS, SAMPLE_TRADES, type SampleCatalog } from "../sample.js";
import { estimatorProducts } from "../schema.js";
import { EstimatorInputError } from "../types.js";
import { fakeModel, memoryPhotoStore, PUBLIC_BASE, readJson, request } from "./fixtures.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * THE PUBLIC CONFIG WITHOUT A REQUEST (0.8). A page that hands
 * `<EstimateTool config={…}>` its config draws the first question in its
 * first HTML instead of a loading card. That only works if the config it
 * builds is EXACTLY what the handler would have answered, so: every sample
 * trade, loaded with `loadCatalog`, its `GET v1/config` held equal to
 * `publicConfigFromCatalog` (built with no database), photo reading on and
 * off, a photo store or none. Ported from adminigloo-studio's
 * estimator-demo.test.ts (`demoPublicConfig` against the demo's handler).
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.close();
});

const NOW = new Date("2026-11-28T15:00:00Z");
const settingsFor = (trade: string, photosEnabled: boolean) => ({
  instantEstimatesEnabled: true,
  businessName: `Sample ${trade}`,
  contactEmail: null,
  contactPhone: "(801) 555-0143",
  timeZone: "America/Denver",
  taxRateBp: 0,
  photosEnabled,
  aiDailyBudgetCents: 3,
  aiPerRequesterDaily: 3,
});

async function config(handlers: ReturnType<typeof createEstimatorHandlers>) {
  const response = await handlers.handle(request("GET", `${PUBLIC_BASE}/v1/config`));
  expect(response.status).toBe(200);
  return readJson(response);
}

describe("publicConfigFromCatalog is the handler's own answer", () => {
  for (const trade of SAMPLE_TRADES) {
    for (const reading of [true, false]) {
      it(`${trade}, photo reading ${reading ? "on" : "off"}`, async () => {
        const tenantId = tenant(trade);
        const ids = catalogIds(`est_${tenantId}`);
        const catalog = SAMPLE_CATALOGS[trade];
        const settings = settingsFor(trade, true);
        await loadCatalog(t.db, tenantId, catalog, { ids, showInEstimator: true, settings, now: NOW });
        const handlers = createEstimatorHandlers({
          db: t.db,
          tenantId,
          ...(reading ? { takeoff: { model: fakeModel() } } : {}),
          emailsEnabled: false,
          minFillMs: 2_000,
        });
        const live = await config(handlers);
        const built = publicConfigFromCatalog(catalog, settings, { ids, reading, attach: false, emailsEnabled: false, minFillMs: 2_000 });
        expect(live).toEqual(JSON.parse(JSON.stringify(built)));
        expect(built.products.length).toBe(catalog.products.length);
        expect(built.instantEstimatesEnabled).toBe(true);
        // Reading on means some product here really offers it (a trade whose recipes read none says so either way).
        expect(built.photos.reading).toBe(reading);
        // The same answer through publicConfigFor, the server component's way in.
        expect(await publicConfigFor(t.db, tenantId, { ...(reading ? { takeoff: true } : {}), emailsEnabled: false })).toEqual(built);
      });
    }
  }

  it("a photo store, emails and the business's own photo switch are echoed the same way", async () => {
    const tenantId = tenant("store");
    const ids = catalogIds(`est_${tenantId}`);
    const catalog = SAMPLE_CATALOGS.ramps;
    for (const photosEnabled of [true, false]) {
      const settings = settingsFor("ramps", photosEnabled);
      await loadCatalog(t.db, tenantId, catalog, { ids, replace: true, showInEstimator: true, settings, now: NOW });
      // The handler's own options object, passed as it is to publicConfigFor.
      const options: CreateEstimatorHandlersOptions = { db: t.db, tenantId, photoStore: memoryPhotoStore(), takeoff: { model: fakeModel() }, onEvent: () => undefined };
      const live = await config(createEstimatorHandlers(options));
      const built = publicConfigFromCatalog(catalog, settings, { ids, attach: true, reading: true, emailsEnabled: true });
      expect(live).toEqual(JSON.parse(JSON.stringify(built)));
      expect(await publicConfigFor(t.db, tenantId, options)).toEqual(built);
      expect(built.photos.attach).toBe(photosEnabled);
      expect(built.emailsEnabled).toBe(true);
    }
  });

  it("closed until the business is named: no products, as the handler answers", async () => {
    const tenantId = tenant("closed");
    const ids = catalogIds(`est_${tenantId}`);
    const settings = { ...settingsFor("ramps", true), businessName: "" };
    await loadCatalog(t.db, tenantId, SAMPLE_CATALOGS.ramps, { ids, showInEstimator: true, settings, now: NOW });
    const live = await config(createEstimatorHandlers({ db: t.db, tenantId }));
    const built = publicConfigFromCatalog(SAMPLE_CATALOGS.ramps, settings, { ids });
    expect(live).toEqual(JSON.parse(JSON.stringify(built)));
    expect(built.products).toEqual([]);
    expect(built.instantEstimatesEnabled).toBe(false);
  });

  it("publicConfigFor answers null when admit says the business is closed", async () => {
    const tenantId = tenant("admit");
    const answer = await publicConfigFor(t.db, tenantId, {
      admit: () => ({ open: false, message: "Closed for the winter." }),
      request: new Request(`${PUBLIC_BASE}/v1/config`),
    });
    expect(answer).toBeNull();
  });
});

describe("catalogIds and loadCatalog", () => {
  it("ids come from the prefix and the names, the same on every load", () => {
    const ids = catalogIds("estdemo_ramps");
    expect(ids.product("Modular aluminum ramp")).toBe("estdemo_ramps_product_modular-aluminum-ramp");
    expect(ids.supply("topLanding")).toBe("estdemo_ramps_supply_toplanding");
    expect(ids.option("p", "Rail finish")).toBe("p_option_rail-finish");
    expect(ids.optionValue("o", "Powder coat (black)")).toBe("o_powder-coat-black");
    expect(ids.productSupply("p", "section")).toBe("p_uses_section");
    expect(catalogSlug("  Stairs, no railing!  ")).toBe("stairs-no-railing");
    expect(() => catalogIds(" ")).toThrow(/prefix/);
  });

  it("replace takes out what the catalog no longer has; without it a second load is refused", async () => {
    const tenantId = tenant("reload");
    const ids = catalogIds(`est_${tenantId}`);
    const catalog = SAMPLE_CATALOGS.lawn;
    await loadCatalog(t.db, tenantId, catalog, { ids, showInEstimator: true, now: NOW });
    const again = await loadCatalog(t.db, tenantId, catalog, { ids, now: NOW }).catch((error: unknown) => error);
    expect(again).toBeInstanceOf(EstimatorInputError);
    expect((again as EstimatorInputError).code).toBe("sample_already_loaded");
    const smaller: SampleCatalog = { ...catalog, products: catalog.products.slice(0, 1) };
    await loadCatalog(t.db, tenantId, smaller, { ids, replace: true, now: NOW });
    const rows = await t.db.select({ id: estimatorProducts.id, shown: estimatorProducts.showInEstimator }).from(estimatorProducts).where(eq(estimatorProducts.tenantId, tenantId));
    expect(rows).toEqual([{ id: ids.product(catalog.products[0]!.name), shown: false }]);
  });

  it("two names that slug alike are refused before anything is written", async () => {
    const tenantId = tenant("dupe");
    const catalog = SAMPLE_CATALOGS.lawn;
    const first = catalog.products[0]!;
    const twin: SampleCatalog = { ...catalog, products: [first, { ...first, name: `${first.name.toUpperCase()}!` }] };
    await expect(loadCatalog(t.db, tenantId, twin, { ids: catalogIds(`est_${tenantId}`) })).rejects.toThrow(/share the id/);
    expect(await t.db.select().from(estimatorProducts).where(eq(estimatorProducts.tenantId, tenantId))).toEqual([]);
  });
});
