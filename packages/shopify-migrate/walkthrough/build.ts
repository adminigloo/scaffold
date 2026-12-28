import {
  allowListFor,
  buildDeferredCsv,
  buildEscalationPrompt,
  checkAgainstAllowList,
  checkTable,
  contentHash,
  describeProposal,
  escalationCandidates,
  escalationSamples,
  isAdvisory,
  mapColumns,
  parseCsv,
  parseProposal,
  readModelJson,
  verifyFix,
  type AcceptedFix,
  type AllowList,
  type CheckResult,
  type CheckRow,
  type CheckedRow,
  type IntakeTarget,
  type IssueDraft,
  type ParsedTable,
  type Proposal,
} from "@adminigloo/intake/pure";
import type { IntakeAiProvider } from "@adminigloo/intake";
import { detectPlatform } from "../src/detect.js";
import { CATALOG_FIELDS, splitList } from "../src/model.js";
import { buildPlanLine, buildPlanProductsJsonl, buildPlanSetup, type CategoryMapEntry } from "../src/output/product-set-plan.js";
import { productsFromRows, type CatalogRow } from "../src/output/products.js";
import { applySaleRule } from "../src/output/sale-rule.js";
import { buildShopifyCsv, SHOPIFY_CSV_HEADINGS, type MetafieldColumn } from "../src/output/shopify-csv.js";
import { bigcommerceReader } from "../src/readers/bigcommerce.js";
import { magento2Reader } from "../src/readers/magento2.js";
import type { CanonicalTable, ReaderResult, SourcePlatform, SourceReader } from "../src/readers/types.js";
import { woocommerceReader } from "../src/readers/woocommerce.js";
import { catalogTarget, categoryMapTarget } from "../src/target.js";
import { STORE } from "./catalog.js";
import { exportSettings, FIXTURE_FILES, type Cause } from "./generate.js";
import { DEMO_TAXONOMY } from "./taxonomy.js";

/**
 * THE WALKTHROUGH BUILDER (spec 10.6 and 11): one sample export, run for real
 * through its reader, the intake checks and the two Shopify targets, written
 * out as the walkthrough JSON the /shopify page renders.
 *
 * The AI step is the engine's own, piece for piece: `escalationCandidates`
 * picks the groups, `escalationSamples` and `buildEscalationPrompt` make the
 * prompt, and every reply goes through `readModelJson`, `parseProposal`,
 * `checkAgainstAllowList` and `verifyFix`, in the order `escalateClaimed`
 * runs them (intake's pure.test.ts holds these pieces to the engine's output
 * byte for byte). Only the provider differs: a RECORDED provider. On the
 * first pass it writes down every question and answers none; a Claude Code
 * agent then answers each one, acting as the engine's AI, in the engine's
 * required JSON; on the second pass the provider replays those answers and
 * the engine's own checks judge each one exactly as they would a live reply.
 *
 * No model is called from here, ever.
 */

export type Platform = SourcePlatform;

export const AS_OF = "2026-11-18";

// ---------------------------------------------------------------------------
// The recorded provider.

/** One question the engine would send, as the first pass writes it down. */
export interface AiRequest {
  readonly breakId: string;
  readonly target: string;
  readonly signature: string;
  readonly promptHash: string;
  readonly system: string;
  readonly user: string;
}

/** One answer, written by the answering agent, replayed on the second pass. */
export interface AiAnswer {
  readonly signature: string;
  readonly promptHash: string;
  /** The reply, verbatim: what a provider's `complete` would return as text. */
  readonly reply: string;
  /** A reviewer's note, only where an answer is wrong or debatable (decision D2). */
  readonly reviewerNote?: string | null;
}

export interface AiAnswersFile {
  readonly platform: Platform;
  readonly answeredBy: string;
  readonly recordedAt: string;
  readonly answers: readonly AiAnswer[];
}

/** Thrown by the recorded provider on the first pass: the question is written down, not answered. */
export class NotAnsweredYet extends Error {
  constructor(readonly promptHash: string) {
    super(`No recorded answer for prompt ${promptHash.slice(0, 12)}; answer it in ai-answers and build again.`);
  }
}

export async function promptHash(prompt: { readonly system: string; readonly user: string }): Promise<string> {
  return contentHash(`${prompt.system}\n\u0000\n${prompt.user}`);
}

/**
 * The engine's provider seam, backed by recorded answers. `complete` returns
 * the answer recorded for this exact prompt (matched by its hash), or throws
 * `NotAnsweredYet` and remembers the prompt. Usage is zero: nothing is sent.
 */
export class RecordedProvider implements IntakeAiProvider {
  readonly model = "recorded";
  readonly asked: { system: string; user: string; promptHash: string }[] = [];
  private readonly byHash: Map<string, string>;

  constructor(answers: readonly AiAnswer[] | null) {
    this.byHash = new Map((answers ?? []).map((a) => [a.promptHash, a.reply] as const));
  }

  async complete(prompt: { readonly system: string; readonly user: string }): Promise<{ text: string; usage: { inputTokens: number; outputTokens: number } }> {
    const hash = await promptHash(prompt);
    this.asked.push({ system: prompt.system, user: prompt.user, promptHash: hash });
    const text = this.byHash.get(hash);
    if (text === undefined) throw new NotAnsweredYet(hash);
    return { text, usage: { inputTokens: 0, outputTokens: 0 } };
  }
}

// ---------------------------------------------------------------------------
// The platforms and their planted breaks.

interface IssueView {
  readonly target: "catalog" | "map";
  readonly issue: IssueDraft;
}

interface Plant {
  readonly id: string;
  readonly cause: Cause;
  readonly title?: string;
  readonly match: (v: IssueView) => boolean;
}

interface Tried {
  readonly id: string;
  readonly label: string;
  readonly lesson: string;
  /** The group it is tried on, and the pick. */
  readonly pick: (catalogIssues: readonly IssueDraft[]) => { issue: IssueDraft; proposal: Proposal } | null;
}

interface PlatformConfig {
  readonly platform: Platform;
  readonly label: string;
  readonly reader: SourceReader;
  readonly why: Readonly<Record<string, string>>;
  readonly plants: readonly Plant[];
  readonly noteCause: Readonly<Record<string, Cause>>;
  readonly tried: readonly Tried[];
}

const inv = (key: string) => (v: IssueView) => v.target === "catalog" && v.issue.context.invariantKey === key;
const enumRaw = (raw: string) => (v: IssueView) => v.issue.kind === "unknown_enum" && v.issue.rawValue === raw;
const column = (name: string) => (v: IssueView) => v.issue.kind === "unknown_column" && v.issue.column === name;
/** A category path: its map row's question, and every product C26 holds for it. */
const path = (leaf: string, full: string) => (v: IssueView) =>
  (v.target === "map" && v.issue.rawValue === leaf) || (v.target === "catalog" && v.issue.context.invariantKey === "c26_categories_settled" && v.issue.message.includes(`"${full}"`));
const missing = (field: string) => (v: IssueView) => v.issue.kind === "missing_required" && v.issue.field === field;

const PLATFORMS: Readonly<Record<Platform, PlatformConfig>> = {
  magento2: {
    platform: "magento2",
    label: "Magento 2 (Adobe Commerce)",
    reader: magento2Reader,
    why: {
      weight_unit: "Magento stores weight as a plain number; the unit is a store setting the file doesn't carry.",
      media_base_url: "Image paths in the export are relative to the store's media folder.",
      as_of: "Sale windows are judged on the day of the export.",
    },
    noteCause: { store_view: "platform format", set_aside_type: "platform format", missing_variants: "export settings", orphan_hidden: "store history", mojibake_repaired: "store history", markup_removed: "platform format" },
    plants: [
      { id: "MB1", cause: "export settings", title: "Variants listed by their product aren't in this file", match: missing("price") },
      { id: "MB1-weight", cause: "export settings", title: "The missing variants have no weight either", match: inv("c16b_weight_present") },
      { id: "MB2", cause: "platform format", title: "Two products use the URL handle logo-cap", match: inv("c4_handle_unique") },
      { id: "MB3", cause: "store habit", title: "Two packs vary by four things", match: inv("c7_at_most_3_options") },
      { id: "MB4", cause: "spreadsheet", title: "Prices with fractions of a cent", match: (v) => v.issue.kind === "invalid_type" && v.issue.field === "price" },
      { id: "MW1", cause: "store history", title: "Hidden products that belong to no product", match: inv("c33_orphan_hidden_single") },
      { id: "MT3", cause: "platform format", title: "Page Builder markup removed from descriptions", match: inv("c24_content_removed") },
      { id: "MA1", cause: "store habit", title: "'Shirt Colour' isn't one of Shopify's option names", match: enumRaw("Shirt Colour") },
      { id: "MA2", cause: "store habit", title: "'Torso' isn't one of Shopify's option names", match: enumRaw("Torso") },
      { id: "MA3", cause: "store habit", title: "'Camp / Sleeping Bag' is a close spelling of a Shopify category", match: path("Sleeping Bag", "Camp / Sleeping Bag") },
      { id: "MA4", cause: "store habit", title: "'Canyon / Harnesses' has no matching Shopify category", match: path("Harnesses", "Canyon / Harnesses") },
      { id: "MA5", cause: "store habit", title: "Keep the column temp_rating?", match: column("temp_rating") },
    ],
    tried: [
      {
        id: "MP1",
        label: "Read 'Torso' as Size",
        lesson: "A pick can look reasonable and still break the product. Code tries it on every row first.",
        pick: (issues) => {
          const issue = issues.find((i) => i.kind === "unknown_enum" && i.rawValue === "Torso");
          return issue ? { issue, proposal: { kind: "map_value", field: issue.field!, raw: "Torso", value: "Size" } } : null;
        },
      },
    ],
  },
  woocommerce: {
    platform: "woocommerce",
    label: "WooCommerce",
    reader: woocommerceReader,
    why: {
      vendor: "WooCommerce has no vendor field, so every product gets the store's name.",
      source_site_url: "Kept for redirects from the old product pages (later).",
      as_of: "Sale windows are judged on the day of the export.",
    },
    noteCause: { handles_from_names: "platform format", missing_parent: "store history", any_expanded: "platform format", backorder_notify: "platform format", seo_placeholders: "platform format", set_aside: "platform format" },
    plants: [
      { id: "WB1", cause: "platform format", title: "Two products named Trail Runner Sock get the same URL handle", match: inv("c4_handle_unique") },
      { id: "WB2", cause: "spreadsheet", title: "Barcodes a spreadsheet turned into E-notation", match: inv("c15a_barcode_digits") },
      { id: "WB3", cause: "store habit", title: "Price is missing", match: missing("price") },
      { id: "WB4", cause: "store history", title: "Variations whose product isn't in this file", match: (v) => missing("title")(v) || missing("handle")(v) },
      { id: "WB5", cause: "platform format", title: "Two of the gaiter's variants are the same", match: inv("c10_variants_differ") },
      { id: "WW1", cause: "platform format", title: "Variations that meant \"any color\"", match: inv("c31_any_expanded") },
      { id: "WT3", cause: "store habit", title: "Page-builder shortcodes removed from descriptions", match: inv("c24_content_removed") },
      { id: "WA1", cause: "spreadsheet", title: "Sale end dates a spreadsheet rewrote", match: (v) => v.issue.kind === "invalid_type" && v.issue.field === "sale_ends" },
      { id: "WA2", cause: "store habit", title: "'Sock height' isn't one of Shopify's option names", match: enumRaw("Sock height") },
      { id: "WA3", cause: "store habit", title: "'Camping / Sleeping pad' is a close spelling of a Shopify category", match: path("Sleeping pad", "Camping / Sleeping pad") },
      { id: "WA4", cause: "store habit", title: "'Trail / Hydration' is a close spelling of a Shopify category", match: path("Hydration", "Trail / Hydration") },
      { id: "WA5", cause: "store habit", title: "Keep the column Meta: _sego_fit_notes?", match: column("Meta: _sego_fit_notes") },
    ],
    tried: [
      {
        id: "WP1",
        label: "Read the sale end dates as DD/MM/YYYY",
        lesson: "A date format either reads every row or it doesn't. Code tries it on all of them.",
        pick: (issues) => {
          const issue = issues.find((i) => i.kind === "invalid_type" && i.field === "sale_ends");
          return issue ? { issue, proposal: { kind: "transform", field: "sale_ends", transform: "parse_date", params: { format: "DD/MM/YYYY" } } } : null;
        },
      },
    ],
  },
  bigcommerce: {
    platform: "bigcommerce",
    label: "BigCommerce",
    reader: bigcommerceReader,
    why: {
      weight_unit: "BigCommerce stores weight as a plain number; the unit is a store setting the file doesn't carry.",
      category_names: "The export lists category ids only; the names come from the control panel's category list.",
      brand_names: "The export lists brand ids only; the names come from the brand list.",
      retail_as_compare_at: "Retail Price is the maker's list price; this store shows it as the compare-at price.",
      as_of: "Sale prices are judged on the day of the export.",
    },
    noteCause: { store_images: "platform format", video: "platform format", product_sku_unused: "platform format" },
    plants: [
      { id: "BB1", cause: "platform format", title: "A pant that varies by four things", match: inv("c7_at_most_3_options") },
      { id: "BW1", cause: "store habit", title: "Retail Price at or below the price", match: inv("c13_compare_at_above_price") },
      { id: "BW2", cause: "store habit", title: "Hidden \"coming soon\" products at $0.00", match: inv("c12b_price_zero") },
      { id: "BW3", cause: "store habit", title: "Barcodes whose check digit doesn't add up", match: inv("c15b_barcode_check_digit") },
      { id: "BT3", cause: "platform format", title: "Editor styles removed from descriptions", match: inv("c24_content_removed") },
      { id: "BA1", cause: "store habit", title: "'Climb / Canyoneering' has no matching Shopify category", match: path("Canyoneering", "Shop All / Climb / Canyoneering") },
      { id: "BA2", cause: "store habit", title: "'Camp / Camp Stove' is a close spelling of a Shopify category", match: path("Camp Stove", "Shop All / Camp / Camp Stove") },
      { id: "BA3", cause: "store habit", title: "Keep the custom field Fill Power?", match: column("Fill Power") },
      { id: "BA4", cause: "store habit", title: "Keep the custom field Feature?", match: column("Feature") },
      { id: "BA5", cause: "platform format", title: "Keep the column Product Condition?", match: column("Product Condition") },
      { id: "BA6", cause: "platform format", title: "Keep the color swatches?", match: column("Color swatch") },
    ],
    tried: [
      {
        id: "BP1",
        label: "Read Fill Power as the compare-at price",
        lesson: "Code can't catch everything: 800 reads as $800.00. Only a person can tell it's fill power, which is why every mapping needs your OK.",
        pick: (issues) => {
          const issue = issues.find((i) => i.kind === "unknown_column" && i.column === "Fill Power");
          return issue ? { issue, proposal: { kind: "remap_column", column: "Fill Power", field: "compare_at_price" } } : null;
        },
      },
    ],
  },
};

export const PLATFORM_KEYS: readonly Platform[] = ["magento2", "woocommerce", "bigcommerce"];

// ---------------------------------------------------------------------------
// Running the engine's pieces.

const CTX = (key: string) => ({ tenantId: "sego-ridge-demo", targetKey: key, uploadId: null });

function rowsOf(table: Pick<CanonicalTable, "headers" | "rows" | "lines">): CheckRow[] {
  return table.rows.map((cells, rowIndex) => ({ rowIndex, line: table.lines[rowIndex]!, raw: Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? ""])) }));
}

/** The engine's ready-made fix for a close spelling (`codeProposalFor` in engine.ts), as a plain proposal. */
function codeSuggestion(issue: IssueDraft): Proposal | null {
  const s = issue.context.suggestion;
  if (!s) return null;
  if (issue.kind === "unmapped_column" && issue.column) return { kind: "remap_column", column: issue.column, field: s.id };
  if ((issue.kind === "unknown_enum" || issue.kind === "unknown_ref") && issue.field && issue.rawValue !== null) {
    return issue.kind === "unknown_ref" ? { kind: "map_value", field: issue.field, raw: issue.rawValue, refId: s.id } : { kind: "map_value", field: issue.field, raw: issue.rawValue, value: s.id };
  }
  return null;
}

type Outcome = "applyable" | "advisory" | "cannot_fix" | "downgraded" | "rejected" | "unparseable";

interface Asked {
  readonly target: "catalog" | "map";
  readonly issue: IssueDraft;
  readonly allow: AllowList;
  readonly prompt: { system: string; user: string };
  readonly promptHash: string;
  readonly reply: string | null;
  readonly outcome: Outcome | null;
  readonly proposal: Proposal | null;
  readonly reason: string | null;
}

interface Side {
  readonly key: "catalog" | "map";
  readonly target: IntakeTarget;
  readonly headers: readonly string[];
  readonly rows: CheckRow[];
}

/** One target's escalation, as `escalateClaimed` runs it, with the recorded provider. */
async function escalate(side: Side, before: CheckResult, provider: RecordedProvider): Promise<Asked[]> {
  const mapped = new Set(mapColumns(side.target, side.headers).flatMap((c) => (c.field ? [c.field] : [])));
  const candidates = escalationCandidates(side.target, before.issues.map((i) => ({ ...i, hasProposal: codeSuggestion(i) !== null })), mapped);
  const check = { target: side.target, headers: side.headers, rows: side.rows, ctx: CTX(side.target.key) };
  const out: Asked[] = [];
  for (const { issue, allow } of candidates) {
    const prompt = buildEscalationPrompt(side.target, issue, allow, escalationSamples(issue, side.rows, 3, side.headers));
    const hash = await promptHash(prompt);
    let reply: string | null = null;
    try {
      reply = (await provider.complete(prompt)).text;
    } catch (error) {
      if (!(error instanceof NotAnsweredYet)) throw error;
    }
    let outcome: Outcome | null = null;
    let proposal: Proposal | null = null;
    let reason: string | null = null;
    if (reply !== null) {
      const parsed = parseProposal(readModelJson(reply));
      if (!parsed) {
        outcome = "unparseable";
        reason = "The answer couldn't be read, so it wasn't used.";
      } else {
        const allowed = checkAgainstAllowList(parsed, allow, side.target);
        if (!allowed.ok) {
          outcome = "rejected";
          proposal = parsed;
          reason = allowed.reason;
        } else if (allowed.proposal.kind === "cannot_fix") {
          outcome = "cannot_fix";
          proposal = allowed.proposal;
        } else if (isAdvisory(allowed.proposal)) {
          outcome = "advisory";
          proposal = allowed.proposal;
        } else {
          proposal = allowed.proposal;
          const verdict = await verifyFix({ check, fixes: [], issue, proposal, source: "ai", before });
          outcome = verdict.ok ? "applyable" : "downgraded";
          reason = verdict.ok ? null : verdict.reason;
        }
      }
    }
    out.push({ target: side.key, issue, allow, prompt, promptHash: hash, reply, outcome, proposal, reason });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The walkthrough JSON (spec 11.2).

type Words = "Same name" | "Remembered" | "Close spelling" | "AI suggestion, checked" | "Your call (advice only)" | "You chose this" | "No match" | "Not needed in Shopify";

export interface BuildInput {
  readonly platform: Platform;
  readonly fixtureText: string;
  /** Null on the first pass (questions only). */
  readonly answers: AiAnswersFile | null;
  readonly versions: { readonly intake: string; readonly shopifyMigrate: string };
}

export interface BuildOutput {
  readonly requests: AiRequest[];
  /** Null on the first pass, or while any question has no answer. */
  readonly walkthrough: Record<string, unknown> | null;
  /** Files the page offers, by name. */
  readonly downloads: Readonly<Record<string, string>>;
}

/**
 * The page's words for who answered. The site names no model or provider:
 * where the answers came from (a Claude Code agent, at no API cost) is kept in
 * ai-answers/<platform>.json and the README, not on the page.
 */
const ANSWER_NOTE = "Written once from this exact prompt, acting as the engine's AI, and recorded. No AI is called while you view this page.";

const FIELD_LABEL = new Map(CATALOG_FIELDS.map((f) => [f.key, f.label] as const));
const label = (key: string | null) => (key ? (FIELD_LABEL.get(key) ?? key) : "");
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export async function buildWalkthrough(input: BuildInput): Promise<BuildOutput> {
  const config = PLATFORMS[input.platform];
  const settings = exportSettings()[input.platform];
  const table: ParsedTable = parseCsv(input.fixtureText);
  const result: ReaderResult = config.reader.read(table, settings);

  // The category map first: what it settles is what C26 lets through.
  const mapTarget = categoryMapTarget({ taxonomy: DEMO_TAXONOMY, commit: async () => undefined });
  const mapSide: Side = { key: "map", target: mapTarget, headers: result.categoryMap.headers, rows: rowsOf(result.categoryMap) };
  const mapCheck = (fixes: readonly AcceptedFix[]) => checkTable({ target: mapTarget, headers: mapSide.headers, rows: mapSide.rows, ctx: CTX(mapTarget.key), fixes });
  const settledBy = (check: CheckResult) => new Set(check.rows.filter((r) => !r.blocked).map((r) => String(r.values["source_path"])));

  const catalogFor = (settled: ReadonlySet<string>) => catalogTarget({ commit: async () => undefined, categorySettled: (p) => settled.has(p) });
  const catalogRows = rowsOf(result.catalog);
  const catalogCheck = (target: IntakeTarget, fixes: readonly AcceptedFix[]) => checkTable({ target, headers: result.catalog.headers, rows: catalogRows, ctx: CTX(target.key), fixes });

  // AS UPLOADED: nothing accepted yet.
  const mapBefore = await mapCheck([]);
  const settledNow = settledBy(mapBefore);
  const catalogNow = catalogFor(settledNow);
  const before = await catalogCheck(catalogNow, []);
  const catalogSide: Side = { key: "catalog", target: catalogNow, headers: result.catalog.headers, rows: catalogRows };

  // Every issue gets its planted break, or the build stops: an unplanned break is a fixture bug.
  const plantOf = (v: IssueView): Plant => {
    const hit = config.plants.find((p) => p.match(v));
    if (!hit) throw new Error(`${input.platform}: an unplanned ${v.issue.kind} (${v.issue.context.invariantKey ?? v.issue.field ?? v.issue.column}) on ${v.target}: ${v.issue.message}`);
    return hit;
  };
  for (const issue of before.issues) plantOf({ target: "catalog", issue });
  for (const issue of mapBefore.issues) plantOf({ target: "map", issue });

  // THE AI STEP: the engine's selection and prompts, with the recorded provider.
  const provider = new RecordedProvider(input.answers?.answers ?? null);
  const asked = [...(await escalate(mapSide, mapBefore, provider)), ...(await escalate(catalogSide, before, provider))];
  const requests: AiRequest[] = asked.map((a) => ({
    breakId: plantOf({ target: a.target, issue: a.issue }).id,
    target: a.target === "map" ? mapTarget.key : catalogNow.key,
    signature: a.issue.signature,
    promptHash: a.promptHash,
    system: a.prompt.system,
    user: a.prompt.user,
  }));
  const fixtureHash = await contentHash(input.fixtureText);
  if (!input.answers || asked.some((a) => a.reply === null)) return { requests, walkthrough: null, downloads: {} };

  // AFTER YOUR OK: every close spelling and every checked AI suggestion accepted (each re-checked first, as a person's accept is).
  const accept = async (side: Side, beforeCheck: CheckResult, issues: readonly IssueDraft[]): Promise<AcceptedFix[]> => {
    const fixes: AcceptedFix[] = [];
    const check = { target: side.target, headers: side.headers, rows: side.rows, ctx: CTX(side.target.key) };
    for (const issue of issues) {
      const code = codeSuggestion(issue);
      const ai = asked.find((a) => a.target === side.key && a.issue.signature === issue.signature && a.outcome === "applyable");
      const proposal = ai?.proposal ?? code;
      if (!proposal) continue;
      const verdict = await verifyFix({ check, fixes, issue, proposal, source: ai ? "ai" : "human", before: beforeCheck });
      if (verdict.ok) fixes.push(verdict.fix);
    }
    return fixes;
  };
  const mapFixes = await accept(mapSide, mapBefore, mapBefore.issues);
  const mapAfter = await mapCheck(mapFixes);
  const settledAfter = settledBy(mapAfter);
  const catalogLater = catalogFor(settledAfter);
  const laterBefore = await catalogCheck(catalogLater, []);
  const catalogFixes = await accept({ ...catalogSide, target: catalogLater }, laterBefore, laterBefore.issues);
  const after = await catalogCheck(catalogLater, catalogFixes);

  // The tried-on-purpose picks, re-checked like a person's.
  const tried = [];
  for (const t of config.tried) {
    const pick = t.pick(before.issues);
    if (!pick) throw new Error(`${input.platform}: ${t.id} has no group to try its pick on`);
    const verdict = await verifyFix({ check: { target: catalogNow, headers: result.catalog.headers, rows: catalogRows, ctx: CTX(catalogNow.key) }, fixes: [], issue: pick.issue, proposal: pick.proposal, source: "human", before });
    tried.push({
      id: t.id,
      label: t.label,
      proposal: pick.proposal,
      inPlainWords: describeProposal(pick.proposal, catalogNow),
      verdict: verdict.ok ? { outcome: "applyable", stamp: "Code found nothing wrong", checkedRows: catalogRows.length } : { outcome: "refused", stamp: "Code said no", reason: verdict.reason },
      lesson: t.lesson,
    });
  }

  // ----- stage data -----
  const productOf = (r: CheckedRow) => String(r.values["product_key"] ?? catalogRows[r.rowIndex]!.raw["product_key"] ?? "");
  const productsIn = (rows: readonly CheckedRow[]) => new Set(rows.map(productOf));
  const allProducts = productsIn(before.rows);
  const blockedProducts = (check: CheckResult) => productsIn(check.rows.filter((r) => r.blocked));
  const readyRows = (check: CheckResult) => {
    const blocked = blockedProducts(check);
    return check.rows.filter((r) => !blocked.has(productOf(r)));
  };
  const readyNow = readyRows(before);
  const readyLater = readyRows(after);
  const readyNowProducts = productsIn(readyNow);
  const laterOnly = readyLater.filter((r) => !readyNowProducts.has(productOf(r)));
  const waitingRows = after.rows.filter((r) => !productsIn(readyLater).has(productOf(r)));

  // Break cards: issue groups rolled up by their planted break.
  const cardsOf = (check: CheckResult, mapIssues: readonly IssueDraft[], side: Side) => {
    const groups = new Map<string, { plant: Plant; severity: "blocking" | "warning"; issues: IssueDraft[] }>();
    for (const issue of check.issues) {
      if (issue.scope === "column") continue;
      const plant = plantOf({ target: "catalog", issue });
      const severity = issue.severity === "warning" ? "warning" : "blocking";
      const key = `${plant.id}|${severity}`;
      const g = groups.get(key) ?? { plant, severity, issues: [] };
      g.issues.push(issue);
      groups.set(key, g);
    }
    const mapped = new Set(mapColumns(side.target, side.headers).flatMap((c) => (c.field ? [c.field] : [])));
    return [...groups.values()].map(({ plant, severity, issues }) => {
      const rowIndexes = [...new Set(issues.flatMap((i) => i.rowIndexes))].sort((a, b) => a - b);
      const rows = rowIndexes.map((i) => check.rows[i]!);
      const products = productsIn(rows);
      const first = issues[0]!;
      const isMapping = first.context.invariantKey === "c26_categories_settled" || mapIssues.some((m) => plantOf({ target: "map", issue: m }).id === plant.id);
      const aiCan = issues.some((i) => allowListFor(side.target, i, mapped) !== null);
      const held = check.rows.filter((r) => r.heldBy.length > 0 && products.has(productOf(r)) && !rowIndexes.includes(r.rowIndex));
      const shown = exampleRows(first.context.invariantKey ?? null, rows, (r) => catalogRows[r.rowIndex]!.raw);
      const focus = focusFields(first, side.target, shown.map((r) => catalogRows[r.rowIndex]!.raw));
      const failing = focus.map(label);
      return {
        id: plant.id,
        signature: first.signature,
        signatures: issues.map((i) => i.signature),
        kind: first.context.invariantKey ?? first.kind,
        severity,
        title: plant.title ?? first.message,
        rows: rows.length,
        products: products.size,
        whoCanFix: isMapping ? "you, in Mapping" : aiCan ? "the AI can suggest" : "your file",
        message: first.message,
        guidance: first.guidance,
        cause: plant.cause,
        examples: shown.map((r) => ({
          line: r.line,
          cells: exampleCells(catalogRows[r.rowIndex]!.raw, focus),
          failing,
        })),
        ridingAlong: held.length ? { products: productsIn(held).size, rows: held.length } : null,
      };
    });
  };
  const beforeCards = cardsOf(before, mapBefore.issues, catalogSide);
  const afterCards = cardsOf(after, mapAfter.issues, { ...catalogSide, target: catalogLater });

  // Column fates, joined with what the engine and the AI said about each kept column.
  const answerFor = (column: string) => asked.find((a) => a.issue.kind === "unknown_column" && a.issue.column === column);
  const samples = (col: string) => {
    const i = table.headers.indexOf(col);
    return [...new Set(table.rows.map((r) => (r[i] ?? "").trim()).filter(Boolean))].slice(0, 2).map((s) => clip(s, 60));
  };
  const catalogSamples = (col: string) => {
    const i = result.catalog.headers.indexOf(col);
    return [...new Set(result.catalog.rows.map((r) => (r[i] ?? "").trim()).filter(Boolean))].slice(0, 2).map((s) => clip(s, 60));
  };
  const keptColumn = (col: string, sampleValues: string[], from: string | null) => {
    const a = answerFor(col);
    const advisory = a?.outcome === "advisory";
    return {
      column: from ? `${col} (from ${from})` : col,
      samples: sampleValues,
      field: advisory && a.proposal?.kind === "new_field" ? `custom.${a.proposal.suggestedKey}` : null,
      fieldLabel: advisory && a.proposal?.kind === "new_field" ? `Product metafield (${a.proposal.type})` : null,
      words: (a ? (advisory ? "Your call (advice only)" : "No match") : "Not needed in Shopify") as Words,
      needsYourOk: Boolean(a),
      reason: a ? (a.proposal?.kind === "cannot_fix" ? a.proposal.sourceFixInstructions : null) : sampleValues.length ? "no field for it" : "empty in this file",
      group: a ? (advisory ? "kept as metafields" : "needs your OK") : "not needed",
      questionRef: a ? a.issue.signature : null,
    };
  };
  const columns = result.columns.flatMap((c) => {
    if (c.fate === "not_needed") return [{ column: c.column, samples: samples(c.column), field: null, fieldLabel: null, words: "Not needed in Shopify" as Words, needsYourOk: false, reason: c.reason, group: "not needed", questionRef: null }];
    if (c.fate === "placed") return [{ column: c.column, samples: samples(c.column), field: c.keys[0] ?? null, fieldLabel: c.keys.map(label).join(", "), words: "Same name" as Words, needsYourOk: false, reason: null, group: "placed by name", questionRef: null }];
    if (c.fate === "unpacked") {
      return [
        { column: c.column, samples: samples(c.column), field: c.keys[0] ?? null, fieldLabel: c.keys.length ? c.keys.map(label).join(", ") : null, words: "Same name" as Words, needsYourOk: false, reason: `unpacked into ${c.into.join(", ") || "nothing"}`, group: "placed by name", questionRef: null },
        ...c.into.map((col) => keptColumn(col, catalogSamples(col), c.column)),
      ];
    }
    return [keptColumn(c.as, catalogSamples(c.as), null)];
  });
  // Columns the reader made itself (a swatch, an unpacked option) that no source column names.
  for (const col of result.catalog.headers.slice(CATALOG_FIELDS.length)) {
    if (!columns.some((c) => c.column === col || c.column.startsWith(`${col} (from`))) columns.push(keptColumn(col, catalogSamples(col), "the reader"));
  }

  const mapRowsBy = (check: CheckResult) => new Map(check.rows.map((r) => [String(r.values["source_path"]), r] as const));
  const mapNow = mapRowsBy(mapBefore);
  const mapLater = mapRowsBy(mapAfter);
  const categories = result.categoryMap.rows.map((cells) => {
    const sourcePath = cells[0]!;
    const leaf = cells[1]!;
    const nowRow = mapNow.get(sourcePath)!;
    const laterRow = mapLater.get(sourcePath)!;
    const issue = mapBefore.issues.find((i) => i.rowIndexes.includes(nowRow.rowIndex));
    const ai = issue ? asked.find((a) => a.target === "map" && a.issue.signature === issue.signature) : undefined;
    const id = laterRow.blocked ? null : String(laterRow.values["taxonomy_category"] ?? "");
    const node = DEMO_TAXONOMY.find((n) => n.id === id);
    const rows = before.rows.filter((r) => splitList(catalogRows[r.rowIndex]!.raw["category_paths"], "|").includes(sourcePath));
    const words: Words = !issue ? "Same name" : issue.context.suggestion ? "Close spelling" : ai?.outcome === "applyable" ? "AI suggestion, checked" : "No match";
    return {
      sourcePath,
      leaf,
      products: productsIn(rows).size,
      rows: rows.length,
      taxonomy: id === "none" ? { id: "none", breadcrumb: "No Shopify category (collection only)" } : node ? { id: node.id, breadcrumb: node.breadcrumb } : null,
      collection: cells[3]!,
      words,
      needsYourOk: Boolean(issue),
      questionRef: ai ? ai.issue.signature : null,
    };
  });

  // Ready: products and rows, and the files.
  const asCatalogRows = (rows: readonly CheckedRow[]): CatalogRow[] => rows.map((r) => ({ line: r.line, values: r.values, extras: r.extras }));
  const metafields: MetafieldColumn[] = asked.flatMap((a) =>
    a.outcome === "advisory" && a.proposal?.kind === "new_field" ? [{ key: a.issue.column!, name: a.issue.column!, type: a.proposal.type === "number" ? "number_decimal" : "single_line_text_field" }] : [],
  );
  const products = productsFromRows(asCatalogRows(readyLater));
  const categoryEntries: CategoryMapEntry[] = categories.map((c) => ({ sourcePath: c.sourcePath, leaf: c.leaf, taxonomyId: c.taxonomy && c.taxonomy.id !== "none" ? c.taxonomy.id : null, collectionHandle: c.collection }));
  const categoryOf = (p: string) => categoryEntries.find((c) => c.sourcePath === p)?.taxonomyId ?? null;
  const shopifyCsv = buildShopifyCsv(products, { asOf: AS_OF, categoryOf, metafields: [] });
  const preview = buildShopifyCsv(products.slice(0, 2), { asOf: AS_OF, categoryOf, metafields: [] });
  const previewRows = parseCsv(preview.files[0]!);
  const plan = buildPlanProductsJsonl(products, { asOf: AS_OF, categories: categoryEntries });
  const setup = buildPlanSetup({ categories: categoryEntries, metafields: [] });
  const sales = { current: 0, ended: 0, scheduledNotCarried: 0 };
  for (const p of products) for (const v of p.variants) {
    const s = applySaleRule(v, AS_OF).sale;
    if (s === "current") sales.current += 1;
    else if (s === "ended") sales.ended += 1;
    else if (s === "future") sales.scheduledNotCarried += 1;
  }
  const fixList = buildDeferredCsv(
    result.catalog.headers,
    waitingRows.map((r) => ({ line: r.line, raw: catalogRows[r.rowIndex]!.raw, issueSignatures: r.signatures, heldBy: r.heldBy })),
    after.issues,
    { noun: "product" },
  );
  const base = `downloads/${input.platform}`;
  const downloads: Record<string, string> = {
    [`${base}/fix-list.csv`]: fixList,
    [`${base}/shopify-products.csv`]: shopifyCsv.files.join(""),
    [`${base}/plan-products.jsonl`]: plan,
    [`${base}/plan-setup.json`]: `${JSON.stringify(setup, null, 2)}\n`,
  };

  // Counts for stage 2: each row in one tile.
  // A handle made from a name is the platform's format, read on every row: a stage-1 note, not a tidy.
  const readerTidied = new Set(result.cleanups.filter((c) => c.kind !== "handle").map((c) => c.line));
  const warned = new Set(before.issues.filter((i) => i.severity === "warning").flatMap((i) => i.rowIndexes));
  const tiles = { passed: 0, tidied: 0, needsALook: 0, warningsOnly: 0 };
  for (const r of before.rows) {
    if (r.blocked) tiles.needsALook += 1;
    else if (r.cleanups.length > 0 || catalogProvenance(result, r.rowIndex).some((l) => readerTidied.has(l))) tiles.tidied += 1;
    else if (warned.has(r.rowIndex)) tiles.warningsOnly += 1;
    else tiles.passed += 1;
  }

  const fates = { placedByName: 0, passedThrough: 0, notNeeded: 0 };
  for (const c of result.columns) {
    if (c.fate === "not_needed") fates.notNeeded += 1;
    else if (c.fate === "passed_through") fates.passedThrough += 1;
    else fates.placedByName += 1;
  }
  const methods: Record<Words, number> = { "Same name": 0, Remembered: 0, "Close spelling": 0, "AI suggestion, checked": 0, "Your call (advice only)": 0, "You chose this": 0, "No match": 0, "Not needed in Shopify": 0 };
  for (const c of [...columns, ...categories]) methods[c.words] += 1;

  const detected = detectPlatform(table.headers);
  const questions = asked.map((a) => {
    const target = a.target === "map" ? mapTarget : catalogNow;
    const p = a.proposal;
    return {
      breakId: plantOf({ target: a.target, issue: a.issue }).id,
      signature: a.issue.signature,
      prompt: a.prompt,
      closedList: {
        kinds: [...a.allow.kinds],
        ...(a.allow.remapFields.length ? { fields: a.allow.remapFields.map((f) => ({ key: f.key, label: f.label })) } : {}),
        ...(a.allow.values.length ? { choices: a.allow.values.map((v) => v.value) } : {}),
        ...(a.allow.refs.length ? { records: a.allow.refs.map((r) => ({ id: r.id, label: r.label })) } : {}),
        ...(a.allow.transforms.length ? { transforms: [...a.allow.transforms] } : {}),
        ...(a.allow.rows.length ? { rows: a.allow.rows.length } : {}),
      },
      reply: a.reply,
      proposal: a.outcome === "rejected" || a.outcome === "unparseable" ? null : p,
      inPlainWords: p && a.outcome !== "rejected" ? inWords(p, target, a.allow) : null,
      explanation: p && "explanation" in p && typeof p.explanation === "string" ? p.explanation : null,
      verdict: verdictOf(a, a.target === "map" ? plural(mapSide.rows.length, "category row") : plural(catalogRows.length, "row")),
      needsYourOk: a.outcome === "applyable" || a.outcome === "advisory",
      answeredBy: { kind: "recorded", note: ANSWER_NOTE },
      reviewerNote: input.answers!.answers.find((x) => x.promptHash === a.promptHash)?.reviewerNote ?? null,
    };
  });
  const notSent = beforeCards
    .filter((c) => c.whoCanFix !== "the AI can suggest" && !asked.some((a) => plantOf({ target: a.target, issue: a.issue }).id === c.id))
    .map((c) => ({ breakId: c.id, why: notSentWhy(c.kind, c.whoCanFix) }))
    .filter((n, i, all) => all.findIndex((m) => m.breakId === n.breakId) === i);
  for (const issue of mapBefore.issues) {
    if (!codeSuggestion(issue)) continue;
    const id = plantOf({ target: "map", issue }).id;
    if (!notSent.some((n) => n.breakId === id)) notSent.push({ breakId: id, why: "Code already has a close spelling ready. A person says yes or no; nobody pays for a question." });
  }

  const productCount = (rows: readonly CheckedRow[]) => productsIn(rows).size;
  const decisions = [
    ...asked.filter((a) => a.outcome === "applyable").map((a) => ({ id: plantOf({ target: a.target, issue: a.issue }).id, text: inWords(a.proposal!, a.target === "map" ? mapTarget : catalogNow, a.allow), kind: "accept a suggestion" })),
    ...mapBefore.issues.filter((i) => codeSuggestion(i)).map((i) => ({ id: plantOf({ target: "map", issue: i }).id, text: closeSpellingWords(i), kind: "accept a suggestion" })),
    ...asked.filter((a) => a.outcome === "advisory").map((a) => ({ id: plantOf({ target: a.target, issue: a.issue }).id, text: describeProposal(a.proposal!, catalogNow), kind: a.proposal!.kind === "new_enum_value" ? "add an option name" : "set up a metafield" })),
  ];

  const walkthrough = {
    schema: "adminigloo.shopify-walkthrough/1",
    platform: input.platform,
    platformLabel: config.label,
    store: { name: STORE.name, invented: true, domain: STORE.domain },
    fixture: { file: FIXTURE_FILES[input.platform], sha256: fixtureHash, seed: 20261118, rowsRead: table.rows.length, download: `fixtures/${FIXTURE_FILES[input.platform]}` },
    engine: { intake: input.versions.intake, shopifyMigrate: input.versions.shopifyMigrate },
    builtAt: input.answers.recordedAt,
    ai: { recorded: true, answeredBy: "An AI model, as the engine's AI, recorded once", verifiedBy: "the engine's own checks" },
    taxonomy: { note: "A stand-in subset shaped like Shopify's published taxonomy. Its ids are placeholders (demo:…), replaced from the published taxonomy before any real import." },
    honesty: {
      footer: "Invented store and data. Every count is real engine output on this file. The AI answers were written once from the exact prompt the engine builds and recorded; no AI is called while you view this page.",
      underSection: "No client results are behind this demo. It shows the method on made-up data.",
      aiNote: "These answers show how the AI step works: a closed list, a check by code on every row, and your OK. They don't show how accurate a production model is. That hasn't been measured yet.",
      unverified: "The export's columns follow the platform's documentation; no real export has been checked against it yet.",
    },
    stages: [
      {
        id: "read",
        kind: "read",
        title: "Read",
        caption: "Your export lands in a holding area, not in Shopify. First it's read the way that platform writes it: variants found under their products, codes turned into words, every line of your export accounted for.",
        technical: "Platform readers only restructure: they link parents to variants, unpack packed fields and pass every other column through. Nothing is written anywhere, and every set-aside line and column is listed with its reason.",
        detected: { platform: detected.kind === "sure" ? detected.reader.platform : input.platform, score: detected.kind === "sure" ? detected.score : (detected.best ? config.reader.detect(table.headers).score : 0) },
        settings: Object.entries(settings).map(([key, answer]) => ({ question: config.reader.settings.find((s) => s.key === key)?.question ?? key, answer: key.endsWith("_names") ? `${answer.split("\n").length} lines pasted` : answer, why: config.why[key] ?? "" })),
        counts: { rowsRead: table.rows.length, setAside: result.setAside.length, products: allProducts.size, variantRows: before.rows.length },
        notes: result.notes.map((n) => ({ kind: n.kind, count: n.count, text: n.text, lines: [...n.lines], cause: config.noteCause[n.kind] ?? "platform format" })),
        setAside: [...groupBy(result.setAside, (s) => s.reason.replace(/ \([^)]*\)/, ""))].map(([reason, items]) => ({ reason, count: items.length, lines: items.slice(0, 5).map((s) => s.line) })),
        columns: fates,
      },
      {
        id: "checks",
        kind: "checks",
        title: "Code checks",
        caption: "Then plain code checks every row against what Shopify accepts. It tidies only what can't change meaning, and shows you every change.",
        technical: "Fixed rules, same answer every run: exact, alias, remembered, then fuzzy matching with a sure line and a required lead over the runner-up. A close spelling waits for your OK; ties are never guessed.",
        counts: tiles,
        tidied: tidyKinds(before, result, catalogRows),
        methods,
      },
      {
        id: "breaks",
        kind: "breaks",
        title: "Breaks",
        caption: "Problems are grouped by what's wrong, not by row. Eleven variants missing a price is one break, and one fix.",
        technical: "Failures are keyed by kind, field and the value's shape, so 172.515000 and 96.565000 are one problem. Each group carries a fixed fix-it-in-your-file instruction, and a product with one blocked variant waits whole.",
        blocking: beforeCards.filter((c) => c.severity === "blocking").sort(byRows),
        warnings: beforeCards.filter((c) => c.severity === "warning").sort(byRows),
        heldTotal: { products: blockedProducts(before).size, rows: before.rows.filter((r) => blockedProducts(before).has(productOf(r))).length },
      },
      {
        id: "ai",
        kind: "ai",
        title: "AI suggestions",
        caption: "Only what code couldn't settle goes to the AI, one question per break. Here the answers were written once from the exact prompt the engine builds and recorded, and code tried each answer on every row before showing it.",
        technical: "The engine picks the groups, shows one group, three sample rows and a server-built list of allowed answers. Anything off the list is thrown away; the rest re-runs through the same checks on the whole file. No AI is called while you view this page.",
        questions,
        notSent,
        triedOnPurpose: tried,
        totals: { questions: questions.length, apiCalls: 0 },
      },
      {
        id: "mapping",
        kind: "mapping",
        title: "Mapping",
        caption: "Every column and category gets a home in Shopify, or a plain reason it doesn't. One pick was tried on purpose, to show what code does with a wrong one.",
        technical: "Confidence is shown as how a match was made, never as a made-up percentage. A person's pick goes through the same re-check as the AI's. Anything that adds a field is advice only.",
        columns,
        categories,
      },
      {
        id: "ready",
        kind: "ready",
        title: "Ready",
        caption: "Good rows go. Everything that waits has a plain fix you can download, and a corrected file brings in only the rows it fixes. A product moves whole or waits whole.",
        technical: "Import is a separate, claimed step and the writer upserts by key. Waiting rows export exactly as the reader produced them, plus line, problem and fix columns.",
        buckets: {
          readyNow: { products: productCount(readyNow), rows: readyNow.length },
          afterYourOk: { products: productCount(laterOnly), rows: laterOnly.length, decisions: decisions.length },
          waitingOnFile: { products: productCount(waitingRows), rows: waitingRows.length },
        },
        waiting: afterCards.filter((c) => c.severity === "blocking").sort(byRows).map((c) => ({ breakId: c.id, products: c.products, rows: c.rows + (c.ridingAlong?.rows ?? 0), fix: c.guidance })),
        decisions,
        warningsThatGo: afterCards
          .filter((c) => c.severity === "warning")
          .map((c) => ({ breakId: c.id, rows: c.rows, goes: readyLater.filter((r) => after.issues.some((i) => c.signatures.includes(i.signature) && i.rowIndexes.includes(r.rowIndex))).length, text: c.message }))
          .filter((w) => w.goes > 0)
          .map(({ breakId, goes, text }) => ({ breakId, rows: goes, text })),
        sales,
        preview: {
          label: "Preview the import: the first two products ready after your OK, as Shopify's product CSV would carry them. Not sent anywhere.",
          csvHeaders: [...previewRows.headers],
          csvRows: previewRows.rows.map((r) => [...r]),
          productSetLine: products[0] ? buildPlanLine(products[0], { asOf: AS_OF, categories: categoryEntries }) : null,
          publish: { channels: ["Online Store"], note: "After productSet, each active product is published to the Online Store (publishablePublish). Not run in v1: nothing is pushed to Shopify." },
        },
        unverified: `The Shopify CSV headings (${SHOPIFY_CSV_HEADINGS.length}) haven't been checked against Shopify's own sample file yet (gate G4).`,
      },
    ],
    downloads: [
      { id: "export", label: "The sample export", file: `fixtures/${FIXTURE_FILES[input.platform]}`, rows: table.rows.length },
      { id: "fix-list", label: "Fix list: the rows as the reader produced them, each with the line of your export it came from", file: `${base}/fix-list.csv`, rows: waitingRows.length },
      { id: "shopify-csv", label: "Shopify product CSV (ready products, after your OK). The made-up store's image links and category ids are placeholders, so it won't import into a real store as-is", file: `${base}/shopify-products.csv`, rows: shopifyCsv.variants },
      { id: "product-set-plan", label: "productSet plan (JSONL)", file: `${base}/plan-products.jsonl`, rows: products.length },
    ],
  };
  return { requests, walkthrough, downloads };
}

// ---------------------------------------------------------------------------
// Small pieces.

function catalogProvenance(result: ReaderResult, rowIndex: number): readonly number[] {
  return result.catalog.provenance[rowIndex] ?? [];
}

function byRows(a: { rows: number }, b: { rows: number }): number {
  return b.rows - a.rows;
}

function groupBy<T>(items: readonly T[], key: (t: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) out.set(key(item), [...(out.get(key(item)) ?? []), item]);
  return out;
}

const EXAMPLE_KEYS = ["product_key", "title", "sku", "option1_name", "option1_value", "option2_value", "price", "category_paths"];

/**
 * The fields a check is really about, for the card's outlined cells. A
 * product-level check names `product_key` first (it groups by product), and
 * the engine reports that as the issue's field, but the source product is
 * only the grouping: the cell to look at is the handle two products share,
 * the options past the third, the option values two variants repeat, or the
 * category path. A check not listed here falls back to its own fields, less
 * `product_key`. An option value no example row fills (a product with two
 * options has no third value) isn't outlined.
 */
const FOCUS: Readonly<Record<string, readonly string[]>> = {
  c4_handle_unique: ["handle"],
  c7_at_most_3_options: ["extra_axes"],
  c10_variants_differ: ["option1_value", "option2_value", "option3_value"],
  c26_categories_settled: ["category_paths"],
};

function focusFields(issue: IssueDraft, target: IntakeTarget, examples: readonly Readonly<Record<string, string>>[]): string[] {
  const key = issue.context.invariantKey;
  if (key === "c10_variants_differ") {
    const filled = FOCUS[key]!.filter((f) => examples.some((raw) => (raw[f] ?? "").trim() !== ""));
    return filled.length ? filled : [...FOCUS[key]!];
  }
  if (key && FOCUS[key]) return [...FOCUS[key]];
  if (issue.field && issue.field !== "product_key") return [issue.field];
  return (target.invariants.find((x) => x.key === key)?.fields ?? []).filter((f) => f !== "product_key");
}

/**
 * The three rows a card shows. For a shared handle, one row from each product
 * first, so the card shows the products that clash; for two identical
 * variants, the repeated pair first. Otherwise the first three.
 */
function exampleRows<R>(key: string | null, rows: readonly R[], raw: (r: R) => Readonly<Record<string, string>>): R[] {
  let lead: R[] = [];
  if (key === "c4_handle_unique") {
    const seen = new Set<string>();
    lead = rows.filter((r) => {
      const product = raw(r)["product_key"] ?? "";
      if (seen.has(product)) return false;
      seen.add(product);
      return true;
    });
  } else if (key === "c10_variants_differ") {
    const combo = (r: R) => ["option1_value", "option2_value", "option3_value", "extra_axes"].map((f) => (raw(r)[f] ?? "").trim().toLowerCase()).join("");
    const byCombo = new Map<string, R[]>();
    for (const r of rows) byCombo.set(combo(r), [...(byCombo.get(combo(r)) ?? []), r]);
    lead = [...byCombo.values()].find((g) => g.length > 1) ?? [];
  }
  return [...new Set([...lead, ...rows])].slice(0, 3);
}

/** An example row's cells: the focus fields first, then the usual columns, eight at most. */
function exampleCells(raw: Readonly<Record<string, string>>, focus: readonly string[]): Record<string, string> {
  const keys = [...new Set([...focus, ...EXAMPLE_KEYS])].slice(0, 8);
  return Object.fromEntries(keys.map((k) => [label(k), clip(raw[k] ?? "", 80)]));
}

const TIDY_LABEL: Readonly<Record<string, string>> = {
  collapse_whitespace: "Extra spaces removed",
  trim: "Spaces at the end removed",
  entities: "HTML entities decoded",
  mojibake: "Broken characters repaired",
  markup: "Unsafe or editor markup removed from descriptions",
  shortcode: "Page-builder shortcodes removed",
  joined: "Repeated custom fields joined",
  handle: "URL handles made from names",
};
const TIDY_CAUSE: Readonly<Record<string, Cause>> = { collapse_whitespace: "store habit", trim: "store habit", entities: "platform format", mojibake: "store history", markup: "platform format", shortcode: "store habit", joined: "platform format", handle: "platform format" };

function tidyKinds(check: CheckResult, result: ReaderResult, rows: readonly CheckRow[]) {
  const kinds = new Map<string, { cells: number; rows: Set<number>; examples: { line: number; column: string; before: string; after: string }[] }>();
  const add = (kind: string, line: number, column: string, from: string, to: string) => {
    const k = kinds.get(kind) ?? { cells: 0, rows: new Set<number>(), examples: [] };
    k.cells += 1;
    k.rows.add(line);
    if (k.examples.length < 3) k.examples.push({ line, column, before: clip(from, 160), after: clip(to, 160) });
    kinds.set(kind, k);
  };
  for (const r of check.rows) for (const c of r.cleanups) add(c.transform, r.line, label(c.field), c.from, c.to);
  for (const c of result.cleanups) if (c.kind !== "handle") add(c.kind, c.line, c.column, c.from, c.to);
  void rows;
  return [...kinds].map(([kind, k]) => ({ kind, label: TIDY_LABEL[kind] ?? kind, cells: k.cells, rows: k.rows.size, cause: TIDY_CAUSE[kind] ?? "platform format", examples: k.examples }));
}

/** A close spelling's ready-made fix, in words, with the taxonomy name rather than its id. */
function closeSpellingWords(issue: IssueDraft): string {
  const id = issue.context.suggestion?.id;
  const node = DEMO_TAXONOMY.find((n) => n.id === id);
  return `Read "${issue.rawValue}" as ${node?.name ?? id} (Shopify category): a close spelling, waiting for your OK.`;
}

function notSentWhy(kind: string, who: string): string {
  if (who === "you, in Mapping") return "A category is a person's call in Mapping; the AI is asked only when code finds no close match.";
  if (kind === "missing_required") return "There's nothing to choose from: code won't guess a missing value, and neither will the AI.";
  if (kind === "invalid_type") return "No built-in fix rounds a price, so there's nothing the AI could pick. Round it in your file.";
  if (kind.startsWith("c7_")) return "A product with more than 3 options needs splitting or an option dropped. That's a decision about the product, not a pick from a list.";
  if (kind.startsWith("c4_") || kind.startsWith("c14_")) return "Two things share one name. A person picks which one changes.";
  if (kind.startsWith("c15a_")) return "The digits are gone. Nothing can rebuild them; export the file again.";
  return "This check declares no fixes, so nothing is sent; its message says what to change.";
}

/** `describeProposal`, with a record named by its label rather than its id. */
function inWords(proposal: Proposal, target: IntakeTarget, allow: AllowList): string {
  if (proposal.kind === "map_value" && proposal.refId) {
    const record = allow.refs.find((r) => r.id === proposal.refId);
    if (record) return `Read "${proposal.raw}" as ${record.label} (${target.fields.find((f) => f.key === proposal.field)?.label ?? proposal.field}).`;
  }
  return describeProposal(proposal, target);
}

function verdictOf(a: Asked, rows: string): Record<string, unknown> {
  switch (a.outcome) {
    case "applyable":
      return { outcome: "applyable", stamp: `Checked on all ${rows}`, checkedRows: Number(rows.split(" ")[0]!.replace(/,/g, "")) };
    case "downgraded":
      return { outcome: "refused", stamp: "Code said no", reason: a.reason };
    case "advisory":
      return { outcome: "advisory", stamp: "Your call, advice only: this would add something to your store, so a person decides" };
    case "cannot_fix":
      return { outcome: "cannot_fix", stamp: "Fix this in your file", instructions: a.proposal?.kind === "cannot_fix" ? a.proposal.sourceFixInstructions : "" };
    case "rejected":
      return { outcome: "off_list", stamp: "Thrown away: not one of the allowed fixes", reason: a.reason };
    default:
      return { outcome: "unparseable", stamp: "Thrown away: the answer couldn't be read", reason: a.reason };
  }
}
