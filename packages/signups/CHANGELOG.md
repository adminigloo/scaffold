# @adminigloo/signups

## 0.1.2

### Patch Changes

- a628981: Comments and the README credit the sign-up design to "earlier apps" instead of naming them or their commits. No behavior change.

## 0.1.1

### Patch Changes

- c123a12: Comments, README examples and test fixtures name no client project, person or city any more ("Acme", "a client project", "the reference site" instead). No behavior change: the kit and the adminIgloo fork now carry the same neutral text.

## 0.1.0

### Minor Changes

- 76b8bb3: First publish. Visitor email sign-ups, harvested from two live apps' sign-up forms (and a bug one of them fixed) and a studio site's guides list: `createSignups` (zod validation, a honeypot that answers with no read, write or send, a pluggable rate-limit hook, an atomic insert-or-conditional-update so a double submit sends exactly one welcome email and the answer never reveals whether an address was already on the list), `subscribers`/`emailSuppressions` tables kept deliberately separate so a public form can never switch a suppression back on, RFC 8058 one-click unsubscribe (`createUnsubscribeHandlers`, signed links), `signupStats`/`listSubscribers`/`exportSubscribersCsv` for an admin screen (the CSV writes any value starting with `=`, `+`, `-`, `@`, a tab or a carriage return with a leading `'`, so a spreadsheet shows it as text and never runs it as a formula), and a themeable `<SignupForm>` plus a small `<SubscribersAdminPanel>` (`@adminigloo/signups/ui`). Not `@adminigloo/audience`, which is a different "audience" (staff-traffic exclusion). Errors are logged by name, Postgres SQLSTATE and the address's domain only — never the address.
