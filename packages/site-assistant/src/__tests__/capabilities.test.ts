import { describe, expect, it } from "vitest";
import { DEFAULT_PHRASES, claim, createCapabilities, defaultCapabilities, extend, phrasesOf } from "../capabilities.js";
import { PROFILE } from "./synthetic-site.js";

/** The one list: every site's entries with the site's words in them, the site's own entries in their places. */
describe("the capability list", () => {
  const capabilities = createCapabilities(PROFILE);

  it("puts the site's entries right after the ones they name, in order", () => {
    expect(capabilities.list.map((c) => c.id)).toEqual(["explain", "tips", "link_pages", "call_times", "book", "price", "timeline", "guarantee", "contact", "personal", "ai", "self"]);
  });

  it("refuses an entry placed after an id that isn't there", () => {
    const list = defaultCapabilities({ displayName: "A", selfNoun: "shop", bookingPath: "/book", linkExample: "/x", priceSource: "Prices come from a call.", phrases: DEFAULT_PHRASES });
    expect(() => extend(list, [{ after: "nowhere", entry: { id: "x", kind: "can", prompt: "x" } }])).toThrow(/no agent capability nowhere/);
  });

  it("writes the site's own words into the default entries", () => {
    const prompt = capabilities.capabilityPrompt();
    expect(prompt).toContain("Explain what Bramblewick Plumbing does and how it works, using only THE SITE'S PAGES below.");
    expect(prompt).toContain("such as /services");
    expect(prompt).toContain("pointing to /book is enough");
    expect(prompt).toContain("pass a note to the shop");
    expect(prompt).toContain("Prices come from a first call.");
    expect(prompt.indexOf("WHAT YOU CAN DO")).toBeLessThan(prompt.indexOf("WHAT YOU NEVER DO"));
  });

  it("the default sentences read as any business's; a site's own phrases reach them word for word", () => {
    const byId = (list: readonly { id: string; prompt: string }[]) => Object.fromEntries(list.map((c) => [c.id, c.prompt]));
    // No phrases set: the neutral defaults.
    const shop = byId(capabilities.list);
    expect(shop.call_times).toContain("say you can show open call times and end your reply with the line [[call-times]] on its own.");
    expect(shop.timeline).toBe("Promise or estimate a timeline, a start date, a delivery date, how long the work takes, or how fast anyone replies.");
    expect(phrasesOf(PROFILE.words)).toEqual(DEFAULT_PHRASES);
    expect(phrasesOf({ phrases: { aCall: "a consultation" } })).toEqual({ ...DEFAULT_PHRASES, aCall: "a consultation" });
    expect(phrasesOf({ phrases: { aCall: undefined } })).toEqual(DEFAULT_PHRASES);
    // A software studio's wording, exactly as passed.
    const studio = byId(
      createCapabilities({
        ...PROFILE,
        words: { ...PROFILE.words, displayName: "Acme Software", selfNoun: "studio", phrases: { doesWhat: "builds, how it works and its live work", aCall: "a first call", callTimesNoun: "first-call times", theWork: "a build" } },
      }).list,
    );
    expect(studio.explain).toBe("Explain what Acme Software builds, how it works and its live work, using only THE SITE'S PAGES below.");
    expect(studio.call_times).toContain("say you can show open first-call times and end your reply with the line [[call-times]] on its own.");
    expect(studio.timeline).toBe("Promise or estimate a timeline, a start date, a delivery date, how long a build takes, or how fast anyone replies.");
    expect(studio.contact).toContain("pass a note to the studio");
  });

  it("finds an entry by id, and throws for one that isn't there", () => {
    expect(capabilities.byId("tips").kind).toBe("can");
    expect(() => capabilities.byId("nope")).toThrow(/no agent capability nope/);
  });

  it("a claim needs a first-person subject, the verb, and (when given) the thing claimed", () => {
    const booking = claim("booked|book", "call|calls|time");
    expect(booking.test("we've booked you a call")).toBe(true);
    expect(booking.test("I can only book you a first call")).toBe(true);
    expect(booking.test("we confirm every row")).toBe(false);
    expect(booking.test("the booking page books a call")).toBe(false);
    expect(booking.test("I booked it")).toBe(false);
  });

  it("reads what the visitor asks for, with the site's product words taken out first", () => {
    const asked = capabilities.askedFor;
    expect([...asked("How much does a heater cost?")]).toEqual(["price"]);
    expect([...asked("Book me in for Tuesday.")]).toContain("book");
    expect([...asked("Can you email me the details?")]).toContain("contact");
    expect([...asked("Are you a bot or a real person?")]).toContain("ai");
    expect([...asked("How long does a repipe take?")]).toContain("timeline");
    expect([...asked("Do you guarantee the work?")]).toContain("guarantee");
    expect([...asked("Does the flat-rate book cover drains?")]).not.toContain("price");
  });
});
