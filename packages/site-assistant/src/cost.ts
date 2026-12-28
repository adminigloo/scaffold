import { estimateCostMicros, rateFor, type TokenRate } from "@adminigloo/ai";

/**
 * THE MOST ONE ANSWER CAN COST, in micros, booked before the model is asked.
 * Bytes stand in for tokens (a tokenizer never makes more tokens than bytes),
 * the whole system prompt is priced as a cache write (the dearest way it can
 * be billed), and the full output ceiling is counted. Null when the rate
 * table has no price for the model: the route then refuses, never an
 * unmetered call. The same arithmetic the route and the test helper use.
 */
const utf8 = new TextEncoder();
const bytes = (text: string) => utf8.encode(text).length;
const FRAMING_TOKENS = 64;
const FRAMING_TOKENS_PER_MESSAGE = 16;

export interface WorstCaseInput {
  readonly rates: Readonly<Record<string, TokenRate>>;
  readonly model: string;
  /** The system prompt, priced as a cache write. */
  readonly system: string;
  /** The chat as the model gets it, notes included. */
  readonly messages: readonly { readonly content: string }[];
  readonly maxOutputTokens: number;
}

export function worstCaseMicros(input: WorstCaseInput): bigint | null {
  const rate = rateFor(input.rates, input.model);
  if (!rate) return null;
  const inputTokens = FRAMING_TOKENS + input.messages.reduce((sum, m) => sum + bytes(m.content) + FRAMING_TOKENS_PER_MESSAGE, 0);
  return estimateCostMicros({ inputTokens, cachedWriteTokens: bytes(input.system), outputTokens: input.maxOutputTokens, rate });
}
