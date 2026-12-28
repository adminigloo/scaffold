import { describe, expect, it } from "vitest";
import { FUZZY_THRESHOLD, jaroWinkler, matchKey, normalize, resolveLadder, valueShape } from "../ladder.js";

const FIELDS = [
  { id: "sku", names: ["sku", "SKU"], aliases: ["Item #"] },
  { id: "price", names: ["price", "Price"], aliases: ["Cost", "Unit price"] },
  { id: "supplier", names: ["supplier", "Supplier"] },
];

describe("normalize and matchKey", () => {
  it("fold case, whitespace, punctuation and accents", () => {
    expect(normalize("  Café-Name (2) ")).toBe("cafe name 2");
    expect(normalize("ÉCOLE\tNº 5")).toBe("ecole no 5");
    expect(matchKey("E-mail")).toBe(matchKey("e mail"));
    expect(matchKey("E-mail")).toBe("email");
    expect(matchKey("Item #")).toBe("item");
  });

  it("valueShape groups values written one way", () => {
    expect(valueShape("12/31/2024")).toBe("9/9/9");
    expect(valueShape("1/5/2024")).toBe("9/9/9");
    expect(valueShape("$1.234,56")).toBe("$9.9,9");
    expect(valueShape("Jan 5, 2024")).toBe("a 9, 9");
  });
});

describe("jaroWinkler", () => {
  it("matches the textbook values", () => {
    expect(jaroWinkler("martha", "marhta")).toBeCloseTo(0.961, 3);
    expect(jaroWinkler("dwayne", "duane")).toBeCloseTo(0.84, 2);
    expect(jaroWinkler("abc", "abc")).toBe(1);
    expect(jaroWinkler("abc", "")).toBe(0);
    expect(jaroWinkler("abc", "xyz")).toBe(0);
  });
});

describe("resolveLadder: exact → alias → learned → fuzzy → unresolved", () => {
  it("exact on a key or label, whatever the case and punctuation", () => {
    expect(resolveLadder("S.K.U.", { candidates: FIELDS })).toEqual({ id: "sku", method: "exact", confidence: 1 });
    expect(resolveLadder("sku", { candidates: FIELDS })).toMatchObject({ id: "sku", method: "exact" });
  });

  it("alias next", () => {
    expect(resolveLadder("item#", { candidates: FIELDS })).toEqual({ id: "sku", method: "alias", confidence: 1 });
    expect(resolveLadder("Unit Price", { candidates: FIELDS })).toMatchObject({ id: "price", method: "alias" });
  });

  it("a learned rule before fuzzy, but only when it names a candidate (unless trusted)", () => {
    const learned = new Map([[matchKey("Made by"), { id: "supplier" }]]);
    expect(resolveLadder("Made By", { candidates: FIELDS, learned })).toEqual({ id: "supplier", method: "learned", confidence: 1 });
    const stale = new Map([[matchKey("Made by"), { id: "gone_field" }]]);
    expect(resolveLadder("Made By", { candidates: FIELDS, learned: stale }).id).toBeNull();
    expect(resolveLadder("Made By", { candidates: FIELDS, learned: stale, trustLearned: true }).id).toBe("gone_field");
  });

  it("fuzzy takes a typo that is close AND clear of the runner-up", () => {
    const hit = resolveLadder("Suplier", { candidates: FIELDS });
    expect(hit.id).toBe("supplier");
    expect(hit.method).toBe("fuzzy");
    expect(hit.confidence).toBeGreaterThanOrEqual(FUZZY_THRESHOLD);
  });

  it("fuzzy refuses when two candidates are about as close (the margin)", () => {
    const close = [
      { id: "a", names: ["Product code"] },
      { id: "b", names: ["Product node"] },
    ];
    const hit = resolveLadder("Product mode", { candidates: close });
    expect(hit.id).toBeNull();
    expect(hit.method).toBe("unresolved");
    expect(hit.runnerUp?.score).toBeGreaterThanOrEqual(FUZZY_THRESHOLD);
  });

  it("fuzzy refuses below the threshold and reports the nearest miss", () => {
    const hit = resolveLadder("Shipping notes", { candidates: FIELDS });
    expect(hit).toMatchObject({ id: null, method: "unresolved" });
    expect(hit.confidence).toBeLessThan(FUZZY_THRESHOLD);
  });

  it("never picks between two exact hits", () => {
    const twins = [
      { id: "x", names: ["Status"] },
      { id: "y", names: ["status"] },
    ];
    expect(resolveLadder("STATUS", { candidates: twins })).toMatchObject({ id: null, ambiguous: true });
  });

  it("an empty value is unresolved", () => {
    expect(resolveLadder(" -- ", { candidates: FIELDS })).toEqual({ id: null, method: "unresolved", confidence: 0 });
  });
});
