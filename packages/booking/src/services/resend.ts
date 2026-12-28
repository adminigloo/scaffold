/**
 * "SEND THE CONFIRMATION AGAIN" (0.5): staff re-send a booked prospect's
 * confirmation from the admin, so it goes from the business's own address
 * through the app's own email path, exactly as the invitee half of
 * `booking.created` does. The host is never written to.
 *
 * The confirmation carries the prospect's private link (to move or cancel),
 * and only that link's hash is stored, so the old one can't be sent again.
 * The resend mints a fresh link, hands it to the app's listener, and keeps it
 * only once the listener says the email went: if the email doesn't go out,
 * the link in the earlier email still works. When it does go, the earlier
 * email's link stops working (the newest email always has the working one).
 *
 * At most RESEND_CONFIRMATION_PER_HOUR per booking per hour, counted from the
 * booking's own history (so it holds across servers and restarts), under a
 * per-booking lock so two clicks can't both slip under the limit.
 */

import { and, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { BookingError, issuesFrom } from "../errors.js";
import { bookingBookings, bookingEvents, bookingHosts, bookingTypes } from "../schema.js";
import { generateToken, hashToken } from "../tokens.js";
import {
  eventHost,
  eventType,
  nowOf,
  tenantOf,
  toAdminBooking,
  type AdminBooking,
  type BookingContext,
  type BookingEvent,
  type BookingRow,
  type EventHost,
  type EventType,
  type HostRow,
  type TypeRow,
} from "./context.js";

/** How many times one booking's confirmation may be sent again in an hour. */
export const RESEND_CONFIRMATION_PER_HOUR = 3;
const HOUR_MS = 60 * 60_000;

/**
 * What the app's `onConfirmationResent` receives (createBookingAdminHandlers),
 * or the `send` given to resendBookingConfirmation. Not part of BookingEvent
 * (so every listener typed against BookingEvent keeps compiling, and nothing
 * built for a new booking hears about a re-send): hand it to
 * `bookingEmailEventFor` and send that as you send every booking email.
 *
 * `manageToken` is the fresh plaintext link, as on `booking.created`: don't
 * log the event whole.
 */
export interface BookingConfirmationResentEvent {
  event: "booking.confirmation_resent";
  tenantId: string;
  booking: AdminBooking;
  host: EventHost;
  type: EventType;
  manageToken: string;
  /** Always "host": staff sent it from the admin. */
  by: "host";
  /** The signed-in staff member the admin route's `authorize` named; null when it named nobody. */
  byUserId: string | null;
}

/**
 * The email side of a re-sent confirmation: the invitee half of
 * `booking.created`, and nothing else. Pass what this returns to
 * `bookingEmailVars` (or straight to the app's own send-the-booking-emails
 * function): `templateFor.invitee` is the confirmation (or, for a call still
 * awaiting the host's yes, the request email) with the fresh private link,
 * and `templateFor.host` is null, because the event says the host is
 * written nothing (`hostActive: false`).
 */
export function bookingEmailEventFor(event: BookingConfirmationResentEvent): Extract<BookingEvent, { event: "booking.created" }> {
  return {
    event: "booking.created",
    tenantId: event.tenantId,
    booking: event.booking,
    host: event.host,
    type: event.type,
    manageToken: event.manageToken,
    hostActive: false,
  };
}

export const resendBookingConfirmationSchema = z.object({
  id: z.string().min(1).max(100),
  /** The signed-in staff member doing it, for the event's `byUserId`. */
  byUserId: z.string().min(1).max(200).nullish(),
});

export interface ResendBookingConfirmationResult {
  booking: AdminBooking;
  /** false when the app's listener threw or answered false: the email didn't go, and the earlier link still works. */
  sent: boolean;
  sentAt: Date;
}

/**
 * Send a booking's confirmation again. Refuses, in words a host reads, a call
 * that's canceled, over or under way, not booked, without an email, or sent
 * again too often. `send` is the app's email path for the event; it may
 * answer `false` (or throw) to say the email didn't go out.
 */
export async function resendBookingConfirmation(
  ctx: BookingContext,
  input: z.input<typeof resendBookingConfirmationSchema>,
  send: (event: BookingConfirmationResentEvent) => unknown,
): Promise<ResendBookingConfirmationResult> {
  const tenantId = tenantOf(ctx);
  const result = resendBookingConfirmationSchema.safeParse(input);
  if (!result.success) throw new BookingError("invalid", "Some details need another look.", issuesFrom(result.error));
  const parsed = result.data;
  const now = nowOf(ctx);

  const found = await loadBooking(ctx, parsed.id);
  refuseUnlessResendable(found.row, now);
  const { host, type } = found;
  if (!host || !type) throw new BookingError("invalid", "This call's host or call type is gone, so its confirmation can't be written.");

  const manageToken = generateToken();
  const historyId = await ctx.db.transaction(async (tx) => {
    // One booking at a time: two clicks can't both pass the limit below.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`booking-resend:${tenantId}:${found.row.id}`}))`);
    const [row]: BookingRow[] = await tx
      .select()
      .from(bookingBookings)
      .where(and(eq(bookingBookings.tenantId, tenantId), eq(bookingBookings.id, found.row.id)))
      .limit(1);
    if (!row) throw new BookingError("not_found");
    refuseUnlessResendable(row, now);
    const [counted] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(bookingEvents)
      .where(
        and(
          eq(bookingEvents.tenantId, tenantId),
          eq(bookingEvents.bookingId, row.id),
          eq(bookingEvents.kind, "confirmation_resent"),
          gte(bookingEvents.at, new Date(now.getTime() - HOUR_MS)),
        ),
      );
    if (Number(counted?.n ?? 0) >= RESEND_CONFIRMATION_PER_HOUR) {
      throw new BookingError(
        "rate_limited",
        `This confirmation was already sent again ${RESEND_CONFIRMATION_PER_HOUR} times in the last hour. Please wait a while before sending it again.`,
      );
    }
    const [history] = await tx
      .insert(bookingEvents)
      .values({ tenantId, bookingId: row.id, kind: "confirmation_resent", actor: "host", detail: null, at: now })
      .returning({ id: bookingEvents.id });
    return history?.id ?? null;
  });

  const booking = toAdminBooking(found.row, host, type);
  let sent: boolean;
  try {
    sent = (await send({
      event: "booking.confirmation_resent",
      tenantId,
      booking,
      host: eventHost(host),
      type: eventType(type),
      manageToken,
      by: "host",
      byUserId: parsed.byUserId ?? null,
    })) !== false;
  } catch {
    sent = false;
  }

  if (sent) {
    // The email carries the fresh link: from now on it is THE link.
    const [row]: BookingRow[] = await ctx.db
      .update(bookingBookings)
      .set({ manageTokenHash: await hashToken(manageToken), updatedAt: now })
      .where(and(eq(bookingBookings.tenantId, tenantId), eq(bookingBookings.id, found.row.id)))
      .returning();
    return { booking: row ? toAdminBooking(row, host, type) : booking, sent, sentAt: now };
  }
  if (historyId !== null) {
    await ctx.db
      .update(bookingEvents)
      .set({ detail: { sent: false } })
      .where(and(eq(bookingEvents.tenantId, tenantId), eq(bookingEvents.id, historyId)));
  }
  return { booking, sent, sentAt: now };
}

async function loadBooking(ctx: BookingContext, id: string): Promise<{ row: BookingRow; host: HostRow | null; type: TypeRow | null }> {
  const tenantId = tenantOf(ctx);
  const [row]: BookingRow[] = await ctx.db
    .select()
    .from(bookingBookings)
    .where(and(eq(bookingBookings.tenantId, tenantId), eq(bookingBookings.id, id)))
    .limit(1);
  if (!row || row.status === "hold") throw new BookingError("not_found");
  const [hosts, types]: [HostRow[], TypeRow[]] = await Promise.all([
    ctx.db.select().from(bookingHosts).where(and(eq(bookingHosts.tenantId, tenantId), eq(bookingHosts.id, row.hostId))).limit(1),
    ctx.db.select().from(bookingTypes).where(and(eq(bookingTypes.tenantId, tenantId), eq(bookingTypes.id, row.typeId))).limit(1),
  ]);
  return { row, host: hosts[0] ?? null, type: types[0] ?? null };
}

function refuseUnlessResendable(row: BookingRow, now: Date): void {
  if (row.status === "cancelled") throw new BookingError("invalid", "This call was canceled, so there's no confirmation to send.");
  if (row.status !== "confirmed" && row.status !== "requested") {
    throw new BookingError("invalid", "Only an upcoming booked call has a confirmation to send.");
  }
  if (row.startUtc.getTime() <= now.getTime()) {
    throw new BookingError("invalid", "This call has already started, so its confirmation can't be sent again.");
  }
  if (!row.inviteeEmail) throw new BookingError("invalid", "This call has no email address to send the confirmation to.");
}
