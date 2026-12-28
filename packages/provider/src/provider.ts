/**
 * The provider seam. An assistant's loop speaks THIS vocabulary; adapters
 * translate it to a vendor's wire format. This root entry imports no vendor
 * SDK — the same rule storage's BlobStore set, for the same reason: "switch
 * providers" must never mean "re-audit the loop". The one adapter that knows a
 * wire shape lives in its own entry (./anthropic).
 *
 * Neutral message blocks are ALSO the persistence format. What the model saw
 * is what the database holds, so when a runtime persists and rehydrates from
 * these (@adminigloo/assistant's answering engine), history replays
 * byte-equivalent — the property that makes conversations continuable, evals
 * reproducible, and the source system's client-authoritative-history flaw
 * designed out.
 */

export type ContentBlock =
  | { kind: "text"; text: string }
  | { kind: "tool-call"; toolCallId: string; name: string; input: unknown }
  | {
      kind: "tool-result";
      toolCallId: string;
      /** Structured envelope, never a bare string: errors travel as data. */
      result: unknown;
      isError?: boolean;
    };

export interface NeutralMessage {
  role: "user" | "assistant";
  blocks: ContentBlock[];
}

/**
 * Rehydrate ONE stored message row into provider-replayable messages.
 *
 * A stored assistant turn folds its text, tool-calls, AND tool-results into a
 * single row — one clean transcript entry. But a provider requires each
 * `tool-result` to live in a USER message that immediately follows the
 * assistant's `tool-call`; replaying the folded row verbatim as one assistant
 * message is an invalid transcript the vendor rejects (a 400 on the second turn
 * of any tool-using conversation). This splits the row on the tool-result
 * boundary, preserving order, so history always replays as a valid transcript.
 *
 * Pure and total: no DB, no network. `[text, tool-call, tool-result, text]`
 * becomes `[assistant[text,tool-call], user[tool-result], assistant[text]]`.
 */
export function replayMessages(
  role: "user" | "assistant",
  blocks: ContentBlock[],
): NeutralMessage[] {
  const out: NeutralMessage[] = [];
  let current: ContentBlock[] = [];
  let currentRole: "user" | "assistant" = role;
  const flush = (): void => {
    if (current.length > 0) {
      out.push({ role: currentRole, blocks: current });
      current = [];
    }
  };
  for (const block of blocks) {
    // Tool results always belong to the user side; everything else keeps the
    // row's own role. A role change closes the current message.
    const wantRole: "user" | "assistant" = block.kind === "tool-result" ? "user" : role;
    if (wantRole !== currentRole) {
      flush();
      currentRole = wantRole;
    }
    current.push(block);
  }
  flush();
  return out;
}

/**
 * How a failed model call is classified, neutrally. Vendor error taxonomies
 * (Anthropic's 429 vs 529 vs a dropped socket) get mapped to THESE in the
 * adapter, so the loop and the widget never learn a vendor's status codes.
 */
export type ProviderErrorClass =
  | "rate_limited"
  | "provider_overloaded"
  | "provider_unreachable"
  | "input_too_large"
  | "internal";

/** What one model call streams back, in loop vocabulary. */
export type ProviderEvent =
  | { type: "text-delta"; delta: string }
  | { type: "tool-call"; toolCallId: string; name: string; input: unknown }
  | {
      /**
       * The call failed mid-stream. The adapter yields THIS (never throws) so
       * the loop can salvage partial text and usage, then persist and meter the
       * turn — the ledger must not lose the tokens a failed step already spent.
       */
      type: "provider-error";
      errorClass: ProviderErrorClass;
      message: string;
    }
  | {
      type: "step-end";
      stopReason: "end_turn" | "tool_use" | "max_tokens" | "aborted";
      usage: StepUsage;
    };

export interface StepUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** False when the stream died before the provider reported final usage. */
  reported: boolean;
  /**
   * True when some of these counts are an ESTIMATE: a step cut short (Stop, a
   * dropped connection) is charged the input the provider reported — or the
   * request's estimated size — plus the output streamed so far, never
   * nothing. The loop fills this in for an adapter that reports nothing.
   */
  estimated?: boolean;
}

/**
 * One model call. Two prefixes in it are stable, and an adapter for a provider
 * with prompt caching should mark both. Leaving them unmarked bills every step
 * for the same tokens at full price, and nothing errors to tell you so:
 *
 *   - `system` (with `tools` before it) is the global sections only, identical
 *     for every request of every tenant. Tenant rules, glossary and retrieved
 *     docs travel in the user message so that this never changes.
 *   - `messages` only grows. Step N of a turn re-sends steps 1 to N-1 unchanged,
 *     and the next turn's history is rehydrated byte-for-byte. A breakpoint on
 *     the newest message lets each step read everything before it.
 *
 * On Anthropic that is `cache_control: { type: "ephemeral" }` on the system text
 * block and on the last block of the last message: two of the four allowed.
 * Measured on a tool-using two-turn chat, input dropped to a handful of fresh
 * tokens per turn, and the conversation cost fell by a third cold and by more
 * than half warm.
 */
export interface ProviderRequest {
  system: string;
  messages: NeutralMessage[];
  tools: Array<{ name: string; description: string; inputSchema: unknown }>;
  maxTokens: number;
  temperature?: number | undefined;
  signal?: AbortSignal | undefined;
  /**
   * `"disabled"` turns extended thinking off, for a model that thinks unless
   * told not to (Claude Sonnet 5 does). A public site's short answer has no
   * use for it, and it is paid for as output. Left out, the request says
   * nothing about thinking and the model keeps its own default — so every
   * request that existed before this field stays byte-identical.
   */
  thinking?: "disabled" | undefined;
}

/**
 * One model call = one async iterable of events ending in exactly one
 * step-end. Abort surfaces as step-end{aborted}, never as a throw — the loop
 * has bookkeeping to finish either way.
 */
export interface ProviderAdapter {
  readonly modelId: string;
  stream(request: ProviderRequest): AsyncIterable<ProviderEvent>;
}
