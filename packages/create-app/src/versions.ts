/**
 * What version of each base package a NEW project installs.
 *
 * Its own module because three things now read it — the generated
 * `package.json`, the generated `adminigloo.json`, and the test that checks it
 * against the workspace — and a table that three callers share should not be
 * buried halfway down the emitter.
 *
 * Hardcoded, and guarded by a test, because the obvious shortcut is wrong in a
 * way that fails silently. Every package sat at `^0.1.0`, and a caret range on
 * a 0.x version means `>=0.1.0 <0.2.0`: the moment @adminigloo/env shipped
 * 0.2.0, a freshly generated project quietly installed the OLD one. Everything
 * resolved, everything built, and the feature the release added simply was not
 * there.
 *
 * WHAT THIS MUST BE IN STEP WITH IS THE NEXT RELEASE, NOT THE LAST ONE, and
 * that correction is the whole of the second bug. The guard used to compare
 * each entry against the version currently in the workspace manifest, which is
 * the version already published — so it went green on a table that was, by
 * construction, one release behind the code the template is written against.
 * @adminigloo/observability sat at 0.1.1 here with a pending `minor` changeset
 * for `createErrorReporter`, an export `src/server/error-reporter.ts` imports
 * on every generated project. A project generated against the registry
 * therefore resolved `^0.1.1`, got a build with no such export, and failed to
 * compile — the same shape of failure the invitations router hit, and a
 * generator that emits projects which cannot build is not a generator.
 *
 * So the rule enforced by `versions.test.ts` is: THE RANGE EMITTED HERE MUST
 * ADMIT THE VERSION THIS COMMIT WILL PUBLISH — the workspace version with every
 * pending `.changeset` applied. A patch bump needs no edit, because a caret
 * already covers it, and demanding one would churn this file on every release
 * for no benefit. A minor bump on a 0.x version needs one, because the caret
 * excludes it precisely as it excluded 0.2.0 above. That distinction is the
 * mechanism: an entry here changes exactly when leaving it alone would break a
 * generated project, and never otherwise.
 *
 * A PIN THAT MOVES AHEAD OF THE REGISTRY IS DELIBERATE. Between writing the
 * changeset and running the release, `pnpm install` in a freshly generated
 * project cannot resolve the range, and CI's end-to-end `generate` job — which
 * installs the PUBLISHED packages — fails until the release lands. That is an
 * honest report rather than a regression: in that window the generator really
 * cannot produce a project that builds, and the alternative is the silence this
 * comment exists to describe. `versions.test.ts` also requires create-app to
 * carry a changeset of its own whenever a pinned package takes a minor bump, so
 * the corrected pin cannot be left sitting unpublished behind one that is.
 */
const PACKAGE_VERSIONS: Readonly<Record<string, string>> = {
  // 0.3.0 for the host-agnostic `resolveAppEnv()`. A project resolving 0.2.x
  // gets the four-line body that failed open — an unlabelled deployment read as
  // somebody's laptop — and `checkout.simulate` refuses to give the shop away
  // on precisely that answer.
  // 0.4.0 (create-app 0.39): `isLocalRun()` — a production build on a
  // localhost app URL is the founder's own machine for the first-admin rule
  // and the "no access" page.
  env: "0.4.0",
  db: "0.2.3",
  auth: "0.2.2",
  // 0.3.0: creating a tenant now writes its owner the owner role as a row, and
  // the emitted code calls the export that does it. Owning a tenant conferred
  // nothing before that, so a project on 0.2.x compiles and grants nobody
  // anything.
  // 0.5.0 (Tenancy 2a): the companies project's feature glue builds its routes
  // on createCompanyRouteSeams / createPublicCompanySeams, reads every company's
  // basics through companyProfile, runs the crons through runForEachCompany
  // over activeCompanyIds, composes its roles with defineTenantRoles (Crew) and
  // renders public pages through resolvePublicCompany. None exist in 0.4.x.
  // 0.6.0 (Tenancy 2b-1): every event carries an id and a time (the alerts'
  // dedupe keys), member events name the person, `listMemberPeople({ holding
  // })` is who gets an alert, the logo store is told the company (private
  // files keep logos per company), and `tenancyAlertKinds` /
  // `tenancyAlertsFor` are the team alerts. The emitted alerts glue calls
  // all of them; none exist in 0.5.x.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company (deleteCompany, staff.tenants.delete).
  // 0.9.0: People invites someone to a staff role by email, and edits a name (staff_invitations).
  // 0.9.4: setLogo records the logo's own width and height and companyProfile
  // returns them, so estimator 0.11's quote emails write the size they draw the
  // logo at (Outlook for Windows needs it). 0.9.3 has no size: Outlook would
  // show the name alone.
  tenancy: "0.9.4",
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.4.0 (create-app 0.39): the seed applies a seal over an allow row a
  // shipped role already held (`sealsApplied`, `withdrawn`) — what takes a
  // consumers project's team keys back on a database a business seed wrote.
  // The emitted seed logs `withdrawn`, which 0.3.x doesn't report.
  permissions: "0.4.1",
  // 0.2.0 rather than 0.1.x because `requireTenant(...).input(...)` did not
  // compile before it. `^0.1.0` would resolve to a build a generated project
  // cannot typecheck against.
  trpc: "0.3.4",
  // The same, and the one that was actually broken: `createErrorReporter` ships
  // in 0.2.0 and `src/server/error-reporter.ts` imports it unconditionally, so
  // a project resolving 0.1.x fails to compile on a file every project gets.
  observability: "0.2.3",
  // 0.2.0 for the subscription mirror. The generated webhook route imports
  // `subscriptionSnapshot`, `subscriptionIdFromInvoice` and
  // `SUBSCRIPTION_EVENT_TYPES`, and the billing router imports
  // `ensurePlanPrice`; none of the four exist in 0.1.x, so a project resolving
  // a caret over the old line fails to compile on files the generator wrote.
  // The two that read a Stripe subscription would be the worse failure if a
  // caret somehow admitted them: the period moved onto the subscription ITEM
  // two API versions ago, and code reading the old field mirrors every
  // subscription with no period at all.
  // 0.4.0 (getting paid, part 1): Connect for companies — the emitted
  // payments glue and the Connect webhook call startConnectOnboarding,
  // companyForConnectEvent, runLedgeredEvent and createDirectCheckoutSession,
  // and the schema has stripe_connected_accounts. None exist in 0.3.x.
  // 0.4.1 (getting paid, part 2): createDirectCheckoutSession's `lines` — the
  // store's server-priced lines on Stripe's page. Not in 0.4.0.
  // 0.5.0 (polish 3): `describeStripeFailure` — the emitted payments glue logs and reports every
  // failed Stripe call and answers owners in plain words; none of it exists in 0.4.x.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.6.0 (billing 0.5, product lines): the emitted billing router adds lines
  // with previewAddLine/addLine/addLineIdempotencyKey, the account router drops
  // one with removeLine, and both checkouts share resolveStripeCustomer; the
  // mirror reads each item's Price stamp (`priceMetadata`) and the plan
  // checkout counts only plans (`isPlanSubscriptionFor`). None exist in 0.5.x.
  // 0.7.0 (create-app 0.39): each item's `amountMinor` — what Stripe really
  // charges it — which the mirror writes to subscriptions.price_minor for the
  // founder's MRR. Not in 0.6.x.
  // 0.7.1 (create-app 0.44.1): STRIPE_SECRET_KEY takes a restricted key (rk_…).
  // 0.7.0 refused one, so a project on it couldn't boot with one.
  // 0.8.0 (create-app 0.48): ensureCompanyPrice and repriceSubscriptionItem, the
  // trial carried to checkout (checkoutTrialEnd), lifetimeFromCheckoutSession,
  // listCustomerInvoices, stripeDashboardUrl and test clocks, which the
  // emitted billing router and webhook import. None exist in 0.7.x.
  // 0.8.1 (create-app 0.48.1, the staging test): stampOfReturnedPayment (a
  // paid lifetime invoice found again on the return page), card-only plans
  // (DEFAULT_PLAN_PAYMENT_METHOD_TYPES), the billing email on every customer,
  // and testClockStatus, which the emitted billing router imports. Not in 0.8.0.
  // 0.9.0 (create-app 0.48.2, the trial checkout fix): during a free trial the
  // checkout saves the card first and `subscribeFromTrialCard` makes the
  // subscription once it is saved, which the emitted plan-payments.ts imports.
  // Not in 0.8.x.
  stripe: "0.9.1",
  // 0.2.0 for the variant- and product-name rules. The product builder refuses
  // to start a save that `validateProduct` cannot clear, so a project resolving
  // 0.1.x gets a validator with no opinion about a blank variant name — which
  // is the hole the form used to fall through: it created the product, had
  // `upsertVariant` refuse it, and left a draft with nothing under it.
  // 0.3.0 (getting paid, part 2): product_variants.held — the stock open store
  // checkouts hold, apart from what is on the shelf. The store reads it.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.5.0 (create-app 0.43): the `credits` grant kind and GRANT_KINDS, which
  // the emitted catalog router's input enum and the product builder read.
  catalog: "0.5.0",
  // 0.2.0 (getting paid, part 2): a store of its own — the emitted store
  // glue imports @adminigloo/commerce/store and /widget, the route tables and
  // storePermissions, and the schema has store_checkouts and store_alerts.
  // None exist in 0.1.x.
  // 0.3.0: title={false} and locale on the store screens (create-app 0.36, the showroom).
  // 0.4.0 (polish 3): `<StoreAdmin actionsInHeader>` — the store page puts "See your store" in its own header.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company, and sales recorded by hand.
  // 0.4.3: rebuilt against catalog 0.5 (the `credits` grant kind), released with it.
  // 0.5.0 (create-app 0.44): `shopOrderPermissions`, the shop's orders on the
  // staff ladder, which the emitted permission catalog imports.
  // 0.5.1 (create-app 0.45): store visitor keys per business, cleared after two hours.
  // 0.5.2 (create-app 0.48): rebuilt against stripe 0.8, released with it.
  // 0.5.3: released after 0.5.2 (the workspace's version); a caret over 0.5.2 admitted it.
  commerce: "0.5.4",
  // 0.2.0 for the typed plan record. `src/plans.ts` is emitted into every
  // project that sells something and calls `definePlans`, which does not exist
  // in 0.1.x — so a project resolving the old line fails to compile on a file
  // the generator wrote. The same release changed `grantsForPlan` and
  // `planGrantDiff` to take a `PlanTier`, and a caret over 0.1.x would resolve
  // to the signatures nothing here calls.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.5.0 (product lines): src/server/subscription.ts writes subscriptions.line
  // and stripe_item_id and scopes its diff with planLineRefs; the plan gate and
  // the billing router read loadCompanyPlan's lines, liveStripeLines and
  // lineOfStoredRow. None exist in 0.4.x.
  // 0.6.0 (create-app 0.39): the free tier (`free:`, granted by
  // loadCompanyPlan), `onSale` and `notOnSaleReason` at checkout,
  // `formatMinor`/`formatPrice` (a plans-only project installs no catalog),
  // and `planColumns`, the one plan presentation every plans page draws; and
  // subscriptions.price_minor, what each subscription is actually charged.
  // 0.7.0 (create-app 0.48): seedPlanRows (scripts/deploy-seeds.ts), a price
  // for one company (company_prices, customPriceFor), a trial end staff set
  // (company_billing_terms, companyTrialEnd, read by src/server/plan-gate.ts),
  // and a plan bought outright (liveLifetimePlan). None exist in 0.6.x.
  // 0.7.1 (create-app 0.48.1): a plan that ends inside the free trial falls
  // back to the trial (and to free months still running), "Most popular" only
  // beside another plan on sale, and PlanGate.forget, which the emitted
  // src/server/plan-gate.ts calls. On 0.7.0 a refund closed a company mid-trial.
  billing: "0.7.2",
  // 0.2.0 (Tenancy 2b-3): the ledger moved into the package — the emitted
  // src/server/ai.ts and src/server/assistant.ts import recordAiUsage,
  // aiSpendSince and checkAiAllowance from ./server, which 0.1.x doesn't have.
  // 0.3.0 (Tenancy 2b-4b): a call's fees beyond tokens (`feesMicros`: web
  // searches), which src/server/ai-mentions.ts settles every AI mention check with.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.4.2 (from a fan site): prices the dated snapshot the provider reports, not only
  // the alias a route asked for, so a generated project's ai_usage has costs.
  // 0.5.0 (create-app 0.44, "the key pays only for the live site"): mayCallModels,
  // which the emitted src/server/ai.ts imports to gate the client it builds. Not
  // in 0.4.x.
  ai: "0.5.1",
  // 0.3.0 (Tenancy 2a, D8): a per-message From name and Reply-To, so a
  // company's email carries its name on the platform's verified address.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.5.0 (create-app 0.40): `headers` (RFC 8058's List-Unsubscribe pair) and
  // `idempotencyKey` on a message — the digest's one-click unsubscribe and its
  // retries that never send twice. src/server/mail.ts passes both.
  // 0.6.0: `attachments` on a message (a booking's invite.ics), logged by
  // name and size only.
  // 0.7.0: `bcc` on a message (the business's own copy of a booking email).
  // 0.8.0 (create-app 0.49): the lead-magnet template (renderLeadMagnetEmail)
  // and createEmailSender's isSuppressed hook with category "bulk", which the
  // emitted src/server/signups.ts calls. Not in 0.7.x.
  email: "0.8.2",
  // First release (create-app 0.40): each person's email choices, the daily
  // digest in their own zone through a ledger, one-click unsubscribe, the
  // staff preview and the screens (./ui).
  digest: "0.1.0",
  // First releases, all three proven on the reference site before they were
  // offered here — the same publish → dogfood → template rhythm feedback
  // followed. The emitted routers import from each unconditionally, so a
  // caret over nothing older can resolve wrong; these exist to move IN STEP
  // with the workspace versions the drift test reads.
  // 0.2.0 (Tenancy 2b-4b): the search check per company — its handlers and
  // route table, the safe fetcher, the screen (./ui) — none of which 0.1 has.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.3.1: its own user agent on the search check.
  // 0.4.0: the report's other panels in ./ui (rank history, pages on Google,
  // search performance, Copy report), proven on a live client's admin.
  "seo-reports": "0.5.0",
  // 0.2.0 (Tenancy 2b-1): alerts per company and per person. The emitted
  // src/server/alerts.ts builds createNotifications over the named tables,
  // the kind registry and the host seams, and the routes mount
  // createNotificationHandlers; 0.1 had a firm-wide inbox and none of these.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  notifications: "0.3.0",
  // First release (Tenancy 2b-1): the bell, the alerts page and Alert
  // settings, over notifications 0.2's wire. Pinned in step with the
  // workspace, as every first release here is.
  // 0.2.0 (ticket FB-00003): the bell's popover stays on the screen when the
  // bell sits in the admin's left sidebar (`align`, default "auto").
  "notifications-widget": "0.2.2",
  // 0.2.0 (Tenancy 2b-1): private files per company. The emitted
  // src/server/files.ts builds createStorage with two stores, purposes,
  // records, the allowance, signed links and the logo store, and the routes
  // mount createStorageHandlers / createStorageLinkHandlers; 0.1 had a
  // public-only, firm-wide file table behind a two-method adapter.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  storage: "0.4.2",
  // First release (Tenancy 2b-1): photos and files on a record, the Files
  // screen and the usage meter, over storage 0.2's wire.
  "storage-widget": "0.1.5",
  // 0.2.0 was the answering engine (loop, registry, chat handler, conversations
  // + page-doc + pending-action tables); 0.2.1-0.2.2 hardened it; 0.3.x knowledge retrieval; 0.4.0 write-action confirm flow; 0.5.0 retention + erasure; 0.6.0 eval loop; 0.7.0 embeddings+RRF — valid history
  // replay for tool-using turns, type-based abort detection, neutral provider
  // errors, a metered/persisted errored turn, and a seeded system prompt. The
  // emitted router imports createSection/publishSection/assemblePrompt; the app's
  // AI route imports assemblePrompt — none exist below 0.1.0.
  // 0.8.0 adds the optional AdminIgloo license gate (deps @adminigloo/license);
  // it is a no-op unless the app passes license config with mode "enforce", so
  // the emitted route needs no change to keep working.
  // 0.9.0 (Tenancy 2b-3): an assistant per company. Every brain function takes
  // the company, the emitted glue builds createAssistantHandlers and
  // createAnthropicProvider (./anthropic), and the tools import saveFaq — none
  // of which exist in 0.8.x.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.11.0: each version records who wrote it (a person or the code), a
  // section's first text is its v1, `ensureSection` keeps a code default in
  // step, and the emitted editor offers "Use the default text" through
  // `resetSectionToCode` and `listSectionsForEditor({ seeds })`, none of which
  // exist in 0.10.x.
  assistant: "0.12.1",
  // 0.3.0: the launcher, history, Stop, starters and the "ask before acting"
  // card, and the settings screen (./admin) the company pages mount.
  // 0.4.0: the public panel and launcher (./site) the site assistant's
  // launcher draws (--site-assistant, create-app 0.50).
  // 0.5.0: renderBooking and the panel's booking context (in-chat booking):
  // the launcher passes renderBooking with --site-assistant --booking (create-app 0.51).
  "assistant-widget": "0.5.0",
  // create-app 0.50: first installed with --site-assistant. `provider` is
  // the model seam the public route calls through (./anthropic) and the fake
  // the project's tests answer with (./testing); `site-assistant` is the
  // route (createSiteAssistantRoute), the check, the signed visitor cookie
  // and the test helpers. Both publish their src, which `create-app eject
  // site-assistant` copies.
  // site-assistant 0.2.0: the voice kit in ./test, the minor released with
  // create-app 0.50; ^0.1.0 would leave a new project on the line before it.
  // 0.3.0: the voice kit's majority mode (each case answered by three
  // stand-ins, graded by its majority), its minor released beside this pin.
  // site-assistant 0.3.0 also carries the call-times card's optional `booking`
  // field, released beside create-app 0.51, whose card builder sets it with --booking (one business).
  // 0.4.0: published starting prices (check.publishedFigures) and the site's
  // own turn notes (prompt.turnNotes), both optional and unset in the emitted
  // profile, which checks and asks exactly as 0.3.0 did without them; pinned
  // so a new project can set them without a bump.
  provider: "0.1.1",
  // 0.4.1: the visitor's own "N grand" said back in a refusal stays, the
  // starting prices after a colon start, and "starting price sheet" isn't a
  // starting price; all three read only with published figures, which the
  // emitted profile doesn't set. Not in 0.4.0.
  "site-assistant": "0.4.1",
  // 0.6.0 for the onEvent producer hook (optional, so the emitted route
  // needs no change); 0.5.0 was the column editor and unread marks. The emitted router imports
  // `createStatus`, `deleteStatus`, `markTicketRead` and friends; none exist
  // in 0.4.x, so a project resolving the old line fails to compile on files
  // the generator wrote. (0.4.0 was the same story for the /v1/thread and
  // /v1/reply endpoints the 0.2.x widget calls.)
  // 0.7.0 is the serious board: DB-row categories, terminal/WIP/aging on
  // statuses, soft archive, bulk move. The emitted router imports
  // `listCategories`, `archiveTicket` and friends; none exist in 0.6.x. 0.7.2 is
  // the workspace-protocol publish fix (0.7.1 shipped an unresolved workspace:^).
  // 0.8.0 adds the optional AdminIgloo license gate (deps @adminigloo/license),
  // a no-op unless the app passes license config with mode "enforce".
  // 0.10.0 (Tenancy 2b-2a): a board per company. Every staff function takes
  // the company, and the emitted src/server/feedback.ts mounts
  // createFeedbackAdminHandlers and the intake with resolveTenant and admit —
  // none of which exist in 0.9, whose functions act on the whole install.
  // 0.11.0: the complete board. The emitted settings pages render
  // FeedbackSettingsPanel from the new ./admin entry, the glue passes
  // listPeople, and the isolation proof plants rows for the new routes
  // (New ticket, editing, the trail) and the board's filters — none of which
  // exist in 0.10.
  // 0.12.0: epics. The emitted epics pages import the new ./epics entry, the
  // boards pass `epicsHref`, and the isolation proof plants an epic (createEpic,
  // setEpicTickets) for the epic routes — none of which exist in 0.11.
  // 0.13.0 (polish 3): `<FeedbackEpicsActions>` — New epic in the epics page header.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.13.1: a stylesheet comment tidied (the screenshot fix is the widget's).
  // 0.14.0: browser errors are never refused for their length (trimmed, not
  // rejected), read as a list on the ticket (BrowserErrorList), and can be
  // linked to the host's own server-error log (findServerErrors). The emitted
  // router doesn't wire those up, but it serves every route in
  // `FEEDBACK_ADMIN_ROUTES`, and 0.14.0 adds one ("ticket-server-errors"), so
  // the pin has to admit 0.14.0 for that route to exist. The same release
  // also hands the widget's failed screenshots to the error log (the new
  // public `capture-failure` route, which the isolation proof drives from
  // FEEDBACK_PUBLIC_ROUTES), counts repeated browser errors, and marks a
  // whole-page picture on the ticket.
  feedback: "0.15.2",
  // 0.2.1 — 0.2.0 brought the "My reports" view the thread endpoints exist
  // to serve; the patch is the glacier re-skin with the widget's own dark
  // theme, which a caret would cover anyway. Pinned at the workspace version
  // because the drift test rightly refuses a pin pointing at a release that
  // is neither current nor pending.
  // 0.3.0 captures open position:fixed overlays (modals, dialogs, an AI panel)
  // separately and stitches them onto the screenshot — a full-page capture drops
  // fixed positioning, so a report about a modal used to show only the page
  // behind it. The emitted FeedbackWidget only mounts the provider, so a caret
  // over the old line would resolve a widget that photographs the wrong thing.
  // 0.4.0 (Tenancy 2b-2a): a company's public feedback page sends no key,
  // takes no screenshot and asks for the reporter's email — the emitted
  // CompanyFeedbackForm passes all three, and FeedbackLauncher is new.
  // 0.4.1: screenshots keep the image a <picture> shows.
  // 0.5.0: "Capturing your screen… Esc to cancel", a 12s cap, a <select>
  // shows its chosen option, and "Discard this feedback?" (ported from an earlier app).
  // 0.5.1: screenshots work on real pages again (0.5.0's sandbox race).
  // 0.6.0: the Text tool works in Chromium, a ticked checkbox/radio shows as
  // left (applyCheckedFix), the page is photographed before the form opens
  // (not just the open overlays), console.error capture is rewritten
  // (consoleCapture.ts), and a failed request keeps its x-request-id
  // (recordFailedRequest/requestIdFromError) for feedback 0.14's server-error
  // linking. The screenshot's canvas also now matches the page's own painted
  // color instead of a hardcoded white, and Cmd+Shift+B/Print Screen open the
  // form too (enableShortcut). Also in 0.6.0: "Whole page" beside the
  // visible screen, every picture under the upload cap, and a screenshot
  // that fails is reported to the platform (feedback 0.14's capture-failure).
  "feedback-widget": "0.7.3",
  // A devDependency of every generated project rather than a dependency, and
  // it belongs here all the same. `renderPackageJson` spelled `^0.1.1` out
  // inline, which put a fourteenth version in a place no drift test looked at —
  // the exact arrangement the rest of this table exists to replace.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company (./forget, the proof's planter).
  // 0.3.5 (create-app 0.48): rebuilt against stripe 0.8, released with it.
  // 0.3.7 (create-app 0.49): the forget proof plants a row a CHECK on a
  // number refuses at first (reviews' rating between 1 and 5); on 0.3.6 a
  // project with --reviews fails its own delete-a-company proof.
  testing: "0.3.8",
  // Field service — first releases, pinned at the workspace versions the drift
  // test reads. The emitted routers/handlers import from each unconditionally
  // for the config that selects it, so a caret over anything older can resolve
  // wrong; these move IN STEP with the workspace.
  // 0.2.0 (the port sweep against an earlier app): the emitted public submit calls
  // createPublicEstimate/publicSubmitSchema (a browser can no longer set its own
  // price), and the routers pass tenantId to getEstimate/getProductDetail/
  // updateProduct/deactivateProduct/setEstimateStatus — none exist in 0.1.x.
  // 0.3.0: the generated project has no estimator router any more. Its routes
  // mount createEstimatorHandlers / createEstimatorAdminHandlers (one public
  // factory for the page and the embed, a staff factory behind the authorize
  // seam), its notify module builds createEstimatorCommsListener from
  // ./comms, the photo reading is createAnthropicTakeoffRunner from
  // ./anthropic, the cron calls expireQuotes and purgeOrphanPhotos, and the
  // glue calls markEstimateConverted, getEstimate and the estimator_settings
  // table — none of which exist (or have these shapes) in 0.2.x.
  // 0.4.0 (Tenancy 2a): company, admit on both paths, the AI ceiling, async
  // links and inbox, checklist items, route tables. None exist in 0.3.
  // 0.5.0 (Tenancy 2b-1): the alert kinds and mapper, `officeRecipients` /
  // `officeSent` on the comms listener, `alertsHref`, the estimate as a
  // file record and the private photo purpose. The alerts and files glue
  // imports all of them.
  // 0.5.1 (the customer list): its comms range moves to ^0.5.0 with comms 0.5 (onSent).
  // 0.6.0: startingPrices, the "from $X" on a company's public page (create-app 0.36).
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company, and past records with their real dates.
  // 0.8.0 (create-app 0.45): /estimate reads `publicConfigFor` so the widget is
  // ready in the first HTML; the public routes wrap `withPhotoRequestLog`; the
  // alerts glue registers `estimatorPhotoAlertKinds` and calls
  // `checkPhotoAlerts`; the photo screens read `photoEstimatesReport`; the
  // crons pass `purgeOrphanPhotos` an `onError`. None exist in 0.7.x, and 0.8
  // is also the visitor-key privacy fix every install needs.
  // 0.9.0: instant estimates start OFF for a new business. The emitted feature
  // proofs switch them on (`instantEstimatesEnabled: true`) before driving the
  // public routes, and the next steps and DEPLOYMENT.md name the switch; a
  // project on 0.8.x would open every new company's page on its first save.
  // 0.10.0: software features, estimate rules and estimates of several lines
  // priced together (`calculate-estimate`, `customerLinesOf`, the 0.10 columns
  // its README's upgrade SQL adds). The widget 0.12 a project installs speaks
  // that wire, so the two move together.
  // 0.11.0: every estimate and quote email has a designed HTML part (the
  // company's logo, color and address, the quote's lines and totals, a button
  // instead of a raw link), built on comms 0.7's `renderEmailDocument`, which
  // 0.10.x doesn't import: comms moves to 0.7.0 with it.
  // Also 0.11.0 (the private kit shipped it as 0.11.1): the customer's copy of a lead says a starter in its public
  // wording (the snapshot's new `publicStarter`), never the quote's wording
  // and the change rate it names; the office's notice and a sent quote keep
  // the quote's wording. The quote emails' preview line writes the total as
  // the card does ("$5,000.00").
  estimator: "0.11.0",
  // 0.2.0: the estimate page, the quote page and the four staff pages render
  // its components (EstimateTool, QuoteView, EstimatesQueue, EstimateEditor,
  // PriceBook, EstimatorSettings, EmbedKeys). It speaks 0.3's wire, so it
  // moves with estimator 0.3 and never with 0.2; 0.1.x had only the modal.
  // 0.3.0: pattern hrefs a server page can pass ("/app/estimates/{id}"), the
  // closed-by-the-business message, the logo, the ceiling hint, #embed.
  // 0.4.0 (Tenancy 2b-1): who hears about new leads is handed to Alert
  // settings, so the old list isn't offered beside the new one.
  // 0.5.0 (getting paid, part 1): `depositHref`, the accepted quote's "Pay the deposit".
  // 0.6.0: the setup card, title={false}, estimatePageUrl, showTechnical and on/off switch help (create-app 0.36).
  // 0.7.0 (polish 3): `<EstimatesQueueActions>` — New estimate in the page header.
  // 0.8.0: the server-safe `/styles` entry for the stylesheet functions.
  // 0.9.0 (create-app 0.45): `<EstimateTool config headingLevel={1} revalidate>`
  // on /estimate, so the first HTML holds the title (the page's <h1>, in every
  // state) and the first question. None of the three props exist in 0.8.x.
  // 0.10.0 (create-app 0.45.1): the price card reads like a real estimate.
  // 0.10.1: the fill-time floor is met by the clock, not one timer, so a fast
  // customer isn't refused as spam by a millisecond (399 against a floor of 400).
  // 0.11.0: its first-run form tells the truth about estimator 0.9's default
  // (saving no longer opens the estimate page), plus `noun`, `words`,
  // `onConverted`, `formatPhone`, notice lists and the next-step line.
  // 0.12.0: `<EstimateTool multiItem>`, `<EstimatePriceCard>`, the quote's
  // monthly lines and starter, `<EstimateRules>` and the software-feature
  // editors, against estimator 0.10's wire.
  "estimator-widget": "0.12.0",
  // 0.3.0: the emitted public procedures call findPublicSlots (PublicSlots only —
  // 0.2's slots route returned the previous customer's street address) and
  // requestPublicBooking with a requesterKey (server-derived times and crew,
  // pending, a cap on one caller's waiting requests, one transaction under a
  // per-crew lock); the policy module extends requestPublicBookingSchema; every
  // staff call passes the tenant to the by-id functions (updateResource/
  // deactivateResource/listAvailability/setBookingStatus), `validate` uses
  // timeOfDaySchema/endTimeSchema, the bookings list sends
  // nextBookingStatuses, the seed asks listResources({ includeInactive }), and
  // the admin reads hoursConfigured/acceptsPublicBookings. None of that exists
  // in 0.2.x, so a caret over it would resolve a build the emitted code cannot
  // compile against.
  // 0.4.0: the generated project no longer has a scheduling router at all. Its
  // routes mount createSchedulingHandlers / createSchedulingAdminHandlers, its
  // notify module builds createSchedulingCommsListener from ./comms, the cron
  // calls expirePendingRequests, the setup writes first settings through
  // updateSchedulingSettings and runs backfillVisitInstants, and the maps
  // provider is createGoogleMapsProvider behind createCachedMapsProvider —
  // none of which exist in 0.3.x.
  // 0.5.0 (Tenancy 2a): the companies glue passes the company, admit,
  // async links and the company inbox, reads settings through
  // resolveSchedulingSettings (the zone convergence), seeds Crew from
  // SCHEDULING_CREW_ROLE, lists the checklist items and the isolation proof
  // drives SCHEDULING_ADMIN_ROUTES / _PUBLIC_ROUTES — none of which exist in 0.4.
  // 0.6.0 (Tenancy 2b-1): the alert kinds and mapper, the expiring sweep,
  // `officeRecipients` / `officeSent`, `alertsHref` and the visit as a
  // file record. The alerts and files glue imports all of them.
  // 0.6.1 (the customer list): its comms range moves to ^0.5.0 with comms 0.5.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company, and past records with their real dates.
  // 0.7.5: its comms peer is ^0.7.0 (comms 0.7, the designed email frame); pinned
  // beside comms so a new project's peers resolve.
  scheduling: "0.7.5",
  // First release. The booking page, the manage page and the three staff
  // pages render its components; it speaks 0.4's wire, so it moves with
  // scheduling 0.4 and never with 0.3.
  // 0.2.0: the company pages pass accentColor and inviteHref, and the settings
  // screen shows the company-owned fields read-only — none of it in 0.1.
  // 0.3.0 (Tenancy 2b-1): the calendar opens a visit from ?visit= and links
  // its photos and files, and today's route has a Photos button per stop.
  // 0.4.0: the setup card and showTechnical on the calendar and settings (create-app 0.36).
  // 0.5.0 (polish 3): `<ScheduleCalendarActions>` — New visit in the page header.
  "scheduling-widget": "0.5.2",
  // Tenancy 1's screens (onboarding, the switcher, the team page, company
  // settings, the operator console). In the BASE set: the team page is in
  // every project, single-business ones included.
  // 0.2.0 (Tenancy 2a): CompanyBrandBar and CompanyUnavailable on every
  // company's public pages, and any role the server offers (Crew). 0.2.1
  // (Tenancy 2b-1): its tenancy peer is ^0.6.0 — pinned, so a project's
  // lockfile can't keep a 0.2.0 whose peer still names tenancy 0.5.
  // 0.3.0: <SetupChecklist compact> on the dashboard (create-app 0.36).
  // 0.4.0: <SetupChecklist collapsible>, the dashboard's one-line card above
  // its numbers (create-app 0.36.1); a 0.3.x project's dashboard won't compile.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company (the console's Delete).
  // 0.6.0: <StaffPeople> gets Invite, the invitations waiting, and Edit name.
  // 0.7.0: <Onboarding showAddress staffConsoleLabel words> and
  // <CompanySettings words>, all optional (a back office's words). The
  // generated pages pass none of them; the pin moves because the caret on a
  // 0.x minor would otherwise keep new projects on 0.6.
  "tenancy-widget": "0.7.0",
  // 0.2.0 (sweep): line items after creation, atomic idempotent payments,
  // reversals, a status transition table and tenant-scoped reads — the emitted
  // admin page and router call addInvoiceItem/reversePayment/markInvoiceViewed
  // and the {tenantId} signatures, none of which exist in 0.1.x.
  // 0.3.0 (Tenancy 2a, D3): the ledger is the package's HTTP handlers
  // (createInvoicingAdminHandlers, createInvoicingHandlers) behind the widget,
  // token reads scoped to a company, the settings fragment, the invoice email
  // in ./comms. The 0.2 tRPC router is retired, so nothing older can serve it.
  // 0.4.0 (Tenancy 2b-1): `onEvent` (an invoice opened, an invoice paid),
  // the overdue sweep, the alert kinds and mappers, and the invoice as a file
  // record. The alerts and files glue imports all of them.
  // 0.5.0 (getting paid, part 1): Pay now — the `payments` seam, the pay route,
  // deposits, handleInvoiceCardEvent and invoice_checkouts. None exist in 0.4.x.
  // 0.6.0 (the customer list): `invoice.created` and the phone on an event —
  // the customers glue links a staff-made invoice to its customer from it.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company, and past records with their real dates.
  // 0.8.1: its comms peer is ^0.7.0, pinned beside comms for the same reason.
  invoicing: "0.8.1",
  // First release (Tenancy 2a): the ledger, one invoice's editor and the
  // customer's invoice page, over invoicing 0.3's wire. 0.1.1 (Tenancy 2b-1):
  // its invoicing peer is ^0.4.0 — pinned for the same lockfile reason.
  // 0.2.0 (getting paid, part 1): Pay now on the customer's page, the deposit
  // and a payment's dispute/refund mark in the ledger, over invoicing 0.5's wire.
  // 0.2.1 (the customer list): its invoicing range moves to ^0.6.0 with invoicing 0.6.
  // 0.3.0: title={false} and showTechnical on the ledger (create-app 0.36).
  // 0.4.0 (polish 3): `<InvoicesLedgerActions>` and `initialFilter` — New invoice in the page header,
  // ?status=overdue from the dashboard. Neither exists in 0.3.x.
  "invoicing-widget": "0.4.1",
  // 0.2.0 (sweep): SMS compliance is required with an SMS sender, the queue is
  // bounded and cancellable, and the emitted router calls setTemplateActive and
  // requireEmailSubject — none exist in 0.1.x.
  // 0.3.0 (Tenancy 2a): each company's emails go out under its own name and
  // reply-to (identity), the drain takes tenantIds, and the Messages console is
  // the package's createCommsAdminHandlers. The 0.2 tRPC console is retired.
  // 0.4.0 (Tenancy 2b-1): `onFailed` (a customer email that didn't go
  // becomes an alert), `deliverNow` (the office emails' outcomes),
  // `templateLabel` and the failed-email alert kind.
  // 0.5.0 (the customer list): `onSent` — each message that went lands on
  // its customer's timeline (src/server/comms-senders.ts).
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.7.0: `renderEmailDocument` and `SendInput.html` — the designed email
  // frame estimator 0.11 imports for its quote emails. Not in 0.6.x.
  comms: "0.7.0",
  // First release (Tenancy 2a): the Messages console, over comms 0.3's wire.
  // 0.1.1 (Tenancy 2b-1): its comms peer is ^0.4.0, and it names the team
  // alert email — pinned for the same lockfile reason.
  // 0.1.2 (the customer list): its comms range moves to ^0.5.0 with comms 0.5.
  // 0.2.0: showTechnical on the messages console (create-app 0.36).
  // 0.2.3: its comms peer is ^0.7.0, pinned beside comms.
  "comms-widget": "0.2.3",
  // 0.2.0 (Tenancy 2b-4b): AI mentions per company — the handlers and route
  // table, the metered runner, the Anthropic engine (./anthropic), the screen.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  aeo: "0.4.2",
  // Tenancy 2b-4a: each company's website numbers. 0.3.0 has the site
  // register, the company handlers and route tables, the drop-in screens
  // (./dashboard: WebsiteTraffic, WebsitesSettings) and the snippet's script,
  // none of which exist in 0.2.x.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company, and importVisits.
  // 0.5.0 (create-app 0.39): a conversion that counts once (`once`) — a
  // sign-up and a first payment, once per person. Not in 0.4.x.
  // 0.6.0: isOwnTraffic/isPrivateAddress in ./crawlers, so a project's own
  // dev and test traffic stays out of the crawler log.
  // 0.7.0: ready to market — ./ads (AdTags, PrivacyChoicesLink, AdConversion)
  // and getMarketReadiness with <MarketReadiness>. Not in 0.6.x.
  // 0.8.0 (create-app 0.49): ./qr (createQrShortLink, isSameSitePath) for
  // src/qr.ts and the printedQrPaths beacon option; a bare fbclid read as
  // social, not paid (run analytics.reclassifySources once after upgrading);
  // the ad-choice cookie kept 400 days. Not in 0.7.x.
  // 0.9.0: ./server-conversions (sendServerConversion, adRequestFacts,
  // getServerConversionStatus) — Meta CAPI, TikTok Events and GA4 Measurement
  // Protocol sends from the server, idempotent per (tenant, conversion,
  // platform, event); admin-editable ad tag IDs (getAdTagIds/saveAdTagIds,
  // AD_TAG_FIELD_RULES/toPublicAdIds from ./ads) for a companies-tenancy app.
  // Not in 0.8.x.
  // 0.10.0, from the private kit's 0.9.1–0.9.3: double-encoded ad link tags ("Utah+Deck+-+...", "Advantage%2B")
  // stored as their names, AD_TAG_FIELDS from ./server-conversions (the
  // marketing-pro server module needs it; ./ads is a client entry) and the
  // Meta pixel's automatic setup off. Meta CAPI sends now require sourceUrl
  // (event_source_url) and always carry client_user_agent
  // (client_ip_address stays behind sendHashedEmail); the access token
  // travels in the POST body, never the URL; META_API_VERSION is v25.0.
  // GA4's server copy skips a "sign_up"/"lead" unless webhookOnly (no
  // transaction_id to dedupe against the browser's own gtag copy there).
  // adRequestFacts' "no explicit choice" case follows <AdTags>' own
  // recorded automatic allow (AD_AUTO_ALLOW_COOKIE) instead of guessing
  // again from the request's country header. getAdTagIds' env fallback (and
  // a saved id's dependence on that SAME env var for the platform-ID
  // fields) applies only to ANALYTICS_PLATFORM_SITE or an explicit
  // envFallback: true. ./ad-platforms is a real export now.
  // recordManualAdSpend refuses an impossible calendar date
  // ("2027-02-30").
  // 0.10.0 (w+linkedin): LinkedIn added throughout — the Insight Tag
  // (<AdTags linkedin linkedinConversions>), a LinkedIn Conversions API send
  // in ./server-conversions, runLinkedInAdSpendImport in ./ad-spend, and
  // admin-editable Partner ID + per-kind conversion rule ids
  // (toLinkedInConversions from ./server-conversions or ./ads). Not in 0.9.x.
  //
  // w+linkedin-capi-split (still 0.10.0, pre-release): the Insight Tag and
  // the Conversions API each get their OWN three per-kind conversion rule
  // ids (toLinkedInConversions vs. toLinkedInCapiConversions) — LinkedIn's
  // own deduplication doc requires a separate rule per data source, paired
  // only by eventId, never by sharing one rule id between browser and
  // server. Three more nullable columns on analytics_ad_tags.
  // 0.10.1: LinkedIn skips a conversion it can't match ("no-identifier"),
  // keeps its 90-day window, and its spend import reads campaign/creative
  // names; no row for a platform with neither id nor secret.
  analytics: "0.10.1",
  // 0.2.0: one audience per company (createAudiences), its company handlers
  // and route table, and the drop-in "leave these people out" panel.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  audience: "0.3.3",
  // 0.2.0: a whole-segment * in the path list (a company's token pages,
  // /t/{web address}/quote/…) and a LocalBusiness without an address.
  // 0.3.0 (create-app 0.40): `dataset()`, `pageMetadata({ ownImage })` and
  // robots.txt as one group (`combine: true`), which the generated robots.ts asks for.
  // 0.4.0 (create-app 0.43, from a fan site): `defineSite({ disclaimer,
  // verification })`, which the generated src/seo.ts passes, and `creativeWork()`.
  // 0.5.0: ./testing (name/address/phone and title/description checks for a
  // project's own suite) and googleReviewUrl().
  // 0.6.0 (create-app 0.49): pricingPlanProduct (the pricing page's Product
  // JSON-LD), indexNowSubmitAllHandler (the admin IndexNow button) and
  // ./testing's expectTitlesFit and expectNoBannedClaims, which emitted files
  // import. None in 0.5.x.
  // 0.7.0: `defineSite({ verification: { facebookDomain, pinterest } })` and
  // the new `./catalog-feed` subpath. Pinned so `^0.6.1` doesn't exclude it;
  // no generated file imports either piece yet, so nothing a project does
  // changes.
  seo: "0.7.0",
  // 0.2.0 (Tenancy 2b-4c): book a call per company — the admin and public
  // handlers and their route tables, the open/closed gate, the company caps,
  // reminders and the pinned calendar reader. 0.1 had none of these.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.5.0: designed booking emails (`bookingEmailParts`: HTML, plain text and
  // the invite.ics to attach); the text templates are unchanged.
  // 0.5.1: the emailed invite asks the guest to reply (PARTSTAT=NEEDS-ACTION;
  // RSVP=TRUE); 0.5.0's form showed "Unable to load event" in Gmail.
  // 0.6.0: proposeCallTimes and spreadOverDays (a few open times for a card
  // outside the booking page); no handler or wire change. The site assistant's
  // card proposes its times with it (--site-assistant --booking, create-app 0.51).
  booking: "0.6.0",
  // 0.2.0: the fetch adapter over booking 0.2's admin routes, the honeypot and
  // the "closed" sentence; pinned in step with the workspace.
  // 0.3.0: title={false} on the calls screen (create-app 0.36).
  // 0.4.0 (polish 3): `<BookingAdmin actionsInHeader>` — the calls page puts "Open the booking page" in its own header.
  // 0.7.0: <QuickBook>, BookingWidget's ?start= (initialStart) and
  // spreadOverDays; the emitted booking page is unchanged by them, and the site
  // assistant's launcher draws <QuickBook> (--site-assistant --booking, create-app 0.51).
  // 0.8.0: timeZones="north-america" names Manitoba, Alberta and British
  // Columbia Time (one clock all year from November 2026). The emitted booking
  // page is unchanged; pinned so a new project gets the right names.
  "booking-widget": "0.8.0",
  // First release (the customer list): one customer list per company —
  // find-or-create, the links every feature's glue writes, the timeline,
  // merge, CSV import and export, the directory seam, the backfill, the
  // handler and its route table, and the screens (./admin).
  // 0.2.0: title={false} and locale on the customer list (create-app 0.36).
  // 0.3.0 (polish 3): `<CustomersActions>` — Add customer, Import and Export in the page header.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  customers: "0.4.0",
  // First release (create-app 0.41): social posts per company — the queue, the
  // handler and its route table, the screens (./ui), the cards (./cards,
  // ./fonts) and the metered Claude call (./anthropic).
  // 0.2.x: what an earlier app learned (hashtags, link cards, stale posts, smell); any AI (./openai).
  // 0.3.0: TikTok share and video (./video), `npx adminigloo-social init`, the AI SDK (./ai-sdk).
  // 0.4.0: the cards take the brand's whole logo (`brand.logo`) as their header.
  // 0.5.0: looks, cards that move in video (every platform with pictures), the picture viewer.
  // 0.6.0: the Look picker on each post, and confetti that rains.
  // 0.7.0: a look is a background and a switch over it; the card formats a look at a time.
  // 0.7.1: the Look controls switched off, saying where, on pictures another server made.
  // 0.7.2: the look in one dropdown, the switch its last entry.
  // 0.7.3: the switch back beside the dropdown, as its own button.
  // 0.7.4: each platform's panel starts afresh, its own video and pictures.
  // 0.7.5: the card formats' videos start afresh in another look.
  // 0.8.0: scenes, an app's own moving picture as a post.
  social: "0.8.2",
  // create-app 0.43: spendable balances. Every shop installs it, because
  // fulfilment's `credits` grant credits the buyer's wallet and the grant kind
  // exists in every catalog: a product with a Credits grant in a project with
  // no wallet would charge the buyer and book nothing.
  wallet: "0.1.0",
  // create-app 0.49: first published with it — the email list
  // (--signups) and this site's reviews (--reviews).
  signups: "0.1.2",
  reviews: "0.1.2",
};

export class UnknownPackageVersionError extends Error {
  readonly name = "UnknownPackageVersionError";
  constructor(pkg: string) {
    super(
      `No version recorded for ${pkg}. Add it to PACKAGE_VERSIONS in ` +
        `versions.ts — guessing a range here is how a project silently ` +
        `installs the wrong one.`,
    );
  }
}

/** `@scope/name` -> the caret range a generated project should depend on. */
export function versionRangeFor(scopedName: string): string {
  const bare = scopedName.replace(/^@[^/]+\//, "");
  const version = PACKAGE_VERSIONS[bare];
  if (!version) throw new UnknownPackageVersionError(scopedName);
  return `^${version}`;
}

export function packageVersions(): Readonly<Record<string, string>> {
  return PACKAGE_VERSIONS;
}
