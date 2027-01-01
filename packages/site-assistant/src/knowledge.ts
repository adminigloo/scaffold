import { createCapabilities } from "./capabilities.js";
import { numbersIn, type HonestyContext } from "./check.js";
import { guessLanguage } from "./language.js";
import type { SiteProfile } from "./profile.js";
import type { SitePage } from "./site-page.js";
export type { SitePage } from "./site-page.js";

/**
 * WHAT THE PUBLIC AI ASSISTANT KNOWS: THE SITE'S OWN PAGES, AND NOTHING ELSE
 * ABOUT THE BUSINESS.
 *
 * It may also explain the topics around what the site sells in general
 * terms (the profile's rules say which), never with a number, a price, a
 * date, a promise, a name the pages don't hold, or a claim about the
 * business the pages don't make: the prompt says so, and the honesty check
 * (check.ts, not loosened) still drops any sentence that does,
 * general or not.
 *
 * Its knowledge is the site's page list (profile.knowledge.pages), the one
 * list every page's words are already written into for llms.txt (each `body`
 * is "the page's own words"). So the assistant can't know a fact the site
 * doesn't publish, and a copy change reaches it on the next deploy with
 * nothing to keep in step. Pages the profile leaves out are neither read nor
 * linked; pages in a summary-only section go in as their one-line summary.
 *
 * Every body is paid for on every answer (the worst case is pinned in
 * the route tests).
 *
 * PURE: imports no server module, so the prompt can be measured and tested
 * with nothing configured. `createSiteKnowledge(profile)` builds it for one
 * site.
 */

/**
 * NOTES BESIDE THE VISITOR'S WORDS. A rule in the long prompt loses to habit
 * by the third turn: "the booking page once a chat" and "don't cite the
 * pages" are each broken in about half of all chats when they stand only in
 * the system prompt. A line beside the visitor's message is read last and
 * kept, as "(Answer in English.)" shows; strong enough that a "check what you
 * said earlier" note makes the assistant audit itself in most chats ("I
 * didn't say that", even when it had), so there is no such note. These are
 * worded as plain style, never as a reason to argue with the visitor. The
 * visitor never sees them.
 */
// Short on purpose: a longer note with a wider call note, a two-things note and softer wording leaves more
// ready buyers at a dead end and stacks more hedges. "Never state a guess as a fact" is the one rule that
// matters most: left out, most of a model's made-up details are inferences stated as fact (how something
// works, who does what, what it costs).
export const STYLE_NOTE =
  "(Answer as yourself, from the site's facts only: never state a guess or an inference as a fact, about how something works, who does what, or what it costs. Where they stop, say so once, plainly, then point to the nearest thing they do show. No \"Fair\", \"Good catch\" or \"Good question\" opener, no \"if you want\", and don't mention the pages.)";

/**
 * THE SITE'S OWN LINES FOR THIS QUESTION. Given only the long prompt, a model
 * says "I don't know" to what a page plainly says (a free service, what a
 * buyer gets, who keeps something running) in about a third of chats, and
 * fills other gaps with details no page holds: one fact out of a long prompt
 * is easy to miss. So the few sentences on the site that share the most
 * words with the visitor's message go beside it, with their pages, the way
 * the style note does. Every page is searched, summary-only ones included
 * (their lines are the site's own words); nothing is added when nothing
 * matches well.
 */
type SiteLine = { readonly text: string; readonly path: string; readonly words: ReadonlySet<string> };
const LOOKUP_STOP = new Set(
  "the and for are but not you your yours with that this from have has had was were will would could should can what when where which who whom how why does did doing done they them their there then than its it's into onto about over under also just only very more most some any all each every own same such been being our out off get got let may might must shall too yes no ill im ive id youre dont doesnt isnt arent cant wont didnt thats whats heres theres one two lot lots like really actually thing things stuff way ways kind sort guys guy someone anyone something anything does make makes made want need know see say said tell ask much many".split(" "),
);
function lookupWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9/]+/)) {
    if (raw.length < 3 || LOOKUP_STOP.has(raw)) continue;
    out.add(raw.length > 4 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw);
  }
  return out;
}
type SiteIndex = { readonly lines: readonly SiteLine[]; readonly weight: ReadonlyMap<string, number> };

// ---------------------------------------------------------------------------
// The knowledge, built for one site
// ---------------------------------------------------------------------------

/**
 * WHAT ONE SITE'S ASSISTANT KNOWS: the prompt, the notes beside each message
 * and the context the honesty check reads, built from the site's profile
 * (profile.ts). Every function takes the pages to read,
 * defaulting to the site's live ones; the replay gate passes its frozen copy.
 */
export function createSiteKnowledge(profile: Pick<SiteProfile, "prompt" | "knowledge" | "words" | "capabilities">) {
  const { prompt, knowledge, words } = profile;
  const capabilities = createCapabilities(profile);

  /** The pages the assistant reads, in the site's own order. */
  function agentPages(pages: readonly SitePage[] = knowledge.pages): readonly SitePage[] {
    return pages.filter((page) => !knowledge.leftOut.has(page.path));
  }

  function layoutNote(paths: ReadonlySet<string>): string {
    const lines = prompt.layoutLines.filter(([path]) => paths.has(path)).map(([, line]) => line);
    return lines.length > 0 ? ["## How the site is laid out", ...lines].join("\n") : "";
  }

  /** The never list and the style rules: what a reply must never quote back. */
  function agentRules(): string {
    const never = capabilities.list.filter((c) => c.kind === "never").map((c) => `- ${c.prompt}`);
    return [prompt.rules, ...never].join("\n");
  }

  function summaryOnly(page: SitePage): boolean {
    return page.section !== undefined && knowledge.summaryOnlySections.has(page.section);
  }

  /** A page's words with the site's transforms applied, in order (the business's own contact details out, a stock closer cut). */
  function transformed(text: string): string {
    return knowledge.pageTransforms.reduce((out, transform) => transform(out), text);
  }

  /** A page's words as the assistant reads them: its summary alone under a summary-only section, else its body, transformed. */
  function pageWords(page: SitePage): string {
    return transformed(summaryOnly(page) ? page.summary : (page.body ?? page.summary));
  }

  /** One page as the prompt shows it. Bold markers go: the panel shows plain text. */
  function pageBlock(page: SitePage): string {
    const body = pageWords(page).replace(/\*\*/g, "");
    return `## ${page.path} (${page.title})\n${body}`;
  }

  /** The visitor was already pointed to the booking page in this chat: it stays out unless asked for. */
  const BOOK_NOTE = `(You've already pointed them to ${words.bookingPath} in this chat: leave it out this time unless they ask how to start, about price or timing, or to talk to someone.)`;
  /** The booking page itself, not a page under it. */
  const BOOK_LINKED = new RegExp(String.raw`${words.bookingPath}(?![\w/-])`);

  // One index per set of pages, built once (a replay gate passes its frozen pages; the site passes its own).
  const siteIndexes = new WeakMap<readonly SitePage[], SiteIndex>();
  let livePages: readonly SitePage[] | null = null;
  function siteIndex(pages: readonly SitePage[] = (livePages ??= agentPages())): SiteIndex {
    let index = siteIndexes.get(pages);
    if (!index) {
      const lines: SiteLine[] = [];
      for (const page of pages) {
        const text = transformed(page.body ?? page.summary).replace(/\*\*/g, "");
        for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
          const clean = sentence.trim();
          if (clean.length < 30 || clean.length > 260) continue;
          lines.push({ text: clean, path: page.path, words: lookupWords(clean) });
        }
      }
      const docs = new Map<string, number>();
      for (const line of lines) for (const word of line.words) docs.set(word, (docs.get(word) ?? 0) + 1);
      const weight = new Map<string, number>();
      for (const [word, n] of docs) weight.set(word, Math.log(1 + lines.length / n));
      index = { lines, weight };
      siteIndexes.set(pages, index);
    }
    return index;
  }
  /** The site's sentences that best match a message: at most three, each sharing two or more weighty words with it. */
  function siteLinesFor(message: string, max = 3, pages?: readonly SitePage[]): readonly { readonly text: string; readonly path: string }[] {
    const asked = lookupWords(message);
    if (asked.size === 0) return [];
    const { lines, weight } = siteIndex(pages);
    const scored = lines
      .map((line) => {
        let score = 0;
        let shared = 0;
        for (const word of asked) {
          if (line.words.has(word)) {
            shared += 1;
            score += weight.get(word) ?? 0;
          }
        }
        return { line, score, shared };
      })
      .filter((x) => x.shared >= 2 && x.score >= 6)
      .sort((a, b) => b.score - a.score);
    const picked: { text: string; path: string }[] = [];
    for (const { line } of scored) {
      if (picked.some((p) => p.text === line.text)) continue;
      picked.push({ text: line.text, path: line.path });
      if (picked.length === max) break;
    }
    return picked;
  }
  function siteLinesNote(message: string, pages?: readonly SitePage[]): string | null {
    const lines = siteLinesFor(message, 3, pages);
    if (lines.length === 0) return null;
    return `(Lines on this site that may answer it: ${lines.map((l) => `"${l.text}" (${l.path})`).join("; ")}.)`;
  }

  /**
   * A visitor asking where to write or call (a model told nothing says "I don't have an email inbox for this" or
   * "I don't see a contact form or email option" to visitors who'd rather write than book): the site's contact
   * note (profile.prompt.contactNote) goes beside the message, since the contact details themselves are taken
   * out of the pages the model reads.
   */
  const CONTACT_ASK = new RegExp(
    String.raw`\b(?:e-?mail (?:you|the ${words.selfNoun}|them|someone|my questions|questions|instead)|send (?:you )?an e-?mail|e-?mail address|by e-?mail|via e-?mail|phone number|by phone|on the phone|phone call|call (?:you|the ${words.selfNoun}|someone) instead|write (?:to|in|you)|contact (?:you|the ${words.selfNoun}|someone|info|details|page)|reach (?:you|the ${words.selfNoun}|someone|a person|a human)|talk to (?:someone|a person|a human|a real person)|instead of (?:a call|booking|calling))\b`,
    "i",
  );
  const CONTACT_NOTE = prompt.contactNote;

  /**
   * The visitor's last message as the model reads it: the style note always, the booking note once an earlier answer
   * linked the booking page, the contact note when asked where to write, then the site's own lines, then the site's
   * own notes (profile.prompt.turnNotes, 0.4), each on a line of its own.
   */
  function withTurnNotes(content: string, earlierAnswers: readonly string[], pages?: readonly SitePage[]): string {
    const lines = siteLinesNote(content, pages);
    const notes = [
      STYLE_NOTE,
      ...(earlierAnswers.some((answer) => BOOK_LINKED.test(answer)) ? [BOOK_NOTE] : []),
      ...(CONTACT_ASK.test(content) ? [CONTACT_NOTE] : []),
      ...(lines ? [lines] : []),
      // An empty note adds nothing (no blank line).
      ...(prompt.turnNotes ? prompt.turnNotes(content, earlierAnswers, pages ?? (livePages ??= agentPages())).filter((note) => note !== "") : []),
    ];
    return `${content}\n\n${notes.join("\n")}`;
  }

  /**
   * THE SYSTEM PROMPT: written in code, never taken from a request (a
   * caller-supplied prompt is a caller-supplied bill). Who it is, then the
   * rules, then the pages. Stable from deploy to deploy, so it's the cached
   * prefix.
   */
  function agentSystemPrompt(pages: readonly SitePage[] = agentPages()): string {
    const layout = layoutNote(new Set(pages.map((page) => page.path)));
    return [
      prompt.persona,
      "",
      prompt.rules,
      "",
      capabilities.capabilityPrompt(),
      "",
      "THE SITE'S PAGES",
      prompt.facts,
      ...(layout ? [layout] : []),
      ...pages.map(pageBlock),
    ].join("\n");
  }

  /** What the honesty check compares every reply against. */
  function agentHonestyContext(pages: readonly SitePage[] = agentPages()): HonestyContext {
    const map = new Map<string, string>();
    for (const page of pages) map.set(page.path, page.path === "/" ? "Home" : page.title);
    // The numbers a reply may state are the ones the assistant was shown: a
    // summary-only page's body isn't in its prompt, so it doesn't widen what
    // the check lets through, and nor do the business's own phone digits,
    // which pageWords() already takes out.
    const text = pages.map((page) => `${page.summary}\n${summaryOnly(page) ? "" : pageWords(page)}`).join("\n");
    return {
      pages: map,
      plainPaths: knowledge.plainPaths,
      sites: knowledge.sites,
      numbers: numbersIn(text),
      rules: agentRules(),
      siteContacts: knowledge.contacts,
    };
  }

  return {
    agentPages,
    agentRules,
    agentSystemPrompt,
    agentHonestyContext,
    siteLinesFor,
    siteLinesNote,
    withTurnNotes,
    BOOK_NOTE,
    BOOK_LINKED,
    CONTACT_NOTE,
    /** The rule built from the site's noun, for the test that holds it to the literal it replaced. */
    CONTACT_ASK,
    /** The business's own published phone and email, exactly as the pages show them. */
    SITE_CONTACTS: knowledge.contacts,
    /** The request for one answer on this site: the chat, the notes on the last message, the prompt as the cached prefix (buildRequest below). */
    buildRequest: (
      messages: readonly { readonly role: "user" | "assistant"; readonly content: string }[],
      options: { readonly model: string; readonly system?: string; readonly pages?: readonly SitePage[]; readonly maxTokens?: number },
    ): AgentRequest =>
      buildRequest(messages, { ...options, system: options.system ?? agentSystemPrompt(options.pages), withTurnNotes }),
  };
}

export type SiteKnowledge = ReturnType<typeof createSiteKnowledge>;

// ---------------------------------------------------------------------------
// What the model is asked, built in one place
// ---------------------------------------------------------------------------

/** The output ceiling: a few short sentences fit in far less. */
export const MAX_OUTPUT_TOKENS = 400;

/**
 * What the model's request needs beyond its id. Claude Sonnet 5 and Opus 5
 * think before answering unless told not to: a few sentences don't need it,
 * and the thinking would come out of the output ceiling and the bill. None of
 * them takes a temperature, and the route never sends one.
 */
export function modelOptionsFor(model: string): { readonly thinking?: { readonly type: "disabled" } } {
  return /^claude-(?:sonnet|opus)-5/.test(model) ? { thinking: { type: "disabled" } } : {};
}

export interface AgentTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * One answer's request, in the shape an app's replay gate hashes (the system
 * prompt as one cached block, the ceiling, thinking off where it applies, the
 * notes on the last message). The route maps it to the provider seam's
 * request; the shape here is what stays stable.
 */
export interface AgentRequest {
  model: string;
  thinking?: { type: "disabled" };
  max_tokens: number;
  system: { type: "text"; text: string; cache_control: { type: "ephemeral" } }[];
  messages: AgentTurn[];
}

export interface BuildRequestOptions {
  readonly model: string;
  /** The rules and the pages: the cached prefix. */
  readonly system: string;
  /** The pages the site lines are looked up in: the site's live ones unless given (a replay gate passes its frozen copy). */
  readonly pages?: readonly SitePage[];
  /** Default `MAX_OUTPUT_TOKENS`. */
  readonly maxTokens?: number;
  /** The site's `withTurnNotes` (createSiteKnowledge). */
  readonly withTurnNotes: (content: string, earlierAnswers: readonly string[], pages?: readonly SitePage[]) => string;
}

/**
 * The request for one answer: the chat as sent, the visitor's last message
 * carrying the notes the visitor never sees ("(Answer in English.)" first when
 * it isn't English, then the style note, the booking note and the site lines),
 * and the rules and the pages as the cached system prefix. Pure: no client, no
 * environment.
 */
export function buildRequest(messages: readonly { readonly role: "user" | "assistant"; readonly content: string }[], options: BuildRequestOptions): AgentRequest {
  const turns: AgentTurn[] = messages.map((m) => ({ role: m.role, content: m.content }));
  const question = messages.at(-1)?.content.trim() ?? "";
  // A Spanish or French message is answered in English (the check reads
  // English only), and the prompt's own rule isn't enough on a chat's first
  // message. Said beside the visitor's words in what the model reads; the
  // visitor never sees it.
  if (guessLanguage(question) !== "en") {
    const last = turns.at(-1)!;
    turns[turns.length - 1] = { ...last, content: `${last.content}\n\n(Answer in English.)` };
  }
  // The style note, and the booking note once an earlier answer linked it (withTurnNotes).
  turns[turns.length - 1] = {
    ...turns.at(-1)!,
    content: options.withTurnNotes(turns.at(-1)!.content, turns.filter((t) => t.role === "assistant").map((t) => t.content), options.pages),
  };
  return {
    model: options.model,
    ...(modelOptionsFor(options.model) as { thinking?: { type: "disabled" } }),
    max_tokens: options.maxTokens ?? MAX_OUTPUT_TOKENS,
    // The rules and the pages are the same on every call: the cached prefix.
    system: [{ type: "text", text: options.system, cache_control: { type: "ephemeral" } }],
    messages: turns,
  };
}
