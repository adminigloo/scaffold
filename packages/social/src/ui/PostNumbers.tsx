"use client";

import { useState } from "react";
import { latestReading, METRIC_FIELDS, METRIC_LABELS, readingDue, readPostNumbers, type MetricField, type MetricTime, type PostMetrics, type PostResults } from "../results.js";
import type { ActionResult } from "./PostCard.js";

const TIME_WORDS: Readonly<Record<MetricTime, string>> = { "24h": "At 24 hours", "7d": "At 7 days" };

/** "1,240 reach · 86 likes", the fields typed, in their order. */
export function numbersLine(numbers: Readonly<Partial<Record<MetricField, number>>>): string {
  return METRIC_FIELDS.filter((f) => typeof numbers[f] === "number")
    .map((f) => `${numbers[f]!.toLocaleString("en-US")} ${METRIC_LABELS[f].toLowerCase()}`)
    .join(" · ");
}

/**
 * WHAT THE APP MEASURED FOR A POST (social 0.11): the app's own numbers for
 * every platform of it together ("Visits 12", "Signed up 1"), and how it
 * counts them. Read only: they come from the app's analytics.
 */
export function PostResultsBlock({ results }: { readonly results: PostResults }) {
  if (!results.measures.length) return null;
  return (
    <section className="social-results" aria-label="What the site measured for this post">
      <h4 className="social-results-title">From this post, on the site</h4>
      <dl className="social-results-list">
        {results.measures.map((m) => (
          <div key={m.label} className="social-results-item">
            <dt>{m.label}</dt>
            <dd>
              {m.value.toLocaleString("en-US")}
              {m.hint ? <span className="social-note"> {m.hint}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      {results.note ? <p className="social-note">{results.note}</p> : null}
    </section>
  );
}

/**
 * THE PLATFORM'S OWN NUMBERS FOR A POSTED PLATFORM (social 0.11): typed in by
 * a person at 24 hours and at 7 days, the way Buffer's and Later's manual
 * reports work for the platforms they can't read. Opens by itself when a
 * reading is due ("It's been a day: add what Instagram shows now"), and
 * folds to its last reading otherwise.
 */
export function PostNumbers({
  postId,
  platformName,
  postedAt,
  metrics,
  onSave,
  now = new Date(),
}: {
  readonly postId: string;
  readonly platformName: string;
  readonly postedAt: string | null;
  readonly metrics: PostMetrics | null | undefined;
  /** None: read only (someone who may look but not change). */
  readonly onSave?: (id: string, at: MetricTime, numbers: Readonly<Partial<Record<MetricField, number>>>) => Promise<ActionResult>;
  readonly now?: Date;
}) {
  const due = readingDue(postedAt, metrics, now);
  const latest = latestReading(metrics);
  const [at, setAt] = useState<MetricTime>(due ?? (metrics?.["24h"] && !metrics["7d"] ? "7d" : "24h"));
  const stored = metrics?.[at];
  const blank = (): Record<MetricField, string> => Object.fromEntries(METRIC_FIELDS.map((f) => [f, stored?.[f] !== undefined ? String(stored[f]) : ""])) as Record<MetricField, string>;
  const [typed, setTyped] = useState<Record<MetricField, string>>(blank);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);

  const pick = (next: MetricTime) => {
    setAt(next);
    const reading = metrics?.[next];
    setTyped(Object.fromEntries(METRIC_FIELDS.map((f) => [f, reading?.[f] !== undefined ? String(reading[f]) : ""])) as Record<MetricField, string>);
    setMessage(null);
  };

  const summary = latest ? `${TIME_WORDS[latest.at]}: ${numbersLine(latest.numbers) || "saved"}` : onSave ? `Add its numbers from ${platformName}` : "No numbers yet";
  return (
    <details className="social-numbers" open={due !== null || undefined}>
      <summary>{summary}</summary>
      {due ? <p className="social-note social-note-strong">{due === "24h" ? `It's been a day: add what ${platformName} shows for it now.` : `It's been a week: add what ${platformName} shows for it now.`}</p> : null}
      {onSave ? (
        <form
          className="social-numbers-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const read = readPostNumbers(typed);
            if (!read.ok) {
              setMessage({ ok: false, text: read.error });
              return;
            }
            setBusy(true);
            setMessage(null);
            let result: ActionResult;
            try {
              result = await onSave(postId, at, read.numbers);
            } catch {
              result = { error: "That didn't save. Try again." };
            }
            setBusy(false);
            setMessage(result && "error" in result ? { ok: false, text: result.error } : { ok: true, text: `Saved: ${numbersLine(read.numbers)}.` });
          }}
        >
          <div className="social-numbers-times" role="group" aria-label="When you read them">
            {(["24h", "7d"] as const).map((t) => (
              <button key={t} type="button" className={at === t ? "social-button social-button-primary" : "social-button"} aria-pressed={at === t} onClick={() => pick(t)}>
                {TIME_WORDS[t]}
              </button>
            ))}
          </div>
          <div className="social-numbers-grid">
            {METRIC_FIELDS.map((f) => (
              <label key={f} className="social-field">
                <span>{METRIC_LABELS[f]}</span>
                <input inputMode="numeric" pattern="[0-9,]*" value={typed[f]} onChange={(e) => setTyped((all) => ({ ...all, [f]: e.target.value }))} />
              </label>
            ))}
          </div>
          <div className="social-actions">
            <button type="submit" className="social-button" disabled={busy}>
              {busy ? "Saving…" : "Save the numbers"}
            </button>
          </div>
          <p className="social-note">Read them off the post in {platformName}. Leave out any it doesn't show.</p>
          {message ? (
            <p className={message.ok ? "social-note" : "social-error"} role={message.ok ? "status" : "alert"}>
              {message.text}
            </p>
          ) : null}
        </form>
      ) : latest ? null : (
        <p className="social-note">Nobody has added its numbers yet.</p>
      )}
    </details>
  );
}
