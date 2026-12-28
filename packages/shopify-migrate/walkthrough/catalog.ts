/**
 * THE SAMPLE STORE'S BASE CATALOG (spec 10.1): Sego Ridge Outfitters, an
 * invented Utah outdoor-gear shop. House labels only, no real brands, people
 * or orders; links only under *.segoridge.example (RFC 2606, never a real
 * site); barcodes only UPC-A starting with 2 (GS1 restricted circulation, so
 * no code belongs to a real product); prices in USD cents.
 *
 * One catalog, three exports: generate.ts writes it in each platform's own
 * format and plants that export's breaks. Everything here is fixed or comes
 * from the seeded generator, so the same seed always makes the same store.
 */

export const STORE = { name: "Sego Ridge Outfitters", domain: "shop.segoridge.example" } as const;
export const SEED = 20261118;

export type HouseLabel = "Sego Ridge Trail" | "Sego Ridge Camp" | "Sego Ridge Canyon";

export interface BaseVariant {
  /** Index within its product, from 0. */
  readonly index: number;
  /** Option name → value, in the product's axis order. */
  readonly options: readonly (readonly [string, string])[];
  readonly sku: string;
  readonly barcode: string;
  /** Cents. */
  readonly price: number;
  /** Pounds, two decimals. */
  readonly weight: number;
  readonly qty: number;
}

export interface BaseProduct {
  /** A stable number per product, from 1 (source ids are built from it). */
  readonly n: number;
  readonly code: string;
  readonly name: string;
  readonly slug: string;
  readonly label: HouseLabel;
  /** The shop's own two-level category ("Camp", "Tents"). */
  readonly group: string;
  readonly leaf: string;
  readonly description: string;
  readonly axes: readonly string[];
  readonly variants: readonly BaseVariant[];
  /** A sale on every variant: cents off, and its window. */
  readonly sale: { readonly percentOff: number; readonly from: string; readonly to: string } | null;
  /** Store-specific facts a platform keeps in its own custom fields. */
  readonly attributes: Readonly<Record<string, string>>;
  readonly image: string;
}

/** mulberry32: small, fast and the same everywhere. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function slug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** A UPC-A with number system 2 and a check digit that holds. */
export function upc(n: number): string {
  const body = `2${String(n).padStart(10, "0")}`;
  const digits = body.split("").map(Number).reverse();
  const sum = digits.reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

const COLORS = ["Sage", "Slickrock Red", "Basin Blue", "Juniper", "Sand", "Charcoal"] as const;
const COLOR_CODE: Readonly<Record<string, string>> = { Sage: "SAG", "Slickrock Red": "SRR", "Basin Blue": "BBL", Juniper: "JUN", Sand: "SND", Charcoal: "CHR" };

interface Family {
  readonly group: string;
  readonly leaf: string;
  readonly label: HouseLabel;
  /** Name, code, price in dollars, weight in pounds. */
  readonly items: readonly (readonly [string, string, number, number])[];
  /** Axis name → its values; the colours are picked per product. */
  readonly axes: readonly (readonly [string, readonly string[] | number])[];
  readonly blurb: string;
  readonly attributes?: (i: number) => Record<string, string>;
}

const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

/** 84 products with variants, then 56 single products. */
const FAMILIES: readonly Family[] = [
  {
    group: "Wear", leaf: "Rain Jackets", label: "Sego Ridge Trail", axes: [["Color", 3], ["Size", SIZES]],
    blurb: "A seam-taped shell for monsoon afternoons on the plateau.",
    items: [["Monsoon Rain Shell", "MRS", 189, 0.9], ["Cloudburst Jacket", "CBJ", 149, 0.8], ["Wasatch Storm Shell", "WSS", 229, 1.0], ["Escalante Rain Jacket", "ERJ", 169, 0.9], ["Kolob Packable Shell", "KPS", 129, 0.6], ["Paria Rain Anorak", "PRA", 139, 0.7], ["Sevier Rain Parka", "SRP", 199, 1.2], ["Boulder Wind Shell", "BWS", 99, 0.4]],
  },
  {
    group: "Wear", leaf: "Fleece", label: "Sego Ridge Trail", axes: [["Color", 3], ["Size", SIZES]],
    blurb: "Grid fleece that breathes on the climb and holds warmth at camp.",
    items: [["Ridgeline Fleece", "RLF", 89, 0.8], ["Women's Ridgeline Fleece", "WRF", 89, 0.7], ["Basin Fleece Pullover", "BFP", 79, 0.7], ["Juniper Grid Fleece", "JGF", 99, 0.6], ["Cedar Mesa Hoodie", "CMH", 109, 0.9], ["Boulder Fleece Vest", "BFV", 69, 0.5], ["Piñon Fleece Jacket", "PFJ", 119, 1.0], ["Hoodoo High Pile", "HHP", 129, 1.1]],
  },
  {
    group: "Wear", leaf: "Base Layers", label: "Sego Ridge Trail", axes: [["Color", 3], ["Size", ["XS", "S", "M", "L", "XL"]]],
    blurb: "Merino next to skin, for cold mornings and long days.",
    items: [["Merino Crew 150", "MC1", 69, 0.3], ["Merino Crew 250", "MC2", 85, 0.4], ["Merino Quarter-Zip", "MQZ", 95, 0.4], ["Merino Bottoms", "MBT", 75, 0.3], ["Desert Sun Hoody", "DSH", 59, 0.3], ["Sego Logo Tee", "SLT", 32, 0.3], ["Slickrock Trail Tee", "STT", 36, 0.3], ["Canyon Country Tee", "CCT", 32, 0.3]],
  },
  {
    group: "Trail", leaf: "Socks", label: "Sego Ridge Trail", axes: [["Color", 2], ["Size", ["S", "M", "L", "XL"]]],
    blurb: "Cushioned where it counts, thin where it doesn't.",
    items: [["Trail Runner Sock", "TRS", 18, 0.1], ["Hiker Crew Sock", "HCS", 22, 0.1], ["Canyon Light Sock", "CLS", 16, 0.1], ["Merino Ankle Sock", "MAS", 17, 0.1], ["Summit Mountaineering Sock", "SMS", 28, 0.2], ["Liner Sock", "LNS", 12, 0.1]],
  },
  {
    group: "Trail", leaf: "Hats", label: "Sego Ridge Trail", axes: [["Color", 4]],
    blurb: "Shade for the slickrock and warmth for the rim.",
    items: [["Desert Sun Hat", "DSN", 38, 0.2], ["Ridge Trucker Cap", "RTC", 28, 0.2], ["Camp Beanie", "CBN", 26, 0.1], ["Canyon Bucket Hat", "CBH", 34, 0.2], ["Wool Watch Cap", "WWC", 30, 0.1], ["Sego Logo Cap", "SLC", 26, 0.2]],
  },
  {
    group: "Camp", leaf: "Tents", label: "Sego Ridge Camp", axes: [["Capacity", ["1P", "2P", "3P"]], ["Color", 2]],
    blurb: "Freestanding, two doors, and a fly that sheds desert wind.",
    items: [["Basin Tent", "BSN", 289, 4.2], ["Slickrock Tent", "SLK", 349, 3.8], ["Mesa Ultralight Tent", "MUL", 429, 2.4], ["Arch Dome Tent", "ARC", 249, 5.1], ["Hoodoo Trekking Tent", "HDT", 319, 3.1], ["Desert Shade Tent", "DST", 199, 4.6]],
  },
  {
    group: "Camp", leaf: "Sleeping Bags", label: "Sego Ridge Camp", axes: [["Length", ["Regular", "Long"]], ["Color", 2]],
    blurb: "Rated honestly, packed small.",
    attributes: (i) => ({ temp_rating: ["15°F", "30°F", "0°F", "40°F", "20°F", "30°F", "45°F"][i] ?? "30°F" }),
    items: [["Juniper 15 Bag", "J15", 289, 2.6], ["Juniper 30 Bag", "J30", 229, 2.1], ["Alpine Down Bag", "ADB", 449, 2.3], ["Canyon Synthetic Bag", "CSB", 159, 3.2], ["Summer Quilt", "SQT", 189, 1.4], ["Winter Mummy Bag", "WMB", 399, 3.4], ["Kids Camp Bag", "KCB", 89, 2.0]],
  },
  {
    group: "Camp", leaf: "Sleeping Pads", label: "Sego Ridge Camp", axes: [["Length", ["Regular", "Long"]], ["Color", 2]],
    blurb: "Insulated air that packs to the size of a water bottle.",
    items: [["Slickrock Air Pad", "SAP", 149, 1.0], ["Basin Foam Pad", "BFM", 49, 0.9], ["Mesa Insulated Pad", "MIP", 179, 1.2], ["Canyon Self-Inflating Pad", "CSI", 119, 2.1], ["Ultralight Air Pad", "UAP", 199, 0.8], ["Car Camp Pad", "CCP", 139, 3.5]],
  },
  {
    group: "Packs", leaf: "Backpacks", label: "Sego Ridge Canyon", axes: [["Volume", ["36L", "48L", "60L"]], ["Size", ["S", "M", "L"]], ["Color", 2]],
    blurb: "A frame that carries the water a dry canyon asks for.",
    items: [["Canyon Trekking Pack", "CTP", 239, 3.6], ["Escalante Thru Pack", "ETP", 289, 3.9], ["Kolob Backpack", "KBP", 219, 3.4], ["Paria Overnight Pack", "POP", 199, 3.1], ["Wasatch Expedition Pack", "WEP", 329, 4.4], ["Women's Canyon Pack", "WCP", 239, 3.5], ["Mesa Lightweight Pack", "MLP", 259, 2.6], ["Ridge Hauler Pack", "RHP", 309, 4.8]],
  },
  {
    group: "Packs", leaf: "Daypacks", label: "Sego Ridge Canyon", axes: [["Volume", ["18L", "24L"]], ["Color", 3]],
    blurb: "Room for layers, lunch and three liters.",
    items: [["Slot Canyon Daypack", "SCD", 89, 1.3], ["Piñon Daypack", "PDP", 79, 1.1], ["Ridge Runner Daypack", "RRD", 99, 1.2], ["Summit Daypack", "SDP", 109, 1.4], ["Trail Hydration Pack", "THP", 119, 1.2], ["Rim Hydration Vest", "RHV", 129, 0.9]],
  },
  {
    group: "Trail", leaf: "Trekking Poles", label: "Sego Ridge Trail", axes: [["Length", ["Regular", "Long"]], ["Color", 2]],
    blurb: "Flick-lock poles that take a fall and keep going.",
    items: [["Ridge Carbon Poles", "RCP", 159, 1.0], ["Basin Aluminum Poles", "BAP", 89, 1.2], ["Folding Trail Poles", "FTP", 129, 0.9], ["Canyon Cork Poles", "CCK", 119, 1.1]],
  },
  {
    group: "Climb", leaf: "Climbing Harnesses", label: "Sego Ridge Canyon", axes: [["Size", ["XS", "S", "M", "L", "XL"]]],
    blurb: "Built for wet rappels and long approaches.",
    items: [["Canyon Harness", "CNH", 79, 0.9], ["Sport Harness", "SPH", 69, 0.8], ["Alpine Harness", "ALH", 89, 0.6], ["Rappel Seat Harness", "RSH", 99, 1.1]],
  },
  {
    group: "Climb", leaf: "Climbing Ropes", label: "Sego Ridge Canyon", axes: [["Length", ["40 m", "60 m", "70 m"]]],
    blurb: "Low-stretch rope for canyon descents.",
    items: [["Canyon Static Rope", "CSR", 159, 8.5], ["Slot Rappel Rope", "SRR", 189, 7.9], ["Dynamic Sport Rope", "DSR", 219, 9.2]],
  },
  {
    group: "Camp", leaf: "Headlamps", label: "Sego Ridge Camp", axes: [["Color", 3]],
    blurb: "Bright enough for the trail, red light for camp.",
    items: [["Ridge 400 Headlamp", "RH4", 49, 0.2], ["Basin 250 Headlamp", "BH2", 35, 0.2], ["Night Hike Headlamp", "NHH", 59, 0.2], ["Slickrock Headlamp", "SHL", 45, 0.2]],
  },
  {
    group: "Wear", leaf: "Hiking Pants", label: "Sego Ridge Trail", axes: [["Color", 2], ["Waist", ["30", "32", "34", "36"]], ["Inseam", ["30", "32"]]],
    blurb: "Stretch canvas that shrugs off sandstone.",
    items: [["Slickrock Pant", "SKP", 89, 0.9]],
  },
];

const SINGLES: readonly Family[] = [
  { group: "Camp", leaf: "Camping Stoves", label: "Sego Ridge Camp", axes: [], blurb: "Boils a liter in under four minutes.", items: [["Canister Stove", "CNS", 59, 0.3], ["Basin Two-Burner Stove", "B2B", 139, 9.8], ["Ultralight Stove", "ULS", 45, 0.2], ["Liquid Fuel Stove", "LFS", 129, 0.9], ["Wind Shield Stove", "WSV", 79, 0.6], ["Camp Grill Stove", "CGS", 99, 6.5], ["Mesa Stove Kit", "MSK", 109, 1.1]] },
  { group: "Camp", leaf: "Cookware", label: "Sego Ridge Camp", axes: [], blurb: "Nests, packs and cleans up with sand.", items: [["Pots & Pans Set", "PPS", 64, 3.1], ["Titanium Mug", "TMG", 34, 0.2], ["Piñon Camp Mug", "PCM", 18, 0.4], ["Cup & Bowl Set", "CBS", 24, 0.5], ["Fork & Spoon Set", "FSS", 12, 0.1], ["Camp Kettle", "CKT", 39, 0.7], ["Skillet 10 in", "SKL", 49, 2.2], ["Pot Gripper", "PGR", 9, 0.1], ["Dutch Oven", "DOV", 89, 12.0], ["Coffee Press", "CFP", 32, 0.6], ["Cutting Board", "CTB", 19, 0.8], ["Spice Kit", "SPK", 16, 0.3]] },
  { group: "Camp", leaf: "Water Filters", label: "Sego Ridge Camp", axes: [], blurb: "Clear water from a pothole.", items: [["Squeeze Filter", "SQF", 39, 0.2], ["Gravity Filter 4L", "GF4", 89, 0.7], ["Pump Filter", "PMF", 99, 0.8], ["Filter Bottle", "FBT", 45, 0.4], ["Purifier Tablets", "PTB", 12, 0.1], ["UV Purifier Pen", "UVP", 79, 0.3], ["Replacement Cartridge", "RPC", 29, 0.2]] },
  { group: "Camp", leaf: "Headlamps", label: "Sego Ridge Camp", axes: [], blurb: "Light for the trail and the tent.", items: [["Camp Lantern", "CLN", 34, 0.6], ["Mini Keychain Light", "MKL", 14, 0.1], ["Rechargeable Battery Pack", "RBP", 29, 0.3], ["Tent Light String", "TLS", 24, 0.2], ["Headlamp Band", "HLB", 9, 0.1], ["Emergency Light", "EML", 19, 0.2]] },
  { group: "Climb", leaf: "Climbing Ropes", label: "Sego Ridge Canyon", axes: [], blurb: "Gear for the drop.", items: [["Rope Bag", "RBG", 49, 1.0], ["Webbing 30 ft", "W30", 24, 0.6], ["Rappel Ring Pack", "RRP", 18, 0.3], ["Rope Protector", "RPR", 29, 0.4], ["Pull Cord 60 m", "PC6", 79, 2.0], ["Anchor Kit", "ANK", 59, 0.9]] },
  { group: "Climb", leaf: "Climbing Harnesses", label: "Sego Ridge Canyon", axes: [], blurb: "Kit for the harness.", items: [["Gear Sling", "GSL", 29, 0.3], ["Chalk Bucket", "CHB", 24, 0.3]] },
  { group: "Trail", leaf: "Trekking Poles", label: "Sego Ridge Trail", axes: [], blurb: "Spare parts for the poles.", items: [["Pole Tips Pack", "PTP", 14, 0.1], ["Snow Baskets", "SNB", 12, 0.1], ["Rubber Pole Feet", "RPF", 10, 0.1], ["Pole Strap Set", "PSS", 15, 0.1]] },
  { group: "Trail", leaf: "Hats", label: "Sego Ridge Trail", axes: [], blurb: "One size fits most.", items: [["Neck Gaiter", "NGT", 22, 0.1], ["Sun Cape", "SCP", 18, 0.1], ["Logo Cap", "LGC", 26, 0.2], ["Ear Band", "EBD", 20, 0.1]] },
  { group: "Trail", leaf: "Socks", label: "Sego Ridge Trail", axes: [], blurb: "One size fits most.", items: [["Gaiter Socks", "GSK", 24, 0.2], ["Camp Booties", "CBT", 39, 0.4]] },
  { group: "Packs", leaf: "Daypacks", label: "Sego Ridge Canyon", axes: [], blurb: "Pack accessories.", items: [["Hip Belt Pocket", "HBP", 24, 0.2], ["Pack Rain Cover", "PRC", 29, 0.3], ["Hydration Reservoir 3L", "HR3", 36, 0.4], ["Stuff Sack Set", "SSS", 32, 0.3], ["Dry Bag 10L", "DB1", 22, 0.3], ["Shoulder Pouch", "SHP", 19, 0.1]] },
];

function pick<T>(items: readonly T[], n: number, start: number): T[] {
  return Array.from({ length: n }, (_, i) => items[(start + i) % items.length]!);
}

/** Every combination of the axes, first axis slowest. */
function combinations(axes: readonly (readonly [string, readonly string[]])[]): (readonly [string, string])[][] {
  let out: (readonly [string, string])[][] = [[]];
  for (const [name, values] of axes) out = out.flatMap((combo) => values.map((v) => [...combo, [name, v] as const]));
  return out;
}

const valueCode = (v: string) => COLOR_CODE[v] ?? v.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

/** The base catalog, the same for the same seed. */
export function baseCatalog(seed = SEED): BaseProduct[] {
  const rand = seeded(seed);
  const products: BaseProduct[] = [];
  let barcode = 1000;
  const add = (family: Family, item: Family["items"][number], i: number) => {
    const [name, code, dollars, weight] = item;
    const n = products.length + 1;
    const axes = family.axes.map(([axis, values], a) => [axis, typeof values === "number" ? pick(COLORS, values, n + a) : values] as const);
    const combos = axes.length === 0 ? [[]] : combinations(axes);
    const variants = combos.map((options, index) => {
      const upcharge = options.some(([axis, v]) => axis === "Size" && v === "XXL") || options.some(([axis, v]) => (axis === "Capacity" && v === "3P") || (axis === "Length" && v === "Long") || (axis === "Volume" && v === "60L")) ? 1000 : options.some(([axis, v]) => axis === "Capacity" && v === "1P") ? -2000 : 0;
      barcode += 1;
      return {
        index,
        options,
        sku: ["SR", code, ...options.map(([, v]) => valueCode(v))].join("-"),
        barcode: upc(barcode),
        price: dollars * 100 + upcharge,
        weight: Math.round((weight + (options.some(([axis, v]) => (axis === "Capacity" && v === "3P") || (axis === "Length" && v === "Long")) ? 0.3 : 0)) * 100) / 100,
        qty: Math.floor(rand() * 40),
      };
    });
    const onSale = rand() < 0.18;
    const ended = rand() < 0.4;
    products.push({
      n,
      code,
      name,
      slug: slug(name),
      label: family.label,
      group: family.group,
      leaf: family.leaf,
      description: `<p>${family.blurb}</p><p>${name} by ${family.label}.</p>`,
      axes: axes.map(([axis]) => axis),
      variants,
      sale: onSale ? (ended ? { percentOff: 20, from: "2026-09-01", to: "2026-10-15" } : { percentOff: 15, from: "2026-11-01", to: "2026-11-30" }) : null,
      attributes: family.attributes ? family.attributes(i) : {},
      image: `${slug(name)}.jpg`,
    });
  };
  for (const family of FAMILIES) family.items.forEach((item, i) => add(family, item, i));
  for (const family of SINGLES) family.items.forEach((item, i) => add(family, item, i));
  return products;
}

/** Sale price in cents for a variant, or null. */
export function salePrice(product: BaseProduct, variant: BaseVariant): number | null {
  if (!product.sale) return null;
  return Math.round((variant.price * (100 - product.sale.percentOff)) / 100 / 100) * 100 - 1;
}
