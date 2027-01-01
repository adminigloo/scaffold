import type { SitePage } from "./site-page.js";
import type { CapabilityAddition } from "./capabilities.js";
import type { HonestyInput } from "./check.js";

/**
 * WHAT ONE SITE ADDS TO THE GENERIC CHECK.
 *
 * The honesty check (check.ts) is every site's: the same rules, the same
 * order, the same verdicts. What differs from site to site, a site's own
 * rules about its own clients and products, comes in through this profile
 * (an app fills one in its own module), each hook at the one point in the
 * check where that kind of rule runs, so an app's replay gate (recorded
 * replies through the check, compared turn by turn) holds every move to the
 * replies it recorded. The hooks are listed in the order the check runs
 * them.
 */

/**
 * A SENTENCE REWRITE BEFORE THE VERDICT: read on each of the model's sentences
 * after the truncation check and before the orphan and verdict rules, in list
 * order, each reading the sentence the one before it left. Never on a vetted
 * sentence (one this check itself may add).
 */
export interface SiteRewrite {
  /** The code logged when the rule fires, whether the sentence goes or loses a part. */
  readonly code: string;
  /**
   * `undefined` leaves the sentence alone. `null` drops it. A string is the
   * sentence with the offending part cut, which the rules after this one
   * read instead.
   */
  readonly apply: (sentence: string, args: SiteRewriteArgs) => string | null | undefined;
}
export interface SiteRewriteArgs {
  readonly input: HonestyInput;
  /** Straight apostrophes, quoted spans blanked: what the claim rules read. */
  readonly readable: (text: string) => string;
}

/**
 * A VERDICT RULE OF THE SITE'S OWN: run on each sentence inside the generic
 * verdict, in list order, after every generic rule about price, links, time,
 * promises and counts and before the false-contact and unsourced-number rules.
 * The first rule to match ends the verdict with its code; a rule whose code
 * brings a line must come after the rules whose code brings none.
 */
export interface SiteVerdictRule<Pre> {
  readonly code: string;
  readonly test: (args: SiteVerdictArgs<Pre>) => boolean;
}
export interface SiteVerdictArgs<Pre> {
  /** The sentence as written (case kept: an all-caps name is a name, its lowercase isn't). */
  readonly sentence: string;
  /** The same sentence as the claim rules read it (straight apostrophes, quoted spans blanked). */
  readonly text: string;
  /** Everything the visitor has typed in this chat. */
  readonly visitorText: string;
  /** Whether `text` holds a negation (can't, not, never, nobody…), as the generic rules read one. */
  readonly negated: boolean;
  /** What `precompute` read off the whole answer. */
  readonly pre: Pre;
}

/** What the site's free-claim exemption reads: the sentence as the claim rules read it, the chat so far, and whether it calls a build free. */
export interface SiteFreeArgs {
  readonly text: string;
  readonly visitorText: string;
  /** The generic FREE_BUILD rule on `text`: a build, a version or upkeep called free, which no exemption may excuse. */
  readonly freeBuild: boolean;
}

/**
 * A FIGURE THE SITE PUBLISHES AS WHERE A PRICE STARTS (0.4), which the check lets a reply say in that sense and no
 * other (profile.check.publishedFigures). Made-up examples: `{ figure: "$2,500", of: ["repipes?", "starters?"] }` and
 * `{ figure: "$150 a month", of: ["upkeep"] }`.
 */
export interface PublishedFigure {
  /**
   * The amount exactly as the site's own pages write it, sign and grouping included ("$2,500"), with what it's paid
   * per when it's paid per something ("$150 a month": a, an, per, each or every month, year, week or hour, or
   * "/month"). The per part is also read as "/month", "/mo", "per month", "each month", "every month" and "monthly"
   * (and their year, week and hour kin); the amount only as written: "$2,500.00", "$2.5k", "$2500", "2,500 dollars"
   * and "5 grand" are other figures, and so is "$2,500 a month". A string that isn't one amount, with or without a
   * per part, throws when the check is built.
   */
  readonly figure: string;
  /**
   * What the figure is the starting price of, in the site's own words: regex sources, matched whole and case-blind
   * (["repipes?", "starters?"] for a job's, ["upkeep"] for upkeep's). One of them must stand in the figure's own
   * clause, and of every published figure's words there, the one nearest the figure must be its own: "Upkeep starts
   * at $2,500" swaps two figures and is still dropped. At least one.
   */
  readonly of: readonly string[];
}

/** The lines every site has: one for each generic family that brings one, and the fallback. */
export type GenericLineKey = "price" | "timeline" | "outcome" | "guarantee" | "callTimes" | "book" | "contact" | "ai" | "self" | "personal" | "siteContact" | "fallback";

/** One stock-word fix of the plainer: the pattern (g, so every one goes) and the plain words in its place. */
export type StockWordRule = readonly [RegExp, (match: string, ...parts: string[]) => string];

/**
 * PLAIN PHRASES (not regex sources) the default prompts, rules and refusals use for this business. Every one is
 * optional on the profile (SiteWords.phrases) and has a neutral default (DEFAULT_PHRASES in capabilities.ts), so a
 * shop's or a bakery's prompt reads naturally with none set; a site that wants its own wording passes it, and the
 * explain, call-times and timeline rules, the deferral rule and the chat-full refusal are built from it word for word.
 */
export interface SitePhrases {
  /** What the business does, finishing "Explain what <name> …" in the explain rule. Default "does and how it works"; a software studio might pass "builds, how it works and its live work". */
  readonly doesWhat: string;
  /** A call with the business as a visitor books one, in the chat-full refusal ("book … at /book") and the deferral rule ("a question for …"). Default "a call"; "a first call", "a consultation". */
  readonly aCall: string;
  /** The times the card shows, as the call-times rule names them ("say you can show open …"). Default "call times"; "first-call times". */
  readonly callTimesNoun: string;
  /** What the business delivers, whose length the timeline rule forbids estimating ("how long … takes"). Default "the work"; "a build", "a job". */
  readonly theWork: string;
}

/**
 * THE SITE'S OWN WORDS INSIDE THE GENERIC RULES: each list is one piece of a
 * rule that only this site needs, and the check builds the same regex from
 * its generic part and this part. Regex sources unless said otherwise; the
 * check joins them with "|" in the rule's place for them.
 */
export interface SiteWords {
  /** The site's name as the prompt writes it (the business's name, capitalized). */
  readonly displayName: string;
  /**
   * Never in a reply, beyond the model and vendor names every site bans: package names, other projects, the people behind the site.
   * Known issue: naming another AI product as a search engine ("an assistant like ChatGPT") still drops the sentence and adds the
   * self line, as a model name always has.
   */
  readonly forbidden: readonly string[];
  /** Names an answer may start with right after an acknowledgement opener comes off ("Fair, <a build> runs…"). */
  readonly namesAfterOpener: readonly string[];
  /** The live sites an answer may send a visitor to (the hosts of HonestyContext.sites, escaped). */
  readonly hosts: readonly string[];
  /** Words that may sit between a count and what's counted ("four local businesses"). */
  readonly countWords: readonly string[];
  /** Where a visitor books a first call: the path a closer points to (plain, as written: "/book"). */
  readonly bookingPath: string;
  /** How answers name the business: its name and the noun for it ("studio", "shop"), lowercase, as regex sources. */
  readonly name: string;
  readonly selfNoun: string;
  /** Who the pages themselves say the business works with: the live builds by name, then the kinds of business. */
  readonly clientsNamed: readonly string[];
  readonly clientKinds: readonly string[];
  /** The site's own claims of zero that are true ("play for free"), read inside FREE_CLAIM in their place. */
  readonly freeClaims: readonly string[];
  /** The things the site's products put a span or a day on (slots, events), which a timeline isn't about. */
  readonly featureTime: readonly string[];
  /** What a colon setup can quote, after the generic page, pages, site ("what the menu says:"). */
  readonly whatItSays: readonly string[];
  /** What "that's a …" can point at without being an orphan, the whole list in the rule's order. */
  readonly pointedThings: readonly string[];
  /** The places a pointer sends a visitor to ("the tool at /tools"). */
  readonly places: readonly string[];
  /** Three asks for where to look that are the site's own, each in its place among the generic asks. */
  readonly whereAsk: { readonly play: string; readonly be: string; readonly realPrice: string };
  /** The business's rivals, whose figures a visitor brings and may hear back. */
  readonly rivals: readonly string[];
  /** The site's own capitalized names a visitor may ask "did you say …" about, never a planted word (plain words). */
  readonly plantedExempt: readonly string[];
  /** The plain phrases the default sentences use for this business (SitePhrases); each unset one takes its neutral default. */
  readonly phrases?: Partial<SitePhrases>;
}

export interface SiteProfile<Pre = unknown> {
  readonly words: SiteWords;
  /** The prompt's own text. */
  readonly prompt: {
    /** WHO YOU ARE: the prompt's first block. Not part of the rules text the leak check reads. */
    readonly persona: string;
    /** HOW TO ANSWER: the second block, and (with the never list) the text a reply must never quote back. */
    readonly rules: string;
    /** The facts block right under "THE SITE'S PAGES", before the layout note and the pages themselves. */
    readonly facts: string;
    /** How the site is laid out, one line per path, each said only when its path is among the pages read. */
    readonly layoutLines: readonly (readonly [path: string, line: string])[];
    /** The note beside a message that asks where to write or call. */
    readonly contactNote: string;
    /**
     * (0.4, optional) The site's own notes beside the visitor's last message, each on a line of its own after the
     * package's (the style note, the booking note, the contact note and the site's lines). Read by withTurnNotes, so
     * by buildRequest, the route (which books the request as built, notes and all) and the voice kit's dump. Given
     * the message as the model will read it, the chat's earlier answers (oldest first) and the pages the notes are
     * read against (a replay gate's frozen copy, or the site's live ones). Absent, or an empty list, adds nothing.
     */
    readonly turnNotes?: (content: string, earlierAnswers: readonly string[], pages: readonly SitePage[]) => readonly string[];
  };
  /** What the assistant reads and may name. */
  readonly knowledge: {
    /** The site's live pages, the default when none are passed. */
    readonly pages: readonly SitePage[];
    /** Paths the assistant neither reads nor links. */
    readonly leftOut: ReadonlySet<string>;
    /** Sections whose pages go in by their summary only. */
    readonly summaryOnlySections: ReadonlySet<string>;
    /** The live sites a reply may name, host → the link's label. */
    readonly sites: ReadonlyMap<string, string>;
    /** Paths a reply may write that exist but aren't read and get no link. */
    readonly plainPaths: ReadonlySet<string>;
    /** The business's own published phone and email, exactly as the pages show them. */
    readonly contacts: readonly string[];
    /** Applied in order to every page's words before the model or the check reads them. */
    readonly pageTransforms: readonly ((text: string) => string)[];
  };
  /** The capability list's site entries and words. */
  readonly capabilities: {
    /** The site's own entries, each inserted right after the generic entry named, in order (the prompt's and the claim rules' order). */
    readonly entries: readonly CapabilityAddition[];
    /** Words naming the site's own products (a price book, a quote builder), taken out (g) before any capability's `asked` is read. */
    readonly productWords: RegExp;
    /** An example path for the pointing rule's prompt ("/services"). */
    readonly linkExample: string;
    /** The never-price rule's last sentence: where prices do come from on this site. */
    readonly priceSource: string;
  };
  readonly check: {
    /**
     * In the plainer: the site's own stock-word fixes (a page's line the model keeps quoting), each spliced into
     * the generic list at `at` (its 0-based place in the merged list), in list order. The plainer runs before
     * anything else is read, so a fix here changes what every rule after it sees.
     */
    readonly stockWords: readonly { readonly at: number; readonly rule: StockWordRule }[];
    /** Pre-verdict sentence rewrites, run in order. */
    readonly rewrites: readonly SiteRewrite[];
    /**
     * What the site's pages themselves call free (a free first visit, a free sample, a product that's free to try),
     * so a claim of zero in such a sentence isn't a price. Read right before the generic FREE_CLAIM rule.
     */
    readonly freeOnThePages: (args: SiteFreeArgs) => boolean;
    /**
     * At the generic price family's last step: price structures the site's pages don't give (what upkeep or support
     * costs), each judged the way FREE_CLAIM is (the clause before the leftmost match), right after it.
     */
    readonly priceClaims: readonly RegExp[];
    /** Phrases of the site's own software (a booking tool's "week of hours") taken out, in order with the g flag, before a span is read as a timeline. */
    readonly timelineExempt: readonly RegExp[];
    /** The exact sentences, the pages' own, that may say "businesses like …" without being an invented client list. */
    readonly clientCountAllowed: ReadonlySet<string>;
    /**
     * (0.4, optional) THE FIGURES THE SITE PUBLISHES AS WHERE ITS PRICES START, which a reply may say in that sense
     * and no other. Read in the verdict after the contact rules and before the price, link, time and number rules:
     *   - a sentence where one of these amounts, or "the starting price" / "the starter price" (or a name in
     *     `startingPriceNames`), is tied to the visitor's own job ("would cost you", "you'd pay", "for yours", "for
     *     you", "covers yours", "fits your budget", "comes in at", "so you're in range", "which is what you need"),
     *     before the figure as well as after it ("Yours would be a starter, and starters start at $2,500.", and across
     *     sentences), goes as `figure_tied`; promised ("guaranteed", "locked", "won't change", "won't cost more",
     *     "no increases", "is final") as `figure_promised`; said with where prices land past it ("most come in right
     *     around there", "two or three times that", "rarely cost more") as `price`; the price line comes in its
     *     place. A "whether", an "if" or a denial before the tie in its own part keeps it;
     *   - a figure said where the site's own price starts now ("start(s) at", "starting at", "from" or "at least"
     *     after a price's verb, "and up", and (0.4.1) after "the starting ones:" or "starting prices:"), with one of
     *     its own `of` words nearest it and no other figure's words among those it starts the price of, reads as no
     *     figure to every rule after it (the site's verdict rules included: they see "¤" in its place), so the
     *     sentence stays unless something else in it drops it;
     *   - every other figure still drops the sentence: a look-alike ("$2,500.00", "$2.5k", "$2,499", "about $2,500",
     *     "$2,500 per page", "$2,500 at most", "$2,500, all-in", "$2,500 plus tax"), a range ("$2,500 to $4,000"), a
     *     flat price ("a repipe is $2,500"), a start that was, will be or isn't ("used to start at", "will start at",
     *     "no longer start at"), money saved or earned ("saves you at least $2,500"), someone else's price or one job's
     *     ("competitors' repipes", "a recent client's build", words.rivals), another figure beside it, and, with
     *     figures published, "5 grand" and a figure without its sign where a price starts ("start at 2,500"); the
     *     visitor's own "N grand" said back stays (0.4.1): after a refusal to say or know or a "whether" in its own
     *     part, as a refusal's tail ("under three grand or otherwise"), or as one side of a gap ("the difference
     *     between four grand and what the shop builds") with no price, fit, estimate or guess word in its clause; never past a
     *     carve-out ("more than that", "other than", "apart from"), as where a price lands ("lower than three
     *     grand") or as what the visitor would pay ("pay three grand for it");
     *   - a kept sentence that says one of them where its price starts covers the price line, which then isn't added.
     * Absent or empty, the check is 0.3's, byte for byte.
     */
    readonly publishedFigures?: readonly PublishedFigure[];
    /**
     * (0.4, optional) The site's own names for a published starting price ("the upkeep floor"), regex sources, read
     * by the tie and promise guard beside the generic "the starting price" and "the starter price". Read only when
     * publishedFigures holds a figure. Use a name only a price is called: every sentence holding one is read by the
     * guard, so a common phrase over-drops ("the minimum" would take "At the minimum, you'd pay for your own domain."
     * out as `figure_tied`). A name, this one or the generic, followed by "sheet", "list", "table", "page", "file", "tab"
     * or "column" isn't read (0.4.1): "your starting price sheet" holds prices, it isn't one.
     */
    readonly startingPriceNames?: readonly string[];
    /**
     * Read once per answer, after the plainer and the opener cut, with the markdown still in it, and handed to every
     * verdict rule of this answer (whether a product is named anywhere in it, say).
     */
    readonly precompute: (reply: string) => Pre;
    /** The ordered verdict slot. */
    readonly verdictRules: readonly SiteVerdictRule<Pre>[];
    /**
     * The visitor's message is about someone else's booking (a client's own appointments, a slot inside a product
     * the site shows), not a call with this site: no times card, whatever else the message asks. Read first of all
     * in wantsCallTimes, before the card-just-shown and the asked-for checks.
     */
    readonly notTheSitesBooking: (message: string) => boolean;
    /**
     * A veto on the one line about to be added, by what the message is about (a client's prices, not this site's; a
     * client's person, not this site's AI). Read inside `wanted`, after the line was found replacing a dropped
     * sentence or topical, and before the model's-own-answer rule. A false booking claim skips every veto.
     */
    readonly lineVetoed: (key: string, args: { readonly message: string; readonly bookClaimed: boolean }) => boolean;
  };
  readonly lines: {
    /**
     * Every vetted line the check may add, by key: the generic keys' texts in the site's words (price, timeline,
     * outcome, guarantee, callTimes, book, contact, ai, self, personal, siteContact, fallback) and the site's own
     * lines. Each must pass the check unchanged, and cover its own topic (the tests pin both).
     */
    readonly texts: Readonly<Record<GenericLineKey, string>> & Readonly<Record<string, string>>;
    /** Shown in place of a reply that came back in a language the check can't read. */
    readonly englishOnly: string;
    /** The line each of the site's own codes brings (a verdict rule's code → a line key). */
    readonly forCode: Readonly<Record<string, string>>;
    /**
     * The site's own lines in the one-line-a-reply order, placed after the generic contact and identity lines
     * (book, contact, ai, self, siteContact) and before price and the rest.
     */
    readonly priority: readonly string[];
    /**
     * When the kept reply already says what a line says, by key phrases: under a generic key, patterns added to the
     * generic ones (the site's page that prices things covers the price line); under the site's own key, the whole
     * coverage. Every line must cover its own topic.
     */
    readonly covered: Readonly<Record<string, readonly RegExp[]>>;
    /** The site's lines said once a chat, even when standing in for the answer's own first sentence. */
    readonly onceAChat: ReadonlySet<string>;
    /**
     * The line whose coverage counts for `key` instead of its own (a question about the call's own cost is covered
     * only by an answer to that), or null for the line's own. Read when the chosen line is checked against what the
     * answer already says.
     */
    readonly coveredAs: (key: string, message: string) => string | null;
    /** Other lines that count as `key` said already in this chat (a line's shorter variant counts for the full one). */
    readonly alsoSaidAs: Readonly<Record<string, readonly string[]>>;
    /** The variant of the chosen line to show, by the kept text and the message; the key itself when there's none. Read last, after the line was chosen and checked for repeats. */
    readonly variant: (key: string, args: SiteLineVariantArgs) => string;
  };
}
export interface SiteLineVariantArgs {
  /** The model's kept sentences, joined. */
  readonly keptText: string;
  readonly message: string;
}
