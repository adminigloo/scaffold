import { describe, expect, it } from "vitest";
import { csvCell, detectHeaderRow, parseCsv, parseRows, readCsvRecords, sniffDelimiter, toCsv } from "../csv.js";

describe("parseCsv: RFC 4180 as spreadsheets write it", () => {
  it("reads quoted cells with commas, escaped quotes and line breaks inside them", () => {
    const table = parseCsv('Name,Note,Price\n"Lee, Ann","She said ""hi""",12.50\n"Bo","two\nlines",3\n');
    expect(table.headers).toEqual(["Name", "Note", "Price"]);
    expect(table.rows).toEqual([
      ["Lee, Ann", 'She said "hi"', "12.50"],
      ["Bo", "two\nlines", "3"],
    ]);
    expect(table.delimiter).toBe(",");
  });

  it("drops a byte-order mark and reads CRLF line endings", () => {
    const table = parseCsv("﻿Name,Price\r\nAnn,1\r\nBo,2\r\n");
    expect(table.headers).toEqual(["Name", "Price"]);
    expect(table.rows).toEqual([
      ["Ann", "1"],
      ["Bo", "2"],
    ]);
  });

  it("sniffs a semicolon file (a decimal-comma locale) and a tab file", () => {
    expect(sniffDelimiter("Name;Price\nAnn;1,50\nBo;2,00\n")).toBe(";");
    const semi = parseCsv("Name;Price\nAnn;1,50\nBo;2,00\n");
    expect(semi.delimiter).toBe(";");
    expect(semi.rows).toEqual([
      ["Ann", "1,50"],
      ["Bo", "2,00"],
    ]);
    const tabbed = parseCsv("Name\tAmount\nAnn\t1\n");
    expect(tabbed.delimiter).toBe("\t");
    expect(tabbed.rows).toEqual([["Ann", "1"]]);
    // Delimiters inside quotes don't count toward the sniff.
    expect(sniffDelimiter('"a;b;c;d",x\n"e;f;g",y\n')).toBe(",");
  });

  it("skips a title row and blank lines above the headings, and blank rows below", () => {
    const table = parseCsv("Q3 stock export\n\nGenerated 2024-10-01\nSKU,Supplier,Price\nSKU-1,Basin,10\n,,\nSKU-2,Copperline Goods,20\n");
    expect(table.headers).toEqual(["SKU", "Supplier", "Price"]);
    expect(table.headerLine).toBe(4);
    expect(table.rows).toHaveLength(2);
    expect(table.lines).toEqual([5, 7]);
  });

  it("finds the heading row: half the width must be text that isn't a number or a date", () => {
    expect(detectHeaderRow([["Report"], ["a", "b", "c", "d"], ["1", "2", "3", "4"]])).toBe(1);
    expect(detectHeaderRow([["12", "13", "2024-01-01", "4"], ["Name", "Price", "", ""]])).toBe(1);
    expect(detectHeaderRow([["1", "2"], ["3", "4"]])).toBe(-1);
    expect(parseCsv("1,2\n3,4\n").headers).toEqual([]);
  });

  it("names a blank heading by its place and numbers a repeated one", () => {
    const table = parseCsv("Name,,Name,Price\nAnn,x,Ann B,1\n");
    expect(table.headers).toEqual(["Name", "Column 2", "Name (2)", "Price"]);
  });

  it("keeps every record, blank ones included, at the lowest level", () => {
    expect(readCsvRecords("a,b\n\nc,d")).toEqual([["a", "b"], [""], ["c", "d"]]);
  });
});

describe("parseRows: cells already read (an XLSX parsed in the browser)", () => {
  it("makes every cell text, pads short rows and names extra cells", () => {
    const table = parseRows(["Name", "Price", "Due"], [
      ["Ann", 12.5, new Date(Date.UTC(2024, 11, 31))],
      ["Bo", 3],
      [null, undefined, ""],
      ["Cy", 1, null, true],
    ]);
    expect(table.headers).toEqual(["Name", "Price", "Due", "Column 4"]);
    expect(table.rows).toEqual([
      ["Ann", "12.5", "2024-12-31", ""],
      ["Bo", "3", "", ""],
      ["Cy", "1", "", "true"],
    ]);
    expect(table.lines).toEqual([2, 3, 5]);
  });
});

describe("toCsv / csvCell: safe to open in a spreadsheet", () => {
  it("quotes what needs it and defuses formulas, but not plain negative numbers", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell("+14155550123")).toBe("+14155550123");
    expect(toCsv([["a", 1], [null, true]])).toBe("a,1\r\n,true\r\n");
  });

  it("round-trips through parseCsv", () => {
    const rows = [
      ["Name", "Note"],
      ["Lee, Ann", 'two\nlines "quoted"'],
    ];
    expect(parseCsv(toCsv(rows)).rows).toEqual([rows[1]]);
  });
});
