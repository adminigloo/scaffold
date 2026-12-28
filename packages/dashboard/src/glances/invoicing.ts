import { and, count, gte, inArray, lt, sql } from "drizzle-orm";
import { invoices } from "@adminigloo/invoicing/schema";
import { plural, type Glance } from "../glance.js";
import type { DashboardDb } from "../handlers.js";

/**
 * The glance over @adminigloo/invoicing for the site's operator: every
 * company's own invoices in one card — how many are owed and how much, how
 * many are overdue, and how many were paid in the last 7 days. Read-only;
 * every figure is counted by the database, nothing is projected.
 *
 * ACROSS EVERY COMPANY ON PURPOSE (an operator's view, like the companies
 * console): each company already sees its own at its invoices page.
 * Ported from a client project's "Money across dealers" (igloo upstream #5).
 *
 * PER CURRENCY. An invoice carries no currency of its own: a company's is on
 * its profile, which invoicing never reads (the host hands it in). So the
 * amounts are summed per company in SQL, each company's total is put under
 * its currency (`currencyOf`, else `currency`), and the card shows one figure
 * per currency, never added together: 1000 JPY plus 1000 GBP is 2000 of
 * nothing (the commerce glance's rule).
 */
export interface MoneyAcrossCompaniesGlanceInput {
  readonly db: DashboardDb;
  readonly now: Date;
  /** Where every figure links. Default "/admin/companies". */
  readonly href?: string;
  /** The way-out link's words. Default "Open companies" (from `noun`). */
  readonly linkLabel?: string;
  /**
   * Each company's currency (ISO 4217), asked only for the companies that
   * have money owed, once per glance. A company it leaves out (or answers
   * null or an unusable code for) is counted in `currency`. Without it every
   * company is in `currency`.
   */
  readonly currencyOf?: (
    tenantIds: readonly string[],
  ) => Promise<Readonly<Record<string, string | null | undefined>>> | Readonly<Record<string, string | null | undefined>>;
  /** The currency of a company `currencyOf` doesn't name. Default "USD". */
  readonly currency?: string;
  /** How money is written. Default "en-US". */
  readonly locale?: string;
  /** What this site calls a company ("dealer", "dealers"). Default company / companies. */
  readonly noun?: { readonly singular: string; readonly plural: string };
}

/** Still open: sent, viewed or partly paid. A draft isn't out yet; paid and void are closed (as invoicing's listOverdueInvoices). */
const OPEN_STATUSES = ["sent", "viewed", "partial"] as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const PAID_WINDOW_DAYS = 7;

function usableCurrency(code: unknown): string | null {
  if (typeof code !== "string" || !/^[A-Za-z]{3}$/.test(code)) return null;
  try {
    new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(0);
    return code.toUpperCase();
  } catch {
    return null;
  }
}

/** Cents as invoicing writes them (its `formatCents`: the amount over 100, in the currency). */
function money(cents: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
  } catch {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
  }
}

/** Invoices owed, overdue and paid this week, across every company, with what is owed in each currency. */
export async function moneyAcrossCompaniesGlance(input: MoneyAcrossCompaniesGlanceInput): Promise<Glance> {
  const { db, now } = input;
  const href = input.href ?? "/admin/companies";
  const noun = input.noun ?? { singular: "company", plural: "companies" };
  const fallback = usableCurrency(input.currency) ?? "USD";
  const locale = input.locale ?? "en-US";
  const weekAgo = new Date(now.getTime() - PAID_WINDOW_DAYS * DAY_MS);
  const open = inArray(invoices.status, [...OPEN_STATUSES]);

  const [owedRows, overdueRows, paidRows] = await Promise.all([
    // Per company, so each total can go under that company's currency.
    // `greatest(…, 0)`: a partly paid invoice never owes less than nothing,
    // so one bad row can't pull the total down.
    db
      .select({
        tenantId: invoices.tenantId,
        n: count(),
        owedCents: sql<string>`coalesce(sum(greatest(${invoices.total} - ${invoices.amountPaid}, 0)), 0)`,
      })
      .from(invoices)
      .where(open)
      .groupBy(invoices.tenantId),
    db.select({ n: count() }).from(invoices).where(and(open, lt(invoices.dueDate, now))),
    db
      .select({ n: count() })
      .from(invoices)
      .where(and(inArray(invoices.status, ["paid"]), gte(invoices.paidAt, weekAgo))),
  ]);

  const owing = owedRows.filter((row) => Number(row.n) > 0);
  const owedCount = owing.reduce((total, row) => total + Number(row.n), 0);
  const overdue = Number(overdueRows[0]?.n ?? 0);
  const paidThisWeek = Number(paidRows[0]?.n ?? 0);

  const named = input.currencyOf && owing.length > 0 ? await input.currencyOf(owing.map((row) => row.tenantId)) : {};
  const byCurrency = new Map<string, number>();
  for (const row of owing) {
    const currency = usableCurrency(named[row.tenantId]) ?? fallback;
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + Number(row.owedCents ?? 0));
  }
  const currencies = [...byCurrency.keys()].sort();
  const owedValue =
    currencies.length === 0 ? money(0, fallback, locale) : currencies.map((currency) => money(byCurrency.get(currency) ?? 0, currency, locale)).join(" · ");
  const across = `across every ${noun.singular}`;

  return {
    status:
      overdue > 0
        ? { text: `${plural(overdue, "invoice")} ${overdue === 1 ? "is" : "are"} overdue, ${across}.`, tone: "warn" }
        : owedCount > 0
          ? { text: `${plural(owedCount, "invoice")} ${owedCount === 1 ? "is" : "are"} owed, none of them overdue.`, tone: "neutral" }
          : { text: `Nothing is owed right now, ${across}.`, tone: "good" },
    tiles: [
      { label: "Invoices owed", value: owedCount, href, hint: `Sent, viewed or partly paid, ${across}.` },
      {
        label: "Owed",
        value: owedValue,
        href,
        hint: currencies.length > 1 ? "Still outstanding: one figure per currency, never added together." : "Still outstanding on those invoices.",
      },
      { label: "Overdue", value: overdue, href, tone: overdue > 0 ? "bad" : "good", hint: "Past their due date and still not settled." },
      { label: `Paid, ${PAID_WINDOW_DAYS} days`, value: paidThisWeek, href, hint: `Marked paid in the last ${PAID_WINDOW_DAYS} days.` },
    ],
    link: { href, label: input.linkLabel ?? `Open ${noun.plural}` },
  };
}
