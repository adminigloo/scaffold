import { and, eq, inArray, isNotNull, lt, notLike, or, sql } from "drizzle-orm";
import { DAY_MS, utcDayKey, utcDayStart } from "./day.js";
import { estimatorPhotos, estimatorRequesterSalts, estimatorTakeoffs } from "./schema.js";
import type { EstimatorDb } from "./types.js";

/**
 * WHO IS ASKING, WITHOUT KEEPING WHO THEY ARE (0.8). The per-visitor photo
 * reading count and the photo cap need to know that two requests came from
 * the same visitor; nothing needs to know who that visitor was, or that the
 * one from Tuesday is the one from Friday.
 *
 * BEFORE 0.8 the key stored with each takeoff and photo was
 * `sha256(tenantId + ":" + ip)`: no secret, kept forever. The tenant id is
 * known and there are only 2^32 IPv4 addresses, so anyone with a copy of the
 * table could recover every visitor's address in minutes.
 *
 * NOW (the site analytics' cookieless method, from adminigloo-studio's photo
 * log): `"r1:"` + the first 16 bytes, as 32 hex, of HMAC-SHA256 of
 * `tenantId|requesterKey` under a random salt that exists for ONE UTC day
 * (`estimator_requester_salts`). Within a day the same visitor gets the same
 * key, so the limits hold; the next day's key is unrelated. Once a row is
 * older than yesterday's start its key is set to null and the old salts are
 * deleted (`clearRequesterHashes`), so the key can't be checked against a
 * guess any more. Yesterday's key is kept because the photo cap is a ROLLING
 * 24 hours: a photo at 23:30 UTC still counts at 00:30.
 *
 * Web Crypto only (no node:crypto), so it runs in Node, edge runtimes and tests.
 */

/** Every requester key this version writes starts with this. A key without it is pre-0.8 (unsalted) and is cleared on sight. */
export const REQUESTER_HASH_PREFIX = "r1:";

/** Salts this process has read, per database (a test's PGlite is its own). Only a few days are ever held. */
const saltCache = new WeakMap<object, Map<string, string>>();

function remember(db: EstimatorDb, day: string, salt: string): void {
  let days = saltCache.get(db as object);
  if (!days) {
    days = new Map();
    saltCache.set(db as object, days);
  }
  if (days.size > 4) days.clear();
  days.set(day, salt);
}

function hex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The salt for one UTC day: read, or (with `create`) made the first time the
 * day is asked for. Two processes making it at once both end up with the one
 * the database kept (`ON CONFLICT DO NOTHING`, then read back).
 */
async function saltFor(db: EstimatorDb, day: string, at: Date, create: boolean): Promise<string | null> {
  const cached = saltCache.get(db as object)?.get(day);
  if (cached) return cached;
  if (create) {
    await db
      .insert(estimatorRequesterSalts)
      .values({ day, salt: hex(crypto.getRandomValues(new Uint8Array(32))), createdAt: at })
      .onConflictDoNothing({ target: estimatorRequesterSalts.day });
  }
  const [row] = (await db
    .select({ salt: estimatorRequesterSalts.salt })
    .from(estimatorRequesterSalts)
    .where(eq(estimatorRequesterSalts.day, day))
    .limit(1)) as Array<{ salt: string }>;
  if (!row) return null;
  remember(db, day, row.salt);
  return row.salt;
}

async function keyed(salt: string, tenantId: string, requesterKey: string | null): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${tenantId}|${requesterKey ?? "none"}`));
  return `${REQUESTER_HASH_PREFIX}${hex(mac).slice(0, 32)}`;
}

/**
 * The key stored for `requesterKey` (an IP, by default: `clientIpKey`) asking
 * this tenant at `at`: `"r1:"` + 32 hex, the same all that UTC day and
 * different the next. A request with no key (null: no proxy headers) gets the
 * one key every such request shares, as before.
 */
export async function requesterHashFor(db: EstimatorDb, tenantId: string, requesterKey: string | null, at: Date = new Date()): Promise<string> {
  const salt = await saltFor(db, utcDayKey(at), at, true);
  if (!salt) throw new Error("estimator: the requester salt for today couldn't be read back");
  return keyed(salt, tenantId, requesterKey);
}

/**
 * Today's key, then yesterday's when yesterday had a salt: what a ROLLING
 * 24-hour count matches (the photo cap). The first entry is the one to store.
 */
export async function requesterHashesFor(db: EstimatorDb, tenantId: string, requesterKey: string | null, at: Date = new Date()): Promise<string[]> {
  const today = await requesterHashFor(db, tenantId, requesterKey, at);
  const yesterday = await saltFor(db, utcDayKey(new Date(utcDayStart(at).getTime() - DAY_MS)), at, false);
  return yesterday ? [today, await keyed(yesterday, tenantId, requesterKey)] : [today];
}

export interface ClearRequesterHashesOptions {
  /** Default: now. */
  now?: Date;
  /** Only this tenant's rows (the inline clear after a write). Default: every tenant (the cron). Old salts go either way. */
  tenantId?: string;
}

export interface ClearRequesterHashesResult {
  /** Rows whose key was set to null. */
  takeoffs: number;
  photos: number;
  /** Salts deleted. */
  salts: number;
}

/**
 * Forget old requester keys: set `requester_hash` to null on takeoffs and
 * photos from before YESTERDAY's UTC start, and on every row still holding a
 * pre-0.8 key (no "r1:" prefix: an unsalted SHA-256 an address can be
 * guessed from), then delete the salts of those days.
 *
 * The package runs it after a takeoff or a public photo write (once a UTC
 * day per tenant per process), and `purgeOrphanPhotos` runs it site-wide, so
 * the daily cron clears what a quiet day left behind: clearing only on write
 * kept a quiet day's keys until somebody next sent a photo (adminigloo-studio,
 * 2026-11-28). Run it from your own cron if you don't run that one.
 *
 * ON THE UPGRADE DAY the pre-0.8 keys go at once, so each visitor's count
 * starts again from zero that day. The daily AI budget and the business's
 * photo cap are counted without keys, and still hold.
 */
export async function clearRequesterHashes(db: EstimatorDb, options: ClearRequesterHashesOptions = {}): Promise<ClearRequesterHashesResult> {
  const now = options.now ?? new Date();
  const keepFrom = new Date(utcDayStart(now).getTime() - DAY_MS);
  const legacy = `${REQUESTER_HASH_PREFIX}%`;
  const one = { one: sql<number>`1` };
  const takeoffs = (
    await db
      .update(estimatorTakeoffs)
      .set({ requesterHash: null })
      .where(
        and(
          options.tenantId !== undefined ? eq(estimatorTakeoffs.tenantId, options.tenantId) : undefined,
          isNotNull(estimatorTakeoffs.requesterHash),
          or(lt(estimatorTakeoffs.createdAt, keepFrom), notLike(estimatorTakeoffs.requesterHash, legacy)),
        ),
      )
      .returning(one)
  ).length;
  const photos = (
    await db
      .update(estimatorPhotos)
      .set({ requesterHash: null })
      .where(
        and(
          options.tenantId !== undefined ? eq(estimatorPhotos.tenantId, options.tenantId) : undefined,
          isNotNull(estimatorPhotos.requesterHash),
          or(lt(estimatorPhotos.createdAt, keepFrom), notLike(estimatorPhotos.requesterHash, legacy)),
        ),
      )
      .returning(one)
  ).length;
  const oldSalts = (await db
    .select({ day: estimatorRequesterSalts.day })
    .from(estimatorRequesterSalts)
    .where(lt(estimatorRequesterSalts.day, utcDayKey(keepFrom)))) as Array<{ day: string }>;
  if (oldSalts.length > 0) {
    await db.delete(estimatorRequesterSalts).where(
      inArray(
        estimatorRequesterSalts.day,
        oldSalts.map((row) => row.day),
      ),
    );
    const cached = saltCache.get(db as object);
    for (const row of oldSalts) cached?.delete(row.day);
  }
  return { takeoffs, photos, salts: oldSalts.length };
}

/** The UTC day each (database, tenant) was last cleared in by this process. */
const clearedOn = new WeakMap<object, Map<string, string>>();

/**
 * `clearRequesterHashes` for one tenant, at most once per UTC day per
 * process: what changes at midnight is all there is to clear, so the first
 * write of a day does it and the rest skip the statements. Never throws: a
 * failure goes to `onError` and the request it follows is unchanged.
 */
export async function clearRequesterHashesDaily(
  db: EstimatorDb,
  tenantId: string,
  now: Date,
  onError?: (error: unknown) => void,
): Promise<void> {
  const day = utcDayKey(now);
  let tenants = clearedOn.get(db as object);
  if (tenants?.get(tenantId) === day) return;
  if (!tenants) {
    tenants = new Map();
    clearedOn.set(db as object, tenants);
  }
  if (tenants.size > 1000) tenants.clear();
  try {
    await clearRequesterHashes(db, { now, tenantId });
    tenants.set(tenantId, day);
  } catch (error) {
    try {
      onError?.(error);
    } catch {
      /* a broken reporter must not change the answer */
    }
  }
}
