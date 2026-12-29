/**
 * create-app 0.48.1: what a back office's staging browser test (2026-12-24) found
 * on the billing 0.48.0 shipped, checked where the generator writes it. The
 * behaviour is proved inside every generated project that takes money
 * (overlays/stripe/.../plan-checkout.test.ts and company-billing.test.ts),
 * in company-plans.test.ts (a plan ending inside the trial) and in the
 * billing and stripe packages' own tests.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS, type Answers } from "../answers.js";
import { planEmit, type EmitPlan } from "../emit.js";
import { renderCompanyGate } from "../tenancy-emit.js";
import { TEMPLATE_DIR } from "./configurations.js";

function answers(overrides: Partial<Answers> = {}): Answers {
  return { ...DEFAULT_ANSWERS, projectName: "igloo-billing-0481", ...overrides };
}

const cache = new Map<string, Promise<EmitPlan>>();
function plan(overrides: Partial<Answers> = {}): Promise<EmitPlan> {
  const key = JSON.stringify(answers(overrides));
  let found = cache.get(key);
  if (!found) {
    found = planEmit(TEMPLATE_DIR, "/out", answers(overrides));
    cache.set(key, found);
  }
  return found;
}

function file(p: EmitPlan, ...segments: string[]): string {
  const contents = p.files.get(join(...segments));
  if (contents === undefined) throw new Error(`the plan has no ${segments.join("/")}`);
  return contents;
}

/** Source with comments removed, so a check can't be satisfied by prose. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
}

const OVERLAYS = join(TEMPLATE_DIR, "..", "overlays");
function overlay(...segments: string[]): string {
  return readFileSync(join(OVERLAYS, ...segments), "utf8");
}

const COMPANIES: Partial<Answers> = { tenantNoun: "Company", adminShell: "full" };
const SELLS: Partial<Answers> = { businessModel: "subscription" };

const router = code(overlay("stripe", "src", "server", "routers", "billing.ts"));
const billingPage = code(overlay("account", "app", "(site)", "account", "billing", "page.tsx"));
const donePage = code(overlay("account", "app", "(site)", "account", "billing", "checkout", "done", "page.tsx"));
const card = code(overlay("catalog-admin", "src", "components", "admin", "CompanyBillingCard.tsx"));
const companyPlans = code(overlay("catalog-admin", "src", "components", "admin", "CompanyPlans.tsx"));

describe("1. the done page confirms a paid lifetime", () => {
  it("finishCheckout names a PaymentIntent by its invoice when it carries no stamp, and never says 'couldn't be found' for money that moved", () => {
    expect(router).toContain("const paid = returned?.kind === \"payment\" ? await stampOfReturnedPayment(client, returned.intent) : null;");
    expect(router).toContain('if (returned === null || metadata["tenantId"] !== ctx.tenantId) {');
    expect(router).toContain("return afterWriteFailed(purpose, returned.intent.status);");
    expect(router).toContain("forgetPlanStanding(ctx.tenantId);");
    // The refund webhook finds an unstamped PaymentIntent's purchase the same way.
    expect(code(overlay("stripe", "app", "api", "webhooks", "stripe", "route.ts"))).toContain(
      "(await stampOfReturnedPayment(stripe, await stripe.stripe.paymentIntents.retrieve(intentId))).metadata",
    );
  });

  it("the done page tells a refusal from a moment it couldn't confirm", () => {
    expect(donePage).toContain('if (error instanceof TRPCError && error.code === "NOT_FOUND") {');
    expect(donePage).toContain('title="We couldn\'t confirm it just now"');
  });
});

describe("2. every customer bills to the company's email", () => {
  it("the in-app checkout, the hosted ones and the test clock all pass the billing contact", () => {
    expect(router.split("...(await billingContactOf(ctx.tenantId, ctx.principal, ownWorkspace)),").length - 1).toBe(3);
    expect(router).toContain("const contact = await billingContactOf(input.tenantId, null, false);");
    expect(router).toContain("createTestClockCustomer(client, { tenantId: input.tenantId, name: contact.name ?? name, email: contact.email })");
    expect(router).not.toMatch(/createTestClockCustomer\([^)]*email: null/);
  });
});

describe("4. an ended lifetime purchase in plain words", () => {
  it("never 'every once' or 'per once': the interval words say once", () => {
    expect(billingPage).not.toContain("billed every ${subscription.interval}");
    expect(billingPage).not.toMatch(/per\{" "\}\s*\{subscription\.interval\}/);
    expect(billingPage).toContain('const words = interval === "once" ? "paid once"');
    expect(billingPage).toContain('return interval === "once" ? "once" : `per ${interval}`;');
  });

  it("a refunded lifetime row says it was refunded, and when", () => {
    expect(billingPage).toContain('subscription.interval === "once" ? (');
    expect(billingPage).toContain("`Your lifetime purchase of ${subscription.planName} was refunded${when}.`");
    const account = code(overlay("account", "src", "server", "account.ts"));
    expect(account).toContain('refunded: chosen.interval === "once" && chosen.status === "canceled" && (lastEventId ?? "").startsWith("refund:"),');
  });
});

describe("5. a page refused because the PLAN is closed says so", () => {
  it("companies that sell plans: the banner's words and a link to Billing, before 'change your role'", async () => {
    const gate = code(file(await plan({ ...COMPANIES, ...SELLS }), "src", "components", "CompanyGate.tsx"));
    expect(gate).toContain('import { openWhilePlanClosed } from "@adminigloo/billing";');
    expect(gate).toContain('import { PLAN_BANNER_WORDS } from "@/plan-banner-words";');
    expect(gate).toContain('const closed = await planClosedNotice(company.id, company.name, props.permission, can.includes("subscriptions.manage"));');
    expect(gate.indexOf("planClosedNotice(company.id")).toBeLessThan(gate.indexOf("You don't have access to this page"));
    expect(gate).toContain('standing.state === "none" ? PLAN_BANNER_WORDS.none({ name }) : PLAN_BANNER_WORDS.ended({ name })');
    expect(gate).toContain('<Link href="/account/billing"');
  });

  it("a project that sells no plans keeps the role notice alone", () => {
    const gate = renderCompanyGate(answers({ ...COMPANIES, businessModel: "none" }));
    expect(gate).not.toContain("planClosedNotice");
    expect(gate).not.toContain("plan-banner-words");
    expect(gate).toContain("You don't have access to this page");
  });
});

describe("6-8, 13, 14. the operator's Billing card", () => {
  it("one time zone (the company's) for the badge, the rows and the banner", async () => {
    expect(companyPlans).toContain('timeZone: zone }');
    expect(card).toContain("const zone = card.data?.company.timeZone ?? null;");
    expect(card).toContain("timeZone: zone,");
    expect(router).toContain("const timeZone = (await tenancy.companyProfile(input.tenantId))?.timeZone ?? null;");
    const banner = code(file(await plan({ ...COMPANIES, ...SELLS }), "src", "components", "PlanBannerSlot.tsx"));
    expect(banner).toContain("const sentence = bannerSentence(standing, session.company.name, new Date(), words, timeZone);");
    expect(banner).toContain('timeZone: timeZone ?? "UTC"');
  });

  it("the standing is read fresh after every action", () => {
    expect(router).toMatch(/forgetPlanStanding\(input\.tenantId\);\s+const standing = await planStandingOf\(input\.tenantId\);/);
  });

  it("'Free trial, card on file' while Stripe's trial runs, not 'Paying'", () => {
    expect(companyPlans).toContain("Free trial, card on file");
    expect(card).toContain('trialing: data.plan?.trialing === true && data.plan.paidByCard,');
    expect(router).toContain('trialing: current.status === "trialing",');
  });

  it("the test clock says where it is going and whether Stripe is still moving it", () => {
    expect(card).toContain("Moving the test clock to ${day(r.at)}; Stripe finishes in a minute or two");
    expect(router).toContain("at: moved.targetTime.toISOString()");
    expect(router).toContain("const state = testClock === null ? null : await testClockStatus(stripe, testClock);");
  });

  it("a lapsed sign-in is retried once, and the error has Try again", () => {
    expect(card).toContain("retry: (failures, error) => failures < 1 && signInLapsed(error),");
    expect(card).toContain('{card.isFetching ? "Trying…" : "Try again"}');
  });
});

describe("9, 10, 16. the dealer's billing page", () => {
  it("$0 invoices are left off the dealer's list, and muted behind a toggle on the card", () => {
    const accountRouter = code(overlay("account", "src", "server", "routers", "account.ts"));
    expect(accountRouter).toContain(".filter((invoice) => !(invoice.totalMinor === 0n && invoice.amountPaidMinor === 0n && invoice.amountDueMinor === 0n))");
    expect(card).toContain("Show $0 invoices");
    expect(router).toContain("zero: invoice.totalMinor === 0n && invoice.amountPaidMinor === 0n && invoice.amountDueMinor === 0n,");
  });

  it("the invoices hint says PDF; Stripe's page only where the project opted in; Finish paying in the app", () => {
    expect(billingPage).toContain("Your latest invoices, each with a PDF for your records. One still to pay says Finish paying.");
    expect(billingPage).toContain("{stripePages && invoice.hostedUrl !== null && (");
    expect(billingPage).toContain("Finish paying");
  });

  it("a lifetime plan with nothing to charge shows no card box asking for a card", () => {
    expect(billingPage).toContain("const nothingToCharge = lifetime !== null && paid.length === 0;");
    expect(billingPage).toContain("nothingToCharge={nothingToCharge}");
  });
});

describe("12, 18. the free trial and the done page", () => {
  it("during the free trial the not-on-a-plan text says the trial is on", () => {
    expect(billingPage).toContain("Choose a plan any time; nothing is charged until the trial");
  });

  it("the done page refreshes once after a success, so the banner says the new standing", () => {
    expect(donePage).toContain('{outcome.state === "done" ? <RefreshAfterCheckout /> : null}');
    expect(code(overlay("account", "src", "components", "account", "RefreshAfterCheckout.tsx"))).toContain("router.refresh();");
  });
});

describe("15. plans are paid by card unless the project offers more", () => {
  it("the router passes the project's choice (card only by default) to the subscription, the invoice and the card update", () => {
    expect(router.split("paymentMethodTypes: planPaymentMethods()").length - 1).toBe(3);
    const options = code(overlay("stripe", "src", "server", "billing-options.ts"));
    expect(options).toContain('planPaymentMethods: ["card"],');
  });
});

describe("17. the Plans & billing page in staff words", () => {
  it("no developer talk on the page", () => {
    const page = overlay("catalog-admin", "app", "admin", "billing", "page.tsx");
    const sync = overlay("catalog-admin", "src", "components", "admin", "BillingSync.tsx");
    const shown = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const phrase of ["authoritative", "lookup key", "observed", "the firm's tables", "not_configured", "Re-sync"]) {
      expect(shown(page), phrase).not.toContain(phrase);
      expect(shown(sync), phrase).not.toContain(phrase);
    }
    expect(sync).toContain("Fix things with Stripe");
  });
});
