# @adminigloo/testing

## 0.3.8

### Patch Changes

- c5fd518: Comments name no client, owner or project any more ("an earlier app", "a fan site", "a glass shop", "a back office" instead). No behavior change.
- Updated dependencies [c5fd518]
- Updated dependencies [c5fd518]
- Updated dependencies [c5fd518]
  - @adminigloo/auth@0.2.2
  - @adminigloo/stripe@0.9.1
  - @adminigloo/tenancy@0.9.3

## 0.3.3

### Patch Changes

- Updated dependencies [2e673ec]
  - @adminigloo/tenancy@0.9.0

## 0.3.2

### Patch Changes

- Updated dependencies [5125945]
- Updated dependencies [5125945]
- Updated dependencies [5125945]
  - @adminigloo/env@0.4.0
  - @adminigloo/permissions@0.4.0
  - @adminigloo/stripe@0.7.0
  - @adminigloo/auth@0.2.1
  - @adminigloo/db@0.2.3
  - @adminigloo/tenancy@0.8.1

## 0.3.1

### Patch Changes

- Updated dependencies [70f7cf7]
  - @adminigloo/stripe@0.6.0

## 0.3.0

### Minor Changes

- ed86e90: `@adminigloo/testing/forget`: prove that forgetting one company takes its rows from EVERY table and nobody else's. `plantCompanyRows(db, [a, b], { links })` reads the database itself (pg_catalog) and plants one row per company in every table with `tenant_id` and every table hanging off one (an estimate's lines, an order's items — `links` names children with no foreign key); `companyRowCounts` and `forgetReport(db, planted, { forgotten, kept, before })` then name the tables still holding the forgotten company's rows (`left`) and the ones that lost another company's (`lost`). A table a package adds later is planted and checked without anyone listing it.

### Patch Changes

- Updated dependencies [ed86e90]
- Updated dependencies [ed86e90]
- Updated dependencies [ed86e90]
- Updated dependencies [2de60cb]
  - @adminigloo/permissions@0.3.0
  - @adminigloo/stripe@0.5.0
  - @adminigloo/tenancy@0.8.0

## 0.2.4

### Patch Changes

- Updated dependencies [17ca6ea]
  - @adminigloo/stripe@0.4.0

## 0.2.3

### Patch Changes

- Updated dependencies [e3d0371]
- Updated dependencies [e3d0371]
  - @adminigloo/stripe@0.3.0
  - @adminigloo/tenancy@0.7.0

## 0.2.2

### Patch Changes

- Updated dependencies [786a643]
  - @adminigloo/tenancy@0.6.0

## 0.2.1

### Patch Changes

- Updated dependencies [2df95e8]
  - @adminigloo/tenancy@0.5.0

## 0.2.0

### Minor Changes

- cc16902: - `@adminigloo/testing/pglite`: `createPgliteDb({ schema })` builds a real
    in-process Postgres (PGlite) from a project's own Drizzle schema object
    (enums, tables, composite keys, unique constraints, checks, foreign keys with
    ON DELETE, partial and expression indexes), with a query log; `schemaDdl`
    gives the DDL alone. PGlite is an optional peer, loaded only when called.
  - Factories learn the new columns: `buildUser().provisionedAt`, and
    `buildTenant()`'s `createdBy`, `creationKey`, `suspendedAt`,
    `suspendedReason`, `suspendedBy` and `setupState`.
  - The fake identity provider marks its addresses verified by default
    (`unverifiedEmailIndexes` models one that isn't), matching auth 0.2.

### Patch Changes

- Updated dependencies [cc16902]
- Updated dependencies [cc16902]
- Updated dependencies [cc16902]
  - @adminigloo/auth@0.2.0
  - @adminigloo/permissions@0.2.0
  - @adminigloo/tenancy@0.4.0
  - @adminigloo/stripe@0.2.1

## 0.1.4

### Patch Changes

- Updated dependencies
  - @adminigloo/stripe@0.2.0

## 0.1.3

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @adminigloo/env@0.3.0
  - @adminigloo/tenancy@0.3.0
  - @adminigloo/auth@0.1.3
  - @adminigloo/db@0.2.2
  - @adminigloo/stripe@0.1.3

## 0.1.2

### Patch Changes

- Shared dependency versions moved to pnpm's `catalog:` protocol.
  
  `drizzle-orm` was written out in eleven manifests and `zod` in nine, so bumping
  either was a bulk edit nobody could review — and the failure mode of a missed
  line is silent: two packages built against two different minors of drizzle emit
  .d.ts files whose column types are structurally incompatible, and the error
  surfaces in a generated project as an unreadable mismatch between two packages
  that each look correct on their own. `pnpm-workspace.yaml` now names each
  version once.
  
  **Nothing changes in the published tarballs.** pnpm rewrites `catalog:` to the
  literal range when a package is packed, and the packed manifests were compared
  against the previous ones to confirm it: every dependency, devDependency and
  peerDependency range is byte-for-byte what it was. This is recorded because the
  manifests changed and because the replacement is a publish-time behaviour worth
  being able to find in a changelog, not because a consumer will see anything.
  
  There are TWO catalogs on purpose. The default names the single version this
  workspace builds and tests against; the `peers` catalog names the wider range
  published packages promise their consumers — `drizzle-orm` is built against
  `^0.45.2` and accepts `^0.45.0`, `zod` is built against v4 and still accepts
  v3.25+. Collapsing them into one entry would silently narrow every published
  peer range, which is a breaking change for every consumer one patch behind.
  
  A new test in `@adminigloo/create-app` fails if any workspace manifest goes back
  to spelling a catalogued range out, and if the ranges the generator writes into
  a new project drift from the catalog.
- Updated dependencies
- Updated dependencies
  - @adminigloo/auth@0.1.2
  - @adminigloo/db@0.2.1
  - @adminigloo/env@0.2.1
  - @adminigloo/permissions@0.1.2
  - @adminigloo/stripe@0.1.2
  - @adminigloo/tenancy@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies
  - @adminigloo/env@0.2.0
  - @adminigloo/db@0.2.0
  - @adminigloo/auth@0.1.1
  - @adminigloo/stripe@0.1.1
  - @adminigloo/permissions@0.1.1
  - @adminigloo/tenancy@0.1.1

## 0.1.0

### Minor Changes

- The helpers a generated project needs to test auth, permissions and Stripe with
  no live service.
  
  - `expectIdempotent` fires the same event twice and asserts exactly one side
    effect. Had it existed, both source repos' webhook bugs would have failed a
    test rather than reaching production.
  - Real signers, not stubs: `signStripePayload` is verified byte-for-byte against
    stripe-node's own generator, and `fakeIdentityProvider` signs with svix at the
    current time — a fixed timestamp makes the suite fail an hour later, which
    already happened here once.
  - `assertCatalogConformance` is what makes renaming a permission key safe:
    unknown references, unreachable keys, and stored grants pointing at a
    permission the catalog no longer declares.
  - `assertNotProduction` fails closed — it requires positive evidence that a
    target is disposable rather than trusting the absence of a red flag.
