/**
 * create-app 0.48: selling a plan to each company. What the generator writes
 * for it, and where it writes nothing. The behaviour itself is proved inside
 * every generated project that takes money (overlays/stripe/.../
 * company-billing.test.ts) and in company-plans.test.ts (K1, the trial end).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ANSWERS, type Answers } from "../answers.js";
import { planEmit, type EmitPlan } from "../emit.js";
import { renderDeploymentStripeWebhook } from "../shop-emit.js";
import { PACKAGE_TABLES } from "../upgrade-losses.js";
import { TEMPLATE_DIR } from "./configurations.js";

function answers(overrides: Partial<Answers> = {}): Answers {
  return { ...DEFAULT_ANSWERS, projectName: "igloo-dealer-billing", ...overrides };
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

function has(p: EmitPlan, ...segments: string[]): boolean {
  return p.files.has(join(...segments));
}

/** Source with comments removed, so a check can't be satisfied by prose. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const OVERLAYS = join(TEMPLATE_DIR, "..", "overlays");
function overlay(...segments: string[]): string {
  return readFileSync(join(OVERLAYS, ...segments), "utf8");
}

const COMPANIES: Partial<Answers> = { tenantNoun: "Company", adminShell: "full" };
const FIELD: Partial<Answers> = { includeScheduling: true, includeEstimator: true, includeInvoicing: true, includeEmail: true };
const SELLS: Partial<Answers> = { businessModel: "subscription" };

describe("K1: the links a company sent stay open while its plan is closed", () => {
  it("the page gate asks pageKeptOpenWhilePlanClosed(path) before the plan; the plan gate keeps quote, visit, invoice and booking links", async () => {
    const p = await plan({ ...COMPANIES, ...FIELD, ...SELLS });
    const gate = code(file(p, "src", "components", "PublicCompanyGate.tsx"));
    expect(gate).toContain("const open = await pageOpen(props.slug, props.path);");
    expect(gate).toMatch(/if \(!found \|\| found\.status !== "active"\) return false;\s+if \(pageKeptOpenWhilePlanClosed\(path\)\) return true;\s+return companyOpen\(slug\);/);
    const planGate = code(file(p, "src", "server", "plan-gate.ts"));
    expect(planGate).toContain('const KEPT_OPEN_PAGES = ["/quote/", "/visit/", "/invoice/", "/book/manage/"] as const;');
    expect(planGate).toContain("export function pageKeptOpenWhilePlanClosed(path: string): boolean {");
    // The emitted proof drives it.
    expect(file(p, "src", "server", "__tests__", "company-plans.test.ts")).toContain("pageKeptOpenWhilePlanClosed(path)");
  });

  it("NEGATIVE CONTROL: a project that sells no plans keeps its gate as it was (one answer for every page)", async () => {
    const gate = code(file(await plan({ ...COMPANIES, ...FIELD }), "src", "components", "PublicCompanyGate.tsx"));
    expect(gate).toContain("const open = await companyOpen(props.slug);");
    expect(gate).not.toContain("pageOpen");
  });
});

describe("K2: the plan rows on every deploy", () => {
  it("seed-deploy runs the generated list; a project that sells seeds its plan rows with seedPlanRows, from src/plans.ts only", async () => {
    const p = await plan({ ...COMPANIES, ...SELLS });
    const seedDeploy = code(file(p, "scripts", "seed-deploy.ts"));
    expect(seedDeploy).toContain('import { DEPLOY_SEEDS } from "./deploy-seeds";');
    expect(seedDeploy).toContain("for (const seed of DEPLOY_SEEDS) {");
    const seeds = code(file(p, "scripts", "deploy-seeds.ts"));
    expect(seeds).toContain('import { seedPlanRows } from "@adminigloo/billing/server";');
    expect(seeds).toContain('import { plans } from "../src/plans";');
    expect(seeds).toContain("await seedPlanRows(db, plans);");
    // A deploy job holds a database URL and nothing else.
    expect(seeds).not.toMatch(/@\/env|src\/db/);
  });

  it("NEGATIVE CONTROL: a project that sells nothing has an empty list (and no billing import)", async () => {
    const seeds = code(file(await plan({ ...COMPANIES, businessModel: "none" }), "scripts", "deploy-seeds.ts"));
    expect(seeds).toContain("export const DEPLOY_SEEDS: readonly DeploySeed[] = [];");
    expect(seeds).not.toContain("billing");
  });

  it("db:seed:plans and Publish prices use the same function", () => {
    expect(code(overlay("stripe", "scripts", "seed-plans.ts"))).toContain("await seedPlanRows(db, plans);");
    expect(code(overlay("stripe", "src", "server", "routers", "billing.ts"))).toMatch(/syncPlans:[\s\S]*?await seedPlanRows\(db, plans\);/);
  });
});

describe("K3, K4, the switches: the plan checkout", () => {
  const router = code(overlay("stripe", "src", "server", "routers", "billing.ts"));

  it("carries the trial's end as trial_end, names the company's customer, saves its name and address", () => {
    expect(router).toContain('const trialEnd = standing?.state === "trial" ? checkoutTrialEnd(standing.until) : null;');
    expect(router).toContain("...(trialEnd !== null ? { trial_end: trialEnd } : {}),");
    // 0.48.1: the name AND the billing email (contact email, else the owner's), through one helper.
    expect(router).toContain("...(await billingContactOf(ctx.tenantId, ctx.principal, ownWorkspace)),");
    expect(router).toContain("if (ownWorkspace) return { email: person?.email ?? null, name: null };");
    expect(router).toContain("email: profile?.replyTo ?? person?.email ?? null,");
    expect(router).toContain('customer_update: { name: "auto", address: "auto" },');
  });

  it("promotion codes and Stripe Tax are env switches, off unless set", async () => {
    const env = file(await plan({ ...COMPANIES, ...SELLS }), "src", "env.ts");
    expect(env).toContain('CHECKOUT_PROMOTION_CODES: z.enum(["true", "false"]).default("false")');
    expect(env).toContain('CHECKOUT_AUTOMATIC_TAX: z.enum(["true", "false"]).default("false")');
    expect(router).toContain('...(env.CHECKOUT_PROMOTION_CODES === "true" ? { allow_promotion_codes: true } : {}),');
    expect(router).toContain('...(env.CHECKOUT_AUTOMATIC_TAX === "true" ? { automatic_tax: { enabled: true } } : {}),');
  });
});

describe("the operator's money actions", () => {
  it("staff.billing.manage is in every staff catalog, admin only", async () => {
    const catalog = file(await plan({ ...COMPANIES, ...SELLS }), "src", "permissions", "catalog.ts");
    expect(catalog).toMatch(/"staff\.billing\.manage": \{[\s\S]*?defaultFor: \["admin"\],/);
  });

  it("each money procedure is staff-scoped on its own key; buyLifetime is the owner's", () => {
    const router = code(overlay("stripe", "src", "server", "routers", "billing.ts"));
    for (const name of ["setCompanyPrice", "clearCompanyPrice", "staffPreviewPlanChange", "staffChangePlan", "staffCancel", "staffResume", "testClockStart", "testClockAdvance"]) {
      expect(router, name).toMatch(new RegExp(`${name}: requireStaff\\(MANAGE_PERMISSION\\)\\s+\\.meta\\(\\{ scope: "staff" \\}\\)`));
    }
    expect(router).toMatch(/setTrialEnd: requireStaff\(RESYNC_PERMISSION\)/);
    expect(router).toMatch(/companyBilling: requireStaff\("staff\.tenants\.view"\)/);
    expect(router).toMatch(/buyLifetime: requireTenant\("subscriptions\.manage"\)\s+\.meta\(\{ scope: "tenant" \}\)/);
  });

  it("the company's page mounts its Billing card through the generated panels, where plans are sold to companies", async () => {
    const sells = await plan({ ...COMPANIES, ...SELLS });
    expect(code(file(sells, "src", "components", "admin", "CompanyPanels.tsx"))).toContain("<CompanyBillingCard");
    expect(has(sells, "src", "components", "admin", "CompanyBillingCard.tsx")).toBe(true);
    expect(code(file(sells, "app", "admin", "companies", "[id]", "page.tsx"))).toContain("<CompanyPanels tenantId={id} />");
    // NEGATIVE CONTROL: no plans sold to companies: the panels say nothing, and import no card.
    const free = code(file(await plan({ ...COMPANIES }), "src", "components", "admin", "CompanyPanels.tsx"));
    expect(free).toContain("return null;");
    expect(free).not.toContain("CompanyBillingCard");
  });
});

describe("K5: the banner's words are the project's", () => {
  it("src/plan-banner-words.ts holds them; the banner reads them, and a words prop overrides one", async () => {
    const p = await plan({ ...COMPANIES, ...SELLS });
    expect(file(p, "src", "plan-banner-words.ts")).toContain("export const PLAN_BANNER_WORDS: PlanBannerWords = {");
    const banner = code(file(p, "src", "components", "PlanBannerSlot.tsx"));
    expect(banner).toContain('import { PLAN_BANNER_WORDS, type PlanBannerWords } from "@/plan-banner-words";');
    expect(banner).toContain("const words: PlanBannerWords = { ...PLAN_BANNER_WORDS, ...props.words };");
    expect(has(await plan({ ...COMPANIES }), "src", "plan-banner-words.ts")).toBe(false);
  });
});

describe("tables and the deploy doc", () => {
  it("an upgrade that drops billing knows its two new tables", () => {
    expect(PACKAGE_TABLES["billing"]).toEqual(expect.arrayContaining(["company_prices", "company_billing_terms"]));
  });

  it("DEPLOYMENT.md names the in-app checkout's events; hosted checkout's only as the opt-in", () => {
    const plans = renderDeploymentStripeWebhook({ businessModel: "subscription" });
    for (const event of ["invoice.paid", "payment_intent.succeeded", "payment_intent.payment_failed", "setup_intent.succeeded", "charge.refunded"]) {
      expect(plans, event).toContain(`\`${event}\``);
    }
    expect(plans).toContain("Only a project that opts in to those (`hostedCheckout`");
    expect(plans).not.toMatch(/^- `checkout\.session\.completed`/m);
  });
});

describe("in-app checkout: plans are paid for on this site's own pages (create-app 0.48)", () => {
  it("generates the checkout, return and Update card pages, and the shared Payment Element form", async () => {
    const p = await plan({ ...COMPANIES, ...SELLS });
    for (const path of [
      ["app", "(site)", "account", "billing", "checkout", "page.tsx"],
      ["app", "(site)", "account", "billing", "checkout", "done", "page.tsx"],
      ["app", "(site)", "account", "billing", "card", "page.tsx"],
      ["src", "components", "account", "PlanCheckoutForm.tsx"],
      ["src", "components", "account", "CardUpdateForm.tsx"],
      ["src", "components", "checkout", "StripeProvider.tsx"],
      ["src", "components", "checkout", "PaymentElementForm.tsx"],
      ["src", "server", "billing-options.ts"],
      ["src", "server", "plan-payments.ts"],
    ]) {
      expect(has(p, ...path), path.join("/")).toBe(true);
    }
    const pkg = JSON.parse(file(p, "package.json")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies["@stripe/stripe-js"]).toBeDefined();
    expect(pkg.dependencies["@stripe/react-stripe-js"]).toBeDefined();
    // The checkout page says the trial's first charge, and its form confirms a SetupIntent during it.
    expect(file(p, "app", "(site)", "account", "billing", "checkout", "page.tsx")).toContain('label="First charge on"');
    expect(code(file(p, "src", "components", "checkout", "PaymentElementForm.tsx"))).toContain("stripe.confirmSetup(");
  });

  it("the shop and plans share one Payment Element form: no copy in the shop overlay", async () => {
    const shop = await plan({ businessModel: "both", adminShell: "full" });
    expect(code(file(shop, "src", "components", "checkout", "CheckoutForm.tsx"))).toContain('from "./PaymentElementForm"');
    expect(code(file(shop, "src", "components", "checkout", "CheckoutForm.tsx"))).not.toMatch(/<PaymentElement[\s/>]/);
    expect(() => overlay("shop", "src", "components", "checkout", "StripeProvider.tsx")).toThrow();
  });

  it("hosted checkout and the portal are off by default; the chooser links to our own checkout; no portal button", async () => {
    const p = await plan({ ...COMPANIES, ...SELLS });
    const options = code(file(p, "src", "server", "billing-options.ts"));
    expect(options).toContain("hostedCheckout: false,");
    expect(options).toContain("customerPortal: false,");
    const page = code(file(p, "app", "(site)", "account", "billing", "page.tsx"));
    expect(page).toContain("inAppCheckout={!billingOptions.hostedCheckout}");
    expect(page).toContain("(stripe && !billingOptions.customerPortal) ? null");
    expect(page).toContain('href="/account/billing/card"');
    expect(code(file(p, "src", "components", "account", "PlanChooser.tsx"))).toContain("/account/billing/checkout?");
    const billing = code(file(p, "src", "server", "routers", "billing.ts"));
    expect(billing).toMatch(/startPlanCheckout: requireTenant\("subscriptions\.manage"\)\s+\.meta\(\{ scope: "tenant" \}\)/);
    expect(billing).toMatch(/finishCheckout: requireTenant\("subscriptions\.manage"\)\s+\.meta\(\{ scope: "tenant" \}\)/);
    expect(billing).toContain("if (!billingOptions.hostedCheckout) throw hostedOffRefusal();");
    expect(code(file(p, "src", "server", "routers", "account.ts"))).toContain("if (!billingOptions.customerPortal) {");
  });

  it("the webhook registers checkout.session.* only for opted-in hosted checkout, and matches a refund to the stored payment", async () => {
    const route = code(file(await plan({ ...COMPANIES, ...SELLS }), "app", "api", "webhooks", "stripe", "route.ts"));
    expect(route).toContain("for (const type of billingOptions.hostedCheckout ? HOSTED_CHECKOUT_EVENT_TYPES : [])");
    expect(route).toContain('registry.on("setup_intent.succeeded"');
    expect(route).toContain('registry.on("payment_intent.payment_failed"');
    expect(route).toContain("PLATFORM_WEBHOOK_EVENT_TYPES");
    expect(code(overlay("stripe", "src", "server", "subscription.ts"))).toContain("if (held.stripePaymentIntentId !== input.paymentIntentId) return { ended: false, why: \"different_payment\" };");
  });
});
