/**
 * The cases `spreadOverDays` answers, written once and run by BOTH copies of
 * it: this package's (src/time.ts, which the browser uses for fresh times
 * after a slot is taken) and @adminigloo/booking's (src/spread.ts, which the
 * server uses to propose them). Plain data, no imports, so the other
 * package's test can import this file as it is.
 */

export interface SpreadCase {
  readonly name: string;
  readonly slots: ReadonlyArray<{ readonly start: string; readonly end: string }>;
  readonly zone: string;
  readonly count: number;
  /** The starts that come back, in order. */
  readonly expected: readonly string[];
}

const slot = (start: string, minutes = 30) => ({ start, end: new Date(Date.parse(start) + minutes * 60_000).toISOString() });

export const SPREAD_CASES: readonly SpreadCase[] = [
  {
    name: "the first open start on each of the next days, up to the count",
    slots: [
      slot("2026-12-01T16:00:00.000Z"),
      slot("2026-12-01T16:30:00.000Z"),
      slot("2026-12-02T16:00:00.000Z"),
      slot("2026-12-03T16:00:00.000Z"),
      slot("2026-12-04T16:00:00.000Z"),
    ],
    zone: "America/Denver",
    count: 3,
    expected: ["2026-12-01T16:00:00.000Z", "2026-12-02T16:00:00.000Z", "2026-12-03T16:00:00.000Z"],
  },
  {
    name: "a day is the host's: 10:30 PM in Denver is that evening, though it is the next day in UTC",
    slots: [slot("2026-12-02T05:30:00.000Z"), slot("2026-12-02T16:00:00.000Z"), slot("2026-12-02T23:00:00.000Z")],
    zone: "America/Denver",
    count: 3,
    // Dec 1 22:30 MST, then Dec 2 09:00 MST; Dec 2 16:00 MST is the same Denver day as 09:00.
    expected: ["2026-12-02T05:30:00.000Z", "2026-12-02T16:00:00.000Z"],
  },
  {
    name: "the same starts in UTC are one day (negative control for the case above)",
    slots: [slot("2026-12-02T05:30:00.000Z"), slot("2026-12-02T16:00:00.000Z"), slot("2026-12-02T23:00:00.000Z")],
    zone: "UTC",
    count: 3,
    expected: ["2026-12-02T05:30:00.000Z"],
  },
  {
    name: "a spring-forward week: 00:30 Monday after the change is Monday, read with the new offset",
    // America/Denver moves to MDT at 2:00 on Sunday 2027-03-14. 06:30Z on the
    // 15th is 00:30 MDT Monday; read with the old MST offset it would be
    // 23:30 Sunday and fold into Sunday.
    slots: [
      slot("2027-03-13T17:00:00.000Z"),
      slot("2027-03-14T16:00:00.000Z"),
      slot("2027-03-14T17:00:00.000Z"),
      slot("2027-03-15T06:30:00.000Z"),
      slot("2027-03-15T16:00:00.000Z"),
    ],
    zone: "America/Denver",
    count: 4,
    expected: ["2027-03-13T17:00:00.000Z", "2027-03-14T16:00:00.000Z", "2027-03-15T06:30:00.000Z"],
  },
  {
    name: "a fall-back night: the two 1:30 AMs are one day",
    // America/Denver falls back at 2:00 MDT on 2026-11-01: 07:30Z is 1:30 MDT, 08:30Z is 1:30 MST.
    slots: [slot("2026-11-01T07:30:00.000Z"), slot("2026-11-01T08:30:00.000Z"), slot("2026-11-02T16:00:00.000Z")],
    zone: "America/Denver",
    count: 3,
    expected: ["2026-11-01T07:30:00.000Z", "2026-11-02T16:00:00.000Z"],
  },
  {
    name: "out of order, repeated and unreadable starts: taken in instant order, each day once, the bad one skipped",
    slots: [
      slot("2026-12-03T16:00:00.000Z"),
      { start: "not a time", end: "not a time" },
      slot("2026-12-01T17:00:00.000Z"),
      slot("2026-12-01T16:00:00.000Z"),
      slot("2026-12-03T16:00:00.000Z"),
    ],
    zone: "America/Denver",
    count: 3,
    expected: ["2026-12-01T16:00:00.000Z", "2026-12-03T16:00:00.000Z"],
  },
  {
    name: "fewer days than the count: every day once",
    slots: [slot("2026-12-01T16:00:00.000Z"), slot("2026-12-01T18:00:00.000Z")],
    zone: "America/Denver",
    count: 3,
    expected: ["2026-12-01T16:00:00.000Z"],
  },
  {
    name: "nothing open: nothing",
    slots: [],
    zone: "America/Denver",
    count: 3,
    expected: [],
  },
  {
    name: "a count below one: nothing",
    slots: [slot("2026-12-01T16:00:00.000Z")],
    zone: "America/Denver",
    count: 0,
    expected: [],
  },
  {
    name: "an unknown zone reads as UTC",
    slots: [slot("2026-12-02T05:30:00.000Z"), slot("2026-12-02T16:00:00.000Z"), slot("2026-12-03T01:00:00.000Z")],
    zone: "Not/AZone",
    count: 3,
    expected: ["2026-12-02T05:30:00.000Z", "2026-12-03T01:00:00.000Z"],
  },
  {
    name: "a zone far east: the day turns at its own midnight",
    // Asia/Tokyo is UTC+9: 14:00Z is 23:00 on the 1st; 16:00Z is 01:00 on the 2nd.
    slots: [slot("2026-12-01T14:00:00.000Z"), slot("2026-12-01T16:00:00.000Z"), slot("2026-12-01T20:00:00.000Z")],
    zone: "Asia/Tokyo",
    count: 3,
    expected: ["2026-12-01T14:00:00.000Z", "2026-12-01T16:00:00.000Z"],
  },
];
