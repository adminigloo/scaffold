# The SEO & AEO bundle: what "add SEO from the igloo" means

When a project is told to add SEO (or SEO & AEO) from the igloo, it gets **the whole bundle below, installed and wired, with the admin report that proves it works**. Installing one package and calling it done is how the glass shop ended up with half a report (2026-12-02 to 12-03): it had the site plumbing and the audit, but not the traffic numbers, the AI-assistant referrals, the crawler log or Core Web Vitals that the card shop's report shows.

These packages are designed to go together. Treat them as one install.

**To add them, walk [seo-playbook.md](seo-playbook.md).** It is every step below and the ones around it (the baseline before any change, Google, the Business Profile, launch checks, the weekly and monthly upkeep) in order, each with why, how, the evidence that makes it done, and who does it. Start with the SEO doctor ([scripts/seo-doctor](../scripts/seo-doctor/README.md)), which checks the live site and the project against it. In Claude Code, the `add-seo` skill ([.claude/skills/add-seo](../.claude/skills/add-seo/SKILL.md)) walks it with you.

## The bundle

| Piece | Package | What the site and admin get | Status |
| --- | --- | --- | --- |
| Site plumbing | `@adminigloo/seo` | Page metadata, JSON-LD (one `@graph`), robots.txt, sitemap, llms.txt, IndexNow | Published |
| Site audit | `@adminigloo/seo-reports` | The "SEO & AEO" site health check: every check with the pages it found, SEO and AEO scores, run history | Published |
| Traffic and AI visibility | `@adminigloo/analytics` (+ `/client`, `/dashboard`, `/crawlers`) | Cookieless visits, sources (search, AI assistants by engine, social, campaigns), top pages, conversions (leads) by source, Core Web Vitals, the AI and search crawler log, KPI cards, trend charts, CSV export, and 0.7's readiness checklist (`getMarketReadiness`, `<MarketReadiness>`) | Published |
| Ad tags | `@adminigloo/analytics/ads` (0.7) | Meta, Google, TikTok and Pinterest tags that load nothing until an ID is set; US visitors on unless they turn them off, everyone else asked first, Global Privacy Control honoured; "Your privacy choices" for the footer; each sale or sign-up sent once with its event ID | Published with analytics 0.7 |
| Your own people left out | `@adminigloo/audience` | Owner, crew, testers and automation left out of every number | Published (peer of analytics) |
| Google Search Console | `@adminigloo/search-console` | Clicks, impressions, CTR and position by query and page (nightly pull), URL Inspection ("N of M pages on Google") | Published (0.1.0, 2026-12-04) |
| AI citations, share of voice | `@adminigloo/aeo` | Does ChatGPT / Claude / Perplexity name the business, and who it names instead | **Optional. Calls a paid AI API.** Only with the owner's yes, the model, the cost in cents and a hard cap (owner rule). The free AEO signals (AI-assistant referrals, AI crawler reads, llms.txt, the audit's AEO score) come from the packages above |

## The admin report that proves it (card-shop parity)

One page, "SEO & AEO", with a range picker (7 / 30 / 90 days, custom), a "Copy report" button (plain text, no AI call) and dated annotations on the charts, in this order:

0. **Ready to market:** the readiness checklist (`<MarketReadiness>`, analytics 0.7): each landing page's speed for real visitors, visits counted, sales and sign-ups with a source against the app's own counts, campaigns, the ad IDs, Search Console. Playbook phase 10. Nothing goes out (no ad, no outreach push, no marketing report) while it shows a FAIL.
1. **Hero metrics:** visits, page views, leads, leads per 100 visits, each against the previous period (analytics).
2. **Results by source:** leads (and jobs or revenue where the app links them) by search, AI assistant, social, direct (analytics conversions).
3. **Acquisition:** daily visits, traffic sources, top referrers, AI-assistant referrals by engine, AI crawler hits (analytics).
4. **Search performance:** clicks, impressions, CTR, average position; top queries and pages (Search Console).
5. **Pages on Google:** URL Inspection verdict per sitemap page (Search Console).
6. **Content:** top pages with visits and leads (analytics).
7. **Engagement:** engaged visits, day of week (analytics).
8. **Core Web Vitals:** real-visitor LCP / INP / CLS (analytics).
9. **Site health:** the audit with evidence and history (seo-reports).
10. **Search results before and after:** dated, hand-read rank checks with the method written down, so "SEO got better" is shown, not claimed.

Every empty section says in plain words when its numbers start. Nothing is invented.

## Setup checklist

The short form. The full steps, in order, are in [seo-playbook.md](seo-playbook.md) (phase numbers in brackets).

1. **Registry** (playbook 1.1, 1.2). Commit `.npmrc`:
   ```
   @adminigloo:registry=https://npm.pkg.github.com
   //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
   ```
   Put `GITHUB_TOKEN` in the hosting provider (Vercel: Production and Preview) **before** pushing anything that imports the packages, or the build cannot install them.
2. **Install, never copy** (2.1). `npm install @adminigloo/seo @adminigloo/seo-reports @adminigloo/analytics @adminigloo/audience @adminigloo/search-console`. Do not vendor package source into the app: updates stop flowing and the app drifts (the glass shop did this first and had to undo it).
3. **Database** (2.4). The seo-reports, analytics (`sql/` in the package plus its CHANGELOG) and audience tables, and the search-console tables (`sql/` in that package too — `gsc_daily`, `gsc_url_status` by default). Run on the preview database first, then production, before the code that uses them deploys.
4. **Wiring** (2.2 to 2.9, 3.x, 5.4).
   - One `site.ts` and path list for `@adminigloo/seo` (robots, sitemap, llms.txt, metadata, IndexNow).
   - The analytics beacon on public pages only, loaded so it never blocks rendering; never on admin, account or sign-in pages; never recording on previews.
   - Crawler hits recorded without database work inside the request proxy (the analytics README's pattern).
   - One daily cron step each for analytics maintenance and `@adminigloo/search-console`'s `runSearchConsoleCronStep` (or the instance's `runCronStep`), isolated so a failure can't break the app's other jobs.
   - Conversions recorded where leads happen (estimate request, contact message, booking).
5. **Google** (1.3 to 1.6, 5.x, 6.x).
   - Search Console **Domain** property, verified by DNS TXT. Submit the sitemap. Check URL Inspection on day one: "Indexing allowed?" must say yes.
   - Google Cloud: enable the Search Console API, create a service account with no project roles, add its email in Search Console as **Restricted**, create a JSON key, put `GSC_SERVICE_ACCOUNT_EMAIL`, `GSC_PRIVATE_KEY` (one line with `\n`) and `GSC_PROPERTY` (`sc-domain:example.com`) in the hosting provider, then **delete the downloaded key file**.
   - Google Business Profile verified (video at the business). It is the biggest lever for local searches and turns on Google review links.
6. **Privacy page** (4.6). One factual paragraph on the cookieless analytics (no cookies, Do Not Track and Global Privacy Control honoured), and once the ad tags are in, one on them (10.6, the paragraph in the analytics README).
7. **Prove it** (0.3, 0.4, 8.x). Lighthouse 95+ on public pages after the beacon; `site:example.com` on Google; "Refresh from Google now"; a site audit run; a dated rank baseline recorded before any changes.
8. **Ready to market** (phase 10), before any ad, outreach push or marketing report:
   - `<AdTags>` in the public layout, `<PrivacyChoicesLink>` in the footer, `<AdConversion>` (with the order number as `eventId`) on each confirmation page, all from `@adminigloo/analytics/ads`. They load nothing until the owner sets an ID.
   - `<MarketReadiness>` at the top of the SEO & AEO page, fed by `analytics.getMarketReadiness` with the app's own counts of sales and sign-ups.
   - An email sign-up with a reason to join, customer quotes on the home page, and for a store, Product markup with availability and a GTIN.
   - The doctor with `--speed --page <landing page>` shows no FAIL, and the panel shows none.

## Pitfalls already hit (don't repeat them)

- **Marketing before the site was ready** (the event app and the card shop, December 2026). Two marketing reviews spent their first pages on a home page real visitors waited 6.6 seconds for, no ad tags, a tracker that waited for a banner click (7 of the card shop's 21 paid orders had no source), no tagged links, no proof on the page and nowhere to leave an email. Playbook phase 10 and the readiness panel catch all of it first.

- **A noindex header kept Google out** (the glass shop, until December 2026): Search Console's URL Inspection showed `X-Robots-Tag: noindex` on its crawls of 2026-10-28 and 11-19, set by nothing in the app's code. Check it on day one (playbook 0.2; the SEO doctor checks it).
- **A client component imported a server module** (the Search Console env-var list from the ingest service). It pulled the database client into the browser and crashed the admin page on load. Keep shared constants in import-free files; test that report components import nothing from `server/`. `@adminigloo/search-console/env` ships this fixed: it has zero imports, so a "not connected" message can show `GSC_SERVICE_ACCOUNT_EMAIL`/`GSC_PRIVATE_KEY`/`GSC_PROPERTY` from a client component with nothing pulled in.
- **Neon's HTTP driver returns `integer[]` as strings.** `includes(1)` never matched, so "#1" counts read 0. Convert with `Number()`.
- **A `revalidate`d `sitemap.ts` did not refresh when a CMS page was saved.** Make the sitemap dynamic or revalidate it by tag.
- **Search Console numbers lag 2 to 3 days**; URL Inspection is immediate. Say so on the page instead of showing an empty chart.
- **A brand-new service account can take a minute or two** before Search Console accepts it ("email not found"). Wait and retry.
