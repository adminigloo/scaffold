/**
 * SELLING A PLAN TO EACH COMPANY, THE GENERATED HALF (create-app 0.48,
 * billing 0.7, stripe 0.8). Three files whose content depends on the answers,
 * each in every project that needs it, so no emitted file asks whether
 * billing was installed (the generator's rule 1):
 *
 *   scripts/deploy-seeds.ts              what every deploy writes after the
 *                                        roles: the plan rows from src/plans.ts
 *                                        in a project that sells (K2), nothing
 *                                        elsewhere.
 *   src/components/admin/CompanyPanels.tsx  what one company's operator page
 *                                        shows below its people and history:
 *                                        its Billing card in a project that
 *                                        sells plans to companies, nothing
 *                                        elsewhere.
 *   src/plan-banner-words.ts             the plan banner's sentences, in a
 *                                        file of the project's own to reword
 *                                        (K5).
 */
import { tenantLabel, type Answers } from "./answers.js";
import { plansEnforced } from "./plans-emit.js";

/** Does this project keep a `plans` table (and so a record to seed it from)? */
export function seedsPlanRows(answers: Answers): boolean {
  return answers.businessModel !== "none";
}

// ---------------------------------------------------------------------------
// scripts/deploy-seeds.ts (K2)
// ---------------------------------------------------------------------------

export function renderDeploySeeds(answers: Answers): string {
  const scope = answers.scope;
  const sells = seedsPlanRows(answers);
  return `${sells ? `import { seedPlanRows } from "${scope}/billing/server";
` : ""}import type { PgDatabase } from "drizzle-orm/pg-core";${sells ? `
import { plans } from "../src/plans";` : ""}

/**
 * WHAT EVERY DEPLOY WRITES after its migrations and the roles
 * (scripts/seed-deploy.ts runs each, in order, on the deploy job's direct
 * database connection). GENERATED: ${sells ? `this project sells plans, so the
 * plan rows src/plans.ts projects are written on every deploy (create-app
 * 0.48, K2) — a price changed in src/plans.ts reaches the \`plans\` table in the
 * same release, with no .env.local and no laptop. Then "Publish prices" on the
 * staff billing page puts it at Stripe.
 *
 * Upserts on the plan key, never deletes (subscriptions point at the rows),
 * never touches the cached Stripe ids. Rows src/plans.ts no longer has are
 * listed in the deploy log and left alone.` : `this project sells nothing, so there
 * is nothing beyond the roles to write.`}
 *
 * Nothing here may import \`@/env\` or \`src/db\`: a deploy job holds a database
 * URL and nothing else.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DeployDb = PgDatabase<any, any, any>;

export interface DeploySeed {
  /** Shown in the deploy log. */
  readonly name: string;
  run(db: DeployDb, log: (line: string) => void): Promise<void>;
}

export const DEPLOY_SEEDS: readonly DeploySeed[] = [${sells ? `
  {
    name: "plans",
    async run(db, log) {
      const result = await seedPlanRows(db, plans);
      log(\`\${result.upsert.length} plan row\${result.upsert.length === 1 ? "" : "s"} from src/plans.ts\`);
      for (const orphan of result.orphaned) log(\`not in src/plans.ts any more, left alone: \${orphan.key}\`);
    },
  },
` : ""}];
`;
}

// ---------------------------------------------------------------------------
// src/components/admin/CompanyPanels.tsx
// ---------------------------------------------------------------------------

export function renderCompanyPanels(answers: Answers): string {
  const enforced = plansEnforced(answers);
  const noun = tenantLabel(answers).toLowerCase();
  if (!enforced) {
    return `import type { ReactNode } from "react";

/**
 * What one ${noun}'s page in the operator console shows below its people and
 * history. GENERATED: nothing here — this project doesn't sell ${noun}s a
 * plan. (In one that does, its Billing card.)
 */
export async function CompanyPanels(_props: { readonly tenantId: string }): Promise<ReactNode> {
  return null;
}
`;
  }
  return `import type { ReactNode } from "react";
import { CompanyBillingCard } from "@/components/admin/CompanyBillingCard";
import { currentPrincipal } from "@/server/auth";
import { loadStaffPermissions } from "@/server/permissions";

/**
 * What one ${noun}'s page in the operator console shows below its people and
 * history (create-app 0.48). GENERATED: this project sells ${noun}s a plan, so
 * its Billing card — where it stands, what it pays, its invoices and what
 * happened, and the buttons: free months and the trial's end
 * (staff.billing.resync), a price of its own, switching, cancelling and
 * resuming (staff.billing.manage). Each button is checked again on the server.
 */
export async function CompanyPanels(props: { readonly tenantId: string }): Promise<ReactNode> {
  const principal = await currentPrincipal();
  const can = principal ? await loadStaffPermissions({ principal }) : null;
  if (!can?.can("staff.tenants.view")) return null;
  return (
    <CompanyBillingCard
      tenantId={props.tenantId}
      canComp={can.can("staff.billing.resync")}
      canManage={can.can("staff.billing.manage")}
    />
  );
}
`;
}

// ---------------------------------------------------------------------------
// src/plan-banner-words.ts (K5)
// ---------------------------------------------------------------------------

export function renderPlanBannerWords(answers: Answers): string {
  const scope = answers.scope;
  const noun = tenantLabel(answers).toLowerCase();
  return `import type { PlanStanding } from "${scope}/billing";

/**
 * THE PLAN BANNER'S WORDS (create-app 0.48, K5): the line above every page
 * that tells a ${noun} where it stands — yours to reword. Edit the sentences
 * here and \`PlanBannerSlot\` says them; an upgrade leaves a file you've edited
 * alone. Return null from one to say nothing in that state.
 *
 *   date   "January 23"     days  how many days are left (trial)
 *   name   the ${noun}'s name
 */
export interface PlanBannerWords {
  /** On the free trial. */
  readonly trial: (input: { readonly name: string; readonly days: number; readonly date: string }) => string | null;
  /** A payment failed; still open until \`date\` while the card is retried. */
  readonly grace: (input: { readonly name: string; readonly date: string | null }) => string | null;
  /** Cancelled, in its last two weeks. */
  readonly ending: (input: { readonly name: string; readonly date: string }) => string | null;
  /** Its plan ended. */
  readonly ended: (input: { readonly name: string }) => string | null;
  /** Its free trial ended with no plan. */
  readonly none: (input: { readonly name: string }) => string | null;
  /** The link for someone who can choose a plan, by state. */
  readonly link: (state: PlanStanding["state"]) => string;
  /** For someone who can't, when the ${noun} is closed. */
  readonly askOwner: (input: { readonly name: string }) => string;
}

export const PLAN_BANNER_WORDS: PlanBannerWords = {
  trial: ({ name, days }) => \`Free trial: \${days === 1 ? "1 day" : \`\${days} days\`} left for \${name}.\`,
  grace: ({ name, date }) =>
    date
      ? \`The last payment for \${name} didn't go through. Update the card by \${date} to keep everything running.\`
      : \`The last payment for \${name} didn't go through. Update the card to keep everything running.\`,
  ending: ({ name, date }) => \`\${name}'s plan ends on \${date}.\`,
  ended: ({ name }) => \`\${name}'s plan has ended. You can still see everything, but new work is paused until there's a plan again.\`,
  none: ({ name }) => \`\${name}'s free trial has ended. You can still see everything, but new work is paused until there's a plan.\`,
  link: (state) => (state === "ended" || state === "none" ? "Choose a plan" : state === "grace" ? "Update your card" : "See plans"),
  askOwner: () => "Ask the owner to choose a plan.",
};
`;
}
