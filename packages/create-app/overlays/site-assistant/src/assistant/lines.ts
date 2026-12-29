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
    price: "I can't quote prices in this chat. A designer prices each plan on a first call, booked at /book.",
    timeline: "I can't put a date or a timeline on a plan. A designer talks that through on a first call at /book.",
    outcome: "I stick to the numbers printed on the site's pages. /services describes what the studio draws.",
    guarantee: "I can't guarantee how a garden turns out. The studio's pages say plainly what it does and what it doesn't.",
    callTimes: "Open first-call times are on the booking page at /book: choose one there and confirm it. Until you confirm, nothing is booked.",
    book: "I can't book a call or hold a time for you. Choose one of the open times on the booking page, then confirm it; nothing is booked before that.",
    contact: "Nothing you write in this chat goes to the studio, and I can't pass a message on. To talk with a designer, book a first call at /book.",
    ai: "I'm an AI, not a person at the studio. On a first call at /book you talk with the designer who would draw your plan.",
    self: "I'm the AI on Fernbank's site, and I don't talk about how I'm built. /about says who the studio is.",
    personal: "You don't need to give me your email or phone number here. The booking form at /book takes what the studio needs to arrange a first call.",
    siteContact: "You'll find the studio's phone number and email on /book and /about, and first calls are booked at /book.",
    fallback: "The site's pages don't give me a good answer to that. /services covers what the studio draws, and a first call at /book is the place for anything else.",
    // The studio's own line: the true answer its rule puts in a dropped sentence's place.
    designsOnly: "The studio draws garden and planting plans; it doesn't build, plant or look after gardens, or sell plants. Its plans go to the landscaper of your choice.",
  },
  englishOnly: "My answers here are in English. /services shows what the studio draws, and first calls are booked at /book.",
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
