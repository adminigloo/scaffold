import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  ANALYTICS_PLATFORM_SITE,
  CONVERSION_MAX_AGE_MS,
  LINKEDIN_CONVERSION_MAX_AGE_MS,
  getAdTagIds,
  getServerConversionStatus,
  saveAdTagIds,
  sendServerConversion,
  type AdRequestFacts,
  type ServerConversionConfig,
  type ServerConversionInput,
} from "../server-conversions.js";
import { createTestDb, tenant } from "./pglite.js";

/**
 * The claim-before-send lock and retry against a REAL Postgres (PGlite): a
 * sale sent once, across a refresh or a race; a failed send retried only
 * past its lease and only so many times; skip rows final; a tenant's
 * conversion key never colliding with another tenant's identical key; the
 * admin status never leaking a secret's value; the admin-DB ad tag IDs
 * round-tripping through validation and the env fallback.
 */

const NOW = new Date("2026-12-01T12:00:00Z");

const ALLOWED: AdRequestFacts = {
  consent: "allowed",
  country: "US",
  gaClientId: "111.222",
  gaSessionId: null,
  fbp: "fb.1.1700000000000.abc",
  fbc: null,
  ttp: "ttp1",
  ttclid: null,
  liFatId: "AT-li-fat-id-value",
  userAgent: "ua",
  ip: "203.0.113.7",
};
const REFUSED: AdRequestFacts = { consent: "refused", country: "US", gaClientId: null, gaSessionId: null, fbp: null, fbc: null, ttp: null, ttclid: null, liFatId: null, userAgent: null, ip: null };

const FULL_CONFIG: ServerConversionConfig = {
  metaAccessToken: "meta-token",
  metaTestEventCode: null,
  tiktokAccessToken: "tiktok-token",
  tiktokTestEventCode: null,
  ga4ApiSecret: "ga4-secret",
  linkedinAccessToken: "linkedin-token",
};
const IDS = { meta: "123456789012", tiktok: "ABCDEFGHIJKLMNOPQRST", ga4: "G-ABC123XY", linkedin: { purchase: "104012", sign_up: "104013", lead: "104014" } };
/** Every `saveAdTagIds`/`toPublicAdIds`-shaped test object below needs these seven LinkedIn fields (four Insight Tag, three Conversions API — a separate set of ids, 0.10); spread this in to keep each call site short. */
const NO_LINKEDIN_AD_TAGS = {
  linkedinPartnerId: "",
  linkedinPurchaseConversionId: "",
  linkedinSignUpConversionId: "",
  linkedinLeadConversionId: "",
  linkedinPurchaseCapiConversionId: "",
  linkedinSignUpCapiConversionId: "",
  linkedinLeadCapiConversionId: "",
};

function baseInput(tenantId: string, overrides: Partial<ServerConversionInput> = {}): ServerConversionInput {
  return {
    tenantId,
    conversionKey: "order-1",
    kind: "purchase",
    eventId: "purchase-order-1",
    value: 10,
    currency: "USD",
    email: "buyer@example.com",
    facts: ALLOWED,
    ids: IDS,
    occurredAt: NOW,
    sourceUrl: "https://example.com/checkout/success", // 0.9.3: Meta now requires one for a "website" event — see the dedicated "no-source-url" tests below.
    ...overrides,
  };
}

/** A fetch stub: 200 OK with each platform's own accepted shape, unless told otherwise. */
function fetchStub(answer: (url: string) => { status: number; body: unknown } | null = () => null) {
  return (async (url: RequestInfo | URL): Promise<Response> => {
    const href = String(url);
    const given = answer(href);
    if (given) return new Response(JSON.stringify(given.body), { status: given.status });
    if (href.includes("facebook.com")) return new Response(JSON.stringify({ events_received: 1, fbtrace_id: "fb1" }), { status: 200 });
    if (href.includes("tiktok.com")) return new Response(JSON.stringify({ code: 0, request_id: "tt1" }), { status: 200 });
    if (href.includes("linkedin.com")) return new Response(null, { status: 201 }); // LinkedIn answers 201 Created with no documented success body
    return new Response(null, { status: 200 }); // GA4 (the Measurement Protocol answers 2xx with no useful body)
  }) as typeof fetch;
}

describe("sendServerConversion: idempotency, lease and retry", () => {
  it("sends once per platform, and a second call for the same conversion sends nothing again", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    let calls = 0;
    const counting: typeof fetch = async (...args) => {
      calls += 1;
      return fetchStub()(...args);
    };
    const first = await sendServerConversion(db, baseInput(t), { now: NOW, config: FULL_CONFIG, fetchFn: counting });
    expect(first).toEqual([
      { platform: "meta", status: "sent" },
      { platform: "tiktok", status: "sent" },
      { platform: "ga4", status: "sent" },
      { platform: "linkedin", status: "sent" },
    ]);
    expect(calls).toBe(4);
    const second = await sendServerConversion(db, baseInput(t), { now: new Date(NOW.getTime() + 1000), config: FULL_CONFIG, fetchFn: counting });
    expect(second).toEqual([
      { platform: "meta", status: "skipped", skipReason: null },
      { platform: "tiktok", status: "skipped", skipReason: null },
      { platform: "ga4", status: "skipped", skipReason: null },
      { platform: "linkedin", status: "skipped", skipReason: null },
    ]);
    expect(calls).toBe(4); // no new network calls at all
    await close();
  });

  it("two tenants with the SAME conversionKey never collide (the critics' fix: tenantId is part of the unique key)", async () => {
    const { db, close } = await createTestDb();
    const a = tenant("a");
    const b = tenant("b");
    const outcomeA = await sendServerConversion(db, baseInput(a, { conversionKey: "shared-key" }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    const outcomeB = await sendServerConversion(db, baseInput(b, { conversionKey: "shared-key" }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(outcomeA.every((o) => o.status === "sent")).toBe(true);
    expect(outcomeB.every((o) => o.status === "sent")).toBe(true); // tenant b's identical key is NOT treated as already sent
    const rows = await db.select().from((await import("../schema.js")).analyticsAdConversions);
    expect(rows).toHaveLength(8); // 4 platforms x 2 tenants, not deduplicated across tenants
    await close();
  });

  it("a failed send is retried after its lease, up to MAX_SEND_ATTEMPTS, then stays failed", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const failing = fetchStub(() => ({ status: 500, body: { error: { message: "server error" } } }));
    const attempt1 = await sendServerConversion(db, baseInput(t), { now: NOW, config: FULL_CONFIG, fetchFn: failing });
    expect(attempt1.every((o) => o.status === "failed")).toBe(true);
    // Immediately again: still leased (SEND_LEASE_MS hasn't passed), so nothing sends and nothing is retried.
    const tooSoon = await sendServerConversion(db, baseInput(t), { now: new Date(NOW.getTime() + 1000), config: FULL_CONFIG, fetchFn: failing });
    expect(tooSoon.every((o) => o.status === "skipped" && o.skipReason === null)).toBe(true);
    // Past the lease: retried, still failing (attempt 2 of 3).
    const afterLease = new Date(NOW.getTime() + 31_000);
    const retried = await sendServerConversion(db, baseInput(t), { now: afterLease, config: FULL_CONFIG, fetchFn: failing });
    expect(retried.every((o) => o.status === "failed")).toBe(true);
    // One more retry succeeds (attempt 3 of 3, the last allowed).
    const thirdTry = new Date(afterLease.getTime() + 31_000);
    const succeeded = await sendServerConversion(db, baseInput(t), { now: thirdTry, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(succeeded.every((o) => o.status === "sent")).toBe(true);
    await close();
  });

  it("no-consent, no-public-id and no-secret are each recorded, and never retried (final)", async () => {
    const { db, close } = await createTestDb();
    const t1 = tenant();
    const refused = await sendServerConversion(db, baseInput(t1, { facts: REFUSED }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(refused).toEqual([
      { platform: "meta", status: "skipped", skipReason: "no-consent" },
      { platform: "tiktok", status: "skipped", skipReason: "no-consent" },
      { platform: "ga4", status: "skipped", skipReason: "no-consent" },
      { platform: "linkedin", status: "skipped", skipReason: "no-consent" },
    ]);

    const t2 = tenant();
    const noIds = await sendServerConversion(db, baseInput(t2, { ids: {} }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(noIds.every((o) => o.status === "skipped" && o.skipReason === "no-public-id")).toBe(true);

    const t3 = tenant();
    const noSecrets = await sendServerConversion(db, baseInput(t3), {
      now: NOW,
      config: { metaAccessToken: null, metaTestEventCode: null, tiktokAccessToken: null, tiktokTestEventCode: null, ga4ApiSecret: null, linkedinAccessToken: null },
      fetchFn: fetchStub(),
    });
    expect(noSecrets.every((o) => o.status === "skipped" && o.skipReason === "no-secret")).toBe(true);

    // Calling again with the same (still refused) facts recomputes the same, final answer — a skip row is never claimed or retried.
    const again = await sendServerConversion(db, baseInput(t1, { facts: REFUSED }), { now: new Date(NOW.getTime() + 1000), config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(again).toHaveLength(4);
    expect(again.every((o) => o.status === "skipped" && o.skipReason === "no-consent")).toBe(true);
    await close();
  });

  it("internal-or-test and too-old skip every platform without looking at consent or ids at all", async () => {
    const { db, close } = await createTestDb();
    const t1 = tenant();
    const internal = await sendServerConversion(db, baseInput(t1, { internalOrTest: true, ids: {}, facts: REFUSED }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(internal.every((o) => o.status === "skipped" && o.skipReason === "internal-or-test")).toBe(true);

    // Past Meta's 7 days: Meta, TikTok and GA4 are too old; LinkedIn (90 days, 0.10.1) still sends.
    const t2 = tenant();
    const old = new Date(NOW.getTime() - CONVERSION_MAX_AGE_MS - 1000);
    const tooOld = await sendServerConversion(db, baseInput(t2, { occurredAt: old }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(tooOld.filter((o) => o.platform !== "linkedin").every((o) => o.status === "skipped" && o.skipReason === "too-old")).toBe(true);
    expect(tooOld.find((o) => o.platform === "linkedin")).toEqual({ platform: "linkedin", status: "sent" });

    // Past LinkedIn's 90 days: every platform is too old.
    const t3 = tenant();
    const ancient = new Date(NOW.getTime() - LINKEDIN_CONVERSION_MAX_AGE_MS - 1000);
    const allTooOld = await sendServerConversion(db, baseInput(t3, { occurredAt: ancient }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(allTooOld.every((o) => o.status === "skipped" && o.skipReason === "too-old")).toBe(true);
    await close();
  });

  it("0.10.1: a platform the app doesn't use at all (no public id AND no secret) leaves no row, though its outcome still says why", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const { linkedin: _unused, ...idsWithoutLinkedIn } = IDS;
    const outcomes = await sendServerConversion(db, baseInput(t, { ids: idsWithoutLinkedIn }), { now: NOW, config: { ...FULL_CONFIG, linkedinAccessToken: null }, fetchFn: fetchStub() });
    expect(outcomes.find((o) => o.platform === "linkedin")).toEqual({ platform: "linkedin", status: "skipped", skipReason: "no-public-id" });
    const rows = await db.select().from((await import("../schema.js")).analyticsAdConversions);
    expect(rows.map((r) => r.platform).sort()).toEqual(["ga4", "meta", "tiktok"]);
    // With its token set but no id, it IS recorded: that's a half-configured platform worth seeing.
    const t2 = tenant();
    await sendServerConversion(db, baseInput(t2, { ids: idsWithoutLinkedIn }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    const rows2 = (await db.select().from((await import("../schema.js")).analyticsAdConversions)).filter((r) => r.tenantId === t2);
    expect(rows2.find((r) => r.platform === "linkedin")).toMatchObject({ status: "skipped", skipReason: "no-public-id" });
    await close();
  });

  it("never throws — an unreachable network becomes a 'failed' outcome, not an exception", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const brokenFetch: typeof fetch = async () => {
      throw new Error("network down");
    };
    await expect(sendServerConversion(db, baseInput(t), { now: NOW, config: FULL_CONFIG, fetchFn: brokenFetch })).resolves.toEqual([
      { platform: "meta", status: "failed", error: "Couldn't reach Meta: network down" },
      { platform: "tiktok", status: "failed", error: "Couldn't reach TikTok: network down" },
      { platform: "ga4", status: "failed", error: "Couldn't reach GA4: network down" },
      { platform: "linkedin", status: "failed", error: "Couldn't reach LinkedIn: network down" },
    ]);
    await close();
  });

  it("GA4 with no client id anywhere is recorded failed, not sent under a made-up visitor", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const noGaCookie: AdRequestFacts = { ...ALLOWED, gaClientId: null };
    const outcomes = await sendServerConversion(db, baseInput(t, { facts: noGaCookie }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    const ga4 = outcomes.find((o) => o.platform === "ga4")!;
    expect(ga4.status).toBe("failed");
    await close();
  });

  it("0.10.1: LinkedIn with no user identifier at all (no li_fat_id, matching off) is a final skip, never a failed send that retries", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const noIdentifier: AdRequestFacts = { ...ALLOWED, liFatId: null };
    let linkedinCalls = 0;
    const counting: typeof fetch = async (url, init) => {
      if (String(url).includes("linkedin.com")) linkedinCalls += 1;
      return fetchStub()(url, init);
    };
    const outcomes = await sendServerConversion(db, baseInput(t, { facts: noIdentifier, email: null }), { now: NOW, config: FULL_CONFIG, fetchFn: counting });
    expect(outcomes.find((o) => o.platform === "linkedin")).toEqual({ platform: "linkedin", status: "skipped", skipReason: "no-identifier" });
    const rows = await db.select().from((await import("../schema.js")).analyticsAdConversions);
    expect(rows.find((r) => r.platform === "linkedin")).toMatchObject({ status: "skipped", skipReason: "no-identifier" });
    // Past the lease, nothing is retried: the skip is final.
    await sendServerConversion(db, baseInput(t, { facts: noIdentifier, email: null }), { now: new Date(NOW.getTime() + 60_000), config: FULL_CONFIG, fetchFn: counting });
    expect(linkedinCalls).toBe(0);
    await close();
  });

  it("LinkedIn skips with no-public-id for a kind that has no conversion rule id of its own, even though other kinds do", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const outcomes = await sendServerConversion(db, baseInput(t, { kind: "lead", eventId: "lead-order-1", ids: { ...IDS, linkedin: { purchase: "104012" } } }), {
      now: NOW,
      config: FULL_CONFIG,
      fetchFn: fetchStub(),
    });
    const linkedin = outcomes.find((o) => o.platform === "linkedin")!;
    expect(linkedin).toEqual({ platform: "linkedin", status: "skipped", skipReason: "no-public-id" });
    await close();
  });
});

describe("0.9.3: Meta requires a source URL; GA4 never double-counts a copy the browser also sends", () => {
  it('REGRESSION: with no sourceUrl at all, Meta is skipped "no-source-url" — TikTok and GA4 are unaffected', async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const outcomes = await sendServerConversion(db, baseInput(t, { sourceUrl: undefined }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(outcomes.find((o) => o.platform === "meta")).toEqual({ platform: "meta", status: "skipped", skipReason: "no-source-url" });
    expect(outcomes.find((o) => o.platform === "tiktok")!.status).toBe("sent");
    expect(outcomes.find((o) => o.platform === "ga4")!.status).toBe("sent");
    await close();
  });

  it("with a sourceUrl, Meta sends normally", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const outcomes = await sendServerConversion(db, baseInput(t), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(outcomes.find((o) => o.platform === "meta")!.status).toBe("sent");
    await close();
  });

  it('REGRESSION: a "lead" with no webhookOnly is skipped for GA4 ("ga4-double-count") — a real browser copy of the same lead would otherwise be counted twice', async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const outcomes = await sendServerConversion(db, baseInput(t, { kind: "lead", eventId: "lead-1", conversionKey: "lead-1" }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(outcomes.find((o) => o.platform === "ga4")).toEqual({ platform: "ga4", status: "skipped", skipReason: "ga4-double-count" });
    // Meta and TikTok dedupe by event id either way, so they still send.
    expect(outcomes.find((o) => o.platform === "meta")!.status).toBe("sent");
    expect(outcomes.find((o) => o.platform === "tiktok")!.status).toBe("sent");
    await close();
  });

  it('webhookOnly: true lets GA4 send a "lead"/"sign_up" — there is no browser copy to double with', async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const outcomes = await sendServerConversion(db, baseInput(t, { kind: "sign_up", eventId: "sign_up-1", conversionKey: "sign_up-1", webhookOnly: true }), {
      now: NOW,
      config: FULL_CONFIG,
      fetchFn: fetchStub(),
    });
    expect(outcomes.find((o) => o.platform === "ga4")!.status).toBe("sent");
    await close();
  });

  it('a "purchase" always sends to GA4 regardless of webhookOnly — transaction_id is its own dedupe key', async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const outcomes = await sendServerConversion(db, baseInput(t, { kind: "purchase" }), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    expect(outcomes.find((o) => o.platform === "ga4")!.status).toBe("sent");
    await close();
  });
});

describe("0.9.3: Meta's access token travels in the POST body, never the URL", () => {
  it("the request URL carries no access_token, and the token sits in the JSON body instead", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> | null = null;
    const capturing: typeof fetch = async (url, init) => {
      const href = String(url);
      if (href.includes("facebook.com")) {
        capturedUrl = href;
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ events_received: 1, fbtrace_id: "fb1" }), { status: 200 });
      }
      return fetchStub()(url, init);
    };
    await sendServerConversion(db, baseInput(t), { now: NOW, config: FULL_CONFIG, fetchFn: capturing });
    expect(capturedUrl).toBe("https://graph.facebook.com/v25.0/123456789012/events");
    expect(capturedUrl).not.toContain("meta-token");
    expect(capturedBody).not.toBeNull();
    expect((capturedBody as unknown as Record<string, unknown>).access_token).toBe("meta-token");
    await close();
  });

  it("REGRESSION: GA4's api_secret still travels in its request URL (Google's Measurement Protocol gives it no other way) — a network error echoing that URL back must never surface the secret in the stored/reported error", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    // A realistic stand-in for a network layer that names the URL it failed
    // to reach — GA4's own URL is the one of the three that still carries a
    // secret (as a query param), so this is the one real leak path left.
    const brokenFetch: typeof fetch = async (url) => {
      throw new Error(`network down while fetching ${String(url)}`);
    };
    const outcomes = await sendServerConversion(db, baseInput(t), { now: NOW, config: FULL_CONFIG, fetchFn: brokenFetch });
    const ga4 = outcomes.find((o) => o.platform === "ga4")!;
    expect(ga4.status).toBe("failed");
    expect((ga4 as { error: string }).error).not.toContain("ga4-secret");
    expect((ga4 as { error: string }).error).toContain("[redacted]");
    // Also stored in the row, not only in the returned outcome.
    const status = await getServerConversionStatus(db, t, { config: FULL_CONFIG, ids: IDS });
    expect(JSON.stringify(status)).not.toContain("ga4-secret");
    await close();
  });
});

describe("getServerConversionStatus: never leaks a secret's value", () => {
  it("reports set/unset for each token, the public id and the test-event-code flag, plus the recent rows", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    await sendServerConversion(db, baseInput(t), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    const status = await getServerConversionStatus(db, t, { config: { ...FULL_CONFIG, metaTestEventCode: "TEST999" }, ids: IDS });
    const asText = JSON.stringify(status);
    expect(asText).not.toContain("meta-token");
    expect(asText).not.toContain("tiktok-token");
    expect(asText).not.toContain("ga4-secret");
    expect(asText).not.toContain("TEST999");
    const meta = status.platforms.find((p) => p.platform === "meta")!;
    expect(meta).toEqual({ platform: "meta", tokenEnvVar: "META_CAPI_ACCESS_TOKEN", tokenSet: true, publicIdSet: true, testCodeSet: true });
    const linkedin = status.platforms.find((p) => p.platform === "linkedin")!;
    expect(linkedin).toEqual({ platform: "linkedin", tokenEnvVar: "LINKEDIN_CAPI_ACCESS_TOKEN", tokenSet: true, publicIdSet: true, testCodeSet: false });
    expect(status.recent).toHaveLength(4);
    expect(status.recent.every((row) => row.status === "sent")).toBe(true);
    await close();
  });

  it("another tenant's rows never show up", async () => {
    const { db, close } = await createTestDb();
    const t1 = tenant();
    const t2 = tenant();
    await sendServerConversion(db, baseInput(t1), { now: NOW, config: FULL_CONFIG, fetchFn: fetchStub() });
    const status = await getServerConversionStatus(db, t2, { config: FULL_CONFIG });
    expect(status.recent).toHaveLength(0);
    await close();
  });
});

describe("getAdTagIds / saveAdTagIds: the admin-DB ad tag IDs, env fallback, re-validated", () => {
  it("with no row at all, falls back field by field to the environment — ONLY for a caller that opts in (0.9.3: never for an arbitrary tenant id by default)", async () => {
    const { db, close } = await createTestDb();
    const ids = await getAdTagIds(db, tenant(), { env: { NEXT_PUBLIC_META_PIXEL_ID: "123456789012", NEXT_PUBLIC_GOOGLE_TAG_ID: "G-ABC123XY" }, envFallback: true });
    expect(ids.metaPixelId).toBe("123456789012");
    expect(ids.ga4MeasurementId).toBe("G-ABC123XY");
    expect(ids.tiktokPixelId).toBeNull();
    await close();
  });

  it('0.9.3 REGRESSION: a customer tenant (no envFallback option at all) gets NO env fallback — before this fix, ANY tenant with no row inherited the deployment\'s own env-configured pixel IDs', async () => {
    const { db, close } = await createTestDb();
    const ids = await getAdTagIds(db, tenant(), { env: { NEXT_PUBLIC_META_PIXEL_ID: "123456789012", NEXT_PUBLIC_GOOGLE_TAG_ID: "G-ABC123XY", NEXT_PUBLIC_TIKTOK_PIXEL_ID: "ABCDEFGHIJKLMNOPQRST" } });
    expect(ids.metaPixelId).toBeNull();
    expect(ids.ga4MeasurementId).toBeNull();
    expect(ids.tiktokPixelId).toBeNull();
    await close();
  });

  it("the platform's own site tenant (ANALYTICS_PLATFORM_SITE) gets env fallback AUTOMATICALLY, with no option needed", async () => {
    const { db, close } = await createTestDb();
    const ids = await getAdTagIds(db, ANALYTICS_PLATFORM_SITE, { env: { NEXT_PUBLIC_META_PIXEL_ID: "123456789012" } });
    expect(ids.metaPixelId).toBe("123456789012");
    await close();
  });

  it("0.9.3: for the site tenant, a SAVED id for one of the five platform fields is used only when that platform's env var is ALSO set — otherwise the browser pixel never loaded and the privacy page never named it, so the server must not send to it either", async () => {
    const { db, close } = await createTestDb();
    const t = ANALYTICS_PLATFORM_SITE;
    await saveAdTagIds(db, t, {
      metaPixelId: "123456789012",
      ga4MeasurementId: "",
      googleAdsId: "",
      googleAdsPurchaseLabel: "",
      googleAdsSignUpLabel: "",
      googleAdsLeadLabel: "",
      tiktokPixelId: "ABCDEFGHIJKLMNOPQRST",
      pinterestTagId: "",
      ...NO_LINKEDIN_AD_TAGS,
    });
    // No env at all for either platform: both saved ids are gated off.
    const noEnv = await getAdTagIds(db, t, { env: {} });
    expect(noEnv.metaPixelId).toBeNull();
    expect(noEnv.tiktokPixelId).toBeNull();
    // Once NEXT_PUBLIC_META_PIXEL_ID exists (any value — the browser pixel is
    // now loading for Meta), the SAVED Meta id is used; TikTok, still with
    // no env var at all, stays gated off even though it has its own saved id.
    const metaEnvOnly = await getAdTagIds(db, t, { env: { NEXT_PUBLIC_META_PIXEL_ID: "999999999999" } });
    expect(metaEnvOnly.metaPixelId).toBe("123456789012"); // the saved id, not the env placeholder
    expect(metaEnvOnly.tiktokPixelId).toBeNull();
    await close();
  });

  it("0.9.3: the Google Ads conversion LABEL fields are never env-gated (they have no env var or browser tag of their own)", async () => {
    const { db, close } = await createTestDb();
    const t = ANALYTICS_PLATFORM_SITE;
    await saveAdTagIds(db, t, {
      metaPixelId: "",
      ga4MeasurementId: "",
      googleAdsId: "AW-123456789",
      googleAdsPurchaseLabel: "AbCdEf",
      googleAdsSignUpLabel: "",
      googleAdsLeadLabel: "",
      tiktokPixelId: "",
      pinterestTagId: "",
      ...NO_LINKEDIN_AD_TAGS,
    });
    // No NEXT_PUBLIC_GOOGLE_TAG_ID at all: googleAdsId (browser-gated) is nulled, so the label — which needs it — is null too, but NOT because the label itself was gated.
    const noEnv = await getAdTagIds(db, t, { env: {} });
    expect(noEnv.googleAdsId).toBeNull();
    expect(noEnv.googleAdsPurchaseLabel).toBeNull();
    // With the matching env var set, googleAdsId survives and the label rides along — read straight from the row, gated by nothing of its own.
    const withEnv = await getAdTagIds(db, t, { env: { NEXT_PUBLIC_GOOGLE_TAG_ID: "AW-999999999" } });
    expect(withEnv.googleAdsId).toBe("AW-123456789");
    expect(withEnv.googleAdsPurchaseLabel).toBe("AbCdEf");
    await close();
  });

  it("0.10: every LinkedIn id, the Conversions API's server-only ones included, counts for the site only once NEXT_PUBLIC_LINKEDIN_PARTNER_ID is set", async () => {
    const { db, close } = await createTestDb();
    const t = ANALYTICS_PLATFORM_SITE;
    const saved = await saveAdTagIds(db, t, {
      metaPixelId: "",
      ga4MeasurementId: "",
      googleAdsId: "",
      googleAdsPurchaseLabel: "",
      googleAdsSignUpLabel: "",
      googleAdsLeadLabel: "",
      tiktokPixelId: "",
      pinterestTagId: "",
      ...NO_LINKEDIN_AD_TAGS,
      linkedinPartnerId: "1234567",
      linkedinPurchaseConversionId: "104012",
      linkedinPurchaseCapiConversionId: "204012",
    });
    expect(saved).toEqual({ ok: true, errors: {} });
    // The Insight Tag and the privacy row key off the Partner ID's env var: without it, no LinkedIn id survives, so no server send can reach LinkedIn.
    const noEnv = await getAdTagIds(db, t, { env: {} });
    expect(noEnv.linkedinPartnerId).toBeNull();
    expect(noEnv.linkedinPurchaseConversionId).toBeNull();
    expect(noEnv.linkedinPurchaseCapiConversionId).toBeNull();
    // A Conversions API id's own env var doesn't switch LinkedIn on by itself.
    const capiEnvOnly = await getAdTagIds(db, t, { env: { LINKEDIN_PURCHASE_CAPI_CONVERSION_ID: "999999" } });
    expect(capiEnvOnly.linkedinPurchaseCapiConversionId).toBeNull();
    // With the Partner ID's env var set, the SAVED ids are used.
    const withEnv = await getAdTagIds(db, t, { env: { NEXT_PUBLIC_LINKEDIN_PARTNER_ID: "7654321" } });
    expect(withEnv.linkedinPartnerId).toBe("1234567");
    expect(withEnv.linkedinPurchaseConversionId).toBe("104012");
    expect(withEnv.linkedinPurchaseCapiConversionId).toBe("204012");
    // A customer tenant (no env fallback) is trusted on its own row alone.
    const customer = tenant();
    await saveAdTagIds(db, customer, {
      metaPixelId: "", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "",
      ...NO_LINKEDIN_AD_TAGS,
      linkedinPartnerId: "1234567",
      linkedinPurchaseCapiConversionId: "204012",
    });
    const customerIds = await getAdTagIds(db, customer, { env: {} });
    expect(customerIds.linkedinPurchaseCapiConversionId).toBe("204012");
    await close();
  });

  it("saveAdTagIds refuses a bad value and writes nothing", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const result = await saveAdTagIds(db, t, { metaPixelId: "not-digits", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", ...NO_LINKEDIN_AD_TAGS });
    expect(result.ok).toBe(false);
    expect(result.errors.metaPixelId).toBeDefined();
    const ids = await getAdTagIds(db, t, { env: {} });
    expect(ids.metaPixelId).toBeNull();
    await close();
  });

  it("a saved row beats the environment field by field, and upserting again replaces it (not appends) — envFallback opted in", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    await saveAdTagIds(db, t, { metaPixelId: "123456789012", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", ...NO_LINKEDIN_AD_TAGS }, { updatedBy: "owner@example.com" });
    const first = await getAdTagIds(db, t, { env: { NEXT_PUBLIC_META_PIXEL_ID: "999999999999", NEXT_PUBLIC_TIKTOK_PIXEL_ID: "ABCDEFGHIJKLMNOPQRST" }, envFallback: true });
    expect(first.metaPixelId).toBe("123456789012"); // the DB row wins over env for the field it set
    expect(first.tiktokPixelId).toBe("ABCDEFGHIJKLMNOPQRST"); // env still fills in the field the row left blank
    await saveAdTagIds(db, t, { metaPixelId: "222222222222", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", ...NO_LINKEDIN_AD_TAGS });
    const second = await getAdTagIds(db, t, { env: {} });
    expect(second.metaPixelId).toBe("222222222222");
    const rows = await db.select().from((await import("../schema.js")).analyticsAdTags).where(eq((await import("../schema.js")).analyticsAdTags.tenantId, t));
    expect(rows).toHaveLength(1); // upserted, not a second row
    await close();
  });

  it("nonProduction nulls out every id even with a saved row", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    await saveAdTagIds(db, t, { metaPixelId: "123456789012", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", ...NO_LINKEDIN_AD_TAGS });
    const ids = await getAdTagIds(db, t, { nonProduction: true });
    expect(ids.metaPixelId).toBeNull();
    await close();
  });

  it("saves and round-trips all three Google Ads conversion labels (purchase, sign-up, lead) beside the Ads id", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const result = await saveAdTagIds(db, t, {
      metaPixelId: "",
      ga4MeasurementId: "",
      googleAdsId: "AW-123456789",
      googleAdsPurchaseLabel: "AbCdEf",
      googleAdsSignUpLabel: "GhIjKl",
      googleAdsLeadLabel: "MnOpQr",
      tiktokPixelId: "",
      pinterestTagId: "", ...NO_LINKEDIN_AD_TAGS,
    });
    expect(result.ok).toBe(true);
    const ids = await getAdTagIds(db, t, { env: {} });
    expect(ids.googleAdsId).toBe("AW-123456789");
    expect(ids.googleAdsPurchaseLabel).toBe("AbCdEf");
    expect(ids.googleAdsSignUpLabel).toBe("GhIjKl");
    expect(ids.googleAdsLeadLabel).toBe("MnOpQr");
    await close();
  });

  it("saveAdTagIds refuses a sign-up or lead label with no Google Ads id, and writes nothing", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const result = await saveAdTagIds(db, t, {
      metaPixelId: "",
      ga4MeasurementId: "",
      googleAdsId: "",
      googleAdsPurchaseLabel: "",
      googleAdsSignUpLabel: "GhIjKl",
      googleAdsLeadLabel: "",
      tiktokPixelId: "",
      pinterestTagId: "", ...NO_LINKEDIN_AD_TAGS,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.googleAdsSignUpLabel).toBeDefined();
    const ids = await getAdTagIds(db, t, { env: {} });
    expect(ids.googleAdsSignUpLabel).toBeNull();
    await close();
  });

  it("sendHashedEmail defaults to false for a tenant that never saved a row", async () => {
    const { db, close } = await createTestDb();
    const ids = await getAdTagIds(db, tenant(), { env: {} });
    expect(ids.sendHashedEmail).toBe(false);
    await close();
  });

  it("sendHashedEmail is false under nonProduction even when the saved row turned it on", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    await saveAdTagIds(
      db,
      t,
      { metaPixelId: "", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", ...NO_LINKEDIN_AD_TAGS },
      { sendHashedEmail: true },
    );
    expect((await getAdTagIds(db, t, { env: {} })).sendHashedEmail).toBe(true);
    expect((await getAdTagIds(db, t, { env: {}, nonProduction: true })).sendHashedEmail).toBe(false);
    await close();
  });
});

describe("sendServerConversion: hashed email is opt-in end to end (db-resolved sendHashedEmail -> the actual HTTP body)", () => {
  /** Captures each request's JSON body, keyed by host, instead of asserting on it blind. */
  function capturingFetch(bodies: Record<string, unknown>) {
    return (async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const href = String(url);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (href.includes("facebook.com")) {
        bodies.meta = body;
        return new Response(JSON.stringify({ events_received: 1, fbtrace_id: "fb1" }), { status: 200 });
      }
      if (href.includes("tiktok.com")) {
        bodies.tiktok = body;
        return new Response(JSON.stringify({ code: 0, request_id: "tt1" }), { status: 200 });
      }
      if (href.includes("linkedin.com")) {
        bodies.linkedin = body;
        return new Response(null, { status: 201 });
      }
      return new Response(null, { status: 200 });
    }) as typeof fetch;
  }

  it("a tenant with sendHashedEmail: true (the saved row) gets em/ip/ua in Meta, TikTok and LinkedIn's actual request bodies — li_fat_id rides along either way", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    await saveAdTagIds(
      db,
      t,
      { metaPixelId: "", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", ...NO_LINKEDIN_AD_TAGS },
      { sendHashedEmail: true },
    );
    const { sendHashedEmail } = await getAdTagIds(db, t, { env: {} });
    const bodies: Record<string, unknown> = {};
    await sendServerConversion(db, { ...baseInput(t), sendHashedEmail }, { now: NOW, config: FULL_CONFIG, fetchFn: capturingFetch(bodies) });
    const metaEvent = (bodies.meta as { data: Array<Record<string, unknown>> }).data[0]!;
    expect((metaEvent.user_data as Record<string, unknown>).em).toBeDefined();
    expect((metaEvent.user_data as Record<string, unknown>).client_ip_address).toBe("203.0.113.7");
    const tiktokEvent = (bodies.tiktok as { data: Array<Record<string, unknown>> }).data[0]!;
    expect((tiktokEvent.user as Record<string, unknown>).email).toBeDefined();
    const linkedinUserIds = (bodies.linkedin as { user: { userIds: Array<Record<string, string>> } }).user.userIds;
    expect(linkedinUserIds.find((u) => u.idType === "SHA256_EMAIL")).toBeDefined();
    expect(linkedinUserIds).toContainEqual({ idType: "LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID", idValue: "AT-li-fat-id-value" });
    await close();
  });

  it("a tenant that never turned the switch on (the default) sends no em/ip/ua to any platform, but LinkedIn's li_fat_id still rides along", async () => {
    const { db, close } = await createTestDb();
    const t = tenant();
    const { sendHashedEmail } = await getAdTagIds(db, t, { env: {} }); // no row saved at all: false
    expect(sendHashedEmail).toBe(false);
    const bodies: Record<string, unknown> = {};
    await sendServerConversion(db, { ...baseInput(t), sendHashedEmail }, { now: NOW, config: FULL_CONFIG, fetchFn: capturingFetch(bodies) });
    const metaEvent = (bodies.meta as { data: Array<Record<string, unknown>> }).data[0]!;
    expect((metaEvent.user_data as Record<string, unknown>).em).toBeUndefined();
    expect((metaEvent.user_data as Record<string, unknown>).client_ip_address).toBeUndefined();
    const tiktokEvent = (bodies.tiktok as { data: Array<Record<string, unknown>> }).data[0]!;
    expect((tiktokEvent.user as Record<string, unknown>).email).toBeUndefined();
    const linkedinUserIds = (bodies.linkedin as { user: { userIds: Array<Record<string, string>> } }).user.userIds;
    expect(linkedinUserIds.find((u) => u.idType === "SHA256_EMAIL")).toBeUndefined();
    expect(linkedinUserIds).toContainEqual({ idType: "LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID", idValue: "AT-li-fat-id-value" });
    await close();
  });
});
