import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct } from "../catalog.js";
import { createEstimatorHandlers } from "../handlers.js";
import { sha256Hex } from "../image.js";
import { purgeOrphanPhotos } from "../photos.js";
import { clearRequesterHashes, REQUESTER_HASH_PREFIX, requesterHashesFor, requesterHashFor } from "../requester.js";
import { estimatorPhotos, estimatorRequesterSalts, estimatorTakeoffs } from "../schema.js";
import { updateEstimatorSettings } from "../settings.js";
import { runPhotoTakeoff } from "../takeoff-run.js";
import { fakeModel, memoryPhotoStore, photo, PUBLIC_BASE, readJson, request } from "./fixtures.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * THE VISITOR'S KEY (0.8, the privacy fix). 0.7 stored
 * `sha256(tenantId + ":" + ip)` with every takeoff and public photo: no
 * secret, kept forever, and with a known tenant and 2^32 IPv4 addresses,
 * reversible by brute force. Now it is an HMAC under a random salt that
 * lives for one UTC day, and it is cleared once the next day is over.
 * Everything here runs on PGlite: real Postgres, real SQL.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t.close();
});

const IP = "203.0.113.10";
const KEY = `ip:${IP}`;
const DAY1 = new Date("2026-11-02T15:00:00Z");
const DAY2 = new Date("2026-11-03T15:00:00Z");
const DAY3_EARLY = new Date("2026-11-04T00:30:00Z");
const READ = { seen: true, risers: 3, riserHeightIn: { low: 7.5, high: 8.5 }, confidence: "medium" };

async function shop(perVisitor = 5) {
  const tenantId = tenant("rq");
  await updateEstimatorSettings(t.db, tenantId, { instantEstimatesEnabled: true, businessName: "Summit Ramps", taxRateBp: 725, aiPerRequesterDaily: perVisitor });
  const ramp = await createProduct(t.db, { tenantId, name: "Ramp", recipe: "ramp_over_steps" });
  return { tenantId, ramp: ramp.id };
}

async function takeoffHashes(tenantId: string): Promise<Array<string | null>> {
  const rows = await t.db.select({ hash: estimatorTakeoffs.requesterHash, at: estimatorTakeoffs.createdAt }).from(estimatorTakeoffs).where(eq(estimatorTakeoffs.tenantId, tenantId));
  return rows.sort((a, b) => a.at.getTime() - b.at.getTime()).map((row) => row.hash);
}

describe("requesterHashFor", () => {
  it("is r1: + 32 hex, not sha256(tenant:ip), and holds neither the address nor the tenant", async () => {
    const tenantId = tenant("rq");
    const key = await requesterHashFor(t.db, tenantId, KEY, DAY1);
    expect(key).toMatch(/^r1:[0-9a-f]{32}$/);
    expect(key.startsWith(REQUESTER_HASH_PREFIX)).toBe(true);
    expect(key).not.toBe(await sha256Hex(`${tenantId}:${KEY}`));
    expect(key).not.toContain(await sha256Hex(`${tenantId}:${KEY}`).then((h) => h.slice(0, 32)));
    expect(key).not.toContain(IP);
    expect(key).not.toContain(tenantId);
  });

  it("is the same for one visitor all UTC day, different for another visitor, tenant or day", async () => {
    const tenantId = tenant("rq");
    const morning = await requesterHashFor(t.db, tenantId, KEY, new Date("2026-11-02T00:00:01Z"));
    const night = await requesterHashFor(t.db, tenantId, KEY, new Date("2026-11-02T23:59:59Z"));
    expect(night).toBe(morning);
    expect(await requesterHashFor(t.db, tenantId, "ip:198.51.100.7", DAY1)).not.toBe(morning);
    expect(await requesterHashFor(t.db, tenant("rq"), KEY, DAY1)).not.toBe(morning);
    expect(await requesterHashFor(t.db, tenantId, KEY, new Date("2026-11-03T00:00:00Z"))).not.toBe(morning);
    // One salt per day, made once.
    const salts = await t.db.select().from(estimatorRequesterSalts).where(eq(estimatorRequesterSalts.day, "2026-11-02"));
    expect(salts).toHaveLength(1);
    expect(salts[0]!.salt).toMatch(/^[0-9a-f]{64}$/);
  });

  it("requesterHashesFor: today's key first, then yesterday's when yesterday had a salt", async () => {
    const tenantId = tenant("rq");
    const lonely = await requesterHashesFor(t.db, tenantId, KEY, new Date("2031-01-10T12:00:00Z"));
    expect(lonely).toHaveLength(1);
    const yesterday = await requesterHashFor(t.db, tenantId, KEY, new Date("2031-01-10T23:30:00Z"));
    const both = await requesterHashesFor(t.db, tenantId, KEY, new Date("2031-01-11T00:30:00Z"));
    expect(both).toEqual([await requesterHashFor(t.db, tenantId, KEY, new Date("2031-01-11T00:30:00Z")), yesterday]);
  });
});

describe("the per-visitor reading count still holds", () => {
  it("the same address on the same UTC day is one visitor: the third reading is 'limited'; the next day starts again under a new key", async () => {
    const { tenantId, ramp } = await shop(2);
    const model = fakeModel({}, { inputTokens: 1_000, outputTokens: 20 });
    model.fallback = READ;
    const run = (tag: string, now: Date, requesterKey = KEY) =>
      runPhotoTakeoff(t.db, { tenantId, productId: ramp, ...photo(tag), requesterKey, now }, { model });
    expect((await run("a1", DAY1)).status).toBe("read");
    expect((await run("a2", new Date(DAY1.getTime() + 60_000))).status).toBe("read");
    expect((await run("a3", new Date(DAY1.getTime() + 120_000))).status).toBe("limited");
    // Someone else isn't held back.
    expect((await run("a4", DAY1, "ip:198.51.100.7")).status).toBe("read");
    // The next day: a new key, so a new count.
    expect((await run("a5", DAY2)).status).toBe("read");
    const keys = await takeoffHashes(tenantId);
    expect(keys.every((key) => key === null || /^r1:[0-9a-f]{32}$/.test(key))).toBe(true);
    const day1 = await requesterHashFor(t.db, tenantId, KEY, DAY1);
    const day2 = await requesterHashFor(t.db, tenantId, KEY, DAY2);
    expect(day2).not.toBe(day1);
    expect(keys.filter((key) => key === day1)).toHaveLength(2);
    expect(keys.filter((key) => key === day2)).toHaveLength(1);
  });
});

describe("the photo cap is a rolling 24 hours across midnight", () => {
  it("a 23:30 UTC photo still counts at 00:30 (the route checks today's key and yesterday's)", async () => {
    const { tenantId } = await shop();
    const store = memoryPhotoStore();
    let now = new Date("2026-11-05T23:30:00Z");
    const handlers = createEstimatorHandlers({ db: t.db, tenantId, photoStore: store, photoLimits: { perRequesterDaily: 1 }, now: () => now });
    const send = (tag: string, ip = IP) => handlers.handle(request("POST", `${PUBLIC_BASE}/v1/photo`, { ...photo(tag) }, { "x-forwarded-for": ip }));
    expect((await send("night")).status).toBe(201);
    now = new Date("2026-11-06T00:30:00Z");
    const refused = await send("morning");
    expect(refused.status).toBe(400);
    expect((await readJson(refused)).error.code).toBe("photo_limit");
    // Another visitor isn't held back, and the stored key is today's, never the address.
    expect((await send("other", "198.51.100.7")).status).toBe(201);
    const rows = await t.db.select({ hash: estimatorPhotos.requesterHash }).from(estimatorPhotos).where(eq(estimatorPhotos.tenantId, tenantId));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.hash).toMatch(/^r1:[0-9a-f]{32}$/);
      expect(row.hash).not.toBe(await sha256Hex(`${tenantId}:${KEY}`));
    }
    // A full day after the first photo, the visitor may leave one again.
    now = new Date("2026-11-06T23:31:00Z");
    expect((await send("next-night")).status).toBe(201);
  });
});

describe("clearRequesterHashes", () => {
  it("two days later the old keys are null and the old salts gone; yesterday's and today's stay", async () => {
    const { tenantId, ramp } = await shop();
    const model = fakeModel();
    model.fallback = READ;
    const store = memoryPhotoStore();
    const run = (tag: string, now: Date) => runPhotoTakeoff(t.db, { tenantId, productId: ramp, ...photo(tag), requesterKey: KEY, now }, { model, photoStore: store });
    const base = new Date("2027-03-01T10:00:00Z");
    await run("d1", base);
    await run("d2", new Date(base.getTime() + 24 * 60 * 60 * 1000));
    const result = await clearRequesterHashes(t.db, { now: new Date(base.getTime() + 2 * 24 * 60 * 60 * 1000) });
    expect(result.takeoffs).toBeGreaterThanOrEqual(1);
    expect(result.photos).toBeGreaterThanOrEqual(1);
    // Day 1 is before yesterday's start: cleared. Day 2 is yesterday: kept (the photo cap's rolling day).
    const keys = await takeoffHashes(tenantId);
    expect(keys[0]).toBeNull();
    expect(keys[1]).toMatch(/^r1:/);
    const photos = await t.db.select({ hash: estimatorPhotos.requesterHash, at: estimatorPhotos.createdAt }).from(estimatorPhotos).where(eq(estimatorPhotos.tenantId, tenantId));
    expect(photos.sort((a, b) => a.at.getTime() - b.at.getTime()).map((p) => p.hash === null)).toEqual([true, false]);
    const days = (await t.db.select({ day: estimatorRequesterSalts.day }).from(estimatorRequesterSalts)).map((row) => row.day);
    expect(days).not.toContain("2027-03-01");
    expect(days).toContain("2027-03-02");
  });

  it("a write after a quiet day clears the tenant's old keys inline (the first write of a day)", async () => {
    const { tenantId, ramp } = await shop();
    const model = fakeModel();
    model.fallback = READ;
    await runPhotoTakeoff(t.db, { tenantId, productId: ramp, ...photo("q1"), requesterKey: KEY, now: new Date("2027-05-01T09:00:00Z") }, { model });
    // Nothing for two days, then one reading.
    await runPhotoTakeoff(t.db, { tenantId, productId: ramp, ...photo("q2"), requesterKey: KEY, now: new Date("2027-05-04T09:00:00Z") }, { model });
    const keys = await takeoffHashes(tenantId);
    expect(keys[0]).toBeNull();
    expect(keys[1]).toMatch(/^r1:/);
  });

  it("the daily cron (purgeOrphanPhotos) clears every tenant's old keys, so a quiet day's keys don't wait for the next photo", async () => {
    const { tenantId, ramp } = await shop();
    const model = fakeModel();
    model.fallback = READ;
    await runPhotoTakeoff(t.db, { tenantId, productId: ramp, ...photo("c1"), requesterKey: KEY, now: new Date("2027-07-01T09:00:00Z") }, { model });
    expect((await takeoffHashes(tenantId))[0]).toMatch(/^r1:/);
    await purgeOrphanPhotos(t.db, null, { now: new Date("2027-07-03T03:00:00Z") });
    expect((await takeoffHashes(tenantId))[0]).toBeNull();
  });

  it("pre-0.8 keys (an unsalted 64-hex SHA-256) are cleared at once, whatever their age", async () => {
    const { tenantId, ramp } = await shop();
    const legacy = await sha256Hex(`${tenantId}:${KEY}`);
    const now = new Date("2027-09-01T12:00:00Z");
    await t.db.insert(estimatorTakeoffs).values({ tenantId, productId: ramp, recipe: "ramp_over_steps", photoHash: "legacy-photo", status: "read", requesterHash: legacy, createdAt: now });
    await t.db.insert(estimatorPhotos).values({
      tenantId,
      fileId: "f-legacy",
      url: "https://files.test/f-legacy",
      contentType: "image/jpeg",
      sizeBytes: 10,
      width: 1,
      height: 1,
      sha256: "x",
      source: "public",
      requesterHash: legacy,
      createdAt: now,
    });
    const today = await requesterHashFor(t.db, tenantId, KEY, now);
    await t.db.insert(estimatorTakeoffs).values({ tenantId, productId: ramp, recipe: "ramp_over_steps", photoHash: "new-photo", status: "read", requesterHash: today, createdAt: now });
    await clearRequesterHashes(t.db, { now, tenantId });
    const rows = await t.db.select({ photo: estimatorTakeoffs.photoHash, hash: estimatorTakeoffs.requesterHash }).from(estimatorTakeoffs).where(eq(estimatorTakeoffs.tenantId, tenantId));
    expect(rows.find((r) => r.photo === "legacy-photo")!.hash).toBeNull();
    expect(rows.find((r) => r.photo === "new-photo")!.hash).toBe(today);
    const [kept] = await t.db.select({ hash: estimatorPhotos.requesterHash }).from(estimatorPhotos).where(eq(estimatorPhotos.fileId, "f-legacy"));
    expect(kept!.hash).toBeNull();
  });

  it("scoped to one tenant, it leaves another tenant's old keys for the cron", async () => {
    const a = await shop();
    const b = await shop();
    const old = new Date("2027-11-01T12:00:00Z");
    for (const s of [a, b]) {
      await t.db.insert(estimatorTakeoffs).values({
        tenantId: s.tenantId,
        productId: s.ramp,
        recipe: "ramp_over_steps",
        photoHash: "p",
        status: "read",
        requesterHash: await requesterHashFor(t.db, s.tenantId, KEY, old),
        createdAt: old,
      });
    }
    await clearRequesterHashes(t.db, { now: new Date("2027-11-05T12:00:00Z"), tenantId: a.tenantId });
    expect(await takeoffHashes(a.tenantId)).toEqual([null]);
    expect((await takeoffHashes(b.tenantId))[0]).toMatch(/^r1:/);
  });
});
