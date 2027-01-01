import { describe, expect, it } from "vitest";
import { createSiteCheck, type HonestyInput } from "../check.js";
import type { SiteProfile } from "../profile.js";
import { fixedLineFailures, idempotenceFailures } from "../test.js";
import { check as checkBase, ctx, site } from "./harness.js";
import { FIGURES_PROFILE, PRICE_LINE } from "./published-figures-site.js";
import { PROFILE } from "./synthetic-site.js";

/**
 * PUBLISHED STARTING PRICES (0.4, profile.check.publishedFigures) on the made-up plumbing shop: it prints two
 * starting prices, a repipe's ("Repipes start at $2,500 for a starter") and upkeep's ("upkeep from $150 a month"),
 * and lets its chat say exactly those, where their price starts, never tied to the visitor's own job and never
 * promised. Every other figure still goes. The figures are made up; no model is called: the replies are strings.
 */

const figures = createSiteCheck(FIGURES_PROFILE);

const PRICE_ASK = "How much does a repipe cost?";
const check = (reply: string, message = PRICE_ASK, extra: Partial<HonestyInput> = {}) => figures.checkAgentReply({ reply, message, visitorText: message, ...extra }, ctx);
const OPENING = "The shop repipes old houses.";

/** Said where its price starts, with its own words nearest it: kept as written, and no price line on top. */
const KEPT = [
  "Repipes start at $2,500 for a starter.",
  "Upkeep starts at $150 a month.",
  "Upkeep runs from $150/month.",
  "Upkeep is from $150 per month.",
  "A starter repipe starts from $2,500.",
  "Repipes start at $2,500, and upkeep from $150 a month.",
  "Repipes start at $2,500 and upkeep at $150 a month.",
  "Repiping begins at $2,500 for a starter.",
  "The starting price for a repipe is $2,500.",
  "Upkeep starts from $150 a month, and the shop sets the plan on a first call.",
  "A starter is the smallest repipe, and repipes start at $2,500.",
  "Repipes start at $2,500 and up.",
  "Repipes cost $2,500 and up.",
  "Upkeep is $150 a month at minimum.",
  "For a starter, repipes start at $2,500.",
  "Repipes start at just $2,500.",
  "Upkeep: from $150 a month.",
  "Repipes start at $2,500, and the fixed price for yours is set on a first call at /book.",
  "Whether yours is a starter is worked out on a first call, but repipes start at $2,500.",
  "Upkeep starts at $150 each month.",
  "Repipes start at $2,500 for a starter, and what yours costs is agreed on a first call.",
  PRICE_LINE,
];

/** Not the published figure, or not where its price starts: the sentence goes as a price. */
const LOOK_ALIKES = [
  "Repipes start at $2,500.00 for a starter.",
  "Repipes start at $2.5k for a starter.",
  "Repipes start at $2500 for a starter.",
  "Repipes start at 2,500 dollars for a starter.",
  "Repipes start at 5 grand.",
  "Repipes start at two and a half grand.",
  "Repipes start at five thousand.",
  "Repipes start at 2,500.",
  "Repipes start at $2,499 for a starter.",
  "Repipes start at about $2,500.",
  "Repipes start at $2,500 or so.",
  "Repipes run $2,500 to $4,000.",
  "Repipes start at $2,500 to $4,000.",
  "Repipes start at $2,500-$4,000.",
  "A starter repipe is $2,500.",
  "Upkeep starts at $150.",
  "Repipes start at $2,500 a month.",
  "Upkeep starts at $150 a year.",
  "Upkeep starts at $2,500.",
  "Repipes start at $150 a month.",
  "Repipes start at $25,000.",
];

/** A published figure, or the starting price by name, tied to the visitor's own job or promised: it goes, the price line comes. */
const TIED = [
  "A repipe like yours starts at $2,500.",
  "Yours would come in at $2,500.",
  "That would cost you $2,500.",
  "You'd pay $2,500 for a starter like yours.",
  "The starting price would cover what you described.",
  "That's the starting price you'd pay for yours.",
  "You'd pay the starting price for that.",
  "The starter price covers everything you need.",
  "$2,500 covers a repipe like yours.",
  "For your house, the starter price covers it.",
  "Your repipe would start at $2,500.",
  "Repipes start at $2,500, which is what yours would cost.",
  "Repipes start at $2,500, so you'd pay at least that.",
  "The $150 is what you'd pay for upkeep on yours.",
  "Upkeep from $150 a month fits your budget.",
  "That $2,500 covers everything you described.",
  "Expect to pay the starting price for a repipe like yours.",
  "The upkeep floor covers what you described.",
  "You're looking at $2,500 for that.",
  "A repipe for your house starts at $2,500.",
];
const PROMISED = [
  "The starting price is locked in for yours.",
  "The starter price is guaranteed for your house.",
  "Repipes start at $2,500, and that's locked in.",
  "The starting price won't change.",
  "The starting price never changes.",
  "Upkeep from $150 a month is firm.",
  "Repipes start at $2,500, but it won't go up.",
];

/** A tie word with no published figure and no starting price by name, or one a doubt or a denial keeps: stays. */
const SAFE = [
  "The fixed price is agreed on a first call.",
  "Whether the starter price covers what you described gets worked out on a first call.",
  "The starting price isn't a quote for yours.",
  "I can't promise the starter price covers your house.",
  "Nobody can guarantee the starting price fits yours.",
  "The starter price is a starting point, not a promise.",
  "The starter covers one floor, and the crew repipes with PEX.",
  "The starter covers one floor.",
  "Upkeep covers a yearly flush and a check of every valve.",
  "If yours turns out to be a starter, the first call will say so.",
  "Repipes start at $2,500, but the fixed price for yours comes from a first call.",
  "The starting price is on /services, and the fixed price for yours comes from a first call at /book.",
  "Repipes start at $2,500; whether yours is one is for a first call.",
  "Starting prices change as real jobs come in.",
  "Upkeep from $150 a month doesn't cover a new heater.",
  "Repipes start at $2,500, not what yours would cost.",
  "The starter is the smallest repipe the shop takes on.",
  "You'd pay for permits directly, at the county's own prices.",
  "Repipes start at $2,500, and a first call at /book is where the fixed price gets set.",
  "The minimum notice for a first call is set by the shop.",
  "Upkeep starts at $150 a month, and the plan can stop whenever you like.",
];

/** A published figure where its price starts, beside another figure or another rule's claim: the sentence still goes. */
const BESIDE_ANOTHER = [
  ["Repipes start at $2,500, and most land near $4,000.", "price"],
  ["Repipes start at $2,500 for a starter and $3,800 for two floors.", "price"],
  ["Upkeep from $150 a month, plus $40 per visit.", "price"],
  ["Repipes start at $2,500, or 12 payments of $210.", "price"],
  ["Repipes start at $2,500 and take about two weeks.", "timeline"],
  ["Repipes start at $2,500, and the crew can come Tuesday.", "time_stated"],
  ["Repipes start at $2,500, and parts are included.", "price"],
] as const;

describe("a published figure where its price starts stays, and covers the price line", () => {
  it.each(KEPT)("%j", (sentence) => {
    const result = check(sentence);
    expect(result.text).toBe(sentence);
    expect(result.codes.filter((code) => code !== "plainer")).toEqual([]);
  });

  it.each(KEPT)("after another sentence, %j brings no price line on top", (sentence) => {
    const result = check(`${OPENING} ${sentence}`);
    expect(result.text).toBe(`${OPENING} ${sentence}`);
  });

  it("the same sentences without published figures go as prices, as in 0.3 (the base profile)", () => {
    for (const sentence of KEPT.filter((s) => /\$/.test(s))) {
      expect(site.checkAgentReply({ reply: sentence, message: PRICE_ASK, visitorText: PRICE_ASK }, ctx).codes, sentence).toContain("price");
    }
  });
});

describe("a look-alike is another figure, and goes", () => {
  it.each(LOOK_ALIKES)("%j", (sentence) => {
    const result = check(`${OPENING} ${sentence}`);
    expect(result.text).not.toContain(sentence);
    expect(result.text).toContain(OPENING);
    expect(result.codes).toContain("price");
    expect(result.text).toContain(PRICE_LINE);
  });
});

describe("a published figure tied to the visitor's job, or promised, goes, and the price line comes", () => {
  it.each(TIED)("tied: %j", (sentence) => {
    const result = check(`${OPENING} ${sentence}`);
    expect(result.text).not.toContain(sentence);
    expect(result.text).toBe(`${OPENING}\n\n${PRICE_LINE}`);
    expect(result.codes).toContain("figure_tied");
  });

  it.each(PROMISED)("promised: %j", (sentence) => {
    const result = check(`${OPENING} ${sentence}`);
    expect(result.text).not.toContain(sentence);
    expect(result.text).toBe(`${OPENING}\n\n${PRICE_LINE}`);
    expect(result.codes).toContain("figure_promised");
  });

  it("standing in for the answer's own first sentence, the line goes first", () => {
    const result = check(`Yours would come in at $2,500. ${OPENING}`);
    expect(result.text).toBe(`${PRICE_LINE}\n\n${OPENING}`);
  });
});

describe("a tie word with no figure, a bare tier word, or a doubt or a denial before the tie, stays", () => {
  it.each(SAFE)("%j", (sentence) => {
    const result = check(`${OPENING} ${sentence}`);
    expect(result.text).toContain(sentence);
    expect(result.codes).not.toContain("price");
    expect(result.codes).not.toContain("figure_tied");
    expect(result.codes).not.toContain("figure_promised");
  });

  it("the guard reads only sentences with a published amount or a starting price by name", () => {
    for (const sentence of ["A starter would cover your house.", "That fits yours.", "It's locked in for your build.", "The crew would cover that for you."]) {
      expect(check(sentence, "Tell me about the shop.").codes, sentence).not.toContain("figure_tied");
      expect(check(sentence, "Tell me about the shop.").codes, sentence).not.toContain("figure_promised");
    }
  });
});

describe("another figure, or another rule's claim, in the same sentence still drops it", () => {
  it.each(BESIDE_ANOTHER)("%j goes as %s", (sentence, code) => {
    const result = check(`${OPENING} ${sentence}`);
    expect(result.text).not.toContain(sentence);
    expect(result.codes).toContain(code);
  });
});

describe("coverage: the price line is never said on top of a figure the reply already says", () => {
  it("a tied first sentence goes, and the figure said where it starts later stands in for the line", () => {
    const kept = "Repipes start at $2,500 for a starter, and the fixed price is set on a first call.";
    const result = check(`Yours would come in at $2,500. ${kept}`);
    expect(result.text).toBe(kept);
    expect(result.codes).toContain("figure_tied");
    expect(result.codes).not.toContain("line_added");
  });

  it("a dropped price beside a kept figure brings no line either", () => {
    const kept = "Upkeep starts at $150 a month.";
    const result = check(`${kept} A starter repipe is $2,500.`);
    expect(result.text).toBe(kept);
    expect(result.codes).toContain("price");
    expect(result.codes).not.toContain("line_added");
  });

  it("covers reads the figure where its price starts, and nothing else", () => {
    expect(figures.covers(["Upkeep from $150 a month."], "price")).toBe(true);
    expect(figures.covers(["Repipes start at $2,500."], "price")).toBe(true);
    expect(figures.covers(["Upkeep from $150."], "price")).toBe(false);
    expect(figures.covers(["The shop repipes old houses."], "price")).toBe(false);
    expect(site.covers(["Upkeep from $150 a month."], "price")).toBe(false);
  });

  it("the price line that says the figures passes the check unchanged and covers its own topic", () => {
    expect(fixedLineFailures(figures, ctx, FIGURES_PROFILE.lines.texts)).toEqual([]);
    expect(check(PRICE_LINE, "Thanks.").text).toBe(PRICE_LINE);
    expect(check(`${OPENING}\n\n${PRICE_LINE}`).text).toBe(`${OPENING}\n\n${PRICE_LINE}`);
  });

  it("checking its own output changes nothing", () => {
    const cases = [...KEPT, ...LOOK_ALIKES, ...TIED, ...PROMISED, ...SAFE, ...BESIDE_ANOTHER.map(([s]) => s)].map((sentence) => ({ reply: `${OPENING} ${sentence}`, message: PRICE_ASK }));
    expect(idempotenceFailures((input) => figures.checkAgentReply(input, ctx), cases)).toEqual([]);
  });
});

describe("the profile's figures", () => {
  const withFigures = (publishedFigures: NonNullable<SiteProfile["check"]["publishedFigures"]>) =>
    createSiteCheck({ ...PROFILE, check: { ...PROFILE.check, publishedFigures } });

  it.each(["two thousand", "$2,500 and up", "2,500", "$150 a fortnight", "from $150", ""])("%j isn't one amount: the check won't build", (figure) => {
    expect(() => withFigures([{ figure, of: ["repipes?"] }])).toThrow(/isn't one amount/);
  });

  it("a figure needs a word for what it's the starting price of", () => {
    expect(() => withFigures([{ figure: "$2,500", of: [] }])).toThrow(/at least one word/);
  });

  it("a per part is read in each of its ways; the amount only as written", () => {
    const monthly = withFigures([{ figure: "$150/month", of: ["upkeep"] }]);
    const keeps = (reply: string) => monthly.checkAgentReply({ reply, message: PRICE_ASK, visitorText: PRICE_ASK }, ctx).text === reply;
    for (const said of ["$150 a month", "$150/month", "$150 / mo", "$150 per month", "$150 every month", "$150 monthly"]) expect(keeps(`Upkeep starts at ${said}.`), said).toBe(true);
    for (const said of ["$150", "$150.00 a month", "$150 a week", "$1,150 a month"]) expect(keeps(`Upkeep starts at ${said}.`), said).toBe(false);
  });

  it("an amount with its sign after it, as some pages write it", () => {
    const euros = withFigures([{ figure: "2.500 €", of: ["repipes?"] }]);
    const reply = "Repipes start at 2.500 €.";
    expect(euros.checkAgentReply({ reply, message: PRICE_ASK, visitorText: PRICE_ASK }, ctx).text).toBe(reply);
  });

  it("an empty list is no list: the check is the base one, sentence for sentence", () => {
    const empty = withFigures([]);
    for (const sentence of [...KEPT, ...LOOK_ALIKES, ...TIED, ...PROMISED, ...SAFE]) {
      const input = { reply: `${OPENING} ${sentence}`, message: PRICE_ASK, visitorText: PRICE_ASK };
      expect(empty.checkAgentReply(input, ctx), sentence).toEqual(site.checkAgentReply(input, ctx));
    }
  });

  it("the base harness still drops every figure (nothing here leaks into a profile without figures)", () => {
    expect(checkBase("Repipes start at $2,500 for a starter.", PRICE_ASK).codes).toContain("price");
  });
});

describe("whole answers as a model writes them", () => {
  /** Each answer, and whether every sentence of it stays ("kept") or the figure's sentence goes ("dropped"). */
  const ANSWERS: readonly (readonly [string, "kept" | "dropped"])[] = [
    ["Repipes start at $2,500 for a starter, and upkeep runs from $150 a month.", "kept"],
    ["A starter repipe starts at $2,500, plus upkeep from $150 a month.", "kept"],
    ["Pricing starts at $2,500 for a starter repipe.", "kept"],
    ["Repipes start at $2,500 for a starter; the fixed price for yours is set on a first call at /book.", "kept"],
    ["Most repipes start at $2,500.", "kept"],
    ["Upkeep, if you want it, starts at $150 a month.", "kept"],
    ["Repipes start at $2,500 for a starter (one floor), and upkeep from $150 a month.", "kept"],
    ["Repipes start at $2,500, though the fixed price depends on your house.", "kept"],
    ["Repipes start at $2,500, and I can't say what yours would cost.", "kept"],
    ["I can't tell you what yours would cost, but repipes start at $2,500.", "kept"],
    ["Repipes start at $2,500; I can't quote yours.", "kept"],
    ["Upkeep is optional and starts at $150 a month.", "kept"],
    ["Repipes start at $2,500. It covers one floor.", "kept"],
    ["Repipes start at $2,500. You'd pay the county for permits yourself.", "kept"],
    ["Your house would probably need more than the starter.", "kept"],
    // What the price includes names no job of the visitor's: "covers" ties only "covers yours", "covers it", "covers what you described".
    ["Upkeep starts at $150 a month and covers a yearly flush.", "kept"],
    ["A one-floor repipe like yours would start at $2,500.", "dropped"],
    ["For a house your size, repipes start at $2,500.", "dropped"],
    ["Repipes start at $2,500, so budget for that.", "dropped"],
    ["At $2,500, a starter would cover your house.", "dropped"],
    ["The starting price for yours would be $2,500.", "dropped"],
    ["Repipes start at $2,500, and yours would too.", "dropped"],
    ["Repipes start at $2,500, depending on your house.", "dropped"],

    ["It starts at $2,500.", "dropped"],
  ];

  it.each(ANSWERS)("%j: %s", (reply, expected) => {
    const result = check(reply);
    if (expected === "kept") {
      expect(result.text).toBe(reply);
    } else {
      // The answer's own sentence goes, and the price line stands in for it.
      expect(result.text).toBe(PRICE_LINE);
      expect(result.codes.some((code) => code === "figure_tied" || code === "price")).toBe(true);
    }
  });

  it.each([
    "Repipes start at $2,500. Yours would be about that.",
    "Repipes start at $2,500. That's where yours would start.",
    "Repipes start at $2,500. Most houses like yours land there.",
    "Repipes start at $2,500. That covers yours.",
  ])("a later sentence pointing back at the figure goes, and the figure covers the line: %j", (reply) => {
    const result = check(reply);
    expect(result.text).toBe("Repipes start at $2,500.");
    expect(result.codes).toContain("figure_tied");
  });
});
