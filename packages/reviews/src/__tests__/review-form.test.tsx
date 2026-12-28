// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { click, mount, submit, text, type } from "./dom.js";
import { ReviewForm, reviewFormCss, type ReviewFormResult } from "../review-form.js";

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const COPY = {
  heading: "Leave a review",
  confirmation: "Thanks — it's in for review.",
};

function jsonResponse(body: ReviewFormResult, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(impl));
}

async function fillValid(container: HTMLElement) {
  const stars = Array.from(container.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
  await click(stars[4]); // 5th star
  await type(container.querySelector("textarea"), "Would buy again, no question.");
  await type(container.querySelector('input[name="reviewerName"]'), "Jane Doe");
}

describe("<ReviewForm>", () => {
  it("the rating is an accessible radio group: a fieldset/legend around five grouped, individually-named radios", async () => {
    stubFetch(async () => jsonResponse({ ok: true }));
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews" copy={COPY} />);
    const fieldset = container.querySelector("fieldset");
    expect(fieldset).not.toBeNull();
    expect(fieldset?.querySelector("legend")).not.toBeNull();
    const stars = Array.from(container.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    expect(stars).toHaveLength(5);
    expect(new Set(stars.map((star) => star.name)).size).toBe(1); // all grouped under one name
    // The accessible name comes from the screen-reader-only text, not the decorative (aria-hidden) glyph.
    expect(stars.map((star) => text(star.closest("label")?.querySelector(".airf-sr")))).toEqual(["1 star", "2 stars", "3 stars", "4 stars", "5 stars"]);
    stars.forEach((star) => expect(star.checked).toBe(false));
  });

  it("the honeypot is visually hidden AND out of the tab order", async () => {
    stubFetch(async () => jsonResponse({ ok: true }));
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews" copy={COPY} />);
    const honeypot = container.querySelector('input[name="website"]') as HTMLInputElement | null;
    expect(honeypot).not.toBeNull();
    expect(honeypot?.tabIndex).toBe(-1);
    expect(honeypot?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it("no rating chosen shows a field error tied by aria-describedby and moves focus to the first star", async () => {
    const action = vi.fn();
    stubFetch(action);
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews" copy={COPY} />);
    await type(container.querySelector("textarea"), "Would buy again.");
    await type(container.querySelector('input[name="reviewerName"]'), "Jane Doe");
    await submit(container.querySelector("form"));

    expect(action).not.toHaveBeenCalled();
    const stars = container.querySelector(".airf-stars");
    const errorId = stars?.getAttribute("aria-describedby");
    expect(errorId).not.toBeNull();
    expect(text(container.querySelector(`#${errorId}`))).toMatch(/rating/i);
    expect(document.activeElement).toBe(container.querySelectorAll('input[type="radio"]')[0]);
  });

  it("an empty review shows a field error tied to the textarea and moves focus there", async () => {
    const action = vi.fn();
    stubFetch(action);
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews" copy={COPY} />);
    const stars = Array.from(container.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    await click(stars[2]);
    await type(container.querySelector('input[name="reviewerName"]'), "Jane Doe");
    await submit(container.querySelector("form"));

    expect(action).not.toHaveBeenCalled();
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.getAttribute("aria-invalid")).toBe("true");
    const errorId = textarea.getAttribute("aria-describedby");
    expect(text(container.querySelector(`#${errorId}`))).toMatch(/write/i);
    expect(document.activeElement).toBe(textarea);
  });

  it("an empty name shows a field error tied to the name field and moves focus there", async () => {
    const action = vi.fn();
    stubFetch(action);
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews" copy={COPY} />);
    const stars = Array.from(container.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    await click(stars[2]);
    await type(container.querySelector("textarea"), "Would buy again.");
    await submit(container.querySelector("form"));

    expect(action).not.toHaveBeenCalled();
    const name = container.querySelector('input[name="reviewerName"]') as HTMLInputElement;
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(name);
  });

  it("a successful submission posts the right body, replaces the form with the confirmation, and moves focus there", async () => {
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ ok: true }));
    stubFetch(fetchSpy);
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews/" copy={COPY} orderId="order-123" />);
    await fillValid(container);
    await submit(container.querySelector("form"));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("/api/reviews/v1/submit");
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      rating: 5,
      body: "Would buy again, no question.",
      reviewerName: "Jane Doe",
      orderId: "order-123",
      website: "",
    });
    expect(container.querySelector("form")).toBeNull();
    const status = container.querySelector('[role="status"]');
    expect(text(status)).toBe(COPY.confirmation);
    expect(document.activeElement).toBe(status);
  });

  it("a server refusal that isn't about one field (rate limited) shows a banner and leaves the form up", async () => {
    stubFetch(async () => jsonResponse({ ok: false, code: "rate_limited", error: "Slow down." }, 429));
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews" copy={COPY} />);
    await fillValid(container);
    await submit(container.querySelector("form"));

    expect(container.querySelector("form")).not.toBeNull();
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.getAttribute("aria-invalid")).toBeNull();
    expect(text(container.querySelector('[role="status"]'))).toBe("Slow down.");
  });

  it("never opens a browser dialog", async () => {
    window.alert ??= () => undefined;
    window.confirm ??= () => true;
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    const confirmSpy = vi.spyOn(window, "confirm").mockImplementation(() => true);
    stubFetch(async () => jsonResponse({ ok: true }));
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews" copy={COPY} />);
    await fillValid(container);
    await submit(container.querySelector("form"));
    await click(container.querySelector('[role="status"]'));

    expect(alertSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
    confirmSpy.mockRestore();
  });

  it("a network failure shows a generic banner instead of throwing", async () => {
    stubFetch(async () => {
      throw new Error("network down");
    });
    const { container } = await mount(<ReviewForm baseUrl="/api/reviews" copy={COPY} />);
    await fillValid(container);
    await submit(container.querySelector("form"));
    expect(text(container.querySelector('[role="status"]'))).toMatch(/couldn't send/i);
  });
});

describe("reviewFormCss", () => {
  it("gives every interactive control at least a 44px target", () => {
    const css = reviewFormCss();
    expect(css).toMatch(/--airf-control-h:\s*44px/);
    const refs = css.match(/(?:min-height|min-width):\s*var\(--airf-control-h\)/g) ?? [];
    // the star label (width + height), the text/textarea inputs, and the button
    expect(refs.length).toBeGreaterThanOrEqual(4);
  });
});
