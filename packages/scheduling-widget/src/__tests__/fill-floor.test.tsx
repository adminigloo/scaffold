// @vitest-environment happy-dom
/**
 * The fill-time floor is met by the CLOCK, not by one timer.
 *
 * A customer faster than the server's floor waits it out ("Sending…"). That
 * wait was a single `setTimeout(floor - elapsed)`, and a timer can fire a
 * millisecond early by `Date.now()`: CI caught `fillMs` 399 against a floor of
 * 400 (2026-12-04), which the server refuses as spam. Here the clock is the
 * test's and every wait comes back a millisecond early, so a single wait sends
 * 399 every time instead of once in a while. (estimator-widget 0.10.1 had the
 * same wait, and the same test.)
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { VisitRequestBody, VisitRequestResponse } from "../types.js";
import { VisitPicker } from "../VisitPicker.js";
import { click, CONFIG, fakePublic, labelled, mount, ok, publicVisit, settle, slotsResponse, submit, type } from "./fakes.js";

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

const RESPONSE: VisitRequestResponse = {
  visit: publicVisit(),
  manageToken: "tok_abc",
  manageUrl: "https://acme.test/visit/tok_abc",
  repeated: false,
};

describe("<VisitPicker>: the fill-time floor", () => {
  it("sends a fillMs the server accepts when the wait comes back a millisecond early", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => clock.now);
    const fake = fakePublic({
      config: () => ok({ ...CONFIG, services: [CONFIG.services[0]!], minFillMs: 400 }),
      slots: () => ok(slotsResponse()),
      request: () => ok(RESPONSE),
    });
    const { container, unmount } = await mount(<VisitPicker transport={fake.transport} />);
    await click(container.querySelector('[data-slot="s-mon-0900"]'));
    await type(labelled(container, "Your name"), "Jane Doe");
    await type(labelled(container, "Email"), "jane@example.com");
    await type(labelled(container, "Address for the visit"), "123 Main St, Salt Lake City");
    await submit(container.querySelector("form[data-aisw-form]"));
    await settle();
    expect(fake.of("request")).toHaveLength(1);
    const body = fake.of("request")[0]!.args[0] as VisitRequestBody;
    expect(body.fillMs).toBeGreaterThanOrEqual(400);
    await unmount();
  });
});
