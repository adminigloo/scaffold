import {
  defineIntakeTarget,
  jaroWinkler,
  matchKey,
  normalize,
  type IntakeField,
  type IntakeTarget,
  type IntakeTargetDefinition,
  type RefCandidate,
} from "@adminigloo/intake/pure";
import { catalogChecks, type CatalogCheckOptions } from "./checks.js";
import { CATALOG_FIELDS, NO_CATEGORY, OPTION_VOCABULARY, PRODUCT_STATUSES, WEIGHT_UNITS } from "./model.js";

/**
 * THE TWO SHOPIFY TARGETS, built on @adminigloo/intake:
 *
 *   shopify.catalog       one row per variant; a product's rows go in whole
 *   shopify.category_map  one row per distinct source category path
 *
 * The host passes its own writer (`commit`), as with any intake target. In
 * v1 that writer only collects ready rows for the files (the Shopify CSV and
 * the productSet plan); nothing here talks to Shopify.
 */

type Writer = IntakeTargetDefinition["commit"];

export interface CatalogTargetOptions extends CatalogCheckOptions {
  readonly commit: Writer;
  /** Option names this client uses beyond the shared vocabulary ("Torso length"). */
  readonly extraOptionNames?: readonly string[];
}

/** One node of the bundled taxonomy subset (copied from Shopify's published taxonomy; check its licence before bundling). */
export interface TaxonomyNode {
  /** The taxonomy id, e.g. "gid://shopify/TaxonomyCategory/sg-4-17-2-17". */
  readonly id: string;
  /** "Sporting Goods > Outdoor Recreation > Camping & Hiking > Tents". */
  readonly breadcrumb: string;
  /** "Tents". */
  readonly name: string;
}

export interface CategoryMapTargetOptions {
  readonly commit: Writer;
  readonly taxonomy: readonly TaxonomyNode[];
}

const CHOICE_TYPES: Readonly<Record<string, Pick<IntakeField, "enumValues" | "allowNewValues" | "fuzzy">>> = {
  status: { enumValues: PRODUCT_STATUSES.map((s) => ({ value: s, label: s[0]!.toUpperCase() + s.slice(1) })), allowNewValues: false },
  weight_unit: {
    enumValues: [
      { value: "g", label: "Grams", aliases: ["gram", "grams", "gr"] },
      { value: "kg", label: "Kilograms", aliases: ["kgs", "kilogram"] },
      { value: "lb", label: "Pounds", aliases: ["lbs", "pound"] },
      { value: "oz", label: "Ounces", aliases: ["ounce"] },
    ].filter((u) => (WEIGHT_UNITS as readonly string[]).includes(u.value)),
    allowNewValues: false,
  },
};

function optionNameChoices(extra: readonly string[]): Pick<IntakeField, "enumValues" | "allowNewValues" | "fuzzy"> {
  const known = new Set(OPTION_VOCABULARY.map((o) => matchKey(o.value)));
  const added = extra.filter((name) => name.trim() !== "" && !known.has(matchKey(name))).map((name) => ({ value: name.trim(), label: name.trim() }));
  return {
    enumValues: [...OPTION_VOCABULARY.map((o) => ({ value: o.value, label: o.value, ...(o.aliases ? { aliases: o.aliases } : {}) })), ...added],
    allowNewValues: true,
    // "Colr" is a close spelling of Color: a person says yes, it is never assumed.
    fuzzy: "suggest",
  };
}

/** The catalog target: every field of the canonical model, its checks, and whole products per commit. */
export function catalogTarget(options: CatalogTargetOptions): IntakeTarget {
  const optionChoices = optionNameChoices(options.extraOptionNames ?? []);
  const fields: IntakeField[] = CATALOG_FIELDS.map((spec) => {
    const base: IntakeField = { key: spec.key, label: spec.label, type: spec.type, ...(spec.required ? { required: true } : {}) };
    if (/^option\d_name$/.test(spec.key)) return { ...base, ...optionChoices };
    if (/^option\d_value$/.test(spec.key)) return { ...base, transforms: ["trim"] };
    if (spec.key === "title") return { ...base, transforms: ["collapse_whitespace"] };
    const choices = CHOICE_TYPES[spec.key];
    return choices ? { ...base, ...choices } : base;
  });
  return defineIntakeTarget({
    key: "shopify.catalog",
    label: "Shopify products",
    commitMode: "partial",
    rowKey: ["product_key", "variant_key"],
    commitTogether: { field: "product_key", noun: "product" },
    // An unplaced store-specific column becomes a "keep it?" question; an
    // accepted new field becomes a metafield in the plan.
    extras: "propose",
    fuzzyColumns: "suggest",
    fields,
    invariants: catalogChecks(options),
    commit: options.commit,
  });
}

/**
 * The taxonomy lookup the category map's `resolveRef` runs: a fixed text
 * search over the bundled subset, by the path's LEAF name (a whole path never
 * comes close to a taxonomy name), at most 49 nodes, plus the "no category"
 * candidate, always. Deterministic: the same leaf finds the same list.
 */
export function taxonomyResolver(taxonomy: readonly TaxonomyNode[]): (raw: string) => Promise<readonly RefCandidate[]> {
  return async (raw) => {
    const leaf = normalize(raw.split("/").pop() ?? raw);
    const words = leaf.split(" ").filter((w) => w.length >= 3);
    const scored = taxonomy
      .map((node) => {
        const trail = ` ${normalize(node.breadcrumb)} `;
        // Close to the node's own name, or one of the leaf's words standing as a word in its trail.
        const named = jaroWinkler(leaf, normalize(node.name));
        const worded = words.some((w) => trail.includes(` ${w} `)) ? 0.5 : 0;
        return { node, score: named >= 0.75 ? named : worded };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id))
      .slice(0, 49);
    return [...scored.map((x) => ({ id: x.node.id, label: x.node.name })), NO_CATEGORY];
  };
}

/** The category map: each distinct source path gets a Shopify category (or none), a smart collection and a tag. */
export function categoryMapTarget(options: CategoryMapTargetOptions): IntakeTarget {
  const resolve = taxonomyResolver(options.taxonomy);
  return defineIntakeTarget({
    key: "shopify.category_map",
    label: "Category map",
    commitMode: "partial",
    rowKey: "source_path",
    fields: [
      { key: "source_path", label: "Source path", type: "string", required: true },
      { key: "leaf", label: "Leaf", type: "string", required: true },
      { key: "taxonomy_category", label: "Shopify category", type: "ref", required: true, fuzzy: "suggest", resolveRef: (raw) => resolve(raw) },
      { key: "collection_handle", label: "Collection handle", type: "string", required: true },
      { key: "tag", label: "Tag", type: "string", required: true },
    ],
    invariants: [
      {
        key: "collection_handle_valid",
        scope: "row",
        label: "the collection handle uses lowercase letters, digits and hyphens",
        fields: ["collection_handle"],
        check: (v) => (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(v["collection_handle"] ?? "")) ? null : `"${String(v["collection_handle"])}" isn't a handle`),
      },
    ],
    commit: options.commit,
  });
}
