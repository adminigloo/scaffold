import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { defineSearchConsoleTables, gscDaily, gscUrlStatus } from "./schema.js";

describe("defineSearchConsoleTables — default prefix", () => {
  it("names the tables exactly as the two source apps' own code does, so an app with that code needs no migration", () => {
    expect(getTableConfig(gscDaily).name).toBe("gsc_daily");
    expect(getTableConfig(gscUrlStatus).name).toBe("gsc_url_status");
  });

  it("gsc_daily has the first source app's exact columns", () => {
    const columns = getTableConfig(gscDaily).columns.map((c) => c.name).sort();
    expect(columns).toEqual(["clicks", "ctr", "date", "id", "impressions", "page", "position", "query"].sort());
  });

  it("gsc_url_status has the first source app's exact columns", () => {
    const columns = getTableConfig(gscUrlStatus).columns.map((c) => c.name).sort();
    expect(columns).toEqual(["checked_at", "coverage_state", "google_canonical", "last_crawl_time", "url", "verdict"].sort());
  });

  it("gsc_daily carries the idempotent-day unique index on (date, page, query)", () => {
    const config = getTableConfig(gscDaily);
    const unique = config.indexes.find((i) => i.config.unique);
    expect(unique).toBeDefined();
    expect(unique!.config.columns.map((c) => (c as { name: string }).name)).toEqual(["date", "page", "query"]);
  });
});

describe("defineSearchConsoleTables — a prefix", () => {
  it("prepends the prefix to both table names", () => {
    const { gscDaily: prefixed, gscUrlStatus: prefixedStatus } = defineSearchConsoleTables({ prefix: "aig_" });
    expect(getTableConfig(prefixed).name).toBe("aig_gsc_daily");
    expect(getTableConfig(prefixedStatus).name).toBe("aig_gsc_url_status");
  });

  it("an empty prefix is the default, explicitly", () => {
    const { gscDaily: explicit } = defineSearchConsoleTables({ prefix: "" });
    expect(getTableConfig(explicit).name).toBe("gsc_daily");
  });

  it("rejects a prefix with upper-case letters, a leading digit, or punctuation", () => {
    expect(() => defineSearchConsoleTables({ prefix: "Aig_" })).toThrow(/prefix/);
    expect(() => defineSearchConsoleTables({ prefix: "1aig_" })).toThrow(/prefix/);
    expect(() => defineSearchConsoleTables({ prefix: "aig-" })).toThrow(/prefix/);
  });

  it("rejects a prefix over 32 characters", () => {
    expect(() => defineSearchConsoleTables({ prefix: "a".repeat(33) })).toThrow(/32/);
  });
});
