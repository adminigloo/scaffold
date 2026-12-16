import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSocialAdminHandlers } from "../handlers.js";
import { latestReading, postMetricsOf, readingDue, readPostNumbers } from "../results.js";
import { launchSource } from "../sources.js";
import { postStore } from "../store.js";
import type { ComposeWire, QueueWire, ResultsWire } from "../wire.js";
import { createTestDb, type TestDb } from "./pglite.js";

/**
 * HOW A POST DID (social 0.11): the platform's own numbers typed in at 24
 * hours and 7 days, on posted rows only, and the app's own numbers asked for
 * by key, on the queue and in What worked, inside the company only.
 */

describe("the numbers a person types", () => {
  it("takes whole numbers from 0 up, with commas, for the fields it knows, and at least one", () => {
    expect(readPostNumbers({ reach: "1,240", likes: 86, comments: "", made_up: 5 })).toEqual({ ok: true, numbers: { reach: 1240, likes: 86 } });
    expect(readPostNumbers({ likes: -1 })).toEqual({ ok: false, error: "Likes has to be a whole number from 0 up." });
    expect(readPostNumbers({ reach: 2.5 })).toEqual({ ok: false, error: "Reach has to be a whole number from 0 up." });
    expect(readPostNumbers({ reach: "" })).toEqual({ ok: false, error: "Type at least one number." });
    expect(readPostNumbers(null)).toMatchObject({ ok: false });
  });

  it("reads a stored value back as metrics, dropping what it doesn't know", () => {
    expect(postMetricsOf({ "24h": { reach: 10, likes: "x", savedAt: "2026-12-17T10:00:00.000Z" }, "30d": { reach: 99 } })).toEqual({ "24h": { reach: 10, savedAt: "2026-12-17T10:00:00.000Z" } });
    expect(postMetricsOf(null)).toBeNull();
    expect(postMetricsOf({})).toBeNull();
  });

  it("says which reading is due: a day after posting, then a week after, never before", () => {
    const posted = "2026-12-16T15:00:00.000Z";
    const at = (hours: number) => new Date(Date.parse(posted) + hours * 3_600_000);
    expect(readingDue(posted, null, at(23))).toBeNull();
    expect(readingDue(posted, null, at(25))).toBe("24h");
    expect(readingDue(posted, { "24h": { reach: 5, savedAt: "" } }, at(30))).toBeNull();
    expect(readingDue(posted, { "24h": { reach: 5, savedAt: "" } }, at(24 * 7 + 1))).toBe("7d");
    expect(readingDue(posted, { "7d": { reach: 5, savedAt: "" } }, at(24 * 8))).toBeNull();
    expect(readingDue(null, null, at(48))).toBeNull();
    expect(latestReading({ "24h": { reach: 5, savedAt: "" }, "7d": { reach: 9, savedAt: "" } })?.at).toBe("7d");
    expect(latestReading(null)).toBeNull();
  });
});

describe("numbers and results over a real Postgres", () => {
  let test: TestDb;
  beforeEach(async () => {
    test = await createTestDb();
  });
  afterEach(async () => {
    await test.close();
  });

  const NOW = new Date("2026-12-16T15:00:00Z");
  const asked: string[][] = [];
  const handlerFor = (options: { readonly results?: "ok" | "throws" | "none" } = {}) =>
    createSocialAdminHandlers({
      db: test.db,
      resolveTenant: (req) => /\/api\/app\/([^/]+)\//.exec(new URL(req.url).pathname)?.[1] ?? null,
      authorize: () => ({ userId: "rachel" }),
      compose: (input) =>
        launchSource({ key: input.key, facts: input.facts, author: input.tenantId, voice: null, day: input.day, link: "https://example.com", hashtags: [], platforms: ["facebook", "instagram"], images: () => [] }),
      writer: () => ({ complete: null }),
      today: () => "2026-12-16",
      now: () => NOW,
      ...(options.results === "none"
        ? {}
        : {
            results: (_ctx, keys) => {
              asked.push([...keys]);
              if (options.results === "throws") throw new Error("analytics down");
              return Object.fromEntries(keys.map((k, i) => [k, { measures: [{ label: "Visits", value: 10 + i }], note: "From the site." }]));
            },
          }),
    });
  const url = (tenant: string, path: string) => `http://localhost/api/app/${tenant}/posts/${path}`;
  const get = (tenant: string, path: string) => new Request(url(tenant, path), { headers: { "sec-fetch-site": "same-origin" } });
  const post = (tenant: string, path: string, body: unknown) =>
    new Request(url(tenant, path), { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });

  async function postedPost(handle: (req: Request) => Promise<Response>, tenant: string, facts: string) {
    const key = ((await (await handle(post(tenant, "v1/admin/compose", { facts }))).json()) as ComposeWire).key;
    const store = postStore(test.db, { tenantId: tenant });
    const rows = await store.list({ keys: [key] });
    const facebook = rows.find((r) => r.platform === "facebook")!;
    await store.markPosted(facebook.id, "https://facebook.com/p/1");
    return { key, facebook, instagram: rows.find((r) => r.platform === "instagram")! };
  }

  it("keeps a posted platform's numbers per reading, the other reading untouched, and refuses an unposted one", async () => {
    const { handle } = handlerFor();
    const { facebook, instagram } = await postedPost(handle, "alpha", "Wreath class Friday.");

    expect((await handle(post("alpha", `v1/admin/posts/${facebook.id}/metrics`, { at: "24h", reach: "1,200", likes: 40 }))).status).toBe(200);
    expect((await handle(post("alpha", `v1/admin/posts/${facebook.id}/metrics`, { at: "7d", reach: 3400 }))).status).toBe(200);
    expect((await handle(post("alpha", `v1/admin/posts/${facebook.id}/metrics`, { at: "24h", reach: 1250 }))).status).toBe(200);
    const stored = (await postStore(test.db, { tenantId: "alpha" }).get(facebook.id))!.metrics;
    expect(postMetricsOf(stored)).toMatchObject({ "24h": { reach: 1250 }, "7d": { reach: 3400 } });
    expect(postMetricsOf(stored)?.["24h"]).not.toHaveProperty("likes");

    const refused = await handle(post("alpha", `v1/admin/posts/${instagram.id}/metrics`, { at: "24h", reach: 5 }));
    expect([refused.status, ((await refused.json()) as { error: { message: string } }).error.message]).toEqual([409, "Numbers go on a post that's been posted: mark it posted first."]);
    expect((await handle(post("alpha", `v1/admin/posts/${facebook.id}/metrics`, { at: "1m", reach: 5 }))).status).toBe(400);
    expect((await handle(post("alpha", `v1/admin/posts/${facebook.id}/metrics`, { at: "24h" }))).status).toBe(400);
    expect((await handle(post("bravo", `v1/admin/posts/${facebook.id}/metrics`, { at: "24h", reach: 5 }))).status).toBe(404);
  });

  it("asks the app for the keys of posts that went out, puts its numbers on the queue, and shows none when it can't say", async () => {
    asked.length = 0;
    const { handle } = handlerFor();
    const { key } = await postedPost(handle, "alpha", "Gift cards are in.");
    await handle(post("alpha", "v1/admin/compose", { facts: "Nothing posted from this one." }));
    const queue = (await (await handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire;
    expect(asked.at(-1)).toEqual([key]);
    expect(queue.results).toEqual({ [key]: { measures: [{ label: "Visits", value: 10 }], note: "From the site." } });

    const broken = handlerFor({ results: "throws" });
    const res = await broken.handle(get("alpha", "v1/admin/posts"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as QueueWire).results).toBeUndefined();
    expect(((await (await handlerFor({ results: "none" }).handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire).results).toBeUndefined();
  });

  it("lists what worked: posts that went out in the window, newest first, each platform's numbers and the app's, inside the company only", async () => {
    const { handle } = handlerFor();
    const first = await postedPost(handle, "alpha", "First post.");
    const second = await postedPost(handle, "alpha", "Second post.");
    await postedPost(handle, "bravo", "Bravo's own.");
    await handle(post("alpha", `v1/admin/posts/${first.facebook.id}/metrics`, { at: "24h", reach: 50 }));

    const wire = (await (await handle(get("alpha", "v1/admin/results?days=30"))).json()) as ResultsWire;
    expect(wire.days).toBe(30);
    expect(wire.rows.map((r) => r.key)).toEqual([second.key, first.key]);
    expect(wire.rows[1]!.platforms).toEqual([expect.objectContaining({ platform: "facebook", postedUrl: "https://facebook.com/p/1", metrics: { "24h": expect.objectContaining({ reach: 50 }) } })]);
    expect(wire.rows[0]!.results?.measures[0]?.label).toBe("Visits");
    expect(JSON.stringify(wire)).not.toContain("Bravo");
    // A window it doesn't take falls back to 90 days.
    expect(((await (await handle(get("alpha", "v1/admin/results?days=9999"))).json()) as ResultsWire).days).toBe(90);
  });
});
