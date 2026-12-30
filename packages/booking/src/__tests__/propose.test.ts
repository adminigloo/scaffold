import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { BusySource } from "../busy-source.js";
import { bookingBookings } from "../schema.js";
import { setWeeklyAvailability, upsertHost, upsertType, type UpsertTypeInput } from "../services/admin.js";
import type { BookingContext, BookingDb } from "../services/context.js";
import { proposeCallTimes } from "../services/propose.js";
import { book, holdSlot, listOpenSlots } from "../services/public.js";
import { spreadOverDays } from "../spread.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * proposeCallTimes on a real Postgres (PGlite): the booking page's own open
 * times for one type, one a day in the HOST's zone, read-only; a type that
 * isn't offered, an empty business or a broken database is null; a calendar
 * that can't be read degrades to internal bookings; and it never throws.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(async () => {
  await t?.close();
});

const WEEKDAYS_9_TO_5 = [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startMinute: 540, endMinute: 1020 }));
/** Monday 2026-10-05, 09:00 in Denver (MDT, UTC-6). */
const NOW = new Date("2026-10-05T15:00:00Z");

async function setup(
  options: { now?: Date; timezone?: string; type?: Partial<UpsertTypeInput>; ctx?: Partial<BookingContext>; host?: Record<string, unknown> } = {},
) {
  const ctx: BookingContext = { db: t.db, tenantId: tenant(), now: options.now ?? NOW, ...options.ctx };
  const host = await upsertHost(ctx, {
    displayName: "Jordan",
    email: "jordan@example.com",
    timezone: options.timezone ?? "America/Denver",
    ...options.host,
  });
  await setWeeklyAvailability(ctx, { hostId: host.id, windows: WEEKDAYS_9_TO_5 });
  await upsertType(ctx, { key: "intro", name: "Intro call", durationMinutes: 30, media: ["video", "phone"], ...options.type });
  return { ctx, host };
}

const dayIn = (iso: string, zone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

async function rowCount(tenantId: string): Promise<number> {
  return (await t.db.select().from(bookingBookings).where(eq(bookingBookings.tenantId, tenantId))).length;
}

describe("proposeCallTimes", () => {
  it("the first open start on each of the next days, in the host's zone, from the booking page's own list", async () => {
    const { ctx } = await setup();
    const proposed = await proposeCallTimes(ctx, { count: 3 });
    expect(proposed).not.toBeNull();
    expect(proposed!.type).toMatchObject({ key: "intro", name: "Intro call", durationMinutes: 30 });
    expect(proposed!.hostTimezone).toBe("America/Denver");
    expect(proposed!.busySync).toBe("off");
    // Monday 13:00 MDT (four hours' notice from 09:00), then 09:00 Tuesday and Wednesday.
    expect(proposed!.slots).toEqual([
      { start: "2026-10-05T19:00:00.000Z", end: "2026-10-05T19:30:00.000Z" },
      { start: "2026-10-06T15:00:00.000Z", end: "2026-10-06T15:30:00.000Z" },
      { start: "2026-10-07T15:00:00.000Z", end: "2026-10-07T15:30:00.000Z" },
    ]);
    const open = await listOpenSlots(ctx, { typeKey: "intro" });
    expect(proposed!.slots).toEqual(spreadOverDays(open.slots, { zone: "America/Denver", count: 3 }));
    expect(new Set(proposed!.slots.map((slot) => dayIn(slot.start, "America/Denver"))).size).toBe(3);
  });

  it("days are the host's, not UTC's: a host in Tokyo gets Tokyo days", async () => {
    const { ctx } = await setup({ timezone: "Asia/Tokyo" });
    const proposed = await proposeCallTimes(ctx, { count: 3 });
    expect(proposed!.hostTimezone).toBe("Asia/Tokyo");
    expect(proposed!.slots).toHaveLength(3);
    const days = proposed!.slots.map((slot) => dayIn(slot.start, "Asia/Tokyo"));
    expect(new Set(days).size).toBe(3);
    // After the first (notice-bound) one, each is 09:00 JST, which is 00:00Z.
    expect(proposed!.slots.slice(1).every((slot) => slot.start.endsWith("T00:00:00.000Z"))).toBe(true);
  });

  it("a spring-forward week: Monday after the change is 09:00 MDT, an hour earlier in UTC", async () => {
    // Thursday 2027-03-11, 08:00 MST. Denver moves to MDT on Sunday the 14th.
    const { ctx } = await setup({ now: new Date("2027-03-11T15:00:00Z") });
    const proposed = await proposeCallTimes(ctx, { count: 3 });
    expect(proposed!.slots.map((slot) => slot.start)).toEqual([
      "2027-03-11T19:00:00.000Z", // Thursday 12:00 MST, four hours on
      "2027-03-12T16:00:00.000Z", // Friday 09:00 MST
      "2027-03-15T15:00:00.000Z", // Monday 09:00 MDT
    ]);
  });

  it("picks the type asked for, and an unknown or retired one is null", async () => {
    const { ctx } = await setup();
    await upsertType(ctx, { key: "deep-dive", name: "Deep dive", durationMinutes: 60, media: ["video"] });
    expect((await proposeCallTimes(ctx, { typeKey: "deep-dive", count: 2 }))!.type.key).toBe("deep-dive");
    expect(await proposeCallTimes(ctx, { typeKey: "no-such-type", count: 2 })).toBeNull();
    await upsertType(ctx, { key: "deep-dive", name: "Deep dive", durationMinutes: 60, media: ["video"], isActive: false });
    expect(await proposeCallTimes(ctx, { typeKey: "deep-dive", count: 2 })).toBeNull();
  });

  it("a business with nothing bookable (no hosts or types) is null", async () => {
    expect(await proposeCallTimes({ db: t.db, tenantId: tenant(), now: NOW }, { count: 3 })).toBeNull();
  });

  it("a type with nothing open is the type with no times", async () => {
    const { ctx } = await setup({ type: { horizonDays: 1, minNoticeMinutes: 24 * 60 } });
    const proposed = await proposeCallTimes(ctx, { count: 3 });
    expect(proposed).not.toBeNull();
    expect(proposed!.slots).toEqual([]);
  });

  it("leaves out times already held or booked, and holds and books nothing itself", async () => {
    const { ctx } = await setup();
    await holdSlot(ctx, { typeKey: "intro", start: "2026-10-05T19:00:00.000Z" });
    await book(ctx, { typeKey: "intro", start: "2026-10-06T15:00:00.000Z", name: "Ada", email: "ada@example.com", medium: "video" });
    const before = await rowCount(ctx.tenantId);
    const proposed = await proposeCallTimes(ctx, { count: 3 });
    expect(proposed!.slots[0]!.start).toBe("2026-10-05T19:30:00.000Z");
    expect(proposed!.slots[1]!.start).toBe("2026-10-06T15:30:00.000Z");
    expect(await rowCount(ctx.tenantId)).toBe(before);
  });

  it("a calendar that can't be read: times from internal bookings, said as degraded", async () => {
    const source: BusySource = {
      busy: async () => {
        throw new Error("calendar fetch failed: HTTP 404");
      },
    };
    const { ctx } = await setup({
      host: { busyIcsUrl: "https://calendar.google.com/calendar/ical/x/private-secret/basic.ics" },
      ctx: { busySource: source },
    });
    const proposed = await proposeCallTimes(ctx, { count: 3 });
    expect(proposed!.busySync).toBe("degraded");
    expect(proposed!.slots).toHaveLength(3);
  });

  it("never throws: a broken database, a missing tenant, a count that isn't one", async () => {
    const broken = new Proxy(
      {},
      {
        get: () => () => {
          throw new Error("connection refused");
        },
      },
    ) as unknown as BookingDb;
    expect(await proposeCallTimes({ db: broken, tenantId: "t" }, { count: 3 })).toBeNull();
    expect(await proposeCallTimes({ db: t.db, tenantId: "" }, { count: 3 })).toBeNull();
    const { ctx } = await setup();
    expect((await proposeCallTimes(ctx, { count: 0 }))!.slots).toEqual([]);
    expect((await proposeCallTimes(ctx, { count: Number.NaN }))!.slots).toEqual([]);
  });
});
