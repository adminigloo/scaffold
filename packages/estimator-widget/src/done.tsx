import { useId, type ReactNode, type Ref } from "react";
import { firstName, formatRange, withParam } from "./format.js";
import { CheckIcon, ContactLinks, headingTag } from "./parts.js";
import type { PublicConfig, PublicPrice, SubmitResponse } from "./types.js";

// ---------------------------------------------------------------------------
// Saved
// ---------------------------------------------------------------------------

export function Done({
  result,
  config,
  locale,
  price,
  name,
  photoCount,
  bookHref,
  headingRef,
  level = 2,
  onStartOver,
  poweredBy,
  recap,
  confirmLine = "They'll get in touch to confirm the price, usually once they've seen the job.",
  bookLabel = "Book a visit to measure",
  amount,
}: {
  result: SubmitResponse;
  config: PublicConfig;
  locale: string;
  price: PublicPrice | null;
  name: string;
  photoCount: number;
  bookHref?: string;
  headingRef: Ref<HTMLHeadingElement>;
  /** The flow's title level: the saved message takes its place. */
  level?: number;
  onStartOver: () => void;
  poweredBy?: boolean;
  /** 0.12: more of the recap under the amount (the multi-item flow's monthly lines). */
  recap?: ReactNode;
  /** 0.12: the second "What happens next" line. */
  confirmLine?: string;
  /** 0.12: the booking button's words. */
  bookLabel?: string;
  /** 0.12 (estimator 0.10): what the amount line says instead of the saved range ("Priced on the call", or "…, for the parts priced here"). */
  amount?: { text: string } | { suffix: string };
}) {
  const titleId = useId();
  const Title = headingTag(level);
  const Sub = headingTag(level + 1);
  const first = firstName(name);
  const business = config.businessName || "The business";
  const saved = formatRange(result.range.low, result.range.single ? result.range.low : result.range.high, result.currency, locale);
  const range = amount ? ("text" in amount ? amount.text : `${saved}${amount.suffix}`) : saved;
  const next: ReactNode[] = [
    `${business} looks over your estimate${photoCount > 0 ? ` and your photo${photoCount === 1 ? "" : "s"}` : ""}.`,
    confirmLine,
  ];
  return (
    <section className="aiew-done" aria-labelledby={titleId} data-aiew-done="">
      <div className="aiew-done-head">
        <span className="aiew-badge">
          <CheckIcon />
        </span>
        <Title className="aiew-done-title" id={titleId} ref={headingRef} tabIndex={-1}>
          {first ? `Thanks, ${first}.` : "Thanks."} Your estimate {result.estimateNumber} is saved.
        </Title>
      </div>
      <p className="aiew-sub" data-aiew-emailed={result.emailed ? "yes" : "no"}>
        {result.emailed ? "We've emailed you a copy." : `Keep this reference: ${result.estimateNumber}.`}
      </p>
      <div className="aiew-price" data-aiew-recap="">
        <p className="aiew-price-label">Your estimate</p>
        <p className="aiew-amount">{range}</p>
        {price?.taxNote ? <p className="aiew-tax">{price.taxNote}</p> : null}
        {recap}
      </div>
      <div className="aiew-next">
        <Sub className="aiew-h3">What happens next</Sub>
        <ul className="aiew-list">
          {next.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
          {config.contactPhone || config.contactEmail ? (
            <li>
              Questions before then? <ContactLinks phone={config.contactPhone} email={config.contactEmail} />
            </li>
          ) : null}
        </ul>
      </div>
      <div className="aiew-actions">
        {bookHref && result.estimateId ? (
          <a className="aiew-btn aiew-btn-primary" href={withParam(bookHref, "estimate", result.estimateId)} data-aiew-book="">
            {bookLabel}
          </a>
        ) : null}
        <button type="button" className="aiew-btn aiew-btn-secondary" onClick={onStartOver}>
          Start another estimate
        </button>
      </div>
      {poweredBy ? <p className="aiew-powered">Powered by AdminIgloo</p> : null}
    </section>
  );
}
