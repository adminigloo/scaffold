import { baseCatalog, salePrice, slug, upc, type BaseProduct, type BaseVariant } from "./catalog.js";

/**
 * THE THREE SAMPLE EXPORTS (spec 10.2 to 10.4): the base catalog written in
 * Magento 2's, WooCommerce's and BigCommerce's own export formats, each with
 * the breaks planted for that platform. Every planted break names its real
 * cause (the platform's own format, a store habit, store history, an export
 * setting, or a spreadsheet), and `PLANTS` lists them for the walkthrough.
 *
 * Pure and seeded: the same seed writes the same three files byte for byte,
 * and the walkthrough test holds the committed fixtures to that.
 *
 * The formats follow each reader's documented sources; none has been checked
 * against a real export yet (gates G1 to G3), so neither has this file.
 */

export type Cause = "platform format" | "store habit" | "store history" | "export settings" | "spreadsheet";

export interface GeneratedExport {
  readonly platform: "magento2" | "woocommerce" | "bigcommerce";
  readonly file: string;
  readonly text: string;
}

/** A CSV cell, quoted only when it has to be (how all three exporters write). */
function cell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function csv(headers: readonly string[], rows: readonly Record<string, string>[], bom = false): string {
  const lines = [headers.map(cell).join(","), ...rows.map((r) => headers.map((h) => cell(r[h] ?? "")).join(","))];
  return `${bom ? "\ufeff" : ""}${lines.join("\n")}\n`;
}

const dollars = (cents: number, places: number) => (cents / 100).toFixed(places);
const byName = (products: readonly BaseProduct[]) => new Map(products.map((p) => [p.name, p] as const));
const optionValue = (v: BaseVariant, axis: string) => v.options.find(([a]) => a === axis)?.[1] ?? "";

/** "2026-11-01" as M/D/YYYY, the way a US spreadsheet saves a date. */
const usDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${m}/${d}/${y}`;
};

// ---------------------------------------------------------------------------
// Magento 2 (spec 10.2): the default product export, Magento 2.4's columns in
// its order. Prices and weights with six decimals, quantities with four.

const MAGENTO_HEADERS = "sku,store_view_code,attribute_set_code,product_type,categories,product_websites,name,description,short_description,weight,product_online,tax_class_name,visibility,price,special_price,special_price_from_date,special_price_to_date,url_key,meta_title,meta_keywords,meta_description,base_image,base_image_label,small_image,small_image_label,thumbnail_image,thumbnail_image_label,swatch_image,swatch_image_label,created_at,updated_at,new_from_date,new_to_date,display_product_options_in,map_price,msrp_price,map_enabled,gift_message_available,custom_design,custom_design_from,custom_design_to,custom_layout_update,page_layout,product_options_container,msrp_display_actual_price_type,country_of_manufacture,additional_attributes,qty,out_of_stock_qty,use_config_min_qty,is_qty_decimal,allow_backorders,use_config_backorders,min_cart_qty,use_config_min_sale_qty,max_cart_qty,use_config_max_sale_qty,is_in_stock,notify_on_stock_below,use_config_notify_stock_qty,manage_stock,use_config_manage_stock,use_config_qty_increments,qty_increments,use_config_enable_qty_inc,enable_qty_increments,is_decimal_divided,website_id,deferred_stock_update,use_config_deferred_stock_update,related_skus,related_position,crosssell_skus,crosssell_position,upsell_skus,upsell_position,additional_images,additional_image_labels,hide_from_product_page,custom_options,bundle_price_type,bundle_sku_type,bundle_price_view,bundle_weight_type,bundle_values,bundle_shipment_type,configurable_variations,configurable_variation_labels,associated_skus".split(",");

const MAGENTO_STOCK: Record<string, string> = {
  display_product_options_in: "Block after Info Column",
  gift_message_available: "Use config",
  msrp_display_actual_price_type: "Use config",
  out_of_stock_qty: "0.0000",
  use_config_min_qty: "1",
  is_qty_decimal: "0",
  allow_backorders: "0",
  use_config_backorders: "1",
  min_cart_qty: "1.0000",
  use_config_min_sale_qty: "1",
  max_cart_qty: "10000.0000",
  use_config_max_sale_qty: "1",
  is_in_stock: "1",
  notify_on_stock_below: "1.0000",
  use_config_notify_stock_qty: "1",
  manage_stock: "1",
  use_config_manage_stock: "1",
  use_config_qty_increments: "1",
  qty_increments: "1.0000",
  use_config_enable_qty_inc: "1",
  enable_qty_increments: "0",
  is_decimal_divided: "0",
  website_id: "0",
  deferred_stock_update: "0",
  use_config_deferred_stock_update: "1",
  created_at: "3/2/26, 9:14 AM",
  updated_at: "11/16/26, 4:02 PM",
};

const MAGENTO_CODE: Readonly<Record<string, string>> = { Color: "color", Size: "size", Capacity: "capacity", Length: "length", Volume: "volume", Waist: "waist", Inseam: "inseam" };

/** Magento's short ids for the attribute sets the store uses. */
const ATTRIBUTE_SET: Readonly<Record<string, string>> = { Wear: "Apparel", Trail: "Apparel", Camp: "Gear", Packs: "Gear", Climb: "Gear" };

const MAGENTO_PATH: Readonly<Record<string, string>> = { Wear: "Apparel", Trail: "Trail", Camp: "Camp", Packs: "Packs", Climb: "Climb" };

const SPANISH_LEAF: Readonly<Record<string, string>> = { "Rain Jackets": "Chamarra", Fleece: "Polar", Tents: "Tienda", "Sleeping Bags": "Saco", Backpacks: "Mochila", Hats: "Gorra", "Camping Stoves": "Estufa", Cookware: "Utensilio" };

/** UTF-8 bytes read as Latin-1 and saved again: "Piñon" becomes "PiÃ±on". */
function latin1Mojibake(text: string): string {
  return [...new TextEncoder().encode(text)].map((b) => String.fromCharCode(b)).join("");
}

function pageBuilder(html: string, image: boolean): string {
  const inner = `<div data-content-type="row" data-appearance="contained" data-element="main"><div data-enable-parallax="0" data-background-type="image" data-element="inner" style="justify-content: flex-start; display: flex; flex-direction: column; margin: 0px; padding: 10px;"><div data-content-type="text" data-appearance="default" data-element="main">${html}</div></div></div>`;
  return image ? `${inner}<p><img src="{{media url=&quot;wysiwyg/size-chart.png&quot;}}" alt="Size chart"></p>{{widget type="Magento\\Cms\\Block\\Widget\\Block" template="widget/static_block/default.phtml" block_id="12"}}` : inner;
}

function magento(products: readonly BaseProduct[]): string {
  const rows: Record<string, string>[] = [];
  const named = byName(products);
  const plant = {
    // MB1: an export filtered by attribute set left these children out; the configurables still list them.
    missingChildren: new Map([["Hiker Crew Sock", 4], ["Canyon Light Sock", 4], ["Merino Ankle Sock", 3]]),
    // MB3: two packs vary by four things.
    fourAxes: new Set(["Canyon Trekking Pack", "Escalante Thru Pack"]),
    // MB4: a spreadsheet markup formula left digits past the cents.
    formula: new Map([["Ridge Carbon Poles", 3], ["Basin Aluminum Poles", 2], ["Folding Trail Poles", 2]]),
    // MA1: the tees use their own colour attribute.
    shirtColour: new Set(["Desert Sun Hoody", "Sego Logo Tee", "Slickrock Trail Tee", "Canyon Country Tee"]),
    // MA3 and MA4: categories typed by hand.
    paths: new Map<string, string>([
      ...["Juniper 15 Bag", "Juniper 30 Bag", "Alpine Down Bag", "Canyon Synthetic Bag", "Summer Quilt", "Winter Mummy Bag"].map((n) => [n, "Camp/Sleeping Bag"] as const),
      ...["Canyon Harness", "Rappel Seat Harness", "Gear Sling"].map((n) => [n, "Canyon/Harnesses"] as const),
    ]),
    // MT1: titles typed with a doubled or trailing space.
    spaced: new Map([["Cloudburst Jacket", "Cloudburst  Jacket"], ["Kolob Packable Shell", "Kolob Packable Shell "], ["Titanium Mug", "Titanium  Mug"], ["Camp Kettle", "Camp Kettle "]]),
    // MT3: descriptions built in Page Builder.
    pageBuilder: new Set(products.filter((p) => ["Tents", "Sleeping Bags", "Sleeping Pads", "Backpacks", "Daypacks"].includes(p.leaf) || p.name.endsWith("Stove")).map((p) => p.name)),
  };
  const media = (p: BaseProduct) => `/${p.slug[0]}/${p.slug[1] ?? "x"}/${p.image}`;
  const base = (p: BaseProduct, over: Record<string, string>): Record<string, string> => ({
    ...MAGENTO_STOCK,
    attribute_set_code: ATTRIBUTE_SET[p.group] ?? "Default",
    product_websites: "base",
    product_online: "1",
    tax_class_name: "Taxable Goods",
    ...over,
  });
  const nameOf = (p: BaseProduct) => {
    const spaced = plant.spaced.get(p.name) ?? p.name;
    return spaced.includes("ñ") ? latin1Mojibake(spaced) : spaced;
  };
  const productFields = (p: BaseProduct) => {
    const image = media(p);
    return {
      categories: `Default Category/${plant.paths.get(p.name) ?? `${MAGENTO_PATH[p.group]}/${p.leaf}`}`,
      name: nameOf(p),
      description: plant.pageBuilder.has(p.name) ? pageBuilder(p.description, p.axes.includes("Size")) : p.description,
      url_key: p.slug,
      meta_title: `${p.name} | Sego Ridge Outfitters`,
      meta_description: p.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 150),
      base_image: image,
      small_image: image,
      thumbnail_image: image,
      swatch_image: image,
      base_image_label: p.name,
    };
  };
  const priced = (p: BaseProduct, v: BaseVariant, formula: boolean): Record<string, string> => {
    const sale = salePrice(p, v);
    const price = formula ? ((v.price * 1.085) / 100).toFixed(6) : dollars(v.price, 6);
    return {
      price,
      weight: v.weight.toFixed(6),
      qty: `${v.qty}.0000`,
      ...(sale !== null && p.sale
        ? { special_price: dollars(sale, 6), special_price_from_date: magentoDate(p.sale.from), special_price_to_date: magentoDate(p.sale.to) }
        : {}),
    };
  };

  let spanish = 0;
  for (const p of products) {
    if (p.variants.length === 1 && p.axes.length === 0) {
      const v = p.variants[0]!;
      rows.push(base(p, { sku: `SR-${p.code}`, product_type: "simple", visibility: "Catalog, Search", ...productFields(p), ...priced(p, v, false), additional_attributes: "", country_of_manufacture: "US" }));
    } else {
      // The variants as Magento holds them: an attribute code per axis.
      let axes = p.axes.map((a) => (a === "Color" && plant.shirtColour.has(p.name) ? "shirt_colour" : MAGENTO_CODE[a]!));
      let variants: { sku: string; values: string[]; v: BaseVariant }[] = p.variants.map((v) => ({ sku: v.sku, values: p.axes.map((a) => optionValue(v, a)), v }));
      if (plant.fourAxes.has(p.name)) {
        axes = ["color", "size", "torso_length", "volume"];
        const colors = [...new Set(p.variants.map((v) => optionValue(v, "Color")))];
        variants = [];
        let i = 0;
        for (const color of colors) for (const size of ["S", "M", "L"]) for (const torso of ["Regular", "Long"]) for (const volume of ["48L", "60L"]) {
          const v = p.variants[i % p.variants.length]!;
          variants.push({ sku: `SR-${p.code}-${color.slice(0, 3).toUpperCase()}-${size}-${torso[0]}-${volume}`, values: [color, size, torso, volume], v: { ...v, qty: (i * 7) % 11 } });
          i += 1;
        }
      }
      const labels = axes.map((code) => `${code}=${code === "shirt_colour" ? "Shirt Colour" : code === "torso_length" ? "Torso" : (Object.entries(MAGENTO_CODE).find(([, c]) => c === code)?.[0] ?? code)}`);
      const missing = plant.missingChildren.get(p.name) ?? 0;
      const formula = plant.formula.get(p.name) ?? 0;
      variants.forEach((child, i) => {
        if (i >= variants.length - missing) return;
        const pairs = axes.map((code, a) => `${code}=${child.values[a]}`).join(",");
        rows.push(
          base(p, {
            sku: child.sku,
            product_type: "simple",
            name: `${p.name}-${child.values.join("-")}`,
            visibility: "Not Visible Individually",
            url_key: slug(`${p.name} ${child.values.join(" ")}`),
            base_image: media(p),
            ...priced(p, child.v, i < formula),
            additional_attributes: pairs,
            country_of_manufacture: "US",
          }),
        );
      });
      rows.push(
        base(p, {
          sku: `SR-${p.code}`,
          product_type: "configurable",
          visibility: "Catalog, Search",
          ...productFields(p),
          weight: "",
          qty: "0.0000",
          additional_attributes: Object.entries(p.attributes).map(([k, v]) => `${k}=${v}`).join(","),
          configurable_variations: variants.map((c) => [`sku=${c.sku}`, ...axes.map((code, a) => `${code}=${c.values[a]}`)].join(",")).join("|"),
          configurable_variation_labels: labels.join(","),
        }),
      );
    }
    // A Spanish store view for the first products in a few categories.
    if (SPANISH_LEAF[p.leaf] && spanish < 18 && p.n % 2 === 1) {
      spanish += 1;
      rows.push({ sku: `SR-${p.code}`, store_view_code: "es_mx", attribute_set_code: ATTRIBUTE_SET[p.group] ?? "Default", product_type: p.axes.length ? "configurable" : "simple", name: `${SPANISH_LEAF[p.leaf]} ${p.name}` });
    }
  }

  // MB2: the outlet website sells its own cap under the same url_key.
  const cap = named.get("Logo Cap")!;
  rows.push(base(cap, { sku: "SR-LGC-OUTLET", product_type: "simple", visibility: "Catalog, Search", ...productFields(cap), name: "Logo Cap (Outlet)", product_websites: "outlet", ...priced(cap, { ...cap.variants[0]!, price: 1800 }, false), country_of_manufacture: "US" }));

  // MW1: hidden simples whose configurable was deleted years ago.
  const orphans: [string, string, number][] = [["SR-MC1-OLV-S", "Merino Crew 150-Olive-S", 6900], ["SR-MC1-OLV-M", "Merino Crew 150-Olive-M", 6900], ["SR-MC1-OLV-L", "Merino Crew 150-Olive-L", 6900], ["SR-RTC-RST", "Ridge Trucker Cap-Rust", 2800], ["SR-RTC-OCH", "Ridge Trucker Cap-Ochre", 2800], ["SR-BSN-2P-MOS", "Basin Tent-2P-Moss", 28900]];
  for (const [sku, name, price] of orphans) {
    rows.push(base(products[0]!, { sku, product_type: "simple", name, visibility: "Not Visible Individually", url_key: slug(name), price: dollars(price, 6), weight: "0.500000", qty: "2.0000", country_of_manufacture: "US" }));
  }

  // Two bundles: set aside (they need an app or a rebuild in Shopify).
  for (const [sku, name, parts] of [["SR-BND-KITCHEN", "Camp Kitchen Bundle", ["SR-PPS", "SR-TMG", "SR-FSS"]], ["SR-BND-OVERNIGHT", "Overnight Starter Bundle", ["SR-SQF", "SR-CNS"]]] as const) {
    rows.push(
      base(products[0]!, {
        sku,
        product_type: "bundle",
        categories: "Default Category/Camp/Cookware",
        name,
        visibility: "Catalog, Search",
        url_key: slug(name),
        bundle_price_type: "dynamic",
        bundle_sku_type: "dynamic",
        bundle_price_view: "Price range",
        bundle_weight_type: "dynamic",
        bundle_shipment_type: "together",
        bundle_values: parts.map((s, i) => `name=Part ${i + 1},type=select,required=1,sku=${s},price=0.0000,default=1,default_qty=1.0000,price_type=fixed`).join("|"),
      }),
    );
  }
  return csv(MAGENTO_HEADERS, rows);
}

/** "2026-11-01" as Magento's US admin writes it: 11/1/26. */
function magentoDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${m}/${d}/${String(y).slice(2)}`;
}

// ---------------------------------------------------------------------------
// WooCommerce (spec 10.3): the built-in exporter's default columns with
// "export custom meta" ticked. No SEO plugin's meta columns: the store's own
// meta key is the only one (and no real plugin is named in the file). The story told on the page: the owner opened
// the export in a spreadsheet to fix a few prices and saved it.

const WOO_HEADERS = [
  "ID", "Type", "SKU", "GTIN, UPC, EAN, or ISBN", "Name", "Published", "Is featured?", "Visibility in catalog", "Short description", "Description", "Date sale price starts", "Date sale price ends",
  "Tax status", "Tax class", "In stock?", "Stock", "Low stock amount", "Backorders allowed?", "Sold individually?", "Weight (lbs)", "Length (in)", "Width (in)", "Height (in)", "Allow customer reviews?",
  "Purchase note", "Sale price", "Regular price", "Categories", "Tags", "Shipping class", "Images", "Download limit", "Download expiry days", "Parent", "Grouped products", "Upsells", "Cross-sells",
  "External URL", "Button text", "Position", "Attribute 1 name", "Attribute 1 value(s)", "Attribute 1 visible", "Attribute 1 global", "Attribute 1 default", "Attribute 2 name", "Attribute 2 value(s)",
  "Attribute 2 visible", "Attribute 2 global", "Attribute 3 name", "Attribute 3 value(s)", "Attribute 3 visible", "Attribute 3 global", "Meta: _sego_fit_notes",
];

const WOO_PARENT: Readonly<Record<string, string>> = { Wear: "Clothing", Trail: "Trail", Camp: "Camping", Packs: "Packs", Climb: "Climbing" };

function woocommerce(products: readonly BaseProduct[]): string {
  const rows: Record<string, string>[] = [];
  const plant = {
    // WT1: WordPress keeps some titles encoded.
    entities: new Set(["Pots & Pans Set", "Cup & Bowl Set", "Fork & Spoon Set", "Women's Ridgeline Fleece", "Women's Canyon Pack"]),
    // WT2: size values typed with a trailing space.
    trailing: new Set(["Monsoon Rain Shell", "Cloudburst Jacket", "Wasatch Storm Shell"]),
    // WT3: a page-builder plugin's shortcodes.
    shortcodes: new Set(products.filter((p) => p.leaf === "Rain Jackets" || p.leaf === "Fleece").slice(0, 15).map((p) => p.name)),
    // WT4: "notify" is the exporter's own value for "allow, but tell the customer".
    notify: new Set([...products.filter((p) => p.leaf === "Tents").map((p) => p.name), ...products.filter((p) => p.leaf === "Cookware").slice(0, 8).map((p) => p.name)]),
    // WB2: the only products with a GTIN; the spreadsheet wrote them in E-notation.
    gtin: new Set(["Ridge 400 Headlamp", "Basin 250 Headlamp", "Squeeze Filter", "Gravity Filter 4L", "Pump Filter"]),
    // WB3: variations left without a regular price.
    unpriced: new Set(["Desert Sun Hat", "Canyon Bucket Hat", "Wool Watch Cap"]),
    // WA2: socks sold by height, the store's own attribute.
    sockHeight: new Set(["Hiker Crew Sock", "Canyon Light Sock", "Merino Ankle Sock"]),
    // WA3 and WA4: categories typed by hand.
    paths: new Map<string, string>([
      ...products.filter((p) => p.leaf === "Sleeping Pads").map((p) => [p.name, "Camping > Sleeping pad"] as const),
      ...["Trail Hydration Pack", "Rim Hydration Vest", "Hydration Reservoir 3L"].map((n) => [n, "Trail > Hydration"] as const),
    ]),
  };
  const encode = (name: string) => (plant.entities.has(name) ? name.replace(/&/g, "&amp;").replace(/'/g, "&#039;") : name);
  const describe = (p: BaseProduct) => (plant.shortcodes.has(p.name) ? `[vc_row][vc_column]${p.description}[/vc_column][/vc_row]` : p.description).replace(/\n/g, "\\n");
  const image = (p: BaseProduct) => `https://shop.segoridge.example/wp-content/uploads/2026/10/${p.image}`;
  const sale = (p: BaseProduct, v: BaseVariant): Record<string, string> => {
    const s = salePrice(p, v);
    return s !== null && p.sale ? { "Sale price": dollars(s, 2), "Date sale price ends": usDate(p.sale.to) } : {};
  };
  const common = (p: BaseProduct) => ({
    Published: "1",
    "Is featured?": "0",
    "Visibility in catalog": "visible",
    "Tax status": "taxable",
    "In stock?": "1",
    "Backorders allowed?": plant.notify.has(p.name) ? "notify" : "0",
    "Sold individually?": "0",
    "Allow customer reviews?": "1",
  });
  const parentFields = (p: BaseProduct) => ({
    ...common(p),
    Name: encode(p.name),
    Description: describe(p),
    Categories: plant.paths.get(p.name) ?? `${WOO_PARENT[p.group]} > ${p.leaf}`,
    Tags: p.leaf.toLowerCase(),
    Images: image(p),
    "Meta: _sego_fit_notes": p.group === "Wear" ? (p.n % 3 === 0 ? "Runs large; size down." : "True to size.") : "",
    Position: "0",
  });
  // How a spreadsheet shows (and then saves) a 12-digit number: six significant digits in E-notation.
  const gtinOf = (v: BaseVariant) => Number(v.barcode).toExponential(5).replace(/\.?0+e/, "e").replace("e+", "E+");

  for (const p of products) {
    const id = 3000 + p.n * 40;
    if (p.axes.length === 0) {
      const v = p.variants[0]!;
      rows.push({
        ID: String(id),
        Type: "simple",
        SKU: `SR-${p.code}`,
        "GTIN, UPC, EAN, or ISBN": plant.gtin.has(p.name) ? gtinOf(v) : "",
        ...parentFields(p),
        Stock: String(v.qty),
        "Weight (lbs)": String(v.weight),
        "Regular price": dollars(v.price, 2),
        ...sale(p, v),
      });
      continue;
    }
    let axes = [...p.axes];
    let variants = p.variants.map((v) => ({ v, values: p.axes.map((a) => optionValue(v, a)), sku: v.sku }));
    if (plant.sockHeight.has(p.name)) {
      axes = ["Sock height", "Size"];
      variants = ["Crew", "Ankle", "Quarter"].flatMap((height, h) => ["M", "L"].map((size, s) => ({ v: p.variants[(h * 2 + s) % p.variants.length]!, values: [height, size], sku: `SR-${p.code}-${height.toUpperCase()}-${size}` })));
    }
    const anyColor = p.name === "Camp Beanie";
    const attrs: Record<string, string> = {};
    axes.forEach((axis, a) => {
      const values = [...new Set(variants.map((x) => x.values[a]!))];
      attrs[`Attribute ${a + 1} name`] = axis;
      attrs[`Attribute ${a + 1} value(s)`] = values.join(", ");
      attrs[`Attribute ${a + 1} visible`] = "1";
      attrs[`Attribute ${a + 1} global`] = axis === "Sock height" ? "0" : "1";
    });
    rows.push({ ID: String(id), Type: "variable", SKU: `SR-${p.code}`, ...parentFields(p), "Weight (lbs)": String(p.variants[0]!.weight), ...attrs });
    // WW1: the beanie has one variation for "any colour".
    const listed = anyColor ? [variants[0]!] : variants;
    listed.forEach((x, i) => {
      const values = axes.map((axis, a) => (anyColor && axis === "Color" ? "" : plant.trailing.has(p.name) && axis === "Size" ? `${x.values[a]} ` : x.values[a]!));
      const shown = values.filter(Boolean).join(", ");
      const va: Record<string, string> = {};
      axes.forEach((axis, a) => {
        va[`Attribute ${a + 1} name`] = axis;
        va[`Attribute ${a + 1} value(s)`] = values[a]!;
        va[`Attribute ${a + 1} global`] = axis === "Sock height" ? "0" : "1";
      });
      rows.push({
        ID: String(id + 1 + i),
        Type: "variation",
        SKU: anyColor ? `SR-${p.code}-ANY` : x.sku,
        "GTIN, UPC, EAN, or ISBN": plant.gtin.has(p.name) ? gtinOf(x.v) : "",
        Name: `${encode(p.name)}${shown ? ` - ${shown}` : ""}`,
        ...common(p),
        Description: "",
        Stock: String(x.v.qty),
        "Weight (lbs)": String(x.v.weight),
        "Regular price": plant.unpriced.has(p.name) && i % 4 !== 0 ? "" : dollars(x.v.price, 2),
        ...(plant.unpriced.has(p.name) && i % 4 !== 0 ? {} : sale(p, x.v)),
        "Tax class": "parent",
        Parent: `id:${id}`,
        Position: String(i + 1),
        ...va,
      });
    });
  }

  // WB1: a second sock sold under the same name; Woo's CSV has no slug, so both get one handle.
  rows.push({ ID: "9001", Type: "simple", SKU: "SR-TRS-ANKLE", Name: "Trail Runner Sock", ...common(products[0]!), "Backorders allowed?": "0", Description: "<p>The ankle cut of our trail sock.</p>", Stock: "30", "Weight (lbs)": "0.1", "Regular price": "16.00", Categories: "Trail > Socks", Images: "https://shop.segoridge.example/wp-content/uploads/2026/10/trail-runner-ankle.jpg", Position: "0" });

  // WB5: the gaiter has "any colour" variations and one explicit colour that repeats one of them.
  const gaiter = { ...common(products[0]!), "Backorders allowed?": "0", Categories: "Trail > Socks", Images: "https://shop.segoridge.example/wp-content/uploads/2026/10/trail-gaiter.jpg" };
  rows.push({ ID: "9010", Type: "variable", SKU: "SR-GTR", Name: "Trail Gaiter", ...gaiter, Description: "<p>Keeps sand out of your shoes.</p>", "Weight (lbs)": "0.2", Position: "0", "Attribute 1 name": "Color", "Attribute 1 value(s)": "Sage, Sand", "Attribute 1 visible": "1", "Attribute 1 global": "1", "Attribute 2 name": "Size", "Attribute 2 value(s)": "S-M, L-XL", "Attribute 2 visible": "1", "Attribute 2 global": "1" });
  [["", "S-M", "SR-GTR-SM"], ["", "L-XL", "SR-GTR-LXL"], ["Sage", "S-M", "SR-GTR-SAG-SM"]].forEach(([color, size, sku], i) =>
    rows.push({ ID: String(9011 + i), Type: "variation", SKU: sku!, Name: `Trail Gaiter - ${[color, size].filter(Boolean).join(", ")}`, ...gaiter, Stock: "10", "Weight (lbs)": "0.2", "Regular price": "24.00", "Tax class": "parent", Parent: "id:9010", Position: String(i + 1), "Attribute 1 name": "Color", "Attribute 1 value(s)": color!, "Attribute 1 global": "1", "Attribute 2 name": "Size", "Attribute 2 value(s)": size!, "Attribute 2 global": "1" }),
  );

  // WB4: six variations whose parent was merged away; the file still points at it.
  ["XS", "S", "M", "L", "XL", "XXL"].forEach((size, i) =>
    rows.push({ ID: String(2291 + i), Type: "variation", SKU: `SR-WRF-JUN-${size}`, Name: `Women's Ridgeline Fleece - Juniper, ${size}`, ...common(products[0]!), "Backorders allowed?": "0", Stock: "4", "Weight (lbs)": "0.7", "Regular price": "89.00", "Tax class": "parent", Parent: "id:2290", Position: String(i + 1), "Attribute 1 name": "Color", "Attribute 1 value(s)": "Juniper", "Attribute 1 global": "1", "Attribute 2 name": "Size", "Attribute 2 value(s)": size, "Attribute 2 global": "1" }),
  );

  // A grouped product: set aside (its products come in on their own).
  rows.push({ ID: "9020", Type: "grouped", SKU: "SR-KITCHEN-KIT", Name: "Camp Kitchen Kit", ...common(products[0]!), "Backorders allowed?": "0", Categories: "Camping > Cookware", "Grouped products": "SR-PPS, SR-TMG, SR-FSS", Position: "0" });

  return csv(WOO_HEADERS, rows, true);
}

// ---------------------------------------------------------------------------
// BigCommerce modern export (spec 10.4; gate G1): a Product row, then its
// Variant rows, then its Image (and Video) rows. Settings shown on the page:
// weight unit lb, the category and brand lists pasted, Retail Price as
// compare-at = yes.

const BIGCOMMERCE_HEADERS = "Item,ID,Name,Type,SKU,Options,Inventory Tracking,Current Stock,Low Stock,Price,Cost Price,Retail Price,Sale Price,Brand ID,Channels,Categories,Description,Custom Fields,Page Title,Product URL,Meta Description,Search Keywords,Meta Keywords,Bin Picking Number,UPC/EAN,Global Trade Number,Manufacturer Part Number,Free Shipping,Fixed Shipping Cost,Weight,Width,Height,Depth,Is Visible,Is Featured,Warranty,Tax Class,Product Condition,Show Product Condition,Sort Order,Variant Image URL,Internal Image URL (Export),Image URL (Import),Image Description,Image is Thumbnail,Image Sort Order,YouTube ID,Video Title,Video Description,Video Sort Order".split(",");

const SWATCH: Readonly<Record<string, string>> = { Sage: "#8A9A5B", "Slickrock Red": "#A4442B", "Basin Blue": "#3E6E8E", Juniper: "#4F6F52", Sand: "#C2B280", Charcoal: "#36454F" };
const BRAND_ID: Readonly<Record<string, string>> = { "Sego Ridge Trail": "7", "Sego Ridge Camp": "8", "Sego Ridge Canyon": "9" };

/** The store's category ids, as the control panel lists them (the reader's `category_names` setting). */
export function bigcommerceCategories(products: readonly BaseProduct[]): Map<string, number> {
  const ids = new Map<string, number>();
  const paths = [...new Set(products.map((p) => `Shop All/${MAGENTO_PATH[p.group]}/${p.leaf}`)), "Shop All/Camp/Camp Stove", "Shop All/Climb/Canyoneering"];
  paths.forEach((path, i) => ids.set(path, 20 + i));
  return ids;
}

function bigcommerce(products: readonly BaseProduct[]): string {
  const rows: Record<string, string>[] = [];
  const categories = bigcommerceCategories(products);
  const plant = {
    // BT1: names typed with a doubled space.
    spaced: new Set(products.filter((p) => p.n % 7 === 3).slice(0, 19).map((p) => p.name)),
    // BT2: the same custom field name used for each bullet.
    features: new Set(products.filter((p) => p.leaf === "Tents" || p.leaf === "Backpacks").map((p) => p.name)),
    // BT3: descriptions pasted through the editor with inline styles.
    styled: new Set(products.filter((p) => p.n % 4 === 1).slice(0, 30).map((p) => p.name)),
    // Videos on a few products: set aside (Shopify's product import has no place for them).
    videos: new Set(["Basin Tent", "Slickrock Tent", "Canyon Trekking Pack", "Juniper 15 Bag", "Monsoon Rain Shell"]),
    // BB1: the pant also comes in three fits.
    fits: "Slickrock Pant",
    // BW1: an MSRP left at the price.
    retailAtPrice: new Set(["Desert Sun Hat", "Canyon Bucket Hat", "Liner Sock", "Titanium Mug"]),
    // BW2: "coming soon" products, hidden, priced 0.00.
    comingSoon: new Set(["Ridge 400 Headlamp", "Night Hike Headlamp"]),
    // BW3: two barcodes typed with one digit wrong.
    typo: new Set([products.find((p) => p.name === "Basin Tent")!.variants[1]!.sku, "SR-ULS"]),
    // BA1 and BA2: categories the store made up.
    paths: new Map<string, string>([
      ...["Canyon Harness", "Rappel Seat Harness", "Canyon Static Rope", "Slot Rappel Rope"].map((n) => [n, "Shop All/Climb/Canyoneering"] as const),
      ...["Canister Stove", "Basin Two-Burner Stove", "Ultralight Stove", "Liquid Fuel Stove", "Wind Shield Stove"].map((n) => [n, "Shop All/Camp/Camp Stove"] as const),
    ]),
  };
  const fill = (p: BaseProduct) => (p.leaf === "Sleeping Bags" ? (p.variants[0]!.price > 25000 ? "800" : "650") : "");
  const typoed = (code: string) => `${code.slice(0, 10)}${(Number(code[10]) + 3) % 10}${code[11]}`;
  let variantId = 1000;
  let imageId = 9000;
  for (const p of products) {
    const id = 100 + p.n;
    const fields: { name: string; value: string }[] = [];
    if (plant.features.has(p.name)) for (const f of ["Freestanding", "Two doors", "Taped seams", "Lifetime warranty"].slice(0, 2 + (p.n % 3))) fields.push({ name: "Feature", value: f });
    if (fill(p)) fields.push({ name: "Fill Power", value: fill(p) });
    const comingSoon = plant.comingSoon.has(p.name);
    const single = p.axes.length === 0;
    const v0 = p.variants[0]!;
    const description = plant.styled.has(p.name) ? p.description.replace(/<p>/g, '<p style="font-family: Arial, sans-serif; color: #333333;">') : p.description;
    const retail = plant.retailAtPrice.has(p.name) ? dollars(v0.price, 2) : p.n % 5 === 0 ? dollars(v0.price + 2000, 2) : "0.00";
    rows.push({
      Item: "Product",
      ID: String(id),
      Name: plant.spaced.has(p.name) ? p.name.replace(" ", "  ") : p.name,
      Type: "physical",
      SKU: `SR-${p.code}`,
      "Inventory Tracking": single ? "product" : "variant",
      "Current Stock": single ? String(v0.qty) : "0",
      "Low Stock": "0",
      Price: comingSoon ? "0.00" : dollars(v0.price, 2),
      "Cost Price": dollars(Math.round(v0.price * 0.48), 2),
      "Retail Price": comingSoon ? "0.00" : retail,
      "Sale Price": (() => {
        const s = salePrice(p, v0);
        // BigCommerce has no sale window in the export: only sales on now, and only on single products here.
        return single && s !== null && p.sale && p.sale.to >= "2026-11-18" ? dollars(s, 2) : "0.00";
      })(),
      "Brand ID": BRAND_ID[p.label]!,
      Channels: "1",
      Categories: String(categories.get(plant.paths.get(p.name) ?? `Shop All/${MAGENTO_PATH[p.group]}/${p.leaf}`)),
      Description: description,
      "Custom Fields": fields.length ? JSON.stringify(fields.map((f, i) => ({ id: id * 10 + i, name: f.name, value: f.value }))) : "",
      "Page Title": `${p.name} | Sego Ridge`,
      "Product URL": `/${p.slug}/`,
      "Meta Description": p.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 150),
      "Search Keywords": p.leaf.toLowerCase(),
      "Bin Picking Number": "0",
      "UPC/EAN": single ? (plant.typo.has(`SR-${p.code}`) ? typoed(v0.barcode) : v0.barcode) : "",
      "Free Shipping": "FALSE",
      "Fixed Shipping Cost": "0.00",
      Weight: v0.weight.toFixed(2),
      Width: "0.00",
      Height: "0.00",
      Depth: "0.00",
      "Is Visible": comingSoon ? "FALSE" : "TRUE",
      "Is Featured": "FALSE",
      "Tax Class": "0",
      "Product Condition": "New",
      "Show Product Condition": "FALSE",
      "Sort Order": "0",
    });
    if (!single) {
      let variants = p.variants.map((v) => ({ v, opts: [...v.options], sku: v.sku }));
      if (p.name === plant.fits) variants = variants.flatMap((x) => ["Regular", "Slim", "Relaxed"].map((fit) => ({ v: x.v, opts: [...x.opts, ["Fit", fit] as const], sku: `${x.sku}-${fit.slice(0, 3).toUpperCase()}` })));
      for (const x of variants) {
        variantId += 1;
        const options = x.opts.map(([name, value]) => (name === "Color" ? `Type=Swatch|Name=Color|Value=${value}[${SWATCH[value] ?? "#999999"}]` : `Type=Rectangle|Name=${name}|Value=${value}`)).join("");
        rows.push({
          Item: "Variant",
          ID: String(variantId),
          SKU: x.sku,
          Options: options,
          "Current Stock": String(x.v.qty),
          "Low Stock": "0",
          Price: comingSoon ? "" : x.v.price === v0.price ? "" : dollars(x.v.price, 2),
          "Cost Price": "0.00",
          "Bin Picking Number": "0",
          "UPC/EAN": plant.typo.has(x.sku) ? typoed(x.v.barcode) : x.v.barcode,
          "Free Shipping": "FALSE",
          Weight: x.v.weight === v0.weight ? "" : x.v.weight.toFixed(2),
        });
      }
    }
    for (const [i, file] of [p.image, ...(p.n % 3 === 0 ? [p.image.replace(".jpg", "-detail.jpg")] : [])].entries()) {
      imageId += 1;
      rows.push({
        Item: "Image",
        ID: String(imageId),
        "Internal Image URL (Export)": `https://cdn.segoridge.example/s-sr2026/products/${id}/images/${imageId}/${file.replace(".jpg", "")}.1763460000.1280.1280.jpg?c=1`,
        "Image Description": i === 0 ? p.name : `${p.name}, detail`,
        "Image is Thumbnail": i === 0 ? "TRUE" : "FALSE",
        "Image Sort Order": String(i),
      });
    }
    if (plant.videos.has(p.name)) rows.push({ Item: "Video", ID: String(70 + p.n), "YouTube ID": `sr${p.code.toLowerCase()}2026`, "Video Title": `${p.name} in the field`, "Video Sort Order": "0" });
  }
  return csv(BIGCOMMERCE_HEADERS, rows);
}

/** The reader settings each export is read with, as the walkthrough's first stage shows them. */
export function exportSettings(products = baseCatalog()): Record<GeneratedExport["platform"], Record<string, string>> {
  const categories = bigcommerceCategories(products);
  return {
    magento2: { weight_unit: "lbs", media_base_url: "https://shop.segoridge.example/media/catalog/product", as_of: "2026-11-18" },
    woocommerce: { vendor: "Sego Ridge Outfitters", source_site_url: "https://shop.segoridge.example", as_of: "2026-11-18" },
    bigcommerce: {
      weight_unit: "lb",
      category_names: [...categories].map(([path, id]) => `${id}, ${path}`).join("\n"),
      brand_names: Object.entries(BRAND_ID).map(([name, id]) => `${id}, ${name}`).join("\n"),
      retail_as_compare_at: "yes",
      as_of: "2026-11-18",
    },
  };
}

export const FIXTURE_FILES = {
  magento2: "catalog_product_20261118_093012.csv",
  woocommerce: "wc-product-export-18-11-2026-1794993000.csv",
  bigcommerce: "products-2026-11-18.csv",
} as const;

/** The three exports, from the base catalog and its seed. */
export function generateExports(products = baseCatalog()): GeneratedExport[] {
  return [
    { platform: "magento2", file: FIXTURE_FILES.magento2, text: magento(products) },
    { platform: "woocommerce", file: FIXTURE_FILES.woocommerce, text: woocommerce(products) },
    { platform: "bigcommerce", file: FIXTURE_FILES.bigcommerce, text: bigcommerce(products) },
  ];
}

export { upc };
