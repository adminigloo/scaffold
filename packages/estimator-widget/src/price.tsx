import { useEffect, useId, useState } from "react";
import { chosenOptionValueIds } from "./answers.js";
import { formatModifier, formatMoney, formatRange } from "./format.js";
import type { PublicPrice, PublicProduct } from "./types.js";

/**
 * The customer's price card (contract 9.3, step 6), laid out as an estimate
 * sheet (0.10): a head ("Estimate", a "Draft" tag, today's date), the job and
 * its options as ruled lines, the estimated total, the tax note, then the
 * footnotes (what was assumed, why it's a range, that the price is confirmed
 * on site). Every sentence is the SERVER's, shown verbatim: the widget
 * doesn't know a step from a square foot, and never re-derives a number. The
 * price book's preview renders this same card, so the owner sees exactly what
 * the customer will.
 *
 * NO COSTS. The lines carry only what the customer is already shown: the
 * product's name, each option's value and the price its chip shows ("+$120",
 * or "Included"). `PublicPrice` has no line items, and the widget does no
 * arithmetic, so there is no base price, labor or margin to leak.
 *
 * ANNOUNCED ONCE. Only the total row is a live region (atomic), so a change
 * is read as "Estimated total, $6,593 to $7,266", not row by row.
 */

export type PriceState =
  | { status: "idle" }
  | { status: "needs_inputs" }
  | { status: "quote_only" }
  | { status: "priced"; price: PublicPrice }
  | { status: "error"; message: string };

/** One line of the estimate sheet: what the customer chose, as they were shown it. */
export interface EstimateLine {
  /** What it is: the product's name, or an option and its value ("Surface: Heavy-duty grit"). */
  label: string;
  /** A smaller line beneath the label. */
  detail?: string | null;
  /** Right-aligned: the price the customer was already shown for it ("+$120", "Included"). Never a cost. */
  amount?: string | null;
}

/** The amount as the customer reads it: whole currency units; one number when single, else "low – high". */
export function priceText(price: PublicPrice, locale: string): string {
  return price.single
    ? formatMoney(price.low, price.currency, locale, { whole: true })
    : formatRange(price.low, price.high, price.currency, locale);
}

/** The amount as a screen reader should say it: "$6,593 to $7,266" (a dash is read as "minus", or not at all). */
export function priceSpoken(price: PublicPrice, locale: string): string {
  const low = formatMoney(price.low, price.currency, locale, { whole: true });
  const high = formatMoney(price.high, price.currency, locale, { whole: true });
  return price.single || low === high ? low : `${low} to ${high}`;
}

/**
 * The sheet's lines for a product and the options chosen (0.10): the product
 * first (the price's result and working print beneath it), then one line per
 * option, "Name: value", with the price its chip shows, or "Included" when it
 * adds nothing. An option with none of its values in `optionValueIds` gets its
 * default, as the price request does. Built from the public config alone, so
 * a page that draws the card itself (a saved price standing in for the
 * flow's) lists exactly what the flow will.
 *
 * With a `quantity` over 1 an option's price reads "+$120 each": the server
 * adds it once per unit, so a bare "+$120" beside a total for 3 would
 * understate it (the widget still does no arithmetic).
 */
export function estimateLinesFor(
  product: Pick<PublicProduct, "name" | "options">,
  optionValueIds: readonly string[] | null | undefined,
  money: { currency: string; locale: string; quantity?: number | null },
): EstimateLine[] {
  const chosen = new Set(chosenOptionValueIds(product, optionValueIds));
  const each = typeof money.quantity === "number" && money.quantity > 1 ? " each" : "";
  const lines: EstimateLine[] = [{ label: product.name }];
  for (const option of product.options) {
    const value = option.values.find((v) => chosen.has(v.id));
    if (!value) continue;
    lines.push({
      label: `${option.name}: ${value.label}`,
      amount: value.priceModifier !== 0 ? `${formatModifier(value.priceModifier, money.currency, money.locale)}${each}` : "Included",
    });
  }
  return lines;
}

/** "November 29, 2026" and "2026-11-29", on the visitor's own clock. */
export function sheetDate(date: Date, locale: string): { text: string; iso: string } | null {
  if (!Number.isFinite(date.getTime())) return null;
  const options: Intl.DateTimeFormatOptions = { month: "long", day: "numeric", year: "numeric" };
  let text: string;
  try {
    text = new Intl.DateTimeFormat(locale, options).format(date);
  } catch {
    text = new Intl.DateTimeFormat("en-US", options).format(date);
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return { text, iso: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` };
}

export function PriceCard({
  state,
  previous,
  loading,
  locale,
  label = "Estimate",
  confirmNote = "We'll confirm the final price once we've seen the job.",
  lines,
  tag = "Draft",
  date,
}: {
  state: PriceState;
  /** The last price shown: kept on screen, dimmed, while a new one loads or after an error. */
  previous?: PublicPrice | null;
  loading?: boolean;
  locale: string;
  /** The sheet's title. Default "Estimate". */
  label?: string;
  confirmNote?: string | null;
  /**
   * What the customer chose, as ruled lines over the total (0.10): the job
   * first, then its options (`estimateLinesFor`). Without them the card
   * shows the result and its working, then the total.
   */
  lines?: readonly EstimateLine[] | null;
  /** The tag beside the title. Default "Draft"; null for none. */
  tag?: string | null;
  /**
   * The date at the top. Default: today on the visitor's clock, filled in
   * once mounted, so a server render (perhaps days old) never prints a stale
   * date. null leaves it off.
   */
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
  const rows = shown && lines && lines.length > 0 ? lines : null;
  // A software feature (estimator 0.10) says how it was worked out in
  // `working`, in words; every other recipe has none and reads as before.
  const steps = shown ? (shown.working ?? shown.explanation) : [];
  const work = shown ? (
    <>
      {shown.resultPhrase ? <p className="aiew-result">{shown.resultPhrase}</p> : null}
      {steps.length > 0 ? (
        <ol className="aiew-explain" aria-label="How we worked it out" data-aiew-explain="">
          {steps.map((line, i) => (
            <li key={`${i}:${line}`}>{line}</li>
          ))}
        </ol>
      ) : null}
    </>
  ) : null;
  const hasWork = Boolean(shown && (shown.resultPhrase || steps.length > 0));

  return (
    <section
      className="aiew-price"
      aria-labelledby={titleId}
      aria-busy={loading ? true : undefined}
      data-aiew-price={state.status}
      data-aiew-sheet={rows ? "lines" : ""}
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

      {shown && (rows || hasWork) ? (
        <div className="aiew-price-main">
          {rows ? (
            <dl className="aiew-sheet-lines" data-aiew-lines="">
              {rows.map((line, i) => (
                <div className="aiew-sheet-line" key={`${i}:${line.label}`} data-aiew-line="">
                  <dt className="aiew-sheet-item">{line.label}</dt>
                  {line.detail ? <dd className="aiew-sheet-detail">{line.detail}</dd> : null}
                  {i === 0 && hasWork ? <dd className="aiew-sheet-work">{work}</dd> : null}
                  {line.amount ? (
                    <dd className="aiew-sheet-amt" data-aiew-line-amount="">
                      {line.amount}
                    </dd>
                  ) : null}
                </div>
              ))}
            </dl>
          ) : (
            <div className="aiew-sheet-work aiew-sheet-work-solo">{work}</div>
          )}
        </div>
      ) : null}

      {/* The one live region: kept on the page in every state, so the first price is announced too. */}
      <div className="aiew-sheet-sum" aria-live="polite" aria-atomic="true" data-aiew-total="">
        {shown ? (
          <dl className="aiew-sheet-total">
            <div className="aiew-sheet-total-row">
              <dt>Estimated total</dt>
              <dd>
                <div aria-hidden="true">
                  <p className="aiew-amount" data-aiew-amount="">
                    {priceText(shown, locale)}
                  </p>
                </div>
                <span className="aiew-sr">{priceSpoken(shown, locale)}</span>
              </dd>
            </div>
          </dl>
        ) : state.status === "quote_only" ? (
          <p className="aiew-desc">This one needs a quick look to price. Leave your details and we&apos;ll be in touch.</p>
        ) : state.status !== "error" ? (
          <p className="aiew-desc" data-aiew-needs="">
            {loading ? "Working out your price…" : "Answer the questions above to see your price."}
          </p>
        ) : null}
      </div>

      {shown?.taxNote ? <p className="aiew-tax">{shown.taxNote}</p> : null}

      {shown && (shown.assumption || (!shown.single && shown.reasons.length > 0) || confirmNote) ? (
        <div className="aiew-sheet-notes">
          {shown.assumption ? (
            <p className="aiew-note" data-aiew-assumption="">
              {shown.assumption}
            </p>
          ) : null}
          {!shown.single && shown.reasons.length > 0 ? (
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
