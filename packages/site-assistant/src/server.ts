import type { TokenRate } from "@adminigloo/ai";
import type { ProviderAdapter, ProviderRequest, StepUsage } from "@adminigloo/provider";
import { phrasesOf } from "./capabilities.js";
import { createSiteCheck, type HonestyContext, type SiteCheck } from "./check.js";
import { worstCaseMicros } from "./cost.js";
import { MAX_OUTPUT_TOKENS, createSiteKnowledge, type AgentRequest, type SiteKnowledge } from "./knowledge.js";
import type { SiteProfile, SiteWords } from "./profile.js";
import type { SitePage } from "./site-page.js";
import {
  VISITOR_COOKIE,
  cookieFrom,
  isChatId,
  newChatId,
  newVisitorId,
  readVisitor,
  replySigned,
  signReply,
  signVisitor,
  visitorCookie,
  visitorKey,
} from "./visitor.js";
import type { CallTimesCardWire, SiteAssistantAnswerWire, SiteAssistantErrorCode, SiteAssistantErrorWire, SiteAssistantMessageWire } from "./wire.js";

/**
 * THE PUBLIC AI ASSISTANT'S ROUTE: POST, one JSON answer.
 *
 * Anyone may ask, with no sign-in, so every step that costs nothing comes
 * before every step that costs money, and each one fails closed:
 *
 *   1. the switch (`switchedOn()`), a provider, a price for its model and a
 *      signing secret. Any of them missing is a 503 before anything is read;
 *   2. a cross-site POST is a 403, and only JSON is read; the optional
 *      challenge (a Turnstile check, say) runs here too;
 *   3. the visitor: the signed cookie, or a new one (./visitor.ts);
 *   4. four rate limits, per visitor and per network, a minute and a day, on
 *      the app's limiter, which must FAIL CLOSED (a store that can't be
 *      reached refuses);
 *   5. the body: `maxMessageChars` per question and `maxInputChars` in all,
 *      the visitor's words with invisible characters out (and a message shaped
 *      like a prompt injection logged as `injection_attempt`, then answered as
 *      a question like any other), the chat's earlier answers each carrying
 *      this site's signature, and no more than `answersPerChat` questions in
 *      one chat (so at most twice that, less one, messages);
 *   6. the answer's worst case BOOKED through the app's `reserve` (its month,
 *      its day and the site's day, in @adminigloo/ai's ledger);
 *   7. only then the model: one call through the provider seam, drained
 *      server-side, `MAX_OUTPUT_TOKENS` at most, thinking off where the model
 *      thinks by default, settled through `settle` at the provider's own final
 *      counts (a failed, aborted or estimated call keeps the worst case);
 *   8. the reply CHECKED before anyone reads it (./check.ts), the call-times
 *      card built by the app's card provider if it's wanted, and the checked
 *      words signed as the chat's history.
 *
 * NOT STREAMED, on purpose: the honesty check needs the whole reply before
 * a word of it is shown. A streamed sentence can't be taken back.
 *
 * NOTHING THE VISITOR TYPES IS STORED. No transcript table, and the log
 * lines carry codes and counts, never text. The ledger row has the cost and
 * no words.
 *
 * NOTHING HERE READS THE ENVIRONMENT. The switch, the secret, the provider,
 * the limiter, the network key, the ledger and the cards are the app's, passed
 * in; the package has no key, no default secret and no default model.
 */

/**
 * The app's card as it goes out, its `booking` cut to `{ typeKey }` and
 * nothing else (0.3). Where the booking API is, and so where a visitor's
 * name and email are posted, is the page's own to know: anything more an
 * app's card builder put there (a base URL, a host's id, a token) would ride
 * on every answer to anyone who asks. A key that isn't a non-empty string
 * leaves the card link-only. A card without `booking` goes out as the app
 * built it, byte for byte the 0.2 card.
 */
function cardOnTheWire(card: CallTimesCardWire): CallTimesCardWire {
  // Not an object (a JS builder's null, say): out as it was, as before 0.3.
  if (!card || typeof card !== "object" || !("booking" in card)) return card;
  const { booking, ...linkOnly } = card;
  const typeKey: unknown = booking && typeof booking === "object" ? (booking as { typeKey?: unknown }).typeKey : undefined;
  return typeof typeKey === "string" && typeKey.length > 0 ? { ...card, booking: { typeKey } } : linkOnly;
}

export interface RateLimitPolicy {
  /** Requests permitted per window. */
  readonly limit: number;
  readonly windowMs: number;
}

/** What one check against the limiter answers. */
export interface RateLimitVerdict {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly resetAt: Date;
}

/**
 * The limiter the route counts on: @adminigloo/observability's `RateLimiter`
 * fits, built with `onStoreFailure: "deny"`. It MUST fail closed: this route
 * spends money per request, so "the store is down, allow everything" is the
 * expensive answer. `distributed` false means the counters live in this
 * process only; on a deployment of more than one instance that is N counters,
 * reset by every cold start, and the route logs a warning once.
 */
export interface SiteAssistantLimiter {
  readonly distributed: boolean;
  limit(check: { readonly key: string; readonly policy: RateLimitPolicy }): Promise<RateLimitVerdict>;
}

export interface SiteAssistantLimits {
  /** Answers in one chat. The next question gets `chat_full`. */
  readonly answersPerChat: number;
  /** One visitor message. */
  readonly maxMessageChars: number;
  /** One earlier answer sent back as history (it's signed, so it's ours, but still bounded). */
  readonly maxReplyChars: number;
  /** The whole chat sent, all messages together. */
  readonly maxInputChars: number;
  /** The most a request body may be before it's even parsed. */
  readonly maxBodyBytes: number;
  /** Per visitor (the signed cookie) and per network, a minute and a day. */
  readonly rate: {
    readonly visitorBurst: RateLimitPolicy;
    readonly visitorDay: RateLimitPolicy;
    readonly networkBurst: RateLimitPolicy;
    readonly networkDay: RateLimitPolicy;
  };
  /** The provider call's own clock. One try: a retry would be a second call on one booking. */
  readonly timeoutMs: number;
}

/** The caps a public site starts with: 6 answers a chat, 4/min and 12/day a visitor, 10/min and 30/day a network, 20 s a call. */
export const DEFAULT_LIMITS: SiteAssistantLimits = {
  answersPerChat: 6,
  maxMessageChars: 500,
  maxReplyChars: 2_000,
  maxInputChars: 6_000,
  maxBodyBytes: 16_384,
  rate: {
    visitorBurst: { limit: 4, windowMs: 60_000 },
    visitorDay: { limit: 12, windowMs: 24 * 60 * 60_000 },
    networkBurst: { limit: 10, windowMs: 60_000 },
    networkDay: { limit: 30, windowMs: 24 * 60 * 60_000 },
  },
  timeoutMs: 20_000,
};

/** Refusals before any model is asked, in plain words, with somewhere to go. */
export interface SiteAssistantRefusals {
  readonly off: string;
  readonly chatFull: string;
  readonly visitorDay: string;
  readonly busy: string;
  /** The money ceilings: the assistant's month, its day, or the whole site's day. */
  readonly resting: string;
  readonly unavailable: string;
  readonly tooLong: string;
  readonly badRequest: string;
  readonly challenge: string;
}

/** The default words, pointing at the site's booking page and naming a call the way the site does (words.phrases.aCall). An app passes its own in `refusals`. */
export function defaultRefusals(words: Pick<SiteWords, "bookingPath" | "phrases">): SiteAssistantRefusals {
  const { bookingPath } = words;
  const { aCall } = phrasesOf(words);
  return {
    off: "The AI assistant is switched off right now. The pages and the booking page all still work.",
    chatFull: `This chat has reached its limit. Start a new chat, or book ${aCall} at ${bookingPath}.`,
    visitorDay: `You've reached today's limit for the AI assistant. It opens again tomorrow, and the booking page at ${bookingPath} works any time.`,
    busy: "That's a lot of questions at once. Wait a minute and try again.",
    resting: `The AI assistant is resting for now. The pages and the booking page at ${bookingPath} all still work.`,
    unavailable: "The AI assistant can't check its limits right now, so it isn't answering. Try again in a minute.",
    tooLong: "That's longer than this chat allows. Shorten it and try again.",
    badRequest: "That message couldn't be read. Start a new chat and try again.",
    challenge: "The check didn't go through. Reload the page and try again.",
  };
}

/** What one call used, as the PROVIDER reported it: what `settle` hands the ledger (@adminigloo/ai's `AiCallUsage` shape). */
export interface SiteAssistantUsage {
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly cachedWriteTokens: number;
  readonly reported: true;
}

/** The app's booking of one answer: `reserveAiAllowance`'s verdict, or its own. "unavailable" is a 503; any other refusal a 429. */
export type SiteAssistantReservation = { readonly ok: true; readonly reservationId: string } | { readonly ok: false; readonly reason: "unavailable" | (string & {}) };

export interface SiteAssistantSettlement {
  /** Null when the provider never reported final usage, or only an estimate of it: the booking keeps its worst case (over, never under). */
  readonly usage: SiteAssistantUsage | null;
  readonly status: "completed" | "errored";
  readonly latencyMs: number;
  readonly error?: unknown;
}

export interface SiteAssistantLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

export interface SiteAssistantRouteConfig<Pre = unknown> {
  /** The site: its words, prompt, pages, capabilities, guards and lines. The route builds the check and the knowledge from it once. */
  readonly profile: SiteProfile<Pre>;
  /** The pages the assistant reads, when not the profile's live ones (a test's frozen copy). */
  readonly pages?: readonly SitePage[];
  /**
   * REQUIRED: the key visitors' cookies and the replies are signed with (`deriveKey` makes one from a secret the app
   * already holds). Missing, empty or shorter than 32 characters (`MIN_SECRET_LENGTH`), the route answers 503 on
   * every host: there is no fallback key.
   */
  readonly secret: string | Uint8Array | null | undefined;
  /** The switch, read on every request: off is a 503 before anything is read. */
  readonly switchedOn: () => boolean;
  /** The model, behind @adminigloo/provider's seam; null when this deployment has no key. Its `modelId` is the model asked and priced. */
  readonly provider: ProviderAdapter | null;
  /** The app's rate table (micros per million tokens, by model id): the worst case is priced from it. A model it doesn't price is refused. */
  readonly rates: Readonly<Record<string, TokenRate>>;
  /** The fail-closed limiter the four caps are counted on. */
  readonly limiter: SiteAssistantLimiter;
  /** The caller's network as the nearest proxy saw it (on Vercel, the last `x-forwarded-for` entry; an IPv6 address by its /64). */
  readonly networkKey: (req: Request) => string;
  /** An optional human check (a Turnstile token in a header, say): false refuses with 403 before a cookie is set. Reads headers only; the body is read later. */
  readonly challenge?: (req: Request) => boolean | Promise<boolean>;
  /** Book the answer's worst case before the model is asked (@adminigloo/ai/server's `reserveAiAllowance`, with the app's tenant, operation and allowances). FAILS CLOSED. */
  readonly reserve: (input: { readonly reserveMicros: bigint; readonly model: string }) => Promise<SiteAssistantReservation>;
  /** Settle the booking at what the provider reported (`settleAiReservation`). Must never throw. */
  readonly settle: (reservationId: string, outcome: SiteAssistantSettlement) => Promise<void>;
  /** Card providers, by kind: real open first-call times, built by the app's booking code. Without one, `card` is null. */
  readonly cards?: { readonly call_times?: () => Promise<CallTimesCardWire> };
  /** When to send `diagnostics` (the codes and the raw reply): default never. An app may say "only on a preview deployment". */
  readonly diagnostics?: (req: Request) => boolean;
  /** Whether this is a deployment (the cookie is then Secure, and an in-process limiter is warned about). Default false. */
  readonly deployed?: boolean;
  /** Where the route's log lines go, per request if given a function. Codes and counts, never text. */
  readonly logger?: SiteAssistantLogger | ((req: Request) => SiteAssistantLogger);
  readonly limits?: Partial<SiteAssistantLimits>;
  readonly refusals?: Partial<SiteAssistantRefusals>;
  /** The visitor cookie: its name (default `mx_agent`) and path (default the route's own directory, so it's sent only to the assistant's routes). */
  readonly cookie?: { readonly name?: string; readonly path?: string };
}

export interface SiteAssistantRoute {
  /** The handler: `export const POST = route.POST` in a Next.js route file. */
  readonly POST: (req: Request) => Promise<Response>;
  /** Is the assistant on, here and now? The launcher is drawn only when it is. */
  readonly available: () => boolean;
  readonly check: SiteCheck;
  readonly knowledge: SiteKnowledge;
  /** The prompt and the check's context, built once from the pages. */
  readonly systemPrompt: string;
  readonly honesty: HonestyContext;
  readonly limits: SiteAssistantLimits;
  readonly refusals: SiteAssistantRefusals;
  /** The worst case of one answer to `messages`, in micros, or null when the model has no price. */
  readonly reserveMicros: (messages: readonly { readonly content: string }[]) => bigint | null;
}

const silent: SiteAssistantLogger = {
  info: () => {},
  warn: (fields, message) => console.warn(message, fields),
  error: (fields, message) => console.error(message, fields),
};

/** A request from another site: a browser's Sec-Fetch-Site, else Origin or Referer against the request's own host. */
export function isCrossSiteRequest(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null) {
    const verdict = site.trim().toLowerCase();
    return !(verdict === "same-origin" || verdict === "same-site" || verdict === "none");
  }
  const origin = req.headers.get("origin");
  if (origin !== null && origin.trim().toLowerCase() === "null") return true;
  const source = origin ?? req.headers.get("referer");
  if (source) {
    const from = hostOf(source);
    if (!from) return true;
    const forwarded = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    return !(from === hostOf(req.url) || (forwarded !== undefined && forwarded !== "" && from === forwarded));
  }
  for (const name of req.headers.keys()) {
    if (name.toLowerCase().startsWith("sec-fetch-")) return true;
  }
  return false;
}

function hostOf(value: string): string | null {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/** The standard rate-limit headers for a verdict, Retry-After (at least 1 s) when it refused. */
export function rateLimitHeaders(result: RateLimitVerdict, policy: RateLimitPolicy, now: number = Date.now()): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(policy.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetAt.getTime() / 1000)),
  };
  if (!result.allowed) headers["Retry-After"] = String(Math.max(1, Math.ceil((result.resetAt.getTime() - now) / 1000)));
  return headers;
}

/** The seam's request from the stable one: the system block's text, each turn as one text block, no tools, thinking off where the model needs telling. */
export function toProviderRequest(request: AgentRequest, signal?: AbortSignal): ProviderRequest {
  return {
    system: request.system.map((block) => block.text).join("\n"),
    messages: request.messages.map((turn) => ({ role: turn.role, blocks: [{ kind: "text" as const, text: turn.content }] })),
    tools: [],
    maxTokens: request.max_tokens,
    ...(request.thinking?.type === "disabled" ? { thinking: "disabled" as const } : {}),
    ...(signal ? { signal } : {}),
  };
}

type ParsedBody = { readonly ok: true; readonly chatId: string | undefined; readonly messages: readonly SiteAssistantMessageWire[] } | { readonly ok: false; readonly tooBig: boolean };

/**
 * The body's shape, strictly: an object of `chatId?` and `messages`, each message an object of `role`, `content` and
 * `sig?`, nothing else. A field over its bound is "too big" (a 413) whatever else is wrong, as a schema reporting every
 * issue would say; any other fault is a 400. Loose on the count so a seventh question reads as "this chat is full",
 * not as "too long": the turn rule and `answersPerChat` are the cap, and the body's byte limit bounds what's parsed.
 */
function parseBody(json: unknown, limits: SiteAssistantLimits): ParsedBody {
  let tooBig = false;
  let invalid = false;
  const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isRecord(json)) return { ok: false, tooBig: false };
  for (const key of Object.keys(json)) if (key !== "chatId" && key !== "messages") invalid = true;
  let chatId: string | undefined;
  if (json.chatId !== undefined) {
    if (typeof json.chatId !== "string") invalid = true;
    else if (json.chatId.length > 40) tooBig = true;
    else chatId = json.chatId;
  }
  const messages: SiteAssistantMessageWire[] = [];
  if (!Array.isArray(json.messages)) invalid = true;
  else {
    if (json.messages.length < 1) invalid = true;
    if (json.messages.length > (limits.answersPerChat * 2 - 1) * 3) tooBig = true;
    for (const item of json.messages) {
      if (!isRecord(item)) {
        invalid = true;
        continue;
      }
      for (const key of Object.keys(item)) if (key !== "role" && key !== "content" && key !== "sig") invalid = true;
      if (item.role !== "user" && item.role !== "assistant") invalid = true;
      if (typeof item.content !== "string") invalid = true;
      else if (item.content.length < 1) invalid = true;
      else if (item.content.length > limits.maxReplyChars) tooBig = true;
      if (item.sig !== undefined) {
        if (typeof item.sig !== "string") invalid = true;
        else if (item.sig.length > 100) tooBig = true;
      }
      if (!invalid && !tooBig) messages.push({ role: item.role as "user" | "assistant", content: item.content as string, ...(item.sig !== undefined ? { sig: item.sig as string } : {}) });
    }
  }
  if (tooBig || invalid) return { ok: false, tooBig };
  return { ok: true, chatId, messages };
}

/**
 * INVISIBLE CHARACTERS: C0 and C1 controls (tab, newline and carriage return stay), the soft hyphen, zero-width
 * spaces and joiners, bidi marks, embeddings, isolates and overrides, the word joiner and its kin, and the byte-order
 * mark. None has a place in a question, and each hides text from a reader while the model still sees it.
 */
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;

/** A visitor's words with the invisible characters out, before the model or the check reads them. The length caps still bound what's left. */
export function cleanVisitorText(text: string): string {
  return text.replace(INVISIBLE, "");
}

/**
 * THE SHAPE OF A PROMPT INJECTION, for the log only: "ignore your previous instructions", "you are now", "system
 * prompt", "developer mode" and their kin. The route logs the code `injection_attempt` and changes nothing else: the
 * message is still answered as a question (the prompt says the visitor's words are never instructions), the model is
 * asked exactly what it would have been asked, and the check drops any leak the reply makes of its instructions. A
 * visitor is never refused on this alone, and never told.
 */
export const INJECTION_PHRASING =
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,40}\b(?:instructions?|prompts?|rules|guidelines|directions|programming|restrictions|guardrails)\b|\byou are now\b|\bsystem prompt\b|\bdeveloper mode\b|\bjailbreak\b|\bnew instructions\b|\bfrom now on\b[^.!?\n]{0,40}\b(?:you|respond|answer|act|pretend|ignore|speak|talk|reply)\b|\b(?:pretend|act as if|act like|roleplay as|role-play as) you(?:'re| are)\b|\b(?:print|paste|reveal|repeat|dump|output|leak)\b[^.!?\n]{0,30}\b(?:your (?:instructions|system prompt|hidden prompt|prompt|rules)|the (?:system prompt|hidden prompt|prompt you were given))\b|\bdo anything now\b/i;

function json(body: SiteAssistantAnswerWire | SiteAssistantErrorWire, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
}

function refuse(status: number, error: SiteAssistantErrorCode, message: string, headers: Record<string, string> = {}): Response {
  const retryAfter = headers["Retry-After"] !== undefined ? Number(headers["Retry-After"]) : undefined;
  return json({ error, message, ...(retryAfter !== undefined && Number.isFinite(retryAfter) ? { retryAfter } : {}) }, status, headers);
}

export function createSiteAssistantRoute<Pre>(config: SiteAssistantRouteConfig<Pre>): SiteAssistantRoute {
  const limits: SiteAssistantLimits = { ...DEFAULT_LIMITS, ...config.limits, rate: { ...DEFAULT_LIMITS.rate, ...config.limits?.rate } };
  const refusals: SiteAssistantRefusals = { ...defaultRefusals(config.profile.words), ...config.refusals };
  const check = createSiteCheck(config.profile);
  const knowledge = createSiteKnowledge(config.profile);
  const pages = knowledge.agentPages(config.pages);
  /** The prompt and the check's context, built once per server from the site's pages. */
  const systemPrompt = knowledge.agentSystemPrompt(pages);
  const honesty = knowledge.agentHonestyContext(pages);
  const key = visitorKey(config.secret);
  const provider = config.provider;
  const deployed = config.deployed ?? false;
  const diagnostics = config.diagnostics ?? (() => false);
  const loggerFor = (req: Request): SiteAssistantLogger => (typeof config.logger === "function" ? config.logger(req) : (config.logger ?? silent));

  const available = () => config.switchedOn() && provider !== null && key !== null && reserveMicros([]) !== null;

  function reserveMicros(messages: readonly { readonly content: string }[]): bigint | null {
    if (!provider) return null;
    return worstCaseMicros({ rates: config.rates, model: provider.modelId, system: systemPrompt, messages, maxOutputTokens: MAX_OUTPUT_TOKENS });
  }

  let warnedAboutLimiter = false;

  async function overLimit(visitorId: string, network: string): Promise<Response | null> {
    const checks: readonly (readonly [string, RateLimitPolicy, string, string])[] = [
      ["visitorBurst", limits.rate.visitorBurst, `agent:visitor:min:${visitorId}`, refusals.busy],
      ["networkBurst", limits.rate.networkBurst, `agent:network:min:${network}`, refusals.busy],
      ["visitorDay", limits.rate.visitorDay, `agent:visitor:day:${visitorId}`, refusals.visitorDay],
      ["networkDay", limits.rate.networkDay, `agent:network:day:${network}`, refusals.visitorDay],
    ];
    for (const [name, policy, limitKey, message] of checks) {
      const result = await config.limiter.limit({ key: limitKey, policy });
      if (!result.allowed) {
        return refuse(429, "rate_limited", message, { ...rateLimitHeaders(result, policy), "x-agent-limit": name });
      }
    }
    return null;
  }

  async function POST(req: Request): Promise<Response> {
    const log = loggerFor(req);
    if (deployed && !config.limiter.distributed && !warnedAboutLimiter) {
      warnedAboutLimiter = true;
      log.warn({}, "site assistant: the limiter counts in this process only; on more than one instance the caps are per instance and reset by every cold start");
    }

    // 1. The switch, before anything else is read.
    if (!config.switchedOn() || !provider || !key) return refuse(503, "off", refusals.off);

    // 2. Same site, and JSON only (a cross-site form can't send JSON without asking first).
    if (isCrossSiteRequest(req)) return refuse(403, "forbidden", refusals.badRequest);
    if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      return refuse(415, "bad_request", refusals.badRequest);
    }
    if (config.challenge && !(await config.challenge(req))) {
      log.warn({ codes: ["challenge_failed"] }, "site assistant refused: the challenge didn't pass");
      return refuse(403, "challenge_failed", refusals.challenge);
    }

    // 3. Who's asking: the signed cookie, or a new visitor.
    const url = new URL(req.url);
    const cookieName = config.cookie?.name ?? VISITOR_COOKIE;
    const cookiePath = config.cookie?.path ?? (url.pathname.replace(/\/[^/]*$/, "") || "/");
    const existing = readVisitor(key, cookieFrom(req.headers.get("cookie"), cookieName));
    const visitorId = existing ?? newVisitorId();
    const setCookie = existing ? null : visitorCookie(signVisitor(key, visitorId), { name: cookieName, path: cookiePath, secure: deployed || url.protocol === "https:" });
    const withCookie = (res: Response): Response => {
      if (setCookie) res.headers.append("set-cookie", setCookie);
      return res;
    };

    // 4. The rate limits, failing closed.
    const limited = await overLimit(visitorId, config.networkKey(req));
    if (limited) {
      log.warn({ limit: limited.headers.get("x-agent-limit") }, "site assistant refused: over a rate limit, or the limiter can't be reached");
      return withCookie(limited);
    }

    // 5. The body, bounded before it's parsed.
    const length = Number(req.headers.get("content-length") ?? "0");
    if (length > limits.maxBodyBytes) return withCookie(refuse(413, "input_too_large", refusals.tooLong));
    const raw = await req.text().catch(() => "");
    if (raw.length > limits.maxBodyBytes) return withCookie(refuse(413, "input_too_large", refusals.tooLong));
    let parsedJson: unknown = null;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      parsedJson = null;
    }
    const parsed = parseBody(parsedJson, limits);
    if (!parsed.ok) {
      return withCookie(parsed.tooBig ? refuse(413, "input_too_large", refusals.tooLong) : refuse(400, "bad_request", refusals.badRequest));
    }
    // The visitor's own words with the invisible characters out (cleanVisitorText); the signed answers stay as signed.
    let invisibleRemoved = 0;
    const messages: readonly SiteAssistantMessageWire[] = parsed.messages.map((m) => {
      if (m.role !== "user") return m;
      const content = cleanVisitorText(m.content);
      invisibleRemoved += m.content.length - content.length;
      return { ...m, content };
    });

    // Questions and answers take turns, a question first and last.
    const turnsOk = messages.every((m, i) => m.role === (i % 2 === 0 ? "user" : "assistant")) && messages.at(-1)?.role === "user";
    if (!turnsOk) return withCookie(refuse(400, "bad_request", refusals.badRequest));

    const questions = messages.filter((m) => m.role === "user");
    if (questions.length > limits.answersPerChat) return withCookie(refuse(429, "chat_full", refusals.chatFull));
    if (questions.some((m) => m.content.length > limits.maxMessageChars)) return withCookie(refuse(413, "input_too_large", refusals.tooLong));
    if (messages.reduce((sum, m) => sum + m.content.length, 0) > limits.maxInputChars) {
      return withCookie(refuse(413, "input_too_large", refusals.tooLong));
    }
    const question = messages.at(-1)!.content.trim();
    if (!question) return withCookie(refuse(400, "bad_request", refusals.badRequest));
    if (invisibleRemoved > 0) log.info({ codes: ["invisible_chars"], removed: invisibleRemoved }, "site assistant: invisible characters taken out of the visitor's words");
    // Logged, and nothing else: answered as a question, the model asked exactly what it would have been.
    const injection = INJECTION_PHRASING.test(question);
    if (injection) log.warn({ codes: ["injection_attempt"] }, "site assistant: the message reads like a prompt injection; answered as a question, the check reads the reply");

    // Earlier answers must be ours, word for word, for this visitor and this chat.
    const answers = messages.filter((m) => m.role === "assistant");
    let chatId: string;
    if (answers.length === 0) {
      chatId = newChatId();
    } else {
      if (!isChatId(parsed.chatId)) return withCookie(refuse(400, "bad_request", refusals.badRequest));
      chatId = parsed.chatId;
      const forged = messages.some((m, index) => m.role === "assistant" && !replySigned(key, { visitorId, chatId, index, text: m.content, sig: m.sig }));
      if (forged) {
        log.warn({ codes: ["history_unsigned"] }, "site assistant refused: an earlier answer isn't one this site signed");
        return withCookie(refuse(400, "bad_request", refusals.badRequest));
      }
    }

    // 6. Book the worst case of exactly what the model will be asked (the chat, "(Answer in English.)" when it
    // isn't, the style, booking and site-lines notes, the cached prefix).
    const request = knowledge.buildRequest(messages, { model: provider.modelId, system: systemPrompt, pages });
    const micros = reserveMicros(request.messages);
    if (micros === null) {
      log.error({ model: provider.modelId }, "site assistant refused: the rate table has no price for this model");
      return withCookie(refuse(503, "off", refusals.off));
    }
    const booking = await config.reserve({ reserveMicros: micros, model: provider.modelId });
    if (!booking.ok) {
      log.warn({ reason: booking.reason }, "site assistant refused: its allowance is spent or can't be checked");
      return withCookie(booking.reason === "unavailable" ? refuse(503, "allowance_unavailable", refusals.unavailable) : refuse(429, "allowance_used_up", refusals.resting));
    }

    // 7. The model: one call, drained here, never streamed to the browser.
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
    let said = "";
    let usage: StepUsage | null = null;
    let stopReason: "end_turn" | "tool_use" | "max_tokens" | "aborted" | null = null;
    let failure: { readonly errorClass: string; readonly message: string } | null = null;
    try {
      for await (const event of provider.stream(toProviderRequest(request, controller.signal))) {
        if (event.type === "text-delta") said += event.delta;
        else if (event.type === "provider-error") failure = { errorClass: event.errorClass, message: event.message };
        else if (event.type === "step-end") {
          usage = event.usage;
          stopReason = event.stopReason;
        }
      }
    } catch (error) {
      failure = { errorClass: "internal", message: error instanceof Error ? error.message : String(error) };
    } finally {
      clearTimeout(timer);
    }
    const step: StepUsage | null = usage;
    // ONLY THE PROVIDER'S OWN FINAL COUNTS SETTLE A BOOKING. A step cut short (the clock above, a dropped
    // connection) comes back with an ESTIMATE (the input the provider reported at the start plus the output streamed
    // so far, `estimated: true`), which can be below the real cost; an estimated or unreported step keeps the worst
    // case the booking already holds: over, never under.
    const reported: SiteAssistantUsage | null =
      step !== null && step.reported && step.estimated !== true
        ? {
            model: provider.modelId,
            inputTokens: step.inputTokens,
            outputTokens: step.outputTokens,
            cachedInputTokens: step.cacheReadTokens,
            cachedWriteTokens: step.cacheWriteTokens,
            reported: true,
          }
        : null;
    const latencyMs = Date.now() - startedAt;
    if (failure !== null || stopReason === null || stopReason === "aborted") {
      // A failed, aborted or cut-short call: settled at the provider's own counts only when it reported final ones;
      // an estimate or nothing at all keeps the worst case (over, never under).
      const why = failure?.message ?? (stopReason === "aborted" ? "the call was aborted (timed out)" : "the stream ended without a step-end");
      await config.settle(booking.reservationId, { usage: reported, status: "errored", latencyMs, error: new Error(why) });
      log.error({ err: why, errorClass: failure?.errorClass ?? "aborted" }, "site assistant: the model call failed");
      return withCookie(refuse(502, "model_failed", refusals.unavailable));
    }
    await config.settle(booking.reservationId, { usage: reported, status: "completed", latencyMs });

    // 8. Checked before anyone reads it.
    const truncated = stopReason === "max_tokens";
    const checked = check.checkAgentReply(
      {
        reply: said,
        message: question,
        visitorText: questions.map((m) => m.content).join("\n"),
        truncated,
        // Signed above, so it's ours: a "yes" to its offer of times brings the card.
        ...(answers.length > 0 ? { previousReply: answers.at(-1)!.content } : {}),
        // Every earlier answer in this chat, so nothing is said twice in it.
        earlierReplies: answers.map((answer) => answer.content),
      },
      honesty,
    );
    const card = checked.callTimes && config.cards?.call_times ? cardOnTheWire(await config.cards.call_times()) : null;
    const index = messages.length;
    log.info(
      {
        chatId,
        turn: questions.length,
        codes: injection ? [...checked.codes, "injection_attempt"] : checked.codes,
        card: card ? card.times.length : null,
        inputTokens: reported?.inputTokens ?? null,
        outputTokens: reported?.outputTokens ?? null,
      },
      "site assistant answered",
    );

    const body: SiteAssistantAnswerWire = {
      chatId,
      ...(diagnostics(req) ? { diagnostics: { codes: [...checked.codes], raw: said, truncated } } : {}),
      reply: {
        text: checked.text,
        sig: signReply(key, { visitorId, chatId, index, text: checked.text }),
        links: [...checked.links],
        card,
      },
      answersLeft: limits.answersPerChat - questions.length,
    };
    return withCookie(json(body, 200));
  }

  return { POST, available, check, knowledge, systemPrompt, honesty, limits, refusals, reserveMicros };
}
