# @adminigloo/estimator

## 0.11.0

### Minor Changes

- 688c82e: The estimate emails look like the business that sends them, and carry the quote itself.
  
  Every email the comms listener sends (the customer's copy of an estimate and the office's new-lead notice; the quote, its follow-up, the thank-you on accepting and the note when it expires; the office's notice when a quote is accepted, declined or lapses) now has a designed HTML part, built on comms 0.7's `renderEmailDocument`: the company's logo and name under a bar of its brand color, a greeting and one plain line, then the quote: its number, date and good-until date, every line with what it rests on and its quantity ("2 × $200.00" when one costs a whole number of cents) and amount, the discount, subtotal, sales tax and a bold total, the monthly lines in a card of their own, and the business's terms. One button ("Review and accept", "Pick a time for the work", "Open the quote") where the text email has a raw link, and a footer with the company's address, phone (`tel:`) and email (`mailto:`). The office's emails open with a summary card (who, what happened, the total), then the customer's details, the lines and a button into the app, with the business's name alone in the footer. The quote shown is the one the customer's page shows (`peekQuote`); if it can't be read, the event's snapshot stands in.
  
  - **The number is the one the subject shows.** The quote card's title, the office's summary and the preview line take the number from the variables the text was rendered with (comms 0.7's `EmailHtmlContext.vars`), not from the stored row. A host that shows its numbers differently from how they are stored (a dealer's "Q-2026-0001" over the stored "EST-2026-0001") and maps them in the event and in its `beforeSend` wrapper gets the mapped number in the HTML too, the queued follow-up included.
  - **The plain-text part is unchanged**: still the template the owner edits in Messages, with the link in full. When an owner has edited a template, the HTML keeps their words, with the link lines taken out (the button carries the link): what they wrote before the link opens the email, and what they wrote after it (a sign-off) closes it, under the quote and the button (`estimatorOwnerWords` returns `{ opening, closing }`).
  - **Nothing a customer typed becomes markup or a link**: every value is HTML-escaped, and names, addresses, notes and line details are broken where they look like a web address, as in the text.
  - **`EstimatorCompany.address`** (optional): the company's address, one line or Tenancy's parts, for the footer (`companyAddressLine`). **`EstimatorCompany.logoWidth` / `logoHeight`** (optional): the logo file's own size, which Tenancy 0.9.3's `companyProfile` returns, so the emails write the size they draw the logo at and Outlook for Windows shows it. `company: (id) => tenancy.companyProfile(id)` passes both as they are.
  - New exports from `./comms`: `estimatorEmailHtml`, `estimatorEmailParts`, `estimatorOwnerWords`, `quoteFromSnapshot`, `isQuoteEmail`, and the type `EstimatorOwnerWords`.
  - Needs comms 0.7 (the designed emails import its frame): the version step moves the comms peer to `^0.7.0`.

### Patch Changes

- 688c82e: **The customer's copy of a lead no longer carries the quote's terms.** A starter's quote wording may name the change rate (`{rate}`), which is for the office and for a quote staff send. Since 0.10 the automatic copy a visitor gets on submitting an estimate (`estimate_lead_customer`) put that wording, rate included, in its estimate line, and 0.11's designed HTML showed it in the estimate card too.
  
  - **estimator**: the event snapshot carries the starter's public wording beside the quote's (`EstimateSnapshot.publicStarter`, filled from the estimate's own kept terms, only when `starter` is set). For a customer, about an estimate no quote has gone out for, `estimatorEmailVars` / `estimatorEmailParts` say the starter in those public words (what the price card showed), or say no starter sentence when the snapshot has none; the text part and the designed card follow. The office's new-lead notice, the quote page, the quote email and every later quote email keep the quote's wording, unchanged. `estimateStarter(…, "public")` is null for a stored public wording that names `{rate}` (the rules already refuse one). A host that writes its own customer emails from the snapshot should use `publicStarter` before a quote is sent.
  - **estimator**: the inbox's preview line (the designed email's hidden preheader) of the quote, its follow-up, the thank-you and the office's quote notice writes the total with the same formatter, from the same quote, as the card's bold total ("Quote EST-2026-0001 for $5,000.00."), never from the text's `totalText` / `headline` variables, which had shown "$5000.00" in Gmail's preview while the card said "$5,000.00". The amount is the total alone (the card shows the tax).
  - **create-app**: pins `@adminigloo/estimator` 0.11.0.
- Updated dependencies [688c82e]
  - @adminigloo/comms@0.7.0

## 0.10.0

### Minor Changes

- 8265cce: Software features, estimate rules, and estimates of several lines priced together (0.10). Every business without estimate rules, and every other recipe, answers exactly as 0.9.1 did: a new test holds the config, `calculate`, a lead's snapshot and emails, its rows after a recompute and its quote to 0.9.1's, byte for byte.
  
  - **The `software_feature` recipe.** A tier (an index; "From scratch" is priced on the call) and counts ("per" multiplies the tier, "extra" adds hours above what's included; a count up to 1 is a yes/no). "Not sure" is -1 (`NOT_SURE`): a count is priced at its own band and the line widens to 80%–130%. The quantity is `hours`, one hour of labor per hour at the product's rate and margin. A line whose every count is within what's included is `included`: $0, never "quote requested", left off the price card and kept on the saved estimate at $0 with what was answered, so staff see it. An estimate with nothing to price (every line included) is `needs_inputs` with a `message` ("Pick at least one feature…"), and the submit refuses it: no $0 lead. Customers read words, never hours, and a missing answer on a software feature never says "the measurements". `StepperField.notSure`, `PublicProduct.stage` and `PublicPrice.working` are new, each present only on software features.
  - **Estimate rules** (`estimator_settings.estimate_rules`; `GET|POST {base}/v1/admin/estimate-rules`, `estimator.view` / `estimator.pricebook.manage`; PUT is accepted too): modifiers, the base product, the minimum and its starter, the monthly lines, the change rate and warranty days. `fillRuleWording` fills `{price}`, `{rate}`, `{upkeepFloor}`, `{months}`, `{warrantyDays}`, `{requiredBelow}` and `{upkeepTerm}` ("required for the first year if the final price is under $8,000", the words the price card, the quote and the emails use, so a starter never contradicts its monthly line); a bad placeholder, or `{rate}` in the public wording, is the new `invalid_estimate_rules` (400). `PriceBookChange.kind` gains `"rules"`. `PublicConfig.estimate` is present whenever the business has rules (the public questions, maybe none), so the widget prices its estimates as a whole.
  - **`composeEstimate`**, the order of operations as one pure function (modifiers on feature work, compounding; the discount at the point; the minimum last, once something is priced; tax over every line; monthly lines from the one-time price before any discount), and **`foldHiddenAdjustments`**, which spreads a modifier the customer isn't shown over the feature lines on the public price, the quote, the event snapshot and its emails, and the invoice (`customerLinesOf(items)`).
  - **`POST {base}/v1/calculate-estimate`** prices up to 20 lines with **`priceEstimate`**, the same function the submit saves with. It passes `rateLimit` (the `calculate` bucket) before its body is read; the new optional `rateLimitLines(req, { tenantId, keyId, lines })` lets a limiter count its lines once the body is parsed. The submit takes `modifiers`, `useType` and `customerCompanyBand`; anything but internal use is licensed on the call.
  - **A line priced on the call** makes the estimate read as partial (`PublicEstimatePrice.onCall` "part", `onCallNote`): the minimum and the monthly lines are "for the parts priced here", and the rest is said to be extra, on the card and in the lead's emails; a first term that would be required reads "required for the first year if the final price is under $8,000" (`"if_under"`), since the call can push the price over. When every feature is priced on the call ("all") there is no one-time price, no base, no minimum and no monthly amount. **Nothing priced, no upkeep:** an estimate with nothing priced here (every feature on the call, or a staff estimate whose every line is included at $0) saves each monthly line `pending` ($0, never required); the staff detail and the quote leave it off, the event snapshot carries `pending: true`, and the first priced line brings it back at its price.
  - **What an estimate says is kept on it** (the new `terms` column: the minimum's label, the starter and its wordings, the change rate, the warranty days). The quote, the staff detail and the event snapshot and its emails are worded from it and from the estimate's own minimum and monthly lines, never from the rules as they are now: editing or clearing the rules never changes an open quote.
  - **Owner defaults a host can change** (README): A, a monthly amount the engine works out (a percent of the one-time price) is rounded to whole dollars (half up) and stored so (`wholeUnits`: $624.60 a month is kept as $625), so the estimate, the quote and an invoice show the same monthly figure, while an amount the business set (the floor `floorMonthlyCents`, a per-unit line's `monthlyCentsEach`) is used exactly as entered, never rounded, and one-time amounts stay in cents (an estimate shows whole dollars, the quote the cents it bills); B, a percent monthly line's amount follows the one-time price before any staff discount (`afterDiscount: true` on the rule follows the price after it), and whether its first term is required follows the FINAL price after the discount, decided the same way on the quote, the staff detail and the `quote.sent` event's snapshot and its email (`requiredAtPrice`, `requiredFor`; the snapshot at the price being sent, discount or not, through `loadSnapshots(…, { atSentPrice: true })`): a discount that takes the price under the amount makes it required on all three; C, a hidden modifier is folded into the feature lines on the invoice (`customerLinesOf`; pass the raw lines to bill it by name).
  - **`startingPrices` under estimate rules**: each service's "from" is the smallest ESTIMATE with it (the base product and the minimum in), never a feature's own price below the minimum, with the new `StartingPrice.basis` `"build"` (a page says "Builds from $4,000"); the base product and the add-ons aren't listed as services. Every other business: `basis: "item"`, prices as before.
  - **No real price book in the kit**: the made-up studio fixture has its own features, names, order, hours and wording.
  - **Monthly lines are never items**: stored in the estimate's `recurring`, outside tax, the discount and the invoice. The quote shows them below the total (`recurring`, `monthly`) with the starter's terms (`starter`); the staff detail adds `modifiers`, `minimumCents`, `monthly`, `licensedOnTheCall`, and per line `hours` (null without costs.view), `stage`, `kind`. Adjustment lines can't be edited or removed (`not_changeable`); a recompute rewrites them. Staff set `useType`, `customerCompanyBand`, `modifiers`, `minimumCents` and `recurring` on a draft.
  - **Upgrade:** run the README's `upgrade-0.10-sql` (nine `ADD COLUMN IF NOT EXISTS`, nothing backfilled). `SampleProduct` gains optional `pricingBasis`, `marginBp`, `rangeMode` and `contingencyBp`; `LoadCatalogOptions` gains `estimateRules`. `cents` moved to the arithmetic module (re-exported where it was).

## 0.9.1

### Patch Changes

- c5fd518: Comments name no client, owner or project any more ("an earlier app", "a fan site", "a glass shop", "a back office" instead). No behavior change.

## 0.7.1

### Patch Changes

- c8e6b64: Visible text now uses American spelling; no identifiers, stored values or event names changed. The brand-color validation message reads "Use a color like #0d6b64."
- Updated dependencies [c8e6b64]
  - @adminigloo/comms@0.6.1

## 0.7.0

### Minor Changes

- ed86e90: Past records with their real dates (staff and server paths only; no public route takes a date): `createEstimate(…, { occurredAt })` and `POST v1/admin/estimates` with `occurredAt` make the estimate on that day (its number is that year's); `setEstimateStatus(…, { occurredAt })` and `POST v1/admin/estimates/{id}/status` with `occurredAt` record it sent, accepted, declined or reopened that day — `"sent"` with a date emails nobody, and the customer is never told. A date in the future, before 2000 or before the estimate was made is refused (400 `invalid`, naming `occurredAt`). A date alone ("2025-06-14") is that day where the company is (its time zone; noon there, never moved before the record it belongs to or past the moment it was typed in), and "today" is today there — a morning entry in Tokyo is not "in the future"; a full timestamp is the instant it names. A past quote whose time ran out before it was typed in expires silently: the sweep (cron, POST admin expire, a link opened, the list) moves it to expired and emails nobody, never "your quote has expired" about last year's quote. A past date on the staff routes needs its own key, `estimator.history` ("Enter past records", owner and admin by default); without it, 403 in plain words. New nullable `entered_at`/`entered_by` say when and by whom it was typed in; the staff detail carries `enteredAt`/`enteredBy` and "Entered from past records" on its timeline. `HISTORY_EARLIEST`, `historyDateSchema` and `parseHistoryDate` are exported.
  
  **Upgrading from 0.6:** two nullable columns on `estimator_estimates` (`pnpm db:generate`, or the README's two `ALTER TABLE`s).
- ed86e90: Delete a company (create-app 0.37): `forgetTenant(db, tenantId)` from the root takes every row this package keeps for one company — its price book, estimates and their lines, quote links, photos' records, measurements, website keys and settings — children first, each statement filtered by the company's id, on the caller's transaction. Returns the rows each table lost; refuses an empty id and the site's own ("*"). Proved per package on PGlite with `@adminigloo/testing/forget`: every table planted for two companies, the first forgotten, nothing of the second touched.

### Patch Changes

- Updated dependencies [ed86e90]
  - @adminigloo/comms@0.6.0

## 0.6.0

### Minor Changes

- 3c427cc: `startingPrices(db, tenantId, { settings })`: the products a business shows on its website, each with "from $X" — the low end of its smallest job's price, priced by `priceProduct` with `audience: "public"` (so the minimum charge, option defaults and the never-a-public-$0 rule all apply), rounded down to whole units. No price while instant estimates are closed or for a product priced by quote.

## 0.5.1

### Patch Changes

- Updated dependencies [452e94a]
  - @adminigloo/comms@0.5.0

## 0.5.0

### Minor Changes

- 786a643: Alerts and files (Tenancy 2b-1): a company hears about its leads in the app,
  and keeps its estimate photos privately with the estimate.
  
  - **Alert kinds and mapper**: `estimatorAlertKinds` (someone asks for an
    estimate; a customer accepts or declines a quote; a quote lapses; one "New
    estimate requests and quote answers" group) and `estimatorAlertsFor`
    ("New estimate request: Pat Rivera, $480 – $620 + tax (EST-2026-0001)":
    the price and number the office email and the customer were given),
    written exactly when the office email goes, under the same kind and key.
    Staff-made changes alert nobody.
  - **Office emails through the one alert setting**: `officeRecipients` and
    `officeSent` on the comms listener, office emails through comms'
    `deliverNow`, as scheduling's. Without them, 0.4's behaviour exactly.
  - **`alertsHref`** on the staff handlers: the Lead alerts panel points to Alert
    settings (`EstimatorSettingsWire.alertRecipients`), and a save drops the old
    list.
  - **File records**: `estimatorFileRecords`, the estimate as something files
    belong to, its permissions deciding who sees them.
  - **The photo purpose**: `estimatorPhotoPurpose`, a customer's estimate photo
    kept privately, counted but never refused because the company is full, and
    never more than a fifth of the company's storage.
  - **Staff's own photos kept apart**: `estimatorStaffPhotoPurpose` and the
    admin handlers' `staffPhotoStore`, so a share filled by strangers' leads
    never refuses the business's own estimate photos. Without it, 0.4's single
    store.
  - **Customers' photos count toward the day's caps once sent**: the per
    visitor and per business caps count every customer photo of the last 24
    hours, on a lead or not, so junk leads can't refill the store each day.
  - **Photos named in plain words**: "Customer photo.jpg", "Estimate
    photo.jpg", never a hash.
  - **Bodies read with a cap**: every route counts a body's bytes as they
    arrive and stops at its limit, so a self-hosted server is never made to
    hold a huge request.
  - **Same origin only**: a POST from another subdomain of the same domain
    (`Sec-Fetch-Site: same-site`) is refused like one from another site.
  - **Photos attached to their estimate**: the photo store's optional `attach`
    is called once a lead with photos is saved and when staff add a photo; a
    refusal is reported and changes nothing.
  - **A full store answered in the estimator's own words**: a storage refusal
    becomes "You've added as many photos as we can take today…" (or the right
    sentence for a wrong type, a file too big, or storage switched off), never
    an error page. Staff are told where room can be made: estimates' photos
    when the share is full, the Files screen or estimates when the company
    is. A photo reading keeps going without the copy, and the lead still goes
    in.
  - The comms peer is now `^0.4.0`.

### Patch Changes

- Updated dependencies [786a643]
  - @adminigloo/comms@0.4.0

## 0.4.0

### Minor Changes

- 2df95e8: Company features (Tenancy 2a): one deployment quotes for many companies.
  
  - **`company(tenantId)`**: the business's name, contact details, time zone,
    logo and colour come from the host's company profile;
    `resolveEstimatorSettings` overlays them and the settings screen shows them
    as managed in company settings.
  - **`admit(tenantId, req)`** on both public paths, the web address AND the
    website embed key: a suspended company's estimate tool answers 409
    `estimates_closed` with how to reach the business.
  - **A ceiling on photo-reading spend** (`aiBudgetCeilingCents`): each
    company's daily budget is the lower of its own setting and the site's
    ceiling, applied before any photo is read, so no company can spend the
    platform's AI budget.
  - **Per-company links and inbox**: quote links may be async (built from the
    company's web address); new-estimate notices go to the company's own people.
  - **Route tables** (`ESTIMATOR_ADMIN_ROUTES`, `ESTIMATOR_PUBLIC_ROUTES`) and
    **checklist items** (`estimatorChecklistItems`).
  - Attaching a supply or adding an option to a product that isn't this
    company's now answers 404 instead of 400.
  - With a company, the staff notice for a closed estimate page asks only for
    the tax rate in Estimate settings, not for a business name the screen shows
    read-only.
  - The comms peer is now `^0.3.0`.
  
  After review:
  
  - **`invoiceAccess`**: "Turn into an invoice" asks the host's invoice
    permission as well as the estimator's, and an estimate's page shows the
    invoice it became only to someone who may see invoices.
  - **The web address decides**: a keyed request under another company's web
    address is "not found" (`verifyClientKey(db, key, { tenantId })`).
  - **`aiSiteBudgetCents`**: a daily ceiling on photo reading for the whole
    site, every business together, beside each business's own.
  - **`siteNotices: "company"`**: the site's setup gaps (no AI key, no file
    storage) in a company's words, never a setting it can't change.
  - **Sample price books by trade**: lawn care, cleaning or ramps
    (`SAMPLE_CATALOGS`, `loadSampleCatalog(db, tenantId, { trade })`, the
    route's `{ trade }` body).
  - The accepted-quote email offers to "see or print" the quote, not to accept
    it again; a reply to an office notice reaches the customer; the tax notice
    no longer quotes a default the form doesn't show; the website checklist item
    is "Add an estimate button to your website", and says to dismiss it once
    the button is up (a pasted button leaves no key to tick it).

### Patch Changes

- Updated dependencies [2df95e8]
  - @adminigloo/comms@0.3.0

## 0.3.0

### Minor Changes

- 7226d06: Make the estimator something a ramp company (or any measured trade) can sell
  from: customers answer what they know, the price comes from the business's own
  supplies, the AI only counts what it sees, and a lead becomes a quote the
  customer accepts online.
  
  **Customers answer what they know.** Each product has a measurement recipe —
  steps up to a door (a ramp), width × length, a length, a count — that asks
  questions a customer can answer with their eyes or a tape ("How many steps go
  up to the door?", "Height of one step (optional)") and works out what is
  priced in named, tested functions (`riseFromSteps`, `rampLengthFt`,
  `restingLandings`, `areaSqFt`, …). The server sends the fields and the
  sentences that explain the result ("3 steps × 7–8 in each (estimated) = 21–24
  in rise → ADA 1:12 slope (1 ft of ramp per inch of rise) → 21–24 ft of ramp");
  the widget shows them as they are. Without a measured height the owner's
  typical step height is used and said plainly next to the price. The owner
  words every question and sets the assumptions in the price book, with a live
  preview.
  
  **Prices from the owner's supplies.** A supplies library (cost per supplier
  unit, supplier, SKU, note); each supply on a product says how much per what
  (per foot of ramp, per resting landing, per item, once per job); labor hours
  per unit plus setup hours at the product's or the business's rate; waste on
  what is bought by length or area; markup or a target margin; a minimum.
  `buildPrice` prices the low, point and high quantities and explains itself to
  staff (a cost breakdown and the margin); `previewProductPrice` is the "test a
  quote" panel. Customers only ever see prices.
  
  **The range is the measurement's own uncertainty.** A step height of 7–8 in is
  21–24 ft of ramp, priced at both ends: $6,472.62 – $7,145.88 for the sample
  ramp, where 0.2's flat band showed about $1,600 of spread; the line itself is
  priced at the owner's typical step, the middle of the band (7.5 in: $6,921.46). A measured height
  gives one number. An owner can add a contingency %. The percentage band stays,
  opt-in per product, and the admin says why a range is wide.
  
  **Photos: kept, and read for counts only.** A customer's photo is stored
  through an injected `EstimatorPhotoStore` and linked to their estimate. The
  model (Claude Haiku 4.5 by default, `./anthropic`) returns a tiny strict JSON
  of what it sees — the number of risers, a height range, a confidence — never a
  measurement or a price; `normalizeObservation` checks it and the code does the
  rest. One call per photo: an identical photo is read once (the cache), no
  reading when the customer already measured, a daily budget and a per-person
  cap that fail closed, every call recorded with its tokens and cost
  (`recordUsage`). About a tenth of a cent a photo; `eval/takeoff/` measures it.
  
  **Settings in the database.** `estimator_settings`: business name, contact,
  lead alert addresses, currency, locale, time zone, tax rate, quote validity,
  follow-up days, quote footer, default labor rate, contingency, instant
  estimates and photos on/off, the AI budget, brand colour.
  
  **Leads, staff estimates and quotes.** The lead keeps the inputs, the
  derivation, the photo reading and the customer's corrections. Staff search and
  filter a queue (with counts and paging), edit any draft — every edit one
  transaction under the row lock, totals recomputed from the lines — duplicate,
  archive, and send a formal quote: a link (hashed tokens, several per estimate)
  to a page with the lines, the total with tax and the date it's good until, and
  Accept / Decline with a note. Revise, resend, expiry (`expireQuotes`, one
  statement, `SKIP LOCKED`), and seams to book the visit and turn an accepted
  quote into an invoice.
  
  **Events and emails.** Eight events after commit (`lead.received`,
  `quote.sent`, `quote.viewed`, `quote.accepted`, `quote.declined`,
  `quote.expired`, `quote.revised`, `estimate.converted`), awaited, contained,
  with no secrets. `@adminigloo/estimator/comms`: the customer's copy, the
  office's new-lead email (with why it's a range, the reading and the
  corrections), the quote, a follow-up queued for the cron and withdrawn on any
  answer, the accepted and expired emails, and office notices; no quote link is
  left in the delivery log.
  
  **HTTP.** `createEstimatorHandlers` serves the business's own pages
  (same-origin, cross-site POSTs refused) and the embed on its own website (a key
  with allowed websites, CORS for that page), with rate-limit buckets, a
  honeypot and a minimum fill time. `createEstimatorAdminHandlers` covers the
  price book, supplies, the sample catalog (on request only), estimates, quotes,
  photos, settings, usage and website keys, asks `authorize` for one permission
  per route, and strips costs without `estimator.costs.view`. Five permission
  keys (`estimatorPermissions`).
  
  ### Breaking (0.x minor)
  
  - `buildTakeoffPrompt` and `TAKEOFF_SYSTEM_PROMPT` now ask the model for
    observations, not measurements. `parseTakeoff` and `TakeoffResult` are
    removed (use `normalizeObservation`).
  - `createEstimatorHandlers`' `runTakeoff` option is removed: pass
    `takeoff: { model }` (for example `createAnthropicTakeoffRunner`), and the
    package runs the reading itself, with the cache, budget and limits.
  - The embed's error body is now `{ error: { code, message, issues? } }` (was
    `{ error: "product_unavailable" }`), and a server fault is a 500 (was 400).
    A submit answers 201 (was 200). Another business's product on `calculate`
    is a 400 `product_unavailable` (was `{ result: null }`); a measurement the
    product can't be priced from answers `status: "needs_inputs"`.
  - `ESTIMATE_STATUS_TRANSITIONS` gains sent / viewed → draft (revise).
  - `createEstimateSchema.items` may be empty (a blank "New estimate"); sending
    refuses an empty estimate.
  - `getEstimate`'s answer type is renamed `EstimateWithItems`; `EstimateDetail`
    is now the admin's view of an estimate (the wire type).
  - `createProduct` defaults a new product to the measured range and no "How
    many?" (`rangeMode: "measured"`, `allowMultiple: false`); a 0.2 call that
    names only `measurementMode` gets the matching recipe.
  - Nothing is public until the business is set up: the public estimator, the
    embed, the photo reading and `createPublicEstimate` answer
    `estimates_closed` until the settings are saved with the business's name;
    `sendQuote` and `resendQuote` refuse `settings_incomplete`. The handler's
    deprecated `taxRateBp` option is no longer consulted.
  - `loadSampleCatalog` loads the products OFF the website
    (`showInEstimator: false`; pass `{ showInEstimator: true }` for a demo).
  - A public price that works out to $0 answers `quote_only`.
  - Accepting or declining a quote takes the `version` the customer saw
    (`PublicQuote.version`; `AcceptQuoteBody` / `DeclineQuoteBody` require it),
    an answer to an older version is refused `quote_changed`, and a link from
    before the latest send no longer opens the quote.
  - `expireQuotes` answers `{ expired, estimateIds, announced }` and also
    announces earlier expiries no run had announced.
  - The public submit ignores an item's `description` (the line is always the
    product's name).
  - Without `estimator.costs.view`: `AdminProduct.wasteBp`, `markupBp`,
    `marginBp` and the settings' `defaultLaborRateCents` are null, and a
    preview of an unsaved draft that changes a cost is refused.
  - The `zod` peer is `^4.0.0` (the published types always were zod 4's), and
    `@adminigloo/db` is no longer a dependency (nothing database-driver-shaped
    loads with the package).
  
  ### Deliberate pricing changes
  
  1. An option's price is added after markup: a "+$60" option at 25% markup
     added $75; now it adds $60, the price the customer was shown.
  2. The low end of a range is never below the minimum charge (it showed $180
     for a $200 minimum). `calculateEstimatePrice` gets the same fix.
  3. A measured-range line is saved at its point price (the owner's typical
     step, by default the middle of the band), not a band midpoint.
     Percentage-band lines (every product from before 0.3) keep 0.2's midpoint.
  4. A supply attached "each" (a post, a bracket) is rounded up to whole units
     per item — 5.25 posts are priced as 6 — with no waste on top of it.
  
  ### Schema: run your db:generate + db:migrate
  
  New tables: `estimator_settings`, `estimator_quote_tokens` (with the
  `quote_sequence` each link was sent for), `estimator_photos` (with the hashed
  `requester_hash` and its index), `estimator_takeoffs`.
  
  New columns:
  
  - `estimator_products`: `recipe`, `recipe_config`, `allow_multiple` (default
    true), `multiple_label`, `max_quantity` (10), `labor_hours_per_unit_milli`,
    `labor_setup_hours_milli`, `labor_rate_cents`, `pricing_basis` ('markup'),
    `margin_bp`, `range_mode` ('percent'), `contingency_bp`.
  - `estimator_components`: `supplier`, `sku`, `note`, `external_ref`,
    `managed_externally` (false), `updated_at`; unique index
    `estimator_components_tenant_ref_uniq` on (`tenant_id`, `external_ref`).
  - `estimator_product_components`: `per`, `round_up` (false: an existing
    attachment keeps its fractional quantity), `sort_order`.
  - `estimator_estimates`: `range_low`, `range_high`, `range_reasons`,
    `currency`, `cost`, `quote_message`, `quote_sequence`, `valid_until`,
    `sent_at`, `viewed_at`, `responded_at`, `approved_at`, `rejected_at`,
    `expired_at`, `converted_at`, `archived_at`, `expiry_notified_at`, `response_name`,
    `response_note`; indexes `estimator_estimates_tenant_created_idx` and
    `estimator_estimates_tenant_valid_idx`.
  - `estimator_estimate_items`: `low_total`, `high_total`, `price_overridden`,
    `cost`, `recipe`, `inputs`, `derived`, `takeoff_id`, `corrections`.
  - `estimator_client_keys`: `allowed_origins` (default `[]`: any website, as
    before).
  
  Every new column is nullable or has a default whose value reproduces 0.2 for
  existing rows. Then backfill the ranges of estimates made before 0.3:
  
  ```sql
  UPDATE estimator_estimate_items SET low_total = total, high_total = total
  WHERE low_total = 0 AND high_total = 0;
  UPDATE estimator_estimates SET range_low = subtotal, range_high = subtotal
  WHERE range_low = 0 AND range_high = 0;
  UPDATE estimator_estimates SET expiry_notified_at = COALESCE(expired_at, updated_at)
  WHERE status = 'expired' AND expiry_notified_at IS NULL;
  ```
  
  The last line marks expiries from before 0.3 as already announced, or the
  first cron run would email every customer whose quote ever lapsed. Then open
  the admin's Settings and save the business's name and tax rate: until then the
  website estimator says it isn't available.
  
  A host whose migrations belong to Prisma, Rails or Knex: the README has the
  full CREATE script and how to keep the tables in their own Postgres schema.
  
  The README's "Upgrading from 0.2" lists every statement, and how to move a 0.2
  ramp product to the steps recipe and the measured range.
- 7226d06: Fixes from the 0.3 review (2026-10-12): what an owner told "it works" would
  otherwise have found out from a customer.
  
  - **Closed until set up.** No estimate page, no customer email, no quote
    before the business has saved its name and tax rate (`estimatorReady`,
    `publicEstimatesOpen`, `settings_incomplete`). A product that prices at $0 is
    answered as "priced by a person", never as $0, and the admin names it
    (`products_unpriced`), as it names labor hours at a $0 rate
    (`labor_rate_zero`) and a price book with nothing on the website
    (`nothing_public`).
  - **The sample arrives off the website**, so its made-up prices reach no
    customer until the owner turns each product on.
  - **Unmeasured jobs are priced in the middle of their range**: the default
    typical step is 7.5 in (the band is still 7–8). The quote's line says what it
    is priced at ("3 steps, 7.5 in each (estimated), 23 ft of ramp"), and the
    estimate's `sendWarnings` say it BEFORE the send, with the range in dollars.
    The customer's email asks them to reply with one step's height.
  - **The step count and the porch.** The reading says what it counted ("We
    counted 3 steps up, including the last one onto the porch or landing"), the
    help says "2 steps and the porch is 3", and a customer who lowers the photo's
    count is asked about it (`TakeoffReading.fewerCheck`). Staff get the reading
    without customer instructions. No sentence says "below".
  - **A total height that can't be the steps given** (under 4.5 or over 9 in a
    step: "3" meant as 3 ft) is questioned on its field, never priced.
  - **The photo's step height is the owner's call**: kept inside their own
    From–To, said plainly when the photo looked outside it, and switchable off
    per product (`usePhotoStepHeight`).
  - **Bought whole**: a supply can round up to whole units per item
    (`roundUp`, on by default for one sold each): 5.25 posts are priced as 6.
  - **Quotes have versions.** An accept or decline names the version the
    customer saw; a re-sent quote's old links stop working, so a quote emailed to
    the wrong address can be cut off by sending it again.
  - **Every expiry is announced**, at least once: announced, then stamped, and a
    cron cut off part-way leaves the rest for the next run (`timeBudgetMs`).
  - **Photo storage has limits**: at most 12 unsent photos per visitor and 500
    per business a day (`photoLimits`), counted in the database; the clean-up
    runs to a time budget instead of 100 a day.
  - **The AI budget counts readings in progress** at their most, under one
    advisory lock with the per-visitor count, so a burst can't overrun it; a
    reading gives up after 12 s with no retry.
  - **Nothing a visitor typed is a link** in any email, the office's included,
    and the public submit ignores a line description.
  - **Costs stay with those who may see them**: waste, markup, margin and the
    default labor rate are stripped for staff without `estimator.costs.view`,
    who can't preview unsaved cost changes either.
  - **An existing price list can feed the supplies**: `upsertComponentByRef` and
    `getComponentByRef` (one row per `externalRef`, the cost "managed outside"
    and refused in the price book), and `onPriceBookChange` on the staff handler
    for a host that mirrors changes back.
  - **Behind proxies**: `createClientIpKey({ trustProxy, cloudflare })`, and the
    README's table of setups.
  - **Installs anywhere**: no `@adminigloo/db` dependency (nothing loads a
    database driver), the zod peer says `^4.0.0` like the types, and the README
    has the full CREATE script for a database whose migrations belong to Prisma,
    Rails or Knex (kept in its own Postgres schema), one install block with
    Docker, the cron route with its secret and a GitHub Actions schedule, and
    what happens without `rateLimit`.
  - The accuracy eval refuses to run without `sharp` (now a dev dependency) and
    says when it found no real photo to score.

### Patch Changes

- Updated dependencies [7226d06]
  - @adminigloo/comms@0.2.2

## 0.2.0

### Minor Changes

- abf588e: Money and tenancy fixes from a sweep of the estimator against its glass-shop source.
  **Breaking within 0.x** — see "Upgrading" below.
  
  **Security / money**
  
  - **The public submit no longer trusts the browser's prices.** New
    `publicSubmitSchema` + `createPublicEstimate(db, input, { tenantId, taxRateBp })`.
    A line names only `productId`, `description`, `measurement`, `quantity` and
    `optionValueIds`. The server prices each line, labor is 0, the discount is 0,
    the tax rate comes from the tenant config you pass (not the body), and there is
    no `photoUrl`. A lead needs `customerName` plus an email or a phone. The embed's
    `/v1/submit` and the generated app's `estimator.submit` both use it. Before,
    `unitPrice: 1` in the request body saved a $0.01 line. `createEstimate` is now
    documented as the staff-only path; its old comment claimed the opposite.
  - **The public can't lower a price through the measurement.** On the public
    path (`createPublicEstimate`, `calculateEstimate` with `audience: "public"`,
    and the embed's `/v1/calculate` and `/v1/submit`), `measurement.units` is
    ignored and the line is priced with units = 1. Before, `units: 0` dropped
    every `per_unit` material from the quote, and `units: 0.0001` passed the
    unit-mode check and billed a sliver of them. The key is stripped, not
    refused. So estimator-widget 0.1.0 embeds already on customers' sites, which
    send `units: quantity`, keep working and are no longer billed per-unit
    materials quantity² times. A public area product needs `widthIn` and
    `heightIn` > 0. A bare `sqFt` is refused (`invalid_measurement`), and a
    `sqFt` or `linearFt` sent beside width × height is ignored: a bare area
    priced the perimeter at 0, so every per-linear-ft rate and material (a
    frame, a seal) fell out of the quote. The saved public line records the
    measurement that was priced. New: `publicCalculateEstimateSchema`, the public
    live-range input (it drops `units`), for a host that validates the body
    itself.
  - **Every by-id call is tenant-scoped.** Affected: `getEstimate`,
    `getProductDetail`, `updateProduct`, `deactivateProduct`,
    `setEstimateStatus` and `markEstimateConverted`. The catalog writes are
    scoped too. They used to take any id, so one workspace could change
    another's public prices or revoke its embed key:
    - `createOption` and `attachComponent` check the product. `attachComponent`
      also checks that the material is the tenant's.
    - `createOptionValue` (and its option lock) and `setDefaultOptionValue` check
      through option → product.
    - `detachComponent` checks through the assignment's product.
    - `deactivateComponent` and `revokeClientKey` check the row directly.
  
    An id that isn't the tenant's changes nothing. The creates throw
    `EstimatorInputError` (`product_unavailable`, `option_unavailable` or
    `component_unavailable`). `detachComponent`, `deactivateComponent` and
    `revokeClientKey` return `false`; `revokeClientKey` used to return `void`.
    `calculateEstimate` takes an optional `{ tenantId, audience }` scope. A
    material from another workspace is never priced.
  
  **Correctness**
  
  - **The saved line is the price the customer was shown.** A server-priced line
    is priced once, at its real quantity, and its total is the midpoint of that
    range. It was priced at quantity 1 and multiplied, which is a different number
    when a minimum charge or a per-unit material is involved: three $50 posts under
    a $200 minimum saved as $615 instead of $205.
  - **`per_unit` components now scale by `measurement.units`** (the sub-units in
    one of the product, default 1), and quantity multiplies the line once.
    Previously they scaled by quantity and then by quantity again (qty²).
    `resolveMeasurement` no longer drops width×height when `units` is also given.
  - **Measurements are checked against the product's mode.** Area needs
    width×height or `sqFt` > 0 (only width×height from the public). Linear needs
    `linearFt` > 0. `units` must be a whole number ≥ 1 (default 1) wherever it is
    read, so a unit product always has one. There are upper bounds too
    (`MEASUREMENT_LIMITS`). A measurement that doesn't fit the mode gets `null`
    from `calculateEstimate`, and the create functions refuse it. A staff
    `units` that isn't a whole number ≥ 1 fails the schema.
  - **Unavailable products are refused, not saved at $0.** That covers inactive
    products, another tenant's products, products the public can't see, and
    quote-only products on a staff line with no `unitPrice`. The public tool's
    "request a quote" path still works: a quote-only product becomes a $0 line
    carrying `QUOTE_REQUEST_NOTE`.
  - **Option selections are resolved and snapshotted.** `selectedOptions` is
    rebuilt from `optionValueIds` against the product's own options. The
    caller's map is ignored (and deprecated). New `optionSnapshot` stores
    `{ optionName, valueLabel, priceModifier }` for each choice. Two values of one
    option are refused.
  - **Estimate numbers are unique per tenant.** There is a unique index on
    `(tenantId, estimateNumber)`. The next number is one past the highest this
    year, not the row count, and a 23505 collision is retried. The estimate and
    its lines are inserted in one transaction.
  - **A discount larger than the subtotal is refused.** `createEstimate` throws
    `discount_exceeds_subtotal`, and `calculateTotals` throws `RangeError`. It
    used to produce a negative total.
  - **`updateProduct` validates its patch** with the new `updateProductSchema`: no
    `tenantId`, no defaults (under zod 4, `createProductSchema.omit().partial()`
    refilled every defaulted field a patch left out), and `estimateLowBp` must be
    ≤ `estimateHighBp`, even when the patch changes only one end.
    `createProduct` checks the range too.
  - **One default per option.** Creating a default value clears the other defaults
    on that option in a transaction. New: `setDefaultOptionValue(db, tenantId, valueId)`.
  - **Status transitions are enforced** (`ESTIMATE_STATUS_TRANSITIONS`,
    `allowedNextStatuses`): draft → sent → viewed → approved/rejected/expired,
    approved → converted, and rejected/expired → draft. `converted` is terminal.
    The check runs inside the UPDATE, so it is atomic.
  - **Only invoicing converts an estimate.** New:
    `markEstimateConverted(db, tenantId, id)` claims an estimate for invoicing
    exactly once. It is the only way to reach `converted`, and it claims only an
    `approved` estimate. It returns null when the estimate is not approved (a
    draft, rejected or expired quote the customer never accepted), is already
    converted, or is not the tenant's. `setEstimateStatus` returns `false` for
    `converted`. Before, the admin offered "converted" as a manual move from
    approved. That marked the estimate invoiced with no invoice, and because the
    invoicing bridge refuses a converted estimate, it could never be billed. The
    generated admin no longer offers the move.
  - **Options can be staff-only** (`showInEstimator`, default true). They are left
    out of `listPublicOptions` and `/v1/options`, and public pricing ignores them.
    A staff-only product is not priced for the public.
  
  Refusals throw `EstimatorInputError` with a `code`. The embed answers
  `400 { error: code }`, and the generated router maps it to `BAD_REQUEST`.
  
  **Upgrading**
  
  - Add `tenantId` as the second argument to `getEstimate`, `getProductDetail`,
    `updateProduct`, `deactivateProduct`, `setEstimateStatus`, `createOption`,
    `createOptionValue`, `attachComponent`, `detachComponent`,
    `deactivateComponent` and `revokeClientKey`. The generated app's estimator
    router and demo seed already pass it.
  - Public submits go through `createPublicEstimate`, and public option reads go
    through `listPublicOptions`. If you validate a public live-range body
    yourself, use `publicCalculateEstimateSchema`, not `calculateEstimateSchema`.
    Pass your tax rate to `createEstimatorHandlers({ taxRateBp })`
    (a number, or a `(tenantId) => rate` lookup). If you leave it out,
    `DEFAULT_TAX_RATE_BP` (8.25%) applies.
  - In unit mode, send the count as `quantity`. The public path ignores
    `measurement.units`, and a staff `units` must be a whole number ≥ 1.
  - When you offer staff their next status moves, leave `converted` out of
    `allowedNextStatuses(status)`. Convert only through `markEstimateConverted`,
    and treat its null as "do not invoice".
  - Wrap `createEstimate`, `createPublicEstimate`, `createOption`,
    `createOptionValue` and `attachComponent` so an `EstimatorInputError`
    becomes a 400.
  
  **Schema — run your `db:generate` + `db:migrate`**
  
  - `estimator_options.show_in_estimator` — boolean, not null, default true.
  - `estimator_estimate_items.option_snapshot` — jsonb, nullable.
  - `estimator_estimates`: the index `estimator_estimates_number_idx` is replaced
    by the UNIQUE index `estimator_estimates_tenant_number_uniq` on
    `(tenant_id, estimate_number)`. If you already have duplicate numbers, the
    migration will fail. Check first:
  
    ```sql
    select tenant_id, estimate_number, count(*)
    from estimator_estimates
    group by 1, 2
    having count(*) > 1;
    ```
  
    To fix duplicates, renumber every copy except the oldest (for example, append
    `-2`, `-3`), then migrate.
