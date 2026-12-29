# @adminigloo/signups

Visitor email sign-ups: a themeable form, zod validation, a honeypot, a
pluggable rate limit, an on-conflict-do-nothing store (one row per address,
one welcome email per double submit), a suppression list a public form can
never switch back on, and the admin count/list/CSV export.

**Not `@adminigloo/audience`.** That package excludes staff, testers and
automation from analytics — a different "audience" entirely. This package
collects a real visitor's own opt-in to a mailing list.

```ts
import { createSignups } from "@adminigloo/signups";
import { after } from "next/server";

const signups = createSignups({
  db,
  sources: ["home", "blog"],
  rateLimit: myRateLimiter, // see "Rate limiting" below
  sendWelcome: ({ email }) => sendLeadMagnetEmail(email),
  afterResponse: after,
});

// A Server Action a <SignupForm> calls:
export async function signUp(input: { email: string; website: string }) {
  return signups.signUp({ ...input, source: "home", sourcePath: "/" });
}
```

## What each entry gets you

| You import | You get | You wire yourself |
| --- | --- | --- |
| `@adminigloo/signups` | `createSignups` (the server function), `isSuppressed`/`suppress`, `createUnsubscribeHandlers`, the signed-link helpers. | `sources`, `sendWelcome`, `afterResponse`, a rate limiter, an unsubscribe secret. |
| `@adminigloo/signups/schema` | `subscribers` and `emailSuppressions` (`defineSignupTables`). | Your migration. |
| `@adminigloo/signups/admin` | `signupStats`, `listSubscribers`, `exportSubscribersCsv`. | Where the admin screen lives. |
| `@adminigloo/signups/ui` | `<SignupForm>` and `<SubscribersAdminPanel>` (React). | Your copy, your action, your transport. |

## Tables

`defineSignupTables({ prefix })` — default prefix `""`, giving plain
`subscribers` and `email_suppressions`. They are **kept separate on
purpose**: an earlier app's first design put `isActive`/`unsubscribedAt` directly
on the subscriber row, and its own public sign-up form "helpfully" switched
it back to active on a fresh submit — silently reactivating a real
unsubscribe, because anyone can type anyone else's address into a public
form (since fixed later in that app). With two tables that mistake can't
be reintroduced by accident: the public sign-up path never writes
`emailSuppressions`, and `isSuppressed`/`suppress` never read or write
`subscribers` beyond the display-only `unsubscribedAt` column. See
`src/schema.ts`'s module comment for the full reasoning.

## The server function

`createSignups({ db, sources, rateLimit?, sendWelcome?, onEvent?,
afterResponse?, onError? }).signUp(input, { ip? })`:

1. zod: email trimmed, lower-cased, capped at 254 characters; `source` must
   be on the `sources` allow-list; an optional `sourcePath`.
2. The honeypot (`website`): a filled one gets the **exact same success**,
   with no read, write or send at all.
3. The rate limit, if wired (see below).
4. The store: one atomic `INSERT ... ON CONFLICT DO UPDATE ... WHERE`
   statement — a double submit for a brand-new address inserts once and
   sends one welcome; a same-day resubmit moves nothing but
   `lastSignedUpAt`; a resubmit more than a day later welcomes again. No
   separate read-then-write, so no two concurrent requests for the same
   address can both decide to send.
5. `isSuppressed` — written to either way (so the answer's **timing** can't
   leak membership), but a suppressed address is **never** mailed and
   **never** credited with a `signup.created`/`signup.welcomed` event.
6. The welcome send and the event, through `afterResponse` (pass Next's
   `after` straight through) so a slow or failing send never slows or fails
   the visitor's answer. With no `afterResponse`, the same work still runs —
   awaited inline before `signUp` returns.

**No enumeration.** `signUp` returns `{ ok: true }` for a brand-new address,
an already-subscribed one, a suppressed one, and the honeypot — identically.
Only a malformed address, an unrecognized `source`, a rate limit or a
genuine store/send failure answer `{ ok: false, code, error }`.

**Errors never carry the address.** A thrown store or send error is reported
to `onError` by its error **name**, its Postgres **SQLSTATE** (if any) and
the address's **domain only** — never the local part, never the raw error
message (which, for a database error, often repeats the query's own
parameters).

### Rate limiting

The kit ships no rate-limit package. `rateLimit` is **optional and a no-op
when omitted** — leave it unset only on purpose. An anonymous form with
nothing here can be used to mint unlimited rows and unlimited welcome sends;
wire a real limiter (Upstash, Vercel KV, even an in-memory counter for a
low-traffic site) keyed however you like, usually by IP:

```ts
rateLimit: async ({ ip }) => {
  if (!ip) return { ok: true };
  const hit = await limiter.hit(`signup:${ip}`, { windowSeconds: 60, max: 5 });
  return hit.ok ? { ok: true } : { ok: false, retryAfterSeconds: hit.retryAfterSeconds, message: "Too many sign-ups from this network. Try again shortly." };
},
```

## Unsubscribe

Every welcome/lead-magnet send carries a signed link
(`signUnsubscribeToken(secret, email)` / `readUnsubscribeToken`) and RFC
8058's one-click pair (`oneClickUnsubscribeHeaders`). Mount
`createUnsubscribeHandlers({ db, secret, confirmPage? })` under one route:

```ts
// app/api/signups/[...path]/route.ts
import { createUnsubscribeHandlers } from "@adminigloo/signups";
const handlers = createUnsubscribeHandlers({ db, secret: process.env.SIGNUPS_UNSUBSCRIBE_SECRET! });
export const GET = handlers.handle;
export const POST = handlers.handle;
```

- `GET /v1/unsubscribe?t=…` — a header link opened in a browser: 303 to your
  confirm page. A GET **never suppresses** — link scanners and antivirus
  open every link in an email, which would silently unsubscribe everyone
  whose provider does that.
- `POST /v1/unsubscribe?t=…` — RFC 8058 one-click (the body
  `List-Unsubscribe=One-Click`, sent by Gmail, Yahoo or a mail app) or your
  confirm page's own form post. Suppresses at once.

Your confirm page itself (the human-facing "Unsubscribe from our list?"
screen) is your own Server Component/Action — call `readUnsubscribeToken`
and `suppress` directly; there's no reason to round-trip it through HTTP.

Generate the secret once: `openssl rand -base64 48` (`SIGNUPS_UNSUBSCRIBE_SECRET`, 32+ characters — `assertUnsubscribeSecret` checks).

## The React form

```tsx
import { SignupForm } from "@adminigloo/signups/ui";

<SignupForm
  source="home"
  sourcePath="/"
  action={signUp} // the Server Action above
  copy={{
    heading: "Get the planning checklist",
    body: "We'll email it to you once. After that we only write when there's something new.",
    confirmation: "You're on the list — check your inbox.",
    privacyNote: <>See our <a href="/privacy">privacy policy</a>.</>,
  }}
/>
```

Themeable with CSS custom properties (`--aisg-*`) on `.aisg-root`, the same
self-contained, `:where()`-scoped approach as `@adminigloo/booking-widget`. No
Tailwind or host CSS required; dark mode follows `prefers-color-scheme` or
`data-theme`.

### Honest copy

**Every word `copy` carries must be something the code behind it actually
does.** `heading`, `body` and `confirmation` have **no built-in default** —
a generic "Subscribe to our newsletter!" is exactly the shape of promise the
code behind it may not keep:

- Don't promise a frequency ("Weekly tips!") the sender doesn't schedule.
- Don't promise a discount the store doesn't actually offer at checkout —
  a sign-up form's "10% off your first order" that doesn't apply at the
  register is the single most common honest-copy failure in this category.
- Don't promise content ("exclusive deals") `sendWelcome` doesn't send.
- Say what the welcome email will contain, because that's what the visitor
  is trading their address for — and then make sure it does.

## Lead magnet, from your own data

A sign-up form converts far better when what it offers is immediate and
real, not "join our newsletter." The best lead magnet is usually something
your app can already generate from data it already has — a checklist built
from your own feature list, a printable built from your own catalog, a
report built from your own numbers — because it can't go stale (it's
generated, not hand-written) and it can't overclaim (it only says what the
data actually shows).

This is too content-specific to ship as a generic derivation engine — "the
best season to plant" only fits a product with month data, "a puzzle-hunt
planning checklist" only fits a puzzle-hunt builder. Ship it as a pattern
instead:

```ts
// A worked, minimal example: a lead magnet built from your own catalog.
// Swap `listFeatures()`/`listFaqs()` for whatever your app already has.
export async function buildWelcomeChecklist(): Promise<{ heading: string; items: string[] }> {
  const features = await listFeatures(); // your own data — never invented
  return {
    heading: "Your getting-started checklist",
    items: features.map((f) => `${f.name}: ${f.oneLineHowTo}`),
  };
}
```

Then hand its `items` to `@adminigloo/email`'s lead-magnet template
(`resources`), and link to it again in the confirmation. Gate nothing behind
a paywall the visitor hasn't been told about, and never show a stale count —
derive it at send time from the same source the rest of the app reads.

## Admin

```tsx
import { SubscribersAdminPanel } from "@adminigloo/signups/ui";
import { exportSubscribersCsv, listSubscribers, signupStats } from "@adminigloo/signups/admin";
```

`signupStats` (total / new this month / reachable / by source),
`listSubscribers` (search, source, reachable-only, paged) and
`exportSubscribersCsv` (RFC 4180) are plain functions over your `db`; wrap
them in whatever your app's admin transport already is and hand that to
`<SubscribersAdminPanel transport={...} />` (a small screen — it expects your
app's own admin layout/CSS, the same choice `@adminigloo/aeo`'s `<AiMentions>`
makes).

The export is safe to open in Excel, Google Sheets or LibreOffice: a value
that starts with `=`, `+`, `-`, `@`, a tab or a carriage return (an address
like `-2+3@example.com` is valid, and the sign-up page is whatever you pass
in) gets a leading `'`, so the spreadsheet shows it as text instead of
running it as a formula (CSV injection). That `'` is in the file itself:
strip it from any address that has one before importing the list into a
mail service.

## Not included

- **A rate limiter.** See "Rate limiting" above.
- **Per-company sign-up lists.** One list per deployed site (like
  `@adminigloo/search-console`'s one property per deployment) — a visitor who
  signs up is not yet anyone's customer. `defineSignupTables({ prefix })`
  gives a second, independent set if a future project needs one.
- **Review/testimonial capture.** A different package's job.
