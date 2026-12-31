// @ts-check
import { describe, expect, it } from "vitest";
import { runDoctor } from "../lib/doctor.mjs";
import { BUSINESS, fakeDns, fakeFetch, find, HEALTHY_DNS, healthySite, NOW, page, sitemap, SITE } from "./fixtures.mjs";

/**
 * Run the doctor on the live-site half only.
 * @param {import("./fixtures.mjs").Routes} routes
 * @param {{ dns?: Parameters<typeof fakeDns>[0], url?: string, preview?: string, sample?: number, allTitles?: boolean }} [options]
 */
async function check(routes, options = {}) {
  const { fetchImpl, calls } = fakeFetch(routes);
  const { resolveTxt, lookups } = fakeDns(options.dns ?? HEALTHY_DNS);
  const report = await runDoctor({
    url: options.url ?? "https://www.example.com",
    preview: options.preview ?? null,
    sample: options.sample,
    allTitles: options.allTitles,
    fetchImpl,
    resolveTxt,
    now: () => NOW,
  });
  return { report, calls, lookups };
}

describe("a healthy site", () => {
  it("has no FAIL, and every request is a GET with redirects followed by hand", async () => {
    const { report, calls } = await check(healthySite());
    expect(report.results.filter((result) => result.status === "FAIL")).toEqual([]);
    expect(calls.length).toBeGreaterThan(5);
    expect(calls.length).toBeLessThanOrEqual(15);
    expect(new Set(calls.map((call) => call.method))).toEqual(new Set(["GET"]));
    expect(new Set(calls.map((call) => call.redirect))).toEqual(new Set(["manual"]));
    expect(report.requests).toBe(calls.length);
  });

  it("passes each automated site step with its evidence", async () => {
    const { report } = await check(healthySite());
    expect(find(report, "0.2", "noindex header").status).toBe("PASS");
    expect(find(report, "0.2", "robots meta").status).toBe("PASS");
    expect(find(report, "0.2", "robots.txt lets").status).toBe("PASS");
    expect(find(report, "1.3", "DNS").detail).toContain("example.com");
    expect(find(report, "1.4").status).toBe("PASS");
    expect(find(report, "2.3", "canonical").status).toBe("PASS");
    expect(find(report, "3.1").detail).toBe("https://example.com/ → 308 → https://www.example.com/");
    expect(find(report, "3.2", "names the AI").status).toBe("PASS");
    expect(find(report, "3.4", "lists").detail).toContain("4 addresses");
    expect(find(report, "3.4", "Sampled").detail).toContain("/services, /contact, /privacy");
    expect(find(report, "3.5").status).toBe("PASS");
    expect(find(report, "3.6").detail).toContain('HomeAndConstructionBusiness "Example Glass"');
    expect(find(report, "3.7").detail).toContain("Example Glass and Metal");
    expect(find(report, "3.9", "Titles").status).toBe("PASS");
    expect(find(report, "3.11").status).toBe("PASS");
    expect(find(report, "4.6").status).toBe("PASS");
    expect(find(report, "3.8").status).toBe("MANUAL");
  });

  it("starting at the bare domain reads its redirect once, not twice", async () => {
    const { report, calls } = await check(healthySite(), { url: "example.com" });
    expect(report.finalUrl).toBe(`${SITE}/`);
    expect(calls.filter((call) => call.url === "https://example.com/")).toHaveLength(1);
    expect(find(report, "3.1").status).toBe("PASS");
  });
});

describe("step 0.2: nothing tells search engines to stay away", () => {
  it("fails on an X-Robots-Tag noindex header, SG's October 2026 incident", async () => {
    const routes = healthySite();
    routes[`${SITE}/`] = { body: page({ title: "Example Glass: Shower Doors in Utah", canonical: `${SITE}/`, jsonLd: [BUSINESS] }), headers: { "x-robots-tag": "noindex" } };
    const result = find((await check(routes)).report, "0.2", "noindex header");
    expect(result.status).toBe("FAIL");
    expect(result.next).toContain("curl -sI");
  });

  it("fails on a googlebot-only noindex header", async () => {
    const routes = healthySite();
    routes[`${SITE}/`] = { body: page({ canonical: `${SITE}/` }), headers: { "x-robots-tag": "googlebot: noindex" } };
    expect(find((await check(routes)).report, "0.2", "noindex header").status).toBe("FAIL");
  });

  it("fails on a robots meta noindex", async () => {
    const routes = healthySite();
    routes[`${SITE}/`] = { body: page({ canonical: `${SITE}/`, head: '<meta name="robots" content="noindex, nofollow">' }) };
    expect(find((await check(routes)).report, "0.2", "robots meta").status).toBe("FAIL");
  });

  it("fails when robots.txt disallows everything", async () => {
    const routes = healthySite();
    routes[`${SITE}/robots.txt`] = { body: "User-agent: *\nDisallow: /\n" };
    const result = find((await check(routes)).report, "0.2", "robots.txt lets");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("Googlebot and Bingbot");
  });

  it("fails when robots.txt answers a server error", async () => {
    const routes = healthySite();
    routes[`${SITE}/robots.txt`] = { status: 503, body: "busy" };
    expect(find((await check(routes)).report, "0.2", "robots.txt lets").status).toBe("FAIL");
  });

  it("passes 0.2 but fails 3.2 when there is no robots.txt", async () => {
    const routes = healthySite();
    delete routes[`${SITE}/robots.txt`];
    const { report } = await check(routes);
    expect(find(report, "0.2", "robots.txt lets").status).toBe("PASS");
    expect(find(report, "3.2", "served").status).toBe("FAIL");
  });

  it("reports an unreachable site once and stops", async () => {
    const { report } = await check({ [`${SITE}/`]: new TypeError("fetch failed") });
    const failures = report.results.filter((result) => result.status === "FAIL");
    expect(failures).toHaveLength(1);
    expect(failures[0]?.title).toBe("The live site answers");
  });

  it("names a Clerk development-key handshake loop instead of a generic DNS/hosting message", async () => {
    // The doctor (like Googlebot) sends no cookies, so a Clerk dev-key
    // handshake never finds the cookie it set and keeps redirecting: home →
    // clerk.accounts.dev/v1/client/handshake → home with __clerk_handshake=
    // → home, around and around, past the doctor's redirect limit.
    const handshake = `https://happy-mink-1.clerk.accounts.dev/v1/client/handshake?redirect_url=${encodeURIComponent(`${SITE}/`)}`;
    const back = `${SITE}/?__clerk_handshake=xyz`;
    const routes = {
      [`${SITE}/`]: { status: 307, headers: { location: handshake } },
      [handshake]: { status: 307, headers: { location: back } },
      [back]: { status: 307, headers: { location: `${SITE}/` } },
    };
    const { report } = await check(routes);
    const failures = report.results.filter((result) => result.status === "FAIL");
    expect(failures).toHaveLength(1);
    const failure = failures[0];
    expect(failure?.title).toBe("The live site answers");
    expect(failure?.detail).toContain("Clerk development-key handshake");
    expect(failure?.next).toContain("production domain");
    expect(failure?.detail).not.toContain("DNS");
  });
});

describe("step 3.1: one main host, a permanent redirect", () => {
  it("fails a 307 and says to make it 308", async () => {
    const routes = healthySite();
    routes["https://example.com/"] = { status: 307, headers: { location: `${SITE}/` } };
    const result = find((await check(routes)).report, "3.1");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("307 (temporary)");
    expect(result.next).toContain("308");
  });

  it("fails when the other host serves the site itself", async () => {
    const routes = healthySite();
    routes["https://example.com/"] = { body: page({}) };
    expect(find((await check(routes)).report, "3.1").detail).toContain("two hosts");
  });

  it("fails a permanent redirect that lands somewhere else", async () => {
    const routes = healthySite();
    routes["https://example.com/"] = { status: 301, headers: { location: "https://other.example.net/" } };
    expect(find((await check(routes)).report, "3.1").status).toBe("FAIL");
  });

  it("is MANUAL when the other host does not answer", async () => {
    const routes = healthySite();
    routes["https://example.com/"] = new TypeError("fetch failed");
    expect(find((await check(routes)).report, "3.1").status).toBe("MANUAL");
  });
});

describe("step 3.2: robots.txt names the AI crawlers", () => {
  it("fails and names the missing crawlers and the missing Sitemap line", async () => {
    const routes = healthySite();
    routes[`${SITE}/robots.txt`] = { body: "User-agent: *\nAllow: /\nDisallow: /admin\n" };
    const result = find((await check(routes)).report, "3.2", "names the AI");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("GPTBot, ClaudeBot, PerplexityBot, OAI-SearchBot");
    expect(result.detail).toContain("no Sitemap line");
  });

  it("counts bots named together in the * group (robotsPolicy's combine: true)", async () => {
    const routes = healthySite();
    routes[`${SITE}/robots.txt`] = {
      body: `User-agent: *\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nUser-agent: PerplexityBot\nUser-agent: OAI-SearchBot\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`,
    };
    expect(find((await check(routes)).report, "3.2", "names the AI").status).toBe("PASS");
  });
});

describe("step 3.4: the sitemap", () => {
  it("fails a missing sitemap and still samples pages from the home page's links", async () => {
    const routes = healthySite();
    delete routes[`${SITE}/sitemap.xml`];
    const { report } = await check(routes);
    expect(find(report, "3.4", "lists").status).toBe("FAIL");
    expect(find(report, "3.4", "Sampled").detail).toContain("linked from the home page");
  });

  it("follows a sitemap index to its first file", async () => {
    const routes = healthySite();
    routes[`${SITE}/sitemap.xml`] = { body: `<sitemapindex><sitemap><loc>${SITE}/sitemap-0.xml</loc></sitemap><sitemap><loc>${SITE}/sitemap-1.xml</loc></sitemap></sitemapindex>` };
    routes[`${SITE}/sitemap-0.xml`] = { body: sitemap(["/", "/services"]) };
    const result = find((await check(routes)).report, "3.4", "lists");
    expect(result.status).toBe("PASS");
    expect(result.detail).toContain("a sitemap index of 2 files");
    expect(result.detail).toContain("2 addresses");
  });

  it("fails when every lastmod is the fetch time (SG's new Date() bug)", async () => {
    const routes = healthySite();
    routes[`${SITE}/sitemap.xml`] = { body: sitemap(["/", "/services", "/contact"], "2026-12-03T11:58:00.000Z") };
    const result = find((await check(routes)).report, "3.4", "dates");
    expect(result.status).toBe("FAIL");
    expect(result.next).toContain("never new Date()");
  });

  it("passes a sitemap with no dates at all", async () => {
    const routes = healthySite();
    routes[`${SITE}/sitemap.xml`] = { body: `<urlset><url><loc>${SITE}/services</loc></url></urlset>` };
    expect(find((await check(routes)).report, "3.4", "dates").status).toBe("PASS");
  });

  it("fails addresses on another host", async () => {
    const routes = healthySite();
    routes[`${SITE}/sitemap.xml`] = { body: sitemap(["/services", "https://example.com/contact"]) };
    expect(find((await check(routes)).report, "3.4", "lists").detail).toContain("https://example.com/contact");
  });

  it("fails sampled pages that 404, redirect or ask for noindex", async () => {
    const routes = healthySite();
    routes[`${SITE}/sitemap.xml`] = { body: sitemap(["/services", "/gone", "/moved", "/hidden"]) };
    routes[`${SITE}/moved`] = { status: 308, headers: { location: `${SITE}/services` } };
    routes[`${SITE}/hidden`] = { body: page({ title: "Hidden", canonical: `${SITE}/hidden`, head: '<meta name="robots" content="noindex">' }) };
    const result = find((await check(routes)).report, "3.4", "Sampled");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("/gone answers 404");
    expect(result.detail).toContain("/moved redirects to /services");
    expect(result.detail).toContain("/hidden asks to be left out of search");
  });

  it("reads at most the sample size, and never more than 10", async () => {
    const routes = healthySite();
    const many = Array.from({ length: 40 }, (_, i) => `/p${i}`);
    routes[`${SITE}/sitemap.xml`] = { body: sitemap(many) };
    for (const path of many) routes[`${SITE}${path}`] = { body: page({ title: `Page ${path}`, description: `About ${path} at Example Glass, in enough words to be a summary.`, canonical: `${SITE}${path}` }) };
    const two = await check(routes, { sample: 2 });
    expect(two.calls.filter((call) => /\/p\d+$/.test(call.url))).toHaveLength(2);
    const capped = await check(routes, { sample: 50 });
    expect(capped.calls.filter((call) => /\/p\d+$/.test(call.url))).toHaveLength(10);
    expect(capped.report.requests).toBeLessThanOrEqual(30);
  });
});

describe("per-page checks: canonical, titles, descriptions, headings, images", () => {
  it("fails a missing canonical and one that names another host", async () => {
    const routes = healthySite();
    routes[`${SITE}/services`] = { body: page({ title: "Services | Example Glass", description: "Services from Example Glass.", canonical: null }) };
    routes[`${SITE}/contact`] = { body: page({ title: "Contact | Example Glass", description: "Contact Example Glass.", canonical: "https://example.com/contact" }) };
    const result = find((await check(routes)).report, "2.3", "canonical");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("/services has no canonical");
    expect(result.detail).toContain("/contact names https://example.com/contact");
  });

  it("fails a title over 60 characters (SG's home title was 69) and a repeated title", async () => {
    const routes = healthySite();
    const long = "Shower Doors, Mirrors & Glass Installation in Utah | Example Glass";
    routes[`${SITE}/services`] = { body: page({ title: long, description: "One.", canonical: `${SITE}/services` }) };
    routes[`${SITE}/contact`] = { body: page({ title: "Privacy | Example Glass", description: "Two.", canonical: `${SITE}/contact` }) };
    const result = find((await check(routes)).report, "3.9", "Titles");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain(`is ${long.length} characters`);
    expect(result.detail).toContain('"Privacy | Example Glass" is the title of /contact and /privacy');
  });

  it("reads the page's title, not an SVG icon's", async () => {
    const { report } = await check(healthySite());
    expect(find(report, "3.9", "Titles").detail).not.toContain("menu icon");
  });

  it("fails a missing and a shared description", async () => {
    const routes = healthySite();
    routes[`${SITE}/services`] = { body: page({ title: "Services | Example Glass", description: null, canonical: `${SITE}/services` }) };
    routes[`${SITE}/contact`] = { body: page({ title: "Contact | Example Glass", canonical: `${SITE}/contact` }) };
    routes[`${SITE}/privacy`] = { body: page({ title: "Privacy | Example Glass", canonical: `${SITE}/privacy`, body: "We count visits without cookies." }) };
    const result = find((await check(routes)).report, "3.9", "descriptions");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("/services has none");
    expect(result.detail).toContain("/contact and /privacy share one");
  });

  it("fails two h1s and none, ignoring an h1 inside a script", async () => {
    const routes = healthySite();
    routes[`${SITE}/services`] = { body: page({ title: "Services | Example Glass", description: "S.", canonical: `${SITE}/services`, h1s: 2 }) };
    routes[`${SITE}/contact`] = { body: page({ title: "Contact | Example Glass", description: "C.", canonical: `${SITE}/contact`, h1s: 0 }) };
    const result = find((await check(routes)).report, "3.9", "h1");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toBe("/services has 2; /contact has 0.");
  });

  it("with --all-titles, checks every sitemap page's title, not just the sample", async () => {
    const routes = healthySite();
    const paths = Array.from({ length: 12 }, (_, i) => `/page-${i}`);
    routes[`${SITE}/sitemap.xml`] = { body: sitemap(["/", "/services", "/contact", "/privacy", ...paths]), headers: { "content-type": "application/xml" } };
    for (const [i, path] of paths.entries()) routes[`${SITE}${path}`] = { body: page({ title: `Page ${i} | Example Glass`, canonical: `${SITE}${path}` }) };
    const { report, calls } = await check(routes, { sample: 3, allTitles: true });
    const result = find(report, "3.9", "Every sitemap page's title");
    expect(result.status).toBe("PASS");
    expect(result.detail).toContain("All 16 sitemap pages' titles");
    // Each of the 12 extra pages is read exactly once, whether that happens
    // during the sample or the all-titles pass: no page is fetched twice.
    const pageRequests = calls.filter((call) => paths.some((path) => call.url === `${SITE}${path}`));
    expect(pageRequests.length).toBe(paths.length);
    // The sample-based 3.9 line is unaffected: still just the sample.
    expect(find(report, "3.9", "Titles present").status).toBe("PASS");
  });

  it("with --all-titles, fails a long or duplicate title anywhere in the sitemap, past the sample", async () => {
    const routes = healthySite();
    const long = "Shower Doors, Mirrors, Railings and Glass Installation Across All of Utah";
    routes[`${SITE}/sitemap.xml`] = { body: sitemap(["/", "/services", "/contact", "/privacy", "/far-page"]) };
    routes[`${SITE}/far-page`] = { body: page({ title: long, canonical: `${SITE}/far-page` }) };
    const result = find((await check(routes, { sample: 1, allTitles: true })).report, "3.9", "Every sitemap page's title");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain(`/far-page: "${long}" is ${long.length} characters`);
  });

  it("fails an image with no alt, and lists alt=\"\" for a person to judge", async () => {
    const routes = healthySite();
    routes[`${SITE}/services`] = {
      body: page({ title: "Services | Example Glass", description: "S.", canonical: `${SITE}/services`, images: ['<img src="/a.jpg">', '<img src="/b.jpg" alt="">', '<img src="/c.jpg" alt>'] }),
    };
    const { report } = await check(routes);
    const missing = find(report, "3.11", "has an alt");
    expect(missing.status).toBe("FAIL");
    expect(missing.detail).toContain("/services: 1");
    const empty = find(report, "3.11", "decorative");
    expect(empty.status).toBe("MANUAL");
    expect(empty.detail).toContain("/services: 2");
  });
});

describe("step 3.14: crawlers reach the public pages (no auth middleware redirect loop)", () => {
  it("passes when the home page answers 200 to Googlebot's User-Agent with no cookies", async () => {
    const { report } = await check(healthySite());
    expect(find(report, "3.14").status).toBe("PASS");
  });

  it("fails when Googlebot's own User-Agent gets redirected — an earlier app's bug (Clerk's matcher ran on every route)", async () => {
    const routes = healthySite();
    const { fetchImpl: baseFetch } = fakeFetch(routes);
    /** @type {import("../lib/http.mjs").FetchLike} */
    const fetchImpl = async (url, init) => {
      if (url === `${SITE}/` && (init.headers["user-agent"] ?? "").includes("Googlebot")) {
        return new Response(null, { status: 307, headers: { location: `${SITE}/sign-in` } });
      }
      return baseFetch(url, init);
    };
    const report = await runDoctor({ url: SITE, fetchImpl, resolveTxt: fakeDns(HEALTHY_DNS).resolveTxt, now: () => NOW });
    const result = find(report, "3.14");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("307");
    expect(result.detail).toContain("/sign-in");
    expect(result.next).toContain("auth/session middleware");
  });
});

describe("step 3.15: no two pages share a title, h1 or description", () => {
  it("passes on the healthy site", async () => {
    const { report } = await check(healthySite());
    expect(find(report, "3.15").status).toBe("PASS");
  });

  it("fails when two different pages share a title and description — one shop's /areas/{slug} duplicating /services/{slug}", async () => {
    const routes = healthySite();
    const shared = { title: "Frameless Shower Doors | Example Glass", description: "Frameless shower doors, measured and installed by Example Glass." };
    routes[`${SITE}/services`] = { body: page({ ...shared, canonical: `${SITE}/services` }) };
    routes[`${SITE}/contact`] = { body: page({ ...shared, canonical: `${SITE}/contact` }) };
    const result = find((await check(routes)).report, "3.15");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain('title "frameless shower doors | example glass" on /services and /contact');
    expect(result.detail).toContain("description");
    expect(result.next).toContain("404 or noindex");
  });

  it("treats two titles as the same once case is normalized, even though 3.9 (exact match only) would not", async () => {
    const routes = healthySite();
    routes[`${SITE}/services`] = { body: page({ title: "Shower Doors in Provo", description: "One.", canonical: `${SITE}/services` }) };
    routes[`${SITE}/contact`] = { body: page({ title: "SHOWER DOORS IN PROVO", description: "Two.", canonical: `${SITE}/contact` }) };
    const { report } = await check(routes);
    expect(find(report, "3.9", "Titles").status).toBe("PASS");
    expect(find(report, "3.15").status).toBe("FAIL");
  });
});

describe("step 3.5: llms.txt", () => {
  it("fails a 404", async () => {
    const routes = healthySite();
    delete routes[`${SITE}/llms.txt`];
    expect(find((await check(routes)).report, "3.5").detail).toContain("answered 404");
  });

  it("fails a catch-all page answering 200 with HTML", async () => {
    const routes = healthySite();
    routes[`${SITE}/llms.txt`] = { body: page({}) };
    expect(find((await check(routes)).report, "3.5").detail).toContain("web page");
  });
});

describe("steps 3.6 and 3.7: the business in structured data", () => {
  /** @param {unknown[] | string[] | null} jsonLd */
  const withJsonLd = (jsonLd) => {
    const routes = healthySite();
    routes[`${SITE}/`] = { body: page({ title: "Example Glass: Shower Doors in Utah", canonical: `${SITE}/`, jsonLd, head: '<meta name="google-site-verification" content="x">' }) };
    return routes;
  };

  it("fails a business with no telephone", async () => {
    const business = structuredClone(BUSINESS);
    delete (/** @type {Record<string, unknown>} */ (business["@graph"][0])).telephone;
    const result = find((await check(withJsonLd([business]))).report, "3.6");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("missing telephone");
  });

  it("is MANUAL with no alternateName: never invent one", async () => {
    const business = structuredClone(BUSINESS);
    delete (/** @type {Record<string, unknown>} */ (business["@graph"][0])).alternateName;
    const result = find((await check(withJsonLd([business]))).report, "3.7");
    expect(result.status).toBe("MANUAL");
    expect(result.detail).toContain("never invent one");
  });

  it("fails no JSON-LD, and a block that does not parse", async () => {
    expect(find((await check(withJsonLd(null))).report, "3.6").detail).toBe("The home page has no JSON-LD.");
    expect(find((await check(withJsonLd(['{"@type": "LocalBusiness",']))).report, "3.6").detail).toContain("do not parse");
  });

  it("fails JSON-LD with no business node", async () => {
    const result = find((await check(withJsonLd([{ "@type": "WebSite", name: "Example" }]))).report, "3.6");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("no business node");
  });

  it("is MANUAL for an Organization or an online store, address or not (one store's OnlineStore has no phone)", async () => {
    expect(find((await check(withJsonLd([{ "@type": "OnlineStore", name: "Card Shop", url: SITE }]))).report, "3.6").status).toBe("MANUAL");
    const withAddress = { "@type": "OnlineStore", name: "Card Shop", url: SITE, address: { "@type": "PostalAddress", addressRegion: "UT" } };
    const result = find((await check(withJsonLd([withAddress]))).report, "3.6");
    expect(result.status).toBe("MANUAL");
    expect(result.detail).toContain("not a local business type");
  });

  it("prefers the local business over a plain Organization on the same page", async () => {
    const graph = { "@graph": [{ "@type": "Organization", name: "Example Group", url: SITE }, ...BUSINESS["@graph"]] };
    expect(find((await check(withJsonLd([graph]))).report, "3.6").status).toBe("PASS");
  });
});

describe("steps 1.3 and 1.4: Search Console verification", () => {
  it("fails with no TXT record, as an owner step", async () => {
    const result = find((await check(healthySite(), { dns: {} })).report, "1.3", "DNS");
    expect(result.status).toBe("FAIL");
    expect(result.who).toBe("owner");
  });

  it("is MANUAL when DNS itself fails", async () => {
    expect(find((await check(healthySite(), { dns: { "example.com": { code: "ESERVFAIL" } } })).report, "1.3", "DNS").status).toBe("MANUAL");
  });

  it("looks up the bare domain, never the www name", async () => {
    const { lookups } = await check(healthySite());
    expect(lookups).toEqual(["example.com"]);
  });

  it("fails with no verification meta tag", async () => {
    const routes = healthySite();
    routes[`${SITE}/`] = { body: page({ title: "Example Glass: Shower Doors in Utah", canonical: `${SITE}/`, jsonLd: [BUSINESS] }) };
    expect(find((await check(routes)).report, "1.4").status).toBe("FAIL");
  });
});

describe("step 4.6: the privacy page", () => {
  it("fails a privacy page that never mentions the analytics", async () => {
    const routes = healthySite();
    routes[`${SITE}/privacy`] = { body: page({ title: "Privacy | Example Glass", description: "Privacy.", canonical: `${SITE}/privacy`, body: "<p>We keep your email.</p>" }) };
    expect(find((await check(routes)).report, "4.6").status).toBe("FAIL");
  });

  it("fails when there is no privacy page", async () => {
    const routes = healthySite();
    delete routes[`${SITE}/privacy`];
    routes[`${SITE}/sitemap.xml`] = { body: sitemap(["/", "/services"]) };
    expect(find((await check(routes)).report, "4.6").detail).toContain("No privacy page");
  });
});

describe("step 3.8: a preview deployment", () => {
  const PREVIEW = "https://example-git-branch.vercel.app";

  it("passes a preview that is closed everywhere", async () => {
    const routes = healthySite();
    routes[`${PREVIEW}/`] = { body: page({ head: '<meta name="robots" content="noindex, nofollow">' }) };
    routes[`${PREVIEW}/robots.txt`] = { body: "User-agent: *\nDisallow: /\n" };
    routes[`${PREVIEW}/sitemap.xml`] = { body: "<urlset></urlset>" };
    const result = find((await check(routes, { preview: PREVIEW })).report, "3.8");
    expect(result.status).toBe("PASS");
  });

  it("passes a preview behind deployment protection", async () => {
    const routes = healthySite();
    for (const path of ["/", "/robots.txt", "/sitemap.xml", "/llms.txt"]) routes[`${PREVIEW}${path}`] = { status: 401, body: "Authentication required" };
    expect(find((await check(routes, { preview: PREVIEW })).report, "3.8").status).toBe("PASS");
  });

  it("fails a preview that serves production's files", async () => {
    const routes = healthySite();
    routes[`${PREVIEW}/`] = { body: page({}) };
    routes[`${PREVIEW}/robots.txt`] = { body: "User-agent: *\nAllow: /\n" };
    routes[`${PREVIEW}/sitemap.xml`] = { body: sitemap(["/"]) };
    routes[`${PREVIEW}/llms.txt`] = { body: "# Example\n" };
    const result = find((await check(routes, { preview: PREVIEW })).report, "3.8");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("the home page has no noindex");
    expect(result.detail).toContain("robots.txt lets Googlebot in");
    expect(result.detail).toContain("the sitemap lists 1 addresses");
    expect(result.detail).toContain("llms.txt is served");
  });
});
