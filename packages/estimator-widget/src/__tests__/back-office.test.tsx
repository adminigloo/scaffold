// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EstimateEditor } from "../admin/EstimateEditor.js";
import { EstimatesQueue, EstimatesQueueActions } from "../admin/EstimatesQueue.js";
import { EstimatorAdmin } from "../admin/EstimatorAdmin.js";
import { EstimatorSettings } from "../admin/EstimatorSettings.js";
import { nationalPhone } from "../admin/helpers.js";
import type { EstimateListRow } from "../admin/types.js";
import { estimatorAdminWords, noticeText } from "../admin/words.js";
import { DEFAULT_NEXT_STEP, QuoteView } from "../QuoteView.js";
import { blur, button, click, estimate, fail, fakeAdmin, fakePublic, labelled, mount, ok, quote, settingsWire, STATUS, text, type } from "./fakes.js";

/**
 * What a back office that makes every price itself worked around
 * and the kit now does (igloo upstream #14–#18): the accepted banner's next
 * step without online booking, the invoice a conversion made one click away,
 * "quote" instead of "estimate" everywhere staff read it (attributes too), a
 * stored E.164 phone shown the way the business writes it, and only the
 * notices the office wants. Every default is the screens as they were, except
 * the next-step line, which the accepted email already said.
 */

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const accepted = () => quote({ status: "accepted", canRespond: false, respondedAt: "2026-11-03T16:00:00.000Z", responseName: "Pat Lee" });
const banner = (container: HTMLElement) => container.querySelector('[data-aiew-banner="accepted"]');

describe("#14 <QuoteView>: the accepted banner says what happens next", () => {
  it("without bookHref: the accepted email's own line, under the thank-you", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: accepted() }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    expect(DEFAULT_NEXT_STEP).toBe("We'll be in touch soon to schedule the work.");
    const lines = [...banner(container)!.querySelectorAll("p")].map((p) => text(p));
    expect(lines).toEqual(["You accepted this quote on November 3, 2026. Thank you!", "We'll be in touch soon to schedule the work."]);
    expect(text(container.querySelector("[data-aiew-next-step]"))).toBe(DEFAULT_NEXT_STEP);
    await unmount();
  });

  it("with bookHref: the booking button, and no next-step line", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: accepted() }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" bookHref="/book-visit" />);
    expect(container.querySelector("[data-aiew-book]")).not.toBeNull();
    expect(container.querySelector("[data-aiew-next-step]")).toBeNull();
    await unmount();
  });

  it("nextStep: the business's own words, or null for none", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: accepted() }) });
    const own = await mount(<QuoteView transport={fake.transport} token="tok_1" nextStep="We'll call you this week to set up the install." />);
    expect(text(own.container.querySelector("[data-aiew-next-step]"))).toBe("We'll call you this week to set up the install.");
    await own.unmount();
    const none = await mount(<QuoteView transport={fake.transport} token="tok_1" nextStep={null} />);
    expect(none.container.querySelector("[data-aiew-next-step]")).toBeNull();
    expect(text(banner(none.container))).toBe("You accepted this quote on November 3, 2026. Thank you!");
    await none.unmount();
  });

  it("only an accepted quote shows it", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: quote() }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    expect(container.querySelector("[data-aiew-next-step]")).toBeNull();
    await unmount();
  });
});

describe("#15 <EstimateEditor>: the invoice a conversion made, one click away", () => {
  const approved = () =>
    estimate({ status: "approved", actions: ["convert", "duplicate", "archive"], links: { bookVisitUrl: null, visits: [], invoice: null } });

  it("the toast links to the invoice, and onConverted hears the invoice and the estimate", async () => {
    const onConverted = vi.fn();
    const after = { ...approved(), status: "converted" as const, actions: ["duplicate" as const, "archive" as const] };
    const invoice = { id: "inv_1", number: "INV-2026-0001", status: "draft", url: "/app/invoices/inv_1" };
    const fake = fakeAdmin({ getEstimate: () => ok({ estimate: approved() }), getProduct: () => fail("not_found"), convert: () => ok({ invoice, estimate: after }) });
    const { container, unmount } = await mount(<EstimateEditor transport={fake.transport} estimateId="est_1" onConverted={onConverted} />);
    await click(container.querySelector('[data-action="convert"]'));
    await click(button(container, "Make the invoice"));
    const toast = container.querySelector("[data-aiew-toasts]")!;
    expect(text(toast)).toContain("Invoice INV-2026-0001 made. Open the invoice");
    expect(toast.querySelector<HTMLAnchorElement>("[data-aiew-toast-link]")!.getAttribute("href")).toBe("/app/invoices/inv_1");
    expect(onConverted).toHaveBeenCalledTimes(1);
    expect(onConverted).toHaveBeenCalledWith(invoice, after);
    await unmount();
  });

  it("an invoice with no address: the toast as before, no link", async () => {
    const fake = fakeAdmin({
      getEstimate: () => ok({ estimate: approved() }),
      getProduct: () => fail("not_found"),
      convert: () => ok({ invoice: { id: "inv_1", number: "INV-0001", status: "draft", url: null }, estimate: { ...approved(), status: "converted", actions: [] } }),
    });
    const { container, unmount } = await mount(<EstimateEditor transport={fake.transport} estimateId="est_1" />);
    await click(container.querySelector('[data-action="convert"]'));
    await click(button(container, "Make the invoice"));
    expect(text(container.querySelector("[data-aiew-toasts]"))).toContain("Invoice INV-0001 made.");
    expect(container.querySelector("[data-aiew-toast-link]")).toBeNull();
    await unmount();
  });
});

function row(extra: Partial<EstimateListRow> = {}): EstimateListRow {
  return {
    id: "est_1",
    number: "EST-0001",
    status: "approved",
    source: "staff",
    customerName: "Pat Lee",
    customerEmail: "pat@example.com",
    jobAddress: "12 Elm St",
    total: 1_070_179,
    rangeLow: 1_070_179,
    rangeHigh: 1_070_179,
    currency: "USD",
    photoCount: 0,
    hasReading: false,
    validUntil: null,
    archivedAt: null,
    createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    updatedAt: new Date().toISOString(),
    ...extra,
  };
}
const COUNTS = { leads: 0, drafts: 0, sent: 0, accepted: 1, declined: 0, expired: 0, converted: 0, all: 1, archived: 0 };

describe("#16 noun and words: 'quote' wherever staff read 'estimate'", () => {
  it("the default is every word as before", () => {
    const words = estimatorAdminWords();
    expect(words).toMatchObject({ listTitle: "Estimates", newItem: "New estimate", backToList: "Back to estimates", settingsTitle: "Estimate settings", listLabel: "{filter} estimates" });
    expect(words.empty.drafts).toBe("No drafts. Start one with New estimate.");
  });

  it("the queue: heading, New, search, the list's aria-label and the empty lists", async () => {
    const fake = fakeAdmin({ listEstimates: () => ok({ estimates: [row()], nextCursor: null, counts: COUNTS }) });
    const { container, unmount } = await mount(<EstimatesQueue transport={fake.transport} noun="quote" initialFilter="accepted" />);
    expect(text(container.querySelector(".aiew-admin-title"))).toBe("Quotes");
    expect(button(container, "New quote")).not.toBeNull();
    expect(button(container, "New estimate")).toBeNull();
    expect(text(container.querySelector('label[for$="-q"]'))).toBe("Search quotes");
    expect(container.querySelector("ul.aiew-rows")!.getAttribute("aria-label")).toBe("Accepted quotes");
    expect(text(container)).not.toMatch(/estimates?\b/i);
    await unmount();

    const empty = fakeAdmin({ listEstimates: () => ok({ estimates: [], nextCursor: null, counts: { ...COUNTS, all: 1 } }) });
    const drafts = await mount(<EstimatesQueue transport={empty.transport} noun="quote" initialFilter="drafts" />);
    expect(text(drafts.container.querySelector("[data-aiew-empty]"))).toBe("No drafts. Start one with New quote.");
    await drafts.unmount();
  });

  it("the header's New button takes the noun too", async () => {
    const { container, unmount } = await mount(<EstimatesQueueActions noun="quote" />);
    expect(text(container)).toBe("New quote");
    await unmount();
  });

  it("words override any single word, over the noun", async () => {
    const fake = fakeAdmin({ listEstimates: () => ok({ estimates: [row()], nextCursor: null, counts: COUNTS }) });
    const { container, unmount } = await mount(
      <EstimatesQueue transport={fake.transport} noun="quote" initialFilter="accepted" words={{ newItem: "Write a quote", listLabel: "{filter} jobs quoted" }} />,
    );
    expect(button(container, "Write a quote")).not.toBeNull();
    expect(container.querySelector("ul.aiew-rows")!.getAttribute("aria-label")).toBe("Accepted jobs quoted");
    expect(text(container.querySelector(".aiew-admin-title"))).toBe("Quotes");
    await unmount();
  });

  it("the editor: back, its heading before a name, and the read-only line", async () => {
    const fake = fakeAdmin({ getEstimate: () => ok({ estimate: estimate({ customerName: null }) }), getProduct: () => fail("not_found") });
    const { container, unmount } = await mount(<EstimateEditor transport={fake.transport} estimateId="est_1" noun="quote" backHref="/app/estimates" canManage={false} />);
    expect(text(container.querySelector('a[href="/app/estimates"]'))).toBe("Back to quotes");
    expect(text(container.querySelector(".aiew-admin-title"))).toContain("New quote");
    expect(text(container.querySelector('[data-aiew-notice="read-only"]'))).toContain("You can see this quote. Your role can't change it.");
    await unmount();
  });

  it("settings: the title and the tax hints; the notices name 'Quote settings'; a code's own sentence wins", async () => {
    const notices = [
      { code: "settings_not_saved" as const, message: "Your estimate page is closed, and quotes can't be sent, until you save your tax rate in Estimate settings." },
      { code: "tax_default" as const, message: "Your sales tax rate isn't saved yet. Enter it in Estimate settings." },
    ];
    const fake = fakeAdmin({ status: () => ok({ ...STATUS, notices }) });
    const { container, unmount } = await mount(
      <EstimatorSettings transport={fake.transport} noun="quote" words={{ notices: { settings_not_saved: "Quotes can't be sent until you save your sales tax once." } }} />,
    );
    expect(text(container.querySelector(".aiew-admin-title"))).toBe("Quote settings");
    expect(text(container)).toContain("Added on top of every quote.");
    expect(text(container)).not.toContain("every estimate and quote");
    expect(text(container.querySelector('[data-notice="settings_not_saved"]'))).toBe("Quotes can't be sent until you save your sales tax once.");
    expect(text(container.querySelector('[data-notice="tax_default"]'))).toBe("Your sales tax rate isn't saved yet. Enter it in Quote settings.");
    await unmount();
  });

  it("noticeText: the server's sentence untouched under the default noun", () => {
    const n = { code: "tax_default", message: "Enter it in Estimate settings." };
    expect(noticeText(n, estimatorAdminWords())).toBe("Enter it in Estimate settings.");
    expect(noticeText(n, estimatorAdminWords("quote"))).toBe("Enter it in Quote settings.");
    expect(noticeText(n, estimatorAdminWords(undefined, { settingsTitle: "Pricing" }))).toBe("Enter it in Pricing.");
  });

  it("<EstimatorAdmin noun='quote'>: the tab, and every tab inside it", async () => {
    const fake = fakeAdmin({
      listEstimates: () => ok({ estimates: [], nextCursor: null, counts: { ...COUNTS, all: 0, accepted: 0 } }),
      listProducts: () => ok({ products: [] }),
      listSupplies: () => ok({ supplies: [] }),
      listKeys: () => ok({ keys: [] }),
    });
    const { container, unmount } = await mount(<EstimatorAdmin transport={fake.transport} noun="quote" />);
    expect([...container.querySelectorAll('[role="tab"]')].map((t) => text(t))).toEqual(["Quotes", "Price book", "Settings", "Website embed"]);
    expect(text(container)).toContain("No quote requests yet");
    await click(container.querySelector('[data-tab="settings"]'));
    expect(text(container)).toContain("Quote settings");
    await unmount();
  });
});

describe("#17 the customer's phone as the business writes it", () => {
  it("nationalPhone: a +1 number reads nationally for a North American business; anything else as stored", () => {
    expect(nationalPhone("+18015550150", "en-US")).toBe("(801) 555-0150");
    expect(nationalPhone("+1 801 555 0150", "en")).toBe("(801) 555-0150");
    expect(nationalPhone("+14165550150", "fr-CA")).toBe("(416) 555-0150");
    expect(nationalPhone("+18015550150", "en-GB")).toBe("+18015550150");
    expect(nationalPhone("+442071234567", "en-GB")).toBe("+442071234567");
    expect(nationalPhone("801.555.0150", "en-US")).toBe("801.555.0150");
    expect(nationalPhone("+1801555015", "en-US")).toBe("+1801555015");
    expect(nationalPhone(null, "en-US")).toBe("");
  });

  it("the field shows it formatted, never re-saves a number nobody edited, and saves what is typed as typed", async () => {
    const stored = estimate({ customerPhone: "+18015550150" });
    const fake = fakeAdmin({
      getEstimate: () => ok({ estimate: stored }),
      getProduct: () => fail("not_found"),
      updateEstimate: () => ok({ estimate: { ...stored, customerPhone: "801.555.0199" }, warnings: [] }),
    });
    const { container, unmount } = await mount(<EstimateEditor transport={fake.transport} estimateId="est_1" />);
    const phone = labelled(container, "Phone") as HTMLInputElement;
    expect(phone.value).toBe("(801) 555-0150");
    await blur(phone);
    expect(fake.of("updateEstimate")).toHaveLength(0);
    await type(phone, "801.555.0199");
    expect(phone.value).toBe("801.555.0199");
    await blur(phone);
    expect(fake.of("updateEstimate")[0]!.args).toEqual(["est_1", { customerPhone: "801.555.0199" }]);
    expect((labelled(container, "Phone") as HTMLInputElement).value).toBe("801.555.0199");
    await unmount();
  });

  it("formatPhone: the host's own, with the business's locale", async () => {
    const formatPhone = vi.fn((phone: string, locale: string) => `${locale}: ${phone}`);
    const fake = fakeAdmin({
      getSettings: () => ok({ settings: settingsWire({ locale: "en-CA" }) }),
      getEstimate: () => ok({ estimate: estimate({ customerPhone: "+18015550150" }) }),
      getProduct: () => fail("not_found"),
    });
    const { container, unmount } = await mount(<EstimateEditor transport={fake.transport} estimateId="est_1" formatPhone={formatPhone} />);
    expect((labelled(container, "Phone") as HTMLInputElement).value).toBe("en-CA: +18015550150");
    await unmount();
  });
});

describe("#18 notices: a list of codes shows only those", () => {
  const notices = [
    { code: "settings_not_saved" as const, message: "Your estimate page is closed, and quotes can't be sent, until you save your tax rate in Estimate settings." },
    { code: "nothing_public" as const, message: "None of your products is on your website yet." },
    { code: "emails_off" as const, message: "Customers won't get emails: email sending isn't set up." },
  ];
  const shown = (container: HTMLElement) => [...container.querySelectorAll("[data-notice]")].map((n) => n.getAttribute("data-notice"));

  it("a list, true, false, and an empty list", async () => {
    const fake = fakeAdmin({ status: () => ok({ ...STATUS, notices }) });
    const some = await mount(<EstimatorSettings transport={fake.transport} notices={["settings_not_saved", "tax_default"]} />);
    expect(shown(some.container)).toEqual(["settings_not_saved"]);
    expect(text(some.container.querySelector(".aiew-setup-title"))).toBe("1 thing to finish");
    await some.unmount();
    const all = await mount(<EstimatorSettings transport={fake.transport} notices />);
    expect(shown(all.container)).toEqual(["settings_not_saved", "nothing_public", "emails_off"]);
    await all.unmount();
    const unset = await mount(<EstimatorSettings transport={fake.transport} />);
    expect(shown(unset.container)).toHaveLength(3);
    await unset.unmount();
    const off = await mount(<EstimatorSettings transport={fake.transport} notices={false} />);
    expect(shown(off.container)).toEqual([]);
    await off.unmount();
    const none = await mount(<EstimatorSettings transport={fake.transport} notices={[]} />);
    expect(none.container.querySelector("[data-aiew-notices]")).toBeNull();
    await none.unmount();
  });

  it("<EstimatorAdmin> honors the list too", async () => {
    const fake = fakeAdmin({ status: () => ok({ ...STATUS, notices }), listEstimates: () => ok({ estimates: [], nextCursor: null, counts: { ...COUNTS, all: 0, accepted: 0 } }) });
    const { container, unmount } = await mount(<EstimatorAdmin transport={fake.transport} notices={["emails_off"]} />);
    expect(shown(container)).toEqual(["emails_off"]);
    await unmount();
  });
});

describe("first run, with instant estimates off (estimator 0.9's default)", () => {
  it("the form says the save sends quotes, not that it opens the page", async () => {
    const fake = fakeAdmin({ getSettings: () => ok({ settings: settingsWire({ saved: false, instantEstimatesEnabled: false }) }) });
    const { container, unmount } = await mount(<EstimatorSettings transport={fake.transport} />);
    const card = container.querySelector('[data-aiew-panel="get-started"]')!;
    expect(text(card)).toContain('Quotes can\'t be sent until you save these. Your estimate page stays closed until you also turn on "Take instant estimates" under Your website.');
    expect(text(card.querySelector("[data-aiew-get-started]"))).toBe("Save");
    expect(text(card)).not.toContain("open my estimate page");
    await unmount();
  });

  it("without the website section, the switch isn't mentioned", async () => {
    const fake = fakeAdmin({ getSettings: () => ok({ settings: settingsWire({ saved: false, instantEstimatesEnabled: false }) }) });
    const { container, unmount } = await mount(<EstimatorSettings transport={fake.transport} sections={["business", "pricing", "quotes"]} noun="quote" />);
    const card = container.querySelector('[data-aiew-panel="get-started"]')!;
    expect(text(card)).toContain("Quotes can't be sent until you save these. Everything else can wait.");
    expect(text(card)).toContain("Added on top of every quote. 0 if you don't charge tax.");
    await unmount();
  });

  it("someone who can't save reads why quotes can't be sent", async () => {
    const fake = fakeAdmin({ getSettings: () => ok({ settings: settingsWire({ saved: false, instantEstimatesEnabled: false }) }) });
    const { container, unmount } = await mount(<EstimatorSettings transport={fake.transport} canManage={false} />);
    expect(text(container.querySelector('[data-aiew-notice="read-only"]'))).toBe("Quotes can't be sent until the owner or an admin saves these settings.");
    await unmount();
  });

  it("a business whose saving does open the page (switched on, or an older server) keeps the old words", async () => {
    const fake = fakeAdmin({ getSettings: () => ok({ settings: settingsWire({ saved: false, instantEstimatesEnabled: true }) }) });
    const { container, unmount } = await mount(<EstimatorSettings transport={fake.transport} />);
    expect(text(container.querySelector("[data-aiew-get-started]"))).toBe("Save and open my estimate page");
    await unmount();
  });
});
