/**
 * IN-CHAT BOOKING, AS THE GENERATOR WRITES IT (create-app 0.51):
 * `--site-assistant --booking` for one business. The card builder proposes
 * the booking page's own open times and marks the card bookable by its
 * type's key; the launcher draws <QuickBook> over /api/calls; the intro and
 * the privacy page say where a booking's details go.
 *
 * EVERY OTHER --site-assistant PROJECT IS 0.50.0's, BYTE FOR BYTE: its whole
 * plan is held to create-app 0.50.0's own output (plan-digest.ts, with only
 * the release's version pins and the run's random secrets masked), and a
 * companies project with --booking stays link-only. The one configuration
 * that changes is held to 0.50.0 for every file but the ones named here.
 *
 * Read from the PLAN as text; the generated project's own suite (its
 * src/server/__tests__/site-assistant-booking.test.ts among them),
 * `tsc` and `next build` run the files (scripts/verify-generated.mjs).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adsOn, capabilitiesFor, DEFAULT_ANSWERS, packagesFor, type Answers } from "../answers.js";
import { planEmit, type EmitPlan } from "../emit.js";
import { chatBooking, withBookableCard, withBookingIntro, withBookingLines, withQuickBook } from "../site-assistant-emit.js";
import { upgradeNotesFor } from "../upgrade-notes.js";
import { TEMPLATE_DIR } from "./configurations.js";
import { DIGESTED, digestLines, planFor } from "./plan-digest.js";

const SNAPSHOTS = join(__dirname, "__snapshots__", "site-assistant-050");

/** 0.50.0's digest of a configuration, as `path -> hash`. */
function at050(name: string): Map<string, string> {
  const lines = readFileSync(join(SNAPSHOTS, `${name}.txt`), "utf8").trim().split(/\r?\n/);
  return new Map(lines.map((line) => [line.slice(18), line.slice(0, 16)] as const));
}
function digestOf(plan: EmitPlan): Map<string, string> {
  return new Map(digestLines(plan).map((line) => [line.slice(18), line.slice(0, 16)] as const));
}
/** The paths whose digest moved, appeared or went. */
function moved(before: Map<string, string>, after: Map<string, string>): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path)).sort();
}

const plans = new Map<string, Promise<EmitPlan>>();
function plan(name: string): Promise<EmitPlan> {
  let found = plans.get(name);
  if (!found) {
    found = planFor(name);
    plans.set(name, found);
  }
  return found;
}
const file = (p: EmitPlan, path: string): string => {
  const text = p.files.get(join(...path.split("/")));
  if (text === undefined) throw new Error(`the plan has no ${path}`);
  return text;
};
/** What a file says, without its comments: a claim in a doc comment isn't code. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Every file in-chat booking changes or adds, and nothing else. */
const BOOKING_CHANGES = [
  "README.md",
  // The capability's line (adminigloo.json is what it's read from).
  "SCAFFOLD.md",
  "adminigloo.json",
  "src/assistant/launcher.ts",
  // The two vetted lines that say where a time is picked: in the card or at /book (site-assistant-lines.test.ts).
  "src/assistant/lines.ts",
  "src/components/SiteAssistantLauncher.tsx",
  "src/server/__tests__/site-assistant-booking.test.ts",
  "src/server/booking.ts",
  "src/server/site-assistant.ts",
];

// create-app 0.5x: `includeMarketingPro` is a genuinely new Answers field,
// off by default, so it earns one new row in the two files that list EVERY
// answer (`renderScaffoldRecord`'s "every answer, by iterating them" table,
// and the manifest it's read from) — on every project, whether or not it was
// ever asked for `--marketing-pro`. No other file moves.
const NEW_ANSWER_CHANGES = ["SCAFFOLD.md", "adminigloo.json"];

// create-app 0.54 (analytics 0.10): LinkedIn joins the ad tags every
// `adsOn` project already has — its Partner ID is now read and named beside
// Meta/Google/TikTok/Pinterest's, so every file that already carried those
// four platforms' ids carries LinkedIn's too. Only "companies-marketing" of
// these three fixtures has `adsOn` (it alone has `--marketing`).
const LINKEDIN_AD_TAG_CHANGES = [".env.example", ".env.local", "app/(site)/privacy-choices/page.tsx", "src/components/SiteAdTags.tsx", "src/components/SiteAdTagsSlot.tsx", "src/env.ts", "src/legal.ts"];

describe("--site-assistant without in-chat booking: 0.50.0's project, byte for byte", () => {
  for (const name of ["single", "companies-marketing", "companies-booking"]) {
    it(`${name}: every file's digest is 0.50.0's (pins, random secrets, the new marketing-pro answer row and LinkedIn's ad-tag id masked)`, async () => {
      const p = await plan(name);
      expect(chatBooking(DIGESTED[name]!)).toBe(false);
      const expected = adsOn(DIGESTED[name]!) ? [...NEW_ANSWER_CHANGES, ...LINKEDIN_AD_TAG_CHANGES].sort() : NEW_ANSWER_CHANGES;
      expect(moved(at050(name), digestOf(p))).toEqual(expected);
    });
  }

  it("a companies project with --booking keeps the overlay's link-only card and launcher, untouched", async () => {
    const p = await plan("companies-booking");
    const glue = file(p, "src/server/site-assistant.ts");
    expect(glue).toContain("times: [], bookHref: PROFILE.words.bookingPath };");
    expect(glue).not.toContain("proposeCallTimes");
    expect(glue).not.toMatch(/booking: \{/);
    const launcher = file(p, "src/components/SiteAssistantLauncher.tsx");
    expect(launcher).not.toContain("renderBooking");
    expect(launcher).not.toContain("QuickBook");
    expect(file(p, "src/server/booking.ts")).not.toContain("bookingContext");
    expect(capabilitiesFor(DIGESTED["companies-booking"]!)).not.toContain("site-assistant.chat-booking");
  });
});

describe("--site-assistant --booking, one business: the card books in place", () => {
  it("changes exactly the files it names, and every other file is 0.50.0's", async () => {
    const p = await plan("single-booking");
    expect(chatBooking(DIGESTED["single-booking"]!)).toBe(true);
    expect(moved(at050("single-booking"), digestOf(p))).toEqual(BOOKING_CHANGES);
  });

  it("proposes the booking page's own open times on the booking glue's context, and marks the card by its type's key alone", async () => {
    const p = await plan("single-booking");
    const glue = code(file(p, "src/server/site-assistant.ts"));
    expect(glue).toContain('import { proposeCallTimes, type ProposedCallTimes } from "@adminigloo/booking";');
    expect(glue).toContain('import { bookingContext } from "@/server/booking";');
    expect(glue).toContain("return proposeCallTimes(bookingContext(), { count: SITE_ASSISTANT_CALL_TIMES });");
    expect(glue).toContain("export const SITE_ASSISTANT_CALL_TIMES = 3;");
    expect(glue).toContain("booking: { typeKey: proposed.type.key },");
    // Never where the booking API is: no base URL, no path, on the card.
    expect(glue).not.toMatch(/baseUrl|\/api\/calls/);
    // The route still hands it in as before.
    expect(glue).toContain("cards: { call_times: siteAssistantCallTimes },");
    const ctx = code(file(p, "src/server/booking.ts"));
    expect(ctx).toContain("export function bookingContext(): BookingContext {\n  return { db, tenantId: BOOKING_TENANT, busySource };\n}");
    expect(ctx).toContain("type BookingContext,");
  });

  it("falls back to the overlay's link-only card on nothing to offer and on any error", async () => {
    const glue = code(file(await plan("single-booking"), "src/server/site-assistant.ts"));
    const linkOnly = 'const linkOnly: CallTimesCardWire = { kind: "call_times", typeName: FIRST_CALL.name, durationMinutes: FIRST_CALL.minutes, times: [], bookHref: PROFILE.words.bookingPath };';
    expect(glue).toContain(linkOnly);
    expect(glue).toMatch(/try \{\n\s+proposed = await propose\(\);\n\s+\} catch \{\n\s+proposed = null;\n\s+\}/);
    expect(glue).toContain("if (!proposed || proposed.slots.length === 0) return linkOnly;");
  });

  it("draws <QuickBook> in a bookable card over /api/calls, with the panel's context, attributed to the assistant", async () => {
    const launcher = code(file(await plan("single-booking"), "src/components/SiteAssistantLauncher.tsx"));
    expect(launcher.startsWith('"use client";')).toBe(true);
    expect(launcher).toContain('import { QuickBook } from "@adminigloo/booking-widget";');
    expect(launcher).toContain("type BookableCallTimesCard, type SiteAssistantCardContext } from \"@adminigloo/assistant-widget/site\";");
    expect(launcher).toContain("renderBooking={renderBooking}");
    for (const prop of [
      'baseUrl="/api/calls"',
      "typeKey={card.booking.typeKey}",
      "times={card.times}",
      'fallbackHref="/book"',
      'source="assistant"',
      "readOnly={!context.newest}",
      "booked={context.booked}",
      "onBooked={(booking) => context.onBooked({ start: booking.start, manageUrl: booking.manageUrl })}",
      "onStatus={context.announce}",
      "theme={context.theme}",
      "locale={context.locale}",
    ]) {
      expect(launcher, prop).toContain(prop);
    }
    // The single-business booking page is where the card falls back to.
    expect(file(await plan("single-booking"), "app/(site)/book/page.tsx")).toContain('<BookingWidget baseUrl="/api/calls" />');
  });

  it("says where a booking's name and email go: the intro, the privacy page and the README", async () => {
    const p = await plan("single-booking");
    const intro = file(p, "src/assistant/launcher.ts");
    expect(intro).toContain("nothing you type is kept here. Please don't share personal details in a question. A call you book in the card under an answer goes to the booking system");
    // The privacy page is written with a public site (or something to sell): here, with --marketing.
    const legal = file(await planEmit(TEMPLATE_DIR, "/out", { ...DIGESTED["single-booking"]!, includeMarketing: true }), "src/legal.ts");
    expect(legal).toContain("A call you book in the card under an answer is booked like one on the booking page");
    expect(legal).toContain("never sent to Anthropic");
    const linkOnlyLegal = file(await planEmit(TEMPLATE_DIR, "/out", { ...DIGESTED["companies-booking"]!, includeMarketing: true }), "src/legal.ts");
    expect(linkOnlyLegal).toContain("heading: \"The chat on this site\"");
    expect(linkOnlyLegal).not.toContain("A call you book in the card");
    const readme = file(p, "README.md");
    expect(readme).toContain("- **Booking in the chat**:");
    expect(readme).not.toContain("**Real open times in the chat.**");
    expect(readme).toContain("**The assistant booking anything itself.**");
    expect(file(await plan("single"), "README.md")).toContain("**Real open times in the chat.**");
  });

  it("writes a test of the card into the project's unit suite, and states the capability", async () => {
    const p = await plan("single-booking");
    const test = file(p, "src/server/__tests__/site-assistant-booking.test.ts");
    expect(test).toContain('import { SITE_ASSISTANT_CALL_TIMES, siteAssistantCallTimes } from "../site-assistant";');
    expect(test).toContain("expect(card).toEqual(LINK_ONLY);");
    expect(test).not.toMatch(/__SCOPE/);
    expect(capabilitiesFor(DIGESTED["single-booking"]!)).toContain("site-assistant.chat-booking");
    // Booking's two packages and the panel's, each once.
    const pkgs = packagesFor(DIGESTED["single-booking"]!);
    for (const name of ["@adminigloo/booking", "@adminigloo/booking-widget", "@adminigloo/assistant-widget", "@adminigloo/site-assistant"]) expect(pkgs.filter((pkg) => pkg === name), name).toHaveLength(1);
  });

  it("tells a 0.50 project what changed when it upgrades, and no other project", () => {
    const note = (answers: Answers) => upgradeNotesFor(answers, "0.50.0").filter((line) => line.includes("<QuickBook>"));
    expect(note(DIGESTED["single-booking"]!)).toHaveLength(1);
    expect(note(DIGESTED["single-booking"]!)[0]).toContain("fold their .new");
    expect(upgradeNotesFor(DIGESTED["single-booking"]!, "0.51.0").some((line) => line.includes("<QuickBook>"))).toBe(false);
    for (const name of ["single", "companies-marketing", "companies-booking"]) expect(note(DIGESTED[name]!), name).toEqual([]);
  });
});

describe("the four overlay edits are anchored: a moved anchor fails the plan loudly", () => {
  const answers: Answers = { ...DEFAULT_ANSWERS, tenantNoun: "none", includeAi: true, includeSiteAssistant: true, includeBooking: true };

  it("each refuses a file without its anchor, naming the overlay file", () => {
    expect(() => withBookableCard("export const nothing = 1;\n", answers)).toThrow(/overlays\/site-assistant\/src\/server\/site-assistant\.ts/);
    expect(() => withQuickBook("export const nothing = 1;\n", answers)).toThrow(/SiteAssistantLauncher\.tsx/);
    expect(() => withBookingIntro("export const nothing = 1;\n")).toThrow(/launcher\.ts/);
    expect(() => withBookingLines("export const nothing = 1;\n")).toThrow(/assistant\/lines\.ts/);
  });

  it("refuses a card builder whose stub changed, rather than leaving the old one beside the new", async () => {
    const p = await planEmit(TEMPLATE_DIR, "/out", { ...answers, includeBooking: false });
    const glue = file(p, "src/server/site-assistant.ts");
    expect(() => withBookableCard(glue.replace("times: [], bookHref", "times: [] , bookHref"), answers)).toThrow(/no longer has exactly one/);
    // And the real overlay goes through, with the link-only stub gone.
    const wired = withBookableCard(glue, answers);
    expect(wired.match(/export async function siteAssistantCallTimes\(/g)).toHaveLength(1);
    expect(wired).not.toContain("No booking code is wired to the");
  });
});
