import { afterEach, describe, expect, it, vi } from "vitest";
import * as invoicing from "@adminigloo/invoicing/schema";
import { createPgliteDb } from "../../../testing/src/pglite.js";
import { moneyAcrossCompaniesGlance } from "../glances/invoicing.js";

/**
 * "Money across companies" (igloo upstream #5, from a client project's "Money across
 * dealers"): every company's invoices in one card, what is owed written once
 * per currency and never added across currencies.
 */

const NOW = new Date("2026-12-16T18:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY_MS);
const daysFromNow = (d: number) => new Date(NOW.getTime() + d * DAY_MS);

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup() {
  const t = await createPgliteDb({ schema: { ...invoicing }, logQueries: false });
  close = () => t.close();
  return t.db;
}

let n = 0;
function invoice(tenantId: string, extra: Partial<typeof invoicing.invoices.$inferInsert> = {}): typeof invoicing.invoices.$inferInsert {
  n += 1;
  return { tenantId, invoiceNumber: `INV-${n}`, viewToken: `tok-${n}`, status: "sent", total: 10_000, amountPaid: 0, ...extra };
}

describe("moneyAcrossCompaniesGlance", () => {
  it("nothing owed: says so, and the amount reads zero in the default currency", async () => {
    const db = await setup();
    const glance = await moneyAcrossCompaniesGlance({ db, now: NOW });
    expect(glance.status).toEqual({ text: "Nothing is owed right now, across every company.", tone: "good" });
    expect(glance.tiles?.map((tile) => tile.value)).toEqual([0, "$0.00", 0, 0]);
    expect(glance.link).toEqual({ href: "/admin/companies", label: "Open companies" });
  });

  it("counts what's owed, overdue and paid this week across every company; drafts, void and old payments aren't counted", async () => {
    const db = await setup();
    await db.insert(invoicing.invoices).values([
      invoice("a", { status: "sent", total: 20_000, dueDate: daysFromNow(5) }),
      invoice("a", { status: "partial", total: 30_000, amountPaid: 10_000, dueDate: daysAgo(2) }),
      invoice("b", { status: "viewed", total: 5_000, dueDate: daysAgo(1) }),
      // A bad row never makes the total owe less than nothing.
      invoice("b", { status: "partial", total: 1_000, amountPaid: 4_000 }),
      invoice("b", { status: "draft", total: 99_999 }),
      invoice("c", { status: "void", total: 99_999 }),
      invoice("c", { status: "paid", total: 7_000, amountPaid: 7_000, paidAt: daysAgo(3) }),
      invoice("c", { status: "paid", total: 7_000, amountPaid: 7_000, paidAt: daysAgo(30) }),
    ]);
    const glance = await moneyAcrossCompaniesGlance({ db, now: NOW, href: "/ops/companies", noun: { singular: "dealer", plural: "dealers" } });
    const [owed, amount, overdue, paid] = glance.tiles ?? [];
    expect(owed).toMatchObject({ label: "Invoices owed", value: 4, href: "/ops/companies", hint: "Sent, viewed or partly paid, across every dealer." });
    expect(amount).toMatchObject({ label: "Owed", value: "$450.00" });
    expect(overdue).toMatchObject({ value: 2, tone: "bad" });
    expect(paid).toMatchObject({ label: "Paid, 7 days", value: 1 });
    expect(glance.status).toEqual({ text: "2 invoices are overdue, across every dealer.", tone: "warn" });
    expect(glance.link).toEqual({ href: "/ops/companies", label: "Open dealers" });
  });

  it("per currency: each company's total under its own currency, never added together", async () => {
    const db = await setup();
    await db.insert(invoicing.invoices).values([
      invoice("us-1", { total: 10_000 }),
      invoice("us-2", { total: 2_550 }),
      invoice("ca-1", { total: 40_000 }),
      invoice("gb-1", { total: 1_000 }),
      invoice("odd", { total: 500 }),
    ]);
    const currencyOf = vi.fn(async (ids: readonly string[]) =>
      Object.fromEntries(ids.map((id) => [id, id.startsWith("ca") ? "CAD" : id.startsWith("gb") ? "gbp" : id === "odd" ? "not-a-code" : null])),
    );
    const glance = await moneyAcrossCompaniesGlance({ db, now: NOW, currencyOf });
    expect(currencyOf).toHaveBeenCalledTimes(1);
    expect([...currencyOf.mock.calls[0]![0]].sort()).toEqual(["ca-1", "gb-1", "odd", "us-1", "us-2"]);
    const amount = glance.tiles?.[1];
    // USD holds the two US companies and the one whose currency was unusable.
    expect(amount?.value).toBe("CA$400.00 · £10.00 · $130.50");
    expect(amount?.hint).toBe("Still outstanding: one figure per currency, never added together.");
    expect(glance.status).toEqual({ text: "5 invoices are owed, none of them overdue.", tone: "neutral" });
  });

  it("without currencyOf, every company is in `currency`; currencyOf isn't asked when nothing is owed", async () => {
    const db = await setup();
    const currencyOf = vi.fn(() => ({}));
    // Intl puts a no-break space before the euro sign (`\s` matches it).
    const spaced = (value: unknown) => String(value).replace(/\s/g, " ");
    expect(spaced((await moneyAcrossCompaniesGlance({ db, now: NOW, currencyOf, currency: "EUR", locale: "de-DE" })).tiles?.[1]?.value)).toBe("0,00 €");
    expect(currencyOf).not.toHaveBeenCalled();
    await db.insert(invoicing.invoices).values([invoice("x", { total: 12_345 })]);
    expect(spaced((await moneyAcrossCompaniesGlance({ db, now: NOW, currency: "EUR", locale: "de-DE" })).tiles?.[1]?.value)).toBe("123,45 €");
  });
});
