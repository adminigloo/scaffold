import type { SitePage, SiteProfile } from "__SCOPE__/site-assistant";

/**
 * WHAT THE PUBLIC ASSISTANT KNOWS: the site's pages, and the few facts it
 * kept guessing. One of the assistant's four config files (persona.ts,
 * facts.ts, capabilities.ts, lines.ts; profile.ts puts them together).
 *
 * A MADE-UP DEMO BUSINESS. Fernbank Garden Design, in the invented town of
 * Quillford, does not exist: its phone number is a 555-01xx number and its
 * email is on .example, which no one can own. It is here so the assistant
 * has something real-shaped to answer from on day one, and so every hook the
 * check offers is filled in once. Replace it with your own business before
 * SITE_ASSISTANT_PUBLIC is ever "on":
 *
 *   1. PAGES: your public pages, each with its own words as `body` (the
 *      assistant can't know a fact your pages don't publish). The list
 *      llms.txt is written from is src/site-pages.ts; the simplest start is
 *      its SITE_PAGES with a `body` added to each page.
 *   2. FACTS: what your pages leave out that visitors keep asking, said once
 *      in your own words, and "what we don't do (yet)", each with the nearest
 *      thing you do instead.
 *   3. CONTACTS and the transforms: your own phone and email exactly as your
 *      pages print them (the model never reads them; it points to the page).
 *
 * Then run the tests (src/assistant/__tests__/profile.test.ts holds every
 * line to the check) and read docs/assistant-testing.md.
 */

export const PHONE = "(555) 010-0142";
export const EMAIL = "hello@fernbank.example";

/**
 * THE FIRST CALL, said once: what the booking page offers and how long it
 * takes. The /book page's words and the facts block below are written from
 * it, and so is the card under a "let's book" answer
 * (src/server/site-assistant.ts, siteAssistantCallTimes): the card can't
 * name a call, or a length, the pages don't. Change it here and all three
 * follow.
 */
export const FIRST_CALL = { name: "First call", minutes: 20 } as const;

/** The demo business's pages, in the site's order. Every `body` is the page's own words. */
export const PAGES: readonly SitePage[] = [
  {
    path: "/",
    title: "Home",
    summary: "Fernbank Garden Design draws garden plans and planting plans for homes in Quillford.",
    body: [
      "Fernbank Garden Design draws garden plans and planting plans for homes in Quillford: back gardens, front gardens and small courtyards.",
      "The first call is free: a designer from the studio talks through the garden and says what they'd look at first.",
      "Book a first call on /book.",
    ].join("\n\n"),
  },
  {
    path: "/services",
    title: "Services",
    summary: "What the studio does: garden plans, planting plans, and small spaces such as courtyards and balconies.",
    body: [
      "Garden plans: a drawn plan of the whole garden, with paths, beds, lawn and seating, to scale.",
      "Planting plans: which plants go where, chosen for the garden's sun, shade and soil, with a care calendar for the first year.",
      "Small spaces: courtyards, balconies and side passages, drawn the same way.",
      "What the studio doesn't do: it doesn't build or plant gardens, look after them or sell plants. Its plans go to the landscaper of the owner's choice.",
    ].join("\n\n"),
  },
  {
    path: "/about",
    title: "About",
    summary: "A small garden design studio in Quillford: the designer on the first call is the one who draws the plan.",
    body: [
      "Fernbank is a small garden design studio in Quillford. The designer on the first call is the one who draws the plan.",
      "The studio works for homeowners, and for anyone with a garden they want to change.",
      `You can reach the studio by email, or by phone ${PHONE}.`,
    ].join("\n\n"),
  },
  {
    path: "/book",
    title: "Book a first call",
    summary: `Pick a first-call time and confirm it; the call is free and takes ${FIRST_CALL.minutes} minutes.`,
    body: [
      `Pick a first-call time that suits you and confirm it here. The call is free and takes ${FIRST_CALL.minutes} minutes.`,
      `Rather call or write? ${PHONE}, or ${EMAIL}.`,
    ].join("\n\n"),
  },
  {
    path: "/privacy",
    title: "Privacy",
    summary: "What the site keeps, and what it doesn't.",
    body: "The chat keeps nothing you type in it. The booking form keeps what you enter there.",
  },
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The studio's own phone and email, out of a page's words before the model
 * or the check reads them: the assistant points to /book and /about instead
 * of repeating them (and a reply that does repeat them is dropped).
 */
export function withoutContacts(text: string): string {
  let out = text;
  for (const contact of [PHONE, EMAIL]) {
    const escaped = escapeRegExp(contact);
    out = out
      .replace(new RegExp(String.raw`\s*Rather call or write\?\s*${escaped}[,.]?\s*(?:or\s+)?`, "g"), " ")
      .replace(new RegExp(String.raw`,?\s*(?:or\s+)?by phone\s+${escaped}`, "gi"), "")
      .replace(new RegExp(String.raw`,?\s*(?:or\s+)?${escaped}\.?`, "g"), "");
  }
  return out.replace(/[ \t]+/g, " ").replace(/\s+([.,])/g, "$1").trim();
}

/**
 * THE FACTS BLOCK, right under "THE SITE'S PAGES" in the prompt: what the
 * model kept guessing, said once, in the pages' own words. "What we don't do
 * (yet)" is the half that matters most: each thing the business doesn't do,
 * with the nearest thing it does, so "no" never ends at a dead end.
 */
export const FACTS = [
  "## About the studio",
  `Fernbank Garden Design is a small garden design studio in Quillford. The first call is free and takes ${FIRST_CALL.minutes} minutes, booked at /book.`,
  "No page gives a price, a timeline or how long a plan takes to draw; the studio says those on a first call.",
  "",
  "## What the studio doesn't do (yet)",
  "- It doesn't build or plant gardens. Nearest: a garden plan any landscaper can build from (/services).",
  "- It doesn't look after gardens: no mowing, pruning or weeding visits. Nearest: the care calendar that comes with a planting plan (/services).",
  "- It doesn't sell plants. Nearest: a planting plan says which plants go where (/services).",
  "- No page names a landscaper, a nursery or a past client.",
].join("\n");

/** How the site is laid out, one line per path, each said only when its path is among the pages read. */
export const LAYOUT_LINES: SiteProfile["prompt"]["layoutLines"] = [
  ["/services", "/services lists what the studio does, one kind of plan at a time, and what it doesn't do."],
  ["/book", "The studio's phone and email are on /book and /about; point there rather than repeating them."],
];

/** The note beside a message that asks where to write or call. */
export const CONTACT_NOTE = "(If they'd rather call or write: the studio's phone and email are on /book and /about.)";

/** What the assistant reads and may name. */
export const KNOWLEDGE: SiteProfile["knowledge"] = {
  pages: PAGES,
  // Paths it neither reads nor links.
  leftOut: new Set(["/privacy"]),
  // Sections read by their one-line summary only (none here).
  summaryOnlySections: new Set(),
  // Live sites of the business's own a reply may name, host → link label (none here).
  sites: new Map(),
  // Paths that exist but are neither read nor linked.
  plainPaths: new Set(["/llms.txt", "/privacy"]),
  contacts: [PHONE, EMAIL],
  pageTransforms: [withoutContacts],
};
