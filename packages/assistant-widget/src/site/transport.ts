import { useMemo } from "react";
import { useAssistantThread, type AssistantThread, type ThreadTransport } from "../thread.js";
import {
  PUBLIC_ERROR_COPY,
  createSiteAssistantClient,
  retryable,
  toneOf,
  type SiteAssistantClient,
  type SiteAssistantFailureCode,
  type SiteAssistantTone,
} from "./client.js";
import type { SiteAssistantMessageWire, SiteAssistantTurn } from "./wire.js";

/**
 * THE PUBLIC CHAT AS A THREAD TRANSPORT, stateless: the server holds nothing
 * between turns, so every send carries the whole chat, each answer with the
 * signature it came with, and the answer comes back whole (checked first,
 * never streamed: a streamed sentence can't be taken back). The id the
 * server gives the chat rides along from the first answer on.
 */
export function jsonThreadTransport(client: SiteAssistantClient): ThreadTransport<SiteAssistantTurn> {
  return {
    question: (text) => ({ role: "user", text }),
    async send({ question, history, conversationId, signal }) {
      const messages: SiteAssistantMessageWire[] = [...history, { role: "user" as const, text: question }].map((turn) => ({
        role: turn.role,
        content: turn.text,
        ...(turn.sig !== undefined ? { sig: turn.sig } : {}),
      }));
      const res = await client.ask({ ...(conversationId ? { chatId: conversationId } : {}), messages }, signal);
      if (!res.ok) {
        return {
          kind: "failed",
          failure: { code: res.code, message: res.message, status: res.status, ...(res.retryAfter !== undefined ? { retryAfter: res.retryAfter } : {}) },
        };
      }
      const { chatId, reply, answersLeft } = res.data;
      return {
        kind: "reply",
        conversationId: chatId,
        message: {
          role: "assistant",
          text: reply.text,
          sig: reply.sig,
          links: reply.links,
          card: reply.card,
          ...(reply.followUps && reply.followUps.length > 0 ? { followUps: reply.followUps } : {}),
          answersLeft,
        },
      };
    },
  };
}

export interface UseSiteAssistantOptions {
  /** The route's URL (POST). */
  endpoint?: string;
  /** Instead of `endpoint`: a client of your own (a test's fake, a host's fetch). */
  client?: SiteAssistantClient;
  /** Milliseconds before a send with no answer is reported as `no_response`. Default 30 000; 0 turns it off. */
  watchdogMs?: number;
  /** The sentence for `no_response`. */
  noResponseMessage?: string;
  /** Your own sentences for codes the server sent none for (with `endpoint`; a given `client` has its own). */
  errors?: Partial<Record<SiteAssistantFailureCode, string>>;
}

export interface SiteAssistant extends AssistantThread<SiteAssistantTurn> {
  /** Questions this chat still takes, after the last answer; null before the first. */
  answersLeft: number | null;
  /** The chat has had its answers (or the server said it's full): the one way on is a new chat. */
  ended: boolean;
  /** The last answer's follow-up questions, while the chat is open; [] when it sent none. */
  followUps: string[];
  /** The failure's tone, for the banner. */
  tone: SiteAssistantTone | null;
  /** Retry is worth offering for this failure (and `canRetry` says when). */
  retryable: boolean;
  /** The chat as text, for Copy chat. */
  transcript(labels?: { you?: string; assistant?: string }): string;
}

/**
 * THE PUBLIC THREAD, HEADLESS: `useAssistantThread` on the JSON transport,
 * a failed question withdrawn (the server wants questions and answers taking
 * turns), the 30-second watchdog on, and the public chat's own state read off
 * the thread: answers left, the end of the chat, follow-ups, the tone. A site
 * with its own look (a full-page chat with its own bars and bubbles) renders
 * this however it likes; `SiteAssistantPanel` is one rendering of it.
 */
export function useSiteAssistant(options: UseSiteAssistantOptions): SiteAssistant {
  const { endpoint, client: given, watchdogMs = 30_000, noResponseMessage, errors } = options;
  const client = useMemo(
    () => given ?? createSiteAssistantClient({ endpoint: endpoint ?? "/api/assistant", ...(errors ? { copy: errors } : {}) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the copy is read once; a host passes a stable object or none.
    [given, endpoint],
  );
  const transport = useMemo(() => jsonThreadTransport(client), [client]);
  const thread = useAssistantThread(transport, {
    onFailure: "withdraw",
    ...(watchdogMs > 0 ? { watchdogMs } : {}),
    noResponseMessage: noResponseMessage ?? PUBLIC_ERROR_COPY.no_response,
  });
  const lastAnswer = [...thread.messages].reverse().find((turn) => turn.role === "assistant");
  const answersLeft = lastAnswer?.answersLeft ?? null;
  const ended = answersLeft === 0 || thread.error?.code === "chat_full";
  const followUps = !ended && !thread.busy && lastAnswer === thread.messages[thread.messages.length - 1] ? (lastAnswer?.followUps ?? []) : [];
  const code = thread.error?.code;
  return {
    ...thread,
    answersLeft,
    ended,
    followUps,
    tone: code ? toneOf(code) : null,
    retryable: code ? retryable(code) : false,
    transcript: ({ you = "You", assistant = "Assistant" } = {}) =>
      thread.messages.map((turn) => `${turn.role === "user" ? you : assistant}: ${turn.text}`).join("\n\n"),
  };
}
