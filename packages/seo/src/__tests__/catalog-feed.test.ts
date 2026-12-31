import { describe, expect, it } from "vitest";
import {
  CATALOG_FEED_COLUMNS,
  catalogImages,
  catalogPrices,
  formatCatalogPrice,
  toCatalogCsv,
  toCatalogRow,
  toPlainText,
  validGtin,
  type CatalogFeedItem,
} from "../catalog-feed.js";

const OPTS = { currency: "USD", brand: "Acme Hunts" };

/** One listable item, shaped the way a host's own product query would build it. */
function item(overrides: Partial<CatalogFeedItem> = {}): CatalogFeedItem {
  return {
    id: "prod_utah",
    title: "Utah Hike Cards: 60 Illustrated Trail Cards",
    description: "60 illustrated Utah hikes, one per card.",
    link: "https://acmehunts.example.com/decks/utah-trail-cards",
    price: 6000,
    compareAtPrice: null,
    availability: "in stock",
    images: [
      { url: "https://x.example.com/a.jpg" },
      { url: "https://x.example.com/box-front.jpg", isPrimary: true },
      { url: "https://x.example.com/c.jpg" },
    ],
    gtin: "884400498472",
    mpn: "TD-UT-FULL-001",
    ...overrides,
  };
}

describe("catalog prices", () => {
  it("formats cents as '60.00 USD'", () => {
    expect(formatCatalogPrice(6000, "USD")).toBe("60.00 USD");
    expect(formatCatalogPrice(4999, "USD")).toBe("49.99 USD");
    expect(formatCatalogPrice(5, "USD")).toBe("0.05 USD");
    expect(formatCatalogPrice(6000, "EUR")).toBe("60.00 EUR");
  });

  it("has no sale_price without a higher compare-at price", () => {
    expect(catalogPrices(6000, null, "USD")).toEqual({ price: "60.00 USD", sale_price: "" });
    expect(catalogPrices(6000, 6000, "USD")).toEqual({ price: "60.00 USD", sale_price: "" });
    expect(catalogPrices(6000, 5000, "USD")).toEqual({ price: "60.00 USD", sale_price: "" });
  });

  it("puts the compare-at price in price and the current price in sale_price", () => {
    expect(catalogPrices(4800, 6000, "USD")).toEqual({ price: "60.00 USD", sale_price: "48.00 USD" });
  });
});

describe("validGtin", () => {
  it("accepts a valid UPC-A and EAN-13", () => {
    expect(validGtin("884400498472")).toBe("884400498472");
    expect(validGtin("4006381333931")).toBe("4006381333931");
    expect(validGtin(" 884400 498472 ")).toBe("884400498472");
  });

  it("rejects a wrong check digit, the wrong length, letters and blanks", () => {
    expect(validGtin("884400498473")).toBeNull();
    expect(validGtin("88440049847")).toBeNull();
    expect(validGtin("TD-UT-001")).toBeNull();
    expect(validGtin("")).toBeNull();
    expect(validGtin(null)).toBeNull();
    expect(validGtin(undefined)).toBeNull();
  });
});

describe("toPlainText", () => {
  it("drops HTML and Markdown and decodes entities", () => {
    expect(
      toPlainText("<p>Pick a <strong>card</strong>,&nbsp;pick a trail &amp; go.</p>\n\n## Inside\n- **60** hikes\n- See [the trails](/trails) &#8212; all of them"),
    ).toBe("Pick a card, pick a trail & go. Inside 60 hikes See the trails — all of them");
  });

  it("is empty for nothing", () => {
    expect(toPlainText(null)).toBe("");
    expect(toPlainText(undefined)).toBe("");
    expect(toPlainText("  <br/> ")).toBe("");
  });
});

describe("catalogImages", () => {
  const identity = (v: string) => v;

  it("takes the primary photo marked isPrimary, else the first in order, as image_link", () => {
    expect(catalogImages([{ url: "https://x/a.jpg" }, { url: "https://x/b.jpg", isPrimary: true }], identity, 5)?.image_link).toBe("https://x/b.jpg");
    expect(catalogImages(["https://x/one.jpg", "https://x/two.jpg"], identity, 5)?.image_link).toBe("https://x/one.jpg");
  });

  it("percent-encodes a comma inside a URL so the comma-joined field isn't split", () => {
    const images = catalogImages(["https://x/primary.jpg", "https://x/two,b.jpg"], identity, 5);
    expect(images?.additional_image_link).toBe("https://x/two%2Cb.jpg");
  });

  it("caps the extra photos at the given max", () => {
    const urls = Array.from({ length: 9 }, (_, i) => `https://x/${i}.jpg`);
    const images = catalogImages(urls, identity, 5);
    expect(images?.additional_image_link.split(",")).toEqual(["https://x/1.jpg", "https://x/2.jpg", "https://x/3.jpg", "https://x/4.jpg", "https://x/5.jpg"]);
  });

  it("is null with no images, so the row gets dropped", () => {
    expect(catalogImages([], identity, 5)).toBeNull();
  });
});

describe("toCatalogRow", () => {
  it("maps a listable item to every column", () => {
    const row = toCatalogRow(item(), OPTS);
    expect(row).toEqual({
      id: "prod_utah",
      title: "Utah Hike Cards: 60 Illustrated Trail Cards",
      description: "60 illustrated Utah hikes, one per card.",
      availability: "in stock",
      condition: "new",
      price: "60.00 USD",
      sale_price: "",
      link: "https://acmehunts.example.com/decks/utah-trail-cards",
      image_link: "https://x.example.com/box-front.jpg",
      additional_image_link: "https://x.example.com/a.jpg,https://x.example.com/c.jpg",
      brand: "Acme Hunts",
      gtin: "884400498472",
      mpn: "TD-UT-FULL-001",
      product_type: "",
      google_product_category: "",
      item_group_id: "",
      shipping: "",
    });
  });

  // The pixel/tag already sends content_ids as the item's own id; the feed must use the same value, never the SKU.
  it("uses the item's own id (what the pixel sends), not the SKU, as id", () => {
    expect(toCatalogRow(item(), OPTS)?.id).toBe("prod_utah");
  });

  it("prefers the item's own brand and condition over opts' fallback", () => {
    const row = toCatalogRow(item({ brand: "House Brand", condition: "refurbished" }), OPTS);
    expect(row?.brand).toBe("House Brand");
    expect(row?.condition).toBe("refurbished");
  });

  it("falls back to opts.brand and opts.condition when the item carries none", () => {
    const row = toCatalogRow(item(), { currency: "USD", brand: "Acme Hunts", condition: "used" });
    expect(row?.brand).toBe("Acme Hunts");
    expect(row?.condition).toBe("used");
  });

  it("lists sale pricing from price/compareAtPrice", () => {
    const row = toCatalogRow(item({ price: 4800, compareAtPrice: 6000 }), OPTS);
    expect(row?.price).toBe("60.00 USD");
    expect(row?.sale_price).toBe("48.00 USD");
  });

  it("passes availability through as given — the caller's own inventory/pre-order rule, not this module's job", () => {
    expect(toCatalogRow(item({ availability: "preorder" }), OPTS)?.availability).toBe("preorder");
    expect(toCatalogRow(item({ availability: "backorder" }), OPTS)?.availability).toBe("backorder");
  });

  it("drops an item with no link", () => {
    expect(toCatalogRow(item({ link: "" }), OPTS)).toBeNull();
  });

  it("drops an item with no usable photo", () => {
    expect(toCatalogRow(item({ images: [] }), OPTS)).toBeNull();
  });

  it("drops a barcode that isn't a valid GTIN, and blanks a missing mpn", () => {
    const row = toCatalogRow(item({ gtin: "12345", mpn: null }), OPTS);
    expect(row?.gtin).toBe("");
    expect(row?.mpn).toBe("");
  });

  it("falls back from description to the title when there is no usable description", () => {
    expect(toCatalogRow(item({ description: "   " }), OPTS)?.description).toBe("Utah Hike Cards: 60 Illustrated Trail Cards");
    expect(toCatalogRow(item({ description: null }), OPTS)?.description).toBe("Utah Hike Cards: 60 Illustrated Trail Cards");
  });

  it("trims title and description to limits both platforms accept (150 / 5,000 characters)", () => {
    const row = toCatalogRow(item({ title: "T".repeat(300), description: "D".repeat(6000) }), OPTS);
    expect(row?.title.length).toBe(150);
    expect(row?.title.endsWith("…")).toBe(true);
    expect(row?.description.length).toBe(5000);
    expect(row?.description.endsWith("…")).toBe(true);
  });

  it("carries google_product_category and item_group_id through when given", () => {
    const row = toCatalogRow(item({ googleProductCategory: "Toys & Games > Puzzles", itemGroupId: "utah-deck" }), OPTS);
    expect(row?.google_product_category).toBe("Toys & Games > Puzzles");
    expect(row?.item_group_id).toBe("utah-deck");
  });

  it("writes one shipping spec as country:region:service:price, and joins several with a comma", () => {
    const one = toCatalogRow(item({ shipping: { country: "US", service: "Standard", price: 0 } }), OPTS);
    expect(one?.shipping).toBe("US::Standard:0.00 USD");
    const many = toCatalogRow(
      item({
        shipping: [
          { country: "US", region: "CA", service: "Standard", price: 0 },
          { country: "US", region: "NY", service: "Expedited", price: 500 },
        ],
      }),
      OPTS,
    );
    expect(many?.shipping).toBe("US:CA:Standard:0.00 USD,US:NY:Expedited:5.00 USD");
  });

  it("resolves a relative link and image through opts.absoluteUrl", () => {
    const row = toCatalogRow(item({ link: "/decks/utah-trail-cards", images: ["/images/utah-hero.jpg"] }), {
      ...OPTS,
      absoluteUrl: (path) => `https://acmehunts.example.com${path}`,
    });
    expect(row?.link).toBe("https://acmehunts.example.com/decks/utah-trail-cards");
    expect(row?.image_link).toBe("https://acmehunts.example.com/images/utah-hero.jpg");
  });

  it("refuses a currency that isn't a 3-letter ISO code", () => {
    expect(() => toCatalogRow(item(), { currency: "us dollars" })).toThrow();
    expect(() => toCatalogRow(item(), { currency: "usd" })).toThrow();
  });
});

describe("toCatalogCsv", () => {
  it("writes a header row and one quoted row per item, guarded against formula injection", () => {
    const rows = [
      toCatalogRow(item({ title: 'Pick a card, pick a "trail".' }), OPTS),
      toCatalogRow(item({ id: "prod_rigged", title: "=HYPERLINK(\"https://evil.example\",\"click\")" }), OPTS),
    ];
    const csv = toCatalogCsv(rows);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe(CATALOG_FEED_COLUMNS.join(","));
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"Pick a card, pick a ""trail"".","');
    // A leading = would run as a formula in Excel/Sheets when the owner opens the feed; it gets a leading quote instead.
    expect(lines[2]).toContain("\"'=HYPERLINK");
  });

  it("drops rows that toCatalogRow returned null for", () => {
    const rows = [toCatalogRow(item(), OPTS), toCatalogRow(item({ link: "" }), OPTS)];
    const csv = toCatalogCsv(rows);
    expect(csv.trimEnd().split("\r\n")).toHaveLength(2);
  });

  it("is just the header when nothing is listable", () => {
    expect(toCatalogCsv([])).toBe(`${CATALOG_FEED_COLUMNS.join(",")}\r\n`);
    expect(toCatalogCsv([null, null])).toBe(`${CATALOG_FEED_COLUMNS.join(",")}\r\n`);
  });
});
