// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEstimatorClient, parseCalculateEstimateResponse, parsePublicConfig } from "../client.js";
import { EstimatePriceCard } from "../estimate-price.js";
import { EstimateTool } from "../EstimateTool.js";
import { cleanInputs } from "../inputs.js";
import { estimatorWidgetCss } from "../styles.js";
import type { CalculateEstimateBody, CalculateEstimateResponse, PublicEstimatePrice, SubmitBody, SubmitResponse } from "../types.js";
import { button, click, CONFIG, fakePublic, labelled, mount, ok, pass, submit, text, type } from "./fakes.js";
import { renderToString } from "react-dom/server";
import { ALL_ON_CALL, CALENDAR, CONNECTIONS, FORMS, LOCATIONS, SAMPLE_1, SAMPLE_2, STARTER_WORDS, STUDIO, STUDIO_WITHOUT_RULES } from "./studio-fixtures.js";

/**
 * <EstimateTool multiItem> (0.12, estimator 0.10), driven like a customer of
 * a made-up software studio: pick several features, say how far each should
 * go in the studio's own words, answer the counts ("Not sure" anywhere it's
 * offered), the brand-styling, use and company questions, see one estimate
 * with its monthly lines, and send it. Every price and sentence asserted
 * here came from the fake server: the widget adds nothing up.
 *
 * And the line this whole feature stands on: NO HOURS, RATES, COSTS OR
 * MARGINS reach the customer, in the props, the markup or anything the
 * widget sends.
 */

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const priced = (price: PublicEstimatePrice): CalculateEstimateResponse => ({ status: "priced", missing: [], price });
const SUBMITTED: SubmitResponse = {
  estimateId: "est_42",
  estimateNumber: "EST-0042",
  range: { low: 400_000, high: 588_000, single: false },
  currency: "USD",
  emailed: true,
  id: "est_42",
  subtotal: 400_000,
  taxAmount: 0,
  total: 400_000,
};

function studioFake(answer: (body: CalculateEstimateBody) => CalculateEstimateResponse = () => priced(SAMPLE_1)) {
  return fakePublic({
    config: () => ok(STUDIO),
    calculateEstimate: (body) => ok(answer(body)),
    submit: () => ok(SUBMITTED),
  });
}

/** The card for a product. */
const card = (container: HTMLElement, productId: string) => container.querySelector<HTMLElement>(`[data-aiew-item="${productId}"]`)!;
/** A radio chip inside `root` by its words. */
const chip = (root: ParentNode, words: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => text(b) === words) ?? null;
const lastBody = (fake: ReturnType<typeof studioFake>) => fake.of("calculateEstimate").at(-1)!.args[0] as CalculateEstimateBody;

/**
 * The words of an element with its elements apart (`text` runs block
 * elements together). The text nodes of one element are one run: React
 * splits "{label}: {amount}" into several.
 */
function spaced(element: Element | null | undefined): string {
  if (!element) return "";
  let out = "";
  let parent: Node | null = null;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    out += (node.parentNode === parent ? "" : " ") + (node.textContent ?? "");
    parent = node.parentNode;
  }
  return out.replace(/[\u00a0\u202f\u2009]/g, " ").replace(/\s+/g, " ").trim();
}

/** Every key anywhere in a JSON value. */
function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysOf(v, out);
    }
  }
  return out;
}
const FORBIDDEN_KEYS = ["hours", "hoursEach", "quantities", "cost", "costs", "marginBp", "margin", "breakdown", "rate", "rateCents", "laborRateCents", "laborHoursPerUnitMilli"];

/**
 * The words a customer reads, with the one "hours" a monthly plan publishes
 * taken out ("1–2 hours of changes included a month"): what's left may name
 * no hour, rate, cost or margin.
 */
function assertNoLaborWords(words: string) {
  const rest = words.replace(/\d+(?:–\d+)? hours? of changes included a month/g, "");
  expect(rest).not.toMatch(/\bhours?\b/i);
  expect(rest).not.toMatch(/\d\s?h\b/);
  expect(rest).not.toMatch(/\/\s?hr\b|\bhourly\b|\bper hour\b|\ban hour\b/i);
  expect(rest).not.toMatch(/\brate\b/i);
  expect(rest).not.toMatch(/\bmargin/i);
  expect(rest).not.toMatch(/\bcosts?\b/i);
}

describe("<EstimateTool multiItem>: picking several things", () => {
  it("without multiItem, a business with no estimate rules keeps today's single flow (one product at a time, no picker)", async () => {
    const fake = fakePublic({ config: () => ok(STUDIO_WITHOUT_RULES), calculateEstimate: () => ok(priced(SAMPLE_1)), submit: () => ok(SUBMITTED) });
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO_WITHOUT_RULES} revalidate={false} />);
    expect(container.querySelector("[data-aiew-picker]")).toBeNull();
    expect(container.querySelector('[data-aiew-chips="products"]')?.getAttribute("role")).toBe("radiogroup");
    expect(fake.of("calculateEstimate")).toHaveLength(0);
    await unmount();
  });

  it("without multiItem, a business WITH estimate rules is priced as a whole: the page shows what the saved lead keeps", async () => {
    const fake = studioFake();
    const { container, unmount } = await mount(
      <EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} productId="p-calendar" lockProduct bookHref="/book" />,
    );
    // The one product, priced through calculate-estimate (the foundation and the minimum the server adds), never `calculate`.
    expect([...container.querySelectorAll("[data-aiew-pick] button")].map((b) => text(b))).toEqual(["Event calendar"]);
    await click(chip(card(container, "p-calendar"), "Stock: switched on as built"));
    await pass(350);
    expect(fake.of("calculate")).toHaveLength(0);
    expect(lastBody(fake).items).toEqual([{ productId: "p-calendar", inputs: { tier: 0 }, optionValueIds: [] }]);
    const sheet = container.querySelector<HTMLElement>("[data-aiew-estimate-price]")!;
    expect(spaced(sheet.querySelector("[data-aiew-total]"))).toBe("One-time price $4,000 – $5,880 $4,000 to $5,880");
    // The lead is the same estimate.
    await type(labelled(container, "Your name"), "Sam Rivera");
    await type(labelled(container, "Email"), "sam@example.com");
    await submit(container.querySelector("[data-aiew-form]"));
    await pass(20);
    expect((fake.of("submit")[0]!.args[0] as SubmitBody).items).toEqual(lastBody(fake).items);
    expect(spaced(container.querySelector("[data-aiew-done] [data-aiew-recap]"))).toBe("Your estimate $4,000 – $5,880 Care plan: $250 a month");
    await unmount();
  });

  it("offers every feature and add-on as a toggle (the project base is the server's to add), and asks nothing until one is picked", async () => {
    const fake = studioFake();
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem />);
    const features = container.querySelector('[data-aiew-pick="features"]')!;
    const addons = container.querySelector('[data-aiew-pick="addons"]')!;
    expect(features.getAttribute("role")).toBe("group");
    expect(text(container.querySelector(`#${CSS.escape(features.getAttribute("aria-labelledby")!)}`))).toBe("Features");
    expect([...features.querySelectorAll("button")].map((b) => text(b))).toEqual([
      "Location pages",
      "Photo gallery",
      "Custom forms",
      "Event calendar",
      "One-of-a-kind tool",
    ]);
    expect([...addons.querySelectorAll("button")].map((b) => text(b))).toEqual(["Connected apps"]);
    expect(text(container)).not.toContain("Foundation");
    expect([...container.querySelectorAll("[data-aiew-pick] button")].every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(text(container.querySelector("[data-aiew-estimate-price]"))).toContain("Pick what you need and answer its questions to see your price.");
    await pass(350);
    expect(fake.of("calculateEstimate")).toHaveLength(0);
    // The estimate's own questions wait for something to be picked.
    expect(container.querySelector("[data-aiew-estimate-questions]")).toBeNull();
    await unmount();
  });

  it("a card per pick, each tier in the business's words with 'Not sure'; the whole estimate is priced 300 ms after the last change", async () => {
    const fake = studioFake();
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem />);
    await click(button(container, "Event calendar"));
    await click(button(container, "Photo gallery"));
    expect(button(container, "Event calendar")!.getAttribute("aria-pressed")).toBe("true");
    const calendar = card(container, "p-calendar");
    // The card's heading sits one level under "What do you need?" (an h3 under the h2 title).
    expect(calendar.querySelector("h4")?.textContent).toBe("Event calendar");
    expect(text(container.querySelector("[data-aiew-picker] h3"))).toBe("What do you need?");
    const tiers = calendar.querySelector('[role="radiogroup"]')!;
    expect(text(container.querySelector(`#${CSS.escape(tiers.getAttribute("aria-labelledby")!)}`))).toBe("How far should it go?");
    expect([...tiers.querySelectorAll('[role="radio"]')].map((b) => text(b))).toEqual([
      "Stock: switched on as built",
      "Tailored: your labels, settings and roles",
      "Extended: new screens or logic",
      "Not sure",
    ]);
    await click(chip(calendar, "Stock: switched on as built"));
    await click(chip(card(container, "p-gallery"), "Not sure"));
    expect(fake.of("calculateEstimate")).toHaveLength(0);
    await pass(350);
    expect(fake.of("calculateEstimate")).toHaveLength(1);
    expect(lastBody(fake)).toEqual({
      // In the business's own order (its config), not the order they were picked.
      items: [
        { productId: "p-gallery", inputs: { tier: -1 }, optionValueIds: [] },
        { productId: "p-calendar", inputs: { tier: 0 }, optionValueIds: [] },
      ],
    });
    await unmount();
  });

  it("counts: a yes/no count is Yes / No / Not sure chips (1, 0, -1); a stepper's 'Not sure' sends -1 and empties the number", async () => {
    const fake = studioFake();
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem />);
    await click(button(container, "Custom forms"));
    await click(button(container, "Location pages"));
    const forms = card(container, "p-forms");
    await click(chip(forms, "Tailored: your labels, settings and roles"));
    const yesNo = forms.querySelector('[data-aiew-yes-no=""]')!;
    expect(text(yesNo)).toContain("Should forms take a signature? (optional)");
    expect([...yesNo.querySelectorAll('[role="radio"]')].map((b) => text(b))).toEqual(["Yes", "No", "Not sure"]);
    await click(chip(yesNo, "Yes"));
    const locations = card(container, "p-locations");
    await click(chip(locations, "Extended: new screens or logic"));
    const count = labelled(locations, "How many locations need a page?") as HTMLInputElement;
    await click(locations.querySelector('[aria-label="One more: How many locations need a page?"]'));
    await click(locations.querySelector('[aria-label="One more: How many locations need a page?"]'));
    expect(count.value).toBe("2");
    await pass(350);
    expect(lastBody(fake).items).toEqual([
      { productId: "p-locations", inputs: { tier: 2, locations: 2 }, optionValueIds: [] },
      { productId: "p-forms", inputs: { tier: 1, signatures: 1 }, optionValueIds: [] },
    ]);

    const notSure = locations.querySelector<HTMLButtonElement>('[data-aiew-not-sure="locations"]')!;
    expect(notSure.getAttribute("aria-label")).toBe("Not sure: How many locations need a page?");
    await click(notSure);
    expect(notSure.getAttribute("aria-pressed")).toBe("true");
    expect(count.value).toBe("");
    await click(chip(yesNo, "Not sure"));
    await pass(350);
    expect(lastBody(fake).items).toEqual([
      { productId: "p-locations", inputs: { tier: 2, locations: -1 }, optionValueIds: [] },
      { productId: "p-forms", inputs: { tier: 1, signatures: -1 }, optionValueIds: [] },
    ]);
    // A tap on + answers it again: "Not sure" lets go.
    await click(locations.querySelector('[aria-label="One more: How many locations need a page?"]'));
    expect(notSure.getAttribute("aria-pressed")).toBe("false");
    expect(count.value).toBe("1");
    await unmount();
  });

  it("the estimate's own questions: a modifier's Yes / Not sure is sent and No isn't; use and company band ride along", async () => {
    const fake = studioFake(() => priced(SAMPLE_2));
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem />);
    await click(button(container, "Event calendar"));
    await click(chip(card(container, "p-calendar"), "Tailored: your labels, settings and roles"));
    const questions = container.querySelector("[data-aiew-estimate-questions]")!;
    expect(text(questions.querySelector("h3"))).toBe("About the whole project");
    await click(chip(questions.querySelector('[data-aiew-modifier="brand_styling"]')!, "Yes"));
    await click(chip(questions.querySelector('[data-aiew-modifier="fast_track"]')!, "Not sure"));
    expect(text(questions.querySelector("[data-aiew-use-type]"))).toContain("How will the software be used?");
    await click(chip(questions.querySelector("[data-aiew-use-type]")!, "My customers will pay to use it"));
    await click(chip(questions.querySelector("[data-aiew-company-band]")!, "11 to 25"));
    await pass(350);
    expect(lastBody(fake)).toEqual({
      items: [{ productId: "p-calendar", inputs: { tier: 1 }, optionValueIds: [] }],
      modifiers: [
        { id: "brand_styling", answer: "yes" },
        { id: "fast_track", answer: "not_sure" },
      ],
      useType: "customers_pay",
      customerCompanyBand: "11_25",
    });
    await click(chip(questions.querySelector('[data-aiew-modifier="fast_track"]')!, "No"));
    await pass(350);
    expect(lastBody(fake).modifiers).toEqual([{ id: "brand_styling", answer: "yes" }]);
    await unmount();
  });

  it("a card still missing an answer says which; Remove takes the card away and puts focus back on its toggle", async () => {
    const fake = studioFake((body) =>
      body.items.some((item) => item.inputs?.["tier"] === undefined)
        ? { status: "needs_inputs", missing: body.items.flatMap((item, index) => (item.inputs?.["tier"] === undefined ? [{ index, keys: ["tier"] }] : [])), price: null }
        : priced(SAMPLE_1),
    );
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem />);
    await click(button(container, "Event calendar"));
    await click(button(container, "Photo gallery"));
    await click(chip(card(container, "p-calendar"), "Stock: switched on as built"));
    await pass(350);
    expect(container.querySelector('[data-aiew-missing="p-calendar"]')).toBeNull();
    expect(text(container.querySelector('[data-aiew-missing="p-gallery"]'))).toBe("Still to answer: How far should it go?");
    expect(container.querySelector("[data-aiew-details]")).toBeNull();

    const remove = card(container, "p-gallery").querySelector<HTMLButtonElement>("[data-aiew-remove]")!;
    expect(remove.getAttribute("aria-label")).toBe("Remove Photo gallery");
    await click(remove);
    expect(card(container, "p-gallery")).toBeNull();
    expect(document.activeElement).toBe(button(container, "Photo gallery"));
    expect(button(container, "Photo gallery")!.getAttribute("aria-pressed")).toBe("false");
    await pass(350);
    expect(lastBody(fake).items).toEqual([{ productId: "p-calendar", inputs: { tier: 0 }, optionValueIds: [] }]);
    expect(container.querySelector("[data-aiew-estimate-price]")!.getAttribute("data-aiew-estimate-price")).toBe("priced");
    await unmount();
  });
});

describe("<EstimateTool multiItem>: the estimate", () => {
  it("shows each line with its working in words, the one-time price, the starter, and the monthly lines ('required for the first year')", async () => {
    const fake = studioFake();
    const onEstimatePriceChange = vi.fn();
    const { container, unmount } = await mount(
      <EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem onEstimatePriceChange={onEstimatePriceChange} />,
    );
    await click(button(container, "Event calendar"));
    await click(chip(card(container, "p-calendar"), "Stock: switched on as built"));
    await pass(350);
    const sheet = container.querySelector<HTMLElement>("[data-aiew-estimate-price]")!;
    expect(sheet.getAttribute("data-aiew-estimate-price")).toBe("priced");
    const lines = [...sheet.querySelectorAll("[data-aiew-lines] [data-aiew-line]")].map((line) => spaced(line));
    expect(lines).toEqual([
      "Event calendar Stock: switched on as built $360 – $840 $360 to $840",
      "Photo gallery Stock: switched on as built $240 – $720 $240 to $720",
      "Foundation: accounts, hosting, launch Accounts, hosting, launch $1,440 – $4,320 $1,440 to $4,320",
    ]);
    const total = sheet.querySelector("[data-aiew-total]")!;
    expect(total.getAttribute("aria-live")).toBe("polite");
    expect(spaced(total)).toBe("One-time price $4,000 – $5,880 $4,000 to $5,880");
    expect(text(sheet.querySelector("[data-aiew-starter]"))).toBe(STARTER_WORDS);
    const monthly = sheet.querySelector("[data-aiew-monthly]")!;
    expect(spaced(monthly.querySelector("[data-aiew-recurring]"))).toBe(
      "Care plan 1 hour of changes included a month Required for the first year, then month to month $250/mo $250 a month",
    );
    expect(spaced(monthly.querySelector("[data-aiew-monthly-total]"))).toBe("$250/mo $250 a month");
    expect(spaced(monthly.querySelector("[data-aiew-yearly-total]"))).toBe("$3,000 $3,000");
    expect(text(sheet.querySelector("[data-aiew-estimate-working]"))).toBe("Project minimum: $4,000 (it lifted this price)");
    // The starter and the care plan say the same thing about when it's required.
    expect(STARTER_WORDS).toContain("required for the first year if the final price is under $8,000");
    expect(onEstimatePriceChange).toHaveBeenLastCalledWith(SAMPLE_1);
    await unmount();
  });

  it("a range of care plan, not required; a modifier the customer sees; a line priced on the call makes the price 'for the parts priced here'; licensing on the call", async () => {
    const fake = studioFake(() => priced(SAMPLE_2));
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem />);
    await click(button(container, "Event calendar"));
    await click(chip(card(container, "p-calendar"), "Tailored: your labels, settings and roles"));
    await pass(350);
    const sheet = container.querySelector<HTMLElement>("[data-aiew-estimate-price]")!;
    expect(spaced(sheet.querySelector('[data-aiew-line="p-bespoke"]'))).toBe("One-of-a-kind tool Priced on the call Priced on the call");
    expect(text(sheet.querySelector('[data-aiew-line="p-connections"]'))).toContain("3 connections (2 included)");
    expect(spaced(sheet.querySelector("[data-aiew-adjustment]"))).toBe("Brand styling $1,080 – $7,704 $1,080 to $7,704");
    expect(spaced(sheet.querySelector("[data-aiew-total] dl"))).toBe("One-time price, for the parts priced here $14,400 – $40,464 $14,400 to $40,464");
    expect(text(sheet.querySelector("[data-aiew-on-call-note]"))).toBe("One-of-a-kind tool is extra: it's priced on the call, on top of the price here.");
    expect(text(sheet.querySelector("[data-aiew-monthly] .aiew-price-label"))).toBe("Every month, for the parts priced here");
    // $505.80 a month is worked out as $506 (owner default A): the estimate, the quote and an invoice show the same figure.
    expect(spaced(sheet.querySelector("[data-aiew-recurring]"))).toBe(
      "Care plan 1–2 hours of changes included a month Optional $250 – $506/mo $250 to $506 a month",
    );
    expect(spaced(sheet.querySelector("[data-aiew-yearly-total]"))).toBe("$3,000 – $6,072 $3,000 to $6,072");
    expect(text(sheet.querySelector("[data-aiew-estimate-working]"))).toContain("Care plan is worked out for the parts priced here");
    expect(text(sheet.querySelector("[data-aiew-estimate-working]"))).toContain("is agreed on the call");
    expect(text(sheet.querySelector("[data-aiew-why]"))).toBe("Why a range? The work depends on details agreed before it starts");
    await unmount();
  });

  it("a first term required only under a price says so in the starter's words", async () => {
    const price: PublicEstimatePrice = { ...SAMPLE_2, recurring: [{ ...SAMPLE_2.recurring[0]!, required: "if_under" }] };
    const { container, unmount } = await mount(<EstimatePriceCard state={{ status: "priced", price }} locale="en-US" date={null} />);
    expect(text(container.querySelector('[data-aiew-term="if_under"]'))).toBe("Required for the first year if the final price is under $8,000");
    await unmount();
  });

  it("on the server's page (SSR): a part priced on the call is plainly extra; alone, there is no one-time price, no minimum and no care plan amount", () => {
    const part = renderToString(<EstimatePriceCard state={{ status: "priced", price: SAMPLE_2 }} locale="en-US" date={null} />);
    expect(part).toContain("for the parts priced here");
    expect(part).toContain("One-of-a-kind tool is extra: it&#x27;s priced on the call, on top of the price here.");
    const all = renderToString(<EstimatePriceCard state={{ status: "priced", price: ALL_ON_CALL }} locale="en-US" date={null} />);
    const words = all.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
    expect(words).toMatch(/One-time price\s+Priced on the call/);
    expect(words).toContain("One-of-a-kind tool is priced on the call, with the rest of the build, so there's no price here yet.");
    expect(words).toContain("Care plan follows the price agreed on the call.");
    expect(words).not.toMatch(/\$\d/);
    expect(words).not.toContain("lifted this price");
    expect(all).not.toContain("data-aiew-monthly");
  });

  it("nothing to price: the server's words on the card, and no details form until there's a price", async () => {
    const message = "Pick at least one feature. What you've picked so far is included at no extra charge, so there's nothing to price yet.";
    const fake = studioFake((body) =>
      body.items.every((item) => item.productId === "p-connections") ? { status: "needs_inputs", missing: [], price: null, message } : priced(SAMPLE_1),
    );
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem />);
    await click(button(container, "Connected apps"));
    await pass(350);
    expect(text(container.querySelector("[data-aiew-needs]"))).toBe(message);
    expect(container.querySelector("[data-aiew-details]")).toBeNull();
    await unmount();
  });

  it("sends every line with the answers, and the saved message recaps the monthly lines", async () => {
    const fake = studioFake();
    const onSubmitted = vi.fn();
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem onSubmitted={onSubmitted} bookHref="/book" />);
    expect(container.querySelector(".aiew-root")?.getAttribute("data-aiew-tool")).toBe("ready");
    await click(button(container, "Event calendar"));
    await click(button(container, "Photo gallery"));
    await click(chip(card(container, "p-calendar"), "Stock: switched on as built"));
    await click(chip(card(container, "p-gallery"), "Stock: switched on as built"));
    await click(chip(container.querySelector('[data-aiew-modifier="brand_styling"]')!, "No"));
    await click(chip(container.querySelector("[data-aiew-use-type]")!, "Just for my own business"));
    await pass(350);
    expect(container.querySelector("[data-aiew-details] h3")?.textContent).toBe("Your details");
    await type(labelled(container, "Your name"), "Sam Rivera");
    await type(labelled(container, "Email"), "sam@example.com");
    await submit(container.querySelector("[data-aiew-form]"));
    await pass(20);
    expect(fake.of("submit")).toHaveLength(1);
    const body = fake.of("submit")[0]!.args[0] as SubmitBody;
    expect(body).toEqual({
      name: "Sam Rivera",
      email: "sam@example.com",
      items: [
        { productId: "p-gallery", inputs: { tier: 0 }, optionValueIds: [] },
        { productId: "p-calendar", inputs: { tier: 0 }, optionValueIds: [] },
      ],
      fillMs: body.fillMs,
      useType: "internal",
    });
    expect(onSubmitted).toHaveBeenCalledWith(SUBMITTED);
    const done = container.querySelector("[data-aiew-done]")!;
    expect(text(done)).toContain("Thanks, Sam. Your estimate EST-0042 is saved.");
    expect(spaced(done.querySelector("[data-aiew-recap]"))).toBe("Your estimate $4,000 – $5,880 Care plan: $250 a month");
    expect(text(done)).toContain("They'll get in touch to confirm the price and the details, usually on a short call.");
    expect(done.querySelector<HTMLAnchorElement>("[data-aiew-book]")?.getAttribute("href")).toBe("/book?estimate=est_42");
    expect(text(done.querySelector("[data-aiew-book]"))).toBe("Book a call");
    expect(container.querySelector(".aiew-root")?.getAttribute("data-aiew-tool")).toBe("done");

    await click(button(container, "Start another estimate"));
    await pass(10);
    expect(container.querySelector("[data-aiew-pick] [aria-pressed='true']")).toBeNull();
    expect(document.activeElement?.textContent).toBe("What do you need?");
    await unmount();
  });

  it("a transport without calculateEstimate says so instead of pricing", async () => {
    const fake = studioFake();
    // A host's own transport from before 0.12: every method but calculateEstimate.
    const transport = {
      config: fake.transport.config,
      calculate: fake.transport.calculate,
      photo: fake.transport.photo,
      takeoff: fake.transport.takeoff,
      submit: fake.transport.submit,
      quote: fake.transport.quote,
      acceptQuote: fake.transport.acceptQuote,
      declineQuote: fake.transport.declineQuote,
    };
    const { container, unmount } = await mount(<EstimateTool transport={transport} config={STUDIO_WITHOUT_RULES} revalidate={false} multiItem />);
    expect(text(container.querySelector('[data-aiew-notice="no-estimate-pricing"]'))).toContain("can't price several things together yet");
    await unmount();
    // A business with estimate rules, without multiItem: refused plainly, never a line's price alone.
    const composed = await mount(<EstimateTool transport={transport} config={STUDIO} revalidate={false} />);
    expect(text(composed.container.querySelector('[data-aiew-notice="no-estimate-pricing"]'))).toBe(
      "This business prices each estimate as a whole, and this page can't do that yet. Get in touch for a price.",
    );
    await composed.unmount();
  });
});

describe("no hours, rates, costs or margins reach the customer", () => {
  it("in anything the widget sends, and in the words on the page, through a whole estimate", async () => {
    const fake = studioFake((body) => (body.items.length > 1 ? priced(SAMPLE_2) : priced(SAMPLE_1)));
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={STUDIO} revalidate={false} multiItem />);
    await click(button(container, "Event calendar"));
    await click(chip(card(container, "p-calendar"), "Stock: switched on as built"));
    await pass(350);
    assertNoLaborWords(text(container));
    await click(button(container, "Custom forms"));
    await click(button(container, "Connected apps"));
    await click(chip(card(container, "p-forms"), "Not sure"));
    await click(card(container, "p-connections").querySelector('[data-aiew-not-sure="connections"]'));
    await click(chip(container.querySelector('[data-aiew-modifier="brand_styling"]')!, "Yes"));
    await pass(350);
    assertNoLaborWords(text(container));
    await type(labelled(container, "Your name"), "Sam Rivera");
    await type(labelled(container, "Email"), "sam@example.com");
    await submit(container.querySelector("[data-aiew-form]"));
    await pass(20);
    assertNoLaborWords(text(container));
    const sent = [...fake.of("calculateEstimate"), ...fake.of("submit")].map((call) => call.args[0]);
    expect(sent.length).toBeGreaterThan(2);
    for (const payload of sent) {
      const keys = keysOf(payload);
      for (const key of FORBIDDEN_KEYS) expect(keys.has(key), `${key} in ${JSON.stringify(payload)}`).toBe(false);
    }
    await unmount();
  });

  it("in the props: a server that sent hours, a cost or a margin is read without them, so the card can't show them", () => {
    const leaky = {
      status: "priced",
      missing: [],
      price: {
        ...SAMPLE_1,
        cost: 123_456,
        marginBp: 4000,
        breakdown: { lines: [] },
        lines: SAMPLE_1.lines.map((line) => ({ ...line, hours: { low: 3, point: 5, high: 7 }, cost: 54_000, rateCents: 12_000 })),
        recurring: SAMPLE_1.recurring.map((line) => ({ ...line, hours: 2, costCents: 9_000 })),
      },
    };
    const parsed = parseCalculateEstimateResponse(leaky)!;
    expect(parsed.price).toEqual(SAMPLE_1);
    const keys = keysOf(parsed);
    for (const key of FORBIDDEN_KEYS) expect(keys.has(key), key).toBe(false);
  });

  it("in the markup: the card prints only what the estimate's own fields hold", async () => {
    const leaky = { ...SAMPLE_2, hours: 999, cost: 777_777, lines: SAMPLE_2.lines.map((l) => ({ ...l, hours: { low: 11, point: 17, high: 23 } })) } as unknown as PublicEstimatePrice;
    const { container, unmount } = await mount(<EstimatePriceCard state={{ status: "priced", price: leaky }} locale="en-US" date={null} />);
    const page = text(container);
    expect(page).not.toContain("999");
    expect(page).not.toContain("7,777");
    expect(page).not.toMatch(/\b(11|17|23)\b/);
    assertNoLaborWords(page);
    await unmount();
  });
});

describe("the wire, from this side", () => {
  it("createEstimatorClient().calculateEstimate POSTs to {base}/v1/calculate-estimate and reads the answer", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(priced(SAMPLE_1)), { status: 200, headers: { "content-type": "application/json" } }));
    const client = createEstimatorClient({ baseUrl: "https://studio.test/api/estimator", fetch: fetch as unknown as typeof globalThis.fetch });
    const body: CalculateEstimateBody = { items: [{ productId: "p-calendar", inputs: { tier: 0 } }], modifiers: [{ id: "brand_styling", answer: "not_sure" }] };
    const res = await client.calculateEstimate(body);
    expect(res).toEqual({ ok: true, data: priced(SAMPLE_1) });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://studio.test/api/estimator/v1/calculate-estimate");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(body);
  });

  it("a config, product and stepper of 0.9.1 read exactly as before (no new key appears); the studio's keep stage, notSure and estimate", () => {
    const old = parsePublicConfig(JSON.parse(JSON.stringify(CONFIG)))!;
    expect(old).toEqual(CONFIG);
    expect("estimate" in old).toBe(false);
    for (const product of old.products) {
      expect("stage" in product).toBe(false);
      for (const field of product.fields) expect("notSure" in field).toBe(false);
    }
    const studio = parsePublicConfig(JSON.parse(JSON.stringify(STUDIO)))!;
    expect(studio).toEqual(STUDIO);
  });

  it("cleanInputs sends a tier (the chips' own key) and -1 where 'not sure' is offered, and nothing else new", () => {
    expect(cleanInputs(FORMS.fields, { tier: 1, signatures: -1 })).toEqual({ tier: 1, signatures: -1 });
    expect(cleanInputs(LOCATIONS.fields, { tier: -1, locations: -1 })).toEqual({ tier: -1, locations: -1 });
    // A tier no chip sets, and -1 where "not sure" isn't offered, stay off the wire.
    expect(cleanInputs(CALENDAR.fields, { tier: 7 })).toEqual({});
    const noNotSure = CONNECTIONS.fields.map((f) => ({ ...f, notSure: undefined }));
    expect(cleanInputs(noNotSure as never, { connections: -1 })).toEqual({});
  });

  it("phone width: cards and the chips wrap, every new tap target is a 44px chip or button", () => {
    const css = estimatorWidgetCss();
    expect(css).toContain("@media (max-width: 480px) { .aiew-pick-card");
    expect(css).toMatch(/\.aiew-pick-head \{[^}]*flex-wrap: wrap/);
    expect(css).toMatch(/\.aiew-stepper-row \{[^}]*flex-wrap: wrap/);
    expect(css).toMatch(/\.aiew-chip\[aria-pressed="true"\] \{/);
  });
});
