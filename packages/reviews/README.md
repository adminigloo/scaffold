# @adminigloo/reviews

Customer reviews, out of the box: a public submission handler and a themeable
`<ReviewForm>` to COLLECT them, an admin moderation screen to approve/reject/
hide/feature them, a moderated review list underneath it all, short quotes
surfaced as a home page strip and a single quote near a buy button, and a
helper that adds `aggregateRating`/`review` to a Product's JSON-LD — all
built on one rule.

## The no-fake-reviews rule

**A quote is only ever a real, approved, non-test review with text to
quote — or there is no quote at all.** Below `MIN_REVIEW_QUOTES` (2), the
quote primitives return `[]`, the Product JSON-LD helper returns `{}`, and
the two display components render **nothing**: no placeholder, no "no
reviews yet" message, no made-up example quote, ever. A page with one real
review shows no reviews section at all, exactly as if it had none. "Verified
buyer" is never a flag an admin screen could be given a button to flip — it
is computed as `Boolean(orderId)` wherever a review is shown, so a review
earns the badge by being tied to a real order or it doesn't.

Ported from a production storefront's own `reviewQuotes.ts`/`toReviewQuotes`,
generalized off a product: this package reviews **the business**, not a
catalog item, so every project has something to review whether or not it
has `@adminigloo/catalog` installed.

## What you install, and what you get

| Install | You get |
| --- | --- |
| `@adminigloo/reviews` | The table (`./schema`); the store, the moderation handler and the public submission handler (`./server`); the two display components (`./ui`); the submission form (`./review-form`); the moderation screen (`./moderation`); the route table and permission keys (the root); and `sql/reviews-0.1.0.sql`. |

## 1. The table

```ts
// src/server/db/schema.ts
export { reviews } from "@adminigloo/reviews/schema";
```

Already have a table named `reviews`? Give the package's its own prefix:

```ts
import { defineReviewsTables } from "@adminigloo/reviews/schema";
export const { reviews } = defineReviewsTables({ prefix: "aig_" });
```

Run `sql/reviews-0.1.0.sql` on a host with no drizzle-kit, or generate your
own migration with drizzle-kit (works for either prefix).

**No product link on purpose.** `orderId` and `userId` are plain text, no
foreign key — like `@adminigloo/customers`' `customer_links.ref_id`, the
record they point at lives in a package this one doesn't depend on. A shop
that wants per-product reviews reads `orderId` back to its own order and
filters there.

## 2. Collecting a review

Mount the public handler — `createReview`'s HTTP front door — at any base
path:

```ts
// app/api/reviews/[...path]/route.ts
import { createReviewsPublicHandlers } from "@adminigloo/reviews/server";

const { handle } = createReviewsPublicHandlers({
  db,
  tenantId: "primary", // or resolveTenant: (req) => companyIdFromPath(req)
  rateLimit: (info) => myLimiter.check(info.ip), // OPTIONAL and a no-op when omitted — see below
  // verifyOrder: (input) => myOrders.belongsToThisReviewer(input.orderId), // OPTIONAL — see below
});
export const POST = handle;
```

Then drop the form on the page:

```tsx
import { ReviewForm } from "@adminigloo/reviews/review-form";

<ReviewForm
  baseUrl="/api/reviews"
  copy={{ heading: "Leave a review", confirmation: "Thanks — it's in for review." }}
/>;
```

In order, on a `POST {mount}/v1/submit`:

1. **A cross-site POST is refused**, before any other work — the same check
   the admin handler uses.
2. **zod**: a whole-number rating 1–5, a review with real words (1–4,000
   characters — the same cap `createReview` itself enforces, never two
   numbers that could drift apart), a display name (1–80 characters).
3. **The honeypot** (`website`): a filled one gets the **exact same success
   answer** as a real submission — `{ "ok": true }`, byte for byte — with
   **no database write at all**, not even a rate-limit check. A script
   probing the form learns nothing that tells it apart from a real one.
4. **The rate limit, IF WIRED** (`rateLimit`) — OPTIONAL and a no-op when
   omitted. **Leave it unset only on purpose**: the kit ships no rate-limit
   package of its own, and an anonymous form with nothing here can be used
   to flood the moderation queue with unlimited rows. Wire a real one
   (Upstash, Vercel KV, even an in-memory counter for a low-traffic site)
   before this goes live.
5. **A submitted `orderId` is used only if `verifyOrder` says it's real.**
   Omit `verifyOrder` and every `orderId` a visitor sends is dropped,
   always — this package never trusts an unverified order id from the
   client. There's no default verifier, because what "really belongs to
   this reviewer" means depends on your own order/session model.
6. **`createReview`** — which **always** lands the row `pending`. There is
   no path, anywhere in this handler or the store it calls, that marks a
   new review approved. A store failure is logged by its name and Postgres
   SQLSTATE and the business id **only** — never the rating, title, body or
   name someone wrote.

Want to call the same logic from a Server Action instead of fetching the
route? Build your own thin wrapper around `createReview` directly — the
honeypot/rate-limit/cross-site layer above is what the HTTP handler adds on
top of it.

## 3. Moderating

Mount the admin handler:

```ts
import { createReviewsAdminHandlers } from "@adminigloo/reviews/server";

const { handle } = createReviewsAdminHandlers({
  db,
  resolveTenant: (req) => companyIdFromPath(req), // or tenantId: "primary"
  authorize: (req, permission, tenantId) => can(req, permission, tenantId), // reviews.view / reviews.manage
});
export const GET = handle;
export const POST = handle;
```

| Route | Permission | Does |
| --- | --- | --- |
| `GET v1/reviews` | `reviews.view` | List, optionally `?status=pending\|approved\|rejected\|hidden`, paged with `?cursor=`. |
| `GET v1/reviews/{id}` | `reviews.view` | One review. |
| `POST v1/reviews/{id}/approve` | `reviews.manage` | Approve. Clears any rejection reason. |
| `POST v1/reviews/{id}/reject` | `reviews.manage` | Reject, with `{ "reason": "..." }`. |
| `POST v1/reviews/{id}/hide` | `reviews.manage` | Hide (an approved review that shouldn't be shown any more). |
| `POST v1/reviews/{id}/feature` | `reviews.manage` | `{ "featured": true \| false }` — shown first in quote ordering while featured. |

Spread `reviewsPermissions` into your own `definePermissions`, or on a
single-business site map the two keys onto your STAFF catalog (the same
pattern `@adminigloo/aeo`'s permissions use).

Then drop in the moderation screen — it talks to the handler above through a
`transport` prop, the same shape `@adminigloo/aeo`'s `<AiMentions>` and
`@adminigloo/signups`' `<SubscribersAdminPanel>` use:

```tsx
import { createReviewsModerationTransport, ReviewsModeration } from "@adminigloo/reviews/moderation";

<ReviewsModeration transport={createReviewsModerationTransport({ baseUrl: "/api/app/{id}/reviews" })} />;
```

Lists one status at a time (default `pending` — the queue that needs
attention) and offers approve, reject (a typed reason, never `prompt()`),
hide, and feature/unfeature (offered once a review is approved). A review
left by a test send (`isTest`) is labelled **TEST**, plainly, wherever it
appears — it's never counted in a real number or shown on the storefront
(see `./reviews.ts`).

## 4. The quotes

```tsx
import { listReviewQuotes } from "@adminigloo/reviews/server";
import { HomeReviewQuotes, InlineReviewQuote } from "@adminigloo/reviews/ui";

const quotes = await listReviewQuotes(db, tenantId); // featured first, then highest rated, then newest

<HomeReviewQuotes quotes={quotes} reviewsHref="#reviews" />
<InlineReviewQuote quotes={quotes} reviewsHref="#reviews" />
```

Both are plain server components — no hooks, no fetch inside them; load
`quotes` yourself and pass the result in. Both render nothing below the
threshold. **Themeable**: every colour is a `--airv-*` custom property that
reads the app's own `--color-*` tokens first and falls back to its own
light/dark value — override any of it with one ordinary rule, e.g.
`.airv-strip { --airv-accent: #7c3aed }`.

Building your own display instead of `./ui`'s two? Use the primitives
directly from the root: `toReviewQuotes`, `shortQuote`, `shortName`,
`hasEnoughQuotes`, `MIN_REVIEW_QUOTES`.

## 5. Product JSON-LD

```ts
import { productReviewJsonLd } from "@adminigloo/reviews";
import { product } from "@adminigloo/seo";
import { listReviews } from "@adminigloo/reviews/server";

const { reviews: rows } = await listReviews(db, tenantId, { status: "approved" });

product(site, {
  path: "/products/widget",
  name: "Widget",
  offers: { price: "39.99", currency: "USD" },
  image: "/widget.jpg",
  ...productReviewJsonLd(rows),
});
```

`productReviewJsonLd` is pure and has no `@adminigloo/seo` dependency — the
shape matches `@adminigloo/seo`'s `AggregateRatingInput`/`ReviewInput` field
for field, so it spreads straight in. `{}` with no real approved reviews,
`{ aggregateRating }` once some exist without text to quote, `{
aggregateRating, reviews }` once at least one has text. `aggregateRating`
is never written for a product with zero real reviews — Google is never
told a rating that doesn't exist.

## Not in 0.2

- **No guest review-request flow.** A personal, expiring `/review/{token}`
  link tied to an order, a request email (`@adminigloo/email`) and an admin
  batch-send screen with a typed-count confirm, an idempotency key per send
  and a claim lock so two admin tabs can't double-send the same buyer, were
  scoped for this package and intentionally left out — this was the gap
  analysis's own riskier half (real tokens, real batch sends to real
  customers), and the production reference it's ported from
  (one client app's `reviewRequests.ts`) is itself a ~1,300-line subsystem with its
  own token scheme, send lock and settings UI, not a quick add. Build it as a
  `./requests` module on this same package once it's been proven on one more
  live app, generalized off `@adminigloo/commerce` order data; don't ship an
  untested batch-sender as a kit default.
- **No per-product reviews, no rating summary/distribution widget, no
  "mark helpful", no admin response to a review, no photos.** All later
  increments, if a project needs them.
- **No built-in rate limiter.** `createReviewsPublicHandlers`' `rateLimit` is
  a hook, not an implementation — the kit ships none of its own (see
  section 2). Leaving it unset is a real choice a host has to make
  knowingly, not a gap in this package.
