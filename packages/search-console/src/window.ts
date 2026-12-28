/**
 * Search Console's comparison window: the last 28 days up to yesterday
 * (Google has nothing for today yet) and the 28 days before that, in UTC
 * days. Shared by a report's current and previous period so both ask for
 * exactly the same range.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const GSC_WINDOW_DAYS = 28;

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export interface GscComparisonRanges {
  currentFrom: Date;
  currentTo: Date;
  previousFrom: Date;
  previousTo: Date;
}

export function gscComparisonRanges(now: Date = new Date()): GscComparisonRanges {
  const today = startOfUtcDay(now);
  const currentTo = new Date(today.getTime() - DAY_MS);
  const currentFrom = new Date(currentTo.getTime() - (GSC_WINDOW_DAYS - 1) * DAY_MS);
  const previousTo = new Date(currentFrom.getTime() - DAY_MS);
  const previousFrom = new Date(previousTo.getTime() - (GSC_WINDOW_DAYS - 1) * DAY_MS);
  return { currentFrom, currentTo, previousFrom, previousTo };
}
