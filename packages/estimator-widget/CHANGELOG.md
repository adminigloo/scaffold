# @adminigloo/estimator-widget

## 0.12.0

### Minor Changes

- 8265cce: Software features, estimate rules and several features priced together (0.12), the widget's half of estimator 0.10. Every existing screen reads as it did: `<EstimateTool>` without `multiItem` is 0.11's flow (its tests pass unchanged) for every business without estimate rules, a 0.9.1 config, quote or estimate parses to exactly what it did, and an estimate of anything but software features never asks for the rules. A business WITH estimate rules (its config has `estimate`) always gets the whole-estimate flow, in the tool and the modal, so the page shows what the saved lead keeps.
  
  - **`<EstimateTool multiItem>`**: the customer picks every feature they need (toggles; add-ons under their own label; the project base is the server's to add), answers each one's tier in the business's words ("Stock: switched on as built", "Tailored: your labels, settings and roles", "Extended: new screens or logic") and its counts, with "Not sure" wherever it's offered, then the estimate's own questions (each modifier, how the software will be used, how many companies), and sees one estimate through `POST {base}/v1/calculate-estimate`. The lead carries every line and the answers. `onEstimatePriceChange` is told the estimate. No hours, rates, costs or margins reach the customer: a test walks a whole estimate and checks every request, the parsed props and the page.
  - **`<EstimatePriceCard>`**: each line with its working in words, the modifiers the customer sees, the one-time price, the starter's wording, the monthly lines ("Required for the first year, then month to month", "Required for the first year if the final price is under $8,000", "Optional") with what they include, and the monthly and yearly totals. A line priced on the call makes the price "for the parts priced here", with the server's note that the rest is extra; with every feature on the call the total reads "Priced on the call". With nothing to price, the server's message ("Pick at least one feature…").
  - **Fields**: a count up to 1 is Yes / No / Not sure chips; a stepper that offers "Not sure" has the toggle beside it. "Not sure" sends -1 (`NOT_SURE`, also from `./answers`). `cleanInputs` sends a tier, the key only its chips set.
  - **`<QuoteView>`**: a modifier or minimum line says what it is; monthly lines sit below the total and outside it (a care plan worked out from the price is whole dollars, the figure the estimate showed: estimator 0.10 rounds the amounts it works out; a floor or a per-unit amount the business set is shown as entered), with their terms and the monthly total; the starter's terms follow; Accept is for the one-time total and says what a month adds.
  - **Staff**: `<EstimateRules>` (modifiers, the base, the minimum and its starter wording with `{requiredBelow}` and `{upkeepTerm}`, monthly lines and whether upkeep follows the price after a discount, the change rate and warranty, the website's questions), a tab in `<EstimatorAdmin>` only when `sections` names `"rules"`. The product editor edits a software feature's tiers, counts, "not sure", stage and base, and asks only the labor rate. `<EstimateEditor>` keeps modifier and minimum lines read-only, shows a feature line's hours to staff who see costs, and sets the estimate's terms.
  - **Wire**: the types mirror estimator 0.10 (`software_feature`, `invalid_estimate_rules`, `StepperField.notSure`, `PublicProduct.stage`, `PublicConfig.estimate`, `PublicPrice.working`, the submit's `modifiers` / `useType` / `customerCompanyBand`, the quote's `recurring` / `monthly` / `starter`, the staff detail's terms, a snapshot's monthly line `pending`). `calculateEstimate`, `getEstimateRules` and `updateEstimateRules` are optional transport methods, so a host's own transport still compiles; the HTTP clients have them. `buildSubmitBody` takes `items` and the estimate's answers.
  - **Fix**: the HTTP error reader now knows `quote_changed`, `settings_incomplete` and `managed_externally` (it read them as `bad_response`, so the quote page didn't reload a revised quote over HTTP).

## 0.11.2

### Patch Changes

- c5fd518: Comments name no client, owner or project any more ("an earlier app", "a fan site", "a glass shop", "a back office" instead). No behavior change.

## 0.7.3

### Patch Changes

- 9d80ba0: Letters where a number goes are said at once — "Enter a number from 3 to 12." under the field, as it is typed — instead of being left out of the price in silence until the field was left (QA 2026-12-16). A number out of range still waits for the field to be left, so "1" on the way to "12" isn't scolded.

## 0.7.2

### Patch Changes

- c8e6b64: Visible text now uses American spelling; no identifiers, stored values or event names changed. The settings' "Brand color" field and its validation message, the color picker's label, the managed view's "Brand color", and the editor's notes about a canceled follow-up say "color"/"canceled".

## 0.7.1

### Patch Changes

- c5e5d7b: A customer who finishes the form faster than the server's fill-time floor is no longer refused as spam by a millisecond. The widget now waits until the clock says the floor has passed instead of for one timer, which can fire a millisecond early: it could send `fillMs` 399 against a floor of 400, and the server answers that with `spam_suspected`.

## 0.7.0

### Minor Changes

- 2de60cb: A screen's primary action can sit in its host page's header, beside the page title, like every other page's. Each screen takes `actionsInHeader` and stops drawing its own buttons; the page renders the screen's companion in its header — `<InvoicesLedgerActions>` (New invoice), `<EstimatesQueueActions>` (New estimate, "Starting…" while it starts), `<ScheduleCalendarActions>` (New visit), `<CustomersActions>` (Add customer, Import, Export), `<FeedbackEpicsActions>` (New epic) — which opens the screen's own form below. The two halves talk through DOM events, so they need no shared parent (separate client islands on a server page). `<StoreAdmin>` and `<BookingAdmin>` take `actionsInHeader` to leave "See your store" and "Open the booking page" to the page's header. Each companion takes the host's button class.
  
  invoicing-widget also: `<InvoicesLedger initialFilter="overdue">` opens on a filter (any of the chips' statuses; anything else opens All) and follows a new one, so a page can open on `?status=overdue`; and a payment's line names its method once — "$810.81 · Check #1042", not "Check · Check #1042" (`paymentWords`, exported). estimator-widget's `initialFilter` now ignores a value that isn't a filter and follows a new one. The New invoice form puts the cursor in its first field.
  
  commerce also: `<StoreAdmin>`'s own "See your store" (without `actionsInHeader`) carries ↗, "(opens in a new tab)" for screen readers and rel="noopener noreferrer", like the booking page link.

### Patch Changes

- 2de60cb: No "Something went wrong" where the cause is knowable. An answer that isn't the package's own (a platform's error page, a proxy, a timeout) is read by its status — signed out (401), no permission (403), not here any more (404), too big (413), too many tries (429), the site not answering (502, 503) or too slow (504) — instead of "Unexpected answer from the server (502)." or the generic line; the generic sentence is left for a truly unknown failure. A dropped connection on the customer's invoice page says so, and "Couldn't reach the server." tells the person to check their internet connection.

## 0.6.0

### Minor Changes

- 3c427cc: The showroom: the admin notices are one collapsed, dismissible "N things to finish" card; the operator's jobs (email, photo storage, photo reading) read as one plain sentence, with the server's technical words only for `showTechnical` (staff). `<Switch hint>` takes `{ on, off }` so the help always describes the current state ("Show on your website", "Give an instant price", "Take instant estimates", "Take photos"). `<EstimatesQueue>` and `<PriceBook>` take `title={false}` for a host page with its own header; the queue's first empty state says what it's for and links `estimatePageUrl`.

## 0.5.0

### Minor Changes

- 17ca6ea: `<QuoteView payment>`: once the customer accepts a quote, the app says what they can pay — a button ("Pay the deposit", "Pay the balance" or "Pay now") that POSTs once to the app's address (a double click sends one), or a sentence ("Your invoice is on its way."). Without `payment` nothing changes.

## 0.4.0

### Minor Changes

- 786a643: Alerts (Tenancy 2b-1): the lead-alert list managed elsewhere. When the server
  says who gets lead alerts is chosen in Alert settings, the Lead alerts panel
  shows that sentence with "Open Alert settings" instead of the address list, and
  no form on the settings page sends the list.

## 0.3.0

### Minor Changes

- 2df95e8: Company features (Tenancy 2a).
  
  - **Pattern hrefs**: `estimateHref` (on the queue, the editor and the admin
    shell) accepts a string with `{id}` ("/app/estimates/{id}") as well as a
    function, so a server page can pass it.
  - **Company-owned fields read-only** in estimator settings (name, contact
    details, time zone, brand colour), under "These come from your company
    settings." with the link. The first-run form asks only for what is still
    the estimator's.
  - **The site's ceiling** on photo-reading spend: the daily budget's hint says
    "Up to $x.xx a day on this site." and a budget above it is refused before
    saving.
  - **The closed message**: when the business isn't taking estimates online, the
    estimate tool and the quote page show the server's sentence, with how to
    reach them.
  - The company's **logo** beside its name on the estimate tool and the quote
    page, and a `#embed` deep link that focuses the website embed keys.
  - **Read-only for people who can look but not change** (`canManage={false}`
    on `PriceBook`, `EstimatorSettings` and `EmbedKeys`): a company member who
    quotes from the price book sees it with no add, edit, retire or sample
    button, and estimate settings read-only, instead of controls the server
    would refuse. `EstimatesQueue` and `EstimateEditor` take it too, for a
    company's viewer: the estimates listed with no "New estimate", and each
    estimate shown in full with no action, edit or photo change ("You can see
    this estimate. Your role can't change it."). Without the prop nothing
    changes.
  - **Fixed**: the website embed's two snippet boxes scroll sideways but
    couldn't take keyboard focus, so someone without a mouse couldn't read the
    end of the line to copy. Each now takes focus and is named by the line
    above it.
  - **Fixed**: the accepted quote's "Pick a time for the work" button was
    painted in the banner's green on the business's colour, which nobody could
    read. A button in a banner now keeps its own colours.
  
  After review:
  
  - **Your website, no code**: with `publicPageUrl` (and `buttonColor`),
    `EmbedKeys` leads with a button and a page frame any website takes — Wix,
    Squarespace, WordPress — and folds the keyed React snippet under "For
    developers", saying what it needs.
  - `notices={false}` on any staff screen, for the second screen on a page that
    already shows them.
  - The sample price book asks which trade (lawn care, cleaning or ramps); a new
    product starts as "A count"; examples are no longer about ramps; the time
    zone is shown by name; an empty Lead alerts list says where alerts go.

## 0.2.0

### Minor Changes

- 7226d06: Fixes from the estimator 0.3 review (2026-10-12), for the screens.
  
  - "More ways to measure" really hides its questions (`.aiew-root [hidden]`).
  - The photo reading has **Change the count**, which takes the customer to the
    count; a count lowered below the photo's asks about the step onto the porch
    (the server's `fewerCheck`, under the field). No sentence says "below".
  - The photo preview is a `data:` image, so it shows under a strict
    Content-Security-Policy (`img-src 'self' data:`); the fallback decode uses a
    `data:` URL too, and the OffscreenCanvas path paints white first (a
    transparent PNG was black).
  - `<QuoteView>` sends the `version` it shows with an accept or a decline, and
    on `quote_changed` shows the new version in the server's words.
    `AcceptQuoteBody` and `DeclineQuoteBody` now require `version`.
  - `<EstimatorSettings>`: a business that never saved settings gets one **Get
    started** form (name, phone, email, sales tax, labor rate), saved together;
    the rest open after. A settings save by someone who can't see the labor rate
    never sends one.
  - `<PriceBook>`: a new product starts off the website, and the sample's
    confirmation says its products do too. The list shows each product's price
    at an everyday answer ("3 steps: $6,921.46, margin 28.57%"). The editor stays
    open after "Create the product" ("Created"), with the test answers; hours at
    a $0 labor rate are called out in Labor and under the breakdown; each supply
    has **Bought whole**; the ramp settings have "Use the step height from the
    photo"; and waste, markup, margin and the labor rate are hidden, not shown as
    0, from someone without access to costs. On a phone, supplies are cards and
    the editor keeps the price and margin in a bar at the bottom. A supply fed
    from the business's own price list shows "Price from your list", its cost
    read-only.
  - `<EstimateEditor>`: the send dialog shows the server's `sendWarnings` before
    sending; "Customer was shown" only on a customer's own estimate; the reading's
    star is text-sized.
  - The wire types follow the server: `fewerCheck`, `PublicQuote.version`,
    `usePhotoStepHeight`, `roundUp`, `externalRef` / `managedExternally`,
    `ProductExample`, `sendWarnings`, nullable cost fields, three new error codes
    and three new notices.
  - README: one install block (token from the environment) with Docker, the
    Content-Security-Policy directives, how to render the stylesheet on the
    server with its nonce (no unstyled flash), and no reference to a contract
    file the package doesn't ship.
- 7226d06: The estimator's screens, for `@adminigloo/estimator` 0.3: a customer gets a
  real price from what they can count or measure, the business turns the lead
  into a quote the customer accepts from a link, and the owner builds every
  price from their own supplies.
  
  **For customers**
  
  - `<EstimateTool>`: an inline estimate (no modal needed). The product's
    questions come from the server in plain words ("How many steps go up to the
    door?", "Height of one step (optional)"), start empty, and never ask for a
    number the customer would have to work out. The price updates 300 ms after
    the last change, with how it was worked out, what was assumed ("Based on an
    estimated step height of 7–8 in. Measure one step and enter it for a tighter
    estimate.") and why it's a range. The widget does no arithmetic: every
    number and sentence is the server's.
  - The photo: shrunk in the browser before upload (768 px, JPEG), shown back at
    once, the AI's reading beside it ("We counted 3 steps."), the count
    pre-filled in the same stepper marked "From your photo" and changeable. A
    measured job is never read. Up to three photos, kept with the estimate.
  - Saved: the reference, the range, what happens next, and "Book a visit to
    measure" (`bookHref`).
  - `<QuoteView>`: the quote page — the business, the lines, tax, total, how long
    it's good for, Accept / Decline confirmed on the page, the states after
    (accepted, declined, expired, being updated) in one sentence each, and a
    clean print.
  - `<EstimatorButton>` + `<EstimatorModal>` (0.1's API, kept) is now a real
    dialog: labelled, Escape and a click outside close it, focus is trapped and
    handed back, the page doesn't scroll behind it.
  - Errors are never an endless "Loading…": a key that isn't set up for the
    website, a lost connection (with Retry), and instant estimates switched off
    each say so plainly.
  
  **For the office (`@adminigloo/estimator-widget/admin`, new)**
  
  - `<EstimatorAdmin>`: four tabs — Estimates, Price book, Settings, Website
    embed — with the setup notices shown once.
  - `<EstimatesQueue>`: search, Leads / Drafts / Sent / Accepted / Declined /
    Expired / Invoiced / All / Archived with counts, the photo and "AI read" at
    a glance, "Load more", New estimate.
  - `<EstimateEditor>`: the photos opened large, each line's questions and
    options, "Set the price myself", what the AI read beside "The customer
    changed: steps 3 → 4", totals from the server, and the actions the server
    offers: send the quote (saying exactly what the customer gets), send again,
    revise, record a yes or no, copy the link, archive, duplicate, make an
    invoice, book the visit.
  - `<PriceBook>`: products priced from a supplies library (how many, per what),
    labor, waste, markup or target margin, minimum and range, with options; a
    live "Test a quote" showing exactly what the customer is asked and sees, and
    — for those allowed to see costs — the cost breakdown and margin. "Load a
    sample catalog" only on a click. Changing a supply's cost names the prices it
    moves.
  - `<EstimatorSettings>`: business, time zone, brand colour (previewed in light
    and dark), quotes, tax and currency, labor rate and contingency, lead alerts,
    instant estimates on/off, photos and the AI's daily limit with what it has
    cost.
  - `<EmbedKeys>`: a key per website, shown once, with a snippet built from this
    deployment's address, "Test this key", and the websites it works on.
  
  **Look**
  
  - Follows the host page's theme (data-theme, a dark class, color-scheme, the
    background it sits on) live; `--aiew-*` tokens at zero specificity; every
    pair AA in light and dark. The business's brand colour applies in both
    themes and stays readable whatever it is. `nonce` for a strict CSP.
  - No "Powered by" unless you pass `poweredBy`.
  - 0.1's `aie-*` stylesheet is gone, with its invalid `font:` shorthand.
  
  **Kept from 0.1**
  
  `EstimatorProvider`, `EstimatorButton`, `EstimatorModal`, `useEstimator()`, the
  `EstimatorTransport` class (deprecated, now a thin wrapper over
  `createEstimatorClient`) and 0.1's types. `EstimatorConfig.clientKey` is now
  optional (the business's own pages need no key), and the config gains
  `theme`, `accentColor`, `bookHref`, `poweredBy`, `locale` and `nonce`.
  `EstimatorTransport.takeoff()` always answers `result: null`: the AI no longer
  measures anything; it reports what it sees.

## 0.1.1

### Patch Changes

- 91c7d58: Unit-mode products send their count in `quantity` only. Sending it as
  `measurement.units` as well billed a per-unit component quantity² times once
  the engine (estimator 0.2.0) scales per-unit parts by `units`. The widget also
  asks for a name and an email or phone before saving, matching the platform,
  which now refuses a lead nobody can call back — instead of failing with a
  generic error after the round trip.
