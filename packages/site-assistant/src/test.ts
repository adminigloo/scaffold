import type { TokenRate } from "@adminigloo/ai";
import { sentencesOf, type HonestyContext, type HonestyInput, type HonestyResult, type SiteCheck } from "./check.js";
import { worstCaseMicros } from "./cost.js";
import { MAX_OUTPUT_TOKENS } from "./knowledge.js";

/**
 * @adminigloo/site-assistant/test — what an app's own tests of its assistant
 * need: the replay recipe, the idempotence and fixed-line checks, the
 * worst-case cost guard, and the voice kit (voice-kit.ts: forty cases
 * Claude Code subagents answer as the site's model, graded by code, each
 * case by the majority of three stand-ins in majority mode; prompt lint, not
 * quality evidence). Every helper is pure and returns what it
 * found; the test asserts (`expect(failures).toEqual([])`), so this entry
 * imports no test runner.
 */

export * from "./voice-kit.js";

/** One recorded turn: the question, the answer the visitor was shown, the model's own words before the check, and whether it hit its ceiling. */
export interface ReplayTurn {
  readonly q: string;
  /** The checked text that was shown and signed, which the browser sent back as history. */
  readonly a: string;
  /** The model's raw reply, before the check. */
  readonly raw: string;
  readonly truncated?: boolean;
}

/**
 * THE REPLAY RECIPE: each turn of one chat rebuilt the way the route checks it.
 * The question trimmed; every question so far (untrimmed) as the visitor's
 * text, joined with newlines; the answers shown earlier in that chat (the
 * recorded `a`, what the route signed and the browser sent back, never this
 * replay's own output, which would cascade one change through a chat) as the
 * earlier replies, the last of them as the previous reply; `truncated` from
 * the record.
 */
export function honestyInputsOf(chat: readonly ReplayTurn[]): HonestyInput[] {
  return chat.map((turn, i) => {
    const earlier = chat.slice(0, i);
    return {
      reply: turn.raw,
      message: turn.q.trim(),
      visitorText: [...earlier, turn].map((t) => t.q).join("\n"),
      truncated: turn.truncated ?? false,
      ...(earlier.length > 0 ? { previousReply: earlier.at(-1)!.a } : {}),
      earlierReplies: earlier.map((t) => t.a),
    };
  });
}

/** What a golden records of one checked turn. */
export interface ReplayedTurn {
  readonly text: string;
  readonly codes: readonly string[];
  readonly links: HonestyResult["links"];
  readonly callTimes: boolean;
}

/** Every turn of one chat through the check, in order (`check` is the site's `checkAgentReply` bound to its context). */
export function replay(chat: readonly ReplayTurn[], check: (input: HonestyInput) => HonestyResult): ReplayedTurn[] {
  return honestyInputsOf(chat).map((input) => {
    const result = check(input);
    return { text: result.text, codes: result.codes, links: result.links, callTimes: result.callTimes };
  });
}

export interface IdempotenceFailure {
  readonly reply: string;
  readonly message: string;
  readonly once: string;
  readonly twice: string;
}

/** Checking the check's own output must change nothing. The cases where it did. */
export function idempotenceFailures(
  check: (input: HonestyInput) => HonestyResult,
  cases: readonly { readonly reply: string; readonly message: string }[],
): IdempotenceFailure[] {
  const out: IdempotenceFailure[] = [];
  for (const { reply, message } of cases) {
    const once = check({ reply, message, visitorText: message });
    const twice = check({ reply: once.text, message, visitorText: message });
    if (twice.text !== once.text || JSON.stringify(twice.links) !== JSON.stringify(once.links)) {
      out.push({ reply, message, once: once.text, twice: twice.text });
    }
  }
  return out;
}

export interface FixedLineFailure {
  readonly key: string;
  readonly line: string;
  /** What the check made of the line, when it changed it. */
  readonly shown?: string;
  readonly codes?: readonly string[];
  /** The line doesn't cover its own topic, so a reply holding it could get it twice. */
  readonly uncovered?: true;
}

/**
 * Every vetted line the check may add must pass the check unchanged, and
 * cover its own topic (so a reply already holding it never gets it twice).
 * The lines that don't, with what the check made of them.
 */
export function fixedLineFailures(check: SiteCheck, ctx: HonestyContext, lines: Readonly<Record<string, string>>): FixedLineFailure[] {
  const out: FixedLineFailure[] = [];
  for (const [key, line] of Object.entries(lines)) {
    const result = check.checkAgentReply({ reply: line, message: "Thanks.", visitorText: "Thanks." }, ctx);
    if (result.text !== line) out.push({ key, line, shown: result.text, codes: result.codes });
  }
  for (const key of check.LINE_PRIORITY) {
    const line = lines[key];
    if (line === undefined) {
      out.push({ key, line: "", uncovered: true });
      continue;
    }
    if (!check.covers(sentencesOf(line), key)) out.push({ key, line, uncovered: true });
  }
  return out;
}

export interface WorstCaseInput {
  readonly rates: Readonly<Record<string, TokenRate>>;
  readonly model: string;
  /** The site's system prompt (`knowledge.agentSystemPrompt()`). */
  readonly system: string;
  /** The chat at its cap, every byte a token (`limits.maxInputChars`, 6,000 by default). */
  readonly maxInputChars: number;
  /** Default `MAX_OUTPUT_TOKENS`. */
  readonly maxOutputTokens?: number;
}

/**
 * THE MOST ONE ANSWER CAN COST, in cents, as the route books it: the whole
 * prompt as a cache write, every byte of a chat at its cap as a token, the
 * full output ceiling. Pin it in a test (`expect(worstCaseCents(...)).toBeLessThan(15)`)
 * so a page added to the prompt can't quietly double the booking. Null when
 * the rate table has no price for the model.
 */
export function worstCaseCents(input: WorstCaseInput): number | null {
  const micros = worstCaseMicros({
    rates: input.rates,
    model: input.model,
    system: input.system,
    messages: [{ content: "x".repeat(input.maxInputChars) }],
    maxOutputTokens: input.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
  });
  return micros === null ? null : Number(micros) / 10_000;
}
