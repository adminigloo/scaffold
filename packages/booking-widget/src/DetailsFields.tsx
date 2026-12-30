import type { ReactNode, RefObject } from "react";
import { LIMITS, MEDIUM_COPY, PHONE_EXAMPLE, type BookField, type BookFormValues, type FieldErrors } from "./requests.js";
import type { Medium } from "./types.js";

/**
 * The booking form's fields — name, email, how we meet, phone, company,
 * notes and the off-screen honeypot — shared by <BookingWidget>'s details
 * step and <QuickBook>, so the two ask the same questions with the same
 * limits, labels, hints and error wiring. Internal: not exported from the
 * package.
 *
 * Field ids are `${ids}-${field}` (the medium radios `${ids}-medium-${i}`),
 * from the PARENT's useId, so the parent can move focus to the first invalid
 * field by id. The full layout is BookingWidget's, unchanged; `compact` is
 * QuickBook's narrower one: no company, the media choice only when there is
 * one to make, the phone field only for a phone call, two rows of notes.
 */

export interface DetailsFieldsProps {
  /** The parent's useId. */
  ids: string;
  form: BookFormValues;
  update: <K extends keyof BookFormValues>(field: K, value: BookFormValues[K]) => void;
  fieldErrors: FieldErrors;
  media: readonly Medium[];
  medium: Medium | null;
  callingCode: string | null;
  honeypotRef: RefObject<HTMLInputElement | null>;
  compact?: boolean;
}

export function DetailsFields(props: DetailsFieldsProps) {
  const { ids, form, update, fieldErrors, media, medium, callingCode, honeypotRef, compact = false } = props;
  const fieldId = (field: BookField) => `${ids}-${field}`;

  const phone = (
    <Field
      id={fieldId("phone")}
      label={medium === "phone" ? "Phone number" : "Phone"}
      optional={medium !== "phone"}
      hint={
        (medium === "phone"
          ? "We call this number at the time you picked. "
          : "Only used about this booking. ") +
        (callingCode
          ? `Outside +${callingCode}? Start with + and the country code.`
          : "Include the country code.")
      }
      error={fieldErrors.phone}
    >
      <input
        id={fieldId("phone")}
        className="aibk-input"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        maxLength={32}
        placeholder={PHONE_EXAMPLE}
        required={medium === "phone"}
        value={form.phone}
        aria-invalid={fieldErrors.phone ? true : undefined}
        aria-describedby={`${fieldId("phone")}-hint${fieldErrors.phone ? ` ${fieldId("phone")}-error` : ""}`}
        onChange={(event) => update("phone", event.target.value)}
      />
    </Field>
  );

  return (
    <>
      <div className="aibk-row2">
        <Field
          id={fieldId("name")}
          label="Name"
          error={fieldErrors.name}
        >
          <input
            id={fieldId("name")}
            className="aibk-input"
            type="text"
            autoComplete="name"
            maxLength={LIMITS.name}
            required
            value={form.name}
            aria-invalid={fieldErrors.name ? true : undefined}
            aria-describedby={fieldErrors.name ? `${fieldId("name")}-error` : undefined}
            onChange={(event) => update("name", event.target.value)}
          />
        </Field>
        <Field id={fieldId("email")} label="Email" error={fieldErrors.email}>
          <input
            id={fieldId("email")}
            className="aibk-input"
            type="email"
            inputMode="email"
            autoComplete="email"
            maxLength={LIMITS.email}
            required
            value={form.email}
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={fieldErrors.email ? `${fieldId("email")}-error` : undefined}
            onChange={(event) => update("email", event.target.value)}
          />
        </Field>
      </div>

      {compact && media.length < 2 ? null : (
        <fieldset
          className="aibk-media"
          aria-describedby={fieldErrors.medium ? `${fieldId("medium")}-error` : undefined}
        >
          <legend className="aibk-label">How should we meet?</legend>
          {media.map((option, index) => (
            <label key={option} className={`aibk-medium${medium === option ? " aibk-on" : ""}`}>
              <input
                id={`${fieldId("medium")}-${index}`}
                type="radio"
                name={`${ids}-medium`}
                value={option}
                checked={medium === option}
                onChange={() => update("medium", option)}
              />
              <span className="aibk-medium-text">
                <span className="aibk-medium-title">{MEDIUM_COPY[option].title}</span>
                <span className="aibk-medium-blurb">{MEDIUM_COPY[option].blurb}</span>
              </span>
            </label>
          ))}
          {fieldErrors.medium ? (
            <span className="aibk-field-error" id={`${fieldId("medium")}-error`}>
              {fieldErrors.medium}
            </span>
          ) : null}
        </fieldset>
      )}

      {compact ? (
        medium === "phone" || fieldErrors.phone ? (
          phone
        ) : null
      ) : (
        <div className="aibk-row2">
          {phone}
          <Field id={fieldId("company")} label="Company" optional error={fieldErrors.company}>
            <input
              id={fieldId("company")}
              className="aibk-input"
              type="text"
              autoComplete="organization"
              maxLength={LIMITS.company}
              value={form.company}
              aria-invalid={fieldErrors.company ? true : undefined}
              aria-describedby={fieldErrors.company ? `${fieldId("company")}-error` : undefined}
              onChange={(event) => update("company", event.target.value)}
            />
          </Field>
        </div>
      )}

      <Field
        id={fieldId("notes")}
        label="Anything we should know?"
        optional
        hint={`${form.notes.length} / ${LIMITS.notes}`}
        error={fieldErrors.notes}
      >
        <textarea
          id={fieldId("notes")}
          className="aibk-input"
          rows={compact ? 2 : 3}
          maxLength={LIMITS.notes}
          value={form.notes}
          aria-invalid={fieldErrors.notes ? true : undefined}
          aria-describedby={`${fieldId("notes")}-hint${fieldErrors.notes ? ` ${fieldId("notes")}-error` : ""}`}
          onChange={(event) => update("notes", event.target.value)}
        />
      </Field>

      <div className="aibk-hp" aria-hidden="true">
        <label>
          Website
          <input ref={honeypotRef} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
    </>
  );
}

/** A labelled form field with its hint and error wired for screen readers. */
export function Field({
  id,
  label,
  optional,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="aibk-field">
      <label className="aibk-label" htmlFor={id}>
        {label} {optional ? <span className="aibk-optional">(optional)</span> : null}
      </label>
      {children}
      {hint ? (
        <span className="aibk-hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span className="aibk-field-error" id={`${id}-error`}>
          {error}
        </span>
      ) : null}
    </div>
  );
}
