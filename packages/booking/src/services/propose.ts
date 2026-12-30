/**
 * A FEW TIMES TO PROPOSE, for a card outside the booking page (a chat's
 * answer, say): the booking page's own open times for one type, from the
 * same `listOpenSlots` and the host's real calendar, spread to one a day in
 * the host's zone. Read-only: no hold, no booking, no email.
 *
 * It never throws. A business with nothing bookable, an unknown type, a
 * database that can't be read: null, and the caller shows its link-only card.
 * A calendar feed that fails degrades to internal bookings only, as the
 * booking page does (`busySync` says so).
 *
 * Whether the business is taking bookings at all (the handler factory's
 * `admit`) is the app's question to ask first; this only reads times.
 */

import { spreadOverDays } from "../spread.js";
import type { BookingContext } from "./context.js";
import { getPublicConfig, listOpenSlots, type OpenSlots, type PublicBookingType } from "./public.js";

export interface ProposeCallTimesOptions {
  /** The type to propose. Default: the first the booking page offers. */
  typeKey?: string;
  /** How many times, each on its own day. */
  count: number;
}

export interface ProposedCallTimes {
  /** The type, as the booking page's config lists it (its name and length for the card). */
  type: PublicBookingType;
  /** Up to `count` open starts, the first on each of the next days in the host's zone, as ISO instants. */
  slots: Array<{ start: string; end: string }>;
  /** The host's zone the days were cut in (the config's, the first active host's). */
  hostTimezone: string;
  /** "degraded": a host's calendar couldn't be read, so only internal bookings were checked. */
  busySync: OpenSlots["busySync"];
}

export async function proposeCallTimes(ctx: BookingContext, options: ProposeCallTimesOptions): Promise<ProposedCallTimes | null> {
  try {
    const config = await getPublicConfig(ctx);
    const type = options.typeKey ? config.types.find((candidate) => candidate.key === options.typeKey) : config.types[0];
    if (!type) return null;
    const open = await listOpenSlots(ctx, { typeKey: type.key });
    return {
      type,
      slots: spreadOverDays(open.slots, { zone: config.hostTimezone, count: options.count }),
      hostTimezone: config.hostTimezone,
      busySync: open.busySync,
    };
  } catch {
    return null;
  }
}
