import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBookingAdminHandlers, type CreateBookingAdminHandlersOptions } from "../admin-handlers.js";
import { bookingEmailVars } from "../emails.js";
import { BOOKING_ADMIN_ROUTES } from "../routes.js";
import { getBooking, hostCancelBooking, setWeeklyAvailability, upsertHost, upsertType } from "../services/admin.js";
import type { BookingContext } from "../services/context.js";
import { book, manageTokenOpens } from "../services/public.js";
import { bookingEmailEventFor, RESEND_CONFIRMATION_PER_HOUR, type BookingConfirmationResentEvent } from "../services/resend.js";
import { createTestDb, tenant, type TestDb } from "./pglite.js";

/**
 * "Send confirmation again" (0.5, owner 2026-12-18): staff re-send a booked
 * prospect's confirmation from the admin. The route asks the manage-calls
 * permission, refuses a canceled, past or unknown call and a fourth send in
 * an hour, hands the app ONE event with the staff member's id, and writes
 * one history row. The email side is the invitee half of booking.created:
 * the host is never written to.
 */

const NOW = new Date("2026-10-05T15:00:00Z");
const START = "2026-10-06T16:00:00.000Z";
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
    start: START,
    name: `${label} Customer`,
    email: `customer@${label}.test`,
    medium: "video",
    timezone: "America/Denver",
  });
  const id = (await t.client.query<{ id: string }>(`select id from booking_bookings where tenant_id = $1 and status = 'confirmed'`, [tenantId])).rows[0]!.id;
  return { tenantId, id, ctx, manageToken: booked.manageToken };
}

const post = (url: string, body: unknown = {}) =>
  new Request(url, { method: "POST", headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify(body) });

function adminFor(extra: Partial<CreateBookingAdminHandlersOptions> = {}, now: Date = NOW) {
  const asked: string[] = [];
  const sent: BookingConfirmationResentEvent[] = [];
  const handlers = createBookingAdminHandlers({
    db: t.db,
    resolveTenant: (req) => new URL(req.url).pathname.split("/")[3] ?? null,
    authorize: (_req, permission) => {
      asked.push(permission);
      return { userId: "u_morgan" };
    },
    now: () => now,
    onConfirmationResent: (event) => {
      sent.push(event);
      return true;
    },
    ...extra,
  });
  return { ...handlers, asked, sent };
}

const resend = (tenantId: string, id: string) => post(`${HOST}/api/t/${tenantId}/calls/v1/bookings/${id}/resend-confirmation`);

async function errorOf(res: Response) {
  const body = (await res.json()) as { error?: { code?: string; message?: string } };
  return [res.status, body.error?.code, body.error?.message];
}

describe("POST v1/bookings/{id}/resend-confirmation", () => {
  it("is in the route table, asking the manage-calls permission like Move and Cancel", () => {
    const row = BOOKING_ADMIN_ROUTES.find((route) => route.kind === "booking-resend-confirmation");
    expect(row).toMatchObject({ method: "POST", path: "v1/bookings/{booking}/resend-confirmation", permission: "booking.calls.manage" });
    expect(row?.permission).toBe(BOOKING_ADMIN_ROUTES.find((route) => route.kind === "booking-move")?.permission);
    expect(row?.permission).toBe(BOOKING_ADMIN_ROUTES.find((route) => route.kind === "booking-cancel")?.permission);
  });

  it("sends once: one event with the staff member's id, a fresh working link, the old one closed, one history row", async () => {
    const { tenantId, id, ctx, manageToken } = await plant("sent");
    const admin = adminFor();
    const res = await admin.handle(resend(tenantId, id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { booking: { id: string; status: string }; sentAt: string };
    expect(body.booking).toMatchObject({ id, status: "confirmed" });
    expect(body.sentAt).toBe(NOW.toISOString());
    expect(admin.asked).toEqual(["booking.calls.manage"]);

    expect(admin.sent).toHaveLength(1);
    const event = admin.sent[0]!;
    expect(event).toMatchObject({ event: "booking.confirmation_resent", tenantId, by: "host", byUserId: "u_morgan" });
    expect(event.booking).toMatchObject({ id, inviteeEmail: "customer@sent.test" });
    expect(event.host).toMatchObject({ displayName: "sent Host", email: "host@sent.test" });
    expect(event.type).toMatchObject({ key: "sent-call", name: "sent intro call" });
    expect(event.manageToken).not.toBe(manageToken);

    // The email carries the link that works now; the earlier email's no longer does.
    expect(await manageTokenOpens(ctx, event.manageToken)).toBe(true);
    expect(await manageTokenOpens(ctx, manageToken)).toBe(false);

    const history = (await getBooking(ctx, id))!.events;
    const rows = history.filter((row) => row.kind === "confirmation_resent");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "confirmation_resent", actor: "host", detail: null });
  });

  it("names nobody when authorize named nobody", async () => {
    const { tenantId, id } = await plant("nobody");
    const admin = adminFor({ authorize: () => true });
    expect((await admin.handle(resend(tenantId, id))).status).toBe(200);
    expect(admin.sent.map((event) => event.byUserId)).toEqual([null]);
  });

  it("refuses someone without the permission: 403, nothing sent, nothing recorded", async () => {
    const { tenantId, id, ctx } = await plant("forbidden");
    const admin = adminFor({ authorize: (_req, permission) => permission === "booking.calls.view" });
    expect(await errorOf(await admin.handle(resend(tenantId, id)))).toEqual([403, "forbidden", "You don't have permission to change this."]);
    expect(admin.sent).toEqual([]);
    expect((await getBooking(ctx, id))!.events.filter((row) => row.kind === "confirmation_resent")).toEqual([]);
  });

  it("refuses a canceled call in plain words", async () => {
    const { tenantId, id, ctx } = await plant("canceled");
    await hostCancelBooking(ctx, { id, reason: null });
    const admin = adminFor();
    expect(await errorOf(await admin.handle(resend(tenantId, id)))).toEqual([400, "invalid", "This call was canceled, so there's no confirmation to send."]);
    expect(admin.sent).toEqual([]);
  });

  it("refuses a call that has started or is over", async () => {
    const { tenantId, id } = await plant("past");
    for (const later of [new Date(START), new Date(Date.parse(START) + 24 * 3_600_000)]) {
      const admin = adminFor({}, later);
      expect(await errorOf(await admin.handle(resend(tenantId, id)))).toEqual([
        400,
        "invalid",
        "This call has already started, so its confirmation can't be sent again.",
      ]);
      expect(admin.sent).toEqual([]);
    }
  });

  it("an unknown id, and another business's, are not found", async () => {
    const mine = await plant("mine");
    const theirs = await plant("theirs");
    const admin = adminFor();
    expect(await errorOf(await admin.handle(resend(mine.tenantId, "bk_nope")))).toEqual([404, "not_found", "Not found."]);
    expect(await errorOf(await admin.handle(resend(mine.tenantId, theirs.id)))).toEqual([404, "not_found", "Not found."]);
    // Not found even on a site that hasn't wired the email.
    const unwired = adminFor({ onConfirmationResent: undefined });
    expect(await errorOf(await unwired.handle(resend(mine.tenantId, theirs.id)))).toEqual([404, "not_found", "Not found."]);
    expect(admin.sent).toEqual([]);
  });

  it(`at most ${RESEND_CONFIRMATION_PER_HOUR} an hour for one booking; the next hour opens again`, async () => {
    const { tenantId, id, ctx } = await plant("limited");
    const admin = adminFor();
    for (let i = 0; i < RESEND_CONFIRMATION_PER_HOUR; i += 1) expect((await admin.handle(resend(tenantId, id))).status).toBe(200);
    expect(await errorOf(await admin.handle(resend(tenantId, id)))).toEqual([
      429,
      "rate_limited",
      "This confirmation was already sent again 3 times in the last hour. Please wait a while before sending it again.",
    ]);
    expect(admin.sent).toHaveLength(RESEND_CONFIRMATION_PER_HOUR);
    expect((await getBooking(ctx, id))!.events.filter((row) => row.kind === "confirmation_resent")).toHaveLength(RESEND_CONFIRMATION_PER_HOUR);

    // Another booking isn't held back by this one's sends.
    const other = await plant("limited-other");
    expect((await admin.handle(resend(other.tenantId, other.id))).status).toBe(200);
    // An hour later, it may go again.
    const later = adminFor({}, new Date(NOW.getTime() + 61 * 60_000));
    expect((await later.handle(resend(tenantId, id))).status).toBe(200);
  });

  it("an email that didn't go out: 502 in words, the earlier link still works, the history says so", async () => {
    const { tenantId, id, ctx, manageToken } = await plant("failed");
    for (const failing of [() => false, () => Promise.reject(new Error("Resend is down"))]) {
      const admin = adminFor({ onConfirmationResent: failing });
      expect(await errorOf(await admin.handle(resend(tenantId, id)))).toEqual([
        502,
        "not_sent",
        "The confirmation didn't go out: the site couldn't send the email. Their earlier link still works. Please try again in a few minutes.",
      ]);
      expect(await manageTokenOpens(ctx, manageToken)).toBe(true);
    }
    const rows = (await getBooking(ctx, id))!.events.filter((row) => row.kind === "confirmation_resent");
    expect(rows.map((row) => row.detail)).toEqual([{ sent: false }, { sent: false }]);
  });

  it("a site that hasn't wired it refuses in words, and changes nothing", async () => {
    const { tenantId, id, ctx, manageToken } = await plant("unwired");
    const admin = adminFor({ onConfirmationResent: undefined });
    expect(await errorOf(await admin.handle(resend(tenantId, id)))).toEqual([400, "invalid", "Sending a confirmation again isn't set up on this site."]);
    expect(await manageTokenOpens(ctx, manageToken)).toBe(true);
    expect((await getBooking(ctx, id))!.events.filter((row) => row.kind === "confirmation_resent")).toEqual([]);
  });

  it("leaves the other booking routes as they were: Move and Cancel still emit their own events", async () => {
    const { tenantId, id } = await plant("others");
    const events: string[] = [];
    const admin = adminFor({ onEvent: (event) => void events.push(event.event) });
    expect((await admin.handle(resend(tenantId, id))).status).toBe(200);
    expect(events).toEqual([]);
    expect((await admin.handle(post(`${HOST}/api/t/${tenantId}/calls/v1/bookings/${id}/cancel`, { reason: null }))).status).toBe(200);
    expect(events).toEqual(["booking.cancelled"]);
  });
});

describe("bookingEmailEventFor: the invitee half of booking.created, and only that", () => {
  it("fills the confirmation with the fresh link, and writes the host nothing", async () => {
    const { tenantId, id } = await plant("email");
    const admin = adminFor();
    expect((await admin.handle(resend(tenantId, id))).status).toBe(200);
    const event = admin.sent[0]!;
    const asCreated = bookingEmailEventFor(event);
    expect(asCreated).toMatchObject({ event: "booking.created", tenantId, manageToken: event.manageToken, hostActive: false });
    const mail = bookingEmailVars(asCreated, { baseUrl: HOST, includeManageLink: true });
    expect(mail.templateFor).toEqual({ invitee: "booking_confirmation", host: null });
    expect(mail.to.invitee).toBe("customer@email.test");
    expect(mail.invitee["manageUrl"]).toContain(encodeURIComponent(event.manageToken));
  });

  it("a call still waiting for the host's yes gets the request email again", () => {
    const event = {
      event: "booking.confirmation_resent",
      tenantId: "t",
      booking: { status: "requested", start: new Date(START), end: new Date(Date.parse(START) + 1_800_000), hostTimezone: "UTC", inviteeEmail: "a@b.test" },
      host: { displayName: "H", email: "h@b.test", timezone: "UTC", meetingLink: null, phone: null, inviteMailbox: null },
      type: { id: "ty", key: "k", name: "Intro", durationMinutes: 30 },
      manageToken: "tok_abcdefghijklmnopqrstuvwxyz",
      by: "host",
      byUserId: null,
    } as unknown as BookingConfirmationResentEvent;
    const mail = bookingEmailVars(bookingEmailEventFor(event), { baseUrl: HOST, includeManageLink: true });
    expect(mail.templateFor).toEqual({ invitee: "booking_requested", host: null });
  });
});
