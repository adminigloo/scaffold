import { listProducts, recipeOf } from "./catalog.js";
import { estimateRulesActive, resolveEstimateRules } from "./estimate-rules.js";
import { priceEstimate, priceProduct } from "./price-product.js";
import { customerFieldsFor } from "./recipes.js";
import { formatMoney, getEstimatorSettings, publicEstimatesOpen, type EstimatorSettings } from "./settings.js";
import type { EstimatorDb } from "./types.js";
import type { CustomerInputs, SoftwareFeatureRecipeConfig } from "./wire.js";

/**
 * One service on a business's public page (create-app 0.36's mini website):
 * a product the owner put on their website, and the least it costs.
 */
export interface StartingPrice {
  readonly productId: string;
  readonly name: string;
  readonly description: string | null;
  readonly category: string | null;
  /**
   * The lowest price the customer could be quoted, in cents: the bottom of
   * the range for the smallest job the product's own questions allow (one
   * step, one item, the smallest size), priced by the same `priceProduct` the
   * estimate page runs — never a number typed somewhere else. Null when the
   * product is priced by a person (a quote), prices at $0 (not set up yet), or
   * instant estimates are closed.
   */
  readonly fromCents: number | null;
  /** "$1,450", in the business's currency and locale; null with `fromCents`. */
  readonly from: string | null;
  /**
   * What `from` is the price of (0.10): "item", this product's own smallest
   * job (a page says "From $1,450"); "build", the smallest ESTIMATE with
   * this product in it, as the business's estimate rules price it, the base
   * product and the estimate minimum included, so never below the minimum (a
   * page says "Builds from $4,000"). Every business without estimate rules
   * is "item".
   */
  readonly basis: "item" | "build";
}

function stageOf(product: Parameters<typeof recipeOf>[0]): string | null {
  const { recipe, config } = recipeOf(product);
  return recipe === "software_feature" ? (config as SoftwareFeatureRecipeConfig).stage : null;
}

/**
 * The services a business shows on its public page, each with "from $X"
 * (create-app 0.36). The products the owner switched on for the website
 * ("Show on your website"), in the price book's own order.
 *
 * THE PRICE IS THE ESTIMATE PAGE'S OWN. Each product is priced with the
 * smallest answers its questions accept — every required count at its
 * minimum, every required size at its smallest — through `priceProduct` with
 * `audience: "public"`, so the floor, the minimum charge, the options'
 * defaults and the never-a-public-$0 rule all apply exactly as they would for
 * a customer. The "from" is that price's low end. Nothing is written.
 *
 * A BUSINESS WITH ESTIMATE RULES (0.10) prices a whole estimate, never one
 * line: its base product is added and the estimate minimum lifts the price.
 * So each product's "from" is the low end of the smallest estimate with it
 * (`priceEstimate`, the estimate page's own path), `basis: "build"`, never
 * a feature's own price below the minimum. The base product and the add-ons
 * are part of a build, not a service of their own: they aren't listed. A
 * feature priced only on the call has no "from".
 *
 * Pass the business's resolved settings (`resolveEstimatorSettings`, which
 * folds in the company's name) when you have them; without them the stored
 * settings are read.
 */
export async function startingPrices(
  db: EstimatorDb,
  tenantId: string,
  options: { readonly settings?: EstimatorSettings; readonly limit?: number } = {},
): Promise<StartingPrice[]> {
  const settings = options.settings ?? (await getEstimatorSettings(db, tenantId));
  const open = publicEstimatesOpen(settings);
  const rules = resolveEstimateRules(settings.estimateRules ?? null);
  const asBuild = estimateRulesActive(rules);
  // Under estimate rules, the base product and the add-ons are parts of a build, not services.
  const listed = (await listProducts(db, tenantId, { publicOnly: true })).filter(
    (product) => !asBuild || (product.id !== rules.baseProductId && stageOf(product) !== "base" && stageOf(product) !== "addon"),
  );
  const products = listed.slice(0, options.limit ?? 12);
  const out: StartingPrice[] = [];
  for (const product of products) {
    let fromCents: number | null = null;
    if (open && product.isEstimatable) {
      try {
        const { recipe, config } = recipeOf(product);
        const inputs: CustomerInputs = {};
        for (const field of customerFieldsFor(recipe, config)) {
          if (!field.required) continue;
          if (field.kind === "stepper" || field.kind === "number") inputs[field.key] = field.min;
          else if (field.kind === "choice" && field.choices[0]) Object.assign(inputs, field.choices[0].sets);
        }
        if (asBuild) {
          // The smallest estimate with it, as the estimate page prices it: the base, the minimum.
          const estimate = await priceEstimate(db, tenantId, { items: [{ productId: product.id, inputs, quantity: 1 }] }, { audience: "public", settings });
          if (estimate.status === "priced" && estimate.composed.onCall !== "all" && estimate.composed.oneTime.low > 0) fromCents = estimate.composed.oneTime.low;
        } else {
          const priced = await priceProduct(db, tenantId, { productId: product.id, inputs, quantity: 1 }, { audience: "public", settings });
          if (priced.status === "priced" && priced.build.estimateLow > 0) fromCents = priced.build.estimateLow;
        }
      } catch {
        // A product whose smallest job can't be priced shows without a "from".
        fromCents = null;
      }
    }
    out.push({
      productId: product.id,
      name: product.name,
      description: product.description,
      category: product.category,
      fromCents,
      // Whole units, rounded DOWN: "from $1,449", never a cent above the real floor.
      from: fromCents === null ? null : formatMoney(Math.floor(fromCents / 100) * 100, settings, true),
      basis: asBuild ? "build" : "item",
    });
  }
  return out;
}
