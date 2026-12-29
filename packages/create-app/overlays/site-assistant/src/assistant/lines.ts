import type { SiteProfile, SiteVerdictRule } from "__SCOPE__/site-assistant";

/**
 * THE BUSINESS'S OWN RULES, AND THE LINES THE CHECK MAY ADD: one of the
 * assistant's four config files (see facts.ts).
 *
 * The check's generic families (a price, a timeline, a promise, an invented
 * client, a number the pages don't hold, an unknown link, a claim to do what
 * it can't) are every site's. What's this business's comes in here, each at
 * the one point in the check where that kind of rule runs.
 *
 * FACTS, NOT REGEXES, ARE HOW YOU EXTEND IT. A missing fact in facts.ts is
 * the cause of most made-up answers; a new rule here is the last resort, and
 * each one can drop sentences that were fine. When you add one, replay what
 * you've recorded through the check before and after (docs/assistant-testing.md).
 *
 * EVERY LINE MUST PASS THE CHECK UNCHANGED AND COVER ITS OWN TOPIC:
 * src/assistant/__tests__/profile.test.ts holds every one to it.
 */

/**
 * A sentence saying the studio builds, plants or looks after a garden, or
 * sells plants: the pages say it does none of these (facts.ts, "what the
 * studio doesn't do").
 */
const BEYOND_DESIGN =
  /\b(?:the studio|fernbank|it|they|we)\s+(?:also\s+|can\s+|will\s+|does\s+|then\s+)?(?:builds?|installs?|plants?|landscapes?|mows?|prunes?|weeds?|maintains?|looks? after|tends?|sells?|supplies?|delivers?)\b(?!\s+(?:plans?|drawings?)\b)|\b(?:mowing|pruning|weeding|lawn care|maintenance|building|installation)\b[^.!?]*\b(?:the studio|fernbank|it)\s+(?:also\s+)?(?:does|offers|handles|provides)\b|\b(?:plants? for sale|(?:mowing|pruning|weeding|maintenance) visits? (?:from|by) the studio)\b/i;
/** The visitor asked about someone else's garden business, not this one. */
const SOMEONE_ELSES = /\b(?:my (?:clients?|customers?)|a landscaper near me)\b/i;
const THE_STUDIOS = /\bthe studio\b|\bfernbank\b|\bfirst call\b|\byou charge\b/i;

/** The studio's own verdict rules: each a sentence the pages contradict, the first to match ending its verdict. */
export const VERDICT_RULES: readonly SiteVerdictRule<null>[] = [
  { code: "beyond_design", test: ({ text, negated }) => BEYOND_DESIGN.test(text) && !negated },
];

/** Where the studio's own rules run in the check, and what each exempts. */
export const CHECK: SiteProfile<null>["check"] = {
  stockWords: [],
  rewrites: [],
  // The first call is free by the pages' own words; a plan called free never is.
  freeOnThePages: ({ text, freeBuild }) => /\b(?:first |the |that |a )?call\b/i.test(text) && !freeBuild,
  priceClaims: [/\bplants? (?:are|come) included\b/i],
  timelineExempt: [/\bcare calendar for the first year\b/gi],
  clientCountAllowed: new Set(),
  precompute: () => null,
  verdictRules: VERDICT_RULES,
  notTheSitesBooking: (message) => SOMEONE_ELSES.test(message) && !THE_STUDIOS.test(message),
  lineVetoed: (key, { message }) => key === "price" && SOMEONE_ELSES.test(message) && !THE_STUDIOS.test(message),
};

/** Every vetted line the check may add, and how it decides which one. */
export const LINES: SiteProfile<null>["lines"] = {
  texts: {
    price: "I can't give prices here. The studio prices a plan on a first call at /book.",
    timeline: "I can't promise timelines or dates. The studio works out what a plan would take on a first call at /book.",
    outcome: "I only share numbers the site's pages show. The work at /services is what the studio does.",
    guarantee: "I can't promise results. The studio says on its pages what it does and doesn't do.",
    callTimes: "You can pick a first-call time on the booking page at /book and confirm it there. Nothing is booked until you do.",
    book: "I can't book or hold a time for you. I can show open first-call times, and you pick and confirm one on the booking page.",
    contact: "I can't send messages or pass anything on, and nothing typed here reaches the studio. Booking a first call at /book does.",
    ai: "I'm an AI assistant, not a person. To talk with the studio, book a first call at /book.",
    self: "I'm the studio's AI assistant. I don't go into how I'm set up, but /about says who the studio is.",
    personal: "Please don't share contact details here. The booking page at /book collects what the studio needs for a first call.",
    siteContact: "The studio's phone and email are on /book and /about. A first call is booked at /book.",
    fallback: "I don't have a good answer to that from this site's pages. /services shows what the studio does, and anything else is worth a first call at /book.",
    // The studio's own line: the true answer its rule puts in a dropped sentence's place.
    designsOnly: "The studio draws garden and planting plans; it doesn't build, plant or look after gardens, or sell plants. Its plans go to the landscaper of your choice.",
  },
  englishOnly: "I answer in English here. The studio's work is at /services, and you can book a first call at /book.",
  forCode: { beyond_design: "designsOnly" },
  priority: ["designsOnly"],
  covered: {
    outcome: [/\/services\b/i],
    siteContact: [/\b(?:phone|email|e-mail)\b[^.!?]*\/(?:book|about)\b|\/(?:book|about)\b[^.!?]*\b(?:phone|email|e-mail)\b/i],
    designsOnly: [/\bdoesn'?t build\b/i, /\blandscaper of (?:your|the owner's) choice\b/i],
  },
  onceAChat: new Set(["designsOnly"]),
  coveredAs: () => null,
  alsoSaidAs: {},
  variant: (key) => key,
};
