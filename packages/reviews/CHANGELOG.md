# @adminigloo/reviews

## 0.1.2

### Patch Changes

- a628981: The README credits its reference code to "one client app" instead of naming it. No behavior change.

## 0.1.1

### Patch Changes

- c123a12: Comments, README examples and test fixtures name no client project, person or city any more ("Acme", "a client project", "the reference site" instead). No behavior change: the kit and the adminIgloo fork now carry the same neutral text.

## 0.1.0

### Minor Changes

- 76b8bb3: `@adminigloo/reviews` is now usable out of the box, end to end — a new project can collect and moderate reviews, not just display them. `createReviewsPublicHandlers` (`./server`) is the public submission handler: zod validation (a whole-number rating 1–5, a 1–4,000-character review, an 80-character name), a honeypot that answers with the exact same success and no write, a pluggable (and clearly optional) rate-limit hook, an `orderId` kept only when a `verifyOrder` hook says it's real, a new review always landing `pending`, and the same cross-site POST refusal the admin handler uses — errors are logged by name, Postgres SQLSTATE and the business id only, never anything a reviewer wrote. `<ReviewForm>` (`./review-form`) is the themeable submission form: the rating is an ordinary accessible radio group of five stars, the honeypot is visually hidden and out of the tab order, a polite live region carries both a field error and the confirmation with focus following it, every control is at least 44px, and it never opens a browser dialog. `<ReviewsModeration>` (`./moderation`) is the drop-in admin screen — list pending/approved/rejected/hidden, approve, reject (a typed reason, not `prompt()`), hide and feature, with the TEST flag always visible — talking to `createReviewsAdminHandlers` through a `transport` prop, the same shape `@adminigloo/aeo`'s and `@adminigloo/signups`' admin panels use. The guest review-request flow (a personal token link, a request email, an admin batch send) was scoped but intentionally left out as its own, riskier increment — see the README's "Not in 0.2".
- 76b8bb3: First publish. Customer review proof: a moderated review list (pending/approved/rejected/hidden, test sends kept out of every real number), the quote primitives (`toReviewQuotes`, `shortQuote`, `shortName`, `hasEnoughQuotes`, `MIN_REVIEW_QUOTES`) and two themeable display components (`HomeReviewQuotes`, `InlineReviewQuote`) that render nothing below the threshold — never a placeholder, never a made-up quote — and a helper (`productReviewJsonLd`) that adds `aggregateRating`/`review` to a Product's JSON-LD only once a real approved review backs it. Ported from a production storefront's own `reviewQuotes.ts`/`toReviewQuotes`, generalized off a product so any project can quote its reviews.
