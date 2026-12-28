import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";

/**
 * `<SignupForm>` — the visitor email sign-up block, themeable, embeddable on
 * any marketing page with no host CSS required (the same self-contained,
 * `:where()`-scoped, `--aisg-*`-custom-property approach as
 * `@adminigloo/booking-widget` and `@adminigloo/scheduling-widget`).
 *
 * HONEST COPY, BY CONSTRUCTION. `heading`, `body` and `confirmation` have no
 * built-in default: a generic "Subscribe to our newsletter" is exactly the
 * kind of promise a form makes that the code behind it may not keep (no
 * discount, no frequency, no content it doesn't actually send). The app
 * writes its own words; see the package README's "Honest copy" section.
 *
 * ACCESSIBILITY (all required by the task this package exists for):
 *   - One labelled email field; the browser's own validation bubble is off
 *     (`noValidate`) so a bad address gets the page's own sentence, tied to
 *     the field with `aria-describedby`/`aria-invalid`.
 *   - The honeypot (`website`) is visually hidden AND out of the tab order
 *     (`tabIndex={-1}`, `aria-hidden`) — a person never reaches it; a script
 *     that fills every field does.
 *   - A polite live region carries both the field error and the success
 *     confirmation, and focus follows: to the field on a bad address, to the
 *     confirmation on success — never a browser `alert()`/`confirm()`.
 *   - Every interactive control is at least 44px tall (`--aisg-control-h`).
 */

export interface SignupFormCopy {
  /** What they get, in the app's own honest words. No default: see the module comment. */
  readonly heading: string;
  readonly body?: ReactNode;
  /** Shown, focused, once the sign-up goes through. No default. */
  readonly confirmation: string;
  /** The privacy-policy line's slot — a sentence, a link, or both. */
  readonly privacyNote?: ReactNode;
  readonly emailLabel?: string;
  readonly buttonLabel?: string;
  readonly sendingLabel?: string;
  /** Shown for a malformed address; the server's own validation is the real check. */
  readonly invalidEmailMessage?: string;
}

/** The server action's answer shape — matches `./signup.js`'s `SignupResult`, repeated here so `./ui` never imports server/drizzle code. */
export type SignupFormResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly error: string; readonly retryAfterSeconds?: number };

export interface SignupFormProps {
  /** Which source this placement reports — must be one the app's `createSignups({ sources })` allow-lists. */
  readonly source: string;
  /** The current page's path, if the app wants it recorded. */
  readonly sourcePath?: string | null;
  /** The bound server action — usually `(input) => signups.signUp({ ...input, source, sourcePath })` wrapped in a `"use server"` function. */
  readonly action: (input: { readonly email: string; readonly website: string }) => Promise<SignupFormResult>;
  readonly copy: SignupFormCopy;
  readonly headingLevel?: "h2" | "h3";
  readonly className?: string;
}

const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "done" }
  | { readonly kind: "error"; readonly message: string; readonly field: boolean };

export function SignupForm(props: SignupFormProps): ReactElement {
  const copy = props.copy;
  const Heading = props.headingLevel ?? "h2";
  const id = useId();
  const headingId = `${id}-heading`;
  const emailId = `${id}-email`;
  const errorId = `${id}-error`;
  const [email, setEmail] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const emailRef = useRef<HTMLInputElement | null>(null);
  const honeypotRef = useRef<HTMLInputElement | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    injectSignupFormStyles();
  }, []);

  useEffect(() => {
    if (phase.kind === "done") statusRef.current?.focus();
    else if (phase.kind === "error" && phase.field) emailRef.current?.focus();
  }, [phase]);

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (phase.kind === "sending") return;
    const typed = email.trim();
    if (!LOOKS_LIKE_EMAIL.test(typed)) {
      setPhase({ kind: "error", message: copy.invalidEmailMessage ?? "Enter a valid email address.", field: true });
      return;
    }
    setPhase({ kind: "sending" });
    void props
      .action({ email: typed, website: honeypotRef.current?.value ?? "" })
      .then((result) => {
        if (result.ok) {
          setPhase({ kind: "done" });
          return;
        }
        const field = result.code === "invalid";
        setPhase({ kind: "error", message: result.error, field });
      })
      .catch(() => {
        setPhase({ kind: "error", message: "We couldn't add you just now. Please try again in a moment.", field: false });
      });
  }

  const fieldError = phase.kind === "error" && phase.field;
  const bannerError = phase.kind === "error" && !phase.field;
  const sending = phase.kind === "sending";

  return (
    <section className={`aisg-root ${props.className ?? ""}`} aria-labelledby={headingId}>
      <Heading id={headingId} className="aisg-heading">
        {copy.heading}
      </Heading>
      {copy.body ? <div className="aisg-body">{copy.body}</div> : null}

      {phase.kind === "done" ? null : (
        <form noValidate onSubmit={submit} className="aisg-form">
          <label htmlFor={emailId} className="aisg-label">
            {copy.emailLabel ?? "Email address"}
          </label>
          <div className="aisg-row">
            <input
              ref={emailRef}
              id={emailId}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              disabled={sending}
              onChange={(event) => {
                setEmail(event.target.value);
                if (phase.kind === "error" && phase.field) setPhase({ kind: "idle" });
              }}
              aria-invalid={fieldError || undefined}
              aria-describedby={fieldError ? errorId : undefined}
              className="aisg-input"
            />
            <button type="submit" disabled={sending} aria-busy={sending || undefined} className="aisg-button">
              {sending ? (copy.sendingLabel ?? "Sending…") : (copy.buttonLabel ?? "Sign up")}
            </button>
          </div>

          {/* The honeypot: visually hidden AND out of the tab order. A real
              visitor never sees this field, let alone types in it. */}
          <div aria-hidden="true" className="aisg-sr">
            <label>
              Leave this field blank
              <input ref={honeypotRef} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
            </label>
          </div>

          {fieldError ? (
            <p id={errorId} className="aisg-field-error">
              {phase.message}
            </p>
          ) : null}
          {copy.privacyNote ? <p className="aisg-privacy">{copy.privacyNote}</p> : null}
        </form>
      )}

      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className={phase.kind === "done" ? "aisg-confirmation" : bannerError ? "aisg-banner-error" : "aisg-sr"}
      >
        {phase.kind === "done" ? copy.confirmation : bannerError ? phase.message : ""}
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Styles: self-contained, `:where()`-scoped tokens under `--aisg-*`, so a host
// re-themes with one ordinary rule (`.aisg-root { --aisg-accent: #7c3aed }`)
// and the form never leaks into or is reached by the host's own CSS.
// ---------------------------------------------------------------------------

const STYLE_ID = "aisg-styles";

const LIGHT_TOKENS: Record<string, string> = {
  surface: "#ffffff",
  ink: "#0e161c",
  muted: "#55636f",
  line: "#d8e0e6",
  accent: "#0f766e",
  "accent-strong": "#0c5f59",
  "on-accent": "#ffffff",
  danger: "#a02e21",
  "danger-soft": "#fbe9e6",
  focus: "#0f766e",
  radius: "10px",
};

const DARK_TOKENS: Record<string, string> = {
  surface: "#161d23",
  ink: "#e8edf1",
  muted: "#93a2ae",
  line: "#2b363f",
  accent: "#45c4ad",
  "accent-strong": "#6cd6c3",
  "on-accent": "#0e161c",
  danger: "#e08272",
  "danger-soft": "#2a1613",
  focus: "#45c4ad",
  radius: "10px",
};

function declare(tokens: Record<string, string>): string {
  return Object.entries(tokens)
    .map(([name, value]) => `--aisg-${name}: ${value};`)
    .join(" ");
}

const CSS_TEXT = `
:where(.aisg-root) { ${declare(LIGHT_TOKENS)} }
@media (prefers-color-scheme: dark) {
  :where(.aisg-root:not([data-theme="light"])) { ${declare(DARK_TOKENS)} }
}
:where(.aisg-root[data-theme="dark"]) { ${declare(DARK_TOKENS)} }

.aisg-root { display: grid; gap: 12px; color: var(--aisg-ink); max-width: 36rem; }
.aisg-root *, .aisg-root *::before, .aisg-root *::after { box-sizing: border-box; }
.aisg-heading { margin: 0; font-size: 1.25rem; font-weight: 700; line-height: 1.3; }
.aisg-body { margin: 0; color: var(--aisg-muted); font-size: 0.95rem; line-height: 1.5; }
.aisg-form { display: grid; gap: 8px; position: relative; }
.aisg-label { font-size: 0.9rem; font-weight: 600; }
.aisg-row { display: flex; flex-wrap: wrap; gap: 8px; }
.aisg-input {
  flex: 1 1 14rem; min-width: 0; min-height: 44px; padding: 0 12px;
  border: 1px solid var(--aisg-line); border-radius: var(--aisg-radius);
  background: var(--aisg-surface); color: var(--aisg-ink); font: inherit;
}
.aisg-input[aria-invalid="true"] { border-color: var(--aisg-danger); border-width: 2px; }
.aisg-button {
  min-height: 44px; padding: 0 18px; border: 0; border-radius: var(--aisg-radius);
  background: var(--aisg-accent); color: var(--aisg-on-accent); font: inherit; font-weight: 600;
  cursor: pointer; flex: 0 0 auto;
}
.aisg-button:hover { background: var(--aisg-accent-strong); }
.aisg-button:disabled { opacity: 0.6; cursor: default; }
.aisg-root :where(a, button, input, [tabindex]):focus-visible {
  outline: 2px solid var(--aisg-focus); outline-offset: 2px;
}
.aisg-root [tabindex="-1"]:focus { outline: none; }
.aisg-field-error { margin: 0; color: var(--aisg-danger); font-size: 0.85rem; font-weight: 600; }
.aisg-banner-error { margin: 0; color: var(--aisg-danger); font-size: 0.9rem; font-weight: 600; }
.aisg-privacy { margin: 0; color: var(--aisg-muted); font-size: 0.8rem; }
.aisg-confirmation {
  margin: 0; padding: 12px 14px; border-radius: var(--aisg-radius); font-weight: 600; color: var(--aisg-ink);
  background: color-mix(in srgb, var(--aisg-accent) 14%, var(--aisg-surface));
}
.aisg-sr {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0;
}
`;

export function injectSignupFormStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS_TEXT;
  document.head.appendChild(style);
}

/** The stylesheet text, for a host that renders it itself (SSR, a shadow root). */
export function signupFormCss(): string {
  return CSS_TEXT;
}

// ---------------------------------------------------------------------------
// The admin screen — a small, plain table over `./admin.js`'s data. Expects
// the host's own admin design system for layout (padding, page chrome); it
// injects no stylesheet of its own, the same choice `@adminigloo/aeo`'s
// `<AiMentions>` makes for its screen.
// ---------------------------------------------------------------------------

export interface SubscribersAdminTransport {
  stats(): Promise<{
    readonly total: number;
    readonly newThisMonth: number;
    readonly reachable: number;
    readonly bySource: readonly { readonly source: string; readonly count: number }[];
  }>;
  list(input: { readonly search?: string; readonly source?: string; readonly page?: number }): Promise<{
    readonly rows: readonly {
      readonly id: string;
      readonly email: string;
      readonly source: string;
      readonly createdAt: string;
      readonly suppressed: boolean;
    }[];
    readonly total: number;
    readonly pages: number;
  }>;
  /** Returns the CSV text; the panel turns it into a download. */
  exportCsv(input: { readonly search?: string; readonly source?: string }): Promise<string>;
}

function downloadCsv(filename: string, csv: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function SubscribersAdminPanel({ transport }: { readonly transport: SubscribersAdminTransport }): ReactElement {
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [page, setPage] = useState(1);
  const [stats, setStats] = useState<Awaited<ReturnType<SubscribersAdminTransport["stats"]>> | null>(null);
  const [list, setList] = useState<Awaited<ReturnType<SubscribersAdminTransport["list"]>> | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    void transport.stats().then(setStats);
  }, [transport]);

  useEffect(() => {
    void transport.list({ search: search || undefined, source: source || undefined, page }).then(setList);
  }, [transport, search, source, page]);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {stats ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }} aria-label="Sign-up totals">
          <Stat label="Total" value={stats.total} />
          <Stat label="New this month" value={stats.newThisMonth} />
          <Stat label="Reachable" value={stats.reachable} />
          {stats.bySource.map((row) => (
            <Stat key={row.source} label={row.source} value={row.count} />
          ))}
        </div>
      ) : null}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <label>
          Search{" "}
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setPage(1);
              setSearch(event.target.value);
            }}
          />
        </label>
        <label>
          Source{" "}
          <input
            type="text"
            value={source}
            onChange={(event) => {
              setPage(1);
              setSource(event.target.value);
            }}
          />
        </label>
        <button
          type="button"
          disabled={exporting}
          onClick={() => {
            setExporting(true);
            void transport
              .exportCsv({ search: search || undefined, source: source || undefined })
              .then((csv) => downloadCsv("subscribers.csv", csv))
              .finally(() => setExporting(false));
          }}
        >
          {exporting ? "Exporting…" : "Export CSV"}
        </button>
      </div>

      <table>
        <thead>
          <tr>
            <th>Email</th>
            <th>Source</th>
            <th>Signed up</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {(list?.rows ?? []).map((row) => (
            <tr key={row.id}>
              <td>{row.email}</td>
              <td>{row.source}</td>
              <td>{new Date(row.createdAt).toLocaleDateString()}</td>
              <td>{row.suppressed ? "Suppressed" : "Active"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {list && list.pages > 1 ? (
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span>
            Page {page} of {list.pages}
          </span>
          <button type="button" disabled={page >= list.pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { readonly label: string; readonly value: number }): ReactElement {
  return (
    <div style={{ minWidth: 100 }}>
      <div style={{ fontSize: 22, fontWeight: 700 }}>{value}</div>
      <div style={{ fontSize: 13, opacity: 0.7 }}>{label}</div>
    </div>
  );
}
