import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBookingAdminHandlers } from "../admin-handlers.js";
import { createBookingHandlers } from "../handlers.js";
import { setWeeklyAvailability, upsertHost, upsertType } from "../services/admin.js";
import type { BookingContext, BookingEvent } from "../services/context.js";
import { book } from "../services/public.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * 0.4 (QA 2026-12-16): the host's cancel and move carry `byUserId`, the
 * signed-in staff member the admin route's `authorize` named, so an app's
 * audit log can say who did it without reading the request's session. The
 * invitee's own moves and cancels carry none: nobody is signed in there.
 */

const NOW = new Date("2026-10-05T15:00:00Z");
const HOST = "https://app.lawnco.test";
const WEEKDAYS = [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startMinute: 540, endMinute: 1020 }));

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.close();
});

async function plant(label: string) {
  const tenantId = tenant(label);
  const ctx: BookingContext = { db: t.db, tenantId, now: NOW };
  const host = await upsertHost(ctx, { displayName: `${label} Host`, email: `host@${label}.test`, timezone: "America/Denver" });
  await setWeeklyAvailability(ctx, { hostId: host.id, windows: WEEKDAYS });
  const type = await upsertType(ctx, { key: `${label}-call`, name: `${label} intro call`, durationMinutes: 30, media: ["video"] });
  const booked = await book(ctx, {
    typeKey: type.key,
    start: "2026-10-06T16:00:00.000Z",
    name: `${label} Customer`,
    email: `customer@${label}.test`,
    medium: "video",
    timezone: "America/Denver",
  });
  const id = (await t.client.query<{ id: string }>(`select id from booking_bookings where tenant_id = $1 and status = 'confirmed'`, [tenantId])).rows[0]!.id;
  return { tenantId, id, manageToken: booked.manageToken };
}

const post = (url: string, body: unknown = {}) =>
  new Request(url, { method: "POST", headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify(body) });

describe("byUserId on the host's cancel and move", () => {
  it("names the staff member authorize named, on both events", async () => {
    const { tenantId, id } = await plant("named");
    const events: BookingEvent[] = [];
    const admin = createBookingAdminHandlers({
      db: t.db,
      resolveTenant: (req) => new URL(req.url).pathname.split("/")[3] ?? null,
      authorize: () => ({ userId: "u_dallin" }),
      now: () => NOW,
      onEvent: (event) => void events.push(event),
    });
    const moved = await admin.handle(post(`${HOST}/api/t/${tenantId}/calls/v1/bookings/${id}/move`, { start: "2026-10-07T16:00:00.000Z" }));
    expect(moved.status).toBe(200);
    const cancelled = await admin.handle(post(`${HOST}/api/t/${tenantId}/calls/v1/bookings/${id}/cancel`, { reason: "Clash" }));
    expect(cancelled.status).toBe(200);
    expect(events.map((event) => [event.event, "by" in event ? event.by : null, "byUserId" in event ? event.byUserId : "absent"])).toEqual([
      ["booking.rescheduled", "host", "u_dallin"],
      ["booking.cancelled", "host", "u_dallin"],
    ]);
  });

  it("is null when authorize named nobody, and absent on the invitee's own move and cancel", async () => {
    const nobody = await plant("nobody");
    const events: BookingEvent[] = [];
    const admin = createBookingAdminHandlers({
      db: t.db,
      resolveTenant: (req) => new URL(req.url).pathname.split("/")[3] ?? null,
      authorize: () => true,
      now: () => NOW,
      onEvent: (event) => void events.push(event),
    });
    expect((await admin.handle(post(`${HOST}/api/t/${nobody.tenantId}/calls/v1/bookings/${nobody.id}/cancel`))).status).toBe(200);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: "booking.cancelled", by: "host", byUserId: null });

    const invitee = await plant("invitee");
    const theirs: BookingEvent[] = [];
    const pub = createBookingHandlers({
      db: t.db,
      tenantId: invitee.tenantId,
      uidDomain: "lawnco.test",
      manageUrl: (token) => `${HOST}/book/manage/${token}`,
      now: () => NOW,
      onEvent: (event) => void theirs.push(event),
    });
    const base = `${HOST}/api/t/${invitee.tenantId}/calls`;
    expect((await pub.handle(post(`${base}/v1/manage/${invitee.manageToken}/reschedule`, { start: "2026-10-07T16:00:00.000Z" }))).status).toBe(200);
    expect((await pub.handle(post(`${base}/v1/manage/${invitee.manageToken}/cancel`, {}))).status).toBe(200);
    expect(theirs.map((event) => event.event)).toEqual(["booking.rescheduled", "booking.cancelled"]);
    for (const event of theirs) {
      expect("byUserId" in event).toBe(false);
      expect("by" in event ? event.by : null).toBe("invitee");
    }
  });
});
