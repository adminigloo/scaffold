/**
 * A few open times to propose, spread over days: the SERVER's copy of
 * @adminigloo/booking-widget's `spreadOverDays`. The block between the SPREAD
 * markers is copied word for word from that package's src/time.ts (the
 * browser uses it there for fresh times after a slot is taken), and
 * src/__tests__/spread-parity.test.ts fails when the two copies drift. Both
 * packages run the same cases. Copied rather than imported: the widget is a
 * React client bundle, and this package never depends on it.
 */

// SPREAD:BEGIN
/**
 * A few open times to offer as a choice rather than a calendar: the first
 * open start on each of the next days that have one, up to `count`. A day is
 * a calendar date on the clock in `zone` (the HOST's: a 10:30 PM start is
 * that evening's, not the next morning's in UTC), so the times read as
 * different days to the person they belong to. Starts are taken in instant
 * order, so a list merged from two fetches or a host pool spreads the same;
 * one that can't be read is skipped. An unknown zone reads as UTC and a count
 * below one gives nothing: never throws.
 */
export function spreadOverDays(
  slots: ReadonlyArray<{ readonly start: string; readonly end: string }>,
  options: { readonly zone: string; readonly count: number },
): { start: string; end: string }[] {
  const count = Number.isFinite(options.count) ? Math.floor(options.count) : 0;
  if (count < 1) return [];
  const parts = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  let calendar: Intl.DateTimeFormat;
  try {
    calendar = new Intl.DateTimeFormat("en-US", { ...parts, timeZone: options.zone || "UTC" });
  } catch {
    calendar = new Intl.DateTimeFormat("en-US", { ...parts, timeZone: "UTC" });
  }
  const dayOf = (instant: number) =>
    calendar
      .formatToParts(new Date(instant))
      .filter((part) => part.type === "year" || part.type === "month" || part.type === "day")
      .map((part) => `${part.type}:${part.value}`)
      .join(" ");
  const ordered = slots
    .map((slot) => ({ slot, at: typeof slot?.start === "string" ? Date.parse(slot.start) : Number.NaN }))
    .filter((entry) => Number.isFinite(entry.at))
    .sort((a, b) => a.at - b.at);
  const days = new Set<string>();
  const out: { start: string; end: string }[] = [];
  for (const { slot, at } of ordered) {
    const day = dayOf(at);
    if (days.has(day)) continue;
    days.add(day);
    out.push({ start: slot.start, end: slot.end });
    if (out.length >= count) break;
  }
  return out;
}
// SPREAD:END
