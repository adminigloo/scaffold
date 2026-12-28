import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ICON_CLOSE, Icon } from "../icons.js";
import { safeLink } from "../markdown.js";
import { injectStyles } from "../styles.js";
import { useHostTheme, useStyles, type ThemeChoice } from "../theme.js";
import type { SiteAssistantClient } from "./client.js";
import { siteCopy, type SiteAssistantCopy } from "./copy.js";
import { useSiteAssistant, type SiteAssistant } from "./transport.js";
import { useVisualViewport } from "./viewport.js";
import type { CallTimesCardWire, SiteAssistantCardWire, SiteAssistantLinkWire, SiteAssistantTurn } from "./wire.js";

/**
 * THE PUBLIC CHAT, IN THE PAGE: a visitor's panel for @adminigloo/site-assistant,
 * drawn inline in a host's own frame (a hero, a page of its own) or inside
 * `SiteAssistantLauncher`'s corner card. It renders `useSiteAssistant`.
 *
 * WHAT IT SHOWS IS WHAT THE SERVER CHECKED. Answers arrive whole, after the
 * server's honesty check, as plain text: no Markdown, no HTML, paragraphs
 * only. The links are the server's list, drawn as chips under the answer,
 * an external one opening in a new tab with a screen-reader note. A card
 * (open call times, say) is the server's too: the host renders it through
 * `renderCard`, or the built-in `CallTimesCard` draws the one kind the wire
 * knows.
 *
 * THE VISITOR IS NOBODY'S USER. Nothing is stored here, nothing is signed
 * into, and no failure speaks of permission: each has a tone (busy, resting,
 * too long, off, trouble), the server's own sentence, the wait when it said
 * how long (in a visitor's words: seconds under a minute, else about so many
 * minutes or hours, or tomorrow), and Retry where sending again can help. A
 * question that failed goes back into the box, after a failed Retry too. A
 * send with no answer for 30 seconds says so and offers Retry.
 *
 * WHAT A SCREEN READER HEARS. The alert is the server's sentence and nothing
 * that changes: the wait sits beside it, outside the alert, and is said once
 * through the polite live region when the failure lands and once more when
 * Retry becomes available, never on each tick. The same region reads each
 * answer, a repeated answer included (each saying is a new node, so the same
 * words twice are read twice). Each message in the log names its speaker,
 * visually hidden.
 *
 * NOTHING TAKES FOCUS ON LOAD: the box is focused only when the visitor acts
 * (a starter, a follow-up, Start a new chat) or the host asks (`autoFocus`,
 * for a dialog the visitor just opened). When the chat has had its answers,
 * focus moves to the one thing left to do. Under prefers-reduced-motion
 * nothing moves.
 *
 * STARTERS are the host's, per page; each hides once asked. They dock just
 * above the question box (default), so a long answer never pushes them out
 * of view on a phone; `startersPlacement: "log"` puts them in the empty log
 * instead. FOLLOW-UPS come from the server with each answer, when it sends
 * any. On a phone the visible viewport is tracked so the box stays above
 * the keyboard.
 */

export interface SiteAssistantPanelProps {
  /** The route's URL (POST), e.g. "/api/assistant". Default "/api/assistant". */
  endpoint?: string;
  /** Instead of `endpoint`: a client of your own. */
  client?: SiteAssistantClient;
  /** This page's starter questions. Each hides once asked. */
  starters?: readonly string[];
  /** Where the starters sit: docked above the question box (default), or in the empty log. */
  startersPlacement?: "dock" | "log";
  /** Shown in the empty log before the first question (a recorded example answer, say). Never sent. */
  empty?: ReactNode;
  /** Answers one chat takes (the route's `answersPerChat`), for the note under the box. Read off the first answer when left out. */
  answersPerChat?: number;
  /** The longest question, in characters (the route's `maxMessageChars`). */
  maxChars?: number;
  /** Draw a card the server sent. Default: `CallTimesCard` for `call_times`, nothing for a kind it doesn't know. */
  renderCard?: (card: SiteAssistantCardWire) => ReactNode;
  copy?: Partial<SiteAssistantCopy>;
  /** "auto" follows the host page (default); "light" / "dark" force it. */
  theme?: ThemeChoice;
  /** Milliseconds before a send with no answer is reported as no response. Default 30 000; 0 turns it off. */
  watchdogMs?: number;
  /** Focus the question box on mount (a dialog the visitor just opened). Default false: nothing moves on load. */
  autoFocus?: boolean;
  /** Shown as a close button in the header (the launcher passes it). */
  onClose?: () => void;
  /** More header buttons (the launcher's expand and minimize). */
  actions?: ReactNode;
  /** The id the title gets, so a dialog can be labelled by it. */
  titleId?: string;
  /** "inline" (default) is a labelled region with its own border; "sheet" is the bare panel for a frame that labels it. */
  frame?: "inline" | "sheet";
  /** A base for the panel's element ids (one per panel on a page). */
  id?: string;
}

const CALL_TIME_PARTS = { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" } as const;

/**
 * One open time as the card shows it, in the visitor's own zone (the server
 * sends instants), with the zone's readable name: a short one where en-US
 * has it ("MST"), the long one where it only has an offset.
 */
export function formatCallTime(start: string, options: { timeZone?: string } = {}): string {
  const date = new Date(start);
  if (Number.isNaN(date.getTime())) return "";
  const zone = options.timeZone ? { timeZone: options.timeZone } : {};
  const short = new Intl.DateTimeFormat("en-US", { ...CALL_TIME_PARTS, ...zone, timeZoneName: "short" });
  const name = short.formatToParts(date).find((part) => part.type === "timeZoneName")?.value ?? "";
  if (!/^(?:GMT|UTC)[+\-−]\d/.test(name)) return short.format(date);
  return new Intl.DateTimeFormat("en-US", { ...CALL_TIME_PARTS, ...zone, timeZoneName: "long" }).format(date);
}

/** The one card the wire knows: real open first-call times, built by the server, with one link to where the visitor books. */
export function CallTimesCard({ card, copy: partial }: { card: CallTimesCardWire; copy?: Partial<SiteAssistantCopy> }) {
  const copy = siteCopy(partial);
  const href = safeLink(card.bookHref);
  return (
    <div className="aia-card-times" data-aia-card="call_times">
      <p className="aia-card-title">{copy.callTimesTitle}</p>
      <p className="aia-card-type">
        {card.typeName}, {card.durationMinutes} minutes
      </p>
      {card.times.length > 0 ? (
        <>
          <ul>
            {card.times.map((time) => (
              <li key={time.start}>
                <time dateTime={time.start}>{formatCallTime(time.start)}</time>
              </li>
            ))}
          </ul>
          <p className="aia-card-note">{copy.callTimesNote}</p>
        </>
      ) : (
        <p className="aia-card-note">{copy.callTimesNone}</p>
      )}
      {href ? (
        <a className="aia-btn aia-btn-primary" href={href}>
          {copy.callTimesCta}
        </a>
      ) : null}
    </div>
  );
}

function LinkChip({ link, copy }: { link: SiteAssistantLinkWire; copy: SiteAssistantCopy }) {
  const href = safeLink(link.href);
  if (!href) return <span className="aia-link-chip">{link.label}</span>;
  if (link.external) {
    return (
      <a className="aia-link-chip" href={href} target="_blank" rel="noopener noreferrer">
        {link.label}
        <span className="aia-sr"> {copy.newTab}</span>
      </a>
    );
  }
  return (
    <a className="aia-link-chip" href={href}>
      {link.label}
    </a>
  );
}

/** Who said it, for a screen reader: the bubbles' sides say it only to the eye. */
function Speaker({ name }: { name: string }) {
  return (
    <span className="aia-sr" data-aia-speaker="">
      {name}:{" "}
    </span>
  );
}

function Answer({ turn, copy, renderCard }: { turn: SiteAssistantTurn; copy: SiteAssistantCopy; renderCard?: (card: SiteAssistantCardWire) => ReactNode }) {
  const paragraphs = turn.text.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const card = turn.card ?? null;
  return (
    <div className="aia-msg aia-assistant" data-aia-message="assistant">
      <Speaker name={copy.assistant} />
      {paragraphs.map((paragraph, i) => (
        <p key={i}>{paragraph}</p>
      ))}
      {turn.links && turn.links.length > 0 ? (
        <nav className="aia-links" aria-label={copy.linksLabel}>
          {turn.links.map((link) => (
            <LinkChip key={`${link.href}|${link.label}`} link={link} copy={copy} />
          ))}
        </nav>
      ) : null}
      {card ? (renderCard ? renderCard(card) : card.kind === "call_times" ? <CallTimesCard card={card} copy={copy} /> : null) : null}
    </div>
  );
}

/**
 * The failure. Only the server's sentence is the alert: the wait beside it
 * changes every second (or minute), and an alert that changes is read again
 * each time, for hours on a daily cap. The wait is announced apart, once.
 */
function Failure({ chat, copy, onRetry }: { chat: SiteAssistant; copy: SiteAssistantCopy; onRetry: () => void }) {
  const { error, tone, retryIn, canRetry, retryable } = chat;
  if (!error) return null;
  return (
    <div className="aia-error" data-tone={tone ?? "trouble"} data-aia-error={error.code}>
      <p role="alert">{error.message}</p>
      {retryIn !== null && retryIn > 0 ? (
        <p className="aia-error-count" data-aia-retry-in="">
          {copy.retryIn(retryIn)}
        </p>
      ) : null}
      {retryable ? (
        <div className="aia-error-actions">
          <button type="button" className="aia-btn" disabled={!canRetry} onClick={onRetry} data-aia-retry="">
            {copy.retry}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function SiteAssistantPanel(props: SiteAssistantPanelProps) {
  const { endpoint, client, startersPlacement = "dock", empty, maxChars, renderCard, watchdogMs, autoFocus = false, onClose, actions, frame = "inline" } = props;
  const copy = useMemo(() => siteCopy(props.copy), [props.copy]);
  useStyles(injectStyles);
  const rootRef = useRef<HTMLDivElement>(null);
  const theme = useHostTheme(rootRef, props.theme ?? "auto");
  const fallbackId = useId();
  const base = props.id ?? fallbackId;
  const headingId = props.titleId ?? `${base}-title`;

  const chat = useSiteAssistant({
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(client ? { client } : {}),
    ...(watchdogMs !== undefined ? { watchdogMs } : {}),
    errors: copy.errors,
    noResponseMessage: copy.errors.no_response,
  });
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  // What the polite live region says. `n` makes each saying a new node, so the same words twice are read twice.
  const [announce, setAnnounce] = useState<{ text: string; n: number }>({ text: "", n: 0 });
  const say = useCallback((text: string) => setAnnounce((a) => ({ text, n: a.n + 1 })), []);
  // The copy, for effects that must not re-run when a host passes a fresh copy object each render.
  const copyRef = useRef(copy);
  copyRef.current = copy;
  // Counts the visitor's asks for the box (a starter, a follow-up, Start a new chat): focused after the render that enables it.
  const [boxWanted, setBoxWanted] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const restartRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  useEffect(() => {
    if (boxWanted > 0) inputRef.current?.focus({ preventScroll: true });
  }, [boxWanted]);

  // The log scrolls inside itself; the page around it never moves. Before
  // the first question it stays at the top, so nothing is scrolled away on
  // a short phone window.
  const { messages, busy, error, ended } = chat;
  useEffect(() => {
    const box = threadRef.current;
    if (!box) return;
    const fresh = messages.length === 0 && !busy && !error && !ended;
    box.scrollTop = fresh ? 0 : box.scrollHeight;
  }, [messages, busy, error, ended]);
  const keepEnd = useCallback(() => {
    const box = threadRef.current;
    if (box && messages.length > 0) box.scrollTop = box.scrollHeight;
  }, [messages.length]);
  useVisualViewport(rootRef, keepEnd);

  // The box is off now: focus goes to the one thing left to do.
  useEffect(() => {
    if (ended) restartRef.current?.focus({ preventScroll: true });
  }, [ended]);

  // Each answer, read once by a screen reader (the alert and the end-of-chat note announce themselves).
  const lastAnswer = messages.length > 0 && messages[messages.length - 1]!.role === "assistant" ? messages[messages.length - 1]! : null;
  useEffect(() => {
    if (lastAnswer) say(`${copyRef.current.assistant}: ${lastAnswer.text}`);
  }, [lastAnswer, say]);
  // The wait, said once when the failure lands (the alert says the sentence; this says how long)...
  useEffect(() => {
    if (error && error.retryAfter !== undefined && error.retryAfter > 0) say(copyRef.current.retryIn(Math.ceil(error.retryAfter)));
  }, [error, say]);
  // ...and once more when it's over and Retry can be used.
  const waitOver = error !== null && chat.retryable && chat.retryIn === 0;
  useEffect(() => {
    if (waitOver) say(copyRef.current.retryNow);
  }, [waitOver, say]);

  // Not answered: the question goes back into the box, and the reason is said beside it.
  const putBack = (outcome: Awaited<ReturnType<typeof chat.send>>, text: string) => {
    if (outcome?.kind === "failed" && outcome.failure.code !== "chat_full") setDraft((d) => d || text);
  };
  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || chat.busy || chat.ended) return;
    setDraft("");
    putBack(await chat.send(text), text);
  };
  // A starter or a follow-up: the button is about to go (asked, or hidden while busy), so focus moves to the box.
  const sendFromButton = (text: string) => {
    setBoxWanted((n) => n + 1);
    void send(text);
  };
  // Retry: the failure block, with its button, goes while the retry is busy, so focus moves to the box too.
  const retry = async () => {
    const question = chat.lastQuestion;
    if (!question) return;
    setBoxWanted((n) => n + 1);
    setDraft((d) => (d === question ? "" : d));
    putBack(await chat.retry(), question);
    setBoxWanted((n) => n + 1);
  };
  const restart = () => {
    chat.reset();
    setDraft("");
    setCopied(false);
    setBoxWanted((n) => n + 1);
  };
  const copyChat = async () => {
    try {
      await navigator.clipboard.writeText(chat.transcript({ you: copy.you, assistant: copy.assistant }));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(draft);
    }
  };

  const asked = new Set(messages.filter((turn) => turn.role === "user").map((turn) => turn.text));
  const starters = (props.starters ?? []).filter((starter) => !asked.has(starter));
  const emptyLog = messages.length === 0 && !busy && !error;
  const startersInLog = startersPlacement === "log" && emptyLog && !empty && starters.length > 0;
  const startersDocked = startersPlacement === "dock" && starters.length > 0 && !ended;
  const firstAnswer = messages.find((turn) => turn.role === "assistant");
  const total = props.answersPerChat ?? (firstAnswer?.answersLeft !== undefined ? firstAnswer.answersLeft + 1 : null);
  const off = error?.code === "off";
  const boxOff = ended || off;
  const leftId = `${base}-left`;
  const showLeft = total !== null && !ended;

  const starterButtons = (className: string) =>
    starters.map((starter) => (
      <button key={starter} type="button" className={className} disabled={busy || boxOff} onClick={() => sendFromButton(starter)}>
        {starter}
      </button>
    ));

  return (
    <div
      ref={rootRef}
      className="aia-root aia-chat aia-public"
      data-theme={theme}
      data-frame={frame}
      role={frame === "inline" ? "region" : undefined}
      aria-label={frame === "inline" ? copy.title : undefined}
    >
      <div className="aia-head">
        <div className="aia-head-title">
          <h2 className="aia-title" id={headingId}>
            {copy.title}
          </h2>
        </div>
        {actions}
        {onClose ? (
          <button type="button" className="aia-btn aia-btn-quiet aia-icon-btn" aria-label={copy.close} onClick={onClose} data-aia-close="">
            <Icon path={ICON_CLOSE} />
          </button>
        ) : null}
      </div>
      {copy.intro ? <p className="aia-intro">{copy.intro}</p> : null}
      <div className="aia-thread" ref={threadRef} aria-busy={busy}>
        {messages.length === 0 && empty ? <div className="aia-example">{empty}</div> : null}
        {startersInLog ? (
          <div className="aia-empty">
            <p>{copy.startersLabel}</p>
            <div className="aia-starters">{starterButtons("aia-starter")}</div>
          </div>
        ) : null}
        {messages.map((turn, i) =>
          turn.role === "user" ? (
            <div key={`u${i}`} className="aia-msg aia-user">
              <Speaker name={copy.you} />
              {turn.text}
            </div>
          ) : (
            <Answer key={`a${i}`} turn={turn} copy={copy} renderCard={renderCard} />
          ),
        )}
        {busy ? (
          <p className="aia-activity">
            <span className="aia-dot" />
            {copy.thinking}
          </p>
        ) : null}
        {error && error.code !== "chat_full" ? <Failure chat={chat} copy={copy} onRetry={() => void retry()} /> : null}
        {chat.followUps.length > 0 ? (
          <div className="aia-followups" role="group" aria-label={copy.followUpsLabel}>
            {chat.followUps.map((question) => (
              <button key={question} type="button" className="aia-starter" onClick={() => sendFromButton(question)}>
                {question}
              </button>
            ))}
          </div>
        ) : null}
        {ended ? (
          <div className="aia-ended" role="status" data-aia-ended="">
            <p>{copy.ended(total)}</p>
            <button ref={restartRef} type="button" className="aia-btn aia-btn-primary" onClick={restart} data-aia-restart="">
              {copy.restart}
            </button>
          </div>
        ) : null}
      </div>
      <div className="aia-sr" aria-live="polite" role="status" data-aia-live="">
        <span key={announce.n}>{announce.text}</span>
      </div>
      {startersDocked ? (
        <div className="aia-dock" role="group" aria-label={copy.startersLabel}>
          {starterButtons("aia-starter")}
        </div>
      ) : null}
      <form
        className="aia-compose"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        <label className="aia-sr" htmlFor={`${base}-q`}>
          {copy.inputLabel}
        </label>
        <textarea
          id={`${base}-q`}
          ref={inputRef}
          className="aia-input"
          rows={1}
          maxLength={maxChars}
          value={draft}
          placeholder={copy.placeholder}
          disabled={boxOff}
          aria-describedby={showLeft ? leftId : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="aia-btn aia-btn-primary" disabled={busy || boxOff || !draft.trim()}>
          {copy.send}
        </button>
      </form>
      {showLeft || messages.length > 0 ? (
        <div className="aia-tools">
          {showLeft ? (
            <p id={leftId} className="aia-left">
              {copy.answersLeft(chat.answersLeft ?? total, total)}
            </p>
          ) : null}
          {messages.length > 0 ? (
            <div className="aia-tool-buttons">
              <button type="button" className="aia-btn aia-btn-quiet" onClick={() => void copyChat()}>
                {copied ? copy.copied : copy.copy}
              </button>
              {ended ? null : (
                <button type="button" className="aia-btn aia-btn-quiet" onClick={restart}>
                  {copy.restart}
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
