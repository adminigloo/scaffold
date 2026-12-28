/**
 * instance.ts: createSearchConsole binds db/tables/config once and delegates
 * to the free functions — proved end to end (through a mocked fetch and a
 * real PGlite db) rather than by mocking the functions it wraps.
 */
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "./__tests__/pglite.js";
import { createSearchConsole } from "./instance.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createSearchConsole", () => {
  it("resolves config from an explicit object, not process.env, when given one", () => {
    const searchConsole = createSearchConsole({
      db: {} as never,
      config: { configured: false, missing: ["GSC_SERVICE_ACCOUNT_EMAIL", "GSC_PRIVATE_KEY", "GSC_PROPERTY"] },
    });
    expect(searchConsole.config).toEqual({ configured: false, missing: ["GSC_SERVICE_ACCOUNT_EMAIL", "GSC_PRIVATE_KEY", "GSC_PROPERTY"] });
  });

  it("pull() short-circuits without calling fetch when not configured", async () => {
    const t = await createTestDb();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const searchConsole = createSearchConsole({ db: t.db, tables: t.tables, config: { configured: false, missing: ["GSC_PROPERTY"] } });

    const summary = await searchConsole.pull();

    expect(summary).toEqual({ configured: false, missing: ["GSC_PROPERTY"] });
    expect(fetchSpy).not.toHaveBeenCalled();
    await t.close();
  });

  it("pull() and inspectUrls() use the bound db/tables/config", async () => {
    const t = await createTestDb();
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const config = { configured: true as const, email: "svc@project.iam.gserviceaccount.com", privateKey, property: "sc-domain:example.com" };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "test-token" }), { status: 200 });
      if (url.includes("searchAnalytics/query")) return new Response(JSON.stringify({ rows: [{ keys: ["https://example.com/", "example"], clicks: 1, impressions: 2, ctr: 0.5, position: 1 }] }), { status: 200 });
      if (url.includes("urlInspection/index:inspect")) return new Response(JSON.stringify({ inspectionResult: { indexStatusResult: { verdict: "PASS" } } }), { status: 200 });
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const searchConsole = createSearchConsole({ db: t.db, tables: t.tables, config });

    const pullSummary = await searchConsole.pull("2026-12-02");
    expect(pullSummary).toMatchObject({ configured: true, date: "2026-12-02", rowsInserted: 1 });

    const inspectSummary = await searchConsole.inspectUrls(["https://example.com/"]);
    expect(inspectSummary).toMatchObject({ configured: true, checked: 1, onGoogle: 1 });

    await t.close();
  });

  it("runCronStep() delegates to both steps and never throws", async () => {
    const t = await createTestDb();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    const searchConsole = createSearchConsole({
      db: t.db,
      tables: t.tables,
      config: { configured: true, email: "svc@project.iam.gserviceaccount.com", privateKey: "not-a-real-key", property: "sc-domain:example.com" },
    });

    const result = await searchConsole.runCronStep({ urls: [] });

    expect(result).toMatchObject({ pull: { error: expect.any(String) } });
    await t.close();
  });
});
