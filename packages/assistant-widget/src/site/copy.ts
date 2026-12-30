import { PUBLIC_ERROR_COPY, type SiteAssistantFailureCode } from "./client.js";

/**
 * Every word the public panel says, in one place, each overridable by the
 * host (`copy` on the panel and the launcher). American spelling. Nothing
 * here names a model, a vendor or a client.
 */
export interface SiteAssistantCopy {
  title: string;
  /** Under the title: what this is, in a sentence or two. "" hides it. */
  intro: string;
  you: string;
  assistant: string;
  startersLabel: string;
  followUpsLabel: string;
  linksLabel: string;
  /** Read by screen readers after an external link's label. */
  newTab: string;
  inputLabel: string;
  placeholder: string;
  send: string;
  thinking: string;
  copy: string;
  copied: string;
  restart: string;
  retry: string;
  /** The wait before Retry, from the seconds the server named (see `describeWait`). Shown beside the message and said once. */
  retryIn: (seconds: number) => string;
  /** Said once when the wait is over and Retry can be used. */
  retryNow: string;
  answersLeft: (left: number, total: number | null) => string;
  ended: (total: number | null) => string;
  close: string;
  expand: string;
  shrink: string;
  minimize: string;
  callTimesTitle: string;
  callTimesNote: string;
  callTimesNone: string;
  callTimesCta: string;
  /** Under a card that books in place (`renderBooking`), the newest one: what a pick does. */
  callTimesBookingNote: string;
  /** After Start a new chat, the booking made before it, kept: "You're booked for …". */
  bookedKept: (when: string) => string;
  /** The kept booking's link to its manage page. */
  bookedManage: string;
  /** The kept booking when this page never saw its manage link. */
  bookedByEmail: string;
  /** The sentence for each failure code when the server sent none. */
  errors: Record<SiteAssistantFailureCode, string>;
}

/**
 * A wait in a visitor's words: the seconds only under a minute, then "about"
 * so many minutes or hours, and "tomorrow" from a day on (the route's daily
 * cap answers with a Retry-After of up to a day; "86400 seconds" helps no one).
 */
export function describeWait(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `in ${s} ${s === 1 ? "second" : "seconds"}`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.round(s / 3600);
  if (hours < 24) return `in about ${hours} ${hours === 1 ? "hour" : "hours"}`;
  return "tomorrow";
}

export const DEFAULT_SITE_COPY: SiteAssistantCopy = {
  title: "Ask the assistant",
  intro: "An AI assistant that answers from this site's pages. Each answer is checked against them before it's shown.",
  you: "You",
  assistant: "Assistant",
  startersLabel: "Try asking",
  followUpsLabel: "Ask next",
  linksLabel: "Pages this answer points to",
  newTab: "(opens in a new tab)",
  inputLabel: "Your question",
  placeholder: "Ask a question…",
  send: "Send",
  thinking: "Thinking…",
  copy: "Copy chat",
  copied: "Copied",
  restart: "Start a new chat",
  retry: "Retry",
  retryIn: (seconds) => `You can try again ${describeWait(seconds)}.`,
  retryNow: "You can try again now.",
  answersLeft: (left, total) => (total !== null ? `${left} of ${total} answers left in this chat.` : `${left} ${left === 1 ? "answer" : "answers"} left in this chat.`),
  ended: (total) => (total !== null ? `This chat has had its ${total} answers. Start a new chat to keep going.` : "This chat has had its answers. Start a new chat to keep going."),
  close: "Close the chat",
  expand: "Make the chat bigger",
  shrink: "Make the chat smaller",
  minimize: "Minimize the chat",
  callTimesTitle: "Open first-call times",
  callTimesNote: "Shown in your time zone. Pick and confirm one on the booking page.",
  callTimesNone: "No open times just now; the booking page has the latest.",
  callTimesCta: "Book a time",
  callTimesBookingNote: "Shown in your time zone. Pick one and it's held for 10 minutes while you add your name and email. Nothing is booked until you confirm.",
  bookedKept: (when) => `You're booked for ${when}.`,
  bookedManage: "Manage or move it",
  bookedByEmail: "Your confirmation email has the link to manage or move it.",
  errors: PUBLIC_ERROR_COPY,
};

export function siteCopy(partial?: Partial<SiteAssistantCopy>): SiteAssistantCopy {
  if (!partial) return DEFAULT_SITE_COPY;
  return { ...DEFAULT_SITE_COPY, ...partial, errors: { ...DEFAULT_SITE_COPY.errors, ...(partial.errors ?? {}) } };
}
