import { z } from "zod";
import { slugify } from "../model.js";
import { decimalPrice, type CatalogProduct, type CatalogVariant } from "./products.js";
import { applySaleRule } from "./sale-rule.js";
import { productTags, type MetafieldColumn } from "./shopify-csv.js";

/**
 * THE productSet PLAN (spec 7.2): `plan-setup.json`, then one JSON line per
 * ready product for `plan-products.jsonl`. v1 only builds it; nothing is
 * sent. The push worker (later, on a development store first, after the
 * owner's yes) runs: setup, then productSet per line, then
 * `publishablePublish`, then the read-back that earns "Verified".
 *
 * Each line is checked against `planLineSchema`, the subset of the
 * productSet input this plan uses, and written with a fixed key order so the
 * same products always make the same file byte for byte.
 */

const STATUS = { active: "ACTIVE", draft: "DRAFT", archived: "ARCHIVED", unlisted: "UNLISTED" } as const;
const WEIGHT_UNIT = { g: "GRAMS", kg: "KILOGRAMS", lb: "POUNDS", oz: "OUNCES" } as const;

export const PLAN_VERSION = 1;
export const PLAN_SCOPES = ["write_products", "read_publications", "write_publications", "read_locations"] as const;
/** Filled in by the push worker, never by this package. */
export const DEFAULT_LOCATION = "<default location, at push time>";

export interface CategoryMapEntry {
  readonly sourcePath: string;
  readonly leaf: string;
  /** The settled Shopify taxonomy id, or null for "No Shopify category (collection only)". */
  readonly taxonomyId: string | null;
  readonly collectionHandle: string;
}

export interface PlanOptions {
  /** The run's date for the sale rule ("YYYY-MM-DD"). */
  readonly asOf: string;
  /** D1 section 6.3: create (an empty store), merge (a live store's default) or mirror. Default "create". */
  readonly mode?: "create" | "merge" | "mirror";
  /** Sales channels a new active product is published to. Default ["Online Store"]. */
  readonly channels?: readonly string[];
  /** The settled category map. */
  readonly categories?: readonly CategoryMapEntry[];
  readonly metafields?: readonly MetafieldColumn[];
}

const metafield = z.object({ namespace: z.string(), key: z.string(), type: z.string(), value: z.string() }).strict();

/** The productSet input subset the plan uses (zod 3.25+ and 4 alike). */
export const planLineSchema = z
  .object({
    product_key: z.string().min(1),
    mode: z.enum(["create", "merge", "mirror"]),
    synchronous: z.boolean(),
    identifier: z.object({ customId: z.object({ namespace: z.literal("migration"), key: z.literal("source_id"), value: z.string() }).strict() }).strict(),
    input: z
      .object({
        handle: z.string().min(1).max(255),
        title: z.string().min(1).max(255),
        descriptionHtml: z.string().optional(),
        vendor: z.string().optional(),
        productType: z.string().optional(),
        status: z.enum(["ACTIVE", "DRAFT", "ARCHIVED", "UNLISTED"]),
        category: z.string().optional(),
        tags: z.array(z.string().max(255)).max(250),
        seo: z.object({ title: z.string().optional(), description: z.string().optional() }).strict().optional(),
        productOptions: z.array(z.object({ name: z.string(), position: z.number().int(), values: z.array(z.object({ name: z.string() }).strict()) }).strict()).max(3),
        files: z.array(z.object({ originalSource: z.string(), alt: z.string().optional(), contentType: z.literal("IMAGE") }).strict()).max(250),
        metafields: z.array(metafield),
        variants: z
          .array(
            z
              .object({
                optionValues: z.array(z.object({ optionName: z.string(), name: z.string() }).strict()),
                sku: z.string().optional(),
                barcodes: z.array(z.string()).max(20).optional(),
                price: z.string(),
                compareAtPrice: z.string().optional(),
                taxable: z.boolean().optional(),
                inventoryPolicy: z.enum(["CONTINUE", "DENY"]),
                inventoryItem: z
                  .object({
                    tracked: z.boolean().optional(),
                    requiresShipping: z.boolean().optional(),
                    cost: z.string().optional(),
                    countryCodeOfOrigin: z.string().optional(),
                    harmonizedSystemCode: z.string().optional(),
                    measurement: z.object({ weight: z.object({ value: z.number(), unit: z.enum(["GRAMS", "KILOGRAMS", "POUNDS", "OUNCES"]) }).strict() }).strict().optional(),
                  })
                  .strict(),
                inventoryQuantities: z.array(z.object({ locationId: z.string(), name: z.literal("available"), quantity: z.number().int() }).strict()).optional(),
                file: z.object({ originalSource: z.string(), contentType: z.literal("IMAGE") }).strict().optional(),
                metafields: z.array(metafield),
              })
              .strict(),
          )
          .min(1)
          .max(2048),
      })
      .strict(),
    after: z.array(z.object({ op: z.literal("publishablePublish"), channels: z.array(z.string()) }).strict()),
    sourceLines: z.array(z.number().int().positive()),
  })
  .strict();

export type PlanLine = z.infer<typeof planLineSchema>;

/** Drop undefined keys, keeping the order the object was written in. */
function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function variantInput(product: CatalogProduct, v: CatalogVariant, asOf: string) {
  const priced = applySaleRule(v, asOf);
  const tracked = v.trackInventory;
  return compact({
    optionValues: product.optionNames.map((optionName, i) => ({ optionName, name: v.optionValues[i] ?? "" })),
    sku: v.sku ?? undefined,
    barcodes: v.barcodes.length ? [...v.barcodes] : undefined,
    price: decimalPrice(priced.price),
    compareAtPrice: priced.compareAtPrice === null ? undefined : decimalPrice(priced.compareAtPrice),
    taxable: v.taxable ?? undefined,
    inventoryPolicy: v.continueSelling ? ("CONTINUE" as const) : ("DENY" as const),
    inventoryItem: compact({
      tracked: tracked ?? undefined,
      requiresShipping: v.requiresShipping ?? undefined,
      cost: v.cost === null ? undefined : decimalPrice(v.cost),
      countryCodeOfOrigin: v.countryOfOrigin ?? undefined,
      harmonizedSystemCode: v.hsCode ?? undefined,
      measurement: v.weight === null ? undefined : { weight: { value: v.weight, unit: WEIGHT_UNIT[v.weightUnit ?? "g"] } },
    }),
    inventoryQuantities: tracked !== false && v.inventoryQty !== null ? [{ locationId: DEFAULT_LOCATION, name: "available" as const, quantity: v.inventoryQty }] : undefined,
    file: v.variantImage ? { originalSource: v.variantImage, contentType: "IMAGE" as const } : undefined,
    metafields: [{ namespace: "migration", key: "source_variant_id", type: "single_line_text_field", value: v.variantKey }],
  });
}

/** One product's plan line, checked against `planLineSchema`. */
export function buildPlanLine(product: CatalogProduct, options: PlanOptions): PlanLine {
  const byPath = new Map((options.categories ?? []).map((c) => [c.sourcePath, c] as const));
  const category = product.categoryPaths.map((p) => byPath.get(p)?.taxonomyId ?? null).find((id): id is string => id !== null);
  const files: { originalSource: string; alt?: string; contentType: "IMAGE" }[] = product.images.map((img) =>
    img.alt ? { originalSource: img.url, alt: img.alt, contentType: "IMAGE" } : { originalSource: img.url, contentType: "IMAGE" },
  );
  // A variant's image is one of the product's files too.
  for (const v of product.variants) {
    if (v.variantImage && !files.some((f) => f.originalSource === v.variantImage)) files.push({ originalSource: v.variantImage, contentType: "IMAGE" });
  }
  const seo = compact({ title: product.seoTitle ?? undefined, description: product.seoDescription ?? undefined });
  const line = {
    product_key: product.productKey,
    mode: options.mode ?? "create",
    // Unverified (spec 2.5): a synchronous productSet is said to take at most 100 variants.
    synchronous: product.variants.length <= 100,
    identifier: { customId: { namespace: "migration" as const, key: "source_id" as const, value: product.productKey } },
    input: compact({
      handle: product.handle,
      title: product.title,
      descriptionHtml: product.descriptionHtml ?? undefined,
      vendor: product.vendor ?? undefined,
      productType: product.productType ?? undefined,
      status: STATUS[product.status],
      category,
      tags: productTags(product, false),
      seo: Object.keys(seo).length ? seo : undefined,
      productOptions: product.optionNames.map((name, i) => ({
        name,
        position: i + 1,
        values: [...new Set(product.variants.map((v) => v.optionValues[i] ?? ""))].map((value) => ({ name: value })),
      })),
      files,
      metafields: [
        { namespace: "migration", key: "source_id", type: "single_line_text_field", value: product.productKey },
        ...(options.metafields ?? []).flatMap((m) => (product.extras[m.key] ? [{ namespace: "custom", key: m.key, type: m.type, value: product.extras[m.key]! }] : [])),
      ],
      variants: product.variants.map((v) => variantInput(product, v, options.asOf)),
    }),
    after: product.status === "active" ? [{ op: "publishablePublish" as const, channels: [...(options.channels ?? ["Online Store"])] }] : [],
    sourceLines: [...product.lines],
  };
  return planLineSchema.parse(line);
}

/** `plan-products.jsonl`: one line per product, each ending in a newline. */
export function buildPlanProductsJsonl(products: readonly CatalogProduct[], options: PlanOptions): string {
  return products.map((p) => `${JSON.stringify(buildPlanLine(p, options))}\n`).join("");
}

/** `plan-setup.json`: scopes, metafield definitions, one smart collection per distinct leaf, and what to publish to. */
export function buildPlanSetup(options: Pick<PlanOptions, "categories" | "metafields" | "channels">) {
  const byLeaf = new Map<string, CategoryMapEntry[]>();
  for (const c of options.categories ?? []) byLeaf.set(c.leaf, [...(byLeaf.get(c.leaf) ?? []), c]);
  return {
    planVersion: PLAN_VERSION,
    scopes: [...PLAN_SCOPES],
    metafieldDefinitions: [
      { ownerType: "PRODUCT", namespace: "migration", key: "source_id", type: "single_line_text_field", unique: true },
      { ownerType: "PRODUCTVARIANT", namespace: "migration", key: "source_variant_id", type: "single_line_text_field" },
      ...(options.metafields ?? []).map((m) => ({ ownerType: "PRODUCT", namespace: "custom", key: m.key, type: m.type, name: m.name })),
    ],
    smartCollections: [...byLeaf].map(([leaf, paths]) => ({
      title: leaf,
      handle: paths[0]!.collectionHandle,
      // Two paths with the same leaf ("Camp / Tents", "Sale / Tents") are one collection: either tag puts a product in it.
      disjunctive: paths.length > 1,
      rules: paths.map((p) => ({ column: "TAG", relation: "EQUALS", condition: `cat:${slugify(p.sourcePath)}` })),
    })),
    publish: { channels: [...(options.channels ?? ["Online Store"])], resolveBy: "publication name, at push time" },
  };
}
