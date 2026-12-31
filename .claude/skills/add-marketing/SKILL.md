---
name: add-marketing
description: Walk a create-app project through adding the marketing-pro bundle (server-side ad conversions, ad spend import, ROAS, catalog feed, domain verification), in order and with proof, or port the same pattern into a bespoke (non-create-app) app. Run the marketing doctor, work docs/marketing-bundle.md phase by phase, stopping at owner-only steps (Business Manager, ad accounts, tokens, billing) with the exact clicks. Use when asked to "add marketing pro", "add marketing-pro", "set up ads", "add Meta/TikTok/Pinterest/LinkedIn ads", "add server-side conversions", "ROAS report", "ad spend import", "set up the catalog feed", or to check where a site's paid-ad setup stands.
---

# Add marketing pro

You are walking a project through the marketing-pro bundle with its owner — the browser ad pixels' server-side backup, the daily ad-spend import and ROAS report, and the catalog feed. `docs/marketing-bundle.md` is the plan; `scripts/marketing-doctor` is the static check; your job is to do the developer steps, hand over every owner-only click with its exact path, and never call anything done without the evidence this doc and that tool actually produce.

## 0. Get your bearings (before touching anything)

1. **Is this project built with `@adminigloo/create-app`?** Check `package.json` for `@adminigloo/*` dependencies, or a `vercel.json` with the shape `renderVercelJson()` produces. If yes, go to **Part A**. If this is a bespoke app (hand-built, like a project that predates this kit, or one that chose not to use it) that already has — or wants — the same capability, go to **Part B** instead; do not try to force `create-app add marketing-pro` onto a project it was never generated from.
2. **Read, in full:** `docs/marketing-bundle.md` (the bundle, the admin report, every platform's exact clicks, the privacy and consent model, the pitfalls) and the project's own `CLAUDE.md` and memory. Project rules win over this skill — in particular, a project may have its OWN checkout/payment-code lockdown rule (several do); this skill never touches payment or checkout logic, only tracking and feeds.
3. **The SEO bundle is its own sibling doc, now also in this repo:** `docs/marketing-bundle.md` is a sibling of `docs/seo-bundle.md` (search and AI-assistant visibility, ported from the `millatix/kit` repo, this repo's predecessor, with `docs/seo-playbook.md` and `scripts/seo-doctor` alongside it). If asked to add BOTH SEO and marketing pro in the same session, the `add-seo` skill covers the SEO half — don't duplicate its work here.
4. **Find the live production address and current config** the same way the SEO walkthrough does: `site.ts`, `NEXT_PUBLIC_APP_URL`, the README, `vercel.json` — never from `.env` files, and never by pulling the hosting provider's own variables (`vercel env pull` is off-limits, here and everywhere).

## Part A — a create-app project

### A1. Run the doctor first

```bash
node scripts/marketing-doctor/marketing-doctor.mjs --project <project folder>
```

No network, no keys — it reads the project's own files. Report **bad news first**: any FAIL goes in your first line, with the exact file and env name it names. This is your baseline; keep the full output.

### A2. Install

```bash
create-app add marketing-pro
```

(Or, at generation time, `--marketing-pro`, alongside `--store` or a `one-time`/`both` business model if the project should also get the catalog feed.) This single flag implies `--ads` — don't add `--ads` separately first and expect a smaller diff; `add marketing-pro` is the one command.

**[Developer] Database, preview before production.** `@adminigloo/analytics`'s `sql/` folder has the full schema and the matching `upgrade-X-to-Y.sql`. Run it against the **preview** database, confirm the app still boots, THEN production — before the code reading those tables deploys. This is the same ordering rule `docs/marketing-bundle.md`'s setup checklist states and the SEO bundle already follows for its own tables; skipping the order turns "add a package" into a live 500.

**Verify (developer steps so far):** `pnpm typecheck`, `pnpm test` in the touched packages, the doctor again (should move any FAILs that were about missing code wiring, though most of its checks need the owner's env/admin steps below to fully clear).

### A3. Hand the owner the account work, one platform at a time

For each platform in `docs/marketing-bundle.md`'s "Platform runbooks" section — Meta, then Google, then TikTok, then Pinterest, then LinkedIn, in that order (Meta first: it's the one with the most steps and the one most likely to surface a blocker like the business-contact-email requirement or the non-discrimination policy acceptance; LinkedIn last: its ad-spend import needs an extra approval step with no fixed timeline, so it's the one most likely to still be pending when everything else is done) — **stop and tell the owner**, in a short numbered list:

- exactly what to click, copied from that platform's runbook section (the menu path, the setting, the value to choose — "Business Settings → Brand Safety → Domains", not "verify your domain");
- the **exact** env var name the result goes into (`META_CAPI_ACCESS_TOKEN`, not "the Meta token"), and that it goes in the hosting provider's dashboard, never in a file or the shell here;
- the specific, named gotchas from that platform's runbook section that apply to the step they're on (Meta's "without Dataset Quality API" choice and the Conversions API auto-connect decline are the two most consequential — repeat them inline, don't just link to the doc and hope they re-read it);
- what you'll check afterward (the corresponding Verify evidence: a token showing "set" on `/admin/marketing`, a verification tag showing "verified" in that platform's own dashboard).

Then wait. If the owner says continue meanwhile, work only the steps that don't depend on the one you're holding — e.g. the catalog feed route can be built and tested with a fake `CatalogFeedItem` fixture while Meta's Business Manager setup is still pending, but the first Meta ad campaign obviously can't start until the pixel ID and token both exist. **You never log into their ad accounts, type or paste a secret, accept the Instagram Shop Seller Agreement or any other legal agreement, add a payment card, or request a refund.** Those are the owner's clicks, every time, no exceptions — this bundle was specifically built so none of that work needs code.

### A4. Ad tag IDs, in admin

Once the owner has pixel/tag IDs from at least one platform, open `/admin/marketing` with them (or walk them through it) and save the values into the ad tag form. Confirm the save: a bad format should be rejected with the field's own error message, not silently accepted.

### A5. Ships, and the ready-to-market gate

Every change here follows the project's own rules for branches, commits and pushes. Before telling the owner any of this is "ready to market" (not just "installed"):

- `<MarketReadiness>` on `/admin/analytics` and `/admin/marketing` shows no FAIL.
- `scripts/marketing-doctor --project .` shows no FAIL.
- The privacy page already names every platform turned on — read it yourself; don't take "it probably already says that" on faith.
- At least one real conversion shows `sent` status per platform about to receive real ad spend, on `/admin/marketing`'s Server-side conversions panel.

## Part B — porting the pattern into a bespoke (non-create-app) app

Some apps (a project that predates this kit, or one built outside it on purpose) already have their own hand-rolled version of some or all of this — TrailDek's `src/server/services/adConversions.ts`/`metaAdSpend.ts`/`src/lib/metaCatalog.ts`, or an event app's `lib/ads/server-send.ts`/`server-report.ts`, are both real, working, independently-built examples this bundle was itself ported FROM. Don't assume a bespoke app needs the kit's packages wholesale; decide file by file.

1. **Inventory what the app already has** against the bundle table at the top of `docs/marketing-bundle.md`: browser pixels, server-side conversions, ad tag storage, ad spend import, ROAS, catalog feed, domain verification. Note what's missing, not what's different-but-equivalent.
2. **Keep bespoke code that's already correct and already tuned to that app's own consent model** — don't replace working, tested code with an untested port for the sake of using the kit. A real gap analysis found exactly this: an event app's own `lib/ads/server-send.ts` + `server-report.ts` + `ad-tracking-admin.ts` were more specific to that app's consent cookie (`rg_no_ads`) and GPC handling than the kit's generic version would be — the recommendation there was keep bespoke for what already works, adopt-from-kit only for the genuinely missing piece (that app's gap was ad-spend/ROAS reporting, which it had none of).
3. **Adopt the kit's pure, dependency-free pieces first** — they port with the least risk because they have no app-specific state to reconcile: `AD_TAG_FIELD_RULES`/`toPublicAdIds` (`@adminigloo/analytics/ads`), the Meta/TikTok/GA4 payload builders and `adRequestFacts` (`@adminigloo/analytics/server-conversions`), `toCatalogRow`/`toCatalogCsv` (`@adminigloo/seo/catalog-feed`). These are plain functions; wire the app's own data into them rather than importing the kit's DB-backed, tenant-scoped versions of `sendServerConversion`/`getAdTagIds`/`saveAdTagIds` unless the app is also willing to adopt the kit's own schema conventions (tenant-scoped tables) for its storage.
4. **Before writing or activating ANY ad-pixel or server-side-send code on a bespoke app, read its actual, live Privacy Policy text** — not a summary of it, not what you assume it says. A real, confirmed case: a shipped policy said, in writing, "we do not share it with advertisers" and "we do not use advertising cookies" while the same project was being designed to add exactly that. If the live text contradicts what you're about to wire, **stop and say so as a blocking legal issue**, not a code task — that text can only be changed by the business's own lawyer or the person who owns the content, never inferred or rewritten by you to make the contradiction go away.
5. **Check the app's actual consent-gating code against `docs/marketing-bundle.md`'s "Privacy" section's consent model**, don't just confirm a gate exists. A gate that exists but behaves differently (say, treating GPC as a soft preference instead of hard opt-out, or not distinguishing EU from US visitors) is not "at parity" with the model this bundle assumes, even though code is present.
6. **Run `scripts/marketing-doctor --project <that app's folder>`** even on a bespoke app — its four checks (verification tags, privacy-clause naming, test-event-code hygiene, ad-spend cron scheduling) are about file content and wiring, not about which package wrote the code, so they're just as valid run against hand-written files.
7. **File references worth reading before porting anything**, beyond the bundle's own source (`packages/analytics/src/{ads,ad-tags,server-conversions,ad-spend,ad-platforms,readiness,dashboard}.ts`, `packages/seo/src/catalog-feed.ts`): the design review that produced this bundle names exact file:line citations for every piece and is worth a skim before re-deriving a port from scratch (ask the person who requested the port where that design record lives, if you need it and don't already have it).

## Rules that never bend

- **Done means evidence, in the same message.** No "should work", no ticking a step from a diff alone. A conversion attempt row showing `sent`, a verification tag showing "verified" in the platform's own dashboard, the doctor's own PASS line — that's evidence; "I wired it" is not.
- **No paid AI API anywhere in this work.** Nothing in the marketing-pro bundle calls one, and nothing you add while installing or porting it should either.
- **Keys stay off this computer.** No `vercel env pull`, no downloaded token or key file left on disk, no secret typed into a script, a test, or the shell — not even to "just check" a format. The doctor's own test-event-code check exists because a value CAN end up committed by accident; it should never be typed here in the first place.
- **Never log into an owner's ad account, accept a legal agreement (Instagram Shop's Seller Agreement, Meta's non-discrimination policy) or an auto-connect prompt (Meta's "Conversions API with Meta"), add a payment method, or request a refund on their behalf.** Every one of these is a deliberate, informed decision only the account owner can make — the whole reason this bundle needs zero of your own credentials is so none of this work ever requires them.
- **The privacy policy's words come before the pixel, not after.** If you're about to wire an ad tag or a server-side send for a platform the live privacy text doesn't already name, that's a stop, every time — in a create-app project (where `src/legal.ts` is generated and already gets this right) and especially on a bespoke app (where it might not).
- **Don't change the consent model** (US opt-out, EU/UK opt-in, GPC-and-Reject-is-anonymous-only) **without the business owner's explicit, written say-so** — it reflects a real, measured decision, not an arbitrary default.
- **Local servers bind to 127.0.0.1** and are stopped when the check is done.

## Finish

1. Run the doctor again and save the output next to the earlier baseline.
2. Report, bad news first: which doctor FAILs existed before and after, the evidence for each developer step done, the owner-only steps still open with who owns each (always the business/account owner — never "the team" generically), and anything you could not verify, written as "not verified" rather than implied as done.
3. Name explicitly what's still manual by design (TikTok/Google/Pinterest ad-spend import — no API for any of the three; LinkedIn's own ad-spend import exists but needs LinkedIn's approval of this app's reporting access first, with no fixed timeline in its own docs, so it stays manual-entry until that lands; GA4's one-independent-proof status; TikTok's unverified `CompletePayment` event name; LinkedIn's Conversions API payload shape and Insight Tag snippet, both built from LinkedIn's own published docs rather than confirmed against a live account) so the owner doesn't mistake "installed" for "every platform is equally proven."
