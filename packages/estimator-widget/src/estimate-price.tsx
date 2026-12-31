import { useEffect, useId, useState } from "react";
import { includedChangesText, moneyRange, moneySpoken, recurringTermText } from "./estimate-words.js";
import { sheetDate } from "./price.js";
import type { PublicEstimatePrice } from "./types.js";

/**
 * <EstimatePriceCard> (0.12, estimator 0.10) — a multi-item estimate as the
 * customer reads it, laid out like the single price card's estimate sheet:
 *
 *   lines        each feature and add-on with its range and its working, in
 *                words ("Tailored: your labels, settings and roles",
 *                "3 connections (2 included)"); a line priced on the call
 *                says so
 *   adjustments  the modifiers the customer sees ("Brand styling")
 *   one-time     the price before tax (the one live region, announced once)
 *   starter      the business's starter wording, when the estimate is one
 *   monthly      each monthly line, what it includes, whether the first term
 *                is required; the monthly and yearly totals
 *   notes        the estimate's working (modifiers, the minimum, licensing),
 *                why it's a range, and that the price is confirmed on a call
 *   on the call  a line priced on the call says so; beside lines priced
 *                here the one-time price and the monthly lines are "for the
 *                parts priced here" and the rest is extra; alone, there is
 *                no one-time price at all ("Priced on the call")
 *
 * Every number and sentence is the SERVER's (`PublicEstimatePrice`): the
 * widget adds nothing up. NO HOURS, RATES, COSTS OR MARGINS: the wire carries
 * none, and the words never name one. The one "hours" a customer reads is a
 * monthly plan's included changes, a term the business publishes.
 */

export type EstimatePriceState =
  | { status: "idle" }
  /** `message`: the server's reason when nothing is missing ("Pick at least one feature…"). */
  | { status: "needs_inputs"; message?: string }
  | { status: "priced"; price: PublicEstimatePrice }
  | { status: "error"; message: string };

/** A range shown, and said "$5,000 to $8,400" to a screen reader. */
function Amount({ low, high, currency, locale, suffix = "" }: { low: number; high: number; currency: string; locale: string; suffix?: string }) {
  const spokenSuffix = suffix === "/mo" ? " a month" : suffix;
  return (
    <>
      <span aria-hidden="true">
        {moneyRange(low, high, currency, locale)}
        {suffix}
      </span>
      <span className="aiew-sr">
        {moneySpoken(low, high, currency, locale)}
        {spokenSuffix}
      </span>
    </>
  );
}

export function EstimatePriceCard({
  state,
  previous,
  loading,
  locale,
  label = "Estimate",
  tag = "Draft",
  confirmNote = "We'll confirm the final price on a short call.",
  date,
}: {
  state: EstimatePriceState;
  /** The last estimate shown: kept on screen, dimmed, while a new one loads or after an error. */
  previous?: PublicEstimatePrice | null;
  loading?: boolean;
  locale: string;
  /** The sheet's title. Default "Estimate". */
  label?: string;
  /** The tag beside the title. Default "Draft"; null for none. */
  tag?: string | null;
  confirmNote?: string | null;
  /** The date at the top. Default: today on the visitor's clock, once mounted; null leaves it off. */
  date?: Date | null;
}) {
  const titleId = useId();
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => {
    if (date === undefined) setToday(new Date());
  }, [date]);
  const when = date === undefined ? today : date;
  const dated = when ? sheetDate(when, locale) : null;

  const shown = state.status === "priced" ? state.price : state.status === "error" || loading ? (previous ?? null) : null;
  const money = shown ? { currency: shown.currency, locale } : null;
  // Estimator 0.10: a line priced on the call. "part": the price is for the parts priced here; "all": there's none yet.
  const onCall = shown?.onCall ?? "none";
  const forParts = onCall === "part" ? ", for the parts priced here" : "";
  const needsMessage = state.status === "needs_inputs" && state.message ? state.message : null;

  return (
    <section
      className="aiew-price aiew-estimate-price"
      aria-labelledby={titleId}
      aria-busy={loading ? true : undefined}
      data-aiew-estimate-price={state.status}
    >
      <div className="aiew-sheet-head">
        <p className="aiew-price-label" id={titleId}>
          {label}
        </p>
        {tag ? <span className="aiew-tag aiew-sheet-tag">{tag}</span> : null}
        {dated ? (
          <time className="aiew-sheet-date" dateTime={dated.iso} data-aiew-date="">
            {dated.text}
          </time>
        ) : null}
      </div>

      {shown && money && (shown.lines.length > 0 || shown.adjustments.length > 0) ? (
        <div className="aiew-price-main">
          <dl className="aiew-sheet-lines" data-aiew-lines="">
            {shown.lines.map((line, i) => (
              <div className="aiew-sheet-line" key={`${i}:${line.productId}`} data-aiew-line={line.productId}>
                <dt className="aiew-sheet-item">{line.description}</dt>
                {line.working.length > 0 ? (
                  <dd className="aiew-sheet-work">
                    <ul className="aiew-working" aria-label={`How ${line.description} was worked out`} data-aiew-working="">
                      {line.working.map((text, n) => (
                        <li key={`${n}:${text}`}>{text}</li>
                      ))}
                    </ul>
                  </dd>
                ) : null}
                {line.assumption ? <dd className="aiew-sheet-detail">{line.assumption}</dd> : null}
                <dd className="aiew-sheet-amt" data-aiew-line-amount="">
                  {line.quoteOnly ? "Priced on the call" : <Amount low={line.low} high={line.high} {...money} />}
                </dd>
              </div>
            ))}
            {shown.adjustments.map((adjustment, i) => (
              <div className="aiew-sheet-line aiew-sheet-adjust" key={`adj:${i}:${adjustment.label}`} data-aiew-adjustment="">
                <dt className="aiew-sheet-item">{adjustment.label}</dt>
                <dd className="aiew-sheet-amt">
                  <Amount low={adjustment.low} high={adjustment.high} {...money} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      {/* The one live region: kept on the page in every state, so the first price is announced too. */}
      <div className="aiew-sheet-sum" aria-live="polite" aria-atomic="true" data-aiew-total="">
        {shown && money ? (
          <>
            <dl className="aiew-sheet-total" data-aiew-on-call={onCall === "none" ? undefined : onCall}>
              <div className="aiew-sheet-total-row">
                <dt>
                  {shown.recurring.length > 0 || onCall !== "none" ? "One-time price" : "Estimated total"}
                  {forParts}
                </dt>
                <dd>
                  {onCall === "all" ? (
                    <p className="aiew-amount aiew-amount-words" data-aiew-amount="">
                      Priced on the call
                    </p>
                  ) : (
                    <>
                      <div aria-hidden="true">
                        <p className="aiew-amount" data-aiew-amount="">
                          {moneyRange(shown.oneTime.low, shown.oneTime.high, money.currency, money.locale)}
                        </p>
                      </div>
                      <span className="aiew-sr">{moneySpoken(shown.oneTime.low, shown.oneTime.high, money.currency, money.locale)}</span>
                    </>
                  )}
                </dd>
              </div>
            </dl>
            {shown.onCallNote ? (
              <p className="aiew-note aiew-on-call" data-aiew-on-call-note="">
                {shown.onCallNote}
              </p>
            ) : null}
          </>
        ) : state.status !== "error" ? (
          <p className="aiew-desc" data-aiew-needs="">
            {loading ? "Working out your price…" : (needsMessage ?? "Pick what you need and answer its questions to see your price.")}
          </p>
        ) : null}
      </div>

      {shown?.taxNote ? <p className="aiew-tax">{shown.taxNote}</p> : null}

      {shown?.starter ? (
        <p className="aiew-note aiew-starter" data-aiew-starter="">
          {shown.starter}
        </p>
      ) : null}

      {shown && money && shown.recurring.length > 0 ? (
        <div className="aiew-monthly" data-aiew-monthly="">
          <p className="aiew-price-label">Every month{forParts}</p>
          <dl className="aiew-sheet-lines">
            {shown.recurring.map((line, i) => {
              const included = includedChangesText(line.includedChangeHours);
              return (
                <div className="aiew-sheet-line" key={`${i}:${line.label}`} data-aiew-recurring="">
                  <dt className="aiew-sheet-item">{line.label}</dt>
                  {included ? <dd className="aiew-sheet-detail">{included}</dd> : null}
                  <dd className="aiew-sheet-detail" data-aiew-term={line.required}>
                    {recurringTermText(line, money)}
                  </dd>
                  <dd className="aiew-sheet-amt">
                    <Amount low={line.monthlyLow} high={line.monthlyHigh} {...money} suffix="/mo" />
                  </dd>
                </div>
              );
            })}
          </dl>
          <dl className="aiew-monthly-totals" data-aiew-monthly-totals="">
            <div>
              <dt>Monthly</dt>
              <dd data-aiew-monthly-total="">
                <Amount low={shown.monthly.low} high={shown.monthly.high} {...money} suffix="/mo" />
              </dd>
            </div>
            <div>
              <dt>A year</dt>
              <dd data-aiew-yearly-total="">
                <Amount low={shown.yearly.low} high={shown.yearly.high} {...money} />
              </dd>
            </div>
          </dl>
        </div>
      ) : null}

      {shown && (shown.working.length > 0 || (!shown.oneTime.single && shown.reasons.length > 0) || confirmNote) ? (
        <div className="aiew-sheet-notes">
          {shown.working.length > 0 ? (
            <ul className="aiew-working" aria-label="How we worked out the whole estimate" data-aiew-estimate-working="">
              {shown.working.map((text, i) => (
                <li key={`${i}:${text}`}>{text}</li>
              ))}
            </ul>
          ) : null}
          {!shown.oneTime.single && shown.reasons.length > 0 ? (
            <p className="aiew-why" data-aiew-why="">
              <strong>Why a range?</strong> {shown.reasons.join("; ")}
            </p>
          ) : null}
          {confirmNote ? <p className="aiew-confirm-note">{confirmNote}</p> : null}
        </div>
      ) : null}

      {state.status === "error" ? (
        <p className="aiew-field-error" role="alert">
          {state.message}
        </p>
      ) : null}
    </section>
  );
}
