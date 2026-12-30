import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { BookingClient } from "./client.js";
import { Confirmation } from "./Confirmation.js";
import { DetailsFields } from "./DetailsFields.js";
import { useHold, useNow, useStepFocus } from "./hooks.js";
import {
  defaultRealBookingLabel,
  defaultSandboxNotice,
  describeWhen,
  HoldCountdown,
  Loading,
  Notice,
  SandboxBanner,
} from "./parts.js";
import { Picker } from "./Picker.js";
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
  sourceFromSearch,
  startFromSearch,
  typeFromSearch,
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
  resolveChoiceZone,
  sameInstant,
  timeZoneChoices,
  type LocalSlot,
  type TimeZoneList,
} from "./time.js";
import type { BookingConfig, BookResponse, Medium, Slot } from "./types.js";

/**
 * <BookingWidget> — the public booking flow, three steps in one card:
 *
 *   pick     type (when there is more than one), day, time — in the viewer's zone
 *   details  the held time with its countdown, then name / email / how we meet
 *   done     the confirmation (or, in sandbox mode, a labelled preview of it)
 *
 * Steps rather than one long page because the widget embeds into a column of
 * someone else's page and must work at 390px; focus moves to each step's
 * heading as it opens, so keyboard and screen-reader users land where the
 * content changed.
 *
 * HOLDS. Picking a time holds it for ten minutes (a countdown shows it);
 * picking another hands the first back in the same request; switching type,
 * leaving the page or unmounting releases it best-effort. A hold that runs out
 * is not fatal — booking re-checks the time and still succeeds while it is
 * free — so the countdown offers "hold it again" rather than ending the flow.
 *
 * When the time goes anyway (`slot_taken` / `hold_expired`), the visitor is
 * told plainly, the times are refetched, and everything typed is kept. When
 * the same form arrives twice (`already_booked` — a double click, or a retry
 * after an answer that was lost), they are told the first one worked and
 * where its confirmation is, instead of being sent back to pick a time.
 */

export interface BookingWidgetProps {
  /** The mounted handlers' base URL, e.g. "/api/booking". */
  baseUrl: string;
  /** For keyed cross-origin embeds; sent as `x-adminigloo-key`. */
  clientKey?: string;
  /** Force sandbox mode. The server's `config.sandbox` turns it on too. */
  sandbox?: boolean;
  /** Override the sandbox banner's copy. */
  sandboxNotice?: string;
  /** Where the sandbox's "book a real call" button goes. */
  realBookingHref?: string;
  /** Default: "Book a real call with {host} →". */
  realBookingLabel?: string;
  /** Override the sandbox confirmation's "What happens on a real booking" list. */
  realBookingSteps?: readonly string[];
  /**
   * The line under "You're booked". Leave unset for the default ("A
   * confirmation is on its way to …"); pass a string when the host app knows
   * better — e.g. it has no email provider yet — or null to drop the line.
   */
  confirmationNote?: string | null;
  /** IANA zone to open in. Default: the viewer's browser zone. */
  defaultTimezone?: string;
  /**
   * Offer only these zones, by these names, instead of every IANA zone:
   * `"us"` (Eastern, Central, Mountain, Arizona, Pacific, Alaska, Hawaii) or
   * any `{ zone, label }[]`. The widget opens in the choice whose clock
   * matches the visitor's (America/Boise reads as Mountain Time), else the
   * host's, else the first. Default: the full list.
   */
  timeZones?: TimeZoneList;
  /** Attribution. Default: `?src=` or the UTM tags on the page URL. */
  source?: string;
  /** Called once a booking is made (sandbox bookings included). */
  onBooked?: (result: BookResponse) => void;
  /** Preselect this booking type. A link's type (`initialType`, `?type=`) the server offers comes first. */
  typeKey?: string;
  /**
   * Open on this booking type when the booking server offers it (its
   * config's list); anything else is ignored. Default: the page URL's
   * `?type=`, read in the browser after load, which a chat card's "finish on
   * the booking page" link carries beside `?start=` (the type that time
   * belongs to). `null` ignores the URL. The visitor's own pick of a type
   * still wins.
   */
  initialType?: string | null;
  /**
   * Open on this start (an ISO instant), held, as if the visitor had picked
   * it, when it is one of the type's open times; when it isn't, the picker
   * says so and offers the rest. Default: the page URL's `?start=`, read in
   * the browser after load, so a page that links here (a chat card's
   * "finish on the booking page") stays a static page with one canonical
   * URL. `null` ignores the URL.
   */
  initialStart?: string | null;
  /** Override the card's heading. */
  title?: string;
  /**
   * Leave the type's description out of the header. For a page that already
   * pitches the call right above the widget, so the same sentence is not
   * read twice before the first time on offer.
   */
  hideDescription?: boolean;
  /** Formatting locale for dates and times. Default "en-US" (the copy is English). */
  locale?: string;
  /** Pin a theme; "auto" (default) follows prefers-color-scheme. */
  theme?: "auto" | "light" | "dark";
  className?: string;
  style?: CSSProperties;
  /**
   * The country calling code ("1") a phone number typed without "+" is read
   * in, e.g. "801 555 0143" → +18015550143. Default: whatever the server's
   * config advertises (its `defaultCallingCode` option); with neither, the
   * "+" and country code are required.
   */
  defaultCallingCode?: string;
}

type Step = "pick" | "details" | "done";

type ConfigState =
  | { status: "loading" }
  | { status: "ready"; config: BookingConfig }
  | { status: "error"; error: BookingError };

export function BookingWidget(props: BookingWidgetProps) {
  const locale = props.locale ?? "en-US";
  const client = useMemo(
    () => new BookingClient({ baseUrl: props.baseUrl, clientKey: props.clientKey }),
    [props.baseUrl, props.clientKey],
  );

  const [configState, setConfigState] = useState<ConfigState>({ status: "loading" });
  const [configReload, setConfigReload] = useState(0);
  const [chosenType, setChosenType] = useState<string | null>(null);
  // The type a link asked for (?type=), read after load like ?start=, so the
  // first paint is the same on the server and in the browser.
  const [linkedType, setLinkedType] = useState<string | null>(null);
  const [zoneChoice, setZoneChoice] = useState<string | null>(null);
  const [browserZone] = useState(() => browserTimeZone());
  const [step, setStep] = useState<Step>("pick");
  const [picked, setPicked] = useState<Slot | null>(null);
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  const [holdNote, setHoldNote] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [form, setForm] = useState<BookFormValues>(EMPTY_FORM);
  // The honeypot (0.2): off screen and out of the tab order, so only a script fills it.
  const honeypotRef = useRef<HTMLInputElement | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<BookResponse | null>(null);
  const headingRef = useStepFocus<HTMLHeadingElement>(step);
  const ids = useId();
  const fieldId = (field: BookField) => `${ids}-${field}`;

  /** The time went away: say so, refetch, keep the form, back to the picker. */
  const timeGone = useCallback((message: string) => {
    setPicked(null);
    setPickNotice(message);
    setHoldNote(null);
    setRefreshSignal((n) => n + 1);
    setStep("pick");
  }, []);

  const hold = useHold(
    client,
    useCallback((error: BookingError) => timeGone(friendlyError(error, "hold")), [timeGone]),
  );

  useEffect(() => {
    injectStyles();
  }, []);

  useEffect(() => {
    let alive = true;
    setConfigState({ status: "loading" });
    void client.config().then((res) => {
      if (!alive) return;
      setConfigState(res.ok ? { status: "ready", config: res.data } : { status: "error", error: res.error });
    });
    return () => {
      alive = false;
    };
  }, [client, configReload]);

  useEffect(() => {
    if (props.initialType !== undefined || typeof window === "undefined") return;
    setLinkedType(typeFromSearch(window.location.search) ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const config = configState.status === "ready" ? configState.config : null;
  const types = config?.types ?? [];
  // A link's type only when the server offers it; otherwise it falls through to the preselected one.
  const wantedType = props.initialType !== undefined ? props.initialType : linkedType;
  const type =
    types.find((t) => t.key === chosenType) ??
    (wantedType ? types.find((t) => t.key === wantedType) : undefined) ??
    types.find((t) => t.key === props.typeKey) ??
    types[0] ??
    null;
  const media = type ? orderedMedia(type.media) : [];
  const medium: Medium | null = form.medium && media.includes(form.medium) ? form.medium : (media[0] ?? null);
  const sandbox = Boolean(props.sandbox || config?.sandbox);
  const host = config?.hostDisplayName ?? "";
  const callingCode = normalizeCallingCode(props.defaultCallingCode) ?? config?.defaultCallingCode ?? null;
  const timeZones = timeZoneChoices(props.timeZones);
  const zone = zoneChoice ?? resolveChoiceZone([props.defaultTimezone, browserZone, config?.hostTimezone], timeZones);
  const suggestedZones = useMemo(
    () => [browserZone, ...(config?.hostTimezone ? [config.hostTimezone] : [])],
    [browserZone, config?.hostTimezone],
  );
  const realBookingLabel = props.realBookingLabel ?? defaultRealBookingLabel(host);
  const emails = useMemo<EmailFacts | null>(
    () => (config ? { emailsEnabled: config.emailsEnabled, contactEmail: config.contactEmail } : null),
    [config],
  );

  const heldHere = hold.hold && picked && sameInstant(hold.hold.start, picked.start) ? hold.hold : null;
  const now = useNow(step === "details" && heldHere !== null);
  const remaining = heldHere ? heldHere.deadline - now : null;
  const expired = remaining !== null && remaining <= 0;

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

  const chooseType = (key: string) => {
    if (key === type?.key) return;
    hold.release();
    setChosenType(key);
    setPicked(null);
    setPickNotice(null);
    setHoldNote(null);
    setStep("pick");
  };

  const takeHold = async (start: string, end: string) => {
    if (!type) return;
    setPickNotice(null);
    setHoldNote(null);
    setSubmitError(null);
    setPicked({ start, end });
    const res = await hold.take(type.key, start);
    if (res === null) return; // a later pick superseded this one
    if (res.ok) {
      setPicked({ start: res.data.start, end: res.data.end });
      setStep("details");
      return;
    }
    const error = res.error;
    if (isSlotGone(error) || error.code === "invalid") {
      timeGone(friendlyError(error, "hold"));
      return;
    }
    if (error.code === "not_found") {
      // The type itself is gone: reload the config so the picker shows what is offered now.
      setPicked(null);
      setPickNotice(friendlyError(error, "hold"));
      setChosenType(null);
      setConfigReload((n) => n + 1);
      return;
    }
    if (error.code === "unlicensed") {
      setPicked(null);
      setPickNotice(friendlyError(error, "hold"));
      return;
    }
    // Network trouble or a rate limit: go on without a hold. Booking re-checks
    // the time, so the worst case is the same slot_taken recovery as above.
    setHoldNote("We couldn't hold this time for you, but you can still book it — we'll check it's free when you confirm.");
    setStep("details");
  };

  const pickSlot = (slot: LocalSlot) => void takeHold(slot.start, slot.end);

  // The start a link asked for (?start=), tried once the type is known. Only
  // an open slot is accepted: the type's own slot list, asked for that
  // minute, must offer it; then it is held like a pick.
  const startTried = useRef(false);
  const takeHoldRef = useRef(takeHold);
  takeHoldRef.current = takeHold;
  const typeKeyReady = config && type ? type.key : null;
  useEffect(() => {
    if (startTried.current || !typeKeyReady || typeof window === "undefined") return;
    startTried.current = true;
    const wanted = props.initialStart !== undefined ? props.initialStart : startFromSearch(window.location.search);
    const at = wanted ? Date.parse(wanted) : Number.NaN;
    if (!wanted || !Number.isFinite(at)) return;
    let alive = true;
    void client
      .slots({ type: typeKeyReady, from: new Date(at).toISOString(), to: new Date(at + 60_000).toISOString() })
      .then((res) => {
        if (!alive) return;
        const open = res.ok ? res.data.slots.find((slot) => sameInstant(slot.start, wanted)) : undefined;
        if (open) void takeHoldRef.current(open.start, open.end);
        else setPickNotice("That time isn't open any more. Please pick another.");
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeKeyReady, client]);

  const focusField = (field: BookField | null) => {
    if (!field || typeof document === "undefined") return;
    const id = field === "medium" ? `${fieldId("medium")}-0` : fieldId(field);
    document.getElementById(id)?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!type || !picked || submitting) return;
    const values = { ...form, medium };
    const errors = validateBookForm(values, media, { defaultCallingCode: callingCode });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !medium) {
      setSubmitError(null);
      focusField(firstInvalidField(errors));
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    const source =
      props.source ?? (typeof window !== "undefined" ? sourceFromSearch(window.location.search) : undefined);
    const res = await client.book(
      buildBookRequest({
        type: type.key,
        start: picked.start,
        holdToken: heldHere?.token,
        values,
        medium,
        timezone: zone,
        source,
        defaultCallingCode: callingCode,
        website: honeypotRef.current?.value ?? "",
      }),
    );
    setSubmitting(false);
    if (res.ok) {
      hold.consume();
      setResult(res.data);
      setStep("done");
      props.onBooked?.(res.data);
      return;
    }
    const error = res.error;
    if (error.code === "already_booked") {
      // The same form went twice and the FIRST one booked (its answer was
      // lost, or a double click). The hold is now that booking — forget it
      // without releasing — and say where the confirmation is. No refetch,
      // no "pick another time": nothing is wrong with the time.
      hold.consume();
      setSubmitError(alreadyBookedMessage(emails, { sandbox, hostDisplayName: host }));
      return;
    }
    const timeIssue = error.issues.some((issue) => ["start", "type", "holdToken"].includes(issue.path[0] ?? ""));
    if (isSlotGone(error) || (error.code === "invalid" && timeIssue)) {
      hold.release();
      timeGone(friendlyError(error, isSlotGone(error) ? "book" : "hold"));
      return;
    }
    if (error.code === "invalid") {
      const mapped = issuesToFieldErrors(error.issues);
      setFieldErrors(mapped);
      setSubmitError(friendlyError(error, "book"));
      focusField(firstInvalidField(mapped));
      return;
    }
    setSubmitError(friendlyError(error, "book", emails));
  };

  const reset = () => {
    hold.release();
    setResult(null);
    setPicked(null);
    setPickNotice(null);
    setHoldNote(null);
    setSubmitError(null);
    setFieldErrors({});
    setRefreshSignal((n) => n + 1);
    setStep("pick");
  };

  const rootClass = `aibk-root${props.className ? ` ${props.className}` : ""}`;
  const theme = props.theme && props.theme !== "auto" ? props.theme : undefined;

  return (
    <div className={rootClass} style={props.style} data-theme={theme} data-aibk-step={step}>
      {sandbox ? (
        <SandboxBanner
          notice={props.sandboxNotice ?? defaultSandboxNotice(host)}
          realBookingHref={props.realBookingHref}
          realBookingLabel={realBookingLabel}
        />
      ) : null}
      <div className="aibk-body">
        {configState.status === "loading" ? <Loading label="Loading…" /> : null}

        {configState.status === "error" ? (
          <Notice tone="error">
            {friendlyError(configState.error, "config")}{" "}
            {configState.error.code !== "unlicensed" && configState.error.code !== "closed" ? (
              <button type="button" className="aibk-btn aibk-btn-link" onClick={() => setConfigReload((n) => n + 1)}>
                Try again
              </button>
            ) : null}
          </Notice>
        ) : null}

        {config && !type ? (
          <div className="aibk-empty">
            <span className="aibk-empty-title">Nothing to book right now</span>
            <span>Please check back soon.</span>
          </div>
        ) : null}

        {config && type && step === "done" && result ? (
          <Confirmation
            result={result}
            zone={zone}
            timeZones={timeZones}
            locale={locale}
            client={client}
            sandbox={sandbox || result.booking.sandbox}
            inviteeEmail={form.email.trim()}
            // The number as the server stored it, not as typed: a number read
            // in the wrong country is caught by the visitor right here.
            inviteePhone={
              form.phone.trim()
                ? (normalizePhone(form.phone, { defaultCallingCode: callingCode }) ?? form.phone.trim())
                : undefined
            }
            confirmationNote={props.confirmationNote}
            emails={emails}
            realBookingHref={props.realBookingHref}
            realBookingLabel={realBookingLabel}
            realBookingSteps={props.realBookingSteps}
            headingRef={headingRef}
            onReset={sandbox || result.booking.sandbox ? reset : undefined}
          />
        ) : null}

        {config && type && step !== "done" ? (
          <>
            <header className="aibk-head">
              <h2 className="aibk-title">{props.title ?? (types.length > 1 ? `Book time${host ? ` with ${host}` : ""}` : type.name)}</h2>
              <p className="aibk-sub">
                {formatDuration(type.durationMinutes)}
                {types.length > 1 ? ` · ${type.name}` : host ? ` · with ${host}` : ""}
              </p>
              {type.description && types.length === 1 && !props.hideDescription ? (
                <p className="aibk-sub">{type.description}</p>
              ) : null}
            </header>

            {types.length > 1 && step === "pick" ? (
              <div className="aibk-types" role="group" aria-label="What would you like to book?">
                {types.map((candidate) => (
                  <button
                    key={candidate.key}
                    type="button"
                    className="aibk-type"
                    aria-pressed={candidate.key === type.key}
                    onClick={() => chooseType(candidate.key)}
                  >
                    <span className="aibk-type-name">
                      {candidate.name}
                      <span className="aibk-type-len">{formatDuration(candidate.durationMinutes)}</span>
                    </span>
                    {candidate.description ? <span className="aibk-type-desc">{candidate.description}</span> : null}
                  </button>
                ))}
              </div>
            ) : null}

            {step === "pick" ? (
              <Picker
                client={client}
                typeKey={type.key}
                zone={zone}
                onZoneChange={setZoneChoice}
                suggestedZones={suggestedZones}
                timeZones={timeZones}
                locale={locale}
                selectedStart={picked?.start ?? null}
                pendingStart={hold.pendingStart}
                onPick={pickSlot}
                sandbox={sandbox}
                refreshSignal={refreshSignal}
                heading="Choose a time"
                headingRef={headingRef}
                notice={pickNotice ? <Notice tone="warn">{pickNotice}</Notice> : null}
                horizonDays={type.horizonDays}
                hostTimezone={config.hostTimezone}
              />
            ) : null}

            {step === "details" && picked ? (
              <section className="aibk-section" aria-labelledby={`${ids}-details`}>
                <h3 className="aibk-h3" id={`${ids}-details`} ref={headingRef} tabIndex={-1}>
                  Your details
                </h3>
                <div className="aibk-picked">
                  <div className="aibk-picked-main">
                    <span className="aibk-picked-when">{describeWhen(picked.start, zone, locale)}</span>
                    <span className="aibk-picked-meta">
                      {type.name} · {formatDuration(type.durationMinutes)}
                      {sandbox ? " · sandbox time" : ""}
                    </span>
                    {heldHere && !expired ? <HoldCountdown deadline={heldHere.deadline} now={now} /> : null}
                  </div>
                  <button type="button" className="aibk-btn aibk-btn-secondary" onClick={() => setStep("pick")}>
                    Change time
                  </button>
                </div>

                {expired ? (
                  <Notice tone="warn">
                    Your hold ran out, so this time isn't reserved any more — you can still book it if it's free.{" "}
                    <button
                      type="button"
                      className="aibk-btn aibk-btn-link"
                      onClick={() => void takeHold(picked.start, picked.end)}
                    >
                      Hold it again
                    </button>
                  </Notice>
                ) : null}
                {holdNote ? <Notice tone="info">{holdNote}</Notice> : null}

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
                  />

                  {submitError ? <Notice tone="error">{submitError}</Notice> : null}

                  <button
                    type="submit"
                    className="aibk-btn aibk-btn-primary aibk-btn-block"
                    disabled={submitting}
                    aria-busy={submitting || undefined}
                  >
                    {submitting ? "Booking…" : sandbox ? "Confirm booking (sandbox)" : "Confirm booking"}
                  </button>
                </form>
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
