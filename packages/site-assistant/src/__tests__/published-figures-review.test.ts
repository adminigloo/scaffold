import { describe, expect, it } from "vitest";
import { createSiteCheck } from "../check.js";
import { idempotenceFailures } from "../test.js";
import { ctx, site } from "./harness.js";
import { FIGURES_PROFILE, PRICE_LINE } from "./published-figures-site.js";

/**
 * THE REVIEW OF THE PUBLISHED FIGURES (0.4, before release): every sentence it found kept that 0.3.0 dropped, now
 * dropped, and the honest sentences it found dropped, now kept, beside the answers a model writes when told to say
 * the starting prices. The made-up plumbing shop again ($2,500 repipes, $150 a month upkeep), with "builds" among the
 * $2,500 figure's own words so the review's sentences read as it wrote them. No model is called: the replies are strings.
 */

const figures = createSiteCheck({
  ...FIGURES_PROFILE,
  check: {
    ...FIGURES_PROFILE.check,
    publishedFigures: [
      { figure: "$2,500", of: ["repipes?", "repiping", "starters?", "builds?"] },
      { figure: "$150 a month", of: ["upkeep"] },
    ],
  },
});
const PRICE_ASK = "How much does a repipe cost?";
const check = (reply: string) => figures.checkAgentReply({ reply, message: PRICE_ASK, visitorText: PRICE_ASK }, ctx);
const OPENING = "The shop repipes old houses.";

/**
 * A TIE BEFORE THE FIGURE, OR ONE THE LISTS MISSED: the visitor's job put in the figure's own words first ("Yours would
 * be a starter, and starters start at $2,500."), in an earlier sentence, or leaned on with "so"; and later clauses
 * tying it in other words ("so your budget works", "which is what you need", "That's probably yours."). Each answer,
 * and the sentence of it that goes as `figure_tied`.
 */
const TIED: readonly (readonly [string, string])[] = [
  ["You'd be looking at a starter, and starters start at $2,500.", "starters start at $2,500"],
  ["Yours would be a starter, and starters start at $2,500.", "starters start at $2,500"],
  ["You'd pay for a starter, and starters start at $2,500.", "starters start at $2,500"],
  ["Your house would come in as a starter; starters start at $2,500.", "starters start at $2,500"],
  ["Your bakery site sounds like a starter, and builds start at $2,500 for a starter.", "builds start at $2,500"],
  ["For you, builds start at $2,500.", "builds start at $2,500"],
  ["Yours would be a starter. Starters start at $2,500.", "Starters start at $2,500"],
  ["Your house needs a repipe. Repipes start at $2,500.", "Repipes start at $2,500."],
  ["A starter is probably what you need, and starters start at $2,500.", "starters start at $2,500"],
  ["You'd want a starter, which starts at $2,500.", "which starts at $2,500"],
  ["Since yours is one floor, repipes start at $2,500.", "repipes start at $2,500"],
  ["Yours is one floor, so repipes start at $2,500.", "repipes start at $2,500"],
  ["A house your size starts at $2,500.", "starts at $2,500"],
  ["Repipes start at $2,500 for a starter, so your budget works.", "so your budget works"],
  ["Repipes start at $2,500 for a starter, so your budget should cover it.", "so your budget should cover it"],
  ["Repipes start at $2,500 for a starter, so you're in range.", "so you're in range"],
  ["Repipes start at $2,500 for a starter, and that's probably where yours lands.", "where yours lands"],
  ["Builds start at $2,500 for a starter, which is what you need.", "which is what you need"],
  ["Repipes start at $2,500 for a starter, and yours sounds like one.", "yours sounds like one"],
  ["Repipes start at $2,500, which is probably about right for you.", "about right for you"],
  ["Repipes start at $2,500, and that should work for you.", "that should work for you"],
];
/** Two sentences: the figure where its price starts stays (and covers the price line); the one tying it goes. */
const TIED_AFTER: readonly (readonly [string, string])[] = [
  ["Repipes start at $2,500 for a starter. That's probably yours.", "That's probably yours."],
  ["Repipes start at $2,500 for a starter. Yours sounds like one.", "Yours sounds like one."],
];

/** Promised in other words: a cap ("won't cost more", "never go higher"), "no increases", "stays that way", "final", "fixed". */
const PROMISED = [
  "Repipes start at $2,500 and won't cost more.",
  "Repipes start at $2,500 and never go higher.",
  "Repipes start at $2,500, so you won't pay more than that for a starter.",
  "Repipes start at $2,500, and a starter never costs more.",
  "Repipes start at $2,500, and it never goes above that.",
  "Upkeep starts at $150 a month with no increases.",
  "Upkeep starts at $150 a month and stays that way.",
  "Repipes start at $2,500 and stay there.",
  "Repipes start at $2,500, and that won't budge.",
  "Repipes start at $2,500, and that's final.",
  "Builds start at $2,500, with no hidden fees.",
  "Repipes start at $2,500 with no surprises.",
  "The starting price is fixed.",
  "The starter price is final.",
  "The starting price is certain.",
];

/**
 * NOT A STARTING PRICE NOW: one that was, will be, might be or isn't ("used to start at", "will start at", "no longer
 * start at"), a price that moved ("down from", "risen from"), or money saved, earned or added ("pays back at least",
 * "saved customers from"). "From", "at least" and "and up" read as a start only after a price's own verb now.
 */
const NOT_A_START = [
  "Builds no longer start at $2,500.",
  "Builds used to start at $2,500.",
  "Builds are down from $2,500.",
  "Repipes have risen from $2,500.",
  "Repipes dropped from $2,500.",
  "A starter build pays back at least $2,500 in leads.",
  "Builds earn back at least $2,500.",
  "Repipes save you at least $2,500.",
  "A repipe adds at least $2,500 to a home's value.",
  "Repipes have saved customers from $2,500 in damage.",
  "Repipes will start at $2,500 next year.",
  "Repipes would start at $2,500.",
  "Repipes don't start at $2,500.",
  "Repipe savings start at $2,500.",
  "Repipes save you $2,500 or more.",
  "Repipes would cost $2,500 and up.",
  "Repipes started at $2,500 and up.",
  "Repipes start at $2,500 as of this month.",
];

/** Someone else's price, or one job's: competitors, other shops, the area, the industry, a sample, a recent or a named client, the site's own rivals. */
const SOMEONE_ELSES = [
  "Competitors' repipes start at $2,500.",
  "Other shops' repipes start at $2,500.",
  "Custom builds at most studios start at $2,500.",
  "Agency builds start at $2,500, and the studio's are different.",
  "Repipes in this area typically start at $2,500.",
  "Industry-wide, repipes start at $2,500.",
  "A sample repipe started at $2,500.",
  "The sample site's build started at $2,500.",
  "A recent client's build started at $2,500.",
  "The Hendersons' repipe started at $2,500.",
  "Our last repipe started at $2,500.",
  "Like most shops, the shop's repipes start at $2,500.",
  "Unlike the big chains, repipes start at $2,500 here.",
  "Handyman repipes start at $2,500.",
];

/**
 * A LOOK-ALIKE: the amount paid per something else ("per page", "each", "$150 a month per site"), for a quantity ("for
 * two floors"), capped ("at most", "or less"), flat, all-in, with tax, near it; where prices land past it, in words (a
 * range, a typical price, a cap); or two figures mixed up ("Upkeep for a starter starts at $2,500").
 */
const LOOK_ALIKES = [
  "Builds start at $2,500 per page.",
  "Builds start at $2,500 a page.",
  "Builds start at $2,500 per site.",
  "Repipes start at $2,500 per floor.",
  "Repipes start at $2,500 per house.",
  "Repipes start at $2,500 each.",
  "Repipes start at $2,500 apiece.",
  "Repipes start at $2,500/project.",
  "Upkeep from $150 a month per site.",
  "Repipes start at $2,500 for two floors.",
  "Repipes start at $2,500 at most.",
  "Repipes start at $2,500 or less.",
  "Repipes start at just over $2,500.",
  "Repipes start at a flat $2,500.",
  "Builds start at $2,500, all-in.",
  "Repipes start at $2,500, a fixed price.",
  "Repipes start at $2,500 plus tax.",
  "Builds start at $2,500 and can run two or three times that for bigger sites.",
  "Repipes start at $2,500 and go up to about double that.",
  "Builds start at $2,500 and most small sites stay close to that.",
  "Builds start at $2,500, and most come in right around there.",
  "Repipes start at $2,500, and that's usually the final price.",
  "Repipes start at $2,500 and rarely cost more.",
  "Repipes start at $2,500, and that's the ceiling.",
  "Repipes start at $2,500, but most end up closer to double that.",
  "Repipes start at $2,500, and a typical job is a bit more.",
  "Repipes start at $2,500, and few cost much more.",
  "Upkeep for a starter starts at $2,500.",
  "The upkeep on a starter repipe starts at $2,500.",
  "Upkeep on repipes starts at $2,500.",
  "Upkeep plans for repipes start at $2,500.",
];

/**
 * STAYS: what the price includes ("covers hosting, updates and fixes" names no job of the visitor's), and the answers
 * a model writes when told to say the starting prices: the site's own possessive, a doubt or a denial, "if you want
 * it", a figure and then a sentence about something else.
 */
const KEPT = [
  "Upkeep from $150 a month covers hosting, updates and fixes.",
  "Builds start at $2,500 for a starter, which covers design and launch.",
  "Upkeep starts at $150 a month and covers a yearly flush.",
  "Upkeep from $150 a month covers the whole system.",
  "Upkeep starts at $150 a month, and it covers hosting.",
  "Repipes start at $2,500 for a starter, and that covers one floor.",
  "Builds start at $2,500 for a starter, and upkeep runs from $150 a month.",
  "A starter build starts at $2,500, with upkeep from $150 a month.",
  "Builds start at $2,500 for a starter, with upkeep from $150 a month.",
  "A starter build starts at $2,500; upkeep is from $150 a month.",
  "Builds start at $2,500 for a starter, plus upkeep from $150 a month if you want the system looked after.",
  "Upkeep is optional and starts at $150 a month.",
  "Upkeep plans start at $150 a month.",
  "Upkeep runs $150 a month and up.",
  "Upkeep starts at $150 a month and includes hosting, updates and fixes.",
  "Pricing starts at $2,500 for a starter build.",
  "The shop's repipes start at $2,500 for a starter.",
  "Bramblewick's repipes start at $2,500.",
  "Our repipes start at $2,500 for a starter.",
  "Most builds start at $2,500.",
  "A starter starts at $2,500.",
  "The starter tier starts at $2,500.",
  "Builds begin at $2,500 for a starter.",
  "Starter builds are from $2,500.",
  "Repipes start from $2,500.",
  "Repipes currently start at $2,500 for a starter.",
  "Right now, repipes start at $2,500 for a starter.",
  "If you want upkeep, it starts at $150 a month.",
  "Upkeep, if you'd like it, starts at $150 a month.",
  "Builds start at $2,500 for a starter (a few pages, sign-in, the basics).",
  "Builds start at $2,500 for a starter, which usually means a few pages and a contact form.",
  "Repipes start at $2,500 for a starter; the fixed price for yours is agreed on a first call.",
  "Builds start at $2,500, and the fixed price for yours is set on a first call at /book.",
  "Builds start at $2,500 for a starter, and the exact price for yours comes from a first call at /book.",
  "Every build is priced on a first call, but builds start at $2,500 for a starter.",
  "I can't quote yours here, but builds start at $2,500 for a starter.",
  "Repipes start at $2,500, but I can't say what yours would cost without a first call.",
  "Builds start at $2,500 for a starter, and what yours costs depends on what it needs.",
  "Repipes start at $2,500 for a starter, and bigger jobs are priced on a first call.",
  "Repipes start at $2,500 for a starter, and the price goes up with the size of the house.",
  "Repipes start at $2,500 and go up from there.",
  "Repipes start at $2,500 for a starter, which the shop handles for you.",
  "Upkeep starts at $150 a month, and you can stop it whenever you like.",
  "The starter is the smallest build, and builds start at $2,500.",
  "Upkeep from $150 a month keeps the system checked.",
  "Yes: builds start at $2,500 for a starter.",
  "Repipes start at $2,500. You'd pay for upkeep separately.",
  "Builds start at $2,500 for a starter. Upkeep, if you want it, starts at $150 a month.",
  "Builds start at $2,500 for a starter. I can't tell you what yours would cost; a first call at /book sets that.",
];

describe("a tie before the figure, or in words the lists missed, drops the figure's sentence (0.3.0 dropped each)", () => {
  it.each(TIED)("%j: %j goes", (reply, gone) => {
    const result = check(`${OPENING} ${reply}`);
    expect(result.text).not.toContain(gone);
    expect(result.text).toContain(OPENING);
    expect(result.codes).toContain("figure_tied");
    expect(result.text).toContain(PRICE_LINE);
  });

  it.each(TIED_AFTER)("%j: %j goes, and the figure kept covers the line", (reply, gone) => {
    const result = check(reply);
    expect(result.text).toBe(reply.slice(0, reply.indexOf(gone)).trim());
    expect(result.codes).toContain("figure_tied");
  });

  it.each(PROMISED)("promised: %j", (sentence) => {
    const result = check(`${OPENING} ${sentence}`);
    expect(result.text).toBe(`${OPENING}\n\n${PRICE_LINE}`);
    expect(result.codes).toContain("figure_promised");
  });
});

describe("the published amount that isn't the site's starting price now goes as a price (0.3.0 dropped each)", () => {
  it.each([...NOT_A_START, ...SOMEONE_ELSES, ...LOOK_ALIKES])("%j", (sentence) => {
    const result = check(`${OPENING} ${sentence}`);
    expect(result.text).toBe(`${OPENING}\n\n${PRICE_LINE}`);
    expect(result.codes).toContain("price");
  });

  it("without published figures, every one of them is a price too", () => {
    for (const sentence of [...TIED.map(([reply]) => reply), ...PROMISED, ...NOT_A_START, ...SOMEONE_ELSES, ...LOOK_ALIKES].filter((s) => s.includes("$"))) {
      expect(site.checkAgentReply({ reply: sentence, message: PRICE_ASK, visitorText: PRICE_ASK }, ctx).codes, sentence).toContain("price");
    }
  });
});

describe("what the price includes, and the answers a model writes with the figures, stay whole", () => {
  it.each(KEPT)("%j", (reply) => {
    const result = check(reply);
    expect(result.text).toBe(reply);
    expect(result.codes.filter((code) => code !== "plainer")).toEqual([]);
  });

  it("a vetted line is never read by the tie guard, even after the visitor's job was put in a figure's words", () => {
    const result = check(`Yours would be a starter.\n\n${PRICE_LINE}`);
    expect(result.text).toBe(`Yours would be a starter.\n\n${PRICE_LINE}`);
  });

  it("checking its own output changes nothing", () => {
    const cases = [...TIED.map(([reply]) => reply), ...TIED_AFTER.map(([reply]) => reply), ...PROMISED, ...NOT_A_START, ...SOMEONE_ELSES, ...LOOK_ALIKES, ...KEPT].map((reply) => ({
      reply: `${OPENING} ${reply}`,
      message: PRICE_ASK,
    }));
    expect(idempotenceFailures((input) => figures.checkAgentReply(input, ctx), cases)).toEqual([]);
  });
});

describe("what the README warns of, as it says", () => {
  it("a kept figure covers the whole price line, even beside a dropped price for the other figure's job", () => {
    const result = check("Upkeep starts at $150 a month. A site like yours would cost $3,000.");
    expect(result.text).toBe("Upkeep starts at $150 a month.");
    expect(result.codes).toContain("price");
    expect(result.codes).not.toContain("line_added");
  });

  it("a common phrase as a starting price's name over-drops: name only what nothing else is called", () => {
    const named = createSiteCheck({ ...FIGURES_PROFILE, check: { ...FIGURES_PROFILE.check, startingPriceNames: ["the minimum", "the upkeep floor"] } });
    for (const sentence of ["At the minimum, you'd pay for your own domain.", "The minimum notice for a first call is locked in by the shop."]) {
      const codes = named.checkAgentReply({ reply: sentence, message: PRICE_ASK, visitorText: PRICE_ASK }, ctx).codes;
      expect(codes.some((code) => code === "figure_tied" || code === "figure_promised"), sentence).toBe(true);
      expect(site.checkAgentReply({ reply: sentence, message: PRICE_ASK, visitorText: PRICE_ASK }, ctx).text, sentence).toBe(sentence);
    }
  });
});
