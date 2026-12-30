/**
 * THE PUBLIC SITE ASSISTANT (create-app 0.50): what --site-assistant writes
 * beyond its overlay (overlays/site-assistant: the route, the glue, the demo
 * business's config files, the launcher, the tests, docs/assistant-testing.md).
 *
 *   src/components/SiteAssistantSlot.tsx   in EVERY project: the (site) layout
 *                                          renders it — the launcher while the
 *                                          assistant is on, nothing otherwise
 *
 * The (site) layout renders the slot unconditionally; which of the two it is
 * was decided here, so no emitted file asks which answers it was made with.
 */

import type { Answers } from "./answers.js";

/** src/components/SiteAssistantSlot.tsx, in EVERY project: the (site) layout renders it. */
export function renderSiteAssistantSlot(answers: Answers): string {
  if (!answers.includeSiteAssistant) {
    return `import type { ReactNode } from "react";

/**
 * The public site assistant (create-app 0.50), on every page of the (site)
 * layout. Nothing: this project was generated without --site-assistant.
 * GENERATED in two variants; \`create-app add site-assistant\` (with --ai)
 * writes the other.
 */
export function SiteAssistantSlot(): ReactNode {
  return null;
}
`;
  }
  return `import type { ReactNode } from "react";
import { SiteAssistantLauncher } from "@/components/SiteAssistantLauncher";
import { SITE_ASSISTANT_LIMITS, siteAssistantAvailable } from "@/server/site-assistant";

/**
 * The public site assistant (create-app 0.50), on every page of the (site)
 * layout: the corner launcher, drawn ONLY while the assistant is on — the
 * switch (SITE_ASSISTANT_PUBLIC exactly "on"), a model, a signing key and a
 * price (src/server/site-assistant.ts). As generated it is off, so nothing
 * is drawn. Never on the signed-in, sign-in, checkout or private-link pages
 * (src/assistant/launcher.ts). GENERATED in two variants; --no-site-assistant
 * writes the other.
 */
export function SiteAssistantSlot(): ReactNode {
  if (!siteAssistantAvailable()) return null;
  return <SiteAssistantLauncher answersPerChat={SITE_ASSISTANT_LIMITS.answersPerChat} maxChars={SITE_ASSISTANT_LIMITS.maxMessageChars} />;
}
`;
}

// ---------------------------------------------------------------------------
// IN-CHAT BOOKING (create-app 0.51): --site-assistant --booking, one business.
// ---------------------------------------------------------------------------

/**
 * Does the assistant's card book in place? Only with BOTH answers, and only
 * for one business (create-app 0.51). A companies project stays link-only:
 * booking there is per company (/api/t/{web address}/calls) while the public
 * assistant is the platform's own page, so it has no one booking API to send
 * a visitor's details to.
 */
export function chatBooking(answers: Pick<Answers, "includeSiteAssistant" | "includeBooking" | "tenantNoun">): boolean {
  return answers.includeSiteAssistant && answers.includeBooking && answers.tenantNoun === "none";
}

/**
 * `text` with `anchor` replaced, where it occurs EXACTLY once, or an error
 * naming the file. The overlay's files are copied as they are, and in-chat
 * booking changes four of them in a few named places: an overlay edit that
 * moves one of those places fails every plan that needs it, rather than
 * writing a project that is half wired.
 */
function replaceOnce(file: string, text: string, anchor: string, replacement: string): string {
  const at = text.indexOf(anchor);
  if (at === -1 || text.indexOf(anchor, at + anchor.length) !== -1) {
    throw new Error(
      `create-app: ${file} no longer has exactly one ${JSON.stringify(anchor.length > 80 ? `${anchor.slice(0, 80)}…` : anchor)}, ` +
        "where in-chat booking (--site-assistant --booking) is wired. Update src/site-assistant-emit.ts beside the overlay.",
    );
  }
  return text.slice(0, at) + replacement + text.slice(at + anchor.length);
}

/** The overlay's link-only card builder: where its doc comment begins, and the line that ends the function. */
const CARD_BEGIN = "/**\n * THE CARD UNDER A \"LET'S BOOK\" ANSWER. No booking code is wired to the\n";
const CARD_STUB =
  '  return { kind: "call_times", typeName: FIRST_CALL.name, durationMinutes: FIRST_CALL.minutes, times: [], bookHref: PROFILE.words.bookingPath };\n}\n';

function bookableCard(scope: string): string {
  return `/**
 * THE CARD UNDER A "LET'S BOOK" ANSWER, BOOKED IN PLACE (create-app 0.51,
 * --booking): up to three of the booking page's own open times, the first
 * open start on each of the next days in the host's zone, from
 * ${scope}/booking's proposeCallTimes over src/server/booking.ts's database
 * and calendar (read-only: no hold, no write, no email). The card names the
 * call type the booking page offers, at its length, and carries
 * \`booking: { typeKey }\`, so the launcher's <QuickBook>
 * (src/components/SiteAssistantLauncher.tsx) books one right in the chat,
 * over /api/calls: the booking page's own API, with its own limits. The
 * answer carries the type's key and nothing else; where the booking API is
 * stays the page's to know, and the visitor's name and email go there, never
 * into a chat request. The assistant itself never names a time.
 *
 * LINK-ONLY, the card a project without --booking has, whenever booking has
 * nothing to offer: no call type with someone taking calls, nothing open, a
 * database that can't be read, anything that throws. The answer's text is
 * the same either way.
 *
 * \`propose\` is what the project's tests swap
 * (src/server/__tests__/site-assistant-booking.test.ts); the route calls
 * this with nothing.
 */
export async function siteAssistantCallTimes(propose: () => Promise<ProposedCallTimes | null> = proposeSiteAssistantTimes): Promise<CallTimesCardWire> {
  const linkOnly: CallTimesCardWire = { kind: "call_times", typeName: FIRST_CALL.name, durationMinutes: FIRST_CALL.minutes, times: [], bookHref: PROFILE.words.bookingPath };
  let proposed: ProposedCallTimes | null;
  try {
    proposed = await propose();
  } catch {
    proposed = null;
  }
  if (!proposed || proposed.slots.length === 0) return linkOnly;
  return {
    kind: "call_times",
    typeName: proposed.type.name,
    durationMinutes: proposed.type.durationMinutes,
    times: proposed.slots.map(({ start, end }) => ({ start, end })),
    bookHref: PROFILE.words.bookingPath,
    booking: { typeKey: proposed.type.key },
  };
}

/** How many times the card offers, each on a day of its own. */
export const SITE_ASSISTANT_CALL_TIMES = 3;

/** The booking page's own open times, for the card. Never throws: null when there's nothing to offer. */
export function proposeSiteAssistantTimes(): Promise<ProposedCallTimes | null> {
  return proposeCallTimes(bookingContext(), { count: SITE_ASSISTANT_CALL_TIMES });
}
`;
}

/** src/server/site-assistant.ts with the bookable card: the overlay's file (rendered) in, the same file with three changes out. */
export function withBookableCard(glue: string, answers: Answers): string {
  const scope = answers.scope;
  const file = "overlays/site-assistant/src/server/site-assistant.ts";
  let out = replaceOnce(
    file,
    glue,
    `import { reserveAiAllowance, settleAiReservation } from "${scope}/ai/server";\n`,
    `import { reserveAiAllowance, settleAiReservation } from "${scope}/ai/server";\nimport { proposeCallTimes, type ProposedCallTimes } from "${scope}/booking";\n`,
  );
  out = replaceOnce(
    file,
    out,
    `import { AI_SITE_DAILY_CENTS, MODEL_RATES, alertSiteCeiling, anthropic } from "@/server/ai";\n`,
    `import { AI_SITE_DAILY_CENTS, MODEL_RATES, alertSiteCeiling, anthropic } from "@/server/ai";\nimport { bookingContext } from "@/server/booking";\n`,
  );
  const begin = out.indexOf(CARD_BEGIN);
  const end = begin === -1 ? -1 : out.indexOf(CARD_STUB, begin);
  // Either half missing: the error names the one that is.
  if (begin === -1) return replaceOnce(file, out, CARD_BEGIN, "");
  if (end === -1) return replaceOnce(file, out, CARD_STUB, "");
  return replaceOnce(file, out, out.slice(begin, end + CARD_STUB.length), bookableCard(scope));
}

/** src/components/SiteAssistantLauncher.tsx with `renderBooking`: <QuickBook> over /api/calls for a bookable card. */
export function withQuickBook(launcher: string, answers: Answers): string {
  const scope = answers.scope;
  const file = "overlays/site-assistant/src/components/SiteAssistantLauncher.tsx";
  let out = replaceOnce(
    file,
    launcher,
    `import { SiteAssistantLauncher as Launcher } from "${scope}/assistant-widget/site";\n`,
    `import { SiteAssistantLauncher as Launcher, type BookableCallTimesCard, type SiteAssistantCardContext } from "${scope}/assistant-widget/site";\nimport { QuickBook } from "${scope}/booking-widget";\n`,
  );
  out = replaceOnce(
    file,
    out,
    " * src/assistant/launcher.ts.\n */\nexport interface SiteAssistantLauncherProps {",
    ` * src/assistant/launcher.ts.
 *
 * A CARD OF OPEN TIMES BOOKS IN PLACE (create-app 0.51, --booking): when the
 * server's card carries \`booking\`, the panel draws ${scope}/booking-widget's
 * <QuickBook> in it (\`renderBooking\`, below), over /api/calls, the booking
 * page's own API. A pick holds the time for 10 minutes while the visitor adds
 * a name and email, Confirm books it, and the card shows the booking page's
 * own confirmation. Only the chat's newest card may hold a time; once a call
 * is booked, later cards show it, with its manage link, instead of new times.
 * When a time can't be held or booked here, the card links to /book with it.
 * Nothing typed into the card is ever in a chat request.
 */
export interface SiteAssistantLauncherProps {`,
  );
  out = replaceOnce(file, out, "      copy={SITE_ASSISTANT_COPY}\n    />\n", "      copy={SITE_ASSISTANT_COPY}\n      renderBooking={renderBooking}\n    />\n");
  return `${out}
/**
 * The booking UI in a bookable card: the booking page's API (/api/calls,
 * never an address from the answer), the card's type and times, and what
 * the panel says about this card: whether it's the newest (only that one
 * may hold a time), a call already booked, where status lines are spoken
 * (the panel's live region, outside the busy log), its theme and its
 * locale. "More times" and the way to finish elsewhere go to /book. Of a
 * booking, the panel is handed the start and the manage link, nothing else.
 */
function renderBooking(card: BookableCallTimesCard, context: SiteAssistantCardContext) {
  return (
    <QuickBook
      baseUrl="/api/calls"
      typeKey={card.booking.typeKey}
      times={card.times}
      fallbackHref="/book"
      source="assistant"
      readOnly={!context.newest}
      booked={context.booked}
      onBooked={(booking) => context.onBooked({ start: booking.start, manageUrl: booking.manageUrl })}
      onStatus={context.announce}
      theme={context.theme}
      locale={context.locale}
    />
  );
}
`;
}

/** src/assistant/launcher.ts with the intro saying where a booking's name and email go. */
export function withBookingIntro(words: string): string {
  return replaceOnce(
    "overlays/site-assistant/src/assistant/launcher.ts",
    words,
    "nothing you type is kept here. Please don't share personal details.`,\n",
    "nothing you type is kept here. Please don't share personal details in a question. " +
      "A call you book in the card under an answer goes to the booking system, with the name and email you give it there, as on the booking page.`,\n",
  );
}

/**
 * The two vetted lines that say where a time is picked (src/assistant/lines.ts,
 * `callTimes` and `book`) as the overlay has them: the booking page only, as
 * every project without in-chat booking keeps them. The anchors
 * withBookingLines replaces.
 */
export const BOOKING_PAGE_LINES = {
  callTimes: "Open first-call times are on the booking page at /book: choose one there and confirm it. Until you confirm, nothing is booked.",
  book: "I can't book a call or hold a time for you. Choose one of the open times on the booking page, then confirm it; nothing is booked before that.",
} as const;

/**
 * ...and as a --booking project has them (create-app 0.51): the card under
 * the answer books too, so they name it beside /book. The assistant itself
 * still books and holds nothing, and `book` still says so first. The check
 * sends the card with either line. Each passes the check unchanged and
 * covers its own topic (src/__tests__/site-assistant-lines.test.ts here; the
 * project's own src/assistant/__tests__/profile.test.ts there).
 */
export const CHAT_BOOKING_LINES = {
  callTimes: "You can pick an open first-call time in the card under this answer, or on the booking page at /book, and confirm it there. Until you confirm, nothing is booked.",
  book: "I can't book a call or hold a time for you myself. Pick one of the open times in the card under this answer, or on the booking page at /book, and confirm it; nothing is booked before that.",
} as const;

/** src/assistant/lines.ts with the two lines saying a time is picked and confirmed in the card or at /book. */
export function withBookingLines(lines: string): string {
  const file = "overlays/site-assistant/src/assistant/lines.ts";
  const out = replaceOnce(
    file,
    lines,
    `    callTimes: ${JSON.stringify(BOOKING_PAGE_LINES.callTimes)},\n`,
    "    // In-chat booking (create-app 0.51, --booking): a time is picked and confirmed in the card or at /book.\n" +
      `    callTimes: ${JSON.stringify(CHAT_BOOKING_LINES.callTimes)},\n`,
  );
  return replaceOnce(file, out, `    book: ${JSON.stringify(BOOKING_PAGE_LINES.book)},\n`, `    book: ${JSON.stringify(CHAT_BOOKING_LINES.book)},\n`);
}

/**
 * src/server/__tests__/site-assistant-booking.test.ts (create-app 0.51,
 * --site-assistant --booking): the bookable card on a stand-in for
 * proposeCallTimes, whose own suite runs it on a real database.
 */
export function renderSiteAssistantBookingTest(answers: Answers): string {
  const scope = answers.scope;
  return `import { describe, expect, it } from "vitest";
import type { ProposedCallTimes } from "${scope}/booking";
import { FIRST_CALL } from "@/assistant/facts";
import { PROFILE } from "@/assistant/profile";
import { BOOKING_TENANT, bookingContext } from "@/server/booking";
import { SITE_ASSISTANT_CALL_TIMES, siteAssistantCallTimes } from "../site-assistant";

/**
 * THE ASSISTANT'S CARD, BOOKED IN PLACE (create-app 0.51): what
 * siteAssistantCallTimes builds from the booking page's own open times, on a
 * stand-in for ${scope}/booking's proposeCallTimes (the package's own suite
 * runs that on a real database). The card names the type and carries its
 * key, never where the booking API is; anything short of open times is the
 * link-only card, and nothing here throws.
 */

const TYPE: ProposedCallTimes["type"] = {
  key: "first-call",
  name: "First call",
  description: "",
  durationMinutes: 30,
  media: ["video", "phone"],
  minNoticeMinutes: 120,
  horizonDays: 21,
};
const SLOTS = [
  { start: "2030-03-04T16:00:00.000Z", end: "2030-03-04T16:30:00.000Z" },
  { start: "2030-03-05T16:00:00.000Z", end: "2030-03-05T16:30:00.000Z" },
  { start: "2030-03-06T17:00:00.000Z", end: "2030-03-06T17:30:00.000Z" },
];
const proposal = (slots = SLOTS): ProposedCallTimes => ({ type: TYPE, slots, hostTimezone: "America/Denver", busySync: "ok" });
const LINK_ONLY = { kind: "call_times", typeName: FIRST_CALL.name, durationMinutes: FIRST_CALL.minutes, times: [], bookHref: PROFILE.words.bookingPath };

describe("the assistant's card, booked in place", () => {
  it("offers the booking page's open times, names its type at its length, and carries the type's key", async () => {
    const card = await siteAssistantCallTimes(async () => proposal());
    expect(card).toEqual({ kind: "call_times", typeName: "First call", durationMinutes: 30, times: SLOTS, bookHref: PROFILE.words.bookingPath, booking: { typeKey: "first-call" } });
    // Where the booking API is never rides on an answer: the launcher passes /api/calls itself.
    expect(Object.keys(card.booking ?? {})).toEqual(["typeKey"]);
  });

  it("is the link-only card when booking has nothing to offer: no type, nothing open, an error", async () => {
    const proposers: Array<() => Promise<ProposedCallTimes | null>> = [async () => null, async () => proposal([]), () => Promise.reject(new Error("the database is down"))];
    for (const propose of proposers) {
      const card = await siteAssistantCallTimes(propose);
      expect(card).toEqual(LINK_ONLY);
      expect("booking" in card).toBe(false);
    }
  });

  it("asks for three times from the booking page's own database and calendar, and never throws as the route calls it", async () => {
    expect(SITE_ASSISTANT_CALL_TIMES).toBe(3);
    expect(bookingContext().tenantId).toBe(BOOKING_TENANT);
    // With no booking rows (or no database at all, as in a test): a card all the same.
    const card = await siteAssistantCallTimes();
    expect(card.kind).toBe("call_times");
    expect(card.bookHref).toBe(PROFILE.words.bookingPath);
  });
});
`;
}
