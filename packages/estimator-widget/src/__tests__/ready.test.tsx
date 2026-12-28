// @vitest-environment happy-dom
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { calculateBodyFor, defaultOptionValueIds } from "../answers.js";
import { EstimateFlow, EstimateTool } from "../EstimateTool.js";
import { EstimatorButton, EstimatorModal, EstimatorProvider } from "../widget.js";
import type { CalculateBody, CalculateResponse, PublicConfig, PublicPrice } from "../types.js";
import { button, CONFIG, click, fail, fakePublic, labelled, mount, ok, pass, PAD, PRICE_ASSUMED, PRICE_MEASURED, RAMP, settle, text, type } from "./fakes.js";

/**
 * READY FROM THE FIRST BYTE (0.9). A page that already has the business's
 * config (`publicConfigFor` in a server component, `publicConfigFromCatalog`
 * at build time) hands it in: the server render holds the first question,
 * not "Loading the estimator…"; a sample job can be answered and priced from
 * the start; the title can be the page's <h1>. The studio did all of this
 * from outside the widget (typing into its inputs through the native value
 * setter, wrapping the transport, overlaying a price card and reading the
 * price off the DOM); these props are the widget doing it itself.
 */

afterEach(() => {
  document.body.innerHTML = "";
});

const never = () => new Promise<never>(() => {});
const html = (node: ReactElement) => renderToString(node);
const RAMP_ONLY: PublicConfig = { ...CONFIG, products: [RAMP] };
const priced = (price: PublicPrice): CalculateResponse => ({ status: "priced", missing: [], price, result: null });
const SAMPLE = { productId: RAMP.id, inputs: { steps: 3 } };

/** The heading tags of some markup, in order: ["h1", "h2", …]. */
const headings = (markup: string) => [...markup.matchAll(/<(h[1-6])[\s>]/g)].map((m) => m[1]);

describe("server render with `config`", () => {
  it("holds the first question, never the loading card", () => {
    const pub = fakePublic({ config: never }).transport;
    const out = html(<EstimateTool transport={pub} config={RAMP_ONLY} />);
    expect(out).toContain("How many steps go up to the door?");
    expect(out).not.toContain("Loading the estimator…");
    expect(out).not.toContain('data-aiew-skeleton=""');
    expect(out).toContain('data-aiew-tool="ready"');
    // The option's default is chosen in the first HTML too.
    expect(out).toMatch(/aria-checked="true"[^>]*data-value="v-std"/);
  });

  it("puts an initialAnswers value in its input, and an initialPrice on the card", () => {
    const pub = fakePublic({ config: never }).transport;
    const out = html(<EstimateTool transport={pub} config={RAMP_ONLY} initialAnswers={SAMPLE} initialPrice={priced(PRICE_ASSUMED)} />);
    expect(out).toMatch(/<input[^>]*value="3"/);
    expect(out).toContain('data-aiew-price="priced"');
    expect(out).toContain("That&#x27;s about a 21–24 ft ramp.");
  });

  it("headingLevel={1}: the title is the h1 and every section an h2", () => {
    const pub = fakePublic({ config: never }).transport;
    const out = html(<EstimateTool transport={pub} config={CONFIG} productId={RAMP.id} headingLevel={1} />);
    const tags = headings(out);
    expect(tags[0]).toBe("h1");
    expect(tags.filter((t) => t === "h1")).toHaveLength(1);
    expect(tags.slice(1).every((t) => t === "h2")).toBe(true);
    expect(tags.length).toBeGreaterThan(2);
  });

  it("the default is still an h2 title over h3 sections", () => {
    const pub = fakePublic({ config: never }).transport;
    const tags = headings(html(<EstimateTool transport={pub} config={CONFIG} productId={RAMP.id} />));
    expect(tags[0]).toBe("h2");
    expect(tags.slice(1).every((t) => t === "h3")).toBe(true);
  });

  it("with a heading level and no config (a build with no database), the title is there while it loads", () => {
    const pub = fakePublic({ config: never }).transport;
    const out = html(<EstimateTool transport={pub} headingLevel={1} title="Get a price for your ramp" />);
    expect(out).toContain("Loading the estimator…");
    expect(out).toMatch(/<h1[^>]*>Get a price for your ramp<\/h1>/);
    // Without one, as before: the loading card alone.
    expect(headings(html(<EstimateTool transport={pub} />))).toEqual([]);
  });
});

describe("calculateBodyFor: the request the flow sends", () => {
  it("is exactly what the flow asks for the same answers", async () => {
    const fake = fakePublic({ config: () => ok(RAMP_ONLY), calculate: () => ok(priced(PRICE_ASSUMED)) });
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} />);
    await type(labelled(container, "How many steps go up to the door?"), "3");
    await pass(350);
    const sent = fake.of("calculate")[0]!.args[0] as CalculateBody;
    expect(sent).toEqual(calculateBodyFor(RAMP, { inputs: { steps: 3 } }));
    expect(calculateBodyFor(RAMP, { inputs: { steps: 3, nonsense: 9, stepHeightIn: 99 } })).toEqual({ productId: RAMP.id, inputs: { steps: 3 }, optionValueIds: ["v-std"] });
    expect(calculateBodyFor(PAD, { inputs: { width: 4, length: 5 }, quantity: 9 })).toEqual({ productId: PAD.id, inputs: { width: 4, length: 5 }, quantity: 5, optionValueIds: [] });
    expect(calculateBodyFor(RAMP, { inputs: {}, optionValueIds: ["v-hd", "unknown"] }).optionValueIds).toEqual(["v-hd"]);
    expect(defaultOptionValueIds(RAMP)).toEqual(["v-std"]);
    await unmount();
  });
});

describe("<EstimateTool> ready from the start", () => {
  it("a matching initialPrice answers the first request (no calculate call); a change is priced live", async () => {
    const fake = fakePublic({ config: () => ok(RAMP_ONLY), calculate: () => ok(priced(PRICE_MEASURED)) });
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={RAMP_ONLY} initialAnswers={SAMPLE} initialPrice={priced(PRICE_ASSUMED)} />);
    await pass(350);
    expect(fake.of("calculate")).toHaveLength(0);
    expect(text(container)).toContain("That's about a 21–24 ft ramp.");
    expect((labelled(container, "How many steps go up to the door?") as HTMLInputElement).value).toBe("3");
    // The details form is there, as after any price.
    expect(container.querySelector("[data-aiew-details]")).not.toBeNull();
    await type(labelled(container, "Height of one step (optional)"), "7.5");
    await pass(350);
    expect(fake.of("calculate")).toHaveLength(1);
    expect(fake.of("calculate")[0]!.args[0]).toEqual({ productId: RAMP.id, inputs: { steps: 3, stepHeightIn: 7.5 }, optionValueIds: ["v-std"] });
    expect(text(container)).toContain("That's about a 23-ft ramp.");
    await unmount();
  });

  it("an initialPrice for other answers than the flow opens with is not used", async () => {
    const fake = fakePublic({ config: () => ok(RAMP_ONLY), calculate: () => ok(priced(PRICE_MEASURED)) });
    const { unmount } = await mount(
      <EstimateTool transport={fake.transport} config={RAMP_ONLY} initialAnswers={{ productId: "p-pad", inputs: { width: 4, length: 4 } }} initialPrice={priced(PRICE_ASSUMED)} />,
    );
    await pass(350);
    // The answers are for a product the flow doesn't open on: no answers, nothing priced, no request.
    expect(fake.of("calculate")).toHaveLength(0);
    await unmount();
  });

  it("onPriceChange is told the card's price: on mount, on every new price, and null when the answers are cleared", async () => {
    const seen: Array<string | null> = [];
    const fake = fakePublic({ config: () => ok(RAMP_ONLY), calculate: () => ok(priced(PRICE_MEASURED)) });
    const { container, unmount } = await mount(
      <EstimateTool
        transport={fake.transport}
        config={RAMP_ONLY}
        initialAnswers={SAMPLE}
        initialPrice={priced(PRICE_ASSUMED)}
        onPriceChange={(price) => seen.push(price ? price.resultPhrase : null)}
      />,
    );
    expect(seen).toEqual(["That's about a 21–24 ft ramp."]);
    await type(labelled(container, "Height of one step (optional)"), "7.5");
    await pass(350);
    expect(seen).toEqual(["That's about a 21–24 ft ramp.", "That's about a 23-ft ramp."]);
    await type(labelled(container, "Height of one step (optional)"), "");
    await type(labelled(container, "How many steps go up to the door?"), "");
    await pass(350);
    expect(seen.at(-1)).toBeNull();
    await unmount();
  });

  it("the background re-check changes nothing for a newer config or a network failure", async () => {
    for (const answer of [ok({ ...RAMP_ONLY, businessName: "Renamed" }), fail("network")]) {
      const fake = fakePublic({ config: () => answer });
      const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={RAMP_ONLY} />);
      await settle();
      expect(fake.of("config")).toHaveLength(1);
      expect(container.querySelector("[data-aiew-tool]")!.getAttribute("data-aiew-tool")).toBe("ready");
      expect(labelled(container, "How many steps go up to the door?")).not.toBeNull();
      await unmount();
    }
  });

  it("the background re-check switches to the server's sentence when estimates are closed", async () => {
    const fake = fakePublic({ config: () => fail("estimates_closed", "Summit Ramps isn't taking requests online right now. Call (801) 555-0143.") });
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={RAMP_ONLY} />);
    await settle();
    expect(text(container)).toContain("Summit Ramps isn't taking requests online right now.");
    expect(labelled(container, "How many steps go up to the door?")).toBeNull();
    await unmount();
    // And a config that turned its instant estimates off since the page was built.
    const off = fakePublic({ config: () => ok({ ...RAMP_ONLY, instantEstimatesEnabled: false, products: [] }) });
    const again = await mount(<EstimateTool transport={off.transport} config={RAMP_ONLY} />);
    await settle();
    expect(text(again.container)).toContain("Instant estimates aren't available right now.");
    await again.unmount();
  });

  it("revalidate={false} never asks; revalidate='idle' asks once the browser is idle", async () => {
    const quiet = fakePublic({ config: () => ok(RAMP_ONLY) });
    const a = await mount(<EstimateTool transport={quiet.transport} config={RAMP_ONLY} revalidate={false} />);
    await pass(300);
    expect(quiet.of("config")).toHaveLength(0);
    await a.unmount();
    const idle = fakePublic({ config: () => ok(RAMP_ONLY) });
    const b = await mount(<EstimateTool transport={idle.transport} config={RAMP_ONLY} revalidate="idle" />);
    await pass(400);
    expect(idle.of("config")).toHaveLength(1);
    await b.unmount();
  });

  it("<EstimateFlow config={…}> on its own, inside a host's root, keeps its own state", async () => {
    const fake = fakePublic({ config: () => ok(RAMP_ONLY) });
    const { container, unmount } = await mount(
      <div className="aiew-root">
        <EstimateFlow transport={fake.transport} config={RAMP_ONLY} showHeader initialAnswers={SAMPLE} initialPrice={priced(PRICE_ASSUMED)} />
      </div>,
    );
    expect((labelled(container, "How many steps go up to the door?") as HTMLInputElement).value).toBe("3");
    expect(text(container)).toContain("That's about a 21–24 ft ramp.");
    expect(fake.of("config")).toHaveLength(1);
    await unmount();
  });

  it("Start another estimate opens empty: the initial answers were for the first job only", async () => {
    const fake = fakePublic({
      config: () => ok({ ...RAMP_ONLY, minFillMs: 0 }),
      submit: () => ok({ estimateId: "e1", estimateNumber: "EST-1", range: { low: 1, high: 2, single: false }, currency: "USD", emailed: false, id: "e1", subtotal: 1, taxAmount: 0, total: 1 }),
    });
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} config={{ ...RAMP_ONLY, minFillMs: 0 }} initialAnswers={SAMPLE} initialPrice={priced(PRICE_ASSUMED)} />);
    await type(labelled(container, "Your name"), "Pat Lee");
    await type(labelled(container, "Email"), "pat@example.com");
    await click(button(container, "Send me this estimate"));
    await settle();
    await click(button(container, "Start another estimate"));
    expect((labelled(container, "How many steps go up to the door?") as HTMLInputElement).value).toBe("");
    await unmount();
  });
});

describe("the modal provider, ready", () => {
  it("opens on the first question with `publicConfig`, the answers in, and its title at the level asked", async () => {
    const fake = fakePublic({ config: never, calculate: () => ok(priced(PRICE_MEASURED)) });
    const { container, unmount } = await mount(
      <EstimatorProvider config={{ baseUrl: "/api/estimator" }} transport={fake.transport} publicConfig={RAMP_ONLY} initialAnswers={SAMPLE} initialPrice={priced(PRICE_ASSUMED)} headingLevel={1}>
        <EstimatorButton />
        <EstimatorModal />
      </EstimatorProvider>,
    );
    await click(container.querySelector(".aiew-fab"));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("[data-aiew-skeleton]")).toBeNull();
    expect((labelled(document.body, "How many steps go up to the door?") as HTMLInputElement).value).toBe("3");
    expect(text(dialog)).toContain("That's about a 21–24 ft ramp.");
    expect(dialog.querySelector("h1.aiew-dialog-title")).not.toBeNull();
    expect([...dialog.querySelectorAll("h2")].length).toBeGreaterThan(0);
    await pass(350);
    expect(fake.of("calculate")).toHaveLength(0);
    await unmount();
  });
});
