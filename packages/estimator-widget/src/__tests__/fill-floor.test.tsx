// @vitest-environment happy-dom
/**
 * The fill-time floor is met by the CLOCK, not by one timer.
 *
 * A customer faster than the server's floor waits it out ("Sending…"). That
 * wait was a single `setTimeout(floor - elapsed)`, and a timer can fire a
 * millisecond early by `Date.now()`: CI caught `fillMs` 399 against a floor of
 * 400 (2026-12-08), which the server refuses as spam. Here the clock is the
 * test's and every wait comes back a millisecond early, so a single wait sends
 * 399 every time instead of once in a while.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { EstimateTool } from "../EstimateTool.js";
import type { CalculateResponse, PublicConfig, SubmitBody, SubmitResponse } from "../types.js";
import { CONFIG, PRICE_ASSUMED, RAMP, fakePublic, labelled, mount, ok, pass, submit, type } from "./fakes.js";

const clock = vi.hoisted(() => ({ now: 1_000_000 }));

vi.mock("../transport.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../transport.js")>();
  // Early by a millisecond, but never before the clock has moved at all.
  return { ...original, wait: async (ms: number) => void (clock.now += Math.max(1, ms - 1)) };
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const PRICED: CalculateResponse = { status: "priced", missing: [], price: PRICE_ASSUMED, result: null };
const SUBMITTED: SubmitResponse = {
  estimateId: "est_1",
  estimateNumber: "EST-0001",
  range: { low: 860_265, high: 1_045_807, single: false },
  currency: "USD",
  emailed: true,
  id: "est_1",
  subtotal: 997_836,
  taxAmount: 72_343,
  total: 1_070_179,
};

describe("<EstimateTool>: the fill-time floor", () => {
  it("sends a fillMs the server accepts when the wait comes back a millisecond early", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => clock.now);
    const config: PublicConfig = { ...CONFIG, products: [RAMP], minFillMs: 400 };
    const fake = fakePublic({ config: () => ok(config), calculate: () => ok(PRICED), submit: () => ok(SUBMITTED) });
    const { container, unmount } = await mount(<EstimateTool transport={fake.transport} />);
    await type(labelled(container, "How many steps go up to the door?"), "3");
    await pass(350);
    await type(labelled(container, "Your name"), "Pat Lee");
    await type(labelled(container, "Email"), "pat@example.com");
    await type(labelled(container, "Address of the job"), "12 Elm St");
    await submit(container.querySelector("form[data-aiew-form]"));
    expect(fake.of("submit")).toHaveLength(1);
    const body = fake.of("submit")[0]!.args[0] as SubmitBody;
    expect(body.fillMs).toBeGreaterThanOrEqual(400);
    await unmount();
  });
});
