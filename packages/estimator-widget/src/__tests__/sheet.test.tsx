// @vitest-environment happy-dom
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EstimateTool } from "../EstimateTool.js";
import { estimateLinesFor, PriceCard, priceSpoken, type EstimateLine } from "../price.js";
import type { CalculateResponse, PublicConfig, PublicPrice, PublicProduct } from "../types.js";
import { click, CONFIG, fakePublic, mount, ok, PAD, pass, PRICE_ASSUMED, PRICE_MEASURED, RAMP, text, type } from "./fakes.js";

/**
 * The price card as an estimate sheet (0.10): a head (title, "Draft", today's
 * date), the job and its options as ruled lines, the total, the tax note and
 * the footnotes. It prints only what the customer is already shown (the
 * range, the server's sentences, the chips' prices), and only the total is
 * announced when it changes.
 */

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const RAMP_ONLY: PublicConfig = { ...CONFIG, products: [RAMP] };
const LINES: EstimateLine[] = [
  { label: "Modular aluminum ramp" },
  { label: "Surface: Heavy-duty grit", amount: "+$120" },
  { label: "Layout: Straight run", amount: "Included" },
];
const NOV_29 = new Date(2026, 10, 29, 9, 30);
const priced = (price: PublicPrice = PRICE_ASSUMED): CalculateResponse => ({ status: "priced", missing: [], price, result: null });
const card = (container: ParentNode) => container.querySelector("[data-aiew-price]")!;
const stepsInput = (container: ParentNode) => container.querySelector<HTMLInputElement>('[data-aiew-field="steps"] input')!;

/** What a screen reader reads: each piece of text in order (a <dt> and its <dd> are two), without anything aria-hidden. */
function spoken(element: Element | null): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) parts.push(node.textContent ?? "");
    else if (node.nodeType === 1 && (node as Element).getAttribute("aria-hidden") !== "true") node.childNodes.forEach(walk);
  };
  if (element) walk(element);
  return parts.join(" ").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
}

/** Every amount of money printed in `element`: "$6,444", "+$120", "−$20". */
function money(element: Element): string[] {
  return text(element).match(/[+−-]?\$[\d,]+(?:\.\d+)?/g) ?? [];
}

describe("the estimate sheet", () => {
  it("without lines: the head, the result and its working, the ruled total, the tax note, then the footnotes", async () => {
    const { container, unmount } = await mount(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-US" date={NOV_29} />);
    const sheet = card(container);
    expect(spoken(sheet.querySelector(".aiew-sheet-head"))).toBe("Estimate Draft November 29, 2026");
    // The section is a region named by its title.
    expect(text(container.querySelector(`[id="${sheet.getAttribute("aria-labelledby")}"]`))).toBe("Estimate");
    expect(sheet.querySelector("[data-aiew-lines]")).toBeNull();
    expect(sheet.getAttribute("data-aiew-sheet")).toBe("");
    expect([...sheet.querySelectorAll("[data-aiew-explain] li")].map((li) => text(li))).toEqual(PRICE_ASSUMED.explanation);
    expect(text(sheet.querySelector(".aiew-sheet-total-row dt"))).toBe("Estimated total");
    expect(text(sheet.querySelector("[data-aiew-amount]"))).toBe("$6,444 – $7,164");
    const all = text(sheet);
    const order = ["That's about a 21–24 ft ramp.", "Estimated total", "Plus 7.25% sales tax.", "Based on an estimated step height", "Why a range?", "We'll confirm"];
    const at = order.map((words) => all.indexOf(words));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    await unmount();
  });

  it("with lines: a <dl> of ruled lines, the job with its working beneath it, each option with the price its chip shows", async () => {
    const { container, unmount } = await mount(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-US" lines={LINES} date={NOV_29} />);
    const sheet = card(container);
    expect(sheet.getAttribute("data-aiew-sheet")).toBe("lines");
    const list = sheet.querySelector("dl[data-aiew-lines]")!;
    const rows = [...list.children];
    expect(rows.map((row) => row.tagName)).toEqual(["DIV", "DIV", "DIV"]);
    // A valid <dl>: each group holds a <dt> and its <dd>s, nothing else.
    for (const row of rows) {
      expect([...row.children].map((child) => child.tagName)[0]).toBe("DT");
      expect([...row.children].slice(1).every((child) => child.tagName === "DD")).toBe(true);
    }
    expect(rows.map((row) => text(row.querySelector("dt")))).toEqual(["Modular aluminum ramp", "Surface: Heavy-duty grit", "Layout: Straight run"]);
    expect(rows.map((row) => text(row.querySelector("[data-aiew-line-amount]")))).toEqual(["", "+$120", "Included"]);
    // The result and its working sit under the job, once.
    expect(text(rows[0]!)).toContain("That's about a 21–24 ft ramp.");
    expect(rows[0]!.querySelector("[data-aiew-explain]")).not.toBeNull();
    expect(sheet.querySelectorAll("[data-aiew-explain]")).toHaveLength(1);
    expect(sheet.querySelectorAll(".aiew-result")).toHaveLength(1);
    // The total comes after the lines, then the tax note and the footnotes.
    const all = text(sheet);
    expect(all.indexOf("Layout: Straight run")).toBeLessThan(all.indexOf("Estimated total"));
    expect(all.indexOf("Estimated total")).toBeLessThan(all.indexOf("Plus 7.25% sales tax."));
    expect(text(sheet.querySelector("[data-aiew-assumption]"))).toBe(PRICE_ASSUMED.assumption);
    expect(text(sheet.querySelector("[data-aiew-why]"))).toBe("Why a range? Step height 7–8 in (estimated)");
    await unmount();
  });

  it("reads the total as 'Estimated total, $6,444 to $7,164': the dash is for the eye only", async () => {
    const { container, unmount } = await mount(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-US" lines={LINES} />);
    expect(spoken(card(container).querySelector("[data-aiew-total]"))).toBe("Estimated total $6,444 to $7,164");
    expect(priceSpoken(PRICE_ASSUMED, "en-US")).toBe("$6,444 to $7,164");
    expect(priceSpoken(PRICE_MEASURED, "en-US")).toBe("$6,924");
    await unmount();
  });

  it("has one live region, the total: a line changing isn't announced, a new total is, and the first price lands in a region already there", async () => {
    const { container, root, unmount } = await mount(<PriceCard state={{ status: "needs_inputs" }} locale="en-US" lines={LINES} />);
    const region = () => card(container).querySelector("[data-aiew-total]")!;
    // Before any price the region is on the page, holding the prompt.
    expect(card(container).querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(region().getAttribute("aria-live")).toBe("polite");
    expect(region().getAttribute("aria-atomic")).toBe("true");
    expect(text(region())).toBe("Answer the questions above to see your price.");
    const before = region();

    await act(async () => root.render(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-US" lines={LINES} />));
    expect(region()).toBe(before);
    expect(card(container).querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(region().contains(card(container).querySelector("[data-aiew-lines]"))).toBe(false);
    const total = spoken(region());

    // Another option: its line changes, the live region doesn't.
    const standard = [LINES[0]!, { label: "Surface: Standard grit", amount: "Included" }, LINES[2]!];
    await act(async () => root.render(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-US" lines={standard} />));
    expect(text(card(container).querySelector("[data-aiew-lines]"))).toContain("Surface: Standard grit");
    expect(spoken(region())).toBe(total);

    // A new total: the region changes, once.
    await act(async () => root.render(<PriceCard state={{ status: "priced", price: PRICE_MEASURED }} locale="en-US" lines={standard} />));
    expect(spoken(region())).toBe("Estimated total $6,924");
    await unmount();
  });

  it("dates itself today on the visitor's clock once mounted, in the card's locale; a server render prints no date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOV_29);
    const us = await mount(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-US" />);
    const time = us.container.querySelector("time[data-aiew-date]")!;
    expect(time.getAttribute("datetime")).toBe("2026-11-29");
    expect(text(time)).toBe("November 29, 2026");
    await us.unmount();
    const uk = await mount(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-GB" />);
    expect(text(uk.container.querySelector("time[data-aiew-date]"))).toBe("29 November 2026");
    await uk.unmount();

    // Rendered on a server (a static page may be days old): no date until the browser draws it.
    const server = renderToStaticMarkup(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-US" />);
    expect(server).not.toContain("<time");
    expect(server).toContain('<p class="aiew-amount" data-aiew-amount="">$6,444 – $7,164</p>');
    expect(server).toMatch(/^<section class="aiew-price"/);

    // null leaves the date off; the tag can be changed or left off.
    const plain = await mount(<PriceCard state={{ status: "priced", price: PRICE_ASSUMED }} locale="en-US" date={null} tag={null} />);
    expect(plain.container.querySelector("time")).toBeNull();
    expect(plain.container.querySelector(".aiew-sheet-tag")).toBeNull();
    expect(spoken(plain.container.querySelector(".aiew-sheet-head"))).toBe("Estimate");
    await plain.unmount();
  });

  it("keeps the needs-inputs and quote-only words, with no total row", () => {
    const needs = renderToStaticMarkup(<PriceCard state={{ status: "needs_inputs" }} locale="en-US" lines={LINES} />);
    expect(needs).toContain("Answer the questions above to see your price.");
    expect(needs).not.toContain("Estimated total");
    expect(needs).not.toContain("data-aiew-lines");
    const quote = renderToStaticMarkup(<PriceCard state={{ status: "quote_only" }} locale="en-US" lines={LINES} />);
    expect(quote).toContain("This one needs a quick look to price.");
    expect(quote).not.toContain("Estimated total");
  });
});

describe("estimateLinesFor", () => {
  it("lists the product, then each option's value: the chip's price, or Included", () => {
    expect(estimateLinesFor(RAMP, [], { currency: "USD", locale: "en-US" })).toEqual([
      { label: "Modular aluminum ramp" },
      { label: "Surface: Standard grit", amount: "Included" },
    ]);
    expect(estimateLinesFor(RAMP, ["v-hd"], { currency: "USD", locale: "en-US" })).toEqual([
      { label: "Modular aluminum ramp" },
      { label: "Surface: Heavy-duty grit", amount: "+$120" },
    ]);
  });

  it("formats a price the way its chip does (a credit, another currency), skips an option with no values, and carries nothing else", () => {
    const product: Pick<PublicProduct, "name" | "options"> = {
      name: "Shower door",
      options: [
        { id: "o-glass", name: "Glass", values: [{ id: "v-clear", label: "Clear", priceModifier: 0, isDefault: true }, { id: "v-iron", label: "Low-iron", priceModifier: 18_000, isDefault: false }] },
        { id: "o-none", name: "Nothing", values: [] },
        { id: "o-trade", name: "Old door", values: [{ id: "v-keep", label: "Keep it", priceModifier: 0, isDefault: true }, { id: "v-credit", label: "Trade it in", priceModifier: -2_000, isDefault: false }] },
      ],
    };
    const lines = estimateLinesFor(product, ["v-iron", "v-credit"], { currency: "USD", locale: "en-US" });
    expect(lines).toEqual([
      { label: "Shower door" },
      { label: "Glass: Low-iron", amount: "+$180" },
      { label: "Old door: Trade it in", amount: "−$20" },
    ]);
    for (const line of lines) expect(Object.keys(line).every((key) => key === "label" || key === "amount")).toBe(true);
    const euro = estimateLinesFor(product, ["v-iron"], { currency: "EUR", locale: "de-DE" });
    expect(euro[1]!.amount!.replace(/\s/g, " ")).toBe("+180 €");
  });

  it("says 'each' when more than one is ordered (the server adds an option once per unit), never a multiplied amount", () => {
    const at = (quantity: number | null | undefined) => estimateLinesFor(RAMP, ["v-hd"], { currency: "USD", locale: "en-US", quantity }).map((line) => line.amount ?? "");
    expect(at(3)).toEqual(["", "+$120 each"]);
    expect(at(1)).toEqual(["", "+$120"]);
    expect(at(null)).toEqual(["", "+$120"]);
    expect(at(undefined)).toEqual(["", "+$120"]);
    expect(estimateLinesFor(RAMP, [], { currency: "USD", locale: "en-US", quantity: 3 })[1]!.amount).toBe("Included");
  });
});

describe("the sheet in the flow", () => {
  it("passes the quantity asked, so an option on 2 pads reads '+$120 each'", () => {
    const pad: PublicProduct = { ...PAD, options: [{ id: "o-edge", name: "Edge", values: [{ id: "v-plain", label: "Plain", priceModifier: 0, isDefault: true }, { id: "v-bull", label: "Bullnose", priceModifier: 12_000, isDefault: false }] }] };
    const config: PublicConfig = { ...CONFIG, products: [pad] };
    const answers = { productId: PAD.id, inputs: { width: 4, length: 4 }, quantity: 2, optionValueIds: ["v-bull"] };
    const out = renderToStaticMarkup(
      <EstimateTool transport={fakePublic({}).transport} config={config} initialAnswers={answers} initialPrice={priced(PRICE_MEASURED)} />,
    );
    expect(out).toMatch(/<dt class="aiew-sheet-item">Edge: Bullnose<\/dt><dd class="aiew-sheet-amt" data-aiew-line-amount="">\+\$120 each<\/dd>/);
  });

  it("lists the options as chosen at once, the total follows the server, and nothing but the range and the chips' prices is printed", async () => {
    // A price that carries more than the wire allows: none of it may reach the card.
    const leaky = {
      ...PRICE_ASSUMED,
      cost: 460_283,
      marginBp: 2_857,
      laborHours: 8,
      lines: [{ description: "Aluminum ramp section", total: 199_500 }],
    } as PublicPrice;
    const fake = fakePublic({ config: () => ok(RAMP_ONLY), calculate: (body) => ok(priced(body.optionValueIds?.includes("v-hd") ? leaky : PRICE_MEASURED)) });
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} />);
    await type(stepsInput(container), "3");
    await pass(350);
    const rows = () => [...card(container).querySelectorAll("[data-aiew-lines] > div")].map((row) => text(row.querySelector("dt")) + " | " + text(row.querySelector("[data-aiew-line-amount]")));
    expect(rows()).toEqual(["Modular aluminum ramp | ", "Surface: Standard grit | Included"]);
    expect(text(card(container).querySelector("[data-aiew-amount]"))).toBe("$6,924");

    await click(container.querySelector('[data-aiew-options] [data-value="v-hd"]'));
    // The line follows the chip at once; the total waits for the server, dimmed.
    expect(rows()).toEqual(["Modular aluminum ramp | ", "Surface: Heavy-duty grit | +$120"]);
    expect(card(container).getAttribute("aria-busy")).toBe("true");
    await pass(350);
    expect(text(card(container).querySelector("[data-aiew-amount]"))).toBe("$6,444 – $7,164");

    const sheet = card(container);
    expect(new Set(money(sheet))).toEqual(new Set(["+$120", "$6,444", "$7,164"]));
    for (const leak of ["4,602", "28.57", "Aluminum ramp section", "1,995", "labor", "margin", "cost"]) expect(text(sheet).toLowerCase()).not.toContain(leak.toLowerCase());
    await unmount();
  });
});
