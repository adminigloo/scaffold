---
"@adminigloo/booking": minor
---

**`proposeCallTimes(ctx, { typeKey?, count })`**: a few of the booking page's own open times for a card outside it (a chat's answer, say), the first open start on each of the next days, a day in the host's zone (taken from the config, the first active host's). The same `listOpenSlots` and the host's real calendar; read-only. Returns `{ type, slots, hostTimezone, busySync }`, or `null` when nothing is bookable (no active type with a host, an unknown or retired `typeKey`, a database that can't be read, a missing tenant). Never throws. A type with nothing open has `slots: []`; a calendar that can't be read leaves internal bookings only (`busySync: "degraded"`).

**`spreadOverDays(slots, { zone, count })`**, pure: the server's word-for-word copy of `@adminigloo/booking-widget`'s, held to it by a parity test that also runs the widget's cases (a DST week, a fall-back night, a host's day that isn't UTC's, out-of-order and unreadable starts, an unknown zone).

No change to the handlers, the services or the wire.
