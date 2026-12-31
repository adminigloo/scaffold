// @ts-check
import { afterEach, describe, expect, it } from "vitest";
import { runDoctor } from "../lib/doctor.mjs";
import { DevTools, findChrome, measure } from "../lib/chrome-speed.mjs";
import { checkSpeed } from "../lib/market-checks.mjs";
import { BUSINESS, fakeDns, fakeFetch, find, HEALTHY_DNS, healthyProject, healthySite, makeProject, NOW, page, removeProjects, SITE } from "./fixtures.mjs";

afterEach(removeProjects);

/** A project whose analytics are its own, like one store's. */
const OWN_ANALYTICS = JSON.stringify({ name: "example", dependencies: { "@adminigloo/seo": "0.4.0" } });

/**
 * Run the doctor on a project folder only.
 * @param {Record<string, string | null>} changes  replaced files; null removes one
 */
async function checkProject(changes = {}) {
  const root = makeProject({ ...healthyProject(), ...changes });
  return runDoctor({ project: root, now: () => NOW });
}

/**
 * Run the doctor on the live site, with the project folder when given.
 * @param {import("./fixtures.mjs").Routes} routes
 * @param {{ project?: Record<string, string | null>, pages?: string[], speed?: boolean, labRun?: import("../lib/chrome-speed.mjs").LabRun | null }} [options]
 */
async function checkSite(routes, options = {}) {
  const { fetchImpl, calls } = fakeFetch(routes);
  const report = await runDoctor({
    url: SITE,
    project: options.project ? makeProject({ ...healthyProject(), ...options.project }) : null,
    pages: options.pages,
    speed: options.speed,
    // Never this computer's real Chrome in a test.
    labRun: options.labRun ?? null,
    fetchImpl,
    resolveTxt: fakeDns(HEALTHY_DNS).resolveTxt,
    now: () => NOW,
  });
  return { report, calls };
}

/**
 * The healthy site with a different home page body (and JSON-LD).
 * @param {string} body
 * @param {unknown[]} [jsonLd]
 */
function withHome(body, jsonLd = [BUSINESS]) {
  const routes = healthySite();
  routes[`${SITE}/`] = {
    body: page({
      title: "Example Glass: Shower Doors in Utah",
      canonical: `${SITE}/`,
      jsonLd,
      head: '<meta name="google-site-verification" content="abc123">',
      body,
    }),
  };
  return routes;
}

const QUOTE = '<blockquote>"Measured Monday, installed Friday." Jane, Springfield</blockquote>';
const EMAIL = '<form><label for="email">Email</label><input id="email" type="email" name="email"></form>';
const CHOICES = '<footer><button type="button">Your privacy choices</button></footer>';
const META_PIXEL = '<script async src="https://connect.facebook.net/en_US/fbevents.js"></script>';

/**
 * PageSpeed Insights' address for one page, as the doctor asks it.
 * @param {string} url
 */
function psi(url) {
  return `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}&strategy=mobile&category=performance`;
}

/**
 * A PageSpeed Insights answer.
 * @param {{ field?: number, originOnly?: boolean, lab?: number, score?: number }} numbers
 */
function psiAnswer({ field, originOnly = false, lab, score }) {
  return {
    body: JSON.stringify({
      ...(field === undefined ? {} : { loadingExperience: { origin_fallback: originOnly, metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: field } } } }),
      lighthouseResult: {
        audits: lab === undefined ? {} : { "largest-contentful-paint": { numericValue: lab } },
        categories: score === undefined ? {} : { performance: { score } },
      },
    }),
    headers: { "content-type": "application/json" },
  };
}

describe("a healthy project and site", () => {
  it("passes every automated phase 10 step, with no extra requests", async () => {
    const { report, calls } = await checkSite(healthySite(), { project: {} });
    expect(report.results.filter((result) => result.status === "FAIL")).toEqual([]);
    for (const step of ["10.2", "10.3", "10.4", "10.5", "10.6", "10.9", "10.10", "10.13"]) {
      expect(report.results.some((result) => result.step === step && result.status === "PASS"), step).toBe(true);
    }
    expect(find(report, "10.11").status).toBe("SKIP");
    expect(calls.some((call) => call.url.includes("pagespeedonline"))).toBe(false);
    expect(report.speedRequests).toBe(0);
  });

  it("lists the owner's phase 10 steps as MANUAL", async () => {
    const report = await checkProject();
    expect(find(report, "10.7").who).toBe("owner");
    expect(find(report, "10.12").who).toBe("owner");
    expect(find(report, "10.8").status).toBe("MANUAL");
  });
});

describe("step 10.2: every visitor is counted", () => {
  it("fails the kit's beacon rendered only after a consent answer", async () => {
    const result = find(
      await checkProject({
        "src/components/SiteBeacon.tsx":
          '"use client";\nimport { AnalyticsBeacon } from "@adminigloo/analytics/client";\nexport function SiteBeacon() { const consent = readConsent(); return consent.analytics && <AnalyticsBeacon />; }\n',
      }),
      "10.2",
    );
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("src/components/SiteBeacon.tsx");
  });

  it("passes the beacon beside a consent banner, which is not a gate", async () => {
    const result = find(
      await checkProject({
        "src/components/SiteBeacon.tsx":
          '"use client";\nimport { AnalyticsBeacon } from "@adminigloo/analytics/client";\nexport function SiteBeacon() { return <><ConsentBanner /><AnalyticsBeacon /></>; }\n',
      }),
      "10.2",
    );
    expect(result.status).toBe("PASS");
  });

  it("fails an app's own tracker that waits for the banner, like one store's", async () => {
    const result = find(
      await checkProject({
        "package.json": OWN_ANALYTICS,
        "src/lib/analytics/track.ts": "export function track(event) {\n  if (!consent?.analytics) return;\n  send(event);\n}\n",
      }),
      "10.2",
    );
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("7 of 21");
  });

  it("asks for a look, not a FAIL, when a refusal is still counted anonymously (one store's fix)", async () => {
    const result = find(
      await checkProject({
        "package.json": OWN_ANALYTICS,
        "src/server/utils/analyticsMode.ts":
          'export function decide({ consent, type }) {\n  const denied = consent?.analytics === false;\n  if (denied) return type === "pageview" ? "anonymous" : "drop";\n  return "identified";\n}\n',
      }),
      "10.2",
    );
    expect(result.status).toBe("MANUAL");
    expect(result.detail).toContain("anonymous count");
  });

  it("asks for a look at an app's own tracker with no consent wait", async () => {
    const result = find(
      await checkProject({ "package.json": OWN_ANALYTICS, "src/lib/analytics/track.ts": "export function track(event) { send(event); }\n" }),
      "10.2",
    );
    expect(result.status).toBe("MANUAL");
  });

  it("fails a project with no analytics at all", async () => {
    expect(find(await checkProject({ "package.json": OWN_ANALYTICS, "src/components/SiteBeacon.tsx": null }), "10.2").status).toBe("FAIL");
  });
});

describe("step 10.3: conversions", () => {
  it("fails when no server code records a conversion", async () => {
    expect(find(await checkProject({ "src/server/leads.ts": "export async function saveLead() { await db.insert(leads); }\n" }), "10.3").status).toBe("FAIL");
  });

  it("asks an app with its own analytics to count orders with no source", async () => {
    const result = find(
      await checkProject({ "package.json": OWN_ANALYTICS, "src/server/db/schema.ts": 'export const orders = table("orders", { firstTouchSource: text("first_touch_source") });\n' }),
      "10.3",
    );
    expect(result.status).toBe("MANUAL");
    expect(result.detail).toContain("src/server/db/schema.ts");
  });
});

describe("steps 10.4 and 10.5: ad tags, and the sale reaching them", () => {
  it("fails with no ad tags, and skips what depends on them", async () => {
    const report = await checkProject({ "src/components/SiteAds.tsx": null, "src/components/OrderConfirmed.tsx": null });
    expect(find(report, "10.4").status).toBe("FAIL");
    expect(find(report, "10.4").detail).toContain("(two consumer apps, December 2026)");
    expect(find(report, "10.5").status).toBe("SKIP");
    expect(find(report, "10.6").status).toBe("SKIP");
  });

  it("fails ad tags that are only on admin pages", async () => {
    const report = await checkProject({
      "src/components/SiteAds.tsx": null,
      "src/app/admin/layout.tsx": 'import { AdTags } from "@adminigloo/analytics/ads";\nexport default function L({ children }) { return <>{children}<AdTags meta="1" /></>; }\n',
    });
    expect(find(report, "10.4").status).toBe("FAIL");
    expect(find(report, "10.4").detail).toContain("only on private pages");
  });

  it("does not count ad tags named only in a comment", async () => {
    const report = await checkProject({
      "src/components/SiteAds.tsx": '"use client";\n// TODO: <AdTags /> once the pixel ID exists\nexport function SiteAds() { return null; }\n',
      "src/components/OrderConfirmed.tsx": null,
    });
    expect(find(report, "10.4").status).toBe("FAIL");
  });

  it("passes the project's own Meta pixel, and fails a purchase sent with no event ID", async () => {
    const report = await checkProject({
      "src/components/SiteAds.tsx": '"use client";\nexport function SiteAds() { return <Script src="https://connect.facebook.net/en_US/fbevents.js" />; }\n',
      "src/components/OrderConfirmed.tsx": '"use client";\nexport function OrderConfirmed({ order }) { useEffect(() => { fbq("track", "Purchase", { value: order.total, currency: "USD" }); }, []); return null; }\n',
    });
    expect(find(report, "10.4").status).toBe("PASS");
    const sale = find(report, "10.5");
    expect(sale.status).toBe("FAIL");
    expect(sale.detail).toContain("src/components/OrderConfirmed.tsx");
    expect(sale.detail).toContain("twice");
  });

  it("passes a purchase sent with the order number as its event ID", async () => {
    const report = await checkProject({
      "src/components/SiteAds.tsx": '"use client";\nexport function SiteAds() { return <><Script src="https://connect.facebook.net/en_US/fbevents.js" /><a href="#choices">Your privacy choices</a></>; }\n',
      "src/components/OrderConfirmed.tsx":
        '"use client";\nexport function OrderConfirmed({ order }) { useEffect(() => { fbq("track", "Purchase", { value: order.total, currency: "USD" }, { eventID: order.number }); }, []); return null; }\n',
    });
    expect(find(report, "10.5").status).toBe("PASS");
  });

  it("fails ad tags that never hear about a sale", async () => {
    const report = await checkProject({ "src/components/OrderConfirmed.tsx": null });
    expect(find(report, "10.5").status).toBe("FAIL");
    expect(find(report, "10.5").detail).toContain("no purchase");
  });
});

describe("step 10.9 (project): an email sign-up has a honeypot", () => {
  it("skips when no email sign-up code is found", async () => {
    expect(find(await checkProject(), "10.9", "honeypot").status).toBe("SKIP");
  });

  it("passes a server action with a honeypot field, one earlier app's shape", async () => {
    const report = await checkProject({
      "src/lib/subscribers/actions.ts":
        '"use server";\nimport { z } from "zod";\nconst schema = z.object({ email: z.string().trim().email(), /** The honeypot. */ website: z.string().max(500).optional() });\nexport const signUp = withAction(schema, async (input) => { if (input.website) return ok({}); });\n',
    });
    const result = find(report, "10.9", "honeypot");
    expect(result.status).toBe("PASS");
    expect(result.detail).toContain("src/lib/subscribers/actions.ts");
  });

  it("asks for a look, not a FAIL, when an email form has no honeypot-shaped field", async () => {
    const report = await checkProject({
      "src/components/EmailSignup.tsx":
        '"use client";\nexport function EmailSignup() { const onSubmit = (e) => { e.preventDefault(); const form = new FormData(e.currentTarget); trpc.marketing.subscribe.mutate({ email: form.get("email") }); }; return <form onSubmit={onSubmit}><input type="email" name="email" /></form>; }\n',
    });
    const result = find(report, "10.9", "honeypot");
    expect(result.status).toBe("MANUAL");
    expect(result.detail).toContain("src/components/EmailSignup.tsx");
    expect(result.detail).toContain("three earlier sites each added a blank extra field");
  });

  it("ignores a plain sign-in field with no form submission shape", async () => {
    const report = await checkProject({ "src/app/sign-in/page.tsx": 'export default function SignIn() { return <input type="email" name="email" />; }\n' });
    expect(find(report, "10.9", "honeypot").status).toBe("SKIP");
  });
});

describe("step 10.6 from the code (no --url)", () => {
  it("fails ad tags with no way back to the choice", async () => {
    const report = await checkProject({
      "src/components/SiteAds.tsx": '"use client";\nimport { AdTags } from "@adminigloo/analytics/ads";\nexport function SiteAds() { return <AdTags meta={process.env.NEXT_PUBLIC_META_PIXEL_ID} />; }\n',
    });
    expect(find(report, "10.6", "change their ad choice").status).toBe("FAIL");
  });

  it("fails a privacy page whose only 'meta' is its metadata export", async () => {
    const report = await checkProject({
      "src/app/(marketing)/privacy/page.tsx":
        'export const metadata = pageMetadata(site, { path: "/privacy", title: "Privacy", description: "x" });\nexport default function P() { return <p>We count visits without cookies.</p>; }\n',
    });
    expect(find(report, "10.6", "privacy page").status).toBe("FAIL");
  });

  it("fails a privacy page that only denies running ad tags, instead of passing it like a real mention", async () => {
    const report = await checkProject({
      "src/app/(marketing)/privacy/page.tsx":
        'export const metadata = pageMetadata(site, { path: "/privacy", title: "Privacy", description: "x" });\nexport default function P() { return <p>We do not use advertising cookies or pixels.</p>; }\n',
    });
    const result = find(report, "10.6", "privacy page");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("denies running ad tags");
  });
});

describe("step 10.6 on the live site", () => {
  it("fails a home page that serves a Meta pixel with no way back to the choice", async () => {
    const { report } = await checkSite(withHome(`${META_PIXEL}${QUOTE}${EMAIL}`));
    expect(find(report, "10.6", "change their ad choice").status).toBe("FAIL");
  });

  it("skips when the pages carry no ad tags and the code was not read", async () => {
    const { report } = await checkSite(healthySite());
    const result = find(report, "10.6");
    expect(result.status).toBe("SKIP");
    expect(result.detail).toContain("--project");
  });

  it("fails a live privacy page that never mentions the ad tags", async () => {
    const routes = healthySite();
    routes[`${SITE}/privacy`] = {
      body: page({ title: "Privacy | Example Glass", description: "What Example Glass collects from visitors to this site.", canonical: `${SITE}/privacy`, body: "<p>We count visits without cookies.</p>" }),
    };
    const { report } = await checkSite(routes, { project: {} });
    expect(find(report, "10.6", "privacy page").status).toBe("FAIL");
  });

  it("fails a live privacy page that denies running ad tags while the page itself serves one", async () => {
    const routes = withHome(`${META_PIXEL}${QUOTE}${EMAIL}${CHOICES}`);
    routes[`${SITE}/privacy`] = {
      body: page({
        title: "Privacy | Example Glass",
        description: "What Example Glass collects from visitors to this site.",
        canonical: `${SITE}/privacy`,
        body: "<p>We never run Meta or Google ads.</p>",
      }),
    };
    const result = find((await checkSite(routes)).report, "10.6", "privacy page");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("denies running ad tags");
  });

  it("recognizes the kit's own PrivacyChoicesLink button, not just a text mention", async () => {
    const routes = withHome(`${META_PIXEL}${QUOTE}${EMAIL}<footer><button type="button" class="kads-link">Your privacy choices</button></footer>`);
    const result = find((await checkSite(routes)).report, "10.6", "change their ad choice");
    expect(result.status).toBe("PASS");
    expect(result.detail).toContain("kit's own privacy-choices control");
  });

  it("passes a hand-rolled choices control, but only with a weaker, text-match-only detail", async () => {
    const result = find((await checkSite(withHome(`${META_PIXEL}${QUOTE}${EMAIL}${CHOICES}`))).report, "10.6", "change their ad choice");
    expect(result.status).toBe("PASS");
    expect(result.detail).toContain("text match only");
  });
});

describe("steps 10.9 and 10.10: an email field, and proof", () => {
  it("fails a site with nowhere to leave an email", async () => {
    const result = find((await checkSite(withHome(`${QUOTE}${CHOICES}`))).report, "10.9");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("5 subscribers");
  });

  it("fails a home page with no quote, review or rating", async () => {
    expect(find((await checkSite(withHome(`${EMAIL}${CHOICES}`))).report, "10.10").status).toBe("FAIL");
  });

  it("passes review markup on the home page", async () => {
    const review = { "@context": "https://schema.org", "@type": "Review", reviewBody: "Measured Monday, installed Friday.", author: { "@type": "Person", name: "Jane" } };
    expect(find((await checkSite(withHome(`${EMAIL}${CHOICES}`, [BUSINESS, review]))).report, "10.10").status).toBe("PASS");
  });

  it("passes a testimonials section with no blockquote", async () => {
    expect(find((await checkSite(withHome(`<section class="testimonials"><p>Great work.</p></section>${EMAIL}${CHOICES}`))).report, "10.10").status).toBe("PASS");
  });
});

describe("step 10.11: product pages", () => {
  /**
   * The healthy site plus one product page.
   * @param {Record<string, unknown>} product
   */
  function withProduct(product) {
    const routes = healthySite();
    routes[`${SITE}/products/field-guide`] = {
      body: page({
        title: "Utah Field Guide | Example",
        description: "Fifty-two Utah trails on waterproof cards, with maps, distances and the best season for each.",
        canonical: `${SITE}/products/field-guide`,
        jsonLd: [{ "@context": "https://schema.org", "@type": "Product", ...product }],
      }),
    };
    return routes;
  }

  it("reads a named product page and fails one with no availability or product ID", async () => {
    const { report, calls } = await checkSite(withProduct({ name: "Utah Field Guide", image: `${SITE}/deck.jpg`, offers: { "@type": "Offer", price: "60.00", priceCurrency: "USD" } }), {
      pages: ["/products/field-guide"],
    });
    expect(calls.some((call) => call.url === `${SITE}/products/field-guide`)).toBe(true);
    const result = find(report, "10.11");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("/products/field-guide: Utah Field Guide has no availability, a product ID");
  });

  it("passes a product with its price, availability and GTIN", async () => {
    const { report } = await checkSite(
      withProduct({
        name: "Utah Field Guide",
        image: `${SITE}/deck.jpg`,
        gtin13: "0860000000000",
        offers: { "@type": "Offer", price: "60.00", priceCurrency: "USD", availability: "https://schema.org/InStock" },
      }),
      { pages: ["/products/field-guide"] },
    );
    expect(find(report, "10.11").status).toBe("PASS");
  });

  it("asks a software plan with no product ID for a sku, not a GTIN or Merchant Center", async () => {
    const { report } = await checkSite(
      withProduct({
        name: "Pro plan",
        image: `${SITE}/plan.png`,
        offers: { "@type": "Offer", price: "19.00", priceCurrency: "USD", availability: "https://schema.org/InStock", priceSpecification: { "@type": "UnitPriceSpecification", billingDuration: "P1M" } },
      }),
      { pages: ["/products/field-guide"] },
    );
    const result = find(report, "10.11");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("Pro plan has no a product ID (sku is enough");
    expect(result.next).not.toContain("GTIN");
    expect(result.next).not.toContain("Merchant Center");
    expect(result.next).toContain("sku");
  });

  it("still asks a shippable product for a GTIN when it has no software signal", async () => {
    const { report } = await checkSite(withProduct({ name: "Utah Field Guide", image: `${SITE}/deck.jpg`, offers: { "@type": "Offer", price: "60.00", priceCurrency: "USD", availability: "https://schema.org/InStock" } }), {
      pages: ["/products/field-guide"],
    });
    const result = find(report, "10.11");
    expect(result.status).toBe("FAIL");
    expect(result.next).toContain("GTIN");
    expect(result.next).toContain("Merchant Center");
  });
});

describe("step 10.1: speed", () => {
  it("is MANUAL without --speed, and sends nothing to PageSpeed Insights", async () => {
    const { report, calls } = await checkSite(healthySite());
    expect(find(report, "10.1").status).toBe("MANUAL");
    expect(find(report, "10.1").detail).toContain("--speed");
    expect(calls.some((call) => call.url.includes("pagespeedonline"))).toBe(false);
  });

  it("fails a home page real visitors wait 6.6 s for, like one earlier app's, and asks at most three pages", async () => {
    const routes = healthySite();
    routes[psi(`${SITE}/`)] = psiAnswer({ field: 6600, lab: 7100, score: 0.38 });
    routes[psi(`${SITE}/services`)] = psiAnswer({ lab: 3100, score: 0.81 });
    const { report, calls } = await checkSite(routes, { speed: true, pages: ["/services"] });
    const home = find(report, "10.1", "/ loads fast");
    expect(home.status).toBe("FAIL");
    expect(home.detail).toContain("6.6 s");
    expect(home.detail).toContain("performance 38/100");
    const services = find(report, "10.1", "/services loads fast");
    expect(services.status).toBe("PASS");
    expect(services.detail).toContain("needs improvement");
    const asked = calls.filter((call) => call.url.includes("pagespeedonline"));
    expect(asked.length).toBe(3);
    expect(asked.map((call) => call.url).slice(0, 2)).toEqual([psi(`${SITE}/`), psi(`${SITE}/services`)]);
    expect(asked.every((call) => call.url.includes("strategy=mobile") && call.method === "GET")).toBe(true);
    expect(report.speedRequests).toBe(3);
  });

  it("passes real visitors under 2.5 s, and ignores numbers that are the whole site's, not the page's", async () => {
    const fast = await checkSpeed([`${SITE}/`], { fetchImpl: fakeFetch({ [psi(`${SITE}/`)]: psiAnswer({ field: 1900 }) }).fetchImpl });
    expect(fast.results[0]?.status).toBe("PASS");
    const originOnly = await checkSpeed([`${SITE}/`], { fetchImpl: fakeFetch({ [psi(`${SITE}/`)]: psiAnswer({ field: 1200, originOnly: true, lab: 5200, score: 0.41 }) }).fetchImpl });
    expect(originOnly.results[0]?.status).toBe("FAIL");
    expect(originOnly.results[0]?.detail).toContain("PageSpeed Insights' lab run");
    expect(originOnly.results[0]?.detail).toContain("performance 41/100");
    expect(originOnly.results[0]?.detail).toContain("5.2 s");
  });

  it("is MANUAL, never FAIL, when PageSpeed Insights says no and there is no Chrome here", async () => {
    const limited = await checkSpeed([`${SITE}/`], { fetchImpl: fakeFetch({ [psi(`${SITE}/`)]: { status: 429, body: "{}" } }).fetchImpl, labRun: null });
    expect(limited.results[0]?.status).toBe("MANUAL");
    expect(limited.results[0]?.detail).toContain("free daily quota, shared by everyone, is spent");
    expect(limited.results[0]?.detail).toContain("set CHROME_PATH");
    const down = await checkSpeed([`${SITE}/`], { fetchImpl: fakeFetch({ [psi(`${SITE}/`)]: new Error("socket hang up") }).fetchImpl, labRun: null });
    expect(down.results[0]?.status).toBe("MANUAL");
  });

  it("measures the pages PageSpeed Insights refuses in this computer's Chrome, once, in page order", async () => {
    /** @type {string[][]} */
    const asked = [];
    /** @type {import("../lib/chrome-speed.mjs").LabRun} */
    const labRun = async (urls) => {
      asked.push(urls);
      return new Map([
        [`${SITE}/`, { lcp: 6600 }],
        [`${SITE}/contact`, { lcp: null, error: "the page did not finish loading in 60 s" }],
      ]);
    };
    const routes = {
      [psi(`${SITE}/`)]: { status: 429, body: "{}" },
      [psi(`${SITE}/services`)]: psiAnswer({ field: 1900 }),
      [psi(`${SITE}/contact`)]: { status: 429, body: "{}" },
    };
    const run = await checkSpeed([`${SITE}/`, `${SITE}/services`, `${SITE}/contact`], { fetchImpl: fakeFetch(routes).fetchImpl, labRun });
    expect(asked).toEqual([[`${SITE}/`, `${SITE}/contact`]]);
    expect(run.results.map((result) => [result.title, result.status])).toEqual([
      ["/ loads fast enough on a phone", "FAIL"],
      ["/services loads fast enough on a phone", "PASS"],
      ["/contact loads fast enough on a phone", "MANUAL"],
    ]);
    expect(run.results[0]?.detail).toContain("Lab run in this computer's Chrome");
    expect(run.results[0]?.detail).toContain("6.6 s");
    expect(run.results[2]?.detail).toContain("did not finish loading");
    expect([run.requests, run.labRuns]).toEqual([3, 2]);
  });

  it("passes a lab run under 4.0 s, saying which band it is in", async () => {
    const run = await checkSpeed([`${SITE}/`], {
      fetchImpl: fakeFetch({ [psi(`${SITE}/`)]: { status: 429, body: "{}" } }).fetchImpl,
      labRun: async () => new Map([[`${SITE}/`, { lcp: 3100 }]]),
    });
    expect(run.results[0]?.status).toBe("PASS");
    expect(run.results[0]?.detail).toContain("3.1 s (needs improvement)");
  });
});

/**
 * A stand-in for Chrome's DevTools socket: answers each command, and announces
 * the page load after a navigation that succeeded.
 * @param {Record<string, Record<string, unknown>>} replies  results by method
 */
function fakeChromeSocket(replies) {
  const socket = new EventTarget();
  /** @type {string[]} */
  const sent = [];
  /** @param {unknown} message */
  const deliver = (message) => setTimeout(() => socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) })), 0);
  return Object.assign(socket, {
    sent,
    /** @param {string} data */
    send(data) {
      const message = JSON.parse(data);
      sent.push(message.method);
      const result =
        message.method === "Target.createTarget" ? { targetId: "t1" } : message.method === "Target.attachToTarget" ? { sessionId: "s1" } : (replies[message.method] ?? {});
      deliver({ id: message.id, result });
      if (message.method === "Page.navigate" && !("errorText" in result)) deliver({ method: "Page.loadEventFired", sessionId: "s1", params: {} });
    },
  });
}

describe("one page's lab run", () => {
  it("reads the largest contentful paint once the page has loaded, and closes the tab", async () => {
    const socket = fakeChromeSocket({ "Runtime.evaluate": { result: { type: "number", value: 3712.5 } } });
    expect(await measure(new DevTools(/** @type {any} */ (socket)), "https://www.example.com/", 1000, 0)).toBe(3712.5);
    expect(socket.sent).toContain("Target.closeTarget");
  });

  it("fails a page Chrome can't open, and leaves no timer behind to end the run later (2026-12-22)", async () => {
    /** @type {unknown[]} */
    const unhandled = [];
    /** @param {unknown} reason */
    const listen = (reason) => unhandled.push(reason);
    process.on("unhandledRejection", listen);
    try {
      const socket = fakeChromeSocket({ "Page.navigate": { errorText: "net::ERR_FILE_NOT_FOUND" } });
      await expect(measure(new DevTools(/** @type {any} */ (socket)), "c:/Program%20Files/Git/decks", 50, 0)).rejects.toThrow("Chrome could not open it (net::ERR_FILE_NOT_FOUND)");
      expect(socket.sent).toContain("Target.closeTarget");
      // Past the 50 ms load timeout: the old code's wait rejected here, with nobody listening.
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listen);
    }
  });
});

describe("finding Chrome for the lab run", () => {
  it("takes CHROME_PATH first, then the usual places, else none", () => {
    const at = (/** @type {string[]} */ ...paths) => (/** @type {string} */ path) => paths.includes(path);
    expect(findChrome({ CHROME_PATH: "/opt/chrome" }, at("/opt/chrome", "/usr/bin/google-chrome"), "linux")).toBe("/opt/chrome");
    expect(findChrome({}, at("/usr/bin/chromium"), "linux")).toBe("/usr/bin/chromium");
    expect(findChrome({ PROGRAMFILES: "C:\\PF" }, at("C:\\PF\\Google\\Chrome\\Application\\chrome.exe"), "win32")).toBe("C:\\PF\\Google\\Chrome\\Application\\chrome.exe");
    expect(findChrome({}, at("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"), "win32")).toBe("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
    expect(findChrome({}, at(), "darwin")).toBeNull();
  });
});

describe("step 10.13: the readiness panel", () => {
  it("fails a kit app whose SEO page has no readiness checklist", async () => {
    expect(find(await checkProject({ "src/app/admin/seo/page.tsx": null }), "10.13").status).toBe("FAIL");
  });

  it("is MANUAL for an app with its own analytics", async () => {
    expect(find(await checkProject({ "package.json": OWN_ANALYTICS }), "10.13").status).toBe("MANUAL");
  });
});
