import { useCallback, useEffect, useState, type ReactElement } from "react";
import type { ReviewStatus } from "./types.js";
import type { ReviewListWire, ReviewWire } from "./wire.js";

/**
 * THE DROP-IN MODERATION SCREEN (reviews 0.2), on its own `./moderation`
 * entry (interactive, `"use client"` — kept out of `./ui.tsx` for the same
 * reason `./review-form.tsx` is: that file's two display components are
 * plain server components, and one `"use client"` export in the same bundle
 * would mark them client too):
 *
 *   <ReviewsModeration transport={createReviewsModerationTransport({ baseUrl: "/api/app/{id}/reviews" })} />
 *
 * TALKS TO `createReviewsAdminHandlers` (`@adminigloo/reviews/server`) THROUGH
 * A TRANSPORT PROP — the same shape `@adminigloo/aeo`'s `<AiMentions>` and
 * `@adminigloo/signups`' `<SubscribersAdminPanel>` use: an interface of plain
 * async methods, and a `createReviewsModerationTransport({ baseUrl, fetch? })`
 * factory that implements it by calling the mounted HTTP handler. A host
 * that already wraps those routes in tRPC or a different fetch layer can
 * pass its OWN object shaped like `ReviewsModerationTransport` instead of
 * this one.
 *
 * Lists pending/approved/rejected/hidden (one status at a time, default
 * "pending" — the queue that actually needs attention), and for each row:
 * approve, reject (with a typed reason, no `prompt()`), hide, and
 * feature/unfeature (offered once a review is approved — featuring one
 * that isn't shown anywhere yet doesn't mean much). A review left by a
 * test send (`isTest`) is labelled TEST, plainly, wherever it appears — see
 * `./reviews.ts`'s own rule that a test row is never counted in a real
 * number or shown on the storefront.
 */

export interface ReviewsModerationTransport {
  list(input: { readonly status?: ReviewStatus; readonly cursor?: string | null }): Promise<ReviewListWire>;
  approve(id: string): Promise<ReviewWire>;
  reject(id: string, reason?: string): Promise<ReviewWire>;
  hide(id: string): Promise<ReviewWire>;
  feature(id: string, featured: boolean): Promise<ReviewWire>;
}

export class ReviewsModerationTransportError extends Error {
  readonly name = "ReviewsModerationTransportError";
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * An answer that wasn't the handler's own (a proxy, a timeout, a platform
 * error page): what its HTTP status says, in plain words.
 */
function statusWords(status: number, fallback = "Something went wrong. Please try again."): string {
  switch (status) {
    case 401:
      return "You've been signed out. Sign in again to keep working.";
    case 403:
      return "You don't have permission to do that.";
    case 404:
      return "That review isn't here any more.";
    case 408:
    case 504:
      return "The site took too long to answer. Please try again in a minute.";
    case 429:
      return "That's a lot of tries in a short time. Wait a minute, then try again.";
    case 502:
    case 503:
      return "The site isn't answering right now. Please try again in a minute.";
    default:
      return fallback;
  }
}

export function createReviewsModerationTransport(options: { readonly baseUrl: string; readonly fetch?: typeof fetch }): ReviewsModerationTransport {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  async function call<T>(path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${base}/${path}`, {
        method: body === undefined ? "GET" : "POST",
        credentials: "same-origin",
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ReviewsModerationTransportError("offline", 0, "Couldn't reach the server. Check your connection and try again.");
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ReviewsModerationTransportError(error?.code ?? "internal", res.status, error?.message ?? statusWords(res.status));
    }
    return data as T;
  }

  return {
    list: ({ status, cursor }) => {
      const query = new URLSearchParams();
      if (status) query.set("status", status);
      if (cursor) query.set("cursor", cursor);
      const qs = query.toString();
      return call<ReviewListWire>(`v1/reviews${qs ? `?${qs}` : ""}`);
    },
    approve: async (id) => (await call<{ review: ReviewWire }>(`v1/reviews/${encodeURIComponent(id)}/approve`, {})).review,
    reject: async (id, reason) => (await call<{ review: ReviewWire }>(`v1/reviews/${encodeURIComponent(id)}/reject`, { reason: reason ?? null })).review,
    hide: async (id) => (await call<{ review: ReviewWire }>(`v1/reviews/${encodeURIComponent(id)}/hide`, {})).review,
    feature: async (id, featured) => (await call<{ review: ReviewWire }>(`v1/reviews/${encodeURIComponent(id)}/feature`, { featured })).review,
  };
}

const STYLE_ID = "airm-styles";
const CSS = `
.airm {
  --airm-surface: #ffffff; --airm-surface-2: #f5f7f9; --airm-ink: #0e161c; --airm-muted: #55636f; --airm-line: #e1e7ec;
  --airm-accent: #0f766e; --airm-warn: #8a5a00; --airm-warn-soft: #fbefd5; --airm-bad: #b3261e; --airm-bad-soft: #f9e0dd;
  --airm-star: #b45309; --airm-test: #7c3aed; --airm-test-soft: #ede9fe;
  color: var(--airm-ink); display: flex; flex-direction: column; gap: 14px; min-width: 0; font-size: 14px; line-height: 1.5;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .airm {
    --airm-surface: #161d23; --airm-surface-2: #0f1418; --airm-ink: #e8edf1; --airm-muted: #93a2ae; --airm-line: #29343d;
    --airm-accent: #45c4ad; --airm-warn: #e2b553; --airm-warn-soft: #332608; --airm-bad: #f08a80; --airm-bad-soft: #3a1512;
    --airm-star: #d9a441; --airm-test: #c4b5fd; --airm-test-soft: #2e1065;
  }
}
:root[data-theme="dark"] .airm {
  --airm-surface: #161d23; --airm-surface-2: #0f1418; --airm-ink: #e8edf1; --airm-muted: #93a2ae; --airm-line: #29343d;
  --airm-accent: #45c4ad; --airm-warn: #e2b553; --airm-warn-soft: #332608; --airm-bad: #f08a80; --airm-bad-soft: #3a1512;
  --airm-star: #d9a441; --airm-test: #c4b5fd; --airm-test-soft: #2e1065;
}
.airm-bar { display: flex; flex-wrap: wrap; gap: 10px 12px; align-items: center; }
.airm-title { font-size: 20px; font-weight: 700; margin: 0; }
.airm-select { font: inherit; min-height: 44px; padding: 6px 10px; border-radius: 10px; border: 1px solid var(--airm-line); background: var(--airm-surface); color: var(--airm-ink); }
.airm-error { background: var(--airm-bad-soft); color: var(--airm-bad); border-radius: 10px; padding: 10px 12px; margin: 0; }
.airm-empty { color: var(--airm-muted); }
.airm-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.airm-row { border: 1px solid var(--airm-line); border-radius: 12px; padding: 12px; background: var(--airm-surface); display: flex; flex-direction: column; gap: 8px; }
.airm-head { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.airm-stars { color: var(--airm-star); letter-spacing: 1px; }
.airm-pill { font-size: 12px; font-weight: 700; border-radius: 999px; padding: 2px 8px; display: inline-block; }
.airm-verified { background: var(--airm-warn-soft); color: var(--airm-warn); }
.airm-test-pill { background: var(--airm-test-soft); color: var(--airm-test); }
.airm-title-text { margin: 0; font-weight: 700; }
.airm-quote { margin: 0; color: var(--airm-ink); overflow-wrap: anywhere; }
.airm-meta { color: var(--airm-muted); font-size: 13px; margin: 0; }
.airm-reason { color: var(--airm-bad); font-size: 13px; margin: 0; }
.airm-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.airm-button { font: inherit; font-weight: 600; min-height: 44px; padding: 6px 14px; border-radius: 10px; border: 1px solid var(--airm-line); background: var(--airm-surface-2); color: var(--airm-ink); cursor: pointer; }
.airm-button-primary { border-color: var(--airm-accent); background: var(--airm-accent); color: #fff; }
.airm-button[disabled] { opacity: 0.6; cursor: default; }
.airm-button:focus-visible, .airm-select:focus-visible, .airm-reject-input:focus-visible { outline: 2px solid var(--airm-accent); outline-offset: 2px; }
.airm-reject-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.airm-reject-input { font: inherit; min-height: 44px; flex: 1 1 14rem; padding: 6px 10px; border-radius: 10px; border: 1px solid var(--airm-line); background: var(--airm-surface); color: var(--airm-ink); }
.airm-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
`;

function useStyles(): void {
  useEffect(() => {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }, []);
}

function stars(rating: number): string {
  const whole = Math.max(0, Math.min(5, Math.round(rating)));
  return "★".repeat(whole) + "☆".repeat(5 - whole);
}

function when(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const STATUS_OPTIONS: readonly ReviewStatus[] = ["pending", "approved", "rejected", "hidden"];

export interface ReviewsModerationProps {
  readonly transport: ReviewsModerationTransport;
  /** Which queue opens first. Default "pending" — the one that needs attention. */
  readonly initialStatus?: ReviewStatus;
  /** The heading's level, or "none" for a host page whose own heading already says what this is. Default 2. */
  readonly headingLevel?: 2 | 3 | "none";
}

function RejectRow({ onCancel, onConfirm, busy }: { readonly onCancel: () => void; readonly onConfirm: (reason: string) => void; readonly busy: boolean }): ReactElement {
  const [reason, setReason] = useState("");
  return (
    <div className="airm-reject-row">
      <label className="airm-sr-only" htmlFor="airm-reject-reason">
        Reason (shown to staff only)
      </label>
      <input
        id="airm-reject-reason"
        className="airm-reject-input"
        placeholder="Reason (optional)"
        value={reason}
        disabled={busy}
        onChange={(event) => setReason(event.target.value)}
      />
      <button type="button" className="airm-button airm-button-primary" disabled={busy} onClick={() => onConfirm(reason.trim() || "")}>
        Confirm reject
      </button>
      <button type="button" className="airm-button" disabled={busy} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

export function ReviewsModeration(props: ReviewsModerationProps): ReactElement {
  useStyles();
  const { transport } = props;
  const [status, setStatus] = useState<ReviewStatus>(props.initialStatus ?? "pending");
  const [reviews, setReviews] = useState<readonly ReviewWire[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);

  const load = useCallback(
    async (nextStatus: ReviewStatus) => {
      try {
        const page = await transport.list({ status: nextStatus });
        setReviews(page.reviews);
        setNextCursor(page.nextCursor);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      }
    },
    [transport],
  );

  useEffect(() => {
    void load(status);
  }, [load, status]);

  async function loadMore() {
    if (!nextCursor) return;
    setBusy("more");
    try {
      const page = await transport.list({ status, cursor: nextCursor });
      setReviews((prev) => [...(prev ?? []), ...page.reviews]);
      setNextCursor(page.nextCursor);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  function removeFromView(id: string) {
    setReviews((prev) => (prev ? prev.filter((r) => r.id !== id) : prev));
  }

  function replaceInView(updated: ReviewWire) {
    setReviews((prev) => (prev ? prev.map((r) => (r.id === updated.id ? updated : r)) : prev));
  }

  async function act(id: string, key: string, run: () => Promise<ReviewWire>, keepVisible: boolean) {
    setBusy(key);
    setError(null);
    try {
      const updated = await run();
      if (keepVisible) replaceInView(updated);
      else removeFromView(updated.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(null);
      setRejecting(null);
    }
  }

  const Heading = props.headingLevel === 3 ? "h3" : "h2";

  return (
    <section className="airm" aria-label="Review moderation">
      <div className="airm-bar">
        {props.headingLevel === "none" ? null : <Heading className="airm-title">Reviews</Heading>}
        <label>
          Queue{" "}
          <select
            className="airm-select"
            value={status}
            onChange={(event) => {
              const next = event.target.value as ReviewStatus;
              setStatus(next);
              setReviews(null);
            }}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option[0]!.toUpperCase() + option.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? (
        <p className="airm-error" role="alert">
          {error}
        </p>
      ) : null}

      {reviews === null && error === null ? <p className="airm-empty">Loading…</p> : null}
      {reviews !== null && reviews.length === 0 ? <p className="airm-empty">No {status} reviews.</p> : null}

      {reviews && reviews.length > 0 ? (
        <ul className="airm-list">
          {reviews.map((review) => (
            <li key={review.id} className="airm-row">
              <div className="airm-head">
                <span className="airm-stars" aria-label={`Rated ${review.rating} out of 5`}>
                  {stars(review.rating)}
                </span>
                <strong>{review.reviewerName}</strong>
                {review.isVerifiedBuyer ? <span className="airm-pill airm-verified">Verified buyer</span> : null}
                {review.isTest ? <span className="airm-pill airm-test-pill">TEST</span> : null}
                <span className="airm-meta">{when(review.createdAt)}</span>
              </div>
              {review.title ? <p className="airm-title-text">{review.title}</p> : null}
              {review.body ? <p className="airm-quote">{review.body}</p> : null}
              {review.rejectionReason ? <p className="airm-reason">Rejected: {review.rejectionReason}</p> : null}

              {rejecting === review.id ? (
                <RejectRow
                  busy={busy === review.id}
                  onCancel={() => setRejecting(null)}
                  onConfirm={(reason) => void act(review.id, review.id, () => transport.reject(review.id, reason || undefined), status === "rejected")}
                />
              ) : (
                <div className="airm-actions">
                  {review.status !== "approved" ? (
                    <button
                      type="button"
                      className="airm-button airm-button-primary"
                      disabled={busy !== null}
                      onClick={() => void act(review.id, review.id, () => transport.approve(review.id), status === "approved")}
                    >
                      {busy === review.id ? "Working…" : "Approve"}
                    </button>
                  ) : null}
                  {review.status !== "rejected" ? (
                    <button type="button" className="airm-button" disabled={busy !== null} onClick={() => setRejecting(review.id)}>
                      Reject
                    </button>
                  ) : null}
                  {review.status !== "hidden" ? (
                    <button
                      type="button"
                      className="airm-button"
                      disabled={busy !== null}
                      onClick={() => void act(review.id, review.id, () => transport.hide(review.id), status === "hidden")}
                    >
                      Hide
                    </button>
                  ) : null}
                  {review.status === "approved" ? (
                    <button
                      type="button"
                      className="airm-button"
                      disabled={busy !== null}
                      onClick={() => void act(review.id, review.id, () => transport.feature(review.id, !review.featured), true)}
                    >
                      {review.featured ? "Unfeature" : "Feature"}
                    </button>
                  ) : null}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {nextCursor ? (
        <button type="button" className="airm-button" disabled={busy === "more"} onClick={() => void loadMore()}>
          {busy === "more" ? "Loading…" : "Load more"}
        </button>
      ) : null}
    </section>
  );
}
