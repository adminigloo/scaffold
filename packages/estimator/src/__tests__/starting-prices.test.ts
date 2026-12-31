import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listProducts, updateProduct } from "../catalog.js";
import { priceProduct } from "../price-product.js";
import { catalogIds, loadCatalog, loadSampleCatalog } from "../sample.js";
import { getEstimatorSettings, updateEstimatorSettings } from "../settings.js";
import { startingPrices } from "../starting-prices.js";
import { createTestDb, type TestDb } from "./pglite.js";
import {
  BASE,
  BESPOKE,
  CALENDAR,
  CONNECTIONS,
  DOCS,
  FORMS,
  FRANCHISE,
  GALLERY,
  LANGUAGES,
  LOCATIONS,
  NEWSLETTER,
  PORTAL,
  SOFTWARE_STUDIO_CATALOG,
  STUDIO_SETTINGS,
  studioRules,
} from "./software-studio-book.js";

/**
 * "From $X" on a business's public page (create-app 0.36): the services the
 * owner put on the website, each priced for its smallest job by the estimate
 * page's own pricing — never a number from anywhere else.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.close();
});

async function business(tenantId: string) {
  await loadSampleCatalog(t.db, tenantId, { showInEstimator: true });
  await updateEstimatorSettings(t.db, tenantId, {
    instantEstimatesEnabled: true,
    businessName: "Summit Ramps",
    contactPhone: "(801) 555-0143",
    contactEmail: "hello@summit.test",
    timeZone: "America/Denver",
    taxRateBp: 725,
  });
}

describe("startingPrices", () => {
  it("lists the website's products in the price book's order, each with the low end of its smallest job", async () => {
    await business("from-1");
    const services = await startingPrices(t.db, "from-1");
    const products = await listProducts(t.db, "from-1", { publicOnly: true });
    expect(services.map((s) => s.productId)).toEqual(products.map((p) => p.id));
    const priced = services.filter((s) => s.fromCents !== null);
    expect(priced.length).toBeGreaterThan(0);
    for (const service of priced) {
      expect(service.fromCents).toBeGreaterThan(0);
      expect(service.from).toMatch(/^\$[\d,]+$/);
    }
    // The ramp's "from" IS the estimate page's price for one step.
    const ramp = products.find((p) => p.name === "Modular aluminum ramp")!;
    const own = await priceProduct(t.db, "from-1", { productId: ramp.id, inputs: { steps: 1 }, quantity: 1 }, { audience: "public" });
    expect(own.status).toBe("priced");
    const listed = services.find((s) => s.productId === ramp.id)!;
    expect(listed.fromCents).toBe(own.status === "priced" ? own.build.estimateLow : -1);
    // Rounded down to whole dollars, never above the real floor.
    expect(Number(listed.from!.replace(/[$,]/g, "")) * 100).toBeLessThanOrEqual(listed.fromCents!);
  });

  it("leaves out what isn't on the website, and gives no price while instant estimates are closed", async () => {
    await business("from-2");
    const [first, ...rest] = await listProducts(t.db, "from-2", { publicOnly: true });
    await updateProduct(t.db, "from-2", first!.id, { showInEstimator: false });
    const shown = await startingPrices(t.db, "from-2");
    expect(shown.map((s) => s.productId)).toEqual(rest.map((p) => p.id));
    // Negative control: the same catalog with instant estimates switched off shows names, no prices.
    await updateEstimatorSettings(t.db, "from-2", { instantEstimatesEnabled: false });
    const closed = await startingPrices(t.db, "from-2", { settings: await getEstimatorSettings(t.db, "from-2") });
    expect(closed.length).toBe(rest.length);
    expect(closed.every((s) => s.fromCents === null && s.from === null)).toBe(true);
    expect(shown.every((s) => s.basis === "item")).toBe(true);
  });
});

describe("startingPrices for a business with estimate rules (0.10)", () => {
  const FEATURES = [LOCATIONS, GALLERY, FORMS, NEWSLETTER, CALENDAR, PORTAL, DOCS, FRANCHISE, BESPOKE];

  it("never shows a 'from' below the minimum: each is the smallest BUILD with it, the base and the minimum in; the base and the add-ons aren't services", async () => {
    const ids = catalogIds("sp3");
    await loadCatalog(t.db, "from-3", SOFTWARE_STUDIO_CATALOG, { ids, showInEstimator: true, settings: STUDIO_SETTINGS, estimateRules: studioRules(ids) });
    const services = await startingPrices(t.db, "from-3");
    expect(services.map((s) => s.name)).toEqual(FEATURES);
    for (const name of [BASE, CONNECTIONS, LANGUAGES]) expect(services.map((s) => s.name)).not.toContain(name);
    expect(services.every((s) => s.basis === "build")).toBe(true);
    // The calendar's own smallest job is 3 h = $360, the foundation's 12 h = $1,440: $1,800, lifted to the $4,000 minimum.
    const calendar = services.find((s) => s.name === CALENDAR)!;
    expect([calendar.fromCents, calendar.from]).toEqual([400_000, "$4,000"]);
    for (const service of services.filter((s) => s.fromCents !== null)) expect(service.fromCents).toBeGreaterThanOrEqual(400_000);
    // Priced only on the call: no "from".
    expect(services.find((s) => s.name === BESPOKE)).toMatchObject({ fromCents: null, from: null });
    // The limit counts services, not the parts of a build.
    expect((await startingPrices(t.db, "from-3", { limit: 3 })).map((s) => s.name)).toEqual(FEATURES.slice(0, 3));
  });

  it("with rules and no minimum, a build still carries the base: the calendar from $1,800, never its own $360", async () => {
    const ids = catalogIds("sp4");
    await loadCatalog(t.db, "from-4", SOFTWARE_STUDIO_CATALOG, { ids, showInEstimator: true, settings: STUDIO_SETTINGS, estimateRules: { ...studioRules(ids), minimum: null } });
    const services = await startingPrices(t.db, "from-4");
    expect(services.find((s) => s.name === CALENDAR)).toMatchObject({ fromCents: 180_000, from: "$1,800", basis: "build" });
    // The many-location base brings its own: stock 14 h = $1,680, no foundation added.
    expect(services.find((s) => s.name === FRANCHISE)).toMatchObject({ fromCents: 168_000, basis: "build" });
  });

  it("negative control: the same catalog with no rules lists every product at its own smallest job", async () => {
    const ids = catalogIds("sp5");
    await loadCatalog(t.db, "from-5", SOFTWARE_STUDIO_CATALOG, { ids, showInEstimator: true, settings: STUDIO_SETTINGS });
    const services = await startingPrices(t.db, "from-5");
    expect(services.map((s) => s.name)).toEqual([...FEATURES, LANGUAGES, CONNECTIONS, BASE]);
    expect(services.find((s) => s.name === CALENDAR)).toMatchObject({ fromCents: 36_000, from: "$360", basis: "item" });
  });
});
