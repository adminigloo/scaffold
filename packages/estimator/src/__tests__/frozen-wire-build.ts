import { and, asc, eq } from "drizzle-orm";
import { estimatorEmailVars } from "../comms.js";
import {
  catalogIds,
  createEstimatorAdminHandlers,
  createEstimatorHandlers,
  exampleInputsFor,
  getEstimatorSettings,
  issueQuoteToken,
  loadCatalog,
  recipeOf,
  SAMPLE_CATALOGS,
  SAMPLE_TRADES,
  type EstimatorEvent,
  type SampleTrade,
} from "../index.js";
import { estimatorEstimateItems, estimatorEstimates, estimatorProducts } from "../schema.js";
import type { ProductRow } from "../types.js";
import { createTestDb } from "./pglite.js";

/**
 * THE 0.9.1 WIRE, AS ANSWERED (frozen-wire.test.ts holds every later version
 * to it, byte for byte). For each sample trade, the public config and a
 * `calculate` for every product (its everyday answer, the same with each
 * option at a non-default value, and with nothing answered); then a ramp
 * lead from the public submit, its `lead.received` snapshot and email
 * variables, its rows after a staff recompute (a discount), and the sent
 * quote as the customer opens it, with the sent email's variables.
 *
 * Captured ONCE from origin/main (estimator 0.9.1) into
 * __fixtures__/wire-0.9.1.json, before the 0.10 work began. Nothing here
 * calls a model. Random ids are replaced by "<uuid>", and the database's own
 * timestamps (items' created_at) are left out; everything else is as sent.
 *
 * The row columns are 0.9.1's, listed here: a later version's new columns
 * are checked by their own tests, and these must read exactly as they did.
 */

export const FROZEN_ESTIMATE_COLUMNS = [
  "tenantId",
  "estimateNumber",
  "status",
  "customerName",
  "customerEmail",
  "customerPhone",
  "jobAddress",
  "subtotal",
  "taxRateBp",
  "taxAmount",
  "discount",
  "total",
  "rangeLow",
  "rangeHigh",
  "rangeReasons",
  "currency",
  "cost",
  "notes",
  "internalNotes",
  "source",
  "photoUrl",
  "quoteMessage",
  "quoteSequence",
  "validUntil",
  "sentAt",
  "viewedAt",
  "respondedAt",
  "approvedAt",
  "rejectedAt",
  "expiredAt",
  "convertedAt",
  "archivedAt",
  "expiryNotifiedAt",
  "responseName",
  "responseNote",
  "createdBy",
  "createdAt",
  "updatedAt",
  "enteredAt",
  "enteredBy",
] as const;

export const FROZEN_ITEM_COLUMNS = [
  "productId",
  "description",
  "measurement",
  "quantity",
  "unitPrice",
  "laborPrice",
  "total",
  "lowTotal",
  "highTotal",
  "priceOverridden",
  "cost",
  "recipe",
  "inputs",
  "derived",
  "takeoffId",
  "corrections",
  "selectedOptions",
  "optionSnapshot",
  "sortOrder",
  "notes",
] as const;

const NOW = new Date("2026-12-01T17:00:00Z");
const PUBLIC = "https://frozen.test/api/estimator";
const ADMIN = "https://frozen.test/api/admin/estimator";
const SETTINGS = {
  businessName: "Frozen Wire Co",
  contactEmail: "office@frozen.test",
  contactPhone: "(555) 010-0199",
  instantEstimatesEnabled: true,
  taxRateBp: 725,
  defaultLaborRateCents: 6_000,
  timeZone: "America/Denver",
} as const;

function post(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });
}

function pick<T extends Record<string, unknown>>(row: T, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, row[key]]));
}

/** Plain JSON, with every random id (uuidv7) as "<uuid>". */
export function normalizeWire(value: unknown): unknown {
  const text = JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>");
  return JSON.parse(text) as unknown;
}

export async function buildFrozenWire(): Promise<unknown> {
  const t = await createTestDb();
  const events: EstimatorEvent[] = [];
  const out: Record<string, unknown> = {};
  try {
    const handlers = new Map<SampleTrade, ReturnType<typeof createEstimatorHandlers>>();
    for (const trade of SAMPLE_TRADES) {
      const tenantId = `frozen-${trade}`;
      await loadCatalog(t.db, tenantId, SAMPLE_CATALOGS[trade], {
        ids: catalogIds(`fz-${trade}`),
        showInEstimator: true,
        settings: SETTINGS,
        now: NOW,
      });
      const api = createEstimatorHandlers({
        db: t.db,
        tenantId,
        now: () => NOW,
        emailsEnabled: true,
        onEvent: (event) => {
          events.push(event);
        },
      });
      handlers.set(trade, api);
      const config = await (await api.handle(new Request(`${PUBLIC}/v1/config`))).json();
      const products = (await t.db
        .select()
        .from(estimatorProducts)
        .where(eq(estimatorProducts.tenantId, tenantId))
        .orderBy(asc(estimatorProducts.sortOrder))) as ProductRow[];
      const calculations: unknown[] = [];
      for (const product of products) {
        const { recipe, config: recipeConfig } = recipeOf(product);
        const inputs = exampleInputsFor(recipe, recipeConfig);
        const options = (config as { products: Array<{ id: string; options: Array<{ values: Array<{ id: string; isDefault: boolean }> }> }> }).products
          .find((p) => p.id === product.id)?.options ?? [];
        const otherValues = options.map((option) => (option.values.find((value) => !value.isDefault) ?? option.values[0])?.id).filter(Boolean);
        for (const body of [
          { productId: product.id, inputs },
          { productId: product.id, inputs, optionValueIds: otherValues },
          { productId: product.id, inputs: {} },
        ]) {
          const response = await api.handle(post(`${PUBLIC}/v1/calculate`, body));
          calculations.push({ request: body, status: response.status, response: await response.json() });
        }
      }
      out[trade] = { config, calculations };
    }

    // A ramp lead: the ramp over 3 steps (no height measured) and two threshold ramps.
    const ramps = handlers.get("ramps")!;
    const ids = catalogIds("fz-ramps");
    const submit = await ramps.handle(
      post(`${PUBLIC}/v1/submit`, {
        name: "Pat Lee",
        email: "pat@example.test",
        phone: "(555) 010-0142",
        address: "12 Elm St",
        notes: "Side door too.",
        items: [
          { productId: ids.product("Modular aluminum ramp"), inputs: { steps: 3 } },
          { productId: ids.product("Threshold ramp"), inputs: { count: 2 } },
        ],
        fillMs: 5000,
      }),
    );
    const submitted = (await submit.json()) as { estimateId: string };
    const lead = events.find((event) => event.type === "lead.received");
    const settings = await getEstimatorSettings(t.db, "frozen-ramps");

    const admin = createEstimatorAdminHandlers({
      db: t.db,
      tenantId: "frozen-ramps",
      authorize: () => ({ userId: "owner-1" }),
      now: () => NOW,
      onEvent: (event) => {
        events.push(event);
      },
    });
    // A staff edit that recomputes the totals: a discount.
    const update = await admin.handle(post(`${ADMIN}/v1/admin/estimates/${submitted.estimateId}`, { discount: 5_000 }));
    const [estimate] = await t.db.select().from(estimatorEstimates).where(eq(estimatorEstimates.id, submitted.estimateId));
    const items = await t.db
      .select()
      .from(estimatorEstimateItems)
      .where(and(eq(estimatorEstimateItems.estimateId, submitted.estimateId)))
      .orderBy(asc(estimatorEstimateItems.sortOrder));
    const send = await admin.handle(post(`${ADMIN}/v1/admin/estimates/${submitted.estimateId}/send`, { message: "Thanks for asking." }));
    const sent = events.find((event) => event.type === "quote.sent");
    const token = await issueQuoteToken(t.db, "frozen-ramps", submitted.estimateId);
    const quote = await ramps.handle(new Request(`${PUBLIC}/v1/quote/${token}`));

    out["lead"] = {
      submit: { status: submit.status, body: submitted },
      snapshot: lead?.data.estimate ?? null,
      emailVars: lead ? estimatorEmailVars(lead, settings, { quoteUrl: null }) : null,
      staffEmailVars: lead ? estimatorEmailVars(lead, settings, { quoteUrl: null, audience: "staff", adminUrl: "https://frozen.test/admin/e" }) : null,
      updateStatus: update.status,
      rows: {
        estimate: estimate ? pick(estimate as Record<string, unknown>, FROZEN_ESTIMATE_COLUMNS) : null,
        items: items.map((item) => pick(item as Record<string, unknown>, FROZEN_ITEM_COLUMNS)),
      },
      sendStatus: send.status,
      sentEmailVars: sent ? estimatorEmailVars(sent, settings, { quoteUrl: "https://frozen.test/quote/TOKEN" }) : null,
      quote: { status: quote.status, body: await quote.json() },
    };
    return normalizeWire(out);
  } finally {
    await t.close();
  }
}
