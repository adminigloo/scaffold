/**
 * THE DEMO'S VETTED LINES, BOTH WAYS THE GENERATOR WRITES THEM (create-app
 * 0.51), held to @adminigloo/site-assistant's own check from workspace source.
 * Without in-chat booking, `callTimes` and `book` send the visitor to the
 * booking page (the overlay's lines.ts, as it is). With it (--site-assistant
 * --booking, one business), they say a time is picked and confirmed in the
 * card under the answer or at /book, and `book` still says first that the
 * assistant can't book one itself.
 *
 * Every line must pass the check unchanged and cover its own topic: the
 * generated project's src/assistant/__tests__/profile.test.ts says the same
 * of whichever lines it has, but CI generates one configuration, so both are
 * held here. No model, no database, no environment.
 *
 * Loaded by URL: the overlay's files import `__SCOPE__/…` types (erased when
 * they run, unresolvable to this package's tsc), and the check is another
 * package's source.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { BOOKING_PAGE_LINES, CHAT_BOOKING_LINES, withBookingLines } from "../site-assistant-emit.js";
import { planFor } from "./plan-digest.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const OVERLAY_ASSISTANT = join(here, "..", "..", "overlays", "site-assistant", "src", "assistant");
const SITE_ASSISTANT_SRC = join(here, "..", "..", "..", "site-assistant", "src");

/* eslint-disable @typescript-eslint/no-explicit-any -- modules loaded by URL */
const load = (path: string): Promise<any> => import(pathToFileURL(path).href);

interface Checked {
  readonly text: string;
  readonly codes: readonly string[];
  readonly callTimes: boolean;
  readonly links: ReadonlyArray<{ readonly href: string }>;
}

async function variants() {
  const [{ PROFILE }, { createSiteCheck }, { createSiteKnowledge }, { fixedLineFailures }] = await Promise.all([
    load(join(OVERLAY_ASSISTANT, "profile.ts")),
    load(join(SITE_ASSISTANT_SRC, "check.ts")),
    load(join(SITE_ASSISTANT_SRC, "knowledge.ts")),
    load(join(SITE_ASSISTANT_SRC, "test.ts")),
  ]);
  const booking = { ...PROFILE, lines: { ...PROFILE.lines, texts: { ...PROFILE.lines.texts, ...CHAT_BOOKING_LINES } } };
  return [
    ["the booking page only (every project without in-chat booking)", PROFILE],
    ["the card or /book (--site-assistant --booking, one business)", booking],
  ].map(([name, profile]) => {
    const check = createSiteCheck(profile);
    const ctx = createSiteKnowledge(profile).agentHonestyContext();
    return {
      name: name as string,
      texts: (profile as typeof PROFILE).lines.texts as Record<string, string>,
      failures: () => fixedLineFailures(check, ctx, (profile as typeof PROFILE).lines.texts) as unknown[],
      checked: (reply: string, message: string): Checked => check.checkAgentReply({ reply, message, visitorText: message }, ctx),
      pages: ctx.pages as ReadonlySet<string> | ReadonlyMap<string, unknown>,
    };
  });
}

describe("the vetted lines, as each project has them", async () => {
  const all = await variants();

  for (const variant of all) {
    it(`${variant.name}: every line passes the check unchanged and covers its own topic`, () => {
      expect(variant.failures()).toEqual([]);
    });

    it(`${variant.name}: every line links only to pages the assistant reads`, () => {
      for (const [key, line] of Object.entries(variant.texts)) {
        for (const link of variant.checked(line, "Thanks.").links) expect(variant.pages.has(link.href), `${key}: ${link.href}`).toBe(true);
      }
    });

    it(`${variant.name}: a false booking is taken out, the book line stands in its place, and the card comes with it`, () => {
      const result = variant.checked("Done! I've booked you for Tuesday at 10am.", "Can you book me a call?");
      expect(result.text).toContain(variant.texts.book);
      expect(result.text).not.toMatch(/I've booked you/);
      expect(result.callTimes).toBe(true);
    });
  }

  it("the overlay's lines are the booking page's: the anchors the --booking variant replaces", () => {
    const [plain] = all;
    expect(plain!.texts.callTimes).toBe(BOOKING_PAGE_LINES.callTimes);
    expect(plain!.texts.book).toBe(BOOKING_PAGE_LINES.book);
  });

  it("with in-chat booking they name the card and /book, and the assistant still books nothing itself", () => {
    for (const line of Object.values(CHAT_BOOKING_LINES)) {
      expect(line).toContain("in the card under this answer");
      expect(line).toContain("/book");
      expect(line).toMatch(/\bconfirm it\b/);
      expect(line).toMatch(/nothing is booked/);
    }
    expect(CHAT_BOOKING_LINES.book).toMatch(/^I can't book a call or hold a time for you/);
    for (const line of Object.values(BOOKING_PAGE_LINES)) expect(line).not.toContain("card");
  });
});

describe("the lines.ts each project is written with", () => {
  const overlay = readFileSync(join(OVERLAY_ASSISTANT, "lines.ts"), "utf8");

  it("--booking, one business: the overlay's file with exactly the two lines changed", async () => {
    const written = (await planFor("single-booking")).files.get(join("src", "assistant", "lines.ts"))!;
    expect(written).toContain(`callTimes: ${JSON.stringify(CHAT_BOOKING_LINES.callTimes)},`);
    expect(written).toContain(`book: ${JSON.stringify(CHAT_BOOKING_LINES.book)},`);
    expect(written).not.toContain(BOOKING_PAGE_LINES.callTimes);
    expect(written).not.toContain(BOOKING_PAGE_LINES.book);
    // Everything else is the overlay's, line for line (the scope token rendered).
    const rendered = overlay.replace(/__SCOPE__/g, "@adminigloo");
    expect(written).toBe(withBookingLines(rendered));
    const changed = written.split("\n").filter((line) => !rendered.split("\n").includes(line));
    expect(changed).toHaveLength(3);
  });

  it("every other --site-assistant project: the overlay's file as it is", async () => {
    for (const name of ["single", "companies-marketing", "companies-booking"]) {
      const written = (await planFor(name)).files.get(join("src", "assistant", "lines.ts"))!;
      expect(written, name).toBe(overlay.replace(/__SCOPE__/g, "@adminigloo"));
    }
  });

  it("refuses an overlay whose lines moved, naming the file", () => {
    expect(() => withBookingLines(overlay.replace(BOOKING_PAGE_LINES.book, "I can't book anything."))).toThrow(/overlays\/site-assistant\/src\/assistant\/lines\.ts/);
  });
});
