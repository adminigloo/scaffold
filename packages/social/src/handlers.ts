import { composeUrl, mergePlatformRuleOverrides, resolvePlatformRules, type PlatformRuleOverrides, type PlatformRules } from "./platforms.js";
import type { SocialPermission } from "./permissions.js";
import { SOCIAL_ADMIN_ROUTE_PERMISSIONS, type SocialAdminRouteKind } from "./routes.js";
import type { SocialPostTable } from "./schema.js";
import { LAUNCH_FACTS_MAX, parseHashtags } from "./sources.js";
import { isWebAddress, postStore, type QueuedPost, type SocialDb } from "./store.js";
import { asOf, effectiveStatus, isOpen } from "./expiry.js";
import { absoluteImageUrl, drawnCardsOf, imagesToPost, readUploadedMedia, uploadOf, withDrawnCards, withUpload } from "./media.js";
import { PLATFORM_IDS, type DraftImage, type Platform, type PostLife, type PostSource } from "./types.js";
import { postView } from "./view.js";
import { lookKeys } from "./look-choices.js";
import type { CalendarEntry, CalendarWire, CardFormatSet, ComposeWire, LookChoices, PostingSessionWire, QueueWire, ResultRow, ResultsWire, SocialPreferences } from "./wire.js";
import { METRIC_TIMES, postMetricsOf, readPostNumbers, type MetricTime, type PostResults } from "./results.js";
import { CALENDAR_MAX_DAYS, calendarRange, daysBetween, isDay, PLAN_AHEAD_DAYS, plannable, type DayRule } from "./days.js";
import { socialPreferencesOf } from "./preferences.js";
import { aiWritesOf, writePost, type AiWrites, type WriterOptions } from "./writer.js";

/**
 * THE POSTS SCREEN'S HANDLER (social 0.1), mounted by the app at
 * /api/app/{company id}/posts (a company's) or /api/admin/posts (the site's
 * own, or one business's). Every route asks `authorize(req, permission,
 * tenantId)` for its one key (SOCIAL_ADMIN_ROUTE_PERMISSIONS: social.view to
 * look, social.manage to change). A post named in the path is read INSIDE
 * the company the request resolved to: another company's is "not found",
 * exactly like one that doesn't exist; ids in a body (approve's) only ever
 * match the company's own. POSTs from another site are refused. No CORS.
 *
 * NOTHING HERE POSTS ANYTHING. The app builds drafts, a person approves
 * them, and a person (or an agent in their browser) posts them by hand and
 * marks each posted with its link. No platform's API is called, ever.
 */

/** COPIED FROM @adminigloo/customers' admin-handlers.ts (isCrossSiteRequest); change both or neither. */
export function isCrossSiteRequest(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null) {
    const verdict = site.trim().toLowerCase();
    return !(verdict === "same-origin" || verdict === "none");
  }
  const origin = req.headers.get("origin");
  if (origin !== null && origin.trim().toLowerCase() === "null") return true;
  const source = origin ?? req.headers.get("referer");
  if (source) {
    const host = (value: string) => {
      try {
        return new URL(value).host.toLowerCase();
      } catch {
        return null;
      }
    };
    const from = host(source);
    if (!from) return true;
    const forwarded = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    return !(from === host(req.url) || (forwarded !== undefined && forwarded !== "" && from === forwarded));
  }
  for (const name of req.headers.keys()) {
    if (name.toLowerCase().startsWith("sec-fetch-")) return true;
  }
  return false;
}

class HttpRefusal extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const NOT_HERE = "That isn't here.";
const PLAN_REFUSAL = `Pick a day from today to a year ahead (${PLAN_AHEAD_DAYS} days).`;
const INTERNAL = "Something went wrong. Please try again.";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" } });
}

function failure(error: unknown): Response {
  if (error instanceof HttpRefusal) return json({ error: { code: error.code, message: error.message } }, error.status);
  return json({ error: { code: "internal", message: INTERNAL } }, 500);
}

/** COPIED FROM @adminigloo/customers' admin-handlers.ts (readBodyCapped): the body, refused once it passes `cap` while it streams. */
async function readBodyCapped(req: Request, cap: number): Promise<Uint8Array> {
  const tooLarge = () => new HttpRefusal("invalid", 413, "That's too much to send at once.");
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\s*\d+\s*$/.test(declared) && Number(declared) > cap) throw tooLarge();
  const body = req.body;
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > cap) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/** A JSON body, at most `cap` bytes. */
async function readJson(req: Request, cap = 16 * 1024): Promise<Record<string, unknown>> {
  const text = new TextDecoder().decode(await readBodyCapped(req, cap));
  if (text.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpRefusal("invalid", 400, "Expected a JSON body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpRefusal("invalid", 400, "Expected a JSON object.");
  return parsed as Record<string, unknown>;
}

function segmentsAfter(pathname: string, marker: string): string[] | null {
  const path = pathname.replace(/\/+$/, "");
  const at = path.lastIndexOf(marker);
  if (at < 0) return null;
  const parts = path
    .slice(at + marker.length)
    .split("/")
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return "";
      }
    });
  return parts.some((part) => part === "") ? null : parts;
}

function adminRoute(method: string, pathname: string): { kind: SocialAdminRouteKind; id: string | null } | null {
  const parts = segmentsAfter(pathname, "/v1/admin/");
  if (!parts) return null;
  const [a, b, c] = parts;
  const n = parts.length;
  if (method === "GET") {
    if (n === 1 && a === "posts") return { kind: "list", id: null };
    if (n === 1 && a === "approved") return { kind: "approved", id: null };
    if (n === 1 && a === "card-formats") return { kind: "card-formats", id: null };
    if (n === 1 && a === "calendar") return { kind: "calendar", id: null };
    if (n === 1 && a === "results") return { kind: "results", id: null };
    return null;
  }
  if (method !== "POST") return null;
  if (n === 1 && a === "compose") return { kind: "compose", id: null };
  if (n === 1 && a === "preferences") return { kind: "preferences", id: null };
  if (n === 1 && a === "approve") return { kind: "approve", id: null };
  if (n === 2 && a === "posts") return { kind: "edit", id: b! };
  if (n === 3 && a === "posts" && c === "posted") return { kind: "posted", id: b! };
  if (n === 3 && a === "posts" && c === "skip") return { kind: "skip", id: b! };
  if (n === 3 && a === "posts" && c === "look") return { kind: "look", id: b! };
  if (n === 3 && a === "posts" && c === "media") return { kind: "media", id: b! };
  if (n === 3 && a === "posts" && c === "cards") return { kind: "cards", id: b! };
  if (n === 3 && a === "posts" && c === "day") return { kind: "day", id: b! };
  if (n === 3 && a === "posts" && c === "metrics") return { kind: "metrics", id: b! };
  return null;
}

/** Where the handler is mounted, from a request to it: everything before "/v1/admin/". */
function mountOf(req: Request): string {
  const path = new URL(req.url).pathname;
  const at = path.lastIndexOf("/v1/admin/");
  return at < 0 ? path : path.slice(0, at);
}

/** Today in a time zone, as YYYY-MM-DD (UTC for a zone this runtime doesn't know). */
export function dayIn(timeZone: string | null | undefined, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export type SocialAuthorizeResult = boolean | { userId?: string | number | null } | Response;

/** What a person composed, as the handler hands it to the app's `compose`. */
export interface ComposeRequest {
  readonly tenantId: string;
  readonly userId: string | null;
  /** The facts as typed, whitespace tidied: 1 to 1,200 characters. */
  readonly facts: string;
  /** The page it points to, checked to be a web address; null: the app's default. */
  readonly link: string | null;
  /** Five at most, each "#word". */
  readonly hashtags: readonly string[];
  /** The post's key, new for every compose: "launch:<time><random>". */
  readonly key: string;
  /** The day it's planned for, in the business's own time zone: today unless the person picked a later one (social 0.10). */
  readonly day: string;
  readonly now: Date;
}

/** Who a person's choices are kept for (social 0.10): one person, in one company. */
export interface PreferencesContext {
  readonly tenantId: string;
  readonly userId: string;
}

export interface CreateSocialAdminHandlersOptions {
  readonly db: SocialDb;
  /** The table, when the app named its own (`defineSocialTables({ prefix })`). */
  readonly table?: SocialPostTable;
  /** A fixed company (the site's own "*", or one business). Pass this or `resolveTenant`. */
  readonly tenantId?: string;
  readonly resolveTenant?: (req: Request) => string | null | Promise<string | null>;
  readonly authorize: (req: Request, permission: SocialPermission, tenantId: string) => SocialAuthorizeResult | Promise<SocialAuthorizeResult>;
  /** The post a person's facts become: the app's author, voice, platforms, link default and images (`launchSource` does most of it). */
  readonly compose: (input: ComposeRequest) => PostSource | Promise<PostSource>;
  /** How the AI writes for this company: its metered `complete` (or null for none), its honesty check, the mode. */
  readonly writer: (ctx: { readonly tenantId: string; readonly userId: string | null }) => WriterOptions | Promise<WriterOptions>;
  /**
   * The looks a person can switch a post's pictures to (social 0.6), as two
   * choices since 0.7: a list (the backgrounds) and, if any, a switch over
   * them (confetti), each look a key in the card assets' looks. Needs
   * `restyle`. None: the pictures keep the look they were made in.
   */
  readonly looks?: (tenantId: string) => LookChoices | Promise<LookChoices>;
  /**
   * A post's pictures in another look: the app re-signs each card with it
   * (the app holds the key, and knows its own cards). Null, or a picture that
   * isn't one of the app's cards: they stay as they are.
   */
  readonly restyle?: (images: readonly DraftImage[], look: string, ctx: { readonly tenantId: string }) => readonly DraftImage[] | null | Promise<readonly DraftImage[] | null>;
  /**
   * Whether `restyle` can redraw these pictures here (social 0.7.1): false for
   * pictures this server didn't make (another server's cards, which it can't
   * sign again). The queue marks each such row, and the screen switches its
   * Look controls off with a note saying where its look can be changed. None:
   * every row can.
   */
  readonly canRestyle?: (images: readonly DraftImage[], ctx: { readonly tenantId: string }) => boolean;
  /**
   * A post's pictures after a person saves an edit (social 0.7.6): the hook is
   * on the cards, so a saved hook has to reach them. Called after every saved
   * edit of a row with pictures, with the hook as saved, the hook before the
   * edit and the row's platform; the app re-signs its cards (`rehookCards`
   * swaps the hook on the cards that carry it) and may refresh any other words
   * of its own. Null keeps the pictures as they are. A redraw that throws keeps
   * them too, and is reported to `onError`; the edit itself is still saved.
   * None: the pictures keep the hook they were drawn with, and the screen says so.
   */
  readonly redraw?: (
    images: readonly DraftImage[],
    change: { readonly hook: string; readonly previousHook: string; readonly platform: Platform },
    ctx: { readonly tenantId: string },
  ) => readonly DraftImage[] | null | Promise<readonly DraftImage[] | null>;
  /**
   * Every card format, as samples in the company's own brand, for "See every
   * card format". Since 0.7, in the look the screen asks for (one of `looks`'),
   * or none. None: an empty list.
   */
  readonly cardFormats?: (tenantId: string, options: { readonly look: string | null }) => readonly CardFormatSet[] | Promise<readonly CardFormatSet[]>;
  /**
   * Which addresses a person's own photo or video may come from (social 0.8):
   * the app's own storage, so the media route can't be pointed at any file on
   * the web. Called with the upload's https address; false refuses it. None:
   * any https address is taken (the address is still checked to be https).
   */
  readonly allowMediaUrl?: (url: string, ctx: { readonly tenantId: string }) => boolean | Promise<boolean>;
  /**
   * The app's own platform rules over PLATFORMS (social 0.9), field by field:
   * Facebook's link in the first comment (`{ facebook: { linkIn: "comment" } }`),
   * a fold, a hashtag count. Drafting uses them (the writer's own
   * `platformRules` go on top), and so does the screen (`QueueWire.platformRules`:
   * the preview, the count, the checklist, where it says the link goes). A
   * value that isn't a rule throws here, when the handler is made.
   */
  readonly platformRules?: PlatformRuleOverrides;
  /**
   * The platforms the app posts to (social 0.9), for the compose form's
   * hashtag hint (`QueueWire.platforms`). None: the platforms its posts have.
   */
  readonly platforms?: readonly Platform[];
  /**
   * Where the app keeps each person's choices for the screen (social 0.10):
   * the platforms they hide, the calendar's view. `read` answers what was
   * written (anything: it's cleaned on the way out); `write` stores it. Kept
   * per person, so the same checkmarks show on their phone and their
   * computer. None: the screen keeps them in the browser.
   */
  readonly preferences?: {
    readonly read: (ctx: PreferencesContext) => unknown;
    readonly write: (ctx: PreferencesContext, preferences: SocialPreferences) => void | Promise<void>;
  };
  /**
   * What the app measured for its posts that went out (social 0.11), by post
   * key: visits through the post's tagged link (`utm_content` is the key) and
   * what those visitors did, from the app's own analytics. Asked for the keys
   * of posts with something posted; a key left out shows nothing. Never a
   * platform's API: those numbers are typed in (`metrics`). None: no app
   * numbers on the screen.
   */
  readonly results?: (ctx: { readonly tenantId: string }, keys: readonly string[]) => Readonly<Record<string, PostResults>> | Promise<Readonly<Record<string, PostResults>>>;
  /** Today for the company (YYYY-MM-DD), in its own time zone. Default UTC. */
  readonly today?: (tenantId: string, now: Date) => string | Promise<string>;
  /**
   * The app's own rule for the days a post can move to (social 0.13), beside
   * the year-ahead one: a seasonal post kept to its season, say. Asked on
   * every move (`POST v1/admin/posts/{post}/day`) with the post and the day
   * it's asked to move to; its sentence is the refusal (400). Give the screen
   * the same rule (`<PostsAdmin dayRule>`), so Change day and the calendar
   * say so before anything is sent. None: any day from today to a year ahead.
   */
  readonly dayRule?: DayRule;
  /**
   * How long each kind of post is worth posting (./expiry.ts). Past it, a
   * draft or an approved post reads expired: it can't be approved and it
   * leaves the posting list. None: posts never go stale.
   */
  readonly life?: PostLife;
  /** What approving means: "open" (the default) or "strict" (only an approved post can be marked posted; ./store.ts). */
  readonly approval?: "open" | "strict";
  readonly now?: () => Date;
  readonly onError?: (error: unknown, context: { tenantId: string | null; route: string }) => void;
}

/** A compose key nobody can guess or repeat by accident: the time, then a little randomness. */
function composeKey(now: Date): string {
  const random = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(36).padStart(2, "0")).join("");
  return `launch:${now.getTime().toString(36)}${random}`;
}

export function createSocialAdminHandlers(options: CreateSocialAdminHandlersOptions): { handle: (req: Request) => Promise<Response> } {
  if (!options.tenantId && !options.resolveTenant) throw new Error("createSocialAdminHandlers: pass tenantId or resolveTenant");
  if (typeof options.authorize !== "function") throw new Error("createSocialAdminHandlers: pass authorize (your permission check)");
  if (typeof options.compose !== "function" || typeof options.writer !== "function") throw new Error("createSocialAdminHandlers: pass compose and writer");
  if (options.looks && typeof options.restyle !== "function") throw new Error("createSocialAdminHandlers: looks needs restyle (how a post's pictures change look)");
  // The app's platform rules (social 0.9), checked once here: a slip fails where the app starts, not in a post.
  let rules: PlatformRules;
  try {
    rules = resolvePlatformRules(options.platformRules);
  } catch (error) {
    throw new Error(`createSocialAdminHandlers: ${error instanceof Error ? error.message : String(error)}`);
  }
  const strays = (options.platforms ?? []).filter((p) => !PLATFORM_IDS.includes(p));
  if (strays.length) throw new Error(`createSocialAdminHandlers: platforms has ${strays.join(", ")}, which isn't a platform (${PLATFORM_IDS.join(", ")})`);
  /** The writer for one request, with the handler's platform rules under its own. */
  const writerFor = async (ctx: { readonly tenantId: string; readonly userId: string | null }): Promise<WriterOptions> => {
    const writer = await options.writer(ctx);
    const platformRules = mergePlatformRuleOverrides(options.platformRules, writer.platformRules);
    return platformRules ? { ...writer, platformRules } : writer;
  };
  const report = (error: unknown, tenantId: string | null, route: string) => {
    try {
      options.onError?.(error, { tenantId, route });
    } catch {
      /* never let a reporter break an answer */
    }
  };
  const clock = options.now ?? (() => new Date());
  /** The app's own numbers for these posts (social 0.11); null when it measures none or can't say right now. */
  const resultsFor = async (tenantId: string, keys: readonly string[], route: string): Promise<Readonly<Record<string, PostResults>> | null> => {
    if (!options.results || !keys.length) return null;
    try {
      return await options.results({ tenantId }, keys);
    } catch (error) {
      report(error, tenantId, route);
      return null;
    }
  };
  const notFound = () => new HttpRefusal("not_found", 404, NOT_HERE);

  async function handle(req: Request): Promise<Response> {
    const matched = adminRoute(req.method, new URL(req.url).pathname);
    if (!matched) return failure(notFound());
    if (req.method === "POST" && isCrossSiteRequest(req)) return failure(new HttpRefusal("cross_site", 403, "This request came from another site, so it was refused."));
    let tenantId: string | null = null;
    try {
      tenantId = options.resolveTenant ? await options.resolveTenant(req) : (options.tenantId ?? null);
      if (!tenantId) return failure(notFound());
      const verdict = await options.authorize(req, SOCIAL_ADMIN_ROUTE_PERMISSIONS[matched.kind], tenantId);
      if (verdict instanceof Response) return verdict;
      if (!verdict) return failure(new HttpRefusal("forbidden", 403, "You don't have permission to do that."));
      const userId = typeof verdict === "object" && verdict.userId !== undefined && verdict.userId !== null ? String(verdict.userId) : null;
      const scoped: string = tenantId;
      const queue = postStore(options.db, { tenantId: scoped, ...(options.table ? { table: options.table } : {}), ...(options.approval ? { approval: options.approval } : {}) });
      const now = clock();
      const today = async () => (options.today ? await options.today(scoped, now) : dayIn("UTC", now));
      /** One of this company's posts, or "not found". */
      const own = async (id: string): Promise<QueuedPost> => {
        const post = await queue.get(id);
        if (!post) throw notFound();
        return post;
      };

      switch (matched.kind) {
        case "list": {
          const day = await today();
          const sections = await queue.sections(day, { life: options.life, now });
          const lookable = options.looks && options.restyle ? options.canRestyle : undefined;
          const view = (rows: readonly QueuedPost[]) =>
            rows.map((r) => {
              const v = postView(r, options.life, now);
              // A person's own photo or video keeps the drawn cards under it (social 0.8): those are what a look redraws.
              const cards = drawnCardsOf(r.images);
              return lookable && cards.length ? { ...v, canRestyle: lookable(cards, { tenantId: scoped }) } : v;
            });
          const looks = options.looks && options.restyle ? await options.looks(scoped) : null;
          // What the app's writer has the AI write, and its platform rules (social 0.9), for the screen's words,
          // preview and checklist. The writer is only asked for its options here: no AI is called.
          let aiWrites: AiWrites | null = null;
          let platformRules = options.platformRules ?? null;
          try {
            const writer = await writerFor({ tenantId: scoped, userId });
            resolvePlatformRules(writer.platformRules);
            aiWrites = aiWritesOf(writer);
            platformRules = writer.platformRules ?? null;
          } catch (error) {
            report(error, scoped, "list:writer");
          }
          // This person's choices (social 0.10): a slip reading them never takes the queue down.
          let preferences: SocialPreferences | null = null;
          if (options.preferences && userId) {
            try {
              preferences = socialPreferencesOf(await options.preferences.read({ tenantId: scoped, userId }));
            } catch (error) {
              report(error, scoped, "list:preferences");
            }
          }
          // What the app measured for the posts that went out (social 0.11): a slip never takes the queue down.
          const postedKeys = [...new Set([...sections.today, ...sections.upcoming, ...sections.earlier, ...sections.history].filter((r) => r.status === "posted").map((r) => r.key))];
          const results = await resultsFor(scoped, postedKeys, "list:results");
          const wire: QueueWire = {
            today: day,
            ...(looks?.options.length ? { looks } : {}),
            ...(options.redraw ? { hookOnImages: true } : {}),
            ...(platformRules && Object.keys(platformRules).length ? { platformRules } : {}),
            ...(aiWrites ? { aiWrites } : {}),
            ...(options.platforms?.length ? { platforms: [...options.platforms] } : {}),
            ...(preferences && Object.keys(preferences).length ? { preferences } : {}),
            ...(options.preferences && userId ? { canSavePreferences: true } : {}),
            ...(results && Object.keys(results).length ? { results } : {}),
            sections: { today: view(sections.today), upcoming: view(sections.upcoming), earlier: view(sections.earlier), ready: view(sections.ready), history: view(sections.history), expired: view(sections.expired) },
          };
          return json(wire);
        }
        case "compose": {
          const body = await readJson(req);
          const facts = typeof body.facts === "string" ? body.facts.replace(/\s+/g, " ").trim() : "";
          if (!facts) throw new HttpRefusal("invalid", 400, "Write the facts first: a sentence or two.");
          if ([...facts].length > LAUNCH_FACTS_MAX) throw new HttpRefusal("invalid", 400, `Keep the facts under ${LAUNCH_FACTS_MAX.toLocaleString("en-US")} characters.`);
          const linkText = typeof body.link === "string" ? body.link.trim() : "";
          if (linkText && !isWebAddress(linkText)) throw new HttpRefusal("invalid", 400, "The link has to be a web address (https://…).");
          const hashtags = parseHashtags(typeof body.hashtags === "string" ? body.hashtags : "");
          // A later day, when the person planned one (social 0.10): today up to a year ahead.
          const todayIs = await today();
          const asked = typeof body.day === "string" && body.day.trim() !== "" ? body.day.trim() : todayIs;
          if (!plannable(asked, todayIs)) throw new HttpRefusal("invalid", 400, PLAN_REFUSAL);
          const key = composeKey(now);
          const source = await options.compose({ tenantId: scoped, userId, facts, link: linkText || null, hashtags, key, day: asked, now });
          const drafts = await writePost(source, await writerFor({ tenantId: scoped, userId }));
          let written = 0;
          let kept = 0;
          for (const draft of drafts) {
            const outcome = await queue.upsertDraft({ ...draft, key: source.key, kind: source.kind, author: source.author, day: source.day, linkUrl: draft.linkUrl ?? source.linkUrl, facts: source.facts, createdBy: userId });
            if (outcome === "written") written += 1;
            else kept += 1;
          }
          const wire: ComposeWire = { key: source.key, written, kept, note: drafts.find((d) => d.note)?.note ?? null };
          return json(wire, 201);
        }
        case "approve": {
          const body = await readJson(req);
          const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string").slice(0, 200) : [];
          if (!ids.length) throw new HttpRefusal("invalid", 400, "Choose the posts to approve.");
          // A draft gone stale (its PostLife ran out) isn't approved, even before anything marked it expired.
          const fresh = asOf(await queue.list({ ids }), options.life, now)
            .filter((r) => r.status === "draft")
            .map((r) => r.id);
          return json({ approved: await queue.approve(fresh, userId) });
        }
        case "edit": {
          const post = await own(matched.id ?? "");
          const body = await readJson(req);
          const text = typeof body.text === "string" ? body.text : "";
          const hook = typeof body.hook === "string" ? body.hook : "";
          const firstComment = typeof body.firstComment === "string" ? body.firstComment : null;
          if (!(await queue.edit(post.id, { text, hook, firstComment }))) {
            throw new HttpRefusal("conflict", 409, text.trim() ? "That post can't be edited now: it's been posted or skipped." : "A post needs its text.");
          }
          // The hook is on the cards: a saved edit reaches them through the app's redraw (social 0.7.6),
          // and the cards kept under a person's own photo or video too (social 0.8), so they come back with it.
          const cards = drawnCardsOf(post.images);
          if (options.redraw && cards.length) {
            try {
              const saved = await own(post.id);
              const images = await options.redraw(cards, { hook: saved.hook, previousHook: post.hook, platform: saved.platform }, { tenantId: scoped });
              if (images?.length) await queue.setImages(post.id, withDrawnCards(saved.images, images));
            } catch (error) {
              report(error, scoped, "edit:redraw");
            }
          }
          return json({ post: postView(await own(post.id), options.life, now) });
        }
        case "posted": {
          const post = await own(matched.id ?? "");
          const body = await readJson(req);
          const url = typeof body.url === "string" ? body.url : "";
          if (!(await queue.markPosted(post.id, url, userId))) {
            throw post.status === "skipped"
              ? new HttpRefusal("conflict", 409, "That post was skipped, so it can't be marked posted.")
              : options.approval === "strict" && post.status !== "approved" && post.status !== "posted" && isWebAddress(String(url).trim())
                ? new HttpRefusal("conflict", 409, "Approve it first: here, only an approved post can be marked posted.")
              : new HttpRefusal("invalid", 400, "Paste the post's own link (https://…).");
          }
          return json({ post: postView(await own(post.id), options.life, now) });
        }
        case "skip": {
          const post = await own(matched.id ?? "");
          if (!(await queue.skip(post.id))) throw new HttpRefusal("conflict", 409, "That post has already been posted or skipped.");
          return json({ post: postView(await own(post.id), options.life, now) });
        }
        case "look": {
          const post = await own(matched.id ?? "");
          const offered = options.looks && options.restyle ? lookKeys(await options.looks(scoped)) : [];
          if (!offered.length || !options.restyle) throw notFound();
          const body = await readJson(req);
          const look = typeof body.look === "string" ? body.look.trim() : "";
          if (!offered.includes(look)) throw new HttpRefusal("invalid", 400, "Choose one of the looks.");
          // Every platform of the post, so all its cards wear the one look; what's been posted or skipped keeps its pictures.
          const rows = (await queue.list({ keys: [post.key] })).filter((r) => (r.status === "draft" || r.status === "approved") && r.images.length > 0);
          if (!rows.length) throw new HttpRefusal("conflict", 409, "That post's pictures can't change now: it's been posted or skipped.");
          let restyled = 0;
          for (const row of rows) {
            // A person's own photo or video stays; the drawn cards kept under it take the look, for when they're put back (social 0.8).
            const cards = drawnCardsOf(row.images);
            if (!cards.length) continue;
            const images = await options.restyle(cards, look, { tenantId: scoped });
            if (images?.length && (await queue.setImages(row.id, withDrawnCards(row.images, images)))) restyled += 1;
          }
          if (!restyled) throw new HttpRefusal("invalid", 400, "These pictures can't be redrawn here: they were made somewhere else. Change the look where the post was written.");
          return json({ restyled });
        }
        case "media": {
          // A person's own photo or video as the draft's media (social 0.8): the app stored it; this records where.
          const post = await own(matched.id ?? "");
          const body = await readJson(req);
          const read = readUploadedMedia(body.media);
          if (!read.ok) throw new HttpRefusal("invalid", 400, read.error);
          const rule = rules[post.platform];
          if (!rule?.image) throw new HttpRefusal("invalid", 400, `${rule?.name ?? "This platform"} posts here are words only, with no photo or video.`);
          if (!isOpen(effectiveStatus(post, options.life, now))) throw new HttpRefusal("conflict", 409, "That post can't change now: it's been posted or skipped, or it expired.");
          if (options.allowMediaUrl && !(await options.allowMediaUrl(read.media.url, { tenantId: scoped }))) {
            throw new HttpRefusal("invalid", 400, "That file isn't one of this site's own uploads, so it can't go on a post. Upload it here.");
          }
          if (!(await queue.setImages(post.id, withUpload(post.images, read.media)))) {
            throw new HttpRefusal("conflict", 409, "That post can't change now: it's been posted or skipped, or it expired.");
          }
          return json({ post: postView(await own(post.id), options.life, now) });
        }
        case "cards": {
          // The drawn cards back where the person's own photo or video was (social 0.8). A draft already showing its cards stays as it is.
          const post = await own(matched.id ?? "");
          const upload = uploadOf(post.images);
          if (upload) {
            const open = isOpen(effectiveStatus(post, options.life, now));
            if (!open || !(await queue.setImages(post.id, upload.drawn ?? []))) {
              throw new HttpRefusal("conflict", 409, "That post can't change now: it's been posted or skipped, or it expired.");
            }
          }
          return json({ post: postView(await own(post.id), options.life, now) });
        }
        case "day": {
          // Planned for another day (social 0.10): every platform of the post still to do moves together.
          const post = await own(matched.id ?? "");
          const body = await readJson(req);
          const day = typeof body.day === "string" ? body.day.trim() : "";
          if (!plannable(day, await today())) throw new HttpRefusal("invalid", 400, PLAN_REFUSAL);
          // The app's own rule for this post's days (social 0.13): a seasonal post stays in its season.
          const refused = options.dayRule ? options.dayRule({ key: post.key, kind: post.kind, day: post.day }, day) : null;
          if (typeof refused === "string" && refused.trim()) throw new HttpRefusal("invalid", 400, refused.trim());
          if (!(await queue.reschedule(post.key, day))) throw new HttpRefusal("conflict", 409, "That post can't move now: it's been posted or skipped.");
          return json({ post: postView(await own(post.id), options.life, now) });
        }
        case "calendar": {
          // Every post on a run of days (social 0.10), each platform's status as of now; this week when no days are given.
          const params = new URL(req.url).searchParams;
          const todayIs = await today();
          const week = calendarRange("week", todayIs);
          const from = params.get("from")?.trim() || week.from;
          const to = params.get("to")?.trim() || week.to;
          if (!isDay(from) || !isDay(to) || to < from) throw new HttpRefusal("invalid", 400, "Pick the days as YYYY-MM-DD, the first no later than the last.");
          if (daysBetween(from, to) >= CALENDAR_MAX_DAYS) throw new HttpRefusal("invalid", 400, `Ask for ${CALENDAR_MAX_DAYS} days at most.`);
          const rows = asOf(await queue.list({ from, to, limit: 500 }), options.life, now);
          const entries: CalendarEntry[] = rows.map((r) => ({
            id: r.id,
            key: r.key,
            kind: r.kind,
            day: r.day,
            title: r.facts.title,
            hook: r.hook,
            platform: r.platform,
            status: r.status,
            thumb: imagesToPost(r.images)[0] ?? null,
            postedUrl: r.postedUrl,
          }));
          const wire: CalendarWire = { from, to, today: todayIs, entries };
          return json(wire);
        }
        case "metrics": {
          // The platform's own numbers, read off a posted platform at 24 hours or 7 days (social 0.11).
          const post = await own(matched.id ?? "");
          const body = await readJson(req);
          const at = METRIC_TIMES.find((t) => t === body.at);
          if (!at) throw new HttpRefusal("invalid", 400, 'Say when they were read: "24h" or "7d".');
          const read = readPostNumbers(body);
          if (!read.ok) throw new HttpRefusal("invalid", 400, read.error);
          if (!(await queue.setMetrics(post.id, at as MetricTime, read.numbers, now))) throw new HttpRefusal("conflict", 409, "Numbers go on a post that's been posted: mark it posted first.");
          return json({ post: postView(await own(post.id), options.life, now) });
        }
        case "results": {
          // What worked (social 0.11): the posts that went out lately, each platform's numbers and the app's own.
          const asked = Number(new URL(req.url).searchParams.get("days") ?? "90");
          const days = Number.isInteger(asked) && asked >= 1 && asked <= 365 ? asked : 90;
          const rows = await queue.list({ statuses: ["posted"], postedSince: new Date(now.getTime() - days * 86_400_000), limit: 500 });
          const byKey = new Map<string, typeof rows>();
          for (const r of rows) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]);
          const results = (await resultsFor(scoped, [...byKey.keys()], "results")) ?? {};
          const latest = (list: typeof rows) => Math.max(...list.map((r) => r.postedAt?.getTime() ?? 0));
          const out: ResultRow[] = [...byKey.values()]
            .sort((a, b) => latest(b) - latest(a))
            .map((list) => {
              const first = list[0]!;
              return {
                key: first.key,
                kind: first.kind,
                day: first.day,
                title: first.facts.title,
                hook: first.hook,
                platforms: list.map((r) => ({ id: r.id, platform: r.platform, postedUrl: r.postedUrl, postedAt: r.postedAt ? r.postedAt.toISOString() : null, metrics: postMetricsOf(r.metrics) })),
                results: results[first.key] ?? null,
              };
            });
          const wire: ResultsWire = { days, rows: out };
          return json(wire);
        }
        case "preferences": {
          // A person's own choices for the screen (social 0.10), kept by the app for them.
          if (!options.preferences) throw notFound();
          if (!userId) throw new HttpRefusal("invalid", 400, "These choices are kept for a signed-in person, so they can't be saved here.");
          const chosen = socialPreferencesOf(await readJson(req));
          await options.preferences.write({ tenantId: scoped, userId }, chosen);
          return json({ preferences: chosen });
        }
        case "approved": {
          // Never a post that's gone stale, whether or not anything has marked it expired yet.
          const rows = asOf(await queue.list({ statuses: ["approved"] }), options.life, now).filter((r) => r.status === "approved");
          const wire: PostingSessionWire = {
            posts: rows.map((p) => ({
              id: p.id,
              key: p.key,
              kind: p.kind,
              author: p.author,
              day: p.day,
              platform: p.platform,
              platformName: rules[p.platform]?.name ?? p.platform,
              text: p.text,
              hook: p.hook,
              // What to attach: a person's own photo or video goes without the drawn cards kept under it (social 0.8).
              // A card kept as a path (social 0.13) is handed over with this site's address in front: the list leaves the site.
              images: imagesToPost(p.images).map((image) => ({ ...image, url: absoluteImageUrl(image.url, req.url) })),
              firstComment: p.firstComment,
              linkUrl: p.linkUrl,
              composeUrl: rules[p.platform] ? composeUrl(p.platform, p.text) : null,
            })),
            markPosted: { method: "POST", url: `${mountOf(req)}/v1/admin/posts/{id}/posted`, body: { url: "<the post's own link>" } },
          };
          return json(wire);
        }
        case "card-formats": {
          // The samples in one of the app's looks (social 0.7), or in none.
          const asked = new URL(req.url).searchParams.get("look")?.trim() || null;
          if (asked && !(options.looks && options.restyle ? lookKeys(await options.looks(scoped)) : []).includes(asked)) {
            throw new HttpRefusal("invalid", 400, "Choose one of the looks.");
          }
          return json({ sets: options.cardFormats ? await options.cardFormats(scoped, { look: asked }) : [] });
        }
      }
    } catch (error) {
      if (!(error instanceof HttpRefusal)) report(error, tenantId, matched.kind);
      return failure(error);
    }
  }

  return { handle };
}
