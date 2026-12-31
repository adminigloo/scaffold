# Marketing doctor

> **Part of the marketing-pro bundle.** [docs/marketing-bundle.md](../../docs/marketing-bundle.md) is the full runbook; this doctor checks the five marketing-pro mistakes that have actually happened, listed in that doc's "Pitfalls already hit".

Point it at a project's folder. It reads a handful of that project's own files — never the network, never a real secret value — and prints **PASS**, **FAIL**, or **SKIP** (the thing it would check isn't in this project) for five checks:

```bash
node scripts/marketing-doctor/marketing-doctor.mjs --project .
```

1. **verification-tags** — a wired Meta or Pinterest pixel (`NEXT_PUBLIC_META_PIXEL_ID` / `NEXT_PUBLIC_PINTEREST_TAG_ID` named anywhere in the project) with no matching domain-verification env name (`NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION` / `NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION`). Neither platform will trust a catalog feed or a domain-scoped ad feature on an unverified domain.
2. **privacy-clause** — a wired ad-tag platform (Meta, Google, TikTok, Pinterest or LinkedIn) that the project's `src/legal.ts` never names. The privacy page must disclose an ad partner before its pixel goes live, not after — this is a real, already-hit mistake (an event app's shipped policy said "we do not share it with advertisers" with ad tags wired and ready to switch on).
3. **privacy-contradiction** — an ad tag wired, or marketing-pro's hashed-email-matching switch present at all (`sendHashedEmail`/`send_hashed_email` — an admin can turn it on with no code change, so its mere presence in the project is what counts, not today's database value), while the privacy content still carries a flat denial like "we do not share it with advertisers" or "we do not use advertising cookies". An event app's real policy had exactly this: a denial that would be false the day a pixel went live.
4. **test-event-code-in-prod** — `META_CAPI_TEST_EVENT_CODE` or `TIKTOK_EVENTS_TEST_EVENT_CODE` given a real value in a file the project would actually ship (`vercel.json`, a committed `.env`/`.env.production`/`.env.local` — never a `.example`/`.sample` file, and never `src/env.ts`, which only ever *declares* the name). Leaving a test-event-code set while real ads run diverts every real sale into that platform's Test Events tool instead of counting it.
5. **ad-spend-cron** — marketing-pro's ad-spend route (`app/api/cron/ad-spend/route.ts`) exists but `vercel.json`'s `crons` array never schedules `/api/cron/ad-spend`. The daily Meta spend re-import silently never runs, and the Paid Campaigns report's spend side stays empty with nothing to say why.

- **No dependencies, no build, no network.** Plain Node, reads a fixed, small list of files this bundle actually touches (`src/site.ts`, `src/legal.ts`, `src/server/marketing-pro.ts`, `vercel.json`, …) with `fs.readFileSync`; a file that doesn't exist is skipped, not an error.
- **"Wired" (or "present") means named in code, not live.** This doctor can't see what value a hosting provider's dashboard has for an env var, or what a tenant's `analytics_ad_tags` row actually has saved for `send_hashed_email`, and doesn't try to — keys stay off this computer, and this is a file check, not a database read. "Wired"/"present" means the project's own source or config *names* the variable or the switch.
- **Nothing printed that is secret.** It never reads an actual token value; the one check that reads a *value* at all (`test-event-code-in-prod`) only ever quotes a test-event code, which by Meta's and TikTok's own design identifies a *test tool*, not an account.
- **Exit code:** 1 when any check FAILs, 2 on a usage error, 0 otherwise (PASS or SKIP). Usable in CI.

## Options

| Flag | What it does |
| --- | --- |
| `--project <folder>` | The project's root folder (with package.json). Required. |
| `--json` | Print the results as JSON instead of text. |
| `--help` | Show usage. |

## Why this isn't `scripts/seo-doctor`

The igloo kit's own `seo-doctor` (`scripts/seo-doctor`, a live-site, GET-request checker — see `docs/seo-bundle.md`) is a SEPARATE script, not something this doctor should merge into: every one of this doctor's five checks is static (project files only), because all five mistakes it catches are config/wiring mistakes, not something a live HTTP request would reveal. The two check genuinely different things (a live site's pages vs. a project's own committed files), so they stay two scripts.

## Tests

```bash
npx vitest run --root scripts/marketing-doctor
```

Unit tests for each of the five pure check functions, plus a few integration cases that write a throwaway project to a temp directory and run `runMarketingDoctor` against it end to end — one deliberately wired wrong (to prove every check actually fires), one wired the way `create-app --marketing-pro` actually generates it (to prove a real, correct project reports clean).
