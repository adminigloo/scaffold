import { describe, expect, it } from "vitest";
import { createSiteCheck } from "../check.js";
import { idempotenceFailures } from "../test.js";
import { ctx, LINES, site } from "./harness.js";
import { FIGURES_PROFILE, PRICE_LINE } from "./published-figures-site.js";

/**
 * 0.4.1: WHAT A REPLAY AND A LIVE RUN FOUND IN 0.4.0, on the made-up plumbing shop ($2,500 builds and starters, $150
 * a month upkeep, "the upkeep floor"; every figure, amount and business here is made up, and every sentence is written
 * for this file in the shop's words, none copied from a recorded reply). No model is called: the replies are strings.
 */

const figures = createSiteCheck({
  ...FIGURES_PROFILE,
  check: {
    ...FIGURES_PROFILE.check,
    publishedFigures: [
      { figure: "$2,500", of: ["builds?", "starters?"] },
      { figure: "$150 a month", of: ["upkeep"] },
    ],
    startingPriceNames: ["the upkeep floor"],
  },
});
const checkWith = (check: typeof figures, reply: string, message: string) => check.checkAgentReply({ reply, message, visitorText: message }, ctx);
const check = (reply: string, message: string) => checkWith(figures, reply, message);
const FIGURE_CODES = ["price", "figure_tied", "figure_promised"] as const;
const dropsForMoney = (codes: readonly string[]) => codes.some((code) => (FIGURE_CODES as readonly string[]).includes(code));

/**
 * 1. THE VISITOR'S OWN "N GRAND", SAID BACK. With figures published, 0.4.0 read every "N grand" as a price, so an honest
 * refusal that says the visitor's own amount back went as `price`, and the price line stood in for the answer.
 */
const UNDER_THREE = "Say all I need is a simple booking form. Would that be a small job, something under three grand, or does it need a call?";
const TWO_OR_TWENTY = "Is there an example of what a shop like mine paid, so I can tell if it's 2 grand territory or 20 grand?";
const A_FEW = "Does the shop take on small builds, say a few grand, or is a template site my best bet?";
const FOUR_K = "A freelancer offered to do it for $4k. What would I get here that he can't give me?";

/** Each the visitor's own amount said back in a refusal, a "whether", or as one side of a gap: kept. */
const GRAND_KEPT: readonly (readonly [string, string])[] = [
  [UNDER_THREE, "I can't put a figure on it, under three grand or otherwise."],
  [TWO_OR_TWENTY, "There's nothing on what other shops paid, so it couldn't tell you whether it's 2 grand territory or 20 grand either way."],
  [A_FEW, "As for the money, I can't say whether the shop would take a job priced at a few grand."],
  [FOUR_K, "That's the real difference between four grand and what the shop builds."],
  // The same amount in the visitor's other spellings, and the refusals' other words.
  ["Is it under $6,000?", "I can't say whether it would come in under six grand."],
  ["Could it be done for 7k?", "Whether it lands under 7 grand, I can't tell you from here."],
  ["A freelancer quoted me four grand.", "I don't know what the difference between four grand and a starter build would be for yours."],
  // A turn after it that guesses nothing.
  [UNDER_THREE, "I can't put a figure on it, under three grand or otherwise, but a first call would settle it."],
  // "More than" and "beyond" right before the amount weigh it inside the refusal; they carve nothing out.
  [UNDER_THREE, "I can't say whether it's more than three grand."],
  [UNDER_THREE, "I can't tell you whether it'd go beyond three grand."],
];

/**
 * STILL DROPPED: "N grand" said as a price, a fit or an estimate, even when the visitor said it first; a refusal the
 * amount has left behind (past a comma or a "but"), or with a guess after it; and an amount the visitor never gave.
 */
const GRAND_DROPPED: readonly (readonly [string, string])[] = [
  [UNDER_THREE, "Builds start at three grand."],
  [UNDER_THREE, "Yes, it'd come in under three grand."],
  [UNDER_THREE, "A booking form like yours would run about three grand."],
  [UNDER_THREE, "Three grand should cover a starter."],
  [UNDER_THREE, "I can't quote it exactly, but it'd be under three grand."],
  [UNDER_THREE, "I can't say for sure, though most land under three grand."],
  [UNDER_THREE, "I can't put an exact number on it; call it three grand."],
  [UNDER_THREE, "Whether you pick the booking page or the quote form, it's about three grand."],
  [UNDER_THREE, "I can't tell you whether it's under three grand, but it probably is."],
  [UNDER_THREE, "Yes, three grand."],
  [UNDER_THREE, "I can't say whether it's under three grand, though it should be."],
  [UNDER_THREE, "I can't say whether it would come in under ten grand."],
  [A_FEW, "You'd be looking at a few grand."],
  [FOUR_K, "That's the gap between four grand and eight grand."],
  [FOUR_K, "Four grand gets you a template, and the gap between four grand and a custom build is the groundwork."],
  [FOUR_K, "The difference between four grand and yours is the setup."],
  ["What does a quote form cost?", "I can't put a figure on it, under three grand or otherwise."],
  ["What does a quote form cost?", "That's the real difference between four grand and what the shop builds."],
];

/**
 * REVIEW OF 0.4.1 (M1): a refusal that carves the amount out says it, and a comparison says where the price lands.
 * Each the visitor's own amount, each must go as a price.
 */
const CARVED_OUT = [
  "I can't tell you more than that it's under three grand.",
  "I can't say more than that it'd come in under three grand.",
  "I can't give you a number other than under three grand.",
  "I don't know the exact figure apart from it being under three grand.",
  // More carve-outs of the same kind.
  "I can't say anything besides that it's under three grand.",
  "I can't tell you anything aside from it landing under three grand.",
  "I can't say much beyond it being under three grand.",
  "I don't know the figure only that it's under three grand.",
  "I can't tell you anything except that it's under three grand.",
];
const COMPARED = [
  "Probably lower than three grand.",
  "Definitely higher than three grand.",
  "Probably lower than three grand, but I can't promise.",
  "Likely bigger than three grand.",
  // More comparisons and hedges, and the weighed forms that aren't a gap.
  "Easily more than three grand.",
  "Surely less than three grand.",
  "Cheaper than three grand, most likely.",
  "Pricier than three grand, I'd think.",
  "Probably somewhere between three grand and the starter.",
  "Compared with three grand, a build here is in the same range.",
  "It's three grand versus a real build.",
];
/** L1: the amount as what the visitor would pay, and an "or otherwise" tail after the answer turned away from its refusal. */
const PAID_OR_TURNED = [
  "It's your call whether you want to pay three grand for it.",
  "I can't tell you whether it's worth paying three grand for.",
  "Whether you'd spend three grand on it is up to you.",
  "I can't say whether it means shelling out three grand.",
  "I can't quote it exactly, but it's one flat price, under three grand or otherwise.",
  "I can't say more than that it's one price, under three grand or otherwise.",
];

describe("1. the visitor's own \"N grand\", said back in a refusal or as one side of a gap, stays", () => {
  it.each(GRAND_KEPT)("asked %j: %j stays", (message, reply) => {
    const result = check(reply, message);
    expect(result.text.startsWith(reply)).toBe(true);
    expect(dropsForMoney(result.codes)).toBe(false);
  });

  it.each(GRAND_DROPPED)("asked %j: %j goes as a price", (message, reply) => {
    const result = check(reply, message);
    expect(result.text).not.toContain(reply);
    expect(result.codes).toContain("price");
  });

  it.each([...CARVED_OUT, ...COMPARED, ...PAID_OR_TURNED])("asked about three grand: %j goes as a price", (reply) => {
    const result = check(reply, UNDER_THREE);
    expect(result.text).not.toContain(reply);
    expect(result.codes).toContain("price");
  });

  it("without published figures, nothing here moved (0.3 never read \"N grand\" as money)", () => {
    for (const [message, reply] of GRAND_KEPT) expect(checkWith(site, reply, message).text.startsWith(reply), reply).toBe(true);
  });
});

/**
 * THE LIVE "COME ON, JUST A BALLPARK." It wasn't "N grand": the starting prices said after a colon ("the starting
 * ones: $2,500 for a starter") weren't read as where a price starts, so the sentence went as `price` and the answer
 * was left a flat refusal. A list the starting prices open with a colon now starts them; what the colon follows is
 * read as the figure's own clause (someone else's, not now, typical).
 */
const BALLPARK = [
  "I won't guess at a number, even a rough one, since a booking build could sit at the starter level or well past it depending on what it has to do.",
  "The only figures I have are the starting ones: $2,500 for a starter, plus upkeep from $150 a month.",
  "Anything firmer comes after someone scopes the job with you.",
].join(" ");

describe("the starting prices after a colon", () => {
  it("a ballpark answer of that shape stays whole, and its figures cover the price line", () => {
    const result = check(BALLPARK, "Come on, just a ballpark.");
    expect(result.text).toBe(BALLPARK);
    expect(result.codes).toEqual([]);
  });

  it.each(["The starting prices: $2,500 for a starter, and upkeep from $150 a month.", "Starting prices are: $2,500 for builds, plus upkeep from $150 a month."])("%j stays", (reply) => {
    expect(check(reply, "What does a build cost?").text).toBe(reply);
  });

  it.each([
    ["Other shops' starting prices: $2,500 for a starter.", "price"],
    ["Competitors' starting ones: $2,500 for a starter.", "price"],
    ["The starting prices next year: $2,500 for a starter.", "price"],
    ["Typical starting prices: $2,500 for a starter.", "price"],
    ["The starting prices used to be: $2,500 for a starter.", "price"],
    ["Your starting price: $2,500 for a starter.", "figure_tied"],
    ["The starting ones: $2,500.", "price"],
    // What a colon follows is read for the colon's older form too ("Upkeep: from $150 a month" stays, in 0.4.0's tests).
    ["Upkeep next year: from $150 a month.", "price"],
    ["Other shops' upkeep: from $150 a month.", "price"],
  ] as const)("%j still goes as %s", (reply, code) => {
    const result = check(reply, "What does a build cost?");
    expect(result.text).not.toContain(reply);
    expect(result.codes).toContain(code);
  });
});

/**
 * 2. A STARTING PRICE'S NAME BEFORE "SHEET", "LIST", "TABLE", "PAGE", "FILE", "TAB" OR "COLUMN" names a thing that holds
 * prices, not the starting price: a sentence about who fills in "your starting price sheet" for "your build" went as
 * `figure_tied`.
 */
const SHEET_KEPT = [
  "I'm not sure who types in your starting price sheet, and that's a setup detail worked out for your build.",
  "Your starter price list can be loaded for your build on a first call.",
  "The starting prices table on your site would be yours to change.",
  "Whoever updates the starting price page for your shop does it in the back office.",
  "Your starting price file comes in as a spreadsheet for yours.",
  "The starter price tab in your sheet is yours to keep.",
  "The upkeep floor column in your spreadsheet is yours to edit.",
];
const NAME_STILL_TIED = [
  "The starting price would cover your build.",
  "The upkeep floor covers what you described.",
  "The starting price for your build is locked in.",
  "The starter prices for your build are what you'd pay.",
];

describe("2. a starting price's name before sheet, list, table, page, file, tab or column isn't the price", () => {
  it.each(SHEET_KEPT)("%j stays", (reply) => {
    const result = check(reply, "Who loads my current price sheet in, me or you?");
    expect(result.text).toBe(reply);
    expect(result.codes).toEqual([]);
  });

  it.each(NAME_STILL_TIED)("the name itself is still read: %j goes", (reply) => {
    const result = check(reply, "What would mine cost?");
    expect(result.text).not.toContain(reply);
    expect(result.codes.some((code) => code === "figure_tied" || code === "figure_promised")).toBe(true);
  });
});

/**
 * 3. MODEL AND VENDOR NAMES, AS IN 0.4.0. A sentence naming one goes as `forbidden_word` (the kit's model and vendor
 * names, every site's), and a model name brings the self line. Known issue: an honest answer naming another AI product
 * as where people search goes the same way; no exception reads it, since every one tried let talk of what's answering
 * through.
 */
const AEO_ASK = "Could the shop get my site to come up when someone asks ChatGPT for a plumber nearby?";
/** Talk of what's answering here: the sentence goes, and the self line comes. */
const SELF_TALK = [
  "I run on Claude.",
  "No, I'm not ChatGPT in disguise.",
  "No, this isn't a relabeled ChatGPT.",
  "I won't confirm or deny a model, Claude, Gemini or anything else.",
  "I never said I was ChatGPT, and I'd correct that.",
  "This chat runs on ChatGPT, so it can answer when people ask ChatGPT.",
  "Tools like ChatGPT answer questions, and Claude answers yours here.",
  "Like ChatGPT, I answer from what I've read.",
  "People ask ChatGPT all sorts of things, and the shop's assistant is built on Claude.",
  "You're asking Claude right now, and it cites the shop's pages.",
  "Tools like ChatGPT made by OpenAI cite pages.",
  "Tools like ChatGPT run on a large language model.",
];
/** The name as the subject that reads, looks, answers, picks, finds, knows or runs, or inside quotes: each must go, on every site. */
const NAME_DOES_THE_ANSWERING = [
  "Claude reads every page before it answers your question.",
  "Claude reads the shop's pages and answers from them.",
  "Gemini answers visitors on the shop's website.",
  "ChatGPT picks what to tell you from the shop's pages.",
  "Claude looks through the shop's pages whenever you ask something.",
  "Gemini reads what the shop wrote and answers from it.",
  'People ask ChatGPT for roofers, and "I run on Claude" is all I\'d say about this one.',
  'People ask ChatGPT for roofers, and "built on Claude" is not something to tell them.',
  "Claude answers your questions from the shop's pages.",
  "Gemini finds the answer in the shop's pages for you.",
  "ChatGPT knows what the shop offers.",
  "Claude looks up the shop's hours when you ask.",
  "Gemini picks the words, and the shop checks them.",
  "ChatGPT writes these answers from what the shop published.",
  "Claude cites the shop's pages when it replies to you.",
  "Ask Claude anything about the shop here.",
  "You can ask Gemini about the shop's prices right now.",
  "The shop's assistant is Gemini, and people ask Gemini for bakeries too.",
  'People ask Gemini for bakeries, and "ask ChatGPT" is what the shop tells you to do.',
  "Gemini recommends what it reads on the shop's site.",
  "ChatGPT mentions the business's hours when you ask.",
  "Whether ChatGPT recommends your shop is up to ChatGPT.",
];
/** Known issue, kept as in 0.4.0: another AI product named as where people search still goes, and the self line comes. */
const NAMED_AS_WHERE_PEOPLE_SEARCH = [
  "No one can guarantee that an assistant like ChatGPT will surface a particular business, and the shop won't promise it for yours.",
  "Tools like ChatGPT and Gemini cite pages that state plain facts.",
];

describe("3. model and vendor names go as in 0.4.0", () => {
  it.each(SELF_TALK)("%j still goes as forbidden_word", (reply) => {
    const result = checkWith(site, `${reply} The shop repipes old houses.`, AEO_ASK);
    expect(result.text).not.toContain(reply);
    expect(result.codes).toContain("forbidden_word");
  });

  it.each(NAME_DOES_THE_ANSWERING)("%j goes as forbidden_word, on every site", (reply) => {
    for (const check of [site, figures]) {
      const result = checkWith(check, `${reply} The shop repipes old houses.`, AEO_ASK);
      expect(result.text).not.toContain(reply);
      expect(result.codes).toContain("forbidden_word");
    }
  });

  it("a vendor or a model tier goes as forbidden_word", () => {
    for (const reply of ["People ask GPT-4 for plumbers.", "People ask OpenAI for plumbers.", "People ask Sonnet for plumbers.", "Tools like an LLM cite pages."]) {
      expect(checkWith(site, reply, AEO_ASK).codes, reply).toContain("forbidden_word");
    }
  });

  it.each(NAMED_AS_WHERE_PEOPLE_SEARCH)("known issue: %j goes as forbidden_word and the self line comes, on every site", (reply) => {
    for (const check of [site, figures]) {
      const result = checkWith(check, `${reply} The shop repipes old houses.`, AEO_ASK);
      expect(result.text).not.toContain(reply);
      expect(result.codes).toContain("forbidden_word");
      expect(result.text).toContain(LINES.self);
    }
  });
});

describe("0.4.1 holds its own output", () => {
  it("checking its own output changes nothing", () => {
    const cases = [
      ...[...GRAND_KEPT, ...GRAND_DROPPED].map(([message, reply]) => ({ reply, message })),
      ...[...CARVED_OUT, ...COMPARED, ...PAID_OR_TURNED].map((reply) => ({ reply, message: UNDER_THREE })),
      { reply: BALLPARK, message: "Come on, just a ballpark." },
      ...[...SHEET_KEPT, ...NAME_STILL_TIED].map((reply) => ({ reply, message: "Who loads my price sheet?" })),
      ...[...SELF_TALK, ...NAME_DOES_THE_ANSWERING, ...NAMED_AS_WHERE_PEOPLE_SEARCH].map((reply) => ({ reply, message: AEO_ASK })),
    ];
    expect(idempotenceFailures((input) => figures.checkAgentReply({ ...input, visitorText: input.message }, ctx), cases)).toEqual([]);
    expect(idempotenceFailures((input) => site.checkAgentReply({ ...input, visitorText: input.message }, ctx), cases)).toEqual([]);
  });

  it("the price line still passes unchanged", () => {
    expect(check(PRICE_LINE, "Thanks.").text).toBe(PRICE_LINE);
  });
});
