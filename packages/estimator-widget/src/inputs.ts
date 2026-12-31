import type { CustomerField, CustomerInputs, NumberField, StepperField } from "./types.js";

/**
 * The pure rules for what a customer typed: in range or not, and which
 * answers are worth sending. No React, so the server-safe `./answers` entry
 * (0.9) can use them; fields.tsx re-exports them as before.
 */

/**
 * A "not sure" answer (estimator 0.10, software features): a stepper that
 * offers `notSure` sends -1, and so does a tier's "Not sure" chip. The server
 * prices it at the business's own low, typical and high answers.
 */
export const NOT_SURE = -1;

/** The plain sentence for a number outside a field's limits. */
export function rangeMessage(field: { min: number; max: number }): string {
  return `Enter a number from ${field.min} to ${field.max}.`;
}

/** Is `value` acceptable for `field` (finite, inside its limits; a stepper's a whole number; -1 where "not sure" is offered)? */
export function inRange(field: StepperField | NumberField, value: number): boolean {
  if (field.kind === "stepper" && field.notSure && value === NOT_SURE) return true;
  if (!Number.isFinite(value) || value < field.min || value > field.max) return false;
  return field.kind === "stepper" ? Number.isInteger(value) : true;
}

/**
 * The inputs worth sending: the stepper and number fields' values that are
 * inside their limits. A choice field is how the customer fills the others
 * (a preset size), never an input itself; a half-typed or out-of-range number
 * stays on the screen with its message and off the wire, so the server
 * answers "needs inputs" rather than an error.
 *
 * 0.12: a key a choice sets that no other field asks (a software feature's
 * `tier`, which only its chips fill) is sent too, when it holds one of that
 * choice field's own values. A preset size sets keys other fields ask, so
 * every earlier recipe sends exactly what it did.
 */
export function cleanInputs(fields: readonly CustomerField[], values: CustomerInputs): CustomerInputs {
  const out: CustomerInputs = {};
  const asked = new Set<string>();
  for (const field of fields) {
    if (field.kind === "choice") continue;
    asked.add(field.key);
    const value = values[field.key];
    if (typeof value === "number" && inRange(field, value)) out[field.key] = value;
  }
  for (const field of fields) {
    if (field.kind !== "choice") continue;
    for (const choice of field.choices) {
      for (const [key, set] of Object.entries(choice.sets)) {
        if (asked.has(key) || key in out) continue;
        if (values[key] === set) out[key] = set;
      }
    }
  }
  return out;
}

/** True when the customer has answered anything at all (so there is something to price). */
export function hasAnyInput(fields: readonly CustomerField[], values: CustomerInputs): boolean {
  return Object.keys(cleanInputs(fields, values)).length > 0;
}
