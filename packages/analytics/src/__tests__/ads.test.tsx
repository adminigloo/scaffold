// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The ad tags in a stand-in browser (script loading is off in
 * vitest.config.ts, so nothing ever reaches a platform): nothing without an
 * ID, the US rule and the opt-in rule, Global Privacy Control, a sale sent
 * once with its event ID even across a refresh, and the footer's choice.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Ads = typeof import("../ads.js");
let ads: Ads;
const roots: Array<{ root: Root; container: HTMLElement }> = [];

/** A fresh copy of the module, as a new page load gets; storage and cookies are kept unless cleared. */
async function freshPage(): Promise<Ads> {
  for (const { root, container } of roots.splice(0)) {
    await act(async () => root.unmount());
    container.remove();
  }
  const win = window as unknown as Record<string, unknown>;
  for (const name of ["fbq", "_fbq", "gtag", "dataLayer", "ttq", "TiktokAnalyticsObject", "pintrk"]) delete win[name];
  for (const script of document.querySelectorAll("script[data-adminigloo-ads]")) script.remove();
  vi.resetModules();
  ads = await import("../ads.js");
  return ads;
}

async function mount(element: ReactElement): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push({ root, container });
  await act(async () => {
    root.render(element);
  });
  await settle();
  return container;
}

/** Let the effects, the idle wait before the tags load, and the renders they cause run. */
async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function click(element: Element | null | undefined): Promise<void> {
  if (!element) throw new Error("click: no element");
  await act(async () => {
    (element as HTMLElement).click();
  });
  await settle();
}

function scripts(): string[] {
  return [...document.querySelectorAll<HTMLScriptElement>("script[data-adminigloo-ads]")].map((script) => script.src);
}

/** The calls queued on Meta's fbq before its script loads. */
function metaCalls(): unknown[][] {
  const fbq = (window as unknown as { fbq?: { queue: unknown[][] } }).fbq;
  return fbq ? fbq.queue.map((entry) => [...entry]) : [];
}

/** gtag's data layer, each entry an Arguments object turned into an array. */
function googleCalls(): unknown[][] {
  const layer = (window as unknown as { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? [];
  return layer.map((entry) => Array.from(entry));
}

function clearCookies(): void {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; Path=/`;
  }
}

beforeEach(async () => {
  clearCookies();
  window.localStorage.clear();
  Object.defineProperty(navigator, "globalPrivacyControl", { value: undefined, configurable: true });
  // happy-dom calls itself automated; a visitor's browser is not.
  Object.defineProperty(navigator, "webdriver", { value: false, configurable: true });
  await freshPage();
});

afterEach(async () => {
  for (const { root, container } of roots.splice(0)) {
    await act(async () => root.unmount());
    container.remove();
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("where the visitor is", () => {
  it("is opt-out only in the US, by country first and the time zone after", () => {
    expect(ads.adRuleFor({ country: "US" })).toBe("opt-out");
    expect(ads.adRuleFor({ country: "us" })).toBe("opt-out");
    expect(ads.adRuleFor({ country: "DE" })).toBe("opt-in");
    expect(ads.adRuleFor({ country: "DE", timeZone: "America/Denver" })).toBe("opt-in");
    expect(ads.adRuleFor({ timeZone: "America/Denver" })).toBe("opt-out");
    expect(ads.adRuleFor({ timeZone: "Pacific/Honolulu" })).toBe("opt-out");
    expect(ads.adRuleFor({ timeZone: "America/Toronto" })).toBe("opt-in");
    expect(ads.adRuleFor({ timeZone: "Europe/Berlin" })).toBe("opt-in");
    expect(ads.adRuleFor({ country: "", timeZone: null })).toBe("opt-in");
  });
});

describe("the choice cookie", () => {
  it("is kept for 400 days — Chrome's cap on any cookie, not the 365 a plain year would give", () => {
    expect(ads.CHOICE_MAX_AGE_S).toBe(400 * 24 * 60 * 60);
    expect(ads.CHOICE_MAX_AGE_S).toBeGreaterThan(365 * 24 * 60 * 60);
  });
});

describe("<AdTags>", () => {
  it("loads nothing until an ID is set, and ignores one that isn't an ID", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await mount(<ads.AdTags meta={undefined} google="" country="US" />);
    await mount(<ads.AdTags meta="not-an-id" country="US" />);
    expect(scripts()).toEqual([]);
    expect((window as unknown as { fbq?: unknown }).fbq).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("loads for a US visitor who hasn't said no, with a page view each", async () => {
    await mount(<ads.AdTags meta="1234567890" google="G-ABC123,AW-987654321" tiktok="C4ABCDEF12345678" pinterest="2612345678901" country="US" />);
    expect(scripts()).toEqual([
      "https://connect.facebook.net/en_US/fbevents.js",
      "https://www.googletagmanager.com/gtag/js?id=G-ABC123",
      "https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=C4ABCDEF12345678&lib=ttq",
      "https://s.pinimg.com/ct/core.js",
    ]);
    // Automatic setup off before init (Meta documents the boolean false): the
    // pixel sends no button clicks or page metadata of its own.
    expect(metaCalls()).toEqual([
      ["set", "autoConfig", false, "1234567890"],
      ["init", "1234567890"],
      ["track", "PageView"],
    ]);
    const google = googleCalls();
    expect(google).toContainEqual(["config", "G-ABC123"]);
    expect(google).toContainEqual(["config", "AW-987654321"]);
    expect(document.querySelector(".kads-bar")).toBeNull();
  });

  it("0.9.3: records an automatic allow (kit_ads_auto) the moment it loads for a US visitor with no explicit choice yet — never an explicit kit_ads cookie, which stays unset", async () => {
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    expect(document.cookie).toContain(`${ads.AD_AUTO_ALLOW_COOKIE}=1`);
    expect(document.cookie).not.toContain("kit_ads=");
  });

  it("writes no automatic-allow cookie outside the US (opt-in, never loaded) or once the visitor explicitly said no", async () => {
    await mount(<ads.AdTags meta="1234567890" country="DE" />);
    expect(document.cookie).not.toContain(ads.AD_AUTO_ALLOW_COOKIE);
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    expect(document.cookie).toContain(`${ads.AD_AUTO_ALLOW_COOKIE}=1`);
    ads.setAdChoice("denied");
    await settle();
    expect(document.cookie).not.toContain(ads.AD_AUTO_ALLOW_COOKIE);
  });

  it("loads nothing under automation: a test run is not a visitor", async () => {
    Object.defineProperty(navigator, "webdriver", { value: true, configurable: true });
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    expect(scripts()).toEqual([]);
  });

  it("loads nothing for a US visitor who said no, or whose browser sends Global Privacy Control", async () => {
    ads.setAdChoice("denied");
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    expect(scripts()).toEqual([]);

    clearCookies();
    await freshPage();
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    expect(scripts()).toEqual([]);
    expect(document.querySelector(".kads-bar")).toBeNull();
  });

  it("re-checks Global Privacy Control right when the deferred load fires, not only when it was scheduled", async () => {
    // Nothing here ever re-renders <AdTags> (GPC isn't React state), so the
    // only thing that can stop the tags is the check INSIDE the deferred
    // (idle/timeout) callback itself — the same gap a consumer app's ad pixels
    // had to fix: the config/consent answer can finish arriving
    // after the visitor has already opted out. Captured instead of timed, so
    // this test controls exactly when "the page has gone quiet" arrives —
    // real timers would race the very thing being tested.
    const win = window as unknown as Record<string, unknown>;
    const hadIdle = "requestIdleCallback" in win;
    const originalIdle = win.requestIdleCallback;
    const originalCancelIdle = win.cancelIdleCallback;
    let fireDeferred: (() => void) | null = null;
    win.requestIdleCallback = (cb: () => void) => {
      fireDeferred = cb;
      return 1;
    };
    win.cancelIdleCallback = () => {
      fireDeferred = null;
    };
    try {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push({ root, container });
      await act(async () => {
        root.render(<ads.AdTags meta="1234567890" country="US" />);
      });
      expect(scripts()).toEqual([]);
      expect(fireDeferred).not.toBeNull();
      // The visitor's browser starts sending GPC before the deferred load fires.
      Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
      await act(async () => {
        fireDeferred?.();
      });
      expect(scripts()).toEqual([]);
      expect((window as unknown as { fbq?: unknown }).fbq).toBeUndefined();
    } finally {
      if (hadIdle) {
        win.requestIdleCallback = originalIdle;
        win.cancelIdleCallback = originalCancelIdle;
      } else {
        delete win.requestIdleCallback;
        delete win.cancelIdleCallback;
      }
    }
  });

  it("asks first outside the US, and loads only after Allow", async () => {
    const page = await mount(<ads.AdTags meta="1234567890" country="DE" privacyHref="/privacy" />);
    expect(scripts()).toEqual([]);
    const bar = page.querySelector(".kads-bar");
    expect(bar?.textContent).toContain("Meta (Facebook and Instagram) learn which ads led you here");
    expect(bar?.querySelector("a")?.getAttribute("href")).toBe("/privacy");
    await click([...page.querySelectorAll("button")].find((button) => button.textContent === "Allow"));
    expect(document.cookie).toContain("kit_ads=granted");
    expect(scripts()).toEqual(["https://connect.facebook.net/en_US/fbevents.js"]);
    expect(page.querySelector(".kads-bar")).toBeNull();
  });

  it("the bar says visits are counted without cookies only when the site counts them (countsVisits)", async () => {
    const plain = await mount(<ads.AdTags meta="1234567890" country="DE" />);
    const bar = plain.querySelector(".kads-bar")?.textContent ?? "";
    expect(bar).toContain("learn which ads led you here or to a purchase, and may show you ads elsewhere.");
    expect(bar).not.toMatch(/counted|without cookies/);

    await freshPage();
    const counted = await mount(<ads.AdTags meta="1234567890" country="DE" countsVisits />);
    expect(counted.querySelector(".kads-bar")?.textContent).toContain("Visits are counted without cookies either way.");
  });

  it("shows no bar once the visitor said no, and none at all with banner={false}", async () => {
    const page = await mount(<ads.AdTags meta="1234567890" country="DE" />);
    await click([...page.querySelectorAll("button")].find((button) => button.textContent === "No thanks"));
    expect(document.cookie).toContain("kit_ads=denied");
    expect(page.querySelector(".kads-bar")).toBeNull();
    expect(scripts()).toEqual([]);

    clearCookies();
    await freshPage();
    const quiet = await mount(<ads.AdTags meta="1234567890" country="DE" banner={false} />);
    expect(quiet.querySelector(".kads-bar")).toBeNull();
  });
});

describe("conversions", () => {
  const purchase = (call: unknown[]) => call[0] === "track" && call[1] === "Purchase";

  it("sends a sale once, with its event ID, even from a page that renders before the tags start", async () => {
    // The layout renders the page, then <AdTags>: the page's effect runs first, before any tag has started.
    await mount(
      <>
        <main>
          <ads.AdConversion kind="purchase" value={60} currency="usd" eventId="TD-1001" />
        </main>
        <ads.AdTags meta="1234567890" google="G-ABC123" country="US" googleConversions={{ purchase: "AW-987654321/AbCdEf" }} />
      </>,
    );
    expect(metaCalls().filter(purchase)).toEqual([["track", "Purchase", { value: 60, currency: "USD" }, { eventID: "TD-1001" }]]);
    const google = googleCalls();
    expect(google).toContainEqual(["event", "purchase", { value: 60, currency: "USD", transaction_id: "TD-1001" }]);
    expect(google).toContainEqual(["event", "conversion", { send_to: "AW-987654321/AbCdEf", value: 60, currency: "USD", transaction_id: "TD-1001" }]);

    // A refresh: a new page, the same browser.
    await freshPage();
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    await mount(<ads.AdConversion kind="purchase" value={60} currency="USD" eventId="TD-1001" />);
    expect(metaCalls().filter(purchase)).toEqual([]);
  });

  it("waits for the tags when the confirmation renders first", async () => {
    expect(ads.trackAdConversion("sign_up", { eventId: "user_42" })).toBe(true);
    expect(metaCalls()).toEqual([]);
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    expect(metaCalls()).toContainEqual(["track", "CompleteRegistration", {}, { eventID: "user_42" }]);
  });

  it("refuses a conversion with no event ID, and sends nothing the visitor said no to", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    expect(ads.trackAdConversion("purchase", { value: 60, eventId: "" })).toBe(false);

    ads.setAdChoice("denied");
    await freshPage();
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    expect(ads.trackAdConversion("purchase", { value: 60, eventId: "TD-2002" })).toBe(false);
    expect(metaCalls()).toEqual([]);
  });
});

describe("<PrivacyChoicesLink>", () => {
  it("opens the choice, says where the visitor stands, and turns the tags off with a reload", async () => {
    const reload = vi.fn();
    vi.spyOn(window.location, "reload").mockImplementation(reload);
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    const footer = await mount(<ads.PrivacyChoicesLink privacyHref="/privacy" />);
    const link = footer.querySelector("button");
    expect(link?.textContent).toBe("Your privacy choices");
    await click(link);
    const dialog = footer.querySelector("dialog");
    expect(dialog?.textContent).toContain("Ad tags are on for you.");
    expect(dialog?.textContent).toContain("Meta (Facebook and Instagram) learn which ads led to a visit or a purchase");
    await click([...(dialog?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "Turn ad tags off"));
    expect(document.cookie).toContain("kit_ads=denied");
    expect(metaCalls()).toContainEqual(["consent", "revoke"]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(footer.querySelector("dialog")).toBeNull();
  });

  it("with no ad tags set, never says ad tags are on, and words the choice for later", async () => {
    await mount(<ads.AdTags meta={null} google={null} country="US" />);
    const footer = await mount(<ads.PrivacyChoicesLink privacyHref="/privacy" countsVisits />);
    await click(footer.querySelector("button"));
    const dialog = footer.querySelector("dialog");
    const text = dialog?.textContent ?? "";
    expect(text).toContain("This site has no ad tags right now.");
    expect(text).not.toContain("Ad tags are on for you.");
    expect(text).toContain("If it adds them, they'll be on for you unless you turn them off here.");
    await click([...(dialog?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "Keep ad tags off"));
    expect(document.cookie).toContain("kit_ads=denied");
  });

  it("says nothing about counting visits unless the site says it counts them (countsVisits)", async () => {
    await mount(<ads.AdTags meta="1234567890" country="US" />);
    const quiet = await mount(<ads.PrivacyChoicesLink />);
    await click(quiet.querySelector("button"));
    const plain = quiet.querySelector("dialog")?.textContent ?? "";
    // A site with the ad tags and no visit counter: no claim it counts visits.
    expect(plain).not.toMatch(/counts visits|without cookies|never identifies you/);
    expect(plain).not.toContain("Ad tags are different");
    expect(plain).toContain("With ad tags on, Meta (Facebook and Instagram) learn which ads led to a visit or a purchase");

    const counted = await mount(<ads.PrivacyChoicesLink countsVisits />);
    await click(counted.querySelector("button"));
    const told = counted.querySelector("dialog")?.textContent ?? "";
    expect(told).toContain("This site counts visits without cookies, and that count never identifies you.");
    expect(told).toContain("Ad tags are different. With them on, Meta (Facebook and Instagram) learn");
  });

  it("gives every button in the bar and the dialog a 44px touch target", async () => {
    await mount(<ads.PrivacyChoicesLink />);
    const css = document.getElementById("kads-styles")?.textContent ?? "";
    expect(css).toMatch(/\.kads-btn \{[^}]*min-height: 44px;[^}]*\}/);
    expect(css).toMatch(/\.kads-btn \{[^}]*min-width: 44px;[^}]*\}/);
    expect(css).toMatch(/\.kads-actions a \{[^}]*min-height: 44px;[^}]*\}/);
  });

  it("tells a visitor with Global Privacy Control that the tags stay off, with no switch", async () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    const footer = await mount(<ads.PrivacyChoicesLink />);
    await click(footer.querySelector("button"));
    const dialog = footer.querySelector("dialog");
    expect(dialog?.textContent).toContain("Global Privacy Control, so ad tags stay off");
    expect([...(dialog?.querySelectorAll("button") ?? [])].map((button) => button.textContent)).toEqual(["Close"]);
  });
});
