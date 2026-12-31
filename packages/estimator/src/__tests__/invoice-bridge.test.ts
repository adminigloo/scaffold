import { afterAll, beforeAll, describe, expect, it } from "vitest";
// The invoicing package's own mapping, by path: neither package depends on
// the other (the bridge is structural), and this is the function an app's
// convert seam calls.
import { invoiceInputFromEstimate } from "../../../invoicing/src/estimate.js";
import { createEstimate, customerLinesOf, getEstimate, loadCatalog, setEstimateStatus } from "../index.js";
import { createTestDb, type TestDb } from "./pglite.js";
import { CALENDAR, GALLERY, PORTAL, SOFTWARE_STUDIO_CATALOG, STUDIO_IDS, STUDIO_SETTINGS, STUDIO_TENANT, studioRules } from "./software-studio-book.js";

/**
 * Estimate → invoice (0.10): `invoiceInputFromEstimate(estimate,
 * customerLinesOf(items))` bills exactly the one-time price the customer
 * accepted. A hidden modifier is billed inside the feature lines, a minimum
 * that lifted only the low end isn't a $0 line, and the monthly lines are
 * never on it (they aren't items).
 */

let t: TestDb;
const id = (name: string) => STUDIO_IDS.product(name);

beforeAll(async () => {
  t = await createTestDb();
  const rules = studioRules();
  await loadCatalog(t.db, STUDIO_TENANT, SOFTWARE_STUDIO_CATALOG, {
    ids: STUDIO_IDS,
    showInEstimator: true,
    settings: { ...STUDIO_SETTINGS, taxRateBp: 725 },
    estimateRules: {
      ...rules,
      modifiers: [...rules.modifiers, { id: "complexity", label: "Complexity", question: "Complex?", lowBp: 1500, pointBp: 1500, highBp: 1500, shownToCustomer: false, public: false }],
    },
  });
});

afterAll(async () => {
  await t.close();
});

/** What an invoice from these lines bills before tax. */
function billed(input: ReturnType<typeof invoiceInputFromEstimate>): number {
  return input.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) - input.discount;
}

describe("an accepted estimate becomes an invoice for its one-time price", () => {
  it("a hidden modifier is inside the feature lines; a discount and tax carry over", async () => {
    const created = await createEstimate(t.db, {
      tenantId: STUDIO_TENANT,
      customerName: "Lee Park",
      customerEmail: "lee@example.test",
      discount: 12_345,
      items: [
        { productId: id(CALENDAR), inputs: { tier: 1 } },
        { productId: id(PORTAL), inputs: { tier: 2 } },
        { productId: id(GALLERY), inputs: { tier: 0 } },
      ],
      modifiers: [{ id: "brand_styling", answer: "yes" }, { id: "complexity", answer: "yes" }],
    });
    await setEstimateStatus(t.db, STUDIO_TENANT, { id: created.id, status: "sent" });
    await setEstimateStatus(t.db, STUDIO_TENANT, { id: created.id, status: "approved" });
    const found = await getEstimate(t.db, STUDIO_TENANT, created.id);
    const input = invoiceInputFromEstimate(found!.estimate, customerLinesOf(found!.items));
    expect(billed(input)).toBe(found!.estimate.subtotal - found!.estimate.discount);
    expect(input.items.map((i) => i.description)).not.toContain("Complexity");
    expect(input.items.map((i) => i.description)).toContain("Brand styling");
    expect(input.taxRateBp).toBe(725);
    // Without the fold the totals agree too, but the hidden line is billed by name.
    expect(invoiceInputFromEstimate(found!.estimate, found!.items).items.map((i) => i.description)).toContain("Complexity");
  });

  it("a minimum that lifted only the low end is not billed; one that lifted the price charged is", async () => {
    const low = await createEstimate(t.db, {
      tenantId: STUDIO_TENANT,
      customerName: "Lee Park",
      items: [
        { productId: id(CALENDAR), inputs: { tier: 0 } },
        { productId: id(PORTAL), inputs: { tier: 0 } },
      ],
    });
    const lifted = await createEstimate(t.db, {
      tenantId: STUDIO_TENANT,
      customerName: "Lee Park",
      discount: 150_000,
      items: [
        { productId: id(CALENDAR), inputs: { tier: 0 } },
        { productId: id(PORTAL), inputs: { tier: 0 } },
      ],
    });
    for (const made of [low, lifted]) {
      await setEstimateStatus(t.db, STUDIO_TENANT, { id: made.id, status: "sent" });
      await setEstimateStatus(t.db, STUDIO_TENANT, { id: made.id, status: "approved" });
    }
    const a = await getEstimate(t.db, STUDIO_TENANT, low.id);
    const aInput = invoiceInputFromEstimate(a!.estimate, customerLinesOf(a!.items));
    expect(aInput.items.map((i) => i.description)).not.toContain("Project minimum");
    // Stock 5 h + 11 h and the foundation 24 h: 40 h at $120 = $4,800, over the $4,000 minimum at the point.
    expect(billed(aInput)).toBe(480_000);
    const b = await getEstimate(t.db, STUDIO_TENANT, lifted.id);
    const bInput = invoiceInputFromEstimate(b!.estimate, customerLinesOf(b!.items));
    // $4,800 − $1,500 = $3,300, lifted $700 to the $4,000 minimum.
    expect(bInput.items.find((i) => i.description === "Project minimum")?.unitPrice).toBe(70_000);
    expect(billed(bInput)).toBe(400_000);
  });

  it("an estimate made without rules bills the same lines either way", async () => {
    const made = await createEstimate(t.db, {
      tenantId: "no-rules",
      items: [
        { description: "Hand line", unitPrice: 10_000, quantity: 2 },
        { description: "Another", unitPrice: 2_500 },
      ],
    });
    const found = await getEstimate(t.db, "no-rules", made.id);
    expect(found!.items.map((i) => i.lineKind)).toEqual(["item", "item"]);
    expect(customerLinesOf(found!.items)).toEqual(found!.items);
  });
});
