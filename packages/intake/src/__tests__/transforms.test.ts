import { describe, expect, it } from "vitest";
import { applyTransform, applyTransforms, parseDateWithFormat, parseMoney, TRANSFORMS_FOR_TYPE, validateTransformStep } from "../transforms.js";

describe("parse_money: integer cents, never a float", () => {
  it("reads the common ways money is written", () => {
    expect(parseMoney("$1,234.56")).toEqual({ ok: true, value: 123456 });
    expect(parseMoney("1234")).toEqual({ ok: true, value: 123400 });
    expect(parseMoney("(12.50)")).toEqual({ ok: true, value: -1250 });
    expect(parseMoney("12.50-")).toEqual({ ok: true, value: -1250 });
    expect(parseMoney("−3.05")).toEqual({ ok: true, value: -305 });
    expect(parseMoney("USD 7.1")).toEqual({ ok: true, value: 710 });
    expect(parseMoney(12.5)).toEqual({ ok: true, value: 1250 });
  });

  it("reads extra decimals when every one of them is zero, as some stores export every price", () => {
    // A Magento-style product export writes prices with six decimals.
    expect(parseMoney("30.000000")).toEqual({ ok: true, value: 3000 });
    expect(parseMoney("34.500000")).toEqual({ ok: true, value: 3450 });
    expect(parseMoney("1,299.000")).toEqual({ ok: true, value: 129900 });
    expect(parseMoney("12,500000", { decimal: "," })).toEqual({ ok: true, value: 1250 });
    // Real digits past the cents are refused with a code, never rounded.
    expect(parseMoney("34.488500")).toEqual({ ok: false, reason: "has more than two decimal places", code: "too_many_decimals" });
    expect(parseMoney("0.001")).toMatchObject({ ok: false, code: "too_many_decimals" });
  });

  it("reads a decimal comma only when told to", () => {
    expect(parseMoney("1.234,56").ok).toBe(false);
    expect(parseMoney("1.234,56", { decimal: "," })).toEqual({ ok: true, value: 123456 });
    expect(parseMoney("12,5 €", { decimal: "," })).toEqual({ ok: true, value: 1250 });
  });

  it("refuses what isn't money, and more than two decimals", () => {
    expect(parseMoney("twelve")).toMatchObject({ ok: false });
    expect(parseMoney("12.345")).toEqual({ ok: false, reason: "has more than two decimal places", code: "too_many_decimals" });
    expect(parseMoney("1,23")).toMatchObject({ ok: false });
    expect(parseMoney("(12)", { parensNegative: false }).ok).toBe(false);
  });
});

describe("parse_date: a format, never a guess", () => {
  it("reads the format it is given, into YYYY-MM-DD", () => {
    expect(parseDateWithFormat("12/31/2024", "MM/DD/YYYY")).toBe("2024-12-31");
    expect(parseDateWithFormat("31/12/2024", "DD/MM/YYYY")).toBe("2024-12-31");
    expect(parseDateWithFormat("5.1.24", "D.M.YY")).toBe("2024-01-05");
    expect(parseDateWithFormat("Jan 5, 2024", "MMM D, YYYY")).toBe("2024-01-05");
    expect(parseDateWithFormat("5 September 2024", "D MMMM YYYY")).toBe("2024-09-05");
    expect(parseDateWithFormat("12/31/2024 00:00:00", "MM/DD/YYYY")).toBe("2024-12-31");
  });

  it("reads a month word by its name or any start of three letters or more, in any case", () => {
    expect(parseDateWithFormat("Sept 9, 2024", "MMM D, YYYY")).toBe("2024-09-09");
    expect(parseDateWithFormat("sep. 9, 2024", "MMM D, YYYY")).toBe("2024-09-09");
    expect(parseDateWithFormat("1 MAY 2024", "D MMMM YYYY")).toBe("2024-05-01");
    expect(parseDateWithFormat("1 Ma 2024", "D MMM YYYY")).toBeNull();
    expect(parseDateWithFormat("1 Mayo 2024", "D MMMM YYYY")).toBeNull();
  });

  it("refuses a day that doesn't exist or text in another format", () => {
    expect(parseDateWithFormat("02/30/2024", "MM/DD/YYYY")).toBeNull();
    expect(parseDateWithFormat("31/12/2024", "MM/DD/YYYY")).toBeNull();
    expect(applyTransform("2024-13-01", { name: "parse_date", params: { format: "YYYY-MM-DD" } })).toMatchObject({ ok: false });
  });
});

describe("the other built-ins", () => {
  it("flip_sign is on no type's default list: a target opts in to it", () => {
    for (const list of Object.values(TRANSFORMS_FOR_TYPE)) expect(list).not.toContain("flip_sign");
  });

  it("flip_sign, on text and on numbers", () => {
    expect(applyTransform("12.50", { name: "flip_sign" })).toEqual({ ok: true, value: "-12.50" });
    expect(applyTransform("-12.50", { name: "flip_sign" })).toEqual({ ok: true, value: "12.50" });
    expect(applyTransform("(4)", { name: "flip_sign" })).toEqual({ ok: true, value: "4" });
    expect(applyTransform(1250, { name: "flip_sign" })).toEqual({ ok: true, value: -1250 });
    expect(applyTransform(0, { name: "flip_sign" })).toEqual({ ok: true, value: 0 });
  });

  it("map_boolean, with the host's own words", () => {
    expect(applyTransform("Yes", { name: "map_boolean" })).toEqual({ ok: true, value: true });
    expect(applyTransform("n", { name: "map_boolean" })).toEqual({ ok: true, value: false });
    expect(applyTransform("ja", { name: "map_boolean", params: { true: ["ja"], false: ["nein"] } })).toEqual({ ok: true, value: true });
    expect(applyTransform("maybe", { name: "map_boolean" })).toMatchObject({ ok: false });
  });

  it("split_full_name, both ways round", () => {
    expect(applyTransform("Ann Marie Lee", { name: "split_full_name", params: { part: "first" } })).toEqual({ ok: true, value: "Ann Marie" });
    expect(applyTransform("Lee, Ann", { name: "split_full_name", params: { part: "last" } })).toEqual({ ok: true, value: "Lee" });
    expect(applyTransform("Cher", { name: "split_full_name", params: { part: "last" } })).toMatchObject({ ok: false });
  });

  it("strings: trim, collapse, case, currency signs", () => {
    expect(applyTransforms("  a \t b  ", [{ name: "collapse_whitespace" }, { name: "to_upper" }])).toEqual({ ok: true, value: "A B" });
    expect(applyTransform("€ 12", { name: "strip_currency_symbol" })).toEqual({ ok: true, value: "12" });
    expect(applyTransform("12 USD", { name: "strip_currency_symbol" })).toEqual({ ok: true, value: "12" });
    expect(applyTransform("usd 1 200", { name: "strip_currency_symbol" })).toEqual({ ok: true, value: "1 200" });
    // A code glued to digits isn't a separate word, so it stays (and the amount check then refuses it).
    expect(applyTransform("12USD", { name: "strip_currency_symbol" })).toEqual({ ok: true, value: "12USD" });
  });
});

describe("validateTransformStep: only the built-ins, only their settings", () => {
  it("refuses an unknown name, however it is spelled", () => {
    expect(validateTransformStep({ name: "eval" })).toMatchObject({ ok: false });
    expect(validateTransformStep("parseDate")).toMatchObject({ ok: false });
    expect(validateTransformStep({ name: "__proto__" })).toMatchObject({ ok: false });
  });

  it("refuses settings that don't fit, and keeps the ones that do", () => {
    expect(validateTransformStep({ name: "parse_date", params: { format: "%d/%m/%Y" } })).toMatchObject({ ok: false });
    expect(validateTransformStep({ name: "parse_money", params: { decimal: ";" } })).toMatchObject({ ok: false });
    expect(validateTransformStep({ name: "trim", params: { extra: 1 } })).toMatchObject({ ok: false });
    expect(validateTransformStep({ name: "parse_date", params: { format: "DD/MM/YYYY" } })).toEqual({
      ok: true,
      step: { name: "parse_date", params: { format: "DD/MM/YYYY" } },
    });
    expect(validateTransformStep("trim")).toEqual({ ok: true, step: { name: "trim" } });
  });
});
