import { describe, expect, it } from "vitest";
import * as ads from "../ads.js";
import { adRuleFor as sharedAdRuleFor, AD_CHOICE_COOKIE as SHARED_COOKIE, adEventId as sharedEventId } from "../ad-shared.js";
import { AD_TAG_FIELD_RULES, adTagFieldErrors, NO_AD_TAG_IDS, toGoogleAdsConversions, toLinkedInCapiConversions, toLinkedInConversions, toPublicAdIds } from "../ad-tags.js";
import {
  AD_AUTO_ALLOW_COOKIE,
  AD_CHOICE_COOKIE,
  adCookieValue,
  adEventId,
  adRequestFacts,
  adRuleFor,
  ANALYTICS_PLATFORM_SITE,
  buildGa4Payload,
  buildLinkedInPayload,
  buildMetaPayload,
  buildTikTokPayload,
  clientIp,
  conversionGateReason,
  CONVERSION_MAX_AGE_MS,
  envAdTagIds,
  eventTimeSeconds,
  ga4MeasurementIdFromTag,
  gaClientIdFor,
  gaClientIdOf,
  gaSessionIdOf,
  hashEmail,
  META_API_VERSION,
  metaEventsUrl,
  linkedinConversionUrn,
  parseCookieHeader,
  platformSkipReason,
  readGa4Response,
  readLinkedInResponse,
  readMetaResponse,
  readTikTokResponse,
  sha256Hex,
  type AdRequestFacts,
  type ServerConversionInput,
} from "../server-conversions.js";

/** A minimal `HeaderSource` from a plain object, like a test request's headers. */
function headers(values: Readonly<Record<string, string>>): { get(name: string): string | null } {
  const lower = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name) => lower.get(name.toLowerCase()) ?? null };
}

const NOW = new Date("2026-12-01T12:00:00Z");

describe("the shared pieces never drift (./ad-shared, re-exported by both ./ads and ./server-conversions)", () => {
  it("AD_CHOICE_COOKIE is the exact same value and reference everywhere", () => {
    expect(AD_CHOICE_COOKIE).toBe("kit_ads");
    expect(ads.AD_CHOICE_COOKIE).toBe(AD_CHOICE_COOKIE);
    expect(SHARED_COOKIE).toBe(AD_CHOICE_COOKIE);
  });

  it("adEventId is the identical function, reachable from ./ads, ./ad-shared and ./server-conversions", () => {
    expect(adEventId).toBe(sharedEventId);
    expect(ads.adEventId).toBe(adEventId);
    expect(adEventId("purchase", "TC-10042")).toBe("purchase-TC-10042");
    expect(adEventId("sign_up", 7)).toBe("sign_up-7");
  });

  it("server-conversions' adRuleFor (the pure core) agrees with ./ads' browser-facing adRuleFor whenever a timeZone is given explicitly", () => {
    expect(adRuleFor).toBe(sharedAdRuleFor);
    const cases: Array<{ country?: string | null; timeZone?: string | null }> = [
      { country: "US" },
      { country: "us" },
      { country: "CA" },
      { country: "GB" },
      { country: null, timeZone: "America/Denver" },
      { country: null, timeZone: "Europe/London" },
      { country: null, timeZone: null },
      // {} is deliberately excluded: ./ads' adRuleFor then falls back to
      // THIS BROWSER's own time zone (there is none to fall back to on a
      // server), which is exactly the one behaviour the wrapper adds over
      // the shared pure core — see its own doc comment in ads.tsx.
    ];
    for (const input of cases) expect(ads.adRuleFor(input)).toBe(adRuleFor(input));
  });
});

describe("adRequestFacts: the consent matrix", () => {
  it("0.9.3 REGRESSION: a US country header ALONE, with no cookie at all, is now PENDING, never auto-allowed — the server no longer guesses from the country header when the browser hasn't recorded a decision", () => {
    const facts = adRequestFacts(headers({ cookie: "_ga=GA1.1.111222333.1700000000; _fbp=fb.1.1700000000000.123", "x-vercel-ip-country": "US" }));
    expect(facts.consent).toBe("pending");
    // "pending" reads nothing: no ids, no ip, even though the cookie above has some.
    expect(facts.gaClientId).toBeNull();
  });

  it(`an explicit "${AD_AUTO_ALLOW_COOKIE}" cookie (written by <AdTags> the moment it auto-loaded the tags) is allowed, even with no country at all`, () => {
    const facts = adRequestFacts(headers({ cookie: `${AD_AUTO_ALLOW_COOKIE}=1; _ga=GA1.1.111222333.1700000000` }), { country: undefined });
    expect(facts.consent).toBe("allowed");
    expect(facts.gaClientId).toBe("111222333.1700000000");
    expect(facts.country).toBeNull();
  });

  it("the auto-allow cookie is ignored once an explicit kit_ads cookie exists — an explicit denial still wins", () => {
    const facts = adRequestFacts(headers({ cookie: `${AD_AUTO_ALLOW_COOKIE}=1; kit_ads=denied` }));
    expect(facts.consent).toBe("refused");
  });

  it("a tampered/oversized auto-allow cookie value is never trusted as an allow", () => {
    const facts = adRequestFacts(headers({ cookie: `${AD_AUTO_ALLOW_COOKIE}=${"x".repeat(600)}` }));
    expect(facts.consent).toBe("pending");
  });

  it("EU/other country, no cookie: pending (opt-in, not yet answered) — never refused outright", () => {
    const facts = adRequestFacts(headers({ "x-vercel-ip-country": "DE" }));
    expect(facts.consent).toBe("pending");
    expect(facts.gaClientId).toBeNull();
    expect(facts.ip).toBeNull();
  });

  it('a saved "granted" cookie allows regardless of country', () => {
    const facts = adRequestFacts(headers({ cookie: "kit_ads=granted", "x-vercel-ip-country": "DE" }));
    expect(facts.consent).toBe("allowed");
  });

  it('a saved "denied" cookie refuses even for a US visitor', () => {
    const facts = adRequestFacts(headers({ cookie: "kit_ads=denied", "x-vercel-ip-country": "US" }));
    expect(facts.consent).toBe("refused");
  });

  it("Global Privacy Control always refuses, even for a US visitor with a granted cookie", () => {
    const facts = adRequestFacts(headers({ cookie: "kit_ads=granted", "sec-gpc": "1", "x-vercel-ip-country": "US" }));
    expect(facts.consent).toBe("refused");
  });

  it("Do Not Track always refuses", () => {
    const facts = adRequestFacts(headers({ dnt: "1", "x-vercel-ip-country": "US" }));
    expect(facts.consent).toBe("refused");
  });

  it("reads nothing at all — no ip, no user agent, no ad cookie — unless consent is allowed", () => {
    const facts = adRequestFacts(
      headers({ cookie: "kit_ads=denied; _fbp=fb.1.1700000000000.123", "user-agent": "test-agent", "x-forwarded-for": "203.0.113.9", "x-vercel-ip-country": "US" }),
    );
    expect(facts).toEqual({ consent: "refused", country: "US", gaClientId: null, gaSessionId: null, fbp: null, fbc: null, ttp: null, ttclid: null, liFatId: null, userAgent: null, ip: null });
  });

  it("reads the GA4 session id from the _ga_<measurement id> cookie once allowed", () => {
    const facts = adRequestFacts(headers({ cookie: "kit_ads=granted; _ga_ABC123=GS1.1.555666777.1.1.0", "x-vercel-ip-country": "US" }), { googleTagId: "G-ABC123" });
    expect(facts.gaSessionId).toBe("555666777");
  });

  it("ignores a tampered ad cookie (not shaped like one) rather than forwarding it", () => {
    const facts = adRequestFacts(headers({ cookie: "kit_ads=granted; _fbp=not-fb-shaped; _fbc=fb.1.bad", "x-vercel-ip-country": "US" }));
    expect(facts.fbp).toBeNull();
  });

  it("reads LinkedIn's li_fat_id click-id cookie once allowed — the Insight Tag's own cookie, unlike ttclid above", () => {
    const facts = adRequestFacts(headers({ cookie: "kit_ads=granted; li_fat_id=AT-some-click-id", "x-vercel-ip-country": "US" }));
    expect(facts.liFatId).toBe("AT-some-click-id");
  });
});

describe("clientIp / parseCookieHeader / adCookieValue", () => {
  it("reads the first x-forwarded-for entry, else x-real-ip", () => {
    expect(clientIp(headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(clientIp(headers({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIp(headers({ "x-forwarded-for": "not-an-ip" }))).toBeNull();
  });

  it("the first of a repeated cookie name wins, and a malformed pair is skipped", () => {
    const jar = parseCookieHeader("a=1; a=2; ; =novalue; b=2");
    expect(jar.get("a")).toBe("1");
    expect(jar.get("b")).toBe("2");
  });

  it("rejects an ad cookie that is too long, has the wrong characters, or lacks a required prefix", () => {
    expect(adCookieValue("a".repeat(501))).toBeNull();
    expect(adCookieValue("has spaces")).toBeNull();
    expect(adCookieValue("GA1.1.1.1", { prefix: "fb." })).toBeNull();
    expect(adCookieValue("fb.1.123.abc", { prefix: "fb." })).toBe("fb.1.123.abc");
  });
});

describe("GA4 cookie parsing", () => {
  it("gaClientIdOf reads the last two dot-separated parts of _ga", () => {
    expect(gaClientIdOf("GA1.1.111222333.1700000000")).toBe("111222333.1700000000");
    expect(gaClientIdOf("GA1.2.111222333.1700000000")).toBe("111222333.1700000000");
    expect(gaClientIdOf("too.short")).toBeNull();
    expect(gaClientIdOf(null)).toBeNull();
  });

  it("gaSessionIdOf reads the third part of both the GS1 and GS2 shapes", () => {
    expect(gaSessionIdOf("GS1.1.1700000000.1.1.0")).toBe("1700000000");
    expect(gaSessionIdOf("GS2.1.s1700000000$o1$g1$t1700000001$j60$l0$h0")).toBe("1700000000");
    expect(gaSessionIdOf("garbage")).toBeNull();
  });

  it("ga4MeasurementIdFromTag finds the G- id among a comma-separated google tag prop", () => {
    expect(ga4MeasurementIdFromTag("AW-123456789,G-ABC123XYZ")).toBe("G-ABC123XYZ");
    expect(ga4MeasurementIdFromTag("AW-123456789")).toBeNull();
    expect(ga4MeasurementIdFromTag(null)).toBeNull();
  });

  it("gaClientIdFor is deterministic for the same seed and in the cookie's own shape", () => {
    const a = gaClientIdFor("tenant-1");
    const b = gaClientIdFor("tenant-1");
    const c = gaClientIdFor("tenant-2");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^\d+\.\d+$/);
  });
});

describe("hashing", () => {
  it("sha256Hex is a known digest", () => {
    expect(sha256Hex("hello")).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  });

  it("hashEmail normalizes (trim, lower-case) before hashing, and is null for anything that isn't an address", () => {
    expect(hashEmail(" Hiker@Example.com ")).toBe(sha256Hex("hiker@example.com"));
    expect(hashEmail("not-an-email")).toBeNull();
    expect(hashEmail(null)).toBeNull();
    expect(hashEmail(undefined)).toBeNull();
  });
});

describe("skip reasons", () => {
  it("platformSkipReason: consent first, then the public id, then the secret", () => {
    expect(platformSkipReason({ consentAllowed: false, publicId: "123", secret: "tok" })).toBe("no-consent");
    expect(platformSkipReason({ consentAllowed: true, publicId: null, secret: "tok" })).toBe("no-public-id");
    expect(platformSkipReason({ consentAllowed: true, publicId: "123", secret: null })).toBe("no-secret");
    expect(platformSkipReason({ consentAllowed: true, publicId: "123", secret: "tok" })).toBeNull();
  });

  it("conversionGateReason: internal/test beats age, age beats nothing", () => {
    expect(conversionGateReason({ internalOrTest: true, occurredAt: NOW, now: NOW })).toBe("internal-or-test");
    const old = new Date(NOW.getTime() - CONVERSION_MAX_AGE_MS - 1000);
    expect(conversionGateReason({ occurredAt: old, now: NOW })).toBe("too-old");
    const fresh = new Date(NOW.getTime() - 1000);
    expect(conversionGateReason({ occurredAt: fresh, now: NOW })).toBeNull();
    // no occurredAt: defaults to now, never "too-old".
    expect(conversionGateReason({ now: NOW })).toBeNull();
  });
});

const BASE_FACTS: AdRequestFacts = {
  consent: "allowed",
  country: "US",
  gaClientId: null,
  gaSessionId: null,
  fbp: "fb.1.1700000000000.abc",
  fbc: null,
  ttp: "ttp-value",
  ttclid: null,
  liFatId: "AT-li-fat-id-value",
  userAgent: "ua",
  ip: "203.0.113.7",
};

// sendHashedEmail: true by default so the existing "the email is hashed" tests below keep testing
// that path; the opt-in-off behavior (the actual 0.9 default) gets its own describe block further down.
function input(overrides: Partial<ServerConversionInput> = {}): ServerConversionInput {
  return {
    tenantId: "t1",
    conversionKey: "order-1",
    kind: "purchase",
    eventId: adEventId("purchase", "order-1"),
    value: 42.5,
    currency: "usd",
    email: "Hiker@Example.com",
    sendHashedEmail: true,
    facts: BASE_FACTS,
    ids: { meta: "123456789012", tiktok: "ABCDEFGHIJKLMNOP", ga4: "G-ABC123", linkedin: { purchase: "104012", sign_up: "104013", lead: "104014" } },
    ...overrides,
  };
}

describe("payload builders (pure)", () => {
  it("buildMetaPayload: event_id is exactly the input's, money and items go under custom_data, the email is hashed, never plain (sendHashedEmail: true)", () => {
    const body = buildMetaPayload(input({ items: [{ id: "sku-1", quantity: 2, price: 10 }] }), { now: NOW }) as { data: Array<Record<string, unknown>> };
    const event = body.data[0]!;
    expect(event.event_id).toBe("purchase-order-1");
    expect(event.event_name).toBe("Purchase");
    expect(JSON.stringify(event)).not.toContain("Hiker@Example.com");
    expect((event.user_data as Record<string, unknown>).em).toEqual([hashEmail("Hiker@Example.com")]);
    expect((event.user_data as Record<string, unknown>).client_ip_address).toBe("203.0.113.7");
    expect((event.user_data as Record<string, unknown>).client_user_agent).toBe("ua");
    expect((event.custom_data as Record<string, unknown>).value).toBe(42.5);
    expect((event.custom_data as Record<string, unknown>).currency).toBe("USD");
    expect((event.custom_data as Record<string, unknown>).order_id).toBe("order-1");
  });

  it("buildMetaPayload carries the test_event_code only when given one", () => {
    expect(buildMetaPayload(input(), { now: NOW })).not.toHaveProperty("test_event_code");
    expect(buildMetaPayload(input(), { now: NOW, testEventCode: "TEST123" })).toHaveProperty("test_event_code", "TEST123");
  });

  it("buildMetaPayload: event_source_url is the given sourceUrl, and absent (not even the key) with none — action_source is always \"website\"", () => {
    const withUrl = buildMetaPayload(input(), { now: NOW, sourceUrl: "https://example.com/checkout/success" }) as { data: Array<Record<string, unknown>> };
    expect(withUrl.data[0]!.event_source_url).toBe("https://example.com/checkout/success");
    expect(withUrl.data[0]!.action_source).toBe("website");
    const withoutUrl = buildMetaPayload(input(), { now: NOW }) as { data: Array<Record<string, unknown>> };
    expect(JSON.stringify(withoutUrl.data[0])).not.toContain("event_source_url");
  });

  it("0.9.3: META_API_VERSION is v25.0, and metaEventsUrl never carries the access token (it travels in the POST body instead)", () => {
    expect(META_API_VERSION).toBe("v25.0");
    const url = metaEventsUrl("123456789012");
    expect(url).toBe("https://graph.facebook.com/v25.0/123456789012/events");
    expect(url).not.toContain("access_token");
    expect(url).not.toContain("?");
  });

  it("buildTikTokPayload: event_id matches, ttclid/ttp ride in user, properties carry the money", () => {
    const body = buildTikTokPayload(input(), "PIXEL123", { now: NOW }) as { event_source_id: string; data: Array<Record<string, unknown>> };
    expect(body.event_source_id).toBe("PIXEL123");
    const event = body.data[0]!;
    expect(event.event_id).toBe("purchase-order-1");
    expect(event.event).toBe("CompletePayment");
    expect((event.properties as Record<string, unknown>).value).toBe(42.5);
  });

  it("buildLinkedInPayload: eventId matches, conversion is the urn for the given conversion id, conversionHappenedAt is milliseconds, amount is a string, li_fat_id and the hashed email both ride in userIds", () => {
    const body = buildLinkedInPayload(input(), "104012", { now: NOW }) as Record<string, unknown>;
    expect(body.conversion).toBe(linkedinConversionUrn("104012"));
    expect(body.conversion).toBe("urn:lla:llaPartnerConversion:104012");
    expect(body.eventId).toBe("purchase-order-1");
    expect(body.conversionHappenedAt).toBe(eventTimeSeconds(NOW, NOW) * 1000);
    expect(body.conversionValue).toEqual({ currencyCode: "USD", amount: "42.50" });
    const userIds = (body.user as { userIds: Array<Record<string, string>> }).userIds;
    expect(userIds).toContainEqual({ idType: "SHA256_EMAIL", idValue: hashEmail("Hiker@Example.com") });
    expect(userIds).toContainEqual({ idType: "LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID", idValue: "AT-li-fat-id-value" });
    expect(JSON.stringify(body)).not.toContain("Hiker@Example.com");
  });

  it("buildLinkedInPayload is null when there is no user identifier at all to send (LinkedIn would otherwise reject it)", () => {
    const i = input({ sendHashedEmail: false, email: null, facts: { ...BASE_FACTS, liFatId: null } });
    expect(buildLinkedInPayload(i, "104012", { now: NOW })).toBeNull();
  });

  it("buildLinkedInPayload sends li_fat_id even with no money (a lead/sign-up with no value)", () => {
    const body = buildLinkedInPayload(input({ value: null, sendHashedEmail: false }), "104013", { now: NOW }) as Record<string, unknown>;
    expect(body.conversionValue).toBeUndefined();
    expect((body.user as { userIds: Array<Record<string, string>> }).userIds).toContainEqual({ idType: "LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID", idValue: "AT-li-fat-id-value" });
  });

  describe("hashed email is opt-in (0.9): default off, a per-tenant switch, a per-call override that only narrows", () => {
    it("with no sendHashedEmail at all (the real default), no platform's payload carries em/email or ip — fbp/fbc/ttp/ttclid/li_fat_id still do, and Meta's client_user_agent ALWAYS does (0.9.3: Meta requires it for a website event, unlike ip/em)", () => {
      const i = input({ sendHashedEmail: undefined });
      const meta = (buildMetaPayload(i, { now: NOW }) as { data: Array<Record<string, unknown>> }).data[0]!;
      const metaUser = meta.user_data as Record<string, unknown>;
      expect(metaUser.em).toBeUndefined();
      expect(metaUser.client_ip_address).toBeUndefined();
      expect(metaUser.client_user_agent).toBe("ua");
      expect(metaUser.fbp).toBe("fb.1.1700000000000.abc");
      const tiktok = (buildTikTokPayload(i, "PIXEL123", { now: NOW }) as { data: Array<Record<string, unknown>> }).data[0]!;
      const tiktokUser = tiktok.user as Record<string, unknown>;
      expect(tiktokUser.email).toBeUndefined();
      expect(tiktokUser.ip).toBeUndefined();
      // TikTok's own payload is unaffected by 0.9.3 — only Meta's client_user_agent changed.
      expect(tiktokUser.user_agent).toBeUndefined();
      expect(tiktokUser.ttp).toBe("ttp-value");
      const linkedin = buildLinkedInPayload(i, "104012", { now: NOW }) as Record<string, unknown>;
      const linkedinUserIds = (linkedin.user as { userIds: Array<Record<string, string>> }).userIds;
      expect(linkedinUserIds.find((u) => u.idType === "SHA256_EMAIL")).toBeUndefined();
      expect(linkedinUserIds.find((u) => u.idType === "PLAINTEXT_IP_ADDRESS")).toBeUndefined();
      expect(linkedinUserIds).toContainEqual({ idType: "LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID", idValue: "AT-li-fat-id-value" });
    });

    it("sendHashedEmail: false behaves exactly like leaving it unset", () => {
      const i = input({ sendHashedEmail: false });
      const meta = (buildMetaPayload(i, { now: NOW }) as { data: Array<Record<string, unknown>> }).data[0]!;
      expect((meta.user_data as Record<string, unknown>).em).toBeUndefined();
    });

    it("a per-call email: false wins over sendHashedEmail: true — no em, no ip for that call, but client_user_agent is unaffected (0.9.3: never gated by email matching)", () => {
      const i = input({ sendHashedEmail: true, email: false });
      const meta = (buildMetaPayload(i, { now: NOW }) as { data: Array<Record<string, unknown>> }).data[0]!;
      const metaUser = meta.user_data as Record<string, unknown>;
      expect(metaUser.em).toBeUndefined();
      expect(metaUser.client_ip_address).toBeUndefined();
      expect(metaUser.client_user_agent).toBe("ua");
      const tiktok = (buildTikTokPayload(i, "PIXEL123", { now: NOW }) as { data: Array<Record<string, unknown>> }).data[0]!;
      expect((tiktok.user as Record<string, unknown>).email).toBeUndefined();
      const linkedin = buildLinkedInPayload(i, "104012", { now: NOW }) as Record<string, unknown>;
      expect((linkedin.user as { userIds: Array<Record<string, string>> }).userIds.find((u) => u.idType === "SHA256_EMAIL")).toBeUndefined();
    });

    it("sendHashedEmail: true with no usable email sends no em, but still allows ip/user agent (matching is allowed, there's just nothing to hash)", () => {
      const i = input({ sendHashedEmail: true, email: null });
      const meta = (buildMetaPayload(i, { now: NOW }) as { data: Array<Record<string, unknown>> }).data[0]!;
      const metaUser = meta.user_data as Record<string, unknown>;
      expect(metaUser.em).toBeUndefined();
      expect(metaUser.client_ip_address).toBe("203.0.113.7");
      expect(metaUser.client_user_agent).toBe("ua");
      const linkedin = buildLinkedInPayload(i, "104012", { now: NOW }) as Record<string, unknown>;
      expect((linkedin.user as { userIds: Array<Record<string, string>> }).userIds).toContainEqual({ idType: "PLAINTEXT_IP_ADDRESS", idValue: "203.0.113.7" });
    });
  });

  it("buildGa4Payload: transaction_id is the shared event id, session id rides along when present, null with no client id anywhere", () => {
    const withSession = buildGa4Payload(input({ facts: { ...BASE_FACTS, gaClientId: "111.222", gaSessionId: "999" } }), { now: NOW }) as { client_id: string; events: Array<{ params: Record<string, unknown> }> };
    expect(withSession.client_id).toBe("111.222");
    expect(withSession.events[0]!.params.transaction_id).toBe("purchase-order-1");
    expect(withSession.events[0]!.params.session_id).toBe("999");
    expect(buildGa4Payload(input(), { now: NOW })).toBeNull();
    const fallback = buildGa4Payload(input({ ga4ClientIdFallback: "555.666" }), { now: NOW });
    expect(fallback).not.toBeNull();
  });

  it("every kind maps to each platform's own event name", () => {
    for (const [kind, meta, tiktok, ga4] of [
      ["purchase", "Purchase", "CompletePayment", "purchase"],
      ["sign_up", "CompleteRegistration", "CompleteRegistration", "sign_up"],
      ["lead", "Lead", "SubmitForm", "generate_lead"],
    ] as const) {
      const i = input({ kind, value: null, facts: { ...BASE_FACTS, gaClientId: "1.1" } });
      expect((buildMetaPayload(i, { now: NOW }) as any).data[0].event_name).toBe(meta);
      expect((buildTikTokPayload(i, "P", { now: NOW }) as any).data[0].event).toBe(tiktok);
      expect((buildGa4Payload(i, { now: NOW }) as any).events[0].name).toBe(ga4);
    }
  });

  it("eventTimeSeconds never reports the future", () => {
    const future = new Date(NOW.getTime() + 60_000);
    expect(eventTimeSeconds(future, NOW)).toBe(Math.floor(NOW.getTime() / 1000));
  });
});

describe("reading the platforms' answers", () => {
  it("readMetaResponse: accepted vs. an error body vs. a bare HTTP failure", () => {
    expect(readMetaResponse(200, { events_received: 1, fbtrace_id: "abc" })).toEqual({ ok: true, receipt: { events_received: 1, fbtrace_id: "abc" } });
    const failed = readMetaResponse(400, { error: { message: "Invalid parameter", code: 100, fbtrace_id: "xyz" } });
    expect(failed.ok).toBe(false);
    expect((failed as { error: string }).error).toContain("Invalid parameter");
    expect(readMetaResponse(500, null).ok).toBe(false);
  });

  it("readTikTokResponse: code 0 is accepted, anything else is not", () => {
    expect(readTikTokResponse(200, { code: 0, request_id: "r1" })).toEqual({ ok: true, receipt: { code: 0, request_id: "r1" } });
    expect(readTikTokResponse(200, { code: 40001, message: "bad token" }).ok).toBe(false);
  });

  it("readGa4Response: 2xx is accepted with no receipt, anything else carries the body text", () => {
    expect(readGa4Response(204, "")).toEqual({ ok: true, receipt: {} });
    const failed = readGa4Response(403, "Forbidden");
    expect(failed.ok).toBe(false);
    expect((failed as { error: string }).error).toContain("Forbidden");
  });

  it("readLinkedInResponse: 2xx (201 Created) is accepted with no receipt, a REST.li error body names the message and code", () => {
    expect(readLinkedInResponse(201, null)).toEqual({ ok: true, receipt: {} });
    const failed = readLinkedInResponse(422, { message: "field is required but not found", serviceErrorCode: 123 });
    expect(failed.ok).toBe(false);
    expect((failed as { error: string }).error).toContain("field is required but not found");
    expect(readLinkedInResponse(400, null).ok).toBe(false);
  });
});

describe("ad tag id validation (./ad-tags, re-exported from ./ads)", () => {
  it("AD_TAG_FIELD_RULES is reachable identically from ./ads and ./server-conversions' import", () => {
    expect(ads.AD_TAG_FIELD_RULES).toBe(AD_TAG_FIELD_RULES);
  });

  const NO_LINKEDIN = {
    linkedinPartnerId: "",
    linkedinPurchaseConversionId: "",
    linkedinSignUpConversionId: "",
    linkedinLeadConversionId: "",
    linkedinPurchaseCapiConversionId: "",
    linkedinSignUpCapiConversionId: "",
    linkedinLeadCapiConversionId: "",
  };

  it("adTagFieldErrors flags a bad shape with a plain-words message, and a purchase label with no Google Ads id", () => {
    const errors = adTagFieldErrors({
      metaPixelId: "abc",
      ga4MeasurementId: "",
      googleAdsId: "",
      googleAdsPurchaseLabel: "a-label-1234",
      googleAdsSignUpLabel: "",
      googleAdsLeadLabel: "",
      tiktokPixelId: "",
      pinterestTagId: "",
      ...NO_LINKEDIN,
    });
    expect(errors.metaPixelId).toMatch(/8 to 20 numbers/);
    expect(errors.googleAdsPurchaseLabel).toMatch(/Add the Google Ads tag ID/);
  });

  it("adTagFieldErrors flags the same 'needs the Ads id' error for a sign-up or lead label on its own", () => {
    const signUpOnly = adTagFieldErrors({
      metaPixelId: "",
      ga4MeasurementId: "",
      googleAdsId: "",
      googleAdsPurchaseLabel: "",
      googleAdsSignUpLabel: "a-sign-up-label",
      googleAdsLeadLabel: "",
      tiktokPixelId: "",
      pinterestTagId: "",
      ...NO_LINKEDIN,
    });
    expect(signUpOnly.googleAdsSignUpLabel).toMatch(/Add the Google Ads tag ID/);
    const leadOnly = adTagFieldErrors({
      metaPixelId: "",
      ga4MeasurementId: "",
      googleAdsId: "",
      googleAdsPurchaseLabel: "",
      googleAdsSignUpLabel: "",
      googleAdsLeadLabel: "a-lead-label",
      tiktokPixelId: "",
      pinterestTagId: "",
      ...NO_LINKEDIN,
    });
    expect(leadOnly.googleAdsLeadLabel).toMatch(/Add the Google Ads tag ID/);
    // All three beside the Ads id: no error on any of them.
    expect(
      adTagFieldErrors({
        metaPixelId: "",
        ga4MeasurementId: "",
        googleAdsId: "AW-123456789",
        googleAdsPurchaseLabel: "a-purchase-label",
        googleAdsSignUpLabel: "a-sign-up-label",
        googleAdsLeadLabel: "a-lead-label",
        tiktokPixelId: "",
        pinterestTagId: "",
        ...NO_LINKEDIN,
      }),
    ).toEqual({});
  });

  it("adTagFieldErrors flags the same 'needs the Partner ID' error for any LinkedIn conversion id on its own, and clears once the Partner ID is set", () => {
    const purchaseOnly = adTagFieldErrors({
      metaPixelId: "",
      ga4MeasurementId: "",
      googleAdsId: "",
      googleAdsPurchaseLabel: "",
      googleAdsSignUpLabel: "",
      googleAdsLeadLabel: "",
      tiktokPixelId: "",
      pinterestTagId: "",
      linkedinPartnerId: "",
      linkedinPurchaseConversionId: "104012",
      linkedinSignUpConversionId: "",
      linkedinLeadConversionId: "",
      linkedinPurchaseCapiConversionId: "",
      linkedinSignUpCapiConversionId: "",
      linkedinLeadCapiConversionId: "",
    });
    expect(purchaseOnly.linkedinPurchaseConversionId).toMatch(/Add the LinkedIn Partner ID/);
    expect(
      adTagFieldErrors({
        metaPixelId: "",
        ga4MeasurementId: "",
        googleAdsId: "",
        googleAdsPurchaseLabel: "",
        googleAdsSignUpLabel: "",
        googleAdsLeadLabel: "",
        tiktokPixelId: "",
        pinterestTagId: "",
        linkedinPartnerId: "123456",
        linkedinPurchaseConversionId: "104012",
        linkedinSignUpConversionId: "104013",
        linkedinLeadConversionId: "104014",
        linkedinPurchaseCapiConversionId: "",
        linkedinSignUpCapiConversionId: "",
        linkedinLeadCapiConversionId: "",
      }),
    ).toEqual({});
  });

  it("adTagFieldErrors flags no 'needs the Partner ID' error for a Conversions API conversion id on its own — unlike the Insight Tag ids above, it needs no Partner ID beside it", () => {
    expect(
      adTagFieldErrors({
        metaPixelId: "",
        ga4MeasurementId: "",
        googleAdsId: "",
        googleAdsPurchaseLabel: "",
        googleAdsSignUpLabel: "",
        googleAdsLeadLabel: "",
        tiktokPixelId: "",
        pinterestTagId: "",
        linkedinPartnerId: "",
        linkedinPurchaseConversionId: "",
        linkedinSignUpConversionId: "",
        linkedinLeadConversionId: "",
        linkedinPurchaseCapiConversionId: "104015",
        linkedinSignUpCapiConversionId: "",
        linkedinLeadCapiConversionId: "",
      }),
    ).toEqual({});
  });

  it("adTagFieldErrors is empty for every field left blank, or correctly shaped", () => {
    expect(
      adTagFieldErrors({ metaPixelId: "", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", ...NO_LINKEDIN }),
    ).toEqual({});
    expect(
      adTagFieldErrors({
        metaPixelId: "123456789012",
        ga4MeasurementId: "G-ABC123XY",
        googleAdsId: "AW-123456789",
        googleAdsPurchaseLabel: "abc-123_XYZ",
        googleAdsSignUpLabel: "def-456_UVW",
        googleAdsLeadLabel: "ghi-789_RST",
        tiktokPixelId: "ABCDEFGHIJKLMNOPQRST",
        pinterestTagId: "123456789012",
        linkedinPartnerId: "123456",
        linkedinPurchaseConversionId: "104012",
        linkedinSignUpConversionId: "104013",
        linkedinLeadConversionId: "104014",
        linkedinPurchaseCapiConversionId: "104015",
        linkedinSignUpCapiConversionId: "104016",
        linkedinLeadCapiConversionId: "104017",
      }),
    ).toEqual({});
  });

  it("toPublicAdIds: off when disabled, or non-production, and drops a value that doesn't match its own rule even if the db stored it", () => {
    const base = { metaPixelId: "123456789012", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", ...NO_LINKEDIN };
    expect(toPublicAdIds({ enabled: false, ...base }, { nonProduction: false })).toEqual(NO_AD_TAG_IDS);
    expect(toPublicAdIds({ enabled: true, ...base }, { nonProduction: true })).toEqual(NO_AD_TAG_IDS);
    const tampered = toPublicAdIds({ enabled: true, ...base, metaPixelId: "not-digits" }, { nonProduction: false });
    expect(tampered.metaPixelId).toBeNull();
  });

  it("toPublicAdIds drops every Google Ads conversion label when there is no Google Ads id, even if all are individually well-formed", () => {
    const ids = toPublicAdIds(
      {
        enabled: true,
        metaPixelId: "",
        ga4MeasurementId: "",
        googleAdsId: "",
        googleAdsPurchaseLabel: "abc-123_XYZ",
        googleAdsSignUpLabel: "def-456_UVW",
        googleAdsLeadLabel: "ghi-789_RST",
        tiktokPixelId: "",
        pinterestTagId: "",
        ...NO_LINKEDIN,
      },
      { nonProduction: false },
    );
    expect(ids.googleAdsPurchaseLabel).toBeNull();
    expect(ids.googleAdsSignUpLabel).toBeNull();
    expect(ids.googleAdsLeadLabel).toBeNull();
  });

  it("toPublicAdIds keeps all three Google Ads labels beside a well-formed Ads id", () => {
    const ids = toPublicAdIds(
      {
        enabled: true,
        metaPixelId: "",
        ga4MeasurementId: "",
        googleAdsId: "AW-123456789",
        googleAdsPurchaseLabel: "abc-123_XYZ",
        googleAdsSignUpLabel: "def-456_UVW",
        googleAdsLeadLabel: "ghi-789_RST",
        tiktokPixelId: "",
        pinterestTagId: "",
        ...NO_LINKEDIN,
      },
      { nonProduction: false },
    );
    expect(ids.googleAdsPurchaseLabel).toBe("abc-123_XYZ");
    expect(ids.googleAdsSignUpLabel).toBe("def-456_UVW");
    expect(ids.googleAdsLeadLabel).toBe("ghi-789_RST");
  });

  it("toPublicAdIds drops every LinkedIn Insight Tag conversion id when there is no Partner ID, and keeps them all beside one", () => {
    const base = {
      metaPixelId: "",
      ga4MeasurementId: "",
      googleAdsId: "",
      googleAdsPurchaseLabel: "",
      googleAdsSignUpLabel: "",
      googleAdsLeadLabel: "",
      tiktokPixelId: "",
      pinterestTagId: "",
      linkedinPurchaseCapiConversionId: "",
      linkedinSignUpCapiConversionId: "",
      linkedinLeadCapiConversionId: "",
    };
    const withoutPartnerId = toPublicAdIds(
      { enabled: true, ...base, linkedinPartnerId: "", linkedinPurchaseConversionId: "104012", linkedinSignUpConversionId: "104013", linkedinLeadConversionId: "104014" },
      { nonProduction: false },
    );
    expect(withoutPartnerId.linkedinPurchaseConversionId).toBeNull();
    expect(withoutPartnerId.linkedinSignUpConversionId).toBeNull();
    expect(withoutPartnerId.linkedinLeadConversionId).toBeNull();
    const withPartnerId = toPublicAdIds(
      { enabled: true, ...base, linkedinPartnerId: "123456", linkedinPurchaseConversionId: "104012", linkedinSignUpConversionId: "104013", linkedinLeadConversionId: "104014" },
      { nonProduction: false },
    );
    expect(withPartnerId.linkedinPartnerId).toBe("123456");
    expect(withPartnerId.linkedinPurchaseConversionId).toBe("104012");
    expect(withPartnerId.linkedinSignUpConversionId).toBe("104013");
    expect(withPartnerId.linkedinLeadConversionId).toBe("104014");
  });

  it("toPublicAdIds keeps the LinkedIn Conversions API ids with NO Partner ID at all — unlike the Insight Tag ids above, the server send doesn't need one", () => {
    const base = { metaPixelId: "", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "", linkedinPartnerId: "" };
    const ids = toPublicAdIds(
      {
        enabled: true,
        ...base,
        linkedinPurchaseConversionId: "",
        linkedinSignUpConversionId: "",
        linkedinLeadConversionId: "",
        linkedinPurchaseCapiConversionId: "104015",
        linkedinSignUpCapiConversionId: "104016",
        linkedinLeadCapiConversionId: "104017",
      },
      { nonProduction: false },
    );
    expect(ids.linkedinPartnerId).toBeNull();
    expect(ids.linkedinPurchaseCapiConversionId).toBe("104015");
    expect(ids.linkedinSignUpCapiConversionId).toBe("104016");
    expect(ids.linkedinLeadCapiConversionId).toBe("104017");
  });
});

describe("toGoogleAdsConversions: the public ID set -> <AdTags googleConversions>", () => {
  it("builds one 'AW-.../label' send_to value per kind that has a label, keyed by AdConversionKind", () => {
    expect(
      toGoogleAdsConversions({ googleAdsId: "AW-123456789", googleAdsPurchaseLabel: "AbCdEf", googleAdsSignUpLabel: "GhIjKl", googleAdsLeadLabel: "MnOpQr" }),
    ).toEqual({ purchase: "AW-123456789/AbCdEf", sign_up: "AW-123456789/GhIjKl", lead: "AW-123456789/MnOpQr" });
  });

  it("leaves a kind out entirely when its own label is null, and returns nothing at all with no Google Ads id", () => {
    expect(toGoogleAdsConversions({ googleAdsId: "AW-123456789", googleAdsPurchaseLabel: "AbCdEf", googleAdsSignUpLabel: null, googleAdsLeadLabel: null })).toEqual({ purchase: "AW-123456789/AbCdEf" });
    expect(toGoogleAdsConversions({ googleAdsId: null, googleAdsPurchaseLabel: "AbCdEf", googleAdsSignUpLabel: "GhIjKl", googleAdsLeadLabel: "MnOpQr" })).toEqual({});
  });
});

describe("toLinkedInConversions: the public ID set -> <AdTags linkedinConversions> — the Insight Tag's OWN ids, never ServerConversionIds.linkedin", () => {
  it("builds one id per kind that has its own conversion rule id, keyed by AdConversionKind — no combining with the partner id, unlike Google Ads' label", () => {
    expect(
      toLinkedInConversions({ linkedinPartnerId: "123456", linkedinPurchaseConversionId: "104012", linkedinSignUpConversionId: "104013", linkedinLeadConversionId: "104014" }),
    ).toEqual({ purchase: "104012", sign_up: "104013", lead: "104014" });
  });

  it("leaves a kind out entirely when its own id is null, and returns nothing at all with no partner id", () => {
    expect(toLinkedInConversions({ linkedinPartnerId: "123456", linkedinPurchaseConversionId: "104012", linkedinSignUpConversionId: null, linkedinLeadConversionId: null })).toEqual({ purchase: "104012" });
    expect(toLinkedInConversions({ linkedinPartnerId: null, linkedinPurchaseConversionId: "104012", linkedinSignUpConversionId: "104013", linkedinLeadConversionId: "104014" })).toEqual({});
  });
});

describe("toLinkedInCapiConversions: the public ID set -> ServerConversionIds.linkedin — the Conversions API's OWN ids, a SEPARATE set of rules from toLinkedInConversions' above", () => {
  it("builds one id per kind that has its own CAPI conversion rule id, keyed by AdConversionKind", () => {
    expect(
      toLinkedInCapiConversions({ linkedinPurchaseCapiConversionId: "104015", linkedinSignUpCapiConversionId: "104016", linkedinLeadCapiConversionId: "104017" }),
    ).toEqual({ purchase: "104015", sign_up: "104016", lead: "104017" });
  });

  it("leaves a kind out entirely when its own id is null, and needs no partner id at all — unlike toLinkedInConversions", () => {
    expect(toLinkedInCapiConversions({ linkedinPurchaseCapiConversionId: "104015", linkedinSignUpCapiConversionId: null, linkedinLeadCapiConversionId: null })).toEqual({ purchase: "104015" });
    expect(toLinkedInCapiConversions({ linkedinPurchaseCapiConversionId: null, linkedinSignUpCapiConversionId: null, linkedinLeadCapiConversionId: null })).toEqual({});
  });

  it("never collides with toLinkedInConversions' ids — the two take DIFFERENT fields, even when both are set to different values for the same kind", () => {
    const browserIds = toLinkedInConversions({ linkedinPartnerId: "123456", linkedinPurchaseConversionId: "104012", linkedinSignUpConversionId: "104013", linkedinLeadConversionId: "104014" });
    const serverIds = toLinkedInCapiConversions({ linkedinPurchaseCapiConversionId: "104015", linkedinSignUpCapiConversionId: "104016", linkedinLeadCapiConversionId: "104017" });
    expect(browserIds.purchase).not.toBe(serverIds.purchase);
  });
});

describe("envAdTagIds: the NEXT_PUBLIC_* fallback", () => {
  it("splits the combined google tag prop into its GA4 and Google Ads halves, and reads the three Google Ads conversion labels, plus LinkedIn's partner id and three conversion ids", () => {
    const ids = envAdTagIds({
      NEXT_PUBLIC_META_PIXEL_ID: "123456789012",
      NEXT_PUBLIC_GOOGLE_TAG_ID: "AW-123456789,G-ABC123XYZ",
      NEXT_PUBLIC_GOOGLE_ADS_PURCHASE_LABEL: "AbCdEf",
      NEXT_PUBLIC_GOOGLE_ADS_SIGN_UP_LABEL: "GhIjKl",
      NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL: "MnOpQr",
      NEXT_PUBLIC_TIKTOK_PIXEL_ID: "ABCDEFGHIJKLMNOPQRST",
      NEXT_PUBLIC_PINTEREST_TAG_ID: "123456789012",
      NEXT_PUBLIC_LINKEDIN_PARTNER_ID: "123456",
      NEXT_PUBLIC_LINKEDIN_PURCHASE_CONVERSION_ID: "104012",
      NEXT_PUBLIC_LINKEDIN_SIGN_UP_CONVERSION_ID: "104013",
      NEXT_PUBLIC_LINKEDIN_LEAD_CONVERSION_ID: "104014",
      LINKEDIN_PURCHASE_CAPI_CONVERSION_ID: "104015",
      LINKEDIN_SIGN_UP_CAPI_CONVERSION_ID: "104016",
      LINKEDIN_LEAD_CAPI_CONVERSION_ID: "104017",
    });
    expect(ids.metaPixelId).toBe("123456789012");
    expect(ids.ga4MeasurementId).toBe("G-ABC123XYZ");
    expect(ids.googleAdsId).toBe("AW-123456789");
    expect(ids.googleAdsPurchaseLabel).toBe("AbCdEf");
    expect(ids.googleAdsSignUpLabel).toBe("GhIjKl");
    expect(ids.googleAdsLeadLabel).toBe("MnOpQr");
    expect(ids.tiktokPixelId).toBe("ABCDEFGHIJKLMNOPQRST");
    expect(ids.pinterestTagId).toBe("123456789012");
    expect(ids.linkedinPartnerId).toBe("123456");
    expect(ids.linkedinPurchaseConversionId).toBe("104012");
    expect(ids.linkedinSignUpConversionId).toBe("104013");
    expect(ids.linkedinLeadConversionId).toBe("104014");
    expect(ids.linkedinPurchaseCapiConversionId).toBe("104015");
    expect(ids.linkedinSignUpCapiConversionId).toBe("104016");
    expect(ids.linkedinLeadCapiConversionId).toBe("104017");
  });

  it("the Conversions API's three ids read from PLAIN env vars, not NEXT_PUBLIC_* — they're never meant for the browser", () => {
    const ids = envAdTagIds({
      NEXT_PUBLIC_LINKEDIN_PURCHASE_CAPI_CONVERSION_ID: "999999", // wrong prefix: must NOT be read
      LINKEDIN_PURCHASE_CAPI_CONVERSION_ID: "104015",
    });
    expect(ids.linkedinPurchaseCapiConversionId).toBe("104015");
  });

  it("every field is null when nothing is set", () => {
    expect(envAdTagIds({})).toEqual({
      metaPixelId: null,
      ga4MeasurementId: null,
      googleAdsId: null,
      googleAdsPurchaseLabel: null,
      googleAdsSignUpLabel: null,
      googleAdsLeadLabel: null,
      tiktokPixelId: null,
      pinterestTagId: null,
      linkedinPartnerId: null,
      linkedinPurchaseConversionId: null,
      linkedinSignUpConversionId: null,
      linkedinLeadConversionId: null,
      linkedinPurchaseCapiConversionId: null,
      linkedinSignUpCapiConversionId: null,
      linkedinLeadCapiConversionId: null,
    });
  });
});

describe("the ad-tag helpers for server code", () => {
  it("come from ./server-conversions too, the same values ./ads re-exports (./ads is a client entry)", async () => {
    const server = await import("../server-conversions.js");
    expect(server.AD_TAG_FIELDS).toBe(ads.AD_TAG_FIELDS);
    expect(server.AD_TAG_FIELD_RULES).toBe(ads.AD_TAG_FIELD_RULES);
    expect(server.toPublicAdIds).toBe(ads.toPublicAdIds);
    expect(server.toGoogleAdsConversions).toBe(ads.toGoogleAdsConversions);
    expect(server.toAdPrivacySettings).toBe(ads.toAdPrivacySettings);
    expect(server.adTagFieldErrors).toBe(ads.adTagFieldErrors);
    expect(server.AD_TAG_FIELDS).toContain("metaPixelId");
  });
});
