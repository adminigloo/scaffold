import { useEffect, useId, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from "react";

/**
 * `<ReviewForm>` — the visitor-facing review submission block (reviews 0.2).
 * In its OWN file, not `./ui.tsx`: that module's `HomeReviewQuotes` and
 * `InlineReviewQuote` are plain server components ("no hooks, no fetch
 * inside them" — see its own module comment), and mixing an interactive,
 * `"use client"` component into the same bundle would mark THOSE client too
 * (tsup strips in-file directives while bundling; the banner that restores
 * one applies to the whole output file — see `tsup.config.ts`, the exact
 * pattern `@adminigloo/digest`'s and `@adminigloo/analytics`' own configs use).
 *
 * POSTS DIRECTLY TO THE HTTP HANDLER (`createReviewsPublicHandlers`,
 * `@adminigloo/reviews/server`) — `${baseUrl}/v1/submit` — same-origin, no
 * Server Action to write: mount the handler, drop the form on the page,
 * done. (Unlike `@adminigloo/signups`' `<SignupForm>`, which has no HTTP
 * handler of its own and so takes a bound Server Action instead — this
 * package's public side IS one, per the task that added it.)
 *
 * ACCESSIBILITY:
 *   - The rating is an ORDINARY grouped set of radio inputs (`name="rating"`)
 *     inside a `<fieldset>`/`<legend>` — the native accessible-radio-group
 *     pattern, no extra ARIA required. Each star's hit target is a `<label>`
 *     at least 44px square; the glyph is `aria-hidden`, the label's own text
 *     ("1 star" … "5 stars") is screen-reader only.
 *   - The honeypot (`website`) is visually hidden AND out of the tab order
 *     (`tabIndex={-1}`, `aria-hidden`) — the same convention
 *     `@adminigloo/signups`' and `@adminigloo/booking`'s forms use.
 *   - One polite live region carries both a field error and the success
 *     confirmation; focus follows: to the rating group, the review, or the
 *     name field on a bad one of THOSE, to the confirmation on success — and
 *     nowhere extra for a server-side refusal (rate limit, a store failure),
 *     which the live region alone announces. Never a browser
 *     `alert()`/`confirm()`.
 *   - Every interactive control is at least 44px tall (`--airf-control-h`).
 */

export interface ReviewFormCopy {
  readonly heading: string;
  readonly body?: ReactNode;
  /** Shown, focused, once the review is sent. No built-in default: write your own honest words (what happens next — e.g. "it's in for review"). */
  readonly confirmation: string;
  readonly ratingLabel?: string;
  readonly titleLabel?: string;
  readonly bodyLabel?: string;
  readonly nameLabel?: string;
  readonly buttonLabel?: string;
  readonly sendingLabel?: string;
  readonly privacyNote?: ReactNode;
  /** Shown when no star is chosen. */
  readonly ratingRequiredMessage?: string;
  /** Shown when the review is left empty. */
  readonly bodyRequiredMessage?: string;
  /** Shown when the name is left empty. */
  readonly nameRequiredMessage?: string;
}

/** Matches `./public-handlers.js`'s `ReviewSubmitResult`, repeated here so `./review-form` never imports server/drizzle code. */
export type ReviewFormResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly error: string; readonly retryAfterSeconds?: number };

export interface ReviewFormProps {
  /** Where `createReviewsPublicHandlers` is mounted, e.g. "/api/reviews" — the form `POST`s to `${baseUrl}/v1/submit`. */
  readonly baseUrl: string;
  /** An order to link, kept ONLY if the host's `verifyOrder` recognizes it (see `./public-handlers.ts`'s own comment). Omit when there is none. */
  readonly orderId?: string | null;
  /** Ask for a short title too. Default false — most reviews need only a rating and a few words. */
  readonly withTitle?: boolean;
  readonly copy: ReviewFormCopy;
  readonly headingLevel?: "h2" | "h3";
  readonly className?: string;
}

type ReviewField = "rating" | "body" | "reviewerName";

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "done" }
  | { readonly kind: "error"; readonly message: string; readonly field: ReviewField | null };

const STAR_VALUES = [1, 2, 3, 4, 5] as const;

export function ReviewForm(props: ReviewFormProps): ReactElement {
  const copy = props.copy;
  const Heading = props.headingLevel ?? "h2";
  const id = useId();
  const headingId = `${id}-heading`;
  const ratingName = `${id}-rating`;
  const ratingErrorId = `${id}-rating-error`;
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const bodyErrorId = `${id}-body-error`;
  const nameId = `${id}-name`;
  const nameErrorId = `${id}-name-error`;

  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [reviewerName, setReviewerName] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });

  const firstStarRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const honeypotRef = useRef<HTMLInputElement | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    injectReviewFormStyles();
  }, []);

  useEffect(() => {
    if (phase.kind === "done") {
      statusRef.current?.focus();
      return;
    }
    if (phase.kind !== "error" || phase.field === null) return;
    if (phase.field === "rating") firstStarRef.current?.focus();
    else if (phase.field === "body") bodyRef.current?.focus();
    else if (phase.field === "reviewerName") nameRef.current?.focus();
  }, [phase]);

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (phase.kind === "sending") return;
    const trimmedBody = body.trim();
    const trimmedName = reviewerName.trim();
    if (rating < 1 || rating > 5) {
      setPhase({ kind: "error", message: copy.ratingRequiredMessage ?? "Choose a rating from 1 to 5 stars.", field: "rating" });
      return;
    }
    if (trimmedBody === "") {
      setPhase({ kind: "error", message: copy.bodyRequiredMessage ?? "Write a few words about your experience.", field: "body" });
      return;
    }
    if (trimmedName === "") {
      setPhase({ kind: "error", message: copy.nameRequiredMessage ?? "Enter your name.", field: "reviewerName" });
      return;
    }
    setPhase({ kind: "sending" });
    const trimmedTitle = title.trim();
    void fetch(`${props.baseUrl.replace(/\/+$/, "")}/v1/submit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        rating,
        ...(props.withTitle && trimmedTitle ? { title: trimmedTitle } : {}),
        body: trimmedBody,
        reviewerName: trimmedName,
        ...(props.orderId ? { orderId: props.orderId } : {}),
        website: honeypotRef.current?.value ?? "",
      }),
    })
      .then(async (response) => {
        let result: ReviewFormResult;
        try {
          result = (await response.json()) as ReviewFormResult;
        } catch {
          throw new Error("unreadable response");
        }
        if (result.ok) {
          setPhase({ kind: "done" });
          return;
        }
        setPhase({ kind: "error", message: result.error, field: null });
      })
      .catch(() => {
        setPhase({ kind: "error", message: "We couldn't send that review just now. Please try again in a moment.", field: null });
      });
  }

  const ratingError = phase.kind === "error" && phase.field === "rating" ? phase.message : null;
  const bodyError = phase.kind === "error" && phase.field === "body" ? phase.message : null;
  const nameError = phase.kind === "error" && phase.field === "reviewerName" ? phase.message : null;
  const bannerError = phase.kind === "error" && phase.field === null ? phase.message : null;
  const sending = phase.kind === "sending";

  return (
    <section className={`airf-root ${props.className ?? ""}`} aria-labelledby={headingId}>
      <Heading id={headingId} className="airf-heading">
        {copy.heading}
      </Heading>
      {copy.body ? <div className="airf-body">{copy.body}</div> : null}

      {phase.kind === "done" ? null : (
        <form noValidate onSubmit={submit} className="airf-form">
          <fieldset className="airf-fieldset" disabled={sending}>
            <legend className="airf-legend">{copy.ratingLabel ?? "Rating"}</legend>
            <div className="airf-stars" aria-describedby={ratingError ? ratingErrorId : undefined}>
              {STAR_VALUES.map((value) => (
                <label key={value} className="airf-star-label">
                  <input
                    ref={value === 1 ? firstStarRef : undefined}
                    type="radio"
                    name={ratingName}
                    value={value}
                    checked={rating === value}
                    onChange={() => {
                      setRating(value);
                      if (phase.kind === "error" && phase.field === "rating") setPhase({ kind: "idle" });
                    }}
                    className="airf-star-input"
                  />
                  <span aria-hidden="true" className="airf-star-glyph">
                    {value <= rating ? "★" : "☆"}
                  </span>
                  <span className="airf-sr">{`${value} star${value === 1 ? "" : "s"}`}</span>
                </label>
              ))}
            </div>
            {ratingError ? (
              <p id={ratingErrorId} className="airf-field-error">
                {ratingError}
              </p>
            ) : null}
          </fieldset>

          {props.withTitle ? (
            <div className="airf-field">
              <label htmlFor={titleId} className="airf-label">
                {copy.titleLabel ?? "Title (optional)"}
              </label>
              <input
                id={titleId}
                name="title"
                type="text"
                value={title}
                disabled={sending}
                onChange={(event) => setTitle(event.target.value)}
                className="airf-input"
              />
            </div>
          ) : null}

          <div className="airf-field">
            <label htmlFor={bodyId} className="airf-label">
              {copy.bodyLabel ?? "Your review"}
            </label>
            <textarea
              ref={bodyRef}
              id={bodyId}
              name="body"
              rows={4}
              value={body}
              disabled={sending}
              onChange={(event) => {
                setBody(event.target.value);
                if (phase.kind === "error" && phase.field === "body") setPhase({ kind: "idle" });
              }}
              aria-invalid={bodyError ? true : undefined}
              aria-describedby={bodyError ? bodyErrorId : undefined}
              className="airf-textarea"
            />
            {bodyError ? (
              <p id={bodyErrorId} className="airf-field-error">
                {bodyError}
              </p>
            ) : null}
          </div>

          <div className="airf-field">
            <label htmlFor={nameId} className="airf-label">
              {copy.nameLabel ?? "Your name"}
            </label>
            <input
              ref={nameRef}
              id={nameId}
              name="reviewerName"
              type="text"
              autoComplete="name"
              value={reviewerName}
              disabled={sending}
              onChange={(event) => {
                setReviewerName(event.target.value);
                if (phase.kind === "error" && phase.field === "reviewerName") setPhase({ kind: "idle" });
              }}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? nameErrorId : undefined}
              className="airf-input"
            />
            {nameError ? (
              <p id={nameErrorId} className="airf-field-error">
                {nameError}
              </p>
            ) : null}
          </div>

          {/* The honeypot: visually hidden AND out of the tab order. A real
              visitor never sees this field, let alone types in it. */}
          <div aria-hidden="true" className="airf-sr">
            <label>
              Leave this field blank
              <input ref={honeypotRef} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
            </label>
          </div>

          <button type="submit" disabled={sending} aria-busy={sending || undefined} className="airf-button">
            {sending ? (copy.sendingLabel ?? "Sending…") : (copy.buttonLabel ?? "Submit review")}
          </button>

          {copy.privacyNote ? <p className="airf-privacy">{copy.privacyNote}</p> : null}
        </form>
      )}

      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className={phase.kind === "done" ? "airf-confirmation" : bannerError ? "airf-banner-error" : "airf-sr"}
      >
        {phase.kind === "done" ? copy.confirmation : bannerError ? bannerError : ""}
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Styles: self-contained, `:where()`-scoped tokens under `--airf-*`, reading
// the app's own `--color-*` tokens first (the same convention `./ui.tsx`'s
// two display components use) and falling back to a light/dark value of its
// own — a host with no tokens still gets both themes; a host with them gets
// a form that already matches its review quotes.
// ---------------------------------------------------------------------------

const STYLE_ID = "airf-styles";

const FORM_CSS = `
.airf-root {
  --airf-surface: var(--color-surface, #ffffff);
  --airf-ink: var(--color-ink, #171717);
  --airf-muted: var(--color-ink-muted, #525252);
  --airf-line: var(--color-line, #d8e0e6);
  --airf-accent: var(--color-accent, #0f766e);
  --airf-accent-strong: color-mix(in srgb, var(--airf-accent) 80%, black);
  --airf-on-accent: #ffffff;
  --airf-star: var(--color-warn, #b45309);
  --airf-danger: #a02e21;
  --airf-focus: var(--airf-accent);
  --airf-radius: 10px;
  --airf-control-h: 44px;
  display: grid; gap: 12px; color: var(--airf-ink); max-width: 36rem; font: inherit;
}
@media (prefers-color-scheme: dark) {
  .airf-root:not([data-theme="light"]) {
    --airf-surface: var(--color-surface, #161d23);
    --airf-ink: var(--color-ink, #e8edf1);
    --airf-muted: var(--color-ink-muted, #93a2ae);
    --airf-line: var(--color-line, #2b363f);
    --airf-accent: var(--color-accent, #45c4ad);
    --airf-on-accent: #0e161c;
    --airf-star: var(--color-warn, #d9a441);
    --airf-danger: #e08272;
  }
}
.airf-root[data-theme="dark"] {
  --airf-surface: var(--color-surface, #161d23);
  --airf-ink: var(--color-ink, #e8edf1);
  --airf-muted: var(--color-ink-muted, #93a2ae);
  --airf-line: var(--color-line, #2b363f);
  --airf-accent: var(--color-accent, #45c4ad);
  --airf-on-accent: #0e161c;
  --airf-star: var(--color-warn, #d9a441);
  --airf-danger: #e08272;
}
.airf-root *, .airf-root *::before, .airf-root *::after { box-sizing: border-box; }
.airf-heading { margin: 0; font-size: 1.25rem; font-weight: 700; line-height: 1.3; }
.airf-body { margin: 0; color: var(--airf-muted); font-size: 0.95rem; line-height: 1.5; }
.airf-form { display: grid; gap: 14px; position: relative; }
.airf-fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 8px; }
.airf-legend { padding: 0; font-size: 0.9rem; font-weight: 600; }
.airf-stars { display: flex; gap: 4px; }
.airf-star-label {
  position: relative; display: inline-flex; align-items: center; justify-content: center;
  min-width: var(--airf-control-h); min-height: var(--airf-control-h); cursor: pointer;
}
.airf-star-input {
  position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer;
}
.airf-star-glyph { font-size: 1.75rem; line-height: 1; color: var(--airf-star); pointer-events: none; }
.airf-star-input:focus-visible ~ .airf-star-glyph { outline: 2px solid var(--airf-focus); outline-offset: 2px; border-radius: 4px; }
.airf-field { display: grid; gap: 6px; }
.airf-label { font-size: 0.9rem; font-weight: 600; }
.airf-input, .airf-textarea {
  min-height: var(--airf-control-h); padding: 10px 12px; font: inherit;
  border: 1px solid var(--airf-line); border-radius: var(--airf-radius);
  background: var(--airf-surface); color: var(--airf-ink); width: 100%;
}
.airf-textarea { resize: vertical; }
.airf-input[aria-invalid="true"], .airf-textarea[aria-invalid="true"] { border-color: var(--airf-danger); border-width: 2px; }
.airf-button {
  justify-self: start; min-height: var(--airf-control-h); padding: 0 20px; border: 0; border-radius: var(--airf-radius);
  background: var(--airf-accent); color: var(--airf-on-accent); font: inherit; font-weight: 600; cursor: pointer;
}
.airf-button:hover { background: var(--airf-accent-strong); }
.airf-button:disabled { opacity: 0.6; cursor: default; }
.airf-root :where(a, button, input, textarea, [tabindex]):focus-visible { outline: 2px solid var(--airf-focus); outline-offset: 2px; }
.airf-root [tabindex="-1"]:focus { outline: none; }
.airf-field-error { margin: 0; color: var(--airf-danger); font-size: 0.85rem; font-weight: 600; }
.airf-banner-error { margin: 0; color: var(--airf-danger); font-size: 0.9rem; font-weight: 600; }
.airf-privacy { margin: 0; color: var(--airf-muted); font-size: 0.8rem; }
.airf-confirmation {
  margin: 0; padding: 12px 14px; border-radius: var(--airf-radius); font-weight: 600; color: var(--airf-ink);
  background: color-mix(in srgb, var(--airf-accent) 14%, var(--airf-surface));
}
.airf-sr {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0;
}
`;

export function injectReviewFormStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = FORM_CSS;
  document.head.appendChild(style);
}

/** The stylesheet text, for a host that renders it itself (SSR, a shadow root). */
export function reviewFormCss(): string {
  return FORM_CSS;
}
