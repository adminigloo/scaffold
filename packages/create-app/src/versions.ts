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
  auth: "0.2.1",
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
  tenancy: "0.9.0",
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.4.0 (create-app 0.39): the seed applies a seal over an allow row a
  // shipped role already held (`sealsApplied`, `withdrawn`) — what takes a
  // consumers project's team keys back on a database a business seed wrote.
  // The emitted seed logs `withdrawn`, which 0.3.x doesn't report.
  permissions: "0.4.0",
  // 0.2.0 rather than 0.1.x because `requireTenant(...).input(...)` did not
  // compile before it. `^0.1.0` would resolve to a build a generated project
  // cannot typecheck against.
  trpc: "0.3.2",
  // The same, and the one that was actually broken: `createErrorReporter` ships
  // in 0.2.0 and `src/server/error-reporter.ts` imports it unconditionally, so
  // a project resolving 0.1.x fails to compile on a file every project gets.
  observability: "0.2.2",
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
  stripe: "0.7.1",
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
  commerce: "0.5.0",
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
  billing: "0.6.0",
  // 0.2.0 (Tenancy 2b-3): the ledger moved into the package — the emitted
  // src/server/ai.ts and src/server/assistant.ts import recordAiUsage,
  // aiSpendSince and checkAiAllowance from ./server, which 0.1.x doesn't have.
  // 0.3.0 (Tenancy 2b-4b): a call's fees beyond tokens (`feesMicros`: web
  // searches), which src/server/ai-mentions.ts settles every AI mention check with.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.4.2 (Hinderstap): prices the dated snapshot the provider reports, not only
  // the alias a route asked for, so a generated project's ai_usage has costs.
  // 0.5.0 (create-app 0.44, "the key pays only for the live site"): mayCallModels,
  // which the emitted src/server/ai.ts imports to gate the client it builds. Not
  // in 0.4.x.
  ai: "0.5.0",
  // 0.3.0 (Tenancy 2a, D8): a per-message From name and Reply-To, so a
  // company's email carries its name on the platform's verified address.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  // 0.5.0 (create-app 0.40): `headers` (RFC 8058's List-Unsubscribe pair) and
  // `idempotencyKey` on a message — the digest's one-click unsubscribe and its
  // retries that never send twice. src/server/mail.ts passes both.
  email: "0.5.0",
  // First release (create-app 0.40): each person's email choices, the daily
  // digest in their own zone through a ledger, one-click unsubscribe, the
  // staff preview and the screens (./ui).
  digest: "0.1.0",
  // First releases, all three proven on adminigloo.com before they were
  // offered here — the same publish → dogfood → template rhythm feedback
  // followed. The emitted routers import from each unconditionally, so a
  // caret over nothing older can resolve wrong; these exist to move IN STEP
  // with the workspace versions the drift test reads.
  // 0.2.0 (Tenancy 2b-4b): the search check per company — its handlers and
  // route table, the safe fetcher, the screen (./ui) — none of which 0.1 has.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  "seo-reports": "0.3.0",
  // 0.2.0 (Tenancy 2b-1): alerts per company and per person. The emitted
  // src/server/alerts.ts builds createNotifications over the named tables,
  // the kind registry and the host seams, and the routes mount
  // createNotificationHandlers; 0.1 had a firm-wide inbox and none of these.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  notifications: "0.3.0",
  // First release (Tenancy 2b-1): the bell, the alerts page and Alert
  // settings, over notifications 0.2's wire. Pinned in step with the
  // workspace, as every first release here is.
  "notifications-widget": "0.1.1",
  // 0.2.0 (Tenancy 2b-1): private files per company. The emitted
  // src/server/files.ts builds createStorage with two stores, purposes,
  // records, the allowance, signed links and the logo store, and the routes
  // mount createStorageHandlers / createStorageLinkHandlers; 0.1 had a
  // public-only, firm-wide file table behind a two-method adapter.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  storage: "0.3.0",
  // First release (Tenancy 2b-1): photos and files on a record, the Files
  // screen and the usage meter, over storage 0.2's wire.
  "storage-widget": "0.1.2",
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
  assistant: "0.11.0",
  // 0.3.0: the launcher, history, Stop, starters and the "ask before acting"
  // card, and the settings screen (./admin) the company pages mount.
  "assistant-widget": "0.3.3",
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
  // 0.14.0: a report is never refused for long browser errors or click
  // trails, the ticket panel lists browser errors readably, and the optional
  // `findServerErrors` links a ticket to its server errors.
  // 0.15.0: the widget's failed screenshots reach the error log (the new
  // public `capture-failure` route, which the isolation proof drives from
  // FEEDBACK_PUBLIC_ROUTES), repeated browser errors are counted, and a
  // whole-page picture is marked on the ticket.
  feedback: "0.15.0",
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
  // 0.4.1: the screenshot keeps the page's own background, and Cmd+Shift+B or
  // Print Screen opens the form (from Riddler Go's copy of the widget).
  // 0.5.0: "Capturing your screen… Esc to cancel", a 12s cap, a <select>
  // shows its chosen option, "Discard this feedback?" (from Ask Lou), and
  // screenshots keep the image a <picture> shows (from the Igloo).
  // 0.5.1: screenshots work on real pages again (0.5.0's sandbox race).
  // 0.6.0: the Text tool works in Chromium, ticked boxes show in the shot,
  // the page is shot before the form opens, console.error is captured by
  // new code, and failed requests keep their x-request-id.
  // 0.7.0: "Whole page" beside the visible screen, every picture under the
  // upload cap, and a screenshot that fails is reported to the platform.
  "feedback-widget": "0.7.0",
  // A devDependency of every generated project rather than a dependency, and
  // it belongs here all the same. `renderPackageJson` spelled `^0.1.1` out
  // inline, which put a fourteenth version in a place no drift test looked at —
  // the exact arrangement the rest of this table exists to replace.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company (./forget, the proof's planter).
  testing: "0.3.3",
  // Field service — first releases, pinned at the workspace versions the drift
  // test reads. The emitted routers/handlers import from each unconditionally
  // for the config that selects it, so a caret over anything older can resolve
  // wrong; these move IN STEP with the workspace.
  // 0.2.0 (the gs-glass port sweep): the emitted public submit calls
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
  estimator: "0.7.0",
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
  // 0.7.1: the fill-time floor is met by the clock, not one timer, so a fast
  // customer isn't refused as spam by a millisecond (399 against a floor of 400).
  "estimator-widget": "0.7.1",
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
  scheduling: "0.7.1",
  // First release. The booking page, the manage page and the three staff
  // pages render its components; it speaks 0.4's wire, so it moves with
  // scheduling 0.4 and never with 0.3.
  // 0.2.0: the company pages pass accentColor and inviteHref, and the settings
  // screen shows the company-owned fields read-only — none of it in 0.1.
  // 0.3.0 (Tenancy 2b-1): the calendar opens a visit from ?visit= and links
  // its photos and files, and today's route has a Photos button per stop.
  // 0.4.0: the setup card and showTechnical on the calendar and settings (create-app 0.36).
  // 0.5.0 (polish 3): `<ScheduleCalendarActions>` — New visit in the page header.
  "scheduling-widget": "0.5.0",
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
  "tenancy-widget": "0.6.0",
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
  invoicing: "0.7.0",
  // First release (Tenancy 2a): the ledger, one invoice's editor and the
  // customer's invoice page, over invoicing 0.3's wire. 0.1.1 (Tenancy 2b-1):
  // its invoicing peer is ^0.4.0 — pinned for the same lockfile reason.
  // 0.2.0 (getting paid, part 1): Pay now on the customer's page, the deposit
  // and a payment's dispute/refund mark in the ledger, over invoicing 0.5's wire.
  // 0.2.1 (the customer list): its invoicing range moves to ^0.6.0 with invoicing 0.6.
  // 0.3.0: title={false} and showTechnical on the ledger (create-app 0.36).
  // 0.4.0 (polish 3): `<InvoicesLedgerActions>` and `initialFilter` — New invoice in the page header,
  // ?status=overdue from the dashboard. Neither exists in 0.3.x.
  "invoicing-widget": "0.4.0",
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
  comms: "0.6.0",
  // First release (Tenancy 2a): the Messages console, over comms 0.3's wire.
  // 0.1.1 (Tenancy 2b-1): its comms peer is ^0.4.0, and it names the team
  // alert email — pinned for the same lockfile reason.
  // 0.1.2 (the customer list): its comms range moves to ^0.5.0 with comms 0.5.
  // 0.2.0: showTechnical on the messages console (create-app 0.36).
  "comms-widget": "0.2.1",
  // 0.2.0 (Tenancy 2b-4b): AI mentions per company — the handlers and route
  // table, the metered runner, the Anthropic engine (./anthropic), the screen.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  aeo: "0.3.0",
  // Tenancy 2b-4a: each company's website numbers. 0.3.0 has the site
  // register, the company handlers and route tables, the drop-in screens
  // (./dashboard: WebsiteTraffic, WebsitesSettings) and the snippet's script,
  // none of which exist in 0.2.x.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company, and importVisits.
  // 0.5.0 (create-app 0.39): a conversion that counts once (`once`) — a
  // sign-up and a first payment, once per person. Not in 0.4.x.
  analytics: "0.5.0",
  // 0.2.0: one audience per company (createAudiences), its company handlers
  // and route table, and the drop-in "leave these people out" panel.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  audience: "0.3.0",
  // 0.2.0: a whole-segment * in the path list (a company's token pages,
  // /t/{web address}/quote/…) and a LocalBusiness without an address.
  // 0.3.0 (create-app 0.40): `dataset()`, `pageMetadata({ ownImage })` and
  // robots.txt as one group (`combine: true`), which the generated robots.ts asks for.
  // 0.4.0 (create-app 0.43, from Hinderstap): `defineSite({ disclaimer,
  // verification })`, which the generated src/seo.ts passes, and `creativeWork()`.
  seo: "0.4.0",
  // 0.2.0 (Tenancy 2b-4c): book a call per company — the admin and public
  // handlers and their route tables, the open/closed gate, the company caps,
  // reminders and the pinned calendar reader. 0.1 had none of these.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  booking: "0.3.1",
  // 0.2.0: the fetch adapter over booking 0.2's admin routes, the honeypot and
  // the "closed" sentence; pinned in step with the workspace.
  // 0.3.0: title={false} on the calls screen (create-app 0.36).
  // 0.4.0 (polish 3): `<BookingAdmin actionsInHeader>` — the calls page puts "Open the booking page" in its own header.
  "booking-widget": "0.4.0",
  // First release (the customer list): one customer list per company —
  // find-or-create, the links every feature's glue writes, the timeline,
  // merge, CSV import and export, the directory seam, the backfill, the
  // handler and its route table, and the screens (./admin).
  // 0.2.0: title={false} and locale on the customer list (create-app 0.36).
  // 0.3.0 (polish 3): `<CustomersActions>` — Add customer, Import and Export in the page header.
  // 0.37 (history and housekeeping): `forgetTenant` for deleting a company.
  customers: "0.3.1",
  // First release (create-app 0.41): social posts per company — the queue, the
  // handler and its route table, the screens (./ui), the cards (./cards,
  // ./fonts) and the metered Claude call (./anthropic).
  // 0.2.x: what Almanac learned (hashtags, link cards, stale posts, smell); any AI (./openai).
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
  social: "0.7.5",
  // create-app 0.43: spendable balances. Every shop installs it, because
  // fulfilment's `credits` grant credits the buyer's wallet and the grant kind
  // exists in every catalog: a product with a Credits grant in a project with
  // no wallet would charge the buyer and book nothing.
  wallet: "0.1.0",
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
