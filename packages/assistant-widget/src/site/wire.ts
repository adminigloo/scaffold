/**
 * THE PUBLIC CHAT'S WIRE, as the widget speaks it. The region between the WIRE
 * markers is COPIED, word for word, from @adminigloo/site-assistant's
 * src/wire.ts; src/__tests__/site-wire-parity.test.ts fails when the two
 * copies drift. Declared here (not imported) so the widget ships without
 * server code. Below the block: the turn as the widget keeps it.
 */

// WIRE:BEGIN
/** One turn as the browser keeps it. An assistant turn carries the server's signature over its text. */
export interface SiteAssistantMessageWire {
  role: "user" | "assistant";
  content: string;
  /** Required on every assistant turn: the signature the answer came with. */
  sig?: string;
}

/** POST body: the chat so far, a question first and last, questions and answers taking turns. */
export interface SiteAssistantRequestWire {
  /** From the first answer on; left out on a chat's first question. */
  chatId?: string;
  messages: SiteAssistantMessageWire[];
}

/** A page of the site, or one of its live sites, named in the answer. */
export interface SiteAssistantLinkWire {
  href: string;
  label: string;
  external: boolean;
}

/** Real open call times, built by code, never the model. Shown in the visitor's zone. */
export interface CallTimesCardWire {
  kind: "call_times";
  /** The call type's name and length, as the booking page shows them. */
  typeName: string;
  durationMinutes: number;
  /** Up to a few starts, on different days, as ISO instants. */
  times: { start: string; end: string }[];
  /** Where the visitor picks and confirms a time themselves. */
  bookHref: string;
  /**
   * Present when one of these times can be booked right in the card: the
   * booking type's key, and nothing else. Where the booking API is, and so
   * where a visitor's name and email are sent, is the page's own to know,
   * never an answer's. Absent: the card is the link-only one.
   */
  booking?: { typeKey: string };
}

export type SiteAssistantCardWire = CallTimesCardWire;

/** Preview deployments only: which checks fired and the model's own reply before them. Never in production. */
export interface SiteAssistantDiagnosticsWire {
  codes: string[];
  raw: string;
  truncated: boolean;
}

export interface SiteAssistantAnswerWire {
  chatId: string;
  diagnostics?: SiteAssistantDiagnosticsWire;
  reply: {
    /** The checked words, the only ones ever shown. */
    text: string;
    /** Sent back with this turn on the next question, or the chat is refused. */
    sig: string;
    links: SiteAssistantLinkWire[];
    card: SiteAssistantCardWire | null;
    /** Questions to offer next, checked like the answer. Left out when there are none; a panel then shows nothing. */
    followUps?: string[];
  };
  /** Questions this chat still takes. Zero: the next one is refused as `chat_full`. */
  answersLeft: number;
}

export type SiteAssistantErrorCode =
  /** 503: the assistant is switched off, or has no key, no price or no signing secret. */
  | "off"
  /** 403: a cross-site request, or a failed challenge. */
  | "forbidden"
  | "challenge_failed"
  /** 400 or 415: the body isn't the shape above, the turns don't alternate, or an earlier answer isn't one this site signed. */
  | "bad_request"
  /** 413: a question, an answer, the chat or the body is over its cap. */
  | "input_too_large"
  /** 429: a per-visitor or per-network cap, or the limiter can't be reached. `retryAfter` says when. */
  | "rate_limited"
  /** 429: the chat has had its answers; start a new one. */
  | "chat_full"
  /** 503: the allowance can't be checked right now. */
  | "allowance_unavailable"
  /** 429: the assistant's month, its day or the site's day is spent. */
  | "allowance_used_up"
  /** 502: the model call failed; nothing was shown. */
  | "model_failed";

export interface SiteAssistantErrorWire {
  error: SiteAssistantErrorCode;
  /** A sentence fit to show, with somewhere to go. */
  message: string;
  /** Seconds until a `rate_limited` refusal lifts (also the Retry-After header). */
  retryAfter?: number;
}
// WIRE:END

/**
 * One turn as the public thread keeps it: the wire's message plus what the
 * answer came with. An assistant turn's `sig` goes back to the server with
 * the next question; `answersLeft` is what the chat still took after it.
 */
export interface SiteAssistantTurn {
  role: "user" | "assistant";
  text: string;
  sig?: string;
  links?: SiteAssistantLinkWire[];
  card?: SiteAssistantCardWire | null;
  followUps?: string[];
  answersLeft?: number;
}
