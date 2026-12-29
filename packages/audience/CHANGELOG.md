# @adminigloo/audience

## 0.3.3

### Patch Changes

- a628981: Comments, the README and test fixtures name no client project or person any more: the examples use a made-up business at `acmehunts.example`, a made-up person ("Robin Hale") and "a MySQL app". Two visible strings change, with tests pinning them: the "Label (optional)" field's example reads "Robin's consultant", and the sentence for an internal-domain rule that is not a domain ends "(try example.com)." Nothing else a person sees, and nothing the package does, changes.

## 0.3.1

### Patch Changes

- 33476d0: The History line a daily `maintain()` leaves reads the way a person would say it: "Maintenance: 2 new marks (3 rules re-applied; 1 person by your developer's rule)" instead of "2 new marks (3 rules re-applied, 1 people by the code rule)". Every count in that line takes its right singular or plural ("1 new mark", "1 rule", "1 person"; "1 mark of removed rules cleared").

## 0.3.0

### Minor Changes

- ed86e90: Delete a company (create-app 0.37): `forgetTenant(db, tenantId)` from the root takes every row this package keeps for one company — who it leaves out of its numbers: rules, marks, links and clean-ups (your `tables` from `defineAudienceTables`) — children first, each statement filtered by the company's id, on the caller's transaction. Returns the rows each table lost; refuses an empty id and the site's own ("*"). Proved per package on PGlite with `@adminigloo/testing/forget`: every table planted for two companies, the first forgotten, nothing of the second touched.

### Patch Changes

- 2de60cb: No "Something went wrong" where the cause is knowable. An answer that isn't the package's own (a platform's error page, a proxy, a timeout) is read by its status — signed out (401), no permission (403), not here any more (404), too big (413), too many tries (429), the site not answering (502, 503) or too slow (504) — instead of "Unexpected answer from the server (502)." or the generic line; the generic sentence is left for a truly unknown failure. A dropped connection on the customer's invoice page says so, and "Couldn't reach the server." tells the person to check their internet connection.

## 0.2.0

### Minor Changes

- 3a02598: One audience per company (0.2.0).
  
  - **`createAudiences({ store, secret, …, forTenant })`**: one store and one secret, one instance per company (`audiences.for(id)`, the same instance every time, up to 500 kept). `forTenant` gives each company's own facts — who its team is, its people, its sessions. `createAudienceRegistry` is the same over any factory.
  - **`createAudienceAdminHandlers`**: a company's rules over HTTP — `GET v1/rules`, `POST v1/rules/preview`, `POST v1/rules`, `POST v1/rules/{rule}/remove` — with `AUDIENCE_ADMIN_ROUTES`, the permission fragment `audiencePermissions` (`audience.manage`: owner, admin) and `COMPANY_RULE_KINDS`. Another company's rule is "not found". Plain-word errors.
  - **`<AudienceSettings>`** and `createAudienceTransport` on `./ui`: the rules panel, drop-in, loaded and refreshed through the routes.
  - A row source's `where` may carry `null` (`IS NULL`), for analytics 0.3's "a company's own pages here".
  - Ships `sql/audience-0.2.0.sql`. No table changes from 0.1.
  - **A preview never says whether an address has an account**: for a one-person rule (`email`, `user`) the handlers report the visits it would leave out, with no people count. `listUsers` must return only the tenant's own people (README).
  - **An owner's words**: `COMPANY_RULE_KINDS` is a team member's email, everyone at an email domain, an office or home internet connection, a monitoring tool; the labels, hints and messages say so ("An office or home internet connection", not "Network (IP range)"); the code-only rule is tagged "Set by your developer".
  - Move to 0.2 together with `@adminigloo/analytics` 0.3.

## 0.1.0

### Minor Changes

- First release: keep staff, testers, automation and a named list of people out of an app's numbers, and clean the numbers already polluted. It was built for a client's requirement on two consumer apps (one on Drizzle and Postgres, one on MySQL).

  **The model**
  - Eleven rule kinds: `user`, `email` (Gmail dot and `+tag` folding), `email_domain`, `email_pattern` (substring or glob), `org`, `event`, `order`, `visitor`, `network` (IPv4/IPv6 CIDR), `host` (a production allow-list) and `user_agent`. The app's own rule in code, `isInternal(user)`, sits beside them.
  - Zero-config defaults: `+clerk_test@` and `+test@` addresses, the reserved domains, local hosts and `*.vercel.app`, the automation user agents, `navigator.webdriver`, a smoke-test header whose value is derived from `AUDIENCE_SECRET` (`audience.testHeader`), and crawlers counted apart as `bot`. Each group can be switched off.
  - A fixed reason precedence, so each session is counted under exactly one reason and the per-reason counts add up to the total. An automation user agent is never also called a bot.
  - Each reason marks what it is about. Reasons about the person (role, named user, email, domain, pattern, org membership) mark the device and the user. Reasons about one request (automation, bot, non-production, network) mark the **session** passed as `sessionId`, so one visit from the office network never wipes a customer's history. A test event or order marks the acting session, never the device.
  - An `org` rule's members are internal, at intake and in history (through `user.orgIds` from `listUsers`). Event and order rules mark the event or order itself and say plainly that session counts do not change.
  - A production-host miss is owned by the `host` rules that caused it, so removing a mistyped rule counts those visits again.

  **Storage and privacy**
  - Four tables under a configurable prefix (default `aig_audience_`): rules, marks, links, runs. A partial unique index makes every write idempotent.
  - Nothing is ever hard-deleted. Removing a rule disables it and clears its marks.
  - A mark can never outlive its rule: the Drizzle store inserts a rule's mark only while the rule is active, checked in the same statement with the rule row share-locked, so an instance still caching a removed rule writes nothing. `maintain()` clears any such mark a custom store let through.
  - There is no IP column anywhere. Network rules are matched in memory and the address is dropped.
  - Links store `HMAC(AUDIENCE_SECRET, tenant ‖ userId)` (pseudonymous), never the user id. There are two modes: `internal-only` (the default) and `pseudonymous`. A link is written only when the call says the browser did not opt out (`headers` or `privacyOptOut`), so Global Privacy Control and Do Not Track are honoured by `observe` and `classifyActor` alike.
  - `previousSecrets` keeps links readable across a rotation of `AUDIENCE_SECRET`. A secret must be 32+ characters and not a placeholder.
  - Ids from cookies and request bodies are cleaned (at most 200 characters, no control characters; numeric ids become their digits) before anything is written.

  **Reads**
  - Exclusion is a read-time `NOT EXISTS` anti-join: `countedVisitorSql` / `countedSubjectSql` as Drizzle `sql`, or `countedVisitorClause` as text with `?` or `$n` placeholders. App rows are never rewritten.
  - The visitor fragment requires `time` and `session` (null on purpose), so a rule's "only from" date and session marks cannot be dropped by omission, and "Excluded: N" always matches the report. Columns must be qualified with the app's alias (a bare `id` would resolve to the marks table). Identifiers take each dialect's own quoting.
  - `includeInternal` is a per-request switch, never stored.
  - `excludedBreakdown(window)` returns `{ total, byReason }`, and the parts sum to the total.
  - `indexMarks` / `excludedReasonOf` answer the same question in memory, for sessions built in JavaScript (the MySQL app).

  **Cleaning history**
  - `preview` is a dry run over the last 30 days, 90 days and all time; it never writes.
  - `apply` writes in batches and is idempotent. The first run leaves a run row and an annotation sentence ("N sessions excluded back to <date>"); a repeat that finds nothing new writes neither.
  - `remove` restores the numbers exactly and re-applies the remaining rules to whatever lost a mark; a remove that failed half-way is finished by running it again.
  - `unmark({ …, sources: "all" })` restores a real customer a default, the code rule or a visit-only fact wrongly excluded. `maintain({ pruneRoleMarks: true })` optionally clears the code rule's marks for people it no longer names.
  - Also included: `backfill(adapter)` for joins only the app knows (its dry run and real run count the same thing: subjects newly excluded), a daily `maintain()`, hand marks, "mark this browser", and device links (at most `maxDevices` browsers each, the maker encrypted inside the token, no chart annotation per redemption). Two admins adding the same rule at once get `duplicate_rule`, never a database error.
  - Annotations and run summaries never carry a rule's free-text label or note; emails are masked and patterns and single IP addresses shortened.

  **The rest**
  - `observe()` and `classifyActor()` never throw. A failing store degrades to "counted, defaults still apply". Active rules are cached for 60 seconds, a load that lands after `invalidate()` never restores the old list, and `getUser` answers are cached for a minute.
  - Email matching normalises Unicode (NFKC), folds a dotted capital I, compares internationalised domains in punycode and caps an address at 254 characters. Email globs use a linear matcher: a pattern like `*a*a*a…b` cannot stall a request.
  - `visitorIds: "rotating"` for a cookieless visitor key: device marks refuse and preview says how far a person rule reaches.
  - The `./core` entry has no peer dependency, for MySQL or non-Drizzle apps, and the package no longer depends on `@adminigloo/db`. It defines the `AudienceStore` interface (its contract spells out the MySQL pattern) and ships the SQL builders for the two queries over the app's own rows. CommonJS consumers get their own `.d.cts` types.
  - `./ui` has `IncludeInternalToggle`, `ExcludedNote`, `AudienceRulesPanel` (preview before add, run history, `canEdit`, `maskEmails`, which defaults to masked for viewers who cannot edit), `MarkThisBrowserButton` and `UnfilteredSourcesNote`. They are display only and take plain data plus callbacks; a callback may resolve `{ error }` (how a server action keeps its reason in a production Next build) and the component shows it. The toggle follows only paths, queries, fragments and http(s) URLs. Tokens are zero-specificity `--aiu-*` properties; contrast is WCAG AA in both themes (measured per pair); every target is 44px; forced colours are supported.
  - `./testing` has `assertCountedReads`, a source guard that fails the build when a file reads the analytics tables without the counted predicate, unless an exemption gives a reason. It checks per file; the README says what that misses.
  - Masking for the analytics role happens on the server: `j***@gmail.com` with a per-response salted tag (`viewModel({ canSeeEmails: false })`), user and device ids, email patterns and single-address networks shortened. The add-rule schema's public type names no zod type, so it reads the same on zod 3 and 4.
  - An optional `@adminigloo/license` gate (feature `audience`) guards the cleaning work, never intake, reports or removal.
