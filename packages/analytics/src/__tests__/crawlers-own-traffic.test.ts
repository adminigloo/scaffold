import { describe, expect, it } from "vitest";
import { isOwnTraffic, isPrivateAddress, TEST_TRAFFIC_HEADER, type OwnTrafficRequestLike } from "../crawlers.js";

/**
 * Lifted from a sibling project's proxy.ts: without this, a project's own
 * page tests (which ask as a crawler to prove a route is reachable) fill its
 * own crawler log — one sibling project's test run wrote 286,123 rows.
 */

/** A minimal Headers-like object from a plain record, lower-cased on read (as real Headers do). */
function headers(record: Record<string, string> = {}): OwnTrafficRequestLike["headers"] {
  const lower = new Map(Object.entries(record).map(([key, value]) => [key.toLowerCase(), value]));
  return { get: (name) => lower.get(name.toLowerCase()) ?? null };
}

describe("isPrivateAddress", () => {
  it("is true for every private/loopback/link-local IPv4 range", () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.1.1", "0.0.0.0"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it("is false just outside the 172.16/12 range, and for a real public IPv4 address", () => {
    expect(isPrivateAddress("172.15.255.255")).toBe(false);
    expect(isPrivateAddress("172.32.0.0")).toBe(false);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("1.1.1.1")).toBe(false);
  });

  it("is true for loopback and link-local IPv6, including ::ffff:127.0.0.1 and a bracketed port", () => {
    for (const ip of ["::1", "::", "::ffff:127.0.0.1", "[::1]:12345", "fc00::1", "fd12:3456::1", "fe80::1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it("is false for a real public IPv6 address", () => {
    expect(isPrivateAddress("2001:4860:4860::8888")).toBe(false);
  });

  it("is case-insensitive and trims whitespace", () => {
    expect(isPrivateAddress("  ::1  ")).toBe(true);
    expect(isPrivateAddress("FC00::1")).toBe(true);
  });
});

describe("isOwnTraffic", () => {
  it("trusts the explicit x-test-traffic header unconditionally, even from a public-looking address", () => {
    expect(isOwnTraffic({ headers: headers({ [TEST_TRAFFIC_HEADER]: "1", host: "www.example.com" }), ip: "8.8.8.8" })).toBe(true);
  });

  it("is true when the caller already resolved a private ip", () => {
    expect(isOwnTraffic({ headers: headers({ host: "www.example.com" }), ip: "127.0.0.1" })).toBe(true);
  });

  it("is false when the caller resolved a public ip, even on a localhost-looking host", () => {
    expect(isOwnTraffic({ headers: headers({ host: "localhost:3000" }), ip: "8.8.8.8" })).toBe(false);
  });

  it("reads x-real-ip or the first hop of x-forwarded-for when no ip is given directly", () => {
    expect(isOwnTraffic({ headers: headers({ "x-real-ip": "10.0.0.1" }) })).toBe(true);
    expect(isOwnTraffic({ headers: headers({ "x-forwarded-for": "127.0.0.1, 8.8.8.8" }) })).toBe(true);
    expect(isOwnTraffic({ headers: headers({ "x-forwarded-for": "8.8.8.8" }) })).toBe(false);
  });

  it("falls back to the Host header (localhost or *.localhost) when no address is known at all", () => {
    expect(isOwnTraffic({ headers: headers({ host: "localhost:3000" }) })).toBe(true);
    expect(isOwnTraffic({ headers: headers({ host: "myapp.localhost" }) })).toBe(true);
    expect(isOwnTraffic({ headers: headers({ host: "www.example.com" }) })).toBe(false);
  });

  it("is false for a genuine crawler hit: a public address, the site's own name, no test header", () => {
    expect(isOwnTraffic({ headers: headers({ host: "www.example.com", "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.0)" }), ip: "20.15.240.10" })).toBe(false);
  });
});
