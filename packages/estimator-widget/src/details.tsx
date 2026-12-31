import type { FormEvent } from "react";
import { LIMITS, type DetailsErrors, type DetailsField, type DetailsValues } from "./form.js";
import { describedBy, Field, Honeypot, Notice } from "./parts.js";

/**
 * "Your details" (contract 9.3, step 7): name, email or phone, the job's
 * address, notes, the honeypot, and the send button. The single-product
 * flow and the multi-item flow (0.12) draw this same form, so a lead reads
 * the same whichever one sent it. The markup is the 0.11 form's, moved here
 * unchanged.
 */
export function DetailsSection({
  ids,
  heading: Section,
  values,
  errors,
  onChange,
  onSubmit,
  submitError,
  submitting,
  emailsEnabled,
  businessName,
}: {
  /** The flow's id prefix: each field's id is `${ids}-${field}`. */
  ids: string;
  /** The section heading's tag ("h3" under an h2 title). */
  heading: "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  values: DetailsValues;
  errors: DetailsErrors;
  onChange: (field: keyof DetailsValues, value: string) => void;
  onSubmit: (event: FormEvent) => void;
  submitError: string | null;
  submitting: boolean;
  emailsEnabled: boolean;
  businessName: string;
}) {
  const fieldId = (field: DetailsField | "website") => `${ids}-${field}`;
  return (
    <section className="aiew-section" aria-labelledby={`${ids}-details`} data-aiew-details="">
      <Section className="aiew-h3" id={`${ids}-details`}>
        Your details
      </Section>
      <form className="aiew-form" noValidate onSubmit={onSubmit} data-aiew-form="">
        <Field id={fieldId("name")} label="Your name" error={errors.name}>
          <input
            id={fieldId("name")}
            name="name"
            className="aiew-input"
            type="text"
            autoComplete="name"
            maxLength={LIMITS.name}
            required
            value={values.name}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={describedBy(fieldId("name"), false, errors.name)}
            onChange={(event) => onChange("name", event.target.value)}
          />
        </Field>
        <p className="aiew-hint" id={`${ids}-reach`}>
          An email or a phone number so we can reach you.
        </p>
        <div className="aiew-row2">
          <Field id={fieldId("email")} label="Email" error={errors.email}>
            <input
              id={fieldId("email")}
              name="email"
              className="aiew-input"
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={LIMITS.email}
              value={values.email}
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={[`${ids}-reach`, errors.email ? `${fieldId("email")}-error` : null].filter(Boolean).join(" ")}
              onChange={(event) => onChange("email", event.target.value)}
            />
          </Field>
          <Field id={fieldId("phone")} label="Phone" error={errors.phone}>
            <input
              id={fieldId("phone")}
              name="phone"
              className="aiew-input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={LIMITS.phone}
              value={values.phone}
              aria-invalid={errors.phone ? true : undefined}
              aria-describedby={[`${ids}-reach`, errors.phone ? `${fieldId("phone")}-error` : null].filter(Boolean).join(" ")}
              onChange={(event) => onChange("phone", event.target.value)}
            />
          </Field>
        </div>
        <Field id={fieldId("address")} label="Address of the job" optional hint="Street, city and ZIP code." error={errors.address}>
          <input
            id={fieldId("address")}
            name="address"
            className="aiew-input"
            type="text"
            autoComplete="street-address"
            maxLength={LIMITS.address}
            value={values.address}
            aria-invalid={errors.address ? true : undefined}
            aria-describedby={describedBy(fieldId("address"), true, errors.address)}
            onChange={(event) => onChange("address", event.target.value)}
          />
        </Field>
        <Field id={fieldId("notes")} label="Anything else we should know?" optional hint="Access, timing, anything unusual." error={errors.notes}>
          <textarea
            id={fieldId("notes")}
            name="notes"
            className="aiew-input"
            rows={3}
            maxLength={LIMITS.notes}
            value={values.notes}
            aria-invalid={errors.notes ? true : undefined}
            aria-describedby={describedBy(fieldId("notes"), true, errors.notes)}
            onChange={(event) => onChange("notes", event.target.value)}
          />
        </Field>
        <Honeypot id={fieldId("website")} value={values.website} onChange={(value) => onChange("website", value)} />

        {submitError ? <Notice tone="error">{submitError}</Notice> : null}

        <button type="submit" className="aiew-btn aiew-btn-primary aiew-btn-block" disabled={submitting} aria-busy={submitting || undefined}>
          {submitting ? "Sending…" : "Send me this estimate"}
        </button>
        <p className="aiew-hint">
          {emailsEnabled ? `We'll email you a copy, and ${businessName || "the business"} will be in touch.` : `${businessName || "The business"} will be in touch.`}
        </p>
      </form>
    </section>
  );
}
