// @ts-check
//
// A healthy site and a healthy project, each a plain object a test changes one
// thing in. Nothing here touches the network: `fakeFetch` answers from a map,
// `fakeDns` from another, and projects are temporary folders.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const NOW = Date.parse("2026-12-03T12:00:00Z");
export const SITE = "https://www.example.com";

/**
 * @typedef {{ status?: number, headers?: Record<string, string>, body?: string }} Route
 * @typedef {Record<string, Route | Error>} Routes
 */

/**
 * @param {{
 *   title?: string,
 *   description?: string | null,
 *   canonical?: string | null,
 *   h1s?: number,
 *   images?: string[],
 *   jsonLd?: unknown[] | string[] | null,
 *   head?: string,
 *   body?: string,
 * }} options
 */
export function page(options) {
  const {
    title = "Example Glass",
    description = "Example Glass installs frameless shower doors and mirrors across Utah County.",
    canonical = null,
    h1s = 1,
    images = ['<img src="/door.jpg" alt="A frameless shower door">'],
    jsonLd = null,
    head = "",
    body = "",
  } = options;
  const blocks = (jsonLd ?? []).map((block) => `<script type="application/ld+json">${typeof block === "string" ? block : JSON.stringify(block)}</script>`);
  return [
    "<!DOCTYPE html><html><head>",
    `<title>${title}</title>`,
    description === null ? "" : `<meta name="description" content="${description}">`,
    canonical === null ? "" : `<link rel="canonical" href="${canonical}">`,
    head,
    "</head><body>",
    '<svg><title>menu icon</title></svg>',
    // The first h1 echoes the page's own title (already unique per call in
    // every fixture below), so a duplicate-content check (3.15) sees real
    // pages as distinct; a second or further one (h1s > 1, used only to test
    // the "more than one h1" case) stays a generic placeholder.
    Array.from({ length: h1s }, (_, i) => `<h1>${i === 0 ? title : `Heading ${i + 1}`}</h1>`).join(""),
    images.join(""),
    '<a href="/privacy">Privacy</a> <a href="/services">Services</a>',
    body,
    ...blocks,
    '<script>self.__next_f.push(["<h1>not a heading</h1>"])</script>',
    "</body></html>",
  ].join("");
}

export const BUSINESS = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "HomeAndConstructionBusiness",
      "@id": `${SITE}/#localbusiness`,
      name: "Example Glass",
      alternateName: ["Example Glass and Metal"],
      url: `${SITE}/`,
      telephone: "+1 801 555 0100",
      address: { "@type": "PostalAddress", streetAddress: "1 Main St", addressLocality: "Springfield", addressRegion: "UT", addressCountry: "US" },
    },
    { "@type": "WebSite", "@id": `${SITE}/#website`, url: `${SITE}/`, name: "Example Glass" },
  ],
};

export const ROBOTS = [
  "User-agent: *",
  "Allow: /",
  "Disallow: /admin$",
  "Disallow: /admin/",
  "Disallow: /admin?",
  "",
  "User-agent: GPTBot",
  "User-agent: ClaudeBot",
  "User-agent: PerplexityBot",
  "User-agent: OAI-SearchBot",
  "Allow: /",
  "Disallow: /admin$",
  "",
  `Sitemap: ${SITE}/sitemap.xml`,
].join("\n");

/** @param {string[]} paths @param {string} [lastmod] */
export function sitemap(paths, lastmod = "2026-11-30") {
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths
    .map((path) => `<url><loc>${path.startsWith("http") ? path : `${SITE}${path}`}</loc><lastmod>${lastmod}</lastmod></url>`)
    .join("")}</urlset>`;
}

/** The healthy site, as a map of address → answer. */
export function healthySite() {
  /** @type {Routes} */
  const routes = {
    "https://example.com/": { status: 308, headers: { location: `${SITE}/` } },
    [`${SITE}/`]: {
      body: page({
        title: "Example Glass: Shower Doors in Utah",
        canonical: `${SITE}/`,
        jsonLd: [BUSINESS],
        head: '<meta name="google-site-verification" content="abc123"><meta name="robots" content="index, follow">',
        // Phase 10: proof on the page, and somewhere to leave an email.
        body: '<blockquote>"They measured on Monday and installed on Friday." Jane, Springfield</blockquote><form><label for="email">Email</label><input id="email" type="email" name="email"></form><footer><button type="button">Your privacy choices</button></footer>',
      }),
    },
    [`${SITE}/robots.txt`]: { body: ROBOTS, headers: { "content-type": "text/plain" } },
    [`${SITE}/sitemap.xml`]: { body: sitemap(["/", "/services", "/contact", "/privacy"]), headers: { "content-type": "application/xml" } },
    [`${SITE}/services`]: {
      body: page({ title: "Services | Example Glass", description: "Shower doors, mirrors and railings, measured and installed by Example Glass.", canonical: `${SITE}/services` }),
    },
    [`${SITE}/contact`]: {
      body: page({ title: "Contact | Example Glass", description: "Call, text or send a message to Example Glass for a free measurement visit.", canonical: `${SITE}/contact` }),
    },
    [`${SITE}/privacy`]: {
      body: page({
        title: "Privacy | Example Glass",
        description: "What Example Glass collects from visitors to this site, and what it never does.",
        canonical: `${SITE}/privacy`,
        body: "<p>We count visits without cookies.</p><p>With your OK, Meta and Google ad tags learn which ads led to a visit or a sale. Turn them off under Your privacy choices.</p>",
      }),
    },
    [`${SITE}/llms.txt`]: { body: `# Example Glass\n\n> Shower doors and mirrors in Utah.\n\n## Pages\n- [Services](${SITE}/services): what we install\n` },
  };
  return routes;
}

/**
 * A fetch that answers from `routes` (404 for anything else) and records every call.
 * @param {Routes} routes
 */
export function fakeFetch(routes) {
  /** @type {{ url: string, method: string, redirect: string }[]} */
  const calls = [];
  /** @type {import("../lib/http.mjs").FetchLike} */
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, redirect: init.redirect });
    const route = routes[url];
    if (route instanceof Error) throw route;
    const status = route?.status ?? (route ? 200 : 404);
    const body = route ? (route.body ?? "") : "Not found";
    return new Response(status === 204 || status === 304 ? null : body, { status, headers: route?.headers ?? { "content-type": "text/html" } });
  };
  return { fetchImpl, calls };
}

/**
 * A DNS TXT lookup that answers from a map; a missing name is ENODATA.
 * @param {Record<string, string[][] | { code: string }>} records
 */
export function fakeDns(records) {
  /** @type {string[]} */
  const lookups = [];
  /** @param {string} name */
  const resolveTxt = async (name) => {
    lookups.push(name);
    const answer = records[name];
    if (!answer) throw Object.assign(new Error(`queryTxt ENODATA ${name}`), { code: "ENODATA" });
    if (!Array.isArray(answer)) throw Object.assign(new Error(`queryTxt ${answer.code} ${name}`), { code: answer.code });
    return answer;
  };
  return { resolveTxt, lookups };
}

export const HEALTHY_DNS = { "example.com": [["v=spf1 -all"], ["google-site-verification=", "abc123"]] };

/** The healthy project, as relative path → contents. */
export function healthyProject() {
  /** @type {Record<string, string>} */
  const files = {
    "package.json": JSON.stringify({
      name: "example",
      dependencies: { "@adminigloo/seo": "0.4.0", "@adminigloo/seo-reports": "0.3.1", "@adminigloo/analytics": "0.5.0", "@adminigloo/audience": "0.3.0" },
    }),
    ".npmrc": "@adminigloo:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}\n",
    "vercel.json": JSON.stringify({ crons: [{ path: "/api/cron/daily", schedule: "0 0 * * *" }] }),
    "docs/seo/baseline-2026-12-01.md": "# Search baseline, 2026-12-01\n",
    "src/seo/site.ts": 'import { defineSite, definePaths } from "@adminigloo/seo";\nexport const site = defineSite({});\n',
    "src/app/layout.tsx": 'import { siteMetadata } from "@adminigloo/seo";\nexport const metadata = siteMetadata(site);\nexport default function RootLayout({ children }) { return <html><body>{children}</body></html>; }\n',
    "src/app/(marketing)/layout.tsx": 'import { SiteBeacon } from "@/components/SiteBeacon";\nimport { SiteAds } from "@/components/SiteAds";\nexport default function Layout({ children }) { return <>{children}<SiteBeacon /><SiteAds /></>; }\n',
    "src/components/SiteAds.tsx": '"use client";\nimport { AdTags, PrivacyChoicesLink } from "@adminigloo/analytics/ads";\nexport function SiteAds() { return <><AdTags meta={process.env.NEXT_PUBLIC_META_PIXEL_ID} /><PrivacyChoicesLink /></>; }\n',
    "src/components/OrderConfirmed.tsx": '"use client";\nimport { AdConversion } from "@adminigloo/analytics/ads";\nexport function OrderConfirmed({ order }) { return <AdConversion kind="purchase" value={order.total} currency="USD" eventId={order.number} />; }\n',
    "src/app/admin/seo/page.tsx": 'import { MarketReadiness } from "@adminigloo/analytics/dashboard";\nexport default function Seo({ checks }) { return <MarketReadiness checks={checks} />; }\n',
    "src/components/SiteBeacon.tsx": '"use client";\nimport { AnalyticsBeacon } from "@adminigloo/analytics/client";\nexport function SiteBeacon() { return <AnalyticsBeacon />; }\n',
    "src/app/(marketing)/page.tsx": 'import { pageMetadata } from "@adminigloo/seo";\nexport const metadata = pageMetadata(site, { path: "/", title: "Home", description: "x" });\nexport default function Home() { return <h1>Home</h1>; }\n',
    "src/app/(marketing)/estimate/page.tsx": '"use client";\nexport default function Estimate() { return <h1>Estimate</h1>; }\n',
    "src/app/(marketing)/estimate/layout.tsx": 'export const metadata = pageMetadata(site, { path: "/estimate", title: "Estimate", description: "x" });\nexport default function L({ children }) { return children; }\n',
    "src/app/(marketing)/privacy/page.tsx": 'export const metadata = pageMetadata(site, { path: "/privacy", title: "Privacy", description: "x" });\nexport default function P() { return <p>We count visits without cookies. With your OK, Meta and Google ad tags learn which ads led to a sale.</p>; }\n',
    "src/app/(marketing)/old-page/page.tsx": 'import { permanentRedirect } from "next/navigation";\nexport default function Old() { permanentRedirect("/"); }\n',
    "src/app/admin/page.tsx": "export default function Admin() { return <h1>Admin</h1>; }\n",
    "src/app/sign-in/page.tsx": "export default function SignIn() { return <h1>Sign in</h1>; }\n",
    "src/app/robots.ts": 'import { robotsPolicy } from "@adminigloo/seo";\nexport default function robots() { return robotsPolicy(site, { crawlers }); }\n',
    "src/app/sitemap.ts": 'import { sitemapEntries, toNextSitemap } from "@adminigloo/seo";\nexport default async function sitemap() { return toNextSitemap(sitemapEntries(site, rows.map((r) => ({ url: r.path, lastModified: new Date(r.updatedAt) })))); }\n',
    "src/app/llms.txt/route.ts": 'export function GET() { return llmsResponse(llmsTxt(site, registry())); }\n',
    "src/app/llms-full.txt/route.ts": 'export function GET() { return llmsResponse(llmsFullTxt(site, registry())); }\n',
    "src/app/api/cron/daily/route.ts": "export async function GET() { try { await analytics.runMaintenance({ timeZone: \"America/Denver\" }); } catch (e) { log(e); } }\n",
    "src/middleware.ts": "// classifyCrawler, then record it\nexport function middleware(req) { const key = indexNowKeyFile(process.env.INDEXNOW_KEY); after(() => analytics.recordCrawlerHit({ path })); }\n",
    "src/server/leads.ts": "export async function saveLead() { await analytics.recordConversion({ name: \"lead\" }); }\n",
    "src/server/gsc.ts": "const email = process.env.GSC_SERVICE_ACCOUNT_EMAIL; const key = process.env.GSC_PRIVATE_KEY; const property = process.env.GSC_PROPERTY;\n",
  };
  return files;
}

/**
 * A project that predates the kit, or never installed it (two earlier
 * apps): no `@adminigloo/*` package anywhere in package.json, and its own
 * hand-rolled equivalent of every kit-only check instead.
 */
export function nonKitProject() {
  /** @type {Record<string, string>} */
  const files = {
    "package.json": JSON.stringify({ name: "example", dependencies: { next: "16.0.0", react: "19.0.0" } }),
    "vercel.json": JSON.stringify({ crons: [{ path: "/api/cron/daily", schedule: "0 0 * * *" }] }),
    "docs/seo/baseline-2026-12-01.md": "# Search baseline, 2026-12-01\n",
    "src/app/layout.tsx": "export default function RootLayout({ children }) { return <html><body>{children}</body></html>; }\n",
    "src/app/(marketing)/layout.tsx": 'import { Beacon } from "@/components/Beacon";\nexport default function Layout({ children }) { return <>{children}<Beacon /></>; }\n',
    "src/components/Beacon.tsx": '"use client";\nimport { useEffect } from "react";\nexport function Beacon() { useEffect(() => { fetch("/api/track/pageview", { method: "POST" }); }, []); return null; }\n',
    "src/app/(marketing)/page.tsx": 'export const metadata = { title: "Home | Example" };\nexport default function Home() { return <h1>Home</h1>; }\n',
    "src/app/(marketing)/privacy/page.tsx":
      'export const metadata = { title: "Privacy | Example" };\nexport default function P() { return <p>We count visits without cookies. With your OK, Meta and Google ad tags learn which ads led to a sale.</p>; }\n',
    "src/app/admin/page.tsx": "export default function Admin() { return <h1>Admin</h1>; }\n",
    "src/app/robots.ts":
      'export default function robots() {\n  return {\n    rules: [\n      { userAgent: "*", disallow: ["/admin"] },\n      { userAgent: "GPTBot", disallow: "/" },\n      { userAgent: "ClaudeBot", disallow: "/" },\n      { userAgent: "PerplexityBot", disallow: "/" },\n      { userAgent: "OAI-SearchBot", disallow: "/" },\n    ],\n    sitemap: "https://example.com/sitemap.xml",\n  };\n}\n',
    "src/app/sitemap.ts":
      'export default async function sitemap() {\n  const rows = await getPages();\n  return [\n    { url: "https://example.com/", lastModified: new Date(rows[0].updatedAt) },\n    { url: "https://example.com/privacy", lastModified: new Date(rows[1].updatedAt) },\n  ];\n}\n',
    "src/app/llms.txt/route.ts": 'export function GET() { return new Response("# Example\\n\\n> About\\n", { headers: { "content-type": "text/plain" } }); }\n',
    "src/app/llms-full.txt/route.ts": 'export function GET() { return new Response("# Example (full)\\n", { headers: { "content-type": "text/plain" } }); }\n',
    "src/app/api/cron/daily/route.ts": 'export async function GET() { await cleanupOldSessions(); return new Response("ok"); }\n',
    "src/middleware.ts":
      'const CRAWLERS = ["Googlebot", "Bingbot", "GPTBot", "ClaudeBot", "PerplexityBot", "OAI-SearchBot"];\nexport function middleware(req) {\n  const ua = req.headers.get("user-agent") ?? "";\n  if (CRAWLERS.some((name) => ua.includes(name))) void logCrawlerHit({ path: req.nextUrl.pathname, ua });\n}\n',
    "src/components/LeadForm.tsx": '"use client";\nexport function LeadForm() {\n  // A hand-rolled stand-in for the kit recordConversion call.\n  function handleSubmit() { trackConversion({ kind: "lead" }); }\n  return null;\n}\n',
    "public/0123456789abcdef0123456789abcdef.txt": "0123456789abcdef0123456789abcdef\n",
    "scripts/indexnow-submit.mjs": 'export async function submit(urls) {\n  return fetch("https://api.indexnow.org/indexnow", { method: "POST", body: JSON.stringify({ urls }) });\n}\n',
    "src/server/gsc.ts": "const email = process.env.GSC_SERVICE_ACCOUNT_EMAIL; const key = process.env.GSC_PRIVATE_KEY; const property = process.env.GSC_PROPERTY;\n",
  };
  return files;
}

/** @type {string[]} */
const made = [];

/**
 * Write a project to a fresh temporary folder.
 * @param {Record<string, string | null>} files  null leaves a file out
 */
export function makeProject(files) {
  const root = mkdtempSync(join(tmpdir(), "seo-doctor-"));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) continue;
    const path = join(root, ...rel.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

export function removeProjects() {
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true });
}

/**
 * The results for one step whose title contains `title`.
 * @param {{ results: import("../lib/steps.mjs").Result[] }} report
 * @param {string} step
 * @param {string} [title]
 */
export function find(report, step, title = "") {
  const found = report.results.filter((result) => result.step === step && result.title.includes(title));
  if (found.length === 0) throw new Error(`no result for ${step} "${title}" in ${report.results.map((r) => `${r.step} ${r.title}`).join(" | ")}`);
  return /** @type {import("../lib/steps.mjs").Result} */ (found[0]);
}
