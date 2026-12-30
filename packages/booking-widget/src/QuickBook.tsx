import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { BookingClient, type Result } from "./client.js";
import { Confirmation } from "./Confirmation.js";
import { DetailsFields } from "./DetailsFields.js";
import { useHold, useNow } from "./hooks.js";
import { defaultRealBookingLabel, describeWhen, HoldCountdown, Notice } from "./parts.js";
import {
  alreadyBookedMessage,
  buildBookRequest,
  EMPTY_FORM,
  firstInvalidField,
  friendlyError,
  isSlotGone,
  issuesToFieldErrors,
  normalizeCallingCode,
  normalizePhone,
  orderedMedia,
  validateBookForm,
  type BookField,
  type BookFormValues,
  type BookingError,
  type EmailFacts,
  type FieldErrors,
} from "./requests.js";
import { injectStyles } from "./styles.js";
import {
  browserTimeZone,
  formatDuration,
  formatTime,
  resolveInitialZone,
  sameInstant,
  slotWindow,
  spreadOverDays,
  zoneAbbreviation,
  zoneDisplayName,
} from "./time.js";
import type { BookingConfig, BookResponse, Medium, Slot } from "./types.js";

/**
 * <QuickBook> — a few open times and a short form, for a narrow column of
 * someone else's UI (a chat's answer, say), booking in place.
 *
 *   times  the times it was given, as buttons, in the visitor's zone (named)
 *   form   the picked time, held for ten minutes with a countdown; name,
 *          email, how to meet (when there is a choice), the phone only for
 *          a phone call, notes
 *   done   the booking server's own confirmation
 *
 * It talks to the same booking routes as <BookingWidget>, with the same
 * hold, honeypot and cross-site check, so it adds no new way in: nothing it
 * sends goes anywhere else, and no URL it builds carries anything a person
 * typed. The one link it adds values to, the booking page's, carries only
 * the picked start and its type (`?start=…&type=…`), which <BookingWidget>
 * reads to open on that time of that type.
 *
 * WHEN IT CAN'T BOOK HERE, IT SAYS SO AND HANDS OVER THE BOOKING PAGE. A
 * time taken meanwhile (`slot_taken`) brings fresh times from the slots
 * route, spread over days the way they were proposed, and the form keeps
 * what was typed. A hold that can't be taken for any other reason (too many
 * tries, closed, the service down, offline) goes straight to the booking
 * page's link: booking requires a hold, so carrying on without one would
 * only end in "time expired". A hold that lapsed and was cleared is taken
 * again once, at Confirm. The same form arriving twice (`already_booked`)
 * says the first one worked.
 *
 * ONE HOLD AT A TIME, ACROSS CARDS. `readOnly` (an older card, say) shows
 * the times as plain text and gives back any hold; `booked` (a booking made
 * elsewhere on the page) replaces the times with "You're booked for … ·
 * manage or move it". Leaving the page or unmounting releases the hold.
 *
 * WHAT A SCREEN READER HEARS is one status line per event (held, taken,
 * booked, an error, the last two minutes of a hold), through `onStatus` when
 * the host has a live region of its own, else this card's. Focus moves only
 * after the visitor acts: to the held time, back to the times, or to the
 * confirmation. Inputs are 16px (no zoom on focus in iOS Safari), and the
 * layout follows the card's own width (container queries), not the window's.
 */

/** A booking as QuickBook reports it (`onBooked`) and takes it back (`booked`). */
export interface QuickBookBooking {
  /** When the call starts, an ISO instant. */
  start: string;
  /** The private page to move or cancel it; "" when this page never saw it (after `already_booked`, the confirmation email has it). */
  manageUrl: string;
  /** A sandbox booking: nothing real was booked. */
  sandbox: boolean;
  /** The booking server's whole answer, when this card made the booking; absent after `already_booked`. */
  result?: BookResponse;
}

/** Every word QuickBook says that isn't the booking server's own, each overridable. */
export interface QuickBookCopy {
  /** Under the times: the zone they're shown in. */
  zone: (zoneName: string) => string;
  /** No times to offer. */
  none: string;
  /** Said when a time is held. */
  held: (when: string) => string;
  changeTime: string;
  confirm: string;
  confirmSandbox: string;
  booking: string;
  /** Under the form: where the details go. */
  privacy: string;
  /** The booking page, for more times. */
  more: string;
  /** The booking page, for this time, when it can't be booked here. */
  finish: string;
  taken: string;
  takenNone: string;
  expired: string;
  /** Said when the booking is made. */
  booked: (when: string) => string;
  /** A booking made elsewhere on the page, in place of the times. */
  bookedLine: (when: string) => string;
  manage: string;
  manageByEmail: string;
  /** The type isn't in the booking server's list any more. */
  notOffered: string;
  twoMinutes: string;
  oneMinute: string;
  holdOut: string;
}

export const DEFAULT_QUICKBOOK_COPY: QuickBookCopy = {
  zone: (zoneName) => `Times in ${zoneName}`,
  none: "No open times just now.",
  held: (when) => `${when} is held for you for 10 minutes. Add your name and email, then confirm.`,
  changeTime: "Pick another time",
  confirm: "Confirm call",
  confirmSandbox: "Confirm call (sandbox)",
  booking: "Booking…",
  privacy: "Your name and email go to the booking system with this call, not to the chat.",
  more: "More times on the booking page",
  finish: "Finish on the booking page",
  taken: "That time was just taken. Here are fresh times.",
  takenNone: "That time was just taken, and nothing else is open in the next few weeks.",
  expired: "Your hold ran out, so this time isn't reserved any more. You can still confirm it while it's free.",
  booked: (when) => `You're booked for ${when}.`,
  bookedLine: (when) => `You're booked for ${when}`,
  manage: "manage or move it",
  manageByEmail: "your confirmation email has the link to manage or move it",
  notOffered: "This kind of call can't be booked here any more.",
  twoMinutes: "2 minutes left on your hold.",
  oneMinute: "Less than a minute left on your hold.",
  holdOut: "Your hold on this time has run out.",
};

export interface QuickBookProps {
  /** The mounted booking handlers' base URL, e.g. "/api/booking". Never taken from a server's answer. */
  baseUrl: string;
  /** The booking type the times are for. */
  typeKey: string;
  /** The times to offer, as ISO instants (a few, on different days). */
  times: readonly Slot[];
  /** The booking page: "More times", and (with `?start=` and `&type=`) where to finish when this card can't. Same-site path or http(s) URL. */
  fallbackHref: string;
  /** Formatting locale for dates and times. Default "en-US" (the copy is English). */
  locale?: string;
  /** Pin a theme; "auto" (default) follows prefers-color-scheme. Pass "light" inside a light-only frame. */
  theme?: "auto" | "light" | "dark";
  /** Attribution on the booking. Default "assistant". */
  source?: string;
  /** Show the times as text and give back any hold (an older card). */
  readOnly?: boolean;
  /** A booking already made on this page: shown in place of the times. */
  booked?: { readonly start: string; readonly manageUrl?: string | null } | null;
  /** Called once when this card books (and after `already_booked`, with no manage link). */
  onBooked?: (booking: QuickBookBooking) => void;
  /** Where status lines go when the host has a live region of its own (one outside a busy log). Default: this card's. */
  onStatus?: (message: string) => void;
  copy?: Partial<QuickBookCopy>;
  /** How many fresh times to offer after a time is taken. Default 3. */
  count?: number;
  /** IANA zone to show times in. Default: the visitor's browser zone. */
  defaultTimezone?: string;
  /** See BookingWidget's. Default: the server's config. */
  defaultCallingCode?: string;
  /** For keyed cross-origin embeds; sent as `x-kit-key`. */
  clientKey?: string;
  className?: string;
  style?: CSSProperties;
}

type Phase = "times" | "form" | "done" | "already";

type ConfigState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; config: BookingConfig }
  | { status: "error"; error: BookingError };

type FocusTarget = "times" | "form" | "done";

/** A link this card may draw: a same-site path, or http(s). Anything else draws no link. */
export function safeHref(href: string | null | undefined): string | null {
  if (typeof href !== "string") return null;
  const value = href.trim();
  if (!value || /[\s\u0000-\u001f]/.test(value)) return null;
  if (value.startsWith("/")) return value.startsWith("//") || value.startsWith("/\\") ? null : value;
  return /^https?:\/\//i.test(value) ? value : null;
}

/**
 * `href` with the picked start as `?start=` and, given, its booking type as
 * `&type=` (the only values any link here carries), before any #fragment.
 * <BookingWidget> opens on that time of that type (without the type, it
 * checks the time against the page's preselected or first type).
 */
export function withStart(href: string, start: string, typeKey?: string): string {
  const hashAt = href.indexOf("#");
  const base = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : href.slice(hashAt);
  const type = typeKey ? `&type=${encodeURIComponent(typeKey)}` : "";
  return `${base}${base.includes("?") ? "&" : "?"}start=${encodeURIComponent(start)}${type}${hash}`;
}

/** "Tue, Mar 2 · 9:00 AM" for each time, with the zone's short name where two would read the same (a fall-back night). */
export function quickTimeLabels(slots: readonly Slot[], zone: string, locale: string): Map<string, string> {
  const plain = slots.map((slot) => {
    const date = new Date(slot.start);
    const day = new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "short", month: "short", day: "numeric" }).format(date);
    return [slot.start, `${day} · ${formatTime(date, zone, locale)}`] as const;
  });
  const counts = new Map<string, number>();
  for (const [, label] of plain) counts.set(label, (counts.get(label) ?? 0) + 1);
  return new Map(
    plain.map(([start, label]) => {
      if ((counts.get(label) ?? 0) < 2) return [start, label];
      const abbreviation = zoneAbbreviation(zone, new Date(start), locale);
      return [start, abbreviation ? `${label} ${abbreviation}` : label];
    }),
  );
}

export function QuickBook(props: QuickBookProps) {
  const copy = useMemo<QuickBookCopy>(() => ({ ...DEFAULT_QUICKBOOK_COPY, ...props.copy }), [props.copy]);
  const locale = props.locale ?? "en-US";
  const client = useMemo(
    () => new BookingClient({ baseUrl: props.baseUrl, clientKey: props.clientKey }),
    [props.baseUrl, props.clientKey],
  );
  const readOnly = props.readOnly === true;
  const booked = props.booked ?? null;
  const fallbackHref = safeHref(props.fallbackHref);
  const count = props.count ?? 3;

  const [configState, setConfigState] = useState<ConfigState>({ status: "idle" });
  const [offered, setOffered] = useState<Slot[]>(() => props.times.map(({ start, end }) => ({ start, end })));
  const [phase, setPhase] = useState<Phase>("times");
  const [picked, setPicked] = useState<Slot | null>(null);
  const [notice, setNotice] = useState<{ tone: "warn" | "error"; text: string; finishStart: string | null } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [form, setForm] = useState<BookFormValues>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<BookResponse | null>(null);
  const [already, setAlready] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; n: number }>({ text: "", n: 0 });
  const [browserZone] = useState(() => browserTimeZone());
  const honeypotRef = useRef<HTMLInputElement | null>(null);
  const timesRef = useRef<HTMLParagraphElement | null>(null);
  const formHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const doneHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const [focus, setFocus] = useState<{ target: FocusTarget; n: number } | null>(null);
  const ids = useId();
  const submittingRef = useRef(false);
  const readOnlyRef = useRef(readOnly || booked !== null);
  readOnlyRef.current = readOnly || booked !== null;
  const onStatusRef = useRef(props.onStatus);
  onStatusRef.current = props.onStatus;
  const onBookedRef = useRef(props.onBooked);
  onBookedRef.current = props.onBooked;

  const say = useCallback((text: string) => {
    if (onStatusRef.current) onStatusRef.current(text);
    else setStatus((current) => ({ text, n: current.n + 1 }));
  }, []);
  const focusTo = (target: FocusTarget) => setFocus((current) => ({ target, n: (current?.n ?? 0) + 1 }));

  useEffect(() => {
    injectStyles();
  }, []);

  // The config (the type's media, the host's zone, what the server says
  // about email), asked once, and only by a card that can book.
  const interactive = !readOnly && booked === null;
  const configAsked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!interactive || configAsked.current) return;
    configAsked.current = true;
    setConfigState({ status: "loading" });
    void client.config().then((res) => {
      if (!alive.current) return;
      setConfigState(res.ok ? { status: "ready", config: res.data } : { status: "error", error: res.error });
    });
  }, [client, interactive]);

  const config = configState.status === "ready" ? configState.config : null;
  const type = config?.types.find((candidate) => candidate.key === props.typeKey) ?? null;
  const media = type ? orderedMedia(type.media) : [];
  const medium: Medium | null = form.medium && media.includes(form.medium) ? form.medium : (media[0] ?? null);
  const sandbox = config?.sandbox === true;
  const host = config?.hostDisplayName ?? "";
  const callingCode = normalizeCallingCode(props.defaultCallingCode) ?? config?.defaultCallingCode ?? null;
  const zone = resolveInitialZone(props.defaultTimezone, browserZone, config?.hostTimezone);
  const emails = useMemo<EmailFacts | null>(
    () => (config ? { emailsEnabled: config.emailsEnabled, contactEmail: config.contactEmail } : null),
    [config],
  );

  /** The time went away: say so, offer fresh times spread over days, keep the form. */
  const timeGoneRef = useRef<(goneStart: string) => Promise<void>>(async () => {});
  const pickedRef = useRef<Slot | null>(null);
  pickedRef.current = picked;
  // A page restored from the back-forward cache re-holds the time it let go
  // of on the way out; when that time has gone meanwhile, it's "taken".
  const hold = useHold(
    client,
    useCallback(() => {
      void timeGoneRef.current(pickedRef.current?.start ?? "");
    }, []),
  );

  const timeGone = async (goneStart: string) => {
    hold.release();
    setPicked(null);
    setPhase("times");
    setSubmitError(null);
    setNotice({ tone: "warn", text: copy.taken, finishStart: null });
    focusTo("times");
    setRefreshing(true);
    let fresh: Slot[] | null = null;
    if (type) {
      const range = slotWindow(Date.now(), 0);
      const res = await client.slots({ type: type.key, from: range.from, to: range.to });
      if (res.ok) {
        const open = res.data.slots.filter((slot) => !sameInstant(slot.start, goneStart));
        fresh = spreadOverDays(open, { zone: config?.hostTimezone ?? zone, count });
      }
    }
    if (!alive.current) return;
    setRefreshing(false);
    const next = fresh ?? offered.filter((slot) => !sameInstant(slot.start, goneStart));
    setOffered(next);
    const text = next.length === 0 ? copy.takenNone : copy.taken;
    setNotice({ tone: "warn", text, finishStart: null });
    say(text);
  };
  timeGoneRef.current = timeGone;

  // Read-only now (a newer card), or booked elsewhere: give the hold back.
  // A booking in flight decides for itself when it lands.
  const inactive = readOnly || booked !== null;
  useEffect(() => {
    if (!inactive || submittingRef.current) return;
    if (phase === "done" || phase === "already") return;
    hold.release();
    setPicked(null);
    setPhase("times");
    setNotice(null);
    setSubmitError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inactive]);

  // Focus follows the visitor's own acts, never a prop change.
  useEffect(() => {
    if (!focus) return;
    const element = focus.target === "times" ? timesRef.current : focus.target === "form" ? formHeadingRef.current : doneHeadingRef.current;
    element?.focus();
  }, [focus]);

  const heldHere = hold.hold && picked && sameInstant(hold.hold.start, picked.start) ? hold.hold : null;
  const now = useNow(phase === "form" && heldHere !== null);
  const remaining = heldHere ? heldHere.deadline - now : null;
  const expired = remaining !== null && remaining <= 0;
  // The countdown is quiet except near its end.
  const stage = remaining === null ? null : remaining <= 0 ? "out" : remaining <= 60_000 ? "one" : remaining <= 120_000 ? "two" : "held";
  const stageSaid = useRef<string | null>(null);
  useEffect(() => {
    if (stage === stageSaid.current) return;
    stageSaid.current = stage;
    if (stage === "two") say(copy.twoMinutes);
    else if (stage === "one") say(copy.oneMinute);
    else if (stage === "out") say(copy.holdOut);
  }, [stage, say, copy]);

  const update = <K extends keyof BookFormValues>(field: K, value: BookFormValues[K]) => {
    setForm((current) => ({ ...current, [field]: value }) as BookFormValues);
    if (fieldErrors[field as BookField]) {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[field as BookField];
        return next;
      });
    }
  };

  const pick = async (slot: Slot) => {
    if (!interactive || !type || submitting) return;
    setNotice(null);
    setSubmitError(null);
    if (heldHere && sameInstant(heldHere.start, slot.start)) {
      setPhase("form");
      focusTo("form");
      return;
    }
    setPicked({ start: slot.start, end: slot.end });
    const res = await hold.take(type.key, slot.start);
    if (res === null || !alive.current) return; // a later pick superseded this one
    if (res.ok) {
      const held = { start: res.data.start, end: res.data.end };
      setPicked(held);
      setPhase("form");
      focusTo("form");
      say(copy.held(describeWhen(held.start, zone, locale)));
      return;
    }
    const error = res.error;
    if (isSlotGone(error) || error.code === "invalid") {
      await timeGone(slot.start);
      return;
    }
    // No hold, no booking (the server requires one): straight to the booking page.
    setPicked(null);
    const text = friendlyError(error, "hold", emails);
    setNotice({ tone: "error", text, finishStart: slot.start });
    say(text);
  };

  const focusField = (field: BookField | null) => {
    if (!field || typeof document === "undefined") return;
    const id = field === "medium" ? `${ids}-medium-0` : `${ids}-${field}`;
    document.getElementById(id)?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!type || !picked || submittingRef.current) return;
    const values = { ...form, medium };
    const errors = validateBookForm(values, media, { defaultCallingCode: callingCode });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !medium) {
      setSubmitError(null);
      focusField(firstInvalidField(errors));
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    const start = picked.start;
    const send = (holdToken: string | undefined) =>
      client.book(
        buildBookRequest({
          type: type.key,
          start,
          holdToken,
          values,
          medium,
          timezone: zone,
          source: props.source ?? "assistant",
          defaultCallingCode: callingCode,
          website: honeypotRef.current?.value ?? "",
        }),
      );
    let res: Result<BookResponse> = await send(heldHere?.token);
    let gone = false;
    if (!res.ok && res.error.code === "hold_expired") {
      // The hold lapsed and was cleared: hold the same time again, once, and book with it.
      const again = await hold.take(type.key, start);
      if (again === null) gone = true;
      else if (again.ok) res = await send(again.data.holdToken);
      else if (isSlotGone(again.error) || again.error.code === "invalid") gone = true;
      else res = { ok: false, error: again.error };
    }
    submittingRef.current = false;
    if (!alive.current) return;
    setSubmitting(false);
    if (gone) {
      await timeGone(start);
      return;
    }
    if (res.ok) {
      hold.consume();
      setResult(res.data);
      setPhase("done");
      focusTo("done");
      say(copy.booked(describeWhen(res.data.booking.start, zone, locale)));
      onBookedRef.current?.({
        start: res.data.booking.start,
        manageUrl: res.data.manageUrl,
        sandbox: sandbox || res.data.booking.sandbox,
        result: res.data,
      });
      return;
    }
    const error = res.error;
    if (error.code === "already_booked") {
      // The same form went twice and the FIRST one booked (its answer was
      // lost): the hold is that booking now. Say so; nothing to pick again.
      hold.consume();
      const message = alreadyBookedMessage(emails, { sandbox, hostDisplayName: host });
      setAlready(message);
      setPhase("already");
      focusTo("done");
      say(message);
      onBookedRef.current?.({ start, manageUrl: "", sandbox });
      return;
    }
    const timeIssue = error.issues.some((issue) => ["start", "type", "holdToken"].includes(issue.path[0] ?? ""));
    if (isSlotGone(error) || (error.code === "invalid" && timeIssue)) {
      await timeGone(start);
      return;
    }
    if (readOnlyRef.current) hold.release();
    if (error.code === "invalid") {
      const mapped = issuesToFieldErrors(error.issues);
      setFieldErrors(mapped);
      const text = friendlyError(error, "book");
      setSubmitError(text);
      say(text);
      focusField(firstInvalidField(mapped));
      return;
    }
    // Too many tries, closed, the service down, offline: the form stays as
    // typed, and the booking page can finish this time.
    const text = friendlyError(error, "book", emails);
    setSubmitError(text);
    say(text);
  };

  const changeTime = () => {
    setPhase("times");
    setSubmitError(null);
    focusTo("times");
  };

  const rootClass = `aibk-root aibk-quick${props.className ? ` ${props.className}` : ""}`;
  const theme = props.theme && props.theme !== "auto" ? props.theme : undefined;
  const labels = quickTimeLabels(offered, zone, locale);
  const at = offered[0] ? new Date(offered[0].start) : new Date();
  const finishLink = (start: string | null) =>
    fallbackHref ? (
      <a className="aibk-quick-finish" href={start ? withStart(fallbackHref, start, props.typeKey) : fallbackHref} data-aibk-finish="">
        {copy.finish}
      </a>
    ) : null;
  const moreLink = fallbackHref ? (
    <p className="aibk-quick-links">
      <a href={fallbackHref} data-aibk-more="">
        {copy.more}
      </a>
    </p>
  ) : null;

  let body;
  if (result) {
    body = (
      <Confirmation
        result={result}
        zone={zone}
        locale={locale}
        client={client}
        sandbox={sandbox || result.booking.sandbox}
        inviteeEmail={form.email.trim()}
        inviteePhone={
          form.phone.trim() ? (normalizePhone(form.phone, { defaultCallingCode: callingCode }) ?? form.phone.trim()) : undefined
        }
        emails={emails}
        realBookingLabel={defaultRealBookingLabel(host)}
        headingRef={doneHeadingRef}
      />
    );
  } else if (already) {
    body = (
      <div className="aibk-quick-already" data-aibk-already="">
        <h3 className="aibk-h3" ref={doneHeadingRef} tabIndex={-1}>
          {describeWhen(picked?.start ?? "", zone, locale)}
        </h3>
        <Notice tone="ok" announce={false}>
          {already}
        </Notice>
      </div>
    );
  } else if (booked) {
    const manage = safeHref(booked.manageUrl);
    body = (
      <p className="aibk-quick-booked" data-aibk-booked="">
        {copy.bookedLine(describeWhen(booked.start, zone, locale))}
        {" · "}
        {manage ? <a href={manage}>{copy.manage}</a> : <span>{copy.manageByEmail}</span>}
      </p>
    );
  } else if (readOnly) {
    body = (
      <>
        {offered.length > 0 ? (
          <ul className="aibk-quick-list">
            {offered.map((slot) => (
              <li key={slot.start}>
                <time dateTime={slot.start}>{labels.get(slot.start)}</time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="aibk-sub">{copy.none}</p>
        )}
        <p className="aibk-quick-zone">{copy.zone(zoneDisplayName(zone, at, locale))}</p>
        {moreLink}
      </>
    );
  } else {
    const configError = configState.status === "error" ? configState.error : null;
    const ready = config !== null && type !== null;
    body = (
      <>
        {phase === "times" ? (
          <>
            {offered.length > 0 ? (
              <ul className="aibk-quick-times">
                {offered.map((slot) => {
                  const pending = sameInstant(hold.pendingStart, slot.start);
                  return (
                    <li key={slot.start}>
                      <button
                        type="button"
                        className="aibk-time"
                        data-start={slot.start}
                        disabled={!ready || refreshing || submitting}
                        aria-pressed={sameInstant(heldHere?.start, slot.start) || pending}
                        aria-busy={pending || undefined}
                        onClick={() => void pick(slot)}
                      >
                        <time dateTime={slot.start}>{labels.get(slot.start)}</time>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="aibk-sub">{copy.none}</p>
            )}
            <p className="aibk-quick-zone" ref={timesRef} tabIndex={-1}>
              {copy.zone(zoneDisplayName(zone, at, locale))}
            </p>
          </>
        ) : null}
        {notice ? (
          <Notice tone={notice.tone} announce={false}>
            {notice.text} {notice.finishStart ? finishLink(notice.finishStart) : null}
          </Notice>
        ) : null}
        {configError ? (
          <Notice tone="error" announce={false}>
            {friendlyError(configError, "config")} {finishLink(null)}
          </Notice>
        ) : null}
        {config && !type ? (
          <Notice tone="warn" announce={false}>
            {copy.notOffered} {finishLink(null)}
          </Notice>
        ) : null}

        {phase === "form" && picked && type ? (
          <section className="aibk-quick-form" aria-labelledby={`${ids}-held`}>
            <div className="aibk-picked">
              <div className="aibk-picked-main">
                <h3 className="aibk-h3 aibk-picked-when" id={`${ids}-held`} ref={formHeadingRef} tabIndex={-1}>
                  {describeWhen(picked.start, zone, locale)}
                </h3>
                <span className="aibk-picked-meta">
                  {type.name} · {formatDuration(type.durationMinutes)}
                  {sandbox ? " · sandbox time" : ""}
                </span>
                {heldHere && !expired ? <HoldCountdown deadline={heldHere.deadline} now={now} announce={false} /> : null}
              </div>
              <button type="button" className="aibk-btn aibk-btn-secondary" disabled={submitting} onClick={changeTime}>
                {copy.changeTime}
              </button>
            </div>
            {expired ? (
              <Notice tone="warn" announce={false}>
                {copy.expired}
              </Notice>
            ) : null}
            <form className="aibk-form" noValidate onSubmit={(event) => void submit(event)}>
              <DetailsFields
                ids={ids}
                form={form}
                update={update}
                fieldErrors={fieldErrors}
                media={media}
                medium={medium}
                callingCode={callingCode}
                honeypotRef={honeypotRef}
                compact
              />
              <p className="aibk-hint aibk-quick-privacy">{copy.privacy}</p>
              {submitError ? (
                <Notice tone="error" announce={false}>
                  {submitError} {finishLink(picked.start)}
                </Notice>
              ) : null}
              <button
                type="submit"
                className="aibk-btn aibk-btn-primary aibk-btn-block"
                disabled={submitting}
                aria-busy={submitting || undefined}
              >
                {submitting ? copy.booking : sandbox ? copy.confirmSandbox : copy.confirm}
              </button>
            </form>
          </section>
        ) : null}
        {moreLink}
      </>
    );
  }

  return (
    <div
      className={rootClass}
      style={props.style}
      data-theme={theme}
      data-aibk-quick={result || already ? "done" : booked ? "booked" : readOnly ? "read-only" : phase}
    >
      <div className="aibk-quick-body">{body}</div>
      {props.onStatus ? null : (
        <span className="aibk-sr" role="status" aria-live="polite" aria-atomic="true" data-aibk-status="">
          <span key={status.n}>{status.text}</span>
        </span>
      )}
    </div>
  );
}
