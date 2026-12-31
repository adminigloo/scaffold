# @adminigloo/seo

> **Part of the SEO & AEO bundle.** "Add SEO from the igloo" means all of `@adminigloo/seo`, `@adminigloo/seo-reports`, `@adminigloo/analytics` with `@adminigloo/audience`, the Search Console pull (not packaged yet) and the "SEO & AEO" admin report. See [docs/seo-bundle.md](../../docs/seo-bundle.md) before installing any one of them.

Everything a search engine and an answer engine read from your site, built from one site definition and one path list, with no database.

- **Page metadata** whose canonical is always the page itself, with the brand in the title exactly once and a complete share card on every page.
- **Structured data** (schema.org JSON-LD) from 18 typed builders, linked by `@id` into one `@graph`, escaped so a value can never close the script tag. By default each builder refuses what Google's rich result for its type would report as invalid.
- **robots.txt** from the path list and the same AI-bot list `@adminigloo/analytics` counts crawlers with: allow or refuse AI training, AI search and assistants separately. Everything is blocked off production.
- **Sitemaps** with real last-modified dates (never "now"), images and language alternates. They split into a sitemap index past 50,000 URLs or 50 MB.
- **llms.txt and llms-full.txt** from your own content registry (pages, pricing, how it works, FAQ), with byte budgets.
- **IndexNow**, so Bing and the other participating engines hear about a page the moment it is published.
- **A share-image template** for `next/og`.
- **A catalog feed** (0.7) for Meta Commerce Manager, Instagram Shop and Google Merchant Center, from products your own query already has.

**0.2: every business's public pages on one site.** A platform where each company has pages at `/t/{web address}` lists them in its sitemap with their own canonical addresses and LocalBusiness details, and keeps every company's token pages out with one `*` rule (`/t/*/quote`). See [Every company's public pages](#every-companys-public-pages-02).

The path list is the one source for robots.txt, the noindex header and meta tag, the sitemap, llms.txt and IndexNow. A path the list calls private or noindex is never listed, never announced and never blocked by accident somewhere else.

No tables, so nothing can clash with an app's own (one consumer app already has `aeo_queries`, `analytics_sessions` and the rest).

| Entry | What it is | Runs |
| --- | --- | --- |
| `@adminigloo/seo` | Every builder. No React, no Next, no Node APIs: pure functions that return plain objects and strings | Server or edge |
| `@adminigloo/seo/react` | `<JsonLd data={…} />`. Server-safe: no hooks, no `"use client"` | Server Component (or client) |
| `@adminigloo/seo/og` | `ShareImage`, `shareImageResponse`, `loadFont`. Imports `next/og` | Edge or Node route |
| `@adminigloo/seo/catalog-feed` | `toCatalogRow`, `toCatalogCsv`. No React, no Next, no Node APIs — pure | Server or edge route |
| `@adminigloo/seo/testing` | No-network helpers your own vitest suite calls: `checkNapConsistency`, `metadataFits` and friends. Never imported by app code | Your test suite |

## What each install gets you

| You install / import | You get | You wire yourself |
| --- | --- | --- |
| `@adminigloo/seo` | `defineSite`, `definePaths`, `isIndexable`; `pageMetadata` / `siteMetadata`; the JSON-LD builders, `graph`, `serializeJsonLd`, `unresolvedRefs`; `robotsPolicy` / `robotsTxt` / `robotsHeader`; `sitemapEntries`, `toNextSitemap`, `buildSitemaps`; `llmsTxt` / `llmsFullTxt`; `submitUrls` / `indexNowKeyFile` | One `site.ts` (your URL, name, share image, path list, `indexable`). Then one line per Next metadata file: `app/robots.ts`, `app/sitemap.ts`, `generateMetadata` on each page, `app/llms.txt/route.ts`, `app/llms-full.txt/route.ts`. One `X-Robots-Tag` line in your proxy. The content registry (from the lists your pages already render). `INDEXNOW_KEY`, the key-file route and a `submitUrls` call where you publish |
| `+ @adminigloo/analytics` (if the app runs it) | robots.txt that follows the installed analytics' bot list exactly | Pass analytics' list as `robotsPolicy(site, { crawlers })` (section 3) |
| `+ ./react` | `<JsonLd/>` | Put it in your layout (Organization, WebSite) and on each page (that page's graph) |
| `+ ./og` | A 1200×630 share card with brand, eyebrow, title, description, badge, footer, an optional hero image and an optional gradient background; fonts fetched once (or passed as bytes), falling back to the default font | `app/og.png/route.ts` for the site's card, at a fixed address `defineSite({ image })` can name (0.3), and a route's own `opengraph-image.tsx` for a page's card, with your colours and font |
| `+ ./catalog-feed` | `toCatalogRow` / `toCatalogCsv`: one CSV both Meta and Google Merchant Center read, from items your own product query built (0.7) | A feed route (`app/feeds/catalog.csv/route.ts`), your own `CatalogFeedItem` mapping, and pasting the URL into Commerce Manager / Merchant Center once |

### Not included

- **Audits.** Crawling your sitemap and scoring titles, canonicals, robots and llms.txt is `@adminigloo/seo-reports`.
- **Search Console.** The nightly import of clicks, impressions and positions will be `@adminigloo/search-console` (planned, not built yet).
- **Citation tracking.** Asking ChatGPT, Claude, Perplexity and Gemini whether they cite you is `@adminigloo/aeo` (per company: the next chunk).
- **A company's own website.** The package describes pages this site serves. A company's site on Wix or WordPress has its own SEO; its visits can be counted with `@adminigloo/analytics` 0.3's snippet.
- **Content writing.** The package writes structure: titles, tags, links, headings. Every sentence (descriptions, summaries, answers, plan copy) comes from your app. It writes no prose about your product.
- **Crawler logging.** Counting which bots read which pages is `@adminigloo/analytics` (its `./crawlers` list is the one this package's robots.txt is built from).
- **Redirects.** www → bare domain, old slugs and permanent redirects are your host's and your router's.
- **A web app manifest, icons and verification tags.** Use Next's own `manifest.ts`, `icon.tsx` and `metadata.verification`.
- **Routes, cron or a database.** Every function is called from your own route handlers, proxy and publish code.
- **A promise of rich results.** By default the builders refuse what Google would report as an invalid item. Whether Google then shows a rich result is Google's call (FAQ results are limited to government and health sites, HowTo results are gone, the sitelinks search box is retired, Speakable is a news beta). Answer engines read all of it.

## Install

The package is private, published to GitHub Packages. Add the scope to your project's `.npmrc` (commit this line, it holds no secret):

```
@adminigloo:registry=https://npm.pkg.github.com
```

Your token goes in your **user-level** `~/.npmrc`, never in the repo:

```
//npm.pkg.github.com/:_authToken=<a GitHub token with read:packages>
```

```bash
npm install @adminigloo/seo@0.2.0   # pin exactly
```

Peer dependencies, both optional: `react ^18 || ^19` for `./react` and `./og`; `next ^14 || ^15 || ^16` for `./og`. The core entry needs neither, and the package has no runtime dependencies at all. It is vendorable as a tarball (`pnpm pack`).

Environment: `INDEXNOW_KEY` (8 to 128 letters, digits or dashes, e.g. `openssl rand -hex 16`), only if you use IndexNow.

## Wiring it into a Next app

### 1. The site, once

A puzzle-events app's lists (here called Acme Hunts), from its own `lib/seo/marketing-paths.ts`:

```ts
// src/seo/site.ts
import { defineSite, definePaths, isIndexable } from "@adminigloo/seo";
import { MARKETING_PATHS, NOINDEX_PREFIXES } from "@/lib/seo/marketing-paths";

const SIGN_IN = ["/sign-in", "/sign-up"];

export const paths = definePaths({
  // Pages you want found: /, /how-it-works, /pricing, /templates, /join and the rest of
  // MARKETING_PATHS. Add `lastModified` where the content's date is known.
  public: MARKETING_PATHS,
  // No crawler should fetch or index these: disallowed in robots.txt AND sent noindex.
  // /admin, /dashboard, /events, /staff, /setup, /play, /e, /api, /sso-callback, /qr,
  // /invite, /dev, /settings, /event-builder, /shared. The "/x/" and "/x" pairs are fine.
  private: NOINDEX_PREFIXES.filter((path) => !SIGN_IN.includes(path)),
  // A crawler may fetch these but should not list them. NOT disallowed, so the noindex is seen.
  noindex: SIGN_IN,
});

export const site = defineSite({
  // A build without the variable (CI) still loads; isIndexable() refuses it.
  url: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  name: "Acme Hunts",
  description: "Host puzzle events for any occasion. Guests join with a QR code and race the leaderboard on their phones.",
  // A FIXED address (section 7): Next 16 serves a root opengraph-image.tsx under a hashed name.
  image: { url: "/og.png", width: 1200, height: 630, alt: "Acme Hunts" },
  twitter: { site: "@acmehunts" },
  paths,
  // PRODUCTION ONLY. Never NODE_ENV: it is "production" in every build, previews included.
  indexable: isIndexable({
    env: process.env.VERCEL_ENV,
    host: process.env.NEXT_PUBLIC_APP_URL,
    productionHosts: ["acmehunts.example.com"],
  }),
});
```

- **`indexable` is required**, so the decision is always made on purpose. It is the one value behind the robots meta tag, the `X-Robots-Tag` header, robots.txt, the sitemap, llms.txt and IndexNow, so they can never disagree. With `productionHosts`, `www.acmehunts.example.com` serving a duplicate of the real site refuses crawlers until the www redirect is in place.
- **`url` is required.** A missing one throws at load with the fallback above in the message; the reference site builds in CI without `NEXT_PUBLIC_APP_URL`.
- **Matching is by whole segment.** `/e` covers `/e`, `/e/ABC123` and `/e?code=x`, never `/elm-street-church/spring-hunt`. robots.txt says exactly the same (section 3).
- **`disclaimer`** (0.4), for a site built around somebody else's work: `disclaimer: "An unofficial fan site; not affiliated with the author or publisher."` One line, printed under the summary in llms.txt and llms-full.txt so an answer engine quoting the site quotes it too, and appended to `organization()`'s `description` (0.5, unless your own description already includes it) so a knowledge-graph reader gets the same line. Show it in your footer and terms as well (create-app's do).
- **`verification`** (0.4; Meta and Pinterest in 0.7): `{ google, bing, yandex, facebookDomain, pinterest }`, each the `content` of that engine's or platform's own HTML-tag/domain-verification method. `siteMetadata` writes them as meta tags on every page: Google and Yandex by name, Bing as `msvalidate.01`, Meta Business as `facebook-domain-verification`, Pinterest as `p:domain_verify`. A pasted DNS value works too for the search engines (`google-site-verification=…`), and empty or null is skipped, so `verification: { google: process.env.GOOGLE_SITE_VERIFICATION, facebookDomain: process.env.FACEBOOK_DOMAIN_VERIFICATION }` is safe on every deployment. Meta Business checks its tag before letting ads or a catalog feed (below) link to the domain; Pinterest checks its tag before a saved Pin's rich metadata is trusted.

### 2. Metadata

```tsx
// app/layout.tsx
import { siteMetadata, graph, organization, webSite } from "@adminigloo/seo";
import { JsonLd } from "@adminigloo/seo/react";
import { site } from "@/seo/site";

export const metadata = siteMetadata(site, { homeTitle: "Acme Hunts: puzzle events for any occasion" });

// inside <body>:
<JsonLd
  data={graph(
    organization(site, { logo: "/marketing/logos/acme-hunts-mark.png", sameAs: [instagramUrl, facebookUrl] }),
    webSite(site),
  )}
/>
```

```tsx
// app/pricing/page.tsx
import { pageMetadata, graph, webPage, breadcrumbList, product } from "@adminigloo/seo";

export const metadata = pageMetadata(site, {
  path: "/pricing",
  title: "Pricing",
  description: "Plans for every event, from a free first hunt to unlimited events.",
});
// title → { absolute: "Pricing | Acme Hunts" }; canonical → https://acmehunts.example.com/pricing;
// openGraph and twitter complete, with the site's share image.

<JsonLd
  data={graph(
    webPage(site, { path: "/pricing", name: "Pricing", breadcrumb: true }),
    breadcrumbList(site, { path: "/pricing", items: [{ name: "Home", path: "/" }, { name: "Pricing" }] }),
    PLANS.map((plan) =>
      plan.monthly === null
        ? // "Contact us": described, not eligible for a rich result.
          product(site, { path: "/pricing", id: `plan-${plan.key}`, name: plan.name, richResult: false })
        : product(site, {
            path: "/pricing",
            id: `plan-${plan.key}`,
            name: plan.name,
            image: "/og.png",
            offers: { price: plan.monthly, currency: "USD", billing: "month" },
          }),
    ),
  )}
/>
```

A plan sold both monthly AND yearly (two rows, same catalog item) uses `pricingPlanProduct` instead of calling `product` by hand for each: it appends "(monthly)"/"(yearly)" to the name so the two rows don't read as the same product at two prices, and defaults `image` and `brand` to the site's own Organization:

```ts
import { pricingPlanProduct } from "@adminigloo/seo";

["monthly", "yearly"].map((cadence) =>
  pricingPlanProduct(site, {
    path: "/pricing",
    name: plan.name,
    sku: plan.key,
    image: "/marketing/logos/acme-hunts-mark.png",
    price: plan[cadence], // null → returns null, not an invalid bare Product
    currency: "USD",
    cadence,
  }),
);
```

The rules `pageMetadata` enforces:

- **The canonical is the page itself.** `path` is required and there is no homepage fallback. Campaign parameters (`utm_*`, `gclid`, `fbclid`…) and the fragment are dropped, the trailing slash follows `site.trailingSlash`, and a URL on another host is refused.
- **The brand is in the title once.** The title is written as `{ absolute: "Pricing | Acme Hunts" }`, so the layout's `%s | Acme Hunts` template cannot add it again. A title that already names the brand (as a whole word, any case; a hyphenated word like "Go-Kart" does not name "Go") gets no suffix, and `"X | Brand | Brand"` and `"Brand — Tagline | Brand"` are collapsed. Pass `brand: false` for a title that should stand alone.
- **Open Graph and Twitter are always complete.** Next replaces a layout's `openGraph` wholesale when a page sets one, so every page's block re-states the site name, locale and URL and carries an image: the page's own, else the site default.
- **noindex is decided in one place.** `noindex: true` on the page, a `noindex` or `private` path in the list, or `indexable: false` on the site. Off production the page also asks Bing to keep no cached copy (`nocache`; Google ignores it).
- **The layout sets no canonical and no `og:url`.** A layout's values are inherited by every page that does not set its own, so either one would point those pages at the homepage.
- **Bad data throws.** An empty title, or an article time with no time zone, is a `SeoError`. In a `generateMetadata` fed by database rows, catch it and fall back, or one bad row is a 500.
- **A page with its own card** (an `opengraph-image.tsx` in its route segment) passes `ownImage: true` (0.3): no image list is written, so Next names the route's own card. Any explicit list, even the site default or an empty one, hides it.

**`pageMetadata` enforces no length budget** (0.5): a title of any length reaches it unchanged. Build a title that already fits, brand suffix included, before calling it:

```ts
import { titleBudget, fitTitle } from "@adminigloo/seo";

// 60 - " | Acme Hunts".length — the same number brandTitle assumes.
const budget = titleBudget(site);

// Longest/most descriptive first, shortest/safest last (an earlier app's
// trailPageTitle: drop " Hike", then the state instead of the section, then
// drop " Trail", then the bare name).
const title = fitTitle(
  [`${name} (${place}): ${miles} Hike`, `${name} (${place}): ${miles}`, `${name} (${state}): ${miles}`, name],
  budget,
);
```

`isTitleTaken(title, takenTitles)` is the twin-name check behind that last fallback: a shortened, ambiguous title ("Sunset Cliffs") only keeps its shorter form when nothing else on the site already renders it — otherwise give it back its disambiguating word ("Sunset Cliffs Trail"). `@adminigloo/seo/testing`'s `expectTitlesFit`/`assertTitlesFit` check a whole batch of titles — the search-result budget and uniqueness together — in one call from your own vitest suite (see [Testing your own site](#testing-your-own-site-adminiglooseotesting)).

### 3. robots.txt and the noindex header

```ts
// app/robots.ts
import { robotsPolicy } from "@adminigloo/seo";
// The app runs @adminigloo/analytics too: robots.txt follows the installed analytics' bot list exactly.
import { KNOWN_CRAWLERS, ROBOTS_CONTROL_TOKENS } from "@adminigloo/analytics/crawlers";
export default function robots() {
  return robotsPolicy(site, { crawlers: [...KNOWN_CRAWLERS, ...ROBOTS_CONTROL_TOKENS] });
}
// Without analytics: robotsPolicy(site), with the list compiled into this package.
```

```ts
// proxy.ts (or middleware.ts)
import { robotsHeader } from "@adminigloo/seo";
const tag = robotsHeader(site, req.nextUrl.pathname, { extra: ["noarchive", "nosnippet"] });
if (tag) response.headers.set("X-Robots-Tag", tag);
```

What `robotsPolicy` writes:

- **Off production:** `User-agent: *` / `Disallow: /` and nothing else, not even a sitemap line naming the staging origin. The trade-off: a crawler that may not fetch a page never sees its noindex, so a staging host that is already in an index cannot drop out while it is disallowed. For that host, serve `robotsTxt({ rules: { userAgent: "*", allow: "/" } })` until it has dropped out; every page there already carries `noindex, nofollow`.
- **A `*` group:** `Allow: /`, then each private path as three rules, `Disallow: /e$`, `Disallow: /e/` and `Disallow: /e?`. That blocks `/e`, everything under it and its query strings, and never a page that merely starts with the same letters (`/elm-street-church/spring-hunt`, `/admin-guide`). A bare `Disallow: /e`, which one consumer app wrote, blocks every org whose slug starts with "e". `$` is RFC 9309, read by Google and Bing.
  - `/_next/` is never disallowed; `definePaths` refuses it. Blocking it hides every optimised image, and the CSS and JS Google renders pages with.
  - noindex paths are not disallowed, so a crawler can fetch them and see the noindex.
- **One group per AI bot token:** allowed or refused by what the bot does.
  - `training`: GPTBot, ClaudeBot, CCBot, Google-Extended, Applebot-Extended, Meta-ExternalAgent, FacebookBot, Bytespider, Amazonbot, cohere-ai, Diffbot, AI2Bot, Timpibot, PanguBot, TikTokSpider. **Three of these also feed answers:** Google-Extended also controls grounding in Gemini Apps, Meta-ExternalAgent also indexes for Meta AI, and Amazonbot also feeds Alexa. To refuse training but keep those answers: `{ ai: { training: "deny" }, bots: { "Google-Extended": "allow", "Meta-ExternalAgent": "allow", Amazonbot: "allow" } }`.
  - `search`: OAI-SearchBot, Claude-SearchBot, PerplexityBot, YouBot, Amzn-SearchBot, Meta-WebIndexer, Google-CloudVertexBot.
  - `userFetch`: ChatGPT-User, Claude-User, Perplexity-User, MistralAI-User, DuckAssistBot, Meta-ExternalFetcher, Amzn-User. These fetch because a person asked an assistant about you. **A deny here is mostly a request:** OpenAI says robots.txt may not apply to ChatGPT-User, Perplexity says Perplexity-User generally ignores it, Meta says Meta-ExternalFetcher may bypass it, and Amazon says Amzn-User may not follow it. It binds Claude-User and DuckAssistBot.

  A bot named in its own group ignores the `*` group, so an allowed bot's group repeats every private rule. Each token gets its own group by default, so even a parser that mishandles several `User-agent` lines in one group reads it right. `combine: true` writes one group per distinct rule set, the allowed bots named in the `*` group itself (0.3): with every bot allowed, robots.txt is ONE group (a 900-line file becomes about 40 lines), with the same answer for every bot and path. `nameAiBots: false` leaves allowed bots unnamed.
- **Per bot:** `bots: { GPTBot: "deny", "Google-Extended": "deny" }`, by analytics name or robots token. This beats the bot's class. A token the list does not know gets its own group (letters, digits, `_` and `-` only). A bot the list knows that has no token (WhatsApp, "Other bot") is refused, since nothing could be written for it.
- **Classic crawlers:** `searchEngines`, `social` and `seoTools` work the same way. Allowed (the default), they are covered by `*`. GoogleOther, Google's general research fetcher, is "other": no group, covered by `*`.
- **Sitemap:** `Sitemap: https://…/sitemap.xml`, or `sitemaps: [...]`, or `false`.

**The bot list is `@adminigloo/analytics`' list.** It is compiled in from analytics (`KNOWN_CRAWLERS` plus `ROBOTS_CONTROL_TOKENS`), so the bots a site lets in and the bots its crawler log counts are one list. The retired `Claude-Web` is never written.

- **An app with analytics installed** passes analytics' own list as `crawlers` (above), and robots.txt follows whatever analytics version is installed.
- **Without analytics,** the compiled-in list applies. `ROBOTS_BOTS_SOURCE` says which analytics version and list a build carries (`{ analytics: "0.2.0", fingerprint }`). `botListFingerprint(list)` gives the same fingerprint for any list, to compare.
- **In this repo,** a change to analytics' list fails this package's tests until a changeset for `@adminigloo/seo` is queued, so the published robots.txt never falls behind. `pnpm --filter @adminigloo/seo stamp:bots` records the list once that release is out.

`isAllowedByRobots(robotsTxt, token, path)` answers what a crawler would do with any robots.txt, per RFC 9309: groups merged per agent, the longest rule wins, `Allow` wins a tie, `*` and `$` honoured. A crawler that obeys several tokens passes them most specific first: `["Googlebot-Image", "Googlebot"]` follows the `Googlebot` group when there is no `Googlebot-Image` group. Use it in a test of your own robots.txt.

`robotsHeader(site, path, { extra })` adds `noarchive`, `nosnippet`, `noimageindex` or `notranslate` to every header it sends.

### 4. The sitemap

```ts
// app/sitemap.ts
import { sitemapEntries, pathEntries, toNextSitemap } from "@adminigloo/seo";
export default async function sitemap() {
  const templates = await listBrowsableTemplates();
  return toNextSitemap(
    sitemapEntries(
      site,
      [
        ...pathEntries(site),
        ...templates.map((t) => ({ url: `/templates/${t.slug}`, lastModified: t.updatedAt, images: [t.heroUrl] })),
      ],
      // One bad row is skipped and reported, not a broken sitemap.
      { onInvalid: ({ url, issues }) => console.warn("sitemap: skipped", url, issues) },
    ),
  );
}
```

- **`lastModified` is a required key.** Pass the date the content changed, or `null` when you do not know it. A `null` entry is written with no `<lastmod>`; nothing ever writes "now".
- **Checked dates.** A date more than a day in the future, a calendar day that does not exist (`2026-02-30`), a date-time with no time zone (`2026-10-01T19:00`, which each server would read in its own zone), or something that is not a date is refused. A `Date` is written in UTC; a string with an offset (`2026-10-01T19:00:00-06:00`, Postgres' `2026-10-01 19:00:00+00`) keeps it.
- **The path list decides.** A URL under a private or noindex path is refused, rows from a database included (Search Console reports those as "Submitted URL marked noindex" or "blocked by robots.txt").
- **Every URL is on the site's own origin.** A www or staging URL is refused. With `onInvalid`, a bad row is skipped and reported instead of thrown. A URL listed twice keeps its newest date.
- **Priority** is written as a plain decimal (`0.85`, `1.0`), never in exponent notation.
- **Off production, `sitemapEntries` returns nothing.**

**Past 50,000 URLs or 50 MB**, serve raw XML: `buildSitemaps` splits the entries and writes the index. The files are served from the root (`/sitemap-0.xml`, `/sitemap-1.xml`), because under the sitemaps protocol a file in `/sitemaps/` may only list URLs under `/sitemaps/`.

```ts
// app/sitemap.xml/route.ts (instead of app/sitemap.ts)
import { buildSitemaps, sitemapResponse } from "@adminigloo/seo";
export async function GET() {
  return sitemapResponse(buildSitemaps(site, await allEntries()).root);   // the index, or the only file
}

// app/sitemap-file/[id]/route.ts, reached from the root through a rewrite in next.config:
//   rewrites: async () => [{ source: "/sitemap-:id.xml", destination: "/sitemap-file/:id" }]
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const file = buildSitemaps(site, await allEntries()).files[Number((await params).id)];
  return file ? sitemapResponse(file.xml) : new Response("Not found", { status: 404 });
}
```

Each file in the index carries its newest entry's date. `filePath(id)` changes where the files are said to be.

### 5. llms.txt and llms-full.txt

```ts
// src/seo/llms.ts: the registry, from the SAME sources your pages render
import type { LlmsRegistry } from "@adminigloo/seo";
export function llmsRegistry(): LlmsRegistry {
  return {
    summary: HOME_SUMMARY,
    sections: [
      { title: "Product", items: PRODUCT_PAGES },
      { title: "Templates", items: templates.map((t) => ({ title: t.name, path: `/templates/${t.slug}`, summary: t.tagline, body: t.description })) },
      // Content with no page of its own: items without a path, or a section of Markdown text.
      { title: "Puzzle types", items: SELECTABLE_TYPE_SUMMARIES.map((t) => ({ title: t.label, summary: t.hint })) },
      { title: "Event modes", text: EVENT_MODES_MARKDOWN },
    ],
    howItWorks: { path: "/how-it-works", steps: HOW_IT_WORKS_STEPS },
    pricing: { path: "/pricing", currency: "USD", plans: PLANS.map((p) => ({ name: p.name, price: p.monthly, interval: "month", description: p.blurb, features: p.features })) },
    faqs: { path: "/#faq", items: FAQ },
    contact: { email: "hello@acmehunts.example.com", links: [{ title: "Book a call", path: "/book" }] },
  };
}

// app/llms.txt/route.ts
export function GET() { return llmsResponse(llmsTxt(site, llmsRegistry())); }
// app/llms-full.txt/route.ts
export function GET() { return llmsResponse(llmsFullTxt(site, llmsRegistry())); }
// A site that serves only llms.txt: llmsTxt(site, registry, { fullPath: false }).
```

- **llms.txt is the index:** title, summary, links to llms-full.txt and the sitemap, then each section's links. Every line under a `##` heading is `- [name](url): notes`, the one shape llmstxt.org's parser reads: the how-it-works steps on one linked line, each plan linked to the pricing page with its price as the note, the FAQ as one link (or one per question that has its own `path`), contact as `mailto:` and page links, and `optional` sections under `## Optional`. An item with no page links to llms-full.txt, where its text is.
- **llms-full.txt is the text:** every page's body under its summary (0.4: the summary is kept as a standfirst, so the line the index and the page's meta description share is never lost when a page gains a body; a body that already opens with the summary is left alone), every section's Markdown, every step, every plan with its features, every answer.
- **The path list decides.** A link under a private or noindex path is refused.
- **Budgets:** 50,000 bytes for the index and 200,000 for the full file by default (`maxBytes`). Over budget, text goes in this order:
  1. Optional sections.
  2. In the full file, bodies shortened to their summaries.
  3. Items from the end of the longest list first, so a 400-template list gives way before a five-page product list. Each list then says `…and N more` with where to find them.

  Only if the essentials alone do not fit is the tail cut at a line boundary. The result says what it did (`trimmed`, `shortened`, `omitted`, `cut`) and never exceeds the budget.
- **Serving:** `llmsResponse` sets browser caching only, with no `s-maxage` (a CDN copy would hide the crawler fetches your crawler log counts), and `X-Robots-Tag: noindex`, which keeps the file out of search results without keeping answer engines from reading it (`noindex: false` drops it).
- **Off production** both files are empty and `llmsResponse` answers 404.

### 6. IndexNow

```ts
// proxy.ts: serve the key file
const key = indexNowKeyFile(process.env.INDEXNOW_KEY!);
if (req.nextUrl.pathname === key.path) return new Response(key.body, { headers: { "content-type": key.contentType } });

// where an event, template or post is published
await submitUrls(site, [`/templates/${slug}`], { key: process.env.INDEXNOW_KEY! });
```

- **Production only:** off production it sends nothing and says so (`skipped: "not-indexable"`).
- **The path list decides:** a URL under a private path throws; one under a noindex path is left out and listed in `excluded`.
- **Batches:** URLs are de-duplicated, made absolute and checked to be on your host, then sent in batches of up to 10,000 (the protocol's limit) to `api.indexnow.org`. Every participating engine shares that endpoint.
- **`keyLocation`** must be on your own origin, and every URL must be under its folder (a key at `/catalog/key.txt` covers `/catalog/…` only), checked before anything is sent.
- **Answers:** each batch reports its answer. 200 and 202 mean accepted; 403 means the key file does not match; 422 means a URL is off-host; 429 means too often. It never throws for an engine's answer.
- **Testing:** `fetch` is injectable, for tests.

**Resend everything, once** (0.5), after a launch or a batch of pages that went live without a save of their own — not for a routine publish, which should call `submitUrls` with just its own URL:

```ts
// an admin "Send every sitemap page to IndexNow" button's server action
"use server";
import { indexNowSubmitAllHandler } from "@adminigloo/seo";

export async function sendAllToIndexNow(dryRun = false) {
  return indexNowSubmitAllHandler(site, { key: process.env.INDEXNOW_KEY!, dryRun });
}
```

`submitSitemapUrls(site, { key, sitemapUrl, dryRun })` is the piece underneath: it reads the site's own live sitemap (`extractSitemapLocs` parses the `<loc>` URLs, entities decoded, duplicates dropped — pure, on its own too), checks the key file answers with the key itself before sending anything for real (an earlier app's `scripts/indexnow-submit.mjs`: a key file not deployed yet gets every engine refusing with 403, which this turns into one clear "deploy the key file, then run this again" instead), and then calls `submitUrls` with what it found. Both the sitemap and the key file must be on the site's own host — host-locked, like `submitUrls` itself. `indexNowSubmitAllHandler` wraps it so a server action or route handler always gets back a plain `{ ok, message, submitted, dryRun }`, never a thrown `SeoError` to catch itself.

### 7. The share image

**The site's default card goes at a fixed address** (0.3): a route handler at
`app/og.png/route.ts`, named in `defineSite({ image: "/og.png" })`. Next 16
serves a root `opengraph-image.tsx` under a hashed name
(`/opengraph-image-2bab54?…`), so the site record can't name it and
`"/opengraph-image"` is a 404.

```ts
// app/og.png/route.ts — built once, at build time
import { shareImageResponse } from "@adminigloo/seo/og";
export const dynamic = "force-static";
export function GET() {
  return shareImageResponse({ brand: "Acme Hunts", title: "Puzzle events for any occasion", footer: "acmehunts.example.com" });
}
```

A page's OWN card can use the file convention (it is found for that route
only), with `pageMetadata(site, { ownImage: true, … })` so no image list
hides it:

```tsx
// app/templates/[slug]/opengraph-image.tsx
import { shareImageResponse, SHARE_IMAGE_SIZE } from "@adminigloo/seo/og";
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";
export const alt = "Acme Hunts: puzzle events for any occasion";
export default async function Image() {
  const display = await fetch(new URL("./fonts/display-700.otf", import.meta.url)).then((r) => r.arrayBuffer());
  return shareImageResponse(
    {
      brand: "Acme Hunts",
      title: "Puzzle events for any occasion",
      footer: "acmehunts.example.com",
      theme: { background: "#101418", backgroundImage: "linear-gradient(135deg, #101418 0%, #1d2a33 100%)", accent: "#ffb703" },
    },
    { fonts: [{ name: "Display", data: display, weight: 700 }] },
  );
}
// app/twitter-image.tsx: export { default, size, contentType, alt } from "./opengraph-image";
```

- **Per-page cards:** a page-level `opengraph-image.tsx` (per template, per deck) passes `eyebrow`, `badge`, `description` and `image` (an absolute hero URL; `null` draws a lettered panel).
- **Fonts:** bytes you already have (`{ name, data }`), or a URL (`{ name, url }`) fetched once per server instance. A failed or slow fetch renders in the default font and is retried on the next image, not cached as a failure.
- **Background:** `theme.backgroundImage` takes a CSS gradient (or `url(…)`) over `theme.background`.
- **Layout:** every box with several children is `display: flex`, as satori requires.

## Catalog feed (Meta, Instagram Shop, Google Merchant Center) (0.7)

`@adminigloo/seo/catalog-feed` turns the products your own database already
has into the CSV a scheduled product feed reads. Meta Commerce Manager,
Instagram Shop (the same Meta feed, once it's submitted there — no separate
code) and Google Merchant Center all accept the same columns, so one feed
route serves all three.

Pure, like the core package: no database, no React. YOUR OWN product query
decides which products are listable (active, published, in the catalog you
want to sell from) and maps each into a plain `CatalogFeedItem`; this module
only turns that item into a row and writes the CSV. Every business value —
brand, currency, condition, shipping price, the return-policy text you
publish elsewhere — is something YOU pass in from your own admin settings or
product data. Nothing in this module is a brand name, a price or a policy;
a kit package that hardcoded one store's dollar amount would be wrong for
the next one.

```ts
// app/feeds/catalog.csv/route.ts
import { toCatalogRow, toCatalogCsv, type CatalogFeedItem } from "@adminigloo/seo/catalog-feed";
import { db } from "@/server/db";
import { absoluteUrl } from "@/seo/site";
import { BUSINESS } from "@/lib/business"; // your own settings, not this package's

export const revalidate = 3600; // regenerate at most once an hour

export async function GET() {
  const products = await db.query.products.findMany({
    where: (p, { eq }) => eq(p.status, "active"),
    with: { images: true },
  });

  const items: CatalogFeedItem[] = products
    .filter((p) => p.publishedPath) // your own "has a live page" rule
    .map((p) => ({
      id: p.id, // the SAME id the browser pixel sends as content_ids
      title: p.name,
      description: p.description,
      link: p.publishedPath!, // a path or a full URL; see absoluteUrl below
      price: p.priceCents,
      compareAtPrice: p.compareAtPriceCents,
      availability: p.quantity > 0 ? "in stock" : "out of stock", // your own inventory rule
      images: p.images.map((img) => ({ url: img.url, isPrimary: img.isPrimary })),
      gtin: p.upc,
      mpn: p.sku,
    }));

  const rows = items.map((item) =>
    toCatalogRow(item, {
      currency: BUSINESS.currency, // "USD" — your settings, never guessed
      brand: BUSINESS.name,
      absoluteUrl, // resolves a path like "/decks/utah" to a full URL
    }),
  );

  return new Response(toCatalogCsv(rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "X-Robots-Tag": "noindex" },
  });
}
```

Not under `/api/`: robots.txt disallows `/api/` for crawlers, and a feed
fetcher that honors it would be refused. No page at that route, so no ad
tags or analytics run there either.

- **`toCatalogRow(item, opts)`** returns one row, or `null` when the item
  can't be listed: no `link`, or no usable photo (both platforms reject such
  a row, or the whole feed for it). It does NOT decide which products are
  active or published — that's your own query, before you ever build a
  `CatalogFeedItem`.
- **The id is the pixel's id.** `item.id` must be the same value your
  browser pixel/tag already sends as `content_ids`; the feed and the pixel
  are how Meta and Google Ads tie an ad click back to a catalog item. Put a
  differing SKU in `mpn` instead.
- **Sale pricing** comes from `price`/`compareAtPrice`: a `compareAtPrice`
  above `price` becomes the listed price (shown struck through) and `price`
  becomes `sale_price`; otherwise there's no sale.
- **`availability`** is yours to compute (`"in stock" | "out of stock" |
  "preorder" | "backorder"`) — a pre-order flag, a quantity column and a
  backorder policy differ by store, so this module only writes whatever you
  decide.
- **Images:** the one marked `isPrimary` (else the first in order) becomes
  `image_link`; up to `opts.maxAdditionalImages` (default 5) more become
  `additional_image_link`. A product with no image is dropped.
- **`opts.absoluteUrl`** resolves a relative `link`/image path to a full URL
  (default: used as-is, so already-absolute values need nothing). A comma
  inside a resolved image URL is percent-encoded so it can't split the
  comma-joined `additional_image_link` field.
- **`opts.currency`** is required and checked (a 3-letter ISO 4217 code):
  this module never guesses a currency.
- **Title and description are trimmed** to 150 and 5,000 characters — the
  smaller of Google's and Meta's own limits, so one feed stays valid on
  both — with HTML and Markdown stripped to plain text first (both
  platforms show descriptions as plain text).
- **`gtin`** is validated, not trusted: a barcode that isn't a real 8, 12,
  13 or 14-digit GTIN/UPC/EAN with a correct check digit comes back blank,
  so neither platform flags an invalid identifier.
- **`googleProductCategory`** (Google's taxonomy id or path) and
  **`itemGroupId`** (groups color/size variants) are read by Google; Meta
  ignores the ones it doesn't use.
- **`shipping`** writes Google's and Meta's own `country:region:service:price`
  format, several joined by a comma when `item.shipping` is an array — your
  shipping rates, from your own settings, not a default this package picks.
- **The CSV itself is guarded against formula injection**: a title or
  description is customer-typed text, and a cell starting with `= + - @`
  would run as a formula in Excel or Sheets the moment someone opens the
  feed to check it. `toCatalogCsv` quotes every cell and prefixes a `'` to
  neutralize one, the same rule `@adminigloo/analytics`'s own CSV exports
  use.

## Every company's public pages (0.2)

A platform where each business has its own public pages (`/t/green-acres`, `/t/green-acres/estimate`) and token pages behind its emails (`/t/green-acres/quote/{token}`):

```ts
export const paths = definePaths({
  public: ["/", "/pricing"],
  // One rule for every company's token pages: `*` is one WHOLE segment (any web address).
  private: ["/admin", "/app", "/api", "/t/*/quote", "/t/*/visit", "/t/*/invoice"],
  noindex: ["/sign-in", "/sign-up"],
});
```

- **`*` is a whole segment**, in `private` and `noindex` entries only: `/t/*/quote` covers `/t/green-acres/quote/abc`, never `/t/green-acres` or `/t/green-acres/estimate`. Not inside a segment (`/t/a*`), not the first segment (`/*/quote`), never in `public`.
- **robots.txt** writes it with its own `*` (`Disallow: /t/*/quote$`, `/t/*/quote/`, `/t/*/quote?`), which Google and Bing read as "any characters": the same pages, and also deeper paths that end the same way. `isAllowedByRobots` honours it.
- **The sitemap** refuses a company's token page like any private path, so listing every company's pages from the database is safe:

```ts
sitemapEntries(site, [...pathEntries(site), ...companies.map((c) => ({ url: `/t/${c.slug}`, lastModified: null }))], { onInvalid: () => {} });
```

- **A company's page** sets its own canonical (`pageUrl(site, "/t/green-acres")`, or `pageMetadata` with `brand: false` so the platform's name isn't added to the business's title) and carries its business, never the platform's:

```ts
localBusiness(site, {
  id: `${pageUrl(site, "/t/green-acres")}#business`,
  url: pageUrl(site, "/t/green-acres"),
  name: "Green Acres",
  telephone: "+1 208 555 0100",
  address: { streetAddress: "1 Main St", addressLocality: "Boise", addressRegion: "ID", postalCode: "83702", addressCountry: "US" },
  parentOrganization: false,   // the business is its own, not part of the platform's organization
});
// No address yet: localBusiness(site, { name, url, email, richResult: false, parentOrganization: false })
```

**Upgrading from 0.1:** nothing changes for a path list without `*`, and `localBusiness` with an address is the same node. A `*` in a private path used to be refused; it is now a segment.

## Structured data reference

Every builder takes `(site, input)`, checks its input and throws one `SeoError` listing every problem. Empty values never reach the output (no `"sameAs": []`). Nothing that is a fact about the business is defaulted: not `isAccessibleForFree`, not stock status, not a country.

**Rich results.** `product`, `softwareApplication` and `event` check by default everything Google's rich result for the type requires, so a node never reaches Search Console as an invalid item by accident. `richResult: false` is the deliberate other choice: the node describes the thing for answer engines and the knowledge graph, and is not eligible for a rich result. Use it for a plan with no public price, an app with no ratings yet, an event with no date yet.

| Builder | `@id` | Checks |
| --- | --- | --- |
| `organization` | `{origin}/#organization` | type from a closed list; `logo` a raster image, never `.ico`; `sameAs` URLs on other sites only (falsy entries dropped); email shape |
| `webSite` | `{origin}/#website` | `searchUrlTemplate` contains `{search_term_string}` (writes a SearchAction; Google retired the sitelinks search box in 2024, so it draws nothing there); publisher → organization |
| `webPage`, `collectionPage` | `{page}#webpage` | path, name, page type from a closed list; `isPartOf` → website, `breadcrumb: true` → `{page}#breadcrumb`, `speakable`. `faq: [...]` makes the page node also an FAQPage, with the questions as its `mainEntity` |
| `speakable` | (part of a page) | exactly one of `cssSelector` / `xpath` |
| `breadcrumbList` | `{page}#breadcrumb` | at least one item; only the last may omit its path (it becomes the page) |
| `product` | `{page}#product` (or `id`) | needs offers, a rating or rated reviews; with offers, an `image` (an Offer makes it a merchant listing; `shipping` and `returnPolicy` are recommended there). Offers take the price in major units (formatted per currency), an ISO 4217 currency, `billing` for subscriptions (`unitCode` plus `billingIncrement: 1`), shipping (one DefinedRegion per country) and a return policy. Seller → organization. `richResult: false` lifts the offer, image and rating requirements |
| `pricingPlanProduct` (0.5) | `{page}#{sku}-{cadence}` (or `id`) | `product` set up for one pricing plan: `image` is the brand's own logo (software has no product photo, and an Offer still requires one), `sku` is the plan's slug, `cadence: "monthly" \| "yearly"` appends "(monthly)"/"(yearly)" to the name unless it already says so (`pricingPlanName` on its own), never a `gtin`. `price: null` (a "Contact us" row) returns `null` rather than an invalid bare Product |
| `softwareApplication` | `{page}#software` or `{origin}/#software` | Google's `applicationCategory` list; a price (0 for free) AND `aggregateRating` or `reviews`. `richResult: false` lifts both |
| `event` | `{page}#event` | a start date (`richResult: false` lifts it); a date-time with a time zone, kept as written; end after start; a location matching `attendance` (a virtual location defaults to the page); `status: "rescheduled"` needs `previousStartDate`; `"moved-online"` needs online or mixed attendance |
| `howTo` | `{page}#howto` | at least one step, ISO 8601 `totalTime` |
| `faqPage` | `{page}#faq` | question and answer each, no repeated question. For a page with no `webPage()` node; otherwise use `webPage({ faq })` |
| `article`, `blogPosting` | `{page}#article` | at least one author, publish date, modified not before published; `mainEntityOfPage` → `{page}#webpage`, publisher → organization |
| `itemList` | `{page}#itemlist` | each item links to its own page |
| `dataset` (0.3) | `{page}#dataset` | a table the page publishes: name, a description of 50 to 5,000 characters (`richResult: false` lifts it), its files as DataDownloads (`distribution`, or `csv: "/path.csv"`) with a MIME type each, `variables` (text or `{ name, unitText, description }`), ISO 8601 `temporalCoverage` (`"2026-08-14/.."` while it grows), `spatialCoverage`, `dateModified` not before `datePublished`. `creator` and `publisher` default to the site's organization written inline with its name, so the page alone says who made it; `isAccessibleForFree` and `license` are never defaulted |
| `person` | `{origin}/#person-{key}` | name; `sameAs` on other sites only; `worksFor` → organization |
| `creativeWork` (0.4) | `{origin}/#work-{key}`, or `{page}#work` with `path` | what a fan, review or reference site is about: a type from a closed list (`Book`, `BookSeries`, `Movie`, `TVSeries`, `VideoGame` and the rest of `CREATIVE_WORK_TYPES`); authors by name (Person) or `ref()` (films and shows write `creator`); `datePublished` as precise as the sources are, a year (`"1990"`), a month (`"2023-07"`) or a day; `position` only with `isPartOf`; `isbn` only on a Book, 10 or 13 digits; `sameAs` on other sites only. Not a rich result: point a page at it with `webPage({ about: ref(work) })` |
| `place` | `{page}#place` or `{origin}/#place-{name}` | type and `additionalType` from a closed list of real types; coordinates in range |
| `touristAttraction` | `{page}#attraction` | as `place`, plus rating and reviews on the same node: one node per attraction |
| `localBusiness` | `{origin}/#localbusiness` (or `id`) | a business type from a closed list, an address (0.2: `richResult: false` lifts it, for a business with no address yet), hours from 00:00 to 23:59 (open all day is 00:00 to 23:59, never 24:00); `logo` and `sameAs` as for `organization`. **No rating:** the business's own page, and Google ignores (and may act on) ratings a business publishes about itself |

- **Ratings:** reviews and `aggregateRating` (value within best/worst, count at least 1) are accepted by `product`, `softwareApplication` and `touristAttraction`. A review on a product or app needs a rating and an author's name. `aggregateRatingFrom(ratings, { min: 3 })` averages raw ratings and returns nothing below a credibility threshold. Pass a real `aggregateRating` to `pricingPlanProduct` only when there are reviews to average — never invented to fill the field.
- **`pricingPlanName(name, cadence)`** is `pricingPlanProduct`'s naming rule on its own: `"Pro"` with `"monthly"` → `"Pro (monthly)"`; a name that already says `"month"`/`"year"`/`"annual"` (any case) is left alone; no `cadence` (a one-time purchase) leaves the name untouched.
- **Dates:** every date is checked as section 4 says: a real calendar day, and a time zone on a date-time.
- **Ids for references:** `organizationId`, `webSiteId`, `webPageId`, `breadcrumbId`, `personId` and `creativeWorkId` give you a node's id without building it, so `ref(personId(site, "jordan"))` links an article to an author defined elsewhere, and `ref(creativeWorkId(site, "the-wheel-of-time"))` links each book to its series.
- **`graph(...nodes)`** writes one `@graph`. It skips `null`/`false`, flattens arrays, drops an exact duplicate, and throws when two different nodes claim one `@id` (two plans on one pricing page need their own `id`) or when two page nodes describe one URL (a `webPage()` beside a `faqPage()` is two pages: use `webPage({ faq })`).
- **`unresolvedRefs(...blocks)`** lists the `@id` references no rendered node defines. Pass the layout's block and the page's: `expect(unresolvedRefs(layoutGraph, pageGraph)).toEqual([])` in a test of each page template catches an article whose author `person()` node nobody renders.
- **`tryNode(() => …, onError)`** builds from data that may be bad without failing the page: it returns null and reports (`console.error` unless you pass your logger, or `() => {}` where a dropped node is expected), and `graph()` skips the null. Incomplete data has a better answer: an undated event is `event(site, { …, richResult: false })`, a node without the date.
- **`serializeJsonLd(data)`** escapes `<`, `>`, `&`, U+2028 and U+2029 (`<` becomes `<`). `JSON.parse` returns exactly the input, and a `</script>` inside a review or a caption stays inside the element. `<JsonLd/>`, `jsonLdScript(data)` (the element as HTML) and `jsonLdScriptProps(data)` all use it.

## Replacing a hand-rolled SEO setup

An app that wrote its own (the one below is a puzzle-events app, Acme Hunts here) keeps its pages and data. These pieces move onto the package; no migration, no new table, one new variable (`INDEXNOW_KEY`) only if IndexNow is wanted.

| That app today | With the package |
| --- | --- |
| `components/seo/schemas.ts`: `organizationSchema()`, `softwareApplicationSchema()`, `breadcrumbListSchema()`, `faqPageSchema()`, `eventSchema()`, `howToSchema()`, each with `@context` and no `@id`, the brand and URLs hard-coded | `organization(site, { logo: "/marketing/logos/acme-hunts-mark.png", contactPoints: [{ contactType: "customer support", email: "hello@acmehunts.example.com" }] })`; `softwareApplication(site, { name: "Acme Hunts", applicationCategory: "GameApplication", operatingSystem: "Any (web browser)", offers: { price: 0, currency: "USD", availability: "InStock" }, richResult: false })` (no ratings yet, so not a rich result); `breadcrumbList(site, { path, items })`; `faqPage(site, { path: "/", items: FAQ })`; `event(site, { path, name, description, startDate, endDate, attendance: "online", location: { type: "virtual" }, organizer: { name: orgName, url: orgUrl, type: "Organization" }, isAccessibleForFree: true, richResult: Boolean(startDate) })`; `howTo(site, { path, name, description, steps })`. Then one `graph(...)` per page |
| `components/seo/schemas.test.ts` | Its position and ISO-date assertions carry over. Two change: "omits date fields when not provided" becomes `event(site, { …, startDate: null, richResult: false })`, which has no date fields, and "handles an empty items array" becomes "build no breadcrumb": `breadcrumbList` with no items throws, so render it only when there are items. The snapshots here pin the rest |
| `components/seo/JsonLd.tsx` (`JSON.stringify` into `dangerouslySetInnerHTML`, unescaped) | `import { JsonLd } from "@adminigloo/seo/react"`, same `data` prop, escaped |
| `app/robots.ts` with `MARKETING_PATHS`, `NOINDEX_PREFIXES` and `AI_CRAWLER_USER_AGENTS` (8 bots, `Claude-Web` among them, `OAI-SearchBot`, `Claude-SearchBot`, `Claude-User`, `Perplexity-User` missing), `isProductionOrigin` | `definePaths` with those same constants (section 1); `defineSite({ …, indexable: isIndexable({ env: process.env.VERCEL_ENV, host: env.NEXT_PUBLIC_APP_URL, productionHosts: ["acmehunts.example.com"] }) })`; `app/robots.ts` becomes `return robotsPolicy(site, { crawlers })` (section 3), which also stops blocking the event pages of every org whose slug starts with a private prefix; `proxy.ts`'s `shouldNoIndex` becomes `robotsHeader(site, pathname, { extra: ["noarchive", "nosnippet"] })`, the header it sends today (sign-in and sign-up, now noindex rather than private, drop `nofollow`); `app/sitemap.ts` uses `pathEntries(site)` plus the template, use-case and event rows with their `updatedAt` and `onInvalid`, never `now`. `marketing-paths.test.ts`'s collision test is built into `definePaths`. robots.txt loses its `Host:` line, which Google and Bing ignore |
| `lib/seo/llms-content.ts` (`llmsShort()` / `llmsFull()`, hand-written Markdown missing pricing, how-it-works, templates, use-cases and the FAQ) | An `llmsRegistry()` built from the same sources the pages render: the puzzle-type registry (items without a path), the event modes and who-it's-for lists (text sections), the plan list, the how-it-works steps, the FAQ file, `listBrowsableTemplates()` and the use-cases. The two routes return `llmsResponse(llmsTxt(site, registry))` and `llmsResponse(llmsFullTxt(site, registry))`; its 200 KB cap is the full file's default budget, enforced rather than logged. Keep `captureAiCrawlerHit` in the routes |
| `app/opengraph-image.tsx` (a `linear-gradient` card) | `shareImageResponse` with `theme.backgroundImage` for the gradient |

The title fixes (the doubled "— Acme Hunts" on pricing, templates and use-case pages) come from `pageMetadata` with the plain title. The missing share image on `/pricing` and `/how-it-works` comes from the site default.

## Replacing the reference site's own SEO code

| The site today (`src/seo.ts` and friends) | With the package |
| --- | --- |
| `INDEXABLE = resolveAppEnv() === "production"` | `indexable: isIndexable({ env: resolveAppEnv(), host: env.NEXT_PUBLIC_APP_URL, productionHosts: ["adminigloo.com"] })`, with `url: env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"` so CI builds without the variable |
| `metadataBase` guard, `%s · <site name>` template | `siteMetadata(site)` with `titleSeparator: " · "` |
| robots.txt's `DISALLOWED` list | the `private` list |
| `featureJsonLd` (a SoftwareApplication with a priceless Offer, prices still to be set) | `softwareApplication(site, { path: featurePath, name, applicationCategory: "BusinessApplication", operatingSystem: "Web", richResult: false })` until there is a price and a rating, plus `breadcrumbList` |
| llms.txt only | `llmsTxt(site, registry, { fullPath: false })`, with "Book a call" in `contact.links` |

## Smaller helpers

| Function | What it does |
| --- | --- |
| `pageUrl(site, path)` | The canonical rule on its own: absolute, own origin, campaign parameters and fragment dropped, trailing slash per the site |
| `absoluteUrl(site, pathOrUrl)` | A path resolved against the site; an absolute URL on another host (a CDN image) kept |
| `brandTitle(site, title)` | The title with the brand exactly once, as `pageMetadata` writes it |
| `pathRule(paths, pathname)` | `"private"`, `"noindex"`, `"public"` or `"unlisted"`; the most specific entry wins |
| `normalizePath(path)`, `pathCovers(prefix, path)` | `"/checkout/"` → `"/checkout"`; whole-segment matching (`/admin` covers `/admin/x`, not `/admin-guide`) |
| `normalizePattern(path)` | 0.2: the same for a private or noindex entry, where `*` may stand for one whole segment (`/t/*/quote`); null for any other `*` |
| `hostnameOf(value)` | A hostname from a URL, a host with a port, or a Host header |
| `sitemapXml(entries)`, `sitemapIndexXml(files)`, `splitSitemap(entries, { maxUrls, maxBytes })` | The pieces `buildSitemaps` is made of |
| `isIndexNowKey(key)` | Whether a key is one IndexNow accepts |
| `botListFingerprint(list)` | A short fingerprint of what robots.txt is built from, to compare with `ROBOTS_BOTS_SOURCE` |
| `googleReviewUrl(placeId)` | The Google review link for a verified Place ID, or null when it is missing, blank or malformed — so a review link stays off until the Business Profile is really verified and the id is set (playbook 6.5) |
| `titleBudget(site \| suffix, max?)` (0.5) | `max` (default 60) minus the brand suffix's length: the budget `fitTitle` works to, and the same number `brandTitle` assumes |
| `fitTitle(candidates, budget)` (0.5) | The first candidate — longest/most descriptive first, shortest/safest last — that fits `budget`; the last candidate (even over budget) when none do |
| `isTitleTaken(title, takenTitles)` (0.5) | Case/whitespace-insensitive: whether `title` is already in use by another item rendering alongside it, before keeping its shortened, ambiguous form |
| `decodeBingRedirectUrl(href)` (0.5) | The real URL inside a Bing `ck/a` tracking-redirect link (`u=a1<base64url>`), for reading competitors' real URLs out of a rank-baseline search, by hand (see [docs/baseline-template.md](docs/baseline-template.md)); null when `href` isn't one |

## Testing your own site (`./testing`)

No-network helpers your own vitest suite calls — never a script, a one-off check or anything that runs outside a test (the house rule: test with Claude Code and your own suite, never a paid API, never a script run for its own sake). Each reads strings you already have and returns a structured result; nothing here fetches a page or renders anything itself.

**One name, address and phone, everywhere a search engine compares them** — generalized from the check that caught this for the reference site (`google-setup.test.ts`, "one name and address, everywhere a search engine compares them"):

```ts
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { checkNapConsistency, assertNapConsistent } from "@adminigloo/seo/testing";
import { SiteFooter } from "@/components/SiteFooter";
import { BUSINESS_NAME, BUSINESS_ADDRESS_LINE, BUSINESS_PHONE, homeStructuredData } from "@/seo";
import LegalPage from "../../app/(site)/legal/page";

const canonical = { name: BUSINESS_NAME, address: BUSINESS_ADDRESS_LINE, phone: BUSINESS_PHONE };

const result = checkNapConsistency(canonical, [
  { name: "footer", content: renderToStaticMarkup(createElement(SiteFooter)) },
  { name: "Organization JSON-LD", content: JSON.stringify(homeStructuredData()) },
  { name: "/legal", content: renderToStaticMarkup(createElement(LegalPage)) },
]);
assertNapConsistent(result); // throws, naming every surface and field, if any disagree
```

A surface that never shows a phone (a short teaser, say) passes its own `fields: ["name", "address"]` instead of being checked against every canonical field.

**A page's title and description fit a search result** — generalized from "the retitled pages fit a search result" (`google-setup.test.ts`, 197-219):

```ts
import { metadataFits, assertMetadataFits } from "@adminigloo/seo/testing";
import { metadata } from "../../app/(site)/services/page";

it.each([
  ["/", homeMetadata],
  ["/services", servicesMetadata],
])("%s fits a search result", (_path, pageMetadata) => {
  assertMetadataFits(metadataFits(pageMetadata, { title: { brand: "| Acme Glass" } }), _path);
});
```

`titleFits` and `descriptionFits` are the two halves on their own, each returning `{ ok, issues, ... }` instead of throwing, for a test that wants to assert on the detail rather than just pass or fail. `titleFits` reads a Next `Metadata["title"]` in any of its shapes (a plain string, or the resolved `{ absolute, default }`); `descriptionFits` defaults to 50–155 characters, the range a search result shows without cutting it, and both take their own `min`/`max`/`brand` overrides.

**A whole batch of titles, at once** (0.5) — generalized from two earlier apps' `page-titles.test.ts` (one `it.each` for the length and brand, a second test for uniqueness) and `seed-posts.test.ts`:

```ts
import { expectTitlesFit, assertTitlesFit } from "@adminigloo/seo/testing";

it("every public page's title fits and is unique", () => {
  assertTitlesFit(
    { "/": homeMetadata.title, "/pricing": pricingMetadata.title, "/contact": contactMetadata.title },
    { suffix: " | Acme Glass" }, // the titles here are the leaf, before pageMetadata adds the brand
  );
});
```

Pass already-rendered titles (brand included) with no `suffix`. `expectTitlesFit` returns every offending title (`{ key, title, issues }[]`, empty when none) instead of throwing; `unique: false` skips the uniqueness check when a batch is allowed to repeat on purpose.

**A page, or an `llmsTxt`/`llmsFullTxt` file, never states a claim it shouldn't** (0.5) — generalized from an earlier app's `llms-claims.test.ts`:

```ts
import { expectNoBannedClaims, assertNoBannedClaims } from "@adminigloo/seo/testing";

// Your OWN list: a material, a feature not built yet, a place you don't serve, a competitor's name.
const BANNED_CLAIMS = ["gpx", "turn-by-turn", "made in utah"];

it("llms-full.txt never promises what the real pages don't", () => {
  assertNoBannedClaims(llmsFullTxt(site, llmsRegistry()).text, BANNED_CLAIMS);
  // Run it again with an EMPTY registry: a banned claim can hide in a
  // fallback string that only shows when there is no data to list.
  assertNoBannedClaims(llmsFullTxt(site, { ...llmsRegistry(), sections: [] }).text, BANNED_CLAIMS);
});
```

`phrases` is always your own list, kept where your tests live — a word nobody could write here stays true for one project and false for the next. Matching is case-insensitive substring (write the whole word when a shorter one would also match inside a longer one).

## Errors

`SeoError` has `code` (`invalid_config` for the site, path list or policy; `invalid_input` for one call's data), `where` (the function) and `issues` (every problem found, not just the first). Builders throw on bad data on purpose, so a mistake shows in a test rather than in Search Console. Where data comes from a database at request time, catch: `tryNode` for JSON-LD, `onInvalid` for the sitemap, a try/catch around `pageMetadata`.
