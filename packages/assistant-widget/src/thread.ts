import { useCallback, useEffect, useRef, useState } from "react";

/**
 * THE THREAD, HEADLESS: one conversation's state and the one way to add to
 * it, with no screen of its own. Every chat this package draws (the staff
 * chat, the public panel, both launchers) sits on this hook, and a site with
 * its own look can too: it gets the messages, what is streaming, the failure
 * with its retry-after count, and send / stop / retry / reset.
 *
 * The network is a `ThreadTransport`: a stateful streamed one
 * (./sse-transport.ts, the staff assistant's SSE, where the server holds the
 * conversation) or a stateless JSON one (./site/transport.ts, the public site
 * assistant's wire, where the browser sends the whole signed transcript each
 * turn). The hook knows neither. It asks the transport for the user turn to
 * show, hands it the question with the thread so far, and applies what comes
 * back: a reply, a failure (with any partial text), or a stop.
 *
 * TWO THINGS THE HOOK OWNS, because every chat needs them the same way:
 *
 *   - the WATCHDOG (`watchdogMs`): a send that shows no progress for that
 *     long is stopped and reported as the failure `no_response`, so a dropped
 *     connection never leaves a visitor looking at "Thinking…" for ever. Off
 *     unless asked for;
 *   - the RETRY-AFTER count (`retryIn`): a failure that names the seconds
 *     until it lifts counts them down once a second; `canRetry` turns true
 *     at zero. `retry()` sends the last question again.
 *
 * A question that fails is either KEPT in the thread (the staff chat: a
 * streamed answer may have partial text to show under it) or WITHDRAWN (the
 * public chat: the server wants a clean transcript, questions and answers
 * taking turns, so the question goes back to the box and Retry re-sends it).
 */

export interface ThreadTurn {
  role: "user" | "assistant";
  text: string;
}

export interface ThreadFailure {
  /** The server's code, or the transport's own: `network`, `internal`, and the hook's `no_response`. */
  code: string;
  /** A sentence fit to show. */
  message: string;
  /** Seconds until a refusal lifts (a `rate_limited` answer's Retry-After). */
  retryAfter?: number;
  /** The HTTP status, when there was one. */
  status?: number;
}

/** What a transport reports while a send is under way. Each call also feeds the watchdog. */
export interface ThreadProgress {
  /** The answer so far, whole (not a delta). */
  text(accumulated: string): void;
  /** What the assistant is doing (tool labels), or null for plain thinking. */
  activity(labels: string[] | null): void;
  /** The conversation's id, the moment the server names it. */
  conversation(id: string): void;
}

export interface ThreadSend<M extends ThreadTurn> {
  /** The question, trimmed. */
  question: string;
  /** The thread before this question. */
  history: readonly M[];
  conversationId: string | null;
  /** Aborted by Stop, by the watchdog, by reset and by unmount. */
  signal: AbortSignal;
}

export type ThreadOutcome<M extends ThreadTurn> =
  /** `conversationId`: a string sets it, null clears it, left out keeps it. */
  | { kind: "reply"; message: M; conversationId?: string | null }
  /** `partial`: an answer that broke off, shown under the question (which then stays). */
  | { kind: "failed"; failure: ThreadFailure; partial?: M; conversationId?: string | null }
  | { kind: "stopped"; partial?: M; conversationId?: string | null };

export interface ThreadTransport<M extends ThreadTurn> {
  /** The turn to show for a question the moment it's sent. */
  question(text: string): M;
  /** One send. Throws only for an abort (the signal) or a bug; a server's refusal is a `failed` outcome. */
  send(input: ThreadSend<M>, progress: ThreadProgress): Promise<ThreadOutcome<M>>;
}

export interface UseAssistantThreadOptions {
  /** After a failure with no partial answer: "keep" leaves the question in the thread (default), "withdraw" takes it back out. */
  onFailure?: "keep" | "withdraw";
  /** Milliseconds without progress before a send is stopped and reported as `no_response`. Default: no watchdog. */
  watchdogMs?: number;
  /** The sentence for `no_response`. */
  noResponseMessage?: string;
}

export interface AssistantThread<M extends ThreadTurn> {
  messages: M[];
  conversationId: string | null;
  /** A send is under way. */
  busy: boolean;
  /** The streamed answer so far ("" when nothing has streamed, or the transport doesn't stream). */
  liveText: string;
  /** What the assistant is doing, when the transport says. */
  activity: string[] | null;
  error: ThreadFailure | null;
  /** Seconds until the last failure lifts; null when it named none. Counts down to 0. */
  retryIn: number | null;
  /** The last question sent, for Retry. */
  lastQuestion: string | null;
  /** There's a last question, nothing is under way, and any retry-after has passed. */
  canRetry: boolean;
  /** Send a question. Resolves to the outcome, or null when nothing was sent (empty, or busy). */
  send(text: string): Promise<ThreadOutcome<M> | null>;
  /** Send the last question again. */
  retry(): Promise<ThreadOutcome<M> | null>;
  /** End the answer where it is. */
  stop(): void;
  /** A new conversation: stops any send, clears everything. */
  reset(): void;
  /** Replace the thread (opening an earlier conversation). */
  load(messages: M[], conversationId: string | null): void;
  /** Show a failure the host found itself (an action that didn't go through, say). */
  fail(failure: ThreadFailure): void;
  dismissError(): void;
}

const NO_RESPONSE = "No response yet. Try again.";

export function useAssistantThread<M extends ThreadTurn>(transport: ThreadTransport<M>, options: UseAssistantThreadOptions = {}): AssistantThread<M> {
  const { onFailure = "keep", watchdogMs, noResponseMessage = NO_RESPONSE } = options;
  const [messages, setMessagesState] = useState<M[]>([]);
  const [conversationId, setConversationState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [liveText, setLiveText] = useState("");
  const [activity, setActivity] = useState<string[] | null>(null);
  const [error, setError] = useState<ThreadFailure | null>(null);
  const [retryIn, setRetryIn] = useState<number | null>(null);
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);

  // The latest values, for a send that started a render or two ago.
  const messagesRef = useRef<M[]>([]);
  const conversationRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // Each send and each reset is a generation: a send that finishes after a reset changes nothing.
  const generation = useRef(0);

  const setMessages = useCallback((next: M[]) => {
    messagesRef.current = next;
    setMessagesState(next);
  }, []);
  const setConversation = useCallback((next: string | null) => {
    conversationRef.current = next;
    setConversationState(next);
  }, []);

  // Leaving mid-answer stops it (a streaming server keeps and meters what was said).
  useEffect(() => () => abortRef.current?.abort(), []);

  // The retry-after count, once a second, down to zero.
  useEffect(() => {
    if (retryIn === null || retryIn <= 0) return;
    const timer = setTimeout(() => setRetryIn((n) => (n === null ? null : Math.max(0, n - 1))), 1000);
    return () => clearTimeout(timer);
  }, [retryIn]);

  const send = useCallback(
    async (text: string): Promise<ThreadOutcome<M> | null> => {
      const question = text.trim();
      if (!question || busyRef.current) return null;
      const gen = ++generation.current;
      busyRef.current = true;
      setBusy(true);
      setError(null);
      setRetryIn(null);
      setLiveText("");
      setActivity(null);
      setLastQuestion(question);
      const history = messagesRef.current;
      setMessages([...history, transport.question(question)]);

      const controller = new AbortController();
      abortRef.current = controller;
      let watchdogFired = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const arm = () => {
        if (!watchdogMs) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          watchdogFired = true;
          controller.abort();
        }, watchdogMs);
      };
      arm();
      const progress: ThreadProgress = {
        text: (accumulated) => {
          arm();
          if (gen === generation.current) setLiveText(accumulated);
        },
        activity: (labels) => {
          arm();
          if (gen === generation.current) setActivity(labels);
        },
        conversation: (id) => {
          if (gen === generation.current) setConversation(id);
        },
      };

      let outcome: ThreadOutcome<M>;
      try {
        outcome = await transport.send({ question, history, conversationId: conversationRef.current, signal: controller.signal }, progress);
      } catch (thrown) {
        outcome = controller.signal.aborted
          ? { kind: "stopped" }
          : { kind: "failed", failure: { code: "internal", message: thrown instanceof Error && thrown.message ? thrown.message : "Something went wrong." } };
      }
      if (timer) clearTimeout(timer);
      // Reset (or unmount) happened meanwhile: this send's result is nobody's.
      if (gen !== generation.current) return outcome;
      if (watchdogFired && outcome.kind === "stopped") {
        outcome = { kind: "failed", failure: { code: "no_response", message: noResponseMessage }, ...(outcome.partial ? { partial: outcome.partial } : {}), ...(outcome.conversationId !== undefined ? { conversationId: outcome.conversationId } : {}) };
      }

      if (outcome.conversationId !== undefined) setConversation(outcome.conversationId);
      if (outcome.kind === "reply") {
        setMessages([...messagesRef.current, outcome.message]);
      } else {
        if (outcome.kind === "failed") {
          setError(outcome.failure);
          setRetryIn(outcome.failure.retryAfter !== undefined && outcome.failure.retryAfter > 0 ? Math.ceil(outcome.failure.retryAfter) : null);
        }
        if (outcome.partial) setMessages([...messagesRef.current, outcome.partial]);
        else if (onFailure === "withdraw") setMessages(history);
      }
      abortRef.current = null;
      busyRef.current = false;
      setBusy(false);
      setLiveText("");
      setActivity(null);
      return outcome;
    },
    [transport, watchdogMs, noResponseMessage, onFailure, setMessages, setConversation],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const clearInFlight = useCallback(() => {
    generation.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    setBusy(false);
    setLiveText("");
    setActivity(null);
  }, []);

  const reset = useCallback(() => {
    clearInFlight();
    setMessages([]);
    setConversation(null);
    setError(null);
    setRetryIn(null);
    setLastQuestion(null);
  }, [clearInFlight, setMessages, setConversation]);

  const load = useCallback(
    (next: M[], id: string | null) => {
      clearInFlight();
      setMessages(next);
      setConversation(id);
      setError(null);
      setRetryIn(null);
    },
    [clearInFlight, setMessages, setConversation],
  );

  const fail = useCallback((failure: ThreadFailure) => {
    setError(failure);
    setRetryIn(failure.retryAfter !== undefined && failure.retryAfter > 0 ? Math.ceil(failure.retryAfter) : null);
  }, []);

  const dismissError = useCallback(() => {
    setError(null);
    setRetryIn(null);
  }, []);

  const retry = useCallback(() => (lastQuestion ? send(lastQuestion) : Promise.resolve(null)), [lastQuestion, send]);

  return {
    messages,
    conversationId,
    busy,
    liveText,
    activity,
    error,
    retryIn,
    lastQuestion,
    canRetry: lastQuestion !== null && !busy && (retryIn === null || retryIn <= 0),
    send,
    retry,
    stop,
    reset,
    load,
    fail,
    dismissError,
  };
}
