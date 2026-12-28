# @adminigloo/shopify-migrate

Another store's product export into Shopify, through `@adminigloo/intake`. A
reader turns a Magento 2, WooCommerce or BigCommerce export into one
canonical catalog. The intake engine checks it, asks an AI only about what
code couldn't settle (and only when the host allows it), and waits for a
person's OK. Ready products then become a Shopify product CSV and a
productSet plan.

**v1 builds files only.** It never calls Shopify and never calls a model.
Pushing to Shopify, the read-back check ("Verified") and publishing run later,
on a development store first, after the owner says yes.

## Where it stands (0.0.0, not released)

| Piece | State |
| --- | --- |
| Canonical model (`CATALOG_FIELDS`, 41 fields, each with its Shopify field and CSV column) | built |
| `catalogTarget`, `categoryMapTarget`, `taxonomyResolver` | built, tested |
| Checks C2 to C33 (`catalogChecks`), none sent to the AI | built, tested |
| Reader contract (`SourceReader`), shared helpers, `detectPlatform` | built, tested |
| Magento 2 reader | built, tested on invented fixtures; **gate G2 open** (no real export yet: six-decimal prices, date format, heading order after `custom_options` unverified) |
| WooCommerce reader | built, tested on invented fixtures; **gate G3 open** (no export from a real install yet) |
| BigCommerce modern reader | built, tested on invented fixtures; **gate G1 open** (every heading from the help centre and one public sample, none from a trial store) |
| Shared text clean-ups (`decodeEntities`, `repairMojibake`, `cleanDescription`) | built; each reader logs what it changed |
| Shopify product CSV (`buildShopifyCsv`) | built, tested; **gate G4 checked 2026-11-26** against Shopify's help centre article and its downloadable `product_template.csv` (spec-level: no live import, blocked by Cloudflare) — headings and value spellings match, one real bug fixed (barcodes were comma-joined, Shopify wants `;`); still open: our heading order (`URL handle`, `Title`) and barcode heading (`Barcodes`) both differ from the live template (`Title`, `URL handle`, `Variant Barcodes`), left as-is because renaming ripples into the committed adminigloo-studio walkthrough fixtures |
| productSet plan (`buildPlanLine`, `buildPlanProductsJsonl`, `buildPlanSetup`) | built, one line pinned byte for byte; nothing is sent |

No client export has gone through any of this, and gates G1 to G3 (every
reader, against a real platform export) haven't passed. Gate G4 (the CSV
writer, against Shopify's own docs and sample file) passed at the spec
level on 2026-11-26; it still hasn't been through a live Shopify import.

What the readers found that the spec had wrong (fix in spec 3.3 and 10.4):
BigCommerce's modern export has no modifier options (BN1 can't happen), its
Custom Fields cell is JSON (an older `id=…|name=value;…` form and plain
`name=value` are read too), and its brand column is `Brand ID` (names come
from the `brand_names` setting). A physical product with no weight exports as
`0.00`, which C16b doesn't treat as missing (BW4).

## How it fits

```
export CSV ─► parseCsv ─► reader.read ─► catalog + category map (with source lines)
          ─► intake upload({ table: toUploadTable(catalog) }) ─► checks ─► AI on failure only
          ─► a person's OK ─► commit (whole products: commitTogether)
          ─► productsFromRows(ready rows) ─► buildShopifyCsv / buildPlanProductsJsonl
```

- **Identity.** `product_key` is `<platform>:<source product id>` and
  `variant_key` names the variant, so a re-upload updates the same rows even
  when handles change. SKU is optional, as in Shopify.
- **Products move whole.** The catalog target sets `commitTogether:
  "product_key"`: one blocked variant holds its product, and the writer only
  ever gets whole products.
- **Close spellings need a yes.** Option names and taxonomy categories use
  `fuzzy: "suggest"`, and headings `fuzzyColumns: "suggest"`: a near match is
  a ready-made fix a person accepts or rejects, never assumed and never sent
  to the AI.
- **Fixed lists stay fixed.** `status` and `weight_unit` are
  `allowNewValues: false`.
- **No paid question without an answer.** The checks declare no fixes, so
  none of them reaches the AI; their messages say what to change in the file.

## The /shopify walkthrough (not published)

`walkthrough/` builds the demo the /shopify page renders, from real engine
output on three invented exports (Sego Ridge Outfitters, in Magento 2,
WooCommerce and BigCommerce modern format). Nothing in it ships in `dist`.

```
pnpm --filter @adminigloo/shopify-migrate walkthrough --generate   # write the exports from the seeded generator, then build
pnpm --filter @adminigloo/shopify-migrate walkthrough              # build from the exports on file
```

- `generate.ts` writes each export with that platform's planted breaks;
  `build.ts` runs it through the reader, both targets' checks, the engine's
  escalation pieces and `verifyFix`, and writes the walkthrough JSON, the fix
  list, the Shopify CSV and the productSet plan.
- **The AI step uses a recorded provider, never a model.** The first pass
  writes every question the engine would send to `ai-requests/<platform>.json`
  and stops. A Claude Code agent, acting as the engine's AI, answers each
  one in the engine's JSON in `ai-answers/<platform>.json`. The second pass
  replays the answers, and the engine's own list check and re-check judge
  each one as they would a live reply. The page itself names no model or
  provider ("an AI model, as the engine's AI, recorded once"); who wrote the
  answers is kept here and in each `ai-answers` file's `answeredBy`.
- `walkthrough.test.ts` rebuilds everything from the committed files and
  fails on any drift. The files live in adminigloo-studio
  (`src/demo/import-walkthrough/`, or `WALKTHROUGH_DIR`). A wording change in
  a reader or check (0.1.2's plain plurals) or a version bump drifts them:
  rebuild with `pnpm --filter @adminigloo/shopify-migrate walkthrough`, which
  replays the recorded answers and calls no model.
- The taxonomy is a stand-in (`demo:` ids), and none of the three export
  formats has been checked against a real export (gates G1 to G3).

## Writing a reader

Implement `SourceReader` (`src/readers/types.ts`): `detect(headers)` scores
the heading row, and `read(table, settings)` returns the canonical catalog and
category map, plus notes, cleanups, set-aside lines and a fate for every
source column. Build the tables with `CatalogBuilder`, `categoryMapTable` and
`ReaderLog` (`src/readers/shared.ts`), so lines and provenance can't drift
from the rows.

Give each set-aside row a stable `kind` (`"store_view"`, `"off_website"`,
`"video"`) beside its `reason` sentence (`SetAsideRow`). The reason may name
the row's own values, so a screen groups by `kind`, never by trimming the
sentence. `kind` is optional in the type, so a reader written before 0.1.2
still compiles.

Count in words. Notes, set-aside reasons and check messages are read by a store
owner, so they say "1 row" and "3 rows", "1 variant has" and "2 variants
have", never "3 row(s)". `plural(n, "row")` and `verb(n, "has", "have")` in
`src/words.ts` do it, and `plain-words.test.ts` reads every fixture and fails
on any `(s)`. WooCommerce's own `Attribute 1 value(s)` heading is a real
column name and stays.

Test it with `runReader` (`src/__tests__/reader-harness.ts`): it reads the
fixture with the engine's own `parseCsv`, holds the result to the shared
contract (real source lines, every line used or set aside, every column given
one fate) and checks the catalog with the real target, so each planted break
is asserted where it's caught. Fixtures use only the invented store (Sego
Ridge, URLs under `*.segoridge.example`, barcodes starting with 2). No real
brands and no customer data.
