// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePublicQuote } from "../client.js";
import { QuoteView } from "../QuoteView.js";
import type { AcceptQuoteBody, DeclineQuoteBody } from "../types.js";
import { button, click, fail, fakePublic, labelled, mount, ok, quote, submit, text, type } from "./fakes.js";
import { studioQuote } from "./studio-fixtures.js";

/**
 * <QuoteView> — the customer's quote page (contract 9.6): the business, the
 * lines, the tax, the total, how long it's good for, and an answer confirmed
 * on the page itself. A quote that changed under the customer (expired,
 * answered in another tab, being revised) is reloaded and shown as it stands,
 * with the server's words.
 */

/** Each totals row as "Label amount". */
function totalsRows(container: HTMLElement): string[] {
  return [...container.querySelector("[data-aiew-totals]")!.children].map((row) => [...row.children].map((cell) => text(cell)).join(" "));
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("<QuoteView>", () => {
  it("shows the business, the quote, the lines with their details, the tax and the total, and how long it's good for", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: quote() }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok/abc" />);
    expect(fake.of("quote")[0]!.args[0]).toBe("tok/abc");
    const page = text(container);
    expect(page).toContain("Summit Ramps");
    expect(page).toContain("Quote EST-0001");
    expect(page).toContain("For Pat Lee");
    expect(page).toContain("12 Elm St, Salt Lake City");
    expect(page).toContain("Sent November 2, 2026");
    expect(page).toContain("Thanks for having us out.");
    const rows = [...container.querySelectorAll("[data-aiew-lines] tbody tr")].map((tr) => text(tr));
    expect(rows[0]).toContain("Modular aluminum ramp");
    expect(rows[0]).toContain("4 steps, 7.25 in each");
    expect(rows[0]).toContain("Surface: Standard grit");
    expect(rows[0]).toContain("$8,362.80");
    expect(totalsRows(container)).toEqual(["Subtotal $8,512.80", "Sales tax (7.25%) $617.18", "Total $9,129.98"]);
    expect(text(container.querySelector('[data-aiew-banner="open"]'))).toBe("Good until December 2, 2026.");
    expect(page).toContain("Price includes installation and haul-away.");
    await unmount();
  });

  it("accept: a confirmation on the page with the total, an optional name and note, then 'accepted' with the booking link", async () => {
    const onRespond = vi.fn();
    const accepted = quote({ status: "accepted", canRespond: false, respondedAt: "2026-11-03T16:00:00.000Z", responseName: "Pat Lee" });
    const fake = fakePublic({ quote: () => ok({ quote: quote() }), acceptQuote: () => ok({ quote: accepted }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" bookHref="/book-visit" onRespond={onRespond} />);
    await click(button(container, "Accept this quote"));
    const confirm = container.querySelector('[data-aiew-confirm="accept"]')!;
    expect(text(confirm)).toContain("Accept this quote for $9,129.98?");
    expect(document.activeElement?.textContent).toBe("Accept this quote for $9,129.98?");
    expect((labelled(confirm, "Your name") as HTMLInputElement).value).toBe("Pat Lee");
    await type(labelled(confirm, "A note for the business"), "Mornings are best");
    // A honeypot rides along, empty.
    expect(confirm.querySelector('input[name="website"]')).not.toBeNull();
    await submit(confirm);
    expect(fake.of("acceptQuote")[0]!.args).toEqual(["tok_1", { version: 1, name: "Pat Lee", note: "Mornings are best" } satisfies AcceptQuoteBody]);
    expect(text(container.querySelector('[data-aiew-banner="accepted"]'))).toContain("You accepted this quote on November 3, 2026. Thank you!");
    expect(container.querySelector("[data-aiew-book]")!.getAttribute("href")).toBe("/book-visit?estimate=est_1");
    expect(container.querySelector("[data-aiew-respond]")).toBeNull();
    expect(onRespond).toHaveBeenCalledWith(accepted);
    await unmount();
  });

  it("decline: asks for an optional note, confirms, and says how to change their mind", async () => {
    const declined = quote({ status: "declined", canRespond: false, respondedAt: "2026-11-03T16:00:00.000Z" });
    const fake = fakePublic({ quote: () => ok({ quote: quote() }), declineQuote: () => ok({ quote: declined }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    await click(button(container, "Decline"));
    const confirm = container.querySelector('[data-aiew-confirm="decline"]')!;
    expect(text(confirm)).toContain("Decline this quote?");
    await type(labelled(confirm, "Tell the business why"), "Going with my brother-in-law");
    await submit(confirm);
    expect(fake.of("declineQuote")[0]!.args).toEqual(["tok_1", { version: 1, note: "Going with my brother-in-law" } satisfies DeclineQuoteBody]);
    expect(text(container.querySelector('[data-aiew-banner="declined"]'))).toBe(
      "You declined this quote on November 3, 2026. Changed your mind? Call (801) 555-0143.",
    );
    await unmount();
  });

  it("'Not yet' backs out of the confirmation without sending anything", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: quote() }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    await click(button(container, "Accept this quote"));
    await click(button(container, "Not yet"));
    expect(container.querySelector("[data-aiew-confirm]")).toBeNull();
    expect(fake.of("acceptQuote")).toHaveLength(0);
    await unmount();
  });

  it("quote_expired: the quote is read again and shown as it stands, with the server's words", async () => {
    let reads = 0;
    const expired = quote({ status: "expired", canRespond: false });
    const fake = fakePublic({
      quote: () => ok({ quote: ++reads === 1 ? quote() : expired }),
      acceptQuote: () => fail("quote_expired", "This quote expired on Dec 2, 2026. Call us at (801) 555-0143 for an updated one."),
    });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    await click(button(container, "Accept this quote"));
    await submit(container.querySelector('[data-aiew-confirm="accept"]'));
    expect(fake.of("quote")).toHaveLength(2);
    expect(text(container)).toContain("This quote expired on Dec 2, 2026. Call us at (801) 555-0143 for an updated one.");
    expect(text(container.querySelector('[data-aiew-banner="expired"]'))).toBe(
      "This quote expired on December 2, 2026. Call (801) 555-0143 or email office@summit.test for an updated one.",
    );
    expect(container.querySelector("[data-aiew-respond]")).toBeNull();
    await unmount();
  });

  it.each([
    ["updating", "We're updating this quote. You'll get the new version by email."],
    ["expired", "This quote expired on December 2, 2026. Call (801) 555-0143 or email office@summit.test for an updated one."],
  ] as const)("'%s' says so and offers no answer buttons", async (status, words) => {
    const fake = fakePublic({ quote: () => ok({ quote: quote({ status, canRespond: false }) }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    expect(text(container.querySelector(`[data-aiew-banner="${status}"]`))).toBe(words);
    expect(container.querySelector("[data-aiew-respond]")).toBeNull();
    await unmount();
  });

  it("a link that opens nothing says what to do", async () => {
    const fake = fakePublic({ quote: () => fail("not_found") });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="old" />);
    expect(text(container)).toContain("This quote link doesn't work.");
    expect(text(container)).toContain("It may have been replaced by a newer one; check your latest email from the business.");
    await unmount();
  });

  it("a network failure offers Retry", async () => {
    let n = 0;
    const fake = fakePublic({ quote: () => (++n === 1 ? fail("network") : ok({ quote: quote() })) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    expect(text(container)).toContain("We couldn't connect.");
    await click(button(container, "Retry"));
    expect(text(container)).toContain("Quote EST-0001");
    await unmount();
  });

  it("'Print or save as PDF' prints, and the print stylesheet hides the buttons", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    window.print = print;
    const fake = fakePublic({ quote: () => ok({ quote: quote({ discount: 12_998 }) }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    expect(totalsRows(container)).toContain("Discount −$129.98");
    await click(button(container, "Print or save as PDF"));
    expect(print).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[data-aiew-respond]")!.classList.contains("aiew-no-print")).toBe(true);
    vi.unstubAllGlobals();
    await unmount();
  });

  it("uses the business's colour from the quote", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: quote({ brandColor: "#1d4ed8" }) }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    const root = container.querySelector<HTMLElement>(".aiew-root")!;
    expect(root.hasAttribute("data-brand")).toBe(true);
    expect(root.style.getPropertyValue("--aiew-bl-accent")).toBe("#1d4ed8");
    await unmount();
  });
});

/**
 * 0.12 (estimator 0.10): a quote made under estimate rules. Its estimate-level
 * lines say what they are, its monthly lines sit BELOW the total and outside
 * it (a care plan worked out from the price is whole dollars, the same
 * figure the estimate showed: owner default A),
 * the starter's terms follow, and Accept is for the one-time total, with what
 * a month adds said beside it.
 */
describe("<QuoteView> with monthly lines and a starter (0.12)", () => {
  it("shows the modifier for what it is, the monthly lines under the total, their terms, and the starter", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: studioQuote() }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    const rows = [...container.querySelectorAll("[data-aiew-lines] tbody tr")].map((tr) => text(tr));
    expect(rows[1]).toBe("Brand stylingon the feature work1$432.00");
    expect(container.querySelector('[data-aiew-line-kind="modifier"]')).not.toBeNull();
    expect(totalsRows(container)).toEqual(["Subtotal $5,472.00", "Sales tax (0%) $0.00", "Total $5,472.00"]);
    const monthly = container.querySelector("[data-aiew-quote-monthly]")!;
    expect(text(monthly.querySelector("h3"))).toBe("Every month");
    expect(text(monthly)).toContain("Billed monthly, and not part of the total above.");
    const monthlyRows = [...monthly.querySelectorAll("tbody tr")];
    expect(monthlyRows.map((tr) => tr.getAttribute("data-aiew-recurring"))).toEqual(["yes", "no"]);
    expect([...monthlyRows[0]!.querySelectorAll("li")].map((li) => text(li))).toEqual([
      "1 hour of changes included a month",
      "Required for the first year, then month to month",
    ]);
    expect(text(monthlyRows[0]!.querySelector(".aiew-num"))).toBe("$250.00");
    expect([...monthlyRows[1]!.querySelectorAll("li")].map((li) => text(li))).toEqual(["3 accounts", "Optional"]);
    expect(text(monthlyRows[1]!.querySelector(".aiew-num"))).toBe("$27.00");
    expect(text(monthly.querySelector("[data-aiew-monthly-total]"))).toBe("Monthly$277.00");
    expect(text(container.querySelector("[data-aiew-quote-starter]"))).toContain("Extras by change request at $120 an hour");
    // The monthly lines come after the one-time total, and before the answer.
    const html = container.innerHTML;
    expect(html.indexOf("data-aiew-totals")).toBeLessThan(html.indexOf("data-aiew-quote-monthly"));
    expect(html.indexOf("data-aiew-quote-monthly")).toBeLessThan(html.indexOf("data-aiew-respond"));
    await unmount();
  });

  it("a care plan worked out at $505.80 is $506 here, the same whole dollars the estimate showed (owner default A)", async () => {
    // The server rounds a monthly amount it works out, and stores that: the quote bills what the estimate said.
    const fake = fakePublic({
      quote: () =>
        ok({ quote: studioQuote({ recurring: [{ label: "Care plan", monthly: 50_600, includedChangeHours: 2, termMonths: 12, required: "no", units: null, unit: null }], monthly: 50_600 }) }),
    });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    const monthly = container.querySelector("[data-aiew-quote-monthly]")!;
    expect(text(monthly.querySelector("tbody .aiew-num"))).toBe("$506.00");
    expect(text(monthly)).toContain("2 hours of changes included a month");
    expect(text(monthly)).toContain("Optional");
    await unmount();
  });

  it("Accept is for the one-time total, and says what a month adds; the answer names only the version", async () => {
    const accepted = studioQuote({ status: "accepted", canRespond: false, respondedAt: "2026-11-03T16:00:00.000Z" });
    const fake = fakePublic({ quote: () => ok({ quote: studioQuote() }), acceptQuote: () => ok({ quote: accepted }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    await click(button(container, "Accept this quote"));
    const confirm = container.querySelector('[data-aiew-confirm="accept"]')!;
    expect(text(confirm.querySelector("h3"))).toBe("Accept this quote for $5,472.00?");
    expect(text(confirm.querySelector("[data-aiew-accept-monthly]"))).toBe("Plus $277.00 a month, as listed above.");
    await submit(confirm);
    expect(fake.of("acceptQuote")[0]!.args[1]).toEqual({ version: 1, name: "Sam Rivera" } satisfies AcceptQuoteBody);
    await unmount();
  });

  it("a quote of 0.9.1 (no monthly lines, no starter, no line kinds) shows none of it", async () => {
    const fake = fakePublic({ quote: () => ok({ quote: quote() }) });
    const { container, unmount } = await mount(<QuoteView transport={fake.transport} token="tok_1" />);
    expect(container.querySelector("[data-aiew-quote-monthly]")).toBeNull();
    expect(container.querySelector("[data-aiew-quote-starter]")).toBeNull();
    expect(container.querySelector("[data-aiew-line-kind]")).toBeNull();
    await click(button(container, "Accept this quote"));
    expect(container.querySelector("[data-aiew-accept-monthly]")).toBeNull();
    await unmount();
  });

  it("parsePublicQuote keeps the 0.10 fields when sent, and adds none to an older quote", () => {
    expect(parsePublicQuote(JSON.parse(JSON.stringify(studioQuote())))).toEqual(studioQuote());
    const old = parsePublicQuote(JSON.parse(JSON.stringify(quote())))!;
    expect(old).toEqual(quote());
    for (const key of ["recurring", "monthly", "starter"]) expect(key in old, key).toBe(false);
    for (const line of old.lines) expect("kind" in line).toBe(false);
  });
});
