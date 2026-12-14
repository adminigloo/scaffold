import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSocialAdminHandlers, type CreateSocialAdminHandlersOptions } from "../handlers.js";
import { aspectName, drawnCardsOf, imagesToPost, mediaWarnings, readUploadedMedia, uploadOf, withDrawnCards, withUpload } from "../media.js";
import { SOCIAL_ADMIN_ROUTE_PERMISSIONS, SOCIAL_ADMIN_ROUTES } from "../routes.js";
import { launchSource } from "../sources.js";
import { postStore } from "../store.js";
import type { DraftImage, Platform } from "../types.js";
import type { QueuePostView } from "../view.js";
import type { PostingSessionWire, QueueWire } from "../wire.js";
import { createTestDb, type TestDb } from "./pglite.js";

/**
 * A PERSON'S OWN PHOTO OR VIDEO AS A POST'S MEDIA (social 0.8): the pure
 * checks (../media.ts) and the handler's media and cards routes over a real
 * Postgres. A good upload becomes the draft's one image and keeps the drawn
 * cards under it; a bad address, size or kind, a post that's gone out or gone
 * stale, and an address the app doesn't own are refused with a sentence and
 * change nothing; "Use the drawn cards again" puts the kept cards back; a look
 * and a saved hook reach the kept cards while they wait.
 */
let test: TestDb;
beforeEach(async () => {
  test = await createTestDb();
});
afterEach(async () => {
  await test.close();
});

const VIDEO = { url: "https://files.example.com/uploads/clip.mp4", width: 1920, height: 1080, isVideo: true, durationSeconds: 12.5 };
const TALL_VIDEO = { url: "https://files.example.com/uploads/tall.mp4", width: 1080, height: 1920, isVideo: true, durationSeconds: 9 };
const PHOTO = { url: "https://files.example.com/uploads/photo.jpg", width: 1080, height: 1350, isVideo: false, alt: "The new patio, full of people" };

describe("an upload, checked (../media.ts)", () => {
  it("takes an https address, whole-number sizes above 0, a boolean kind, a short alt and a video's length, and drops anything else", () => {
    expect(readUploadedMedia({ ...VIDEO, extra: "dropped", alt: "  A clip  " })).toEqual({ ok: true, media: { ...VIDEO, alt: "A clip" } });
    expect(readUploadedMedia({ ...PHOTO, durationSeconds: null })).toEqual({ ok: true, media: PHOTO });
    expect(readUploadedMedia({ ...PHOTO, alt: "x".repeat(500) }).ok).toBe(true);
  });

  it("refuses, in a sentence, what isn't one", () => {
    const refusals: [unknown, string][] = [
      [null, "Send the photo or video as"],
      [[VIDEO], "Send the photo or video as"],
      [{ ...VIDEO, url: "http://files.example.com/clip.mp4" }, "https:// web address"],
      [{ ...VIDEO, url: "javascript:alert(1)" }, "https:// web address"],
      [{ ...VIDEO, url: "https://user:secret@files.example.com/clip.mp4" }, "https:// web address"],
      [{ ...VIDEO, url: "https://files.example.com/a clip.mp4" }, "https:// web address"],
      [{ ...VIDEO, width: 0 }, "whole numbers of pixels"],
      [{ ...VIDEO, height: 1080.5 }, "whole numbers of pixels"],
      [{ ...VIDEO, width: "1920" }, "whole numbers of pixels"],
      [{ ...VIDEO, isVideo: "yes" }, "isVideo: true or false"],
      [{ url: VIDEO.url, width: 1920, height: 1080 }, "isVideo: true or false"],
      [{ ...PHOTO, alt: 7 }, "has to be text"],
      [{ ...PHOTO, alt: "x".repeat(501) }, "500 characters or fewer"],
      [{ ...VIDEO, durationSeconds: 0 }, "number of seconds, above 0"],
      [{ ...VIDEO, durationSeconds: "12" }, "number of seconds, above 0"],
      [{ ...PHOTO, durationSeconds: 3 }, "Only a video has a length"],
    ];
    for (const [value, words] of refusals) {
      const read = readUploadedMedia(value);
      expect(read.ok, JSON.stringify(value)).toBe(false);
      expect(read.ok ? "" : read.error, JSON.stringify(value)).toContain(words);
    }
  });

  it("names a shape as people say it, and warns (never blocks) when it isn't the platform's", () => {
    expect([aspectName(1920, 1080), aspectName(1080, 1920), aspectName(1080, 1350), aspectName(3024, 4032), aspectName(1000, 300)]).toEqual(["16:9", "9:16", "4:5", "3:4", "1000×300"]);
    expect(mediaWarnings("tiktok", VIDEO)).toEqual(["TikTok shows 9:16 (tall). This one is 16:9, so it may be cropped or shown with bars."]);
    expect(mediaWarnings("tiktok", TALL_VIDEO)).toEqual([]);
    // Within 2%: a phone's 1080 × 1918 is still 9:16.
    expect(mediaWarnings("tiktok", { width: 1080, height: 1918, isVideo: true })).toEqual([]);
    expect(mediaWarnings("instagram", PHOTO)).toEqual([]);
    expect(mediaWarnings("x", PHOTO)).toEqual(["X shows 1:1 (square). This one is 4:5, so it may be cropped or shown with bars."]);
    // No length warning: ../platforms.ts holds no video length for any platform.
    expect(mediaWarnings("tiktok", { ...TALL_VIDEO, durationSeconds: 3600 })).toEqual([]);
    expect(mediaWarnings("reddit", VIDEO)).toEqual([]);
  });

  it("keeps the drawn cards under an upload, the first ones under a second upload, and strips them for posting", () => {
    const cards: DraftImage[] = [
      { url: "https://example.com/card?n=1&sig=a", alt: "1", width: 1080, height: 1920 },
      { url: "https://example.com/card?n=2&sig=b", alt: "2", width: 1080, height: 1920 },
    ];
    const once = withUpload(cards, readOk(VIDEO));
    expect(once).toEqual([{ url: VIDEO.url, alt: "", width: 1920, height: 1080, source: "upload", isVideo: true, durationSeconds: 12.5, drawn: cards }]);
    expect(uploadOf(once)).toBe(once[0]);
    expect(uploadOf(cards)).toBeNull();
    expect(drawnCardsOf(once)).toEqual(cards);
    expect(drawnCardsOf(cards)).toBe(cards);
    const twice = withUpload(once, readOk(PHOTO));
    expect(twice[0]).toMatchObject({ url: PHOTO.url, isVideo: false, alt: PHOTO.alt, drawn: cards });
    expect("durationSeconds" in twice[0]!).toBe(false);
    const restyled = cards.map((c) => ({ ...c, url: `${c.url}&look=party` }));
    expect(withDrawnCards(twice, restyled)).toEqual([{ ...twice[0], drawn: restyled }]);
    expect(withDrawnCards(cards, restyled)).toEqual(restyled);
    expect(imagesToPost(twice)).toEqual([{ url: PHOTO.url, alt: PHOTO.alt, width: 1080, height: 1350, source: "upload", isVideo: false }]);
  });
});

function readOk(value: unknown) {
  const read = readUploadedMedia(value);
  if (!read.ok) throw new Error(read.error);
  return read.media;
}

/** The drawn cards each platform gets: TikTok's two 9:16 slides, a 1:1 card elsewhere, none on Reddit. */
const cardsFor = (platform: Platform, hook: string): DraftImage[] =>
  platform === "reddit"
    ? []
    : platform === "tiktok"
      ? [1, 2].map((n) => ({ url: `https://example.com/card?p=tiktok&n=${n}&h=${encodeURIComponent(hook)}&sig=s`, alt: hook, width: 1080, height: 1920 }))
      : [{ url: `https://example.com/card?p=${platform}&h=${encodeURIComponent(hook)}&sig=s`, alt: hook, width: 1080, height: 1080 }];

const LOOKS = { label: "Background", options: [{ key: "party", name: "Party" }] };

function handlerFor(over: Partial<CreateSocialAdminHandlersOptions> = {}) {
  return createSocialAdminHandlers({
    db: test.db,
    resolveTenant: (req) => /\/api\/app\/([^/]+)\//.exec(new URL(req.url).pathname)?.[1] ?? null,
    authorize: () => ({ userId: "u1" }),
    compose: (input) =>
      launchSource({ key: input.key, facts: input.facts, author: "Alpha Lawn Care", voice: null, day: input.day, link: "https://example.com/alpha", hashtags: [], images: cardsFor }),
    writer: () => ({ complete: null }),
    looks: () => LOOKS,
    restyle: (images, look) => images.map((i) => ({ ...i, url: `${i.url.replace(/&look=[^&]*/, "")}&look=${look}` })),
    today: () => "2026-10-27",
    now: () => new Date("2026-10-27T15:00:00Z"),
    ...over,
  });
}

const base = (tenantId: string) => `http://localhost/api/app/${tenantId}/posts/`;
const get = (tenantId: string, path: string) => new Request(`${base(tenantId)}${path}`, { headers: { "sec-fetch-site": "same-origin" } });
const post = (tenantId: string, path: string, body: unknown) =>
  new Request(`${base(tenantId)}${path}`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });

type Handle = (req: Request) => Promise<Response>;

async function composed(handle: Handle, tenantId = "alpha"): Promise<readonly QueuePostView[]> {
  expect((await handle(post(tenantId, "v1/admin/compose", { facts: "We now mow on Saturdays, 8 to noon." }))).status).toBe(201);
  const queue = (await (await handle(get(tenantId, "v1/admin/posts"))).json()) as QueueWire;
  return queue.sections.today;
}

const on = (rows: readonly QueuePostView[], platform: Platform) => rows.find((r) => r.platform === platform)!;
const stored = async (id: string, tenantId = "alpha") => (await postStore(test.db, { tenantId }).get(id))!;
async function refusal(res: Response): Promise<[number, string]> {
  return [res.status, ((await res.json()) as { error: { message: string } }).error.message];
}

describe("the media route (POST v1/admin/posts/{post}/media)", () => {
  it("is in the route table, asks for social.manage, and has a sibling to put the cards back", () => {
    expect(SOCIAL_ADMIN_ROUTES.find((r) => r.kind === "media")).toMatchObject({ method: "POST", path: "v1/admin/posts/{post}/media", permission: "social.manage" });
    expect(SOCIAL_ADMIN_ROUTES.find((r) => r.kind === "cards")).toMatchObject({ method: "POST", path: "v1/admin/posts/{post}/cards", permission: "social.manage" });
    expect([SOCIAL_ADMIN_ROUTE_PERMISSIONS.media, SOCIAL_ADMIN_ROUTE_PERMISSIONS.cards]).toEqual(["social.manage", "social.manage"]);
  });

  it("puts a good upload on the draft as its one image, keeping the drawn cards under it, and stores it", async () => {
    const { handle } = handlerFor();
    const tiktok = on(await composed(handle), "tiktok");
    const res = await handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media: VIDEO }));
    expect(res.status).toBe(200);
    const expected = [{ url: VIDEO.url, alt: "", width: 1920, height: 1080, source: "upload", isVideo: true, durationSeconds: 12.5, drawn: tiktok.images }];
    expect(((await res.json()) as { post: QueuePostView }).post.images).toEqual(expected);
    // The row itself (setImages), its words and their edit stamp untouched.
    const row = await stored(tiktok.id);
    expect(row.images).toEqual(expected);
    expect([row.text, row.updatedAt.toISOString(), row.status]).toEqual([tiktok.text, tiktok.updatedAt, "draft"]);
    // Only that platform: the others keep their cards.
    const today = ((await (await handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire).sections.today;
    expect(today.filter((r) => uploadOf(r.images)).map((r) => r.id)).toEqual([tiktok.id]);
  });

  it("works on an approved post too, and a second upload keeps the first's drawn cards", async () => {
    const { handle } = handlerFor();
    const x = on(await composed(handle), "x");
    expect((await handle(post("alpha", "v1/admin/approve", { ids: [x.id] }))).status).toBe(200);
    expect((await handle(post("alpha", `v1/admin/posts/${x.id}/media`, { media: VIDEO }))).status).toBe(200);
    expect((await handle(post("alpha", `v1/admin/posts/${x.id}/media`, { media: PHOTO }))).status).toBe(200);
    const row = await stored(x.id);
    expect(row.status).toBe("approved");
    expect(row.images).toEqual([{ ...PHOTO, source: "upload", drawn: x.images }]);
  });

  it("refuses a bad address or kind with a sentence, and changes nothing", async () => {
    const { handle } = handlerFor();
    const tiktok = on(await composed(handle), "tiktok");
    for (const [media, words] of [
      [{ ...VIDEO, url: "http://files.example.com/clip.mp4" }, "https:// web address"],
      [{ ...VIDEO, isVideo: "video" }, "isVideo: true or false"],
      [{ ...VIDEO, width: -5 }, "whole numbers of pixels"],
      [undefined, "Send the photo or video as"],
    ] as const) {
      const [status, message] = await refusal(await handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media })));
      expect(status).toBe(400);
      expect(message).toContain(words);
    }
    expect((await stored(tiktok.id)).images).toEqual(tiktok.images);
  });

  it("refuses a post that's been posted or skipped, or has gone stale, and a platform with no pictures", async () => {
    const life: CreateSocialAdminHandlersOptions["life"] = ({ day }) => ({ until: new Date(`${day}T12:00:00Z`), label: "Good until noon" });
    const { handle } = handlerFor();
    const rows = await composed(handle);
    const [x, bluesky, reddit] = [on(rows, "x"), on(rows, "bluesky"), on(rows, "reddit")];
    expect((await handle(post("alpha", `v1/admin/posts/${x.id}/posted`, { url: "https://x.com/alpha/status/1" }))).status).toBe(200);
    expect((await handle(post("alpha", `v1/admin/posts/${bluesky.id}/skip`, {}))).status).toBe(200);
    for (const id of [x.id, bluesky.id]) {
      const [status, message] = await refusal(await handle(post("alpha", `v1/admin/posts/${id}/media`, { media: VIDEO })));
      expect([status, message]).toEqual([409, "That post can't change now: it's been posted or skipped, or it expired."]);
    }
    // Past its life (noon, and it's 3 PM): expired as of now, even though the table still says draft.
    const stale = handlerFor({ life });
    const tiktok = on(rows, "tiktok");
    expect((await stale.handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media: TALL_VIDEO }))).status).toBe(409);
    expect((await stored(tiktok.id)).images).toEqual(tiktok.images);
    expect(await refusal(await handle(post("alpha", `v1/admin/posts/${reddit.id}/media`, { media: PHOTO })))).toEqual([400, "Reddit posts here are words only, with no photo or video."]);
  });

  it("asks the app's allowMediaUrl, with the company, and refuses an address it doesn't own", async () => {
    const asked: [string, string][] = [];
    const { handle } = handlerFor({
      allowMediaUrl: (url, ctx) => {
        asked.push([url, ctx.tenantId]);
        return url.startsWith("https://files.example.com/uploads/");
      },
    });
    const tiktok = on(await composed(handle), "tiktok");
    const elsewhere = { ...TALL_VIDEO, url: "https://evil.example.net/clip.mp4" };
    expect(await refusal(await handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media: elsewhere })))).toEqual([
      400,
      "That file isn't one of this site's own uploads, so it can't go on a post. Upload it here.",
    ]);
    expect((await stored(tiktok.id)).images).toEqual(tiktok.images);
    expect((await handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media: TALL_VIDEO }))).status).toBe(200);
    expect(asked).toEqual([
      [elsewhere.url, "alpha"],
      [TALL_VIDEO.url, "alpha"],
    ]);
    expect(uploadOf((await stored(tiktok.id)).images)?.url).toBe(TALL_VIDEO.url);
  });

  it("never reaches another company's post", async () => {
    const { handle } = handlerFor();
    const tiktok = on(await composed(handle), "tiktok");
    expect((await handle(post("bravo", `v1/admin/posts/${tiktok.id}/media`, { media: VIDEO }))).status).toBe(404);
    expect((await handle(post("bravo", `v1/admin/posts/${tiktok.id}/cards`, {}))).status).toBe(404);
    expect((await stored(tiktok.id)).images).toEqual(tiktok.images);
  });
});

describe("the drawn cards, kept and put back (POST v1/admin/posts/{post}/cards)", () => {
  it("puts the kept cards back, and leaves a draft already showing its cards as it is", async () => {
    const { handle } = handlerFor();
    const tiktok = on(await composed(handle), "tiktok");
    await handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media: TALL_VIDEO }));
    const back = await handle(post("alpha", `v1/admin/posts/${tiktok.id}/cards`, {}));
    expect(back.status).toBe(200);
    expect(((await back.json()) as { post: QueuePostView }).post.images).toEqual(tiktok.images);
    expect((await stored(tiktok.id)).images).toEqual(tiktok.images);
    const again = await handle(post("alpha", `v1/admin/posts/${tiktok.id}/cards`, {}));
    expect([again.status, ((await again.json()) as { post: QueuePostView }).post.images]).toEqual([200, tiktok.images]);
  });

  it("won't change a post that's gone out", async () => {
    const { handle } = handlerFor();
    const x = on(await composed(handle), "x");
    await handle(post("alpha", `v1/admin/posts/${x.id}/media`, { media: PHOTO }));
    await handle(post("alpha", `v1/admin/posts/${x.id}/posted`, { url: "https://x.com/alpha/status/2" }));
    expect((await handle(post("alpha", `v1/admin/posts/${x.id}/cards`, {}))).status).toBe(409);
    expect(uploadOf((await stored(x.id)).images)?.url).toBe(PHOTO.url);
  });

  it("gives a new look to the cards kept under an upload, so they come back in it, and leaves the upload", async () => {
    const { handle } = handlerFor();
    const rows = await composed(handle);
    const tiktok = on(rows, "tiktok");
    await handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media: TALL_VIDEO }));
    const res = await handle(post("alpha", `v1/admin/posts/${on(rows, "x").id}/look`, { look: "party" }));
    expect(res.status).toBe(200);
    const row = await stored(tiktok.id);
    expect(uploadOf(row.images)?.url).toBe(TALL_VIDEO.url);
    expect(drawnCardsOf(row.images).every((c) => c.url.endsWith("&look=party"))).toBe(true);
    await handle(post("alpha", `v1/admin/posts/${tiktok.id}/cards`, {}));
    expect((await stored(tiktok.id)).images.every((c) => c.url.endsWith("&look=party") && c.source === undefined)).toBe(true);
  });

  it("redraws a saved hook on the kept cards, not on the person's file", async () => {
    const asked: DraftImage[][] = [];
    const { handle } = handlerFor({
      redraw: (images, change) => {
        asked.push([...images]);
        return images.map((i) => ({ ...i, url: `${i.url}&hook2=${encodeURIComponent(change.hook)}` }));
      },
    });
    const tiktok = on(await composed(handle), "tiktok");
    await handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media: TALL_VIDEO }));
    expect((await handle(post("alpha", `v1/admin/posts/${tiktok.id}`, { text: tiktok.text, hook: "Saturdays now.", firstComment: null }))).status).toBe(200);
    expect(asked).toEqual([tiktok.images]);
    const row = await stored(tiktok.id);
    expect(uploadOf(row.images)?.url).toBe(TALL_VIDEO.url);
    expect(drawnCardsOf(row.images).every((c) => c.url.endsWith("&hook2=Saturdays%20now."))).toBe(true);
  });

  it("asks canRestyle about the kept cards, and hands a posting session the upload without them", async () => {
    const seen: string[][] = [];
    const { handle } = handlerFor({
      canRestyle: (images) => {
        seen.push(images.map((i) => i.url));
        return true;
      },
    });
    const tiktok = on(await composed(handle), "tiktok");
    await handle(post("alpha", `v1/admin/posts/${tiktok.id}/media`, { media: TALL_VIDEO }));
    seen.length = 0;
    const queue = (await (await handle(get("alpha", "v1/admin/posts"))).json()) as QueueWire;
    expect(on(queue.sections.today, "tiktok").canRestyle).toBe(true);
    expect(seen).toContainEqual(tiktok.images.map((i) => i.url));
    expect(seen.flat()).not.toContain(TALL_VIDEO.url);
    await handle(post("alpha", "v1/admin/approve", { ids: [tiktok.id] }));
    const session = (await (await handle(get("alpha", "v1/admin/approved"))).json()) as PostingSessionWire;
    expect(session.posts.find((p) => p.id === tiktok.id)!.images).toEqual([{ url: TALL_VIDEO.url, alt: "", width: 1080, height: 1920, source: "upload", isVideo: true, durationSeconds: 9 }]);
  });
});
