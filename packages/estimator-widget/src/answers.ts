import { cleanInputs } from "./inputs.js";
import type { CalculateBody, CalculateResponse, CustomerInputs, PublicPrice, PublicProduct } from "./types.js";

/**
 * What a customer answered for one product, and the calculate request the
 * widget sends for it (0.9). No React: the server-safe `./answers` entry
 * (answers-entry.ts) exports these too. The flow builds every price request with
 * `calculateBodyFor`, so a page that prices a job ahead of time (a sample
 * job priced at build time, handed in as `initialPrice`) asks exactly what
 * the widget will ask, without copying its rules: adminigloo-studio's
 * `demoSampleRequest` copied them, and had to be kept in step by hand.
 */

/** A product's answers: what `initialAnswers` takes, and what `calculateBodyFor` turns into a request. */
export interface EstimateAnswers {
  /** The product the answers are for. Default: the one the flow opens on. */
  productId?: string;
  /** Each question's key and the number given ("steps": 3). Anything the product doesn't ask, or out of its range, is left out. */
  inputs: CustomerInputs;
  /** "How many?", for a product that asks it. Default 1. */
  quantity?: number | null;
  /** The option values chosen. An option with none of its values here gets its default. */
  optionValueIds?: readonly string[];
}

/**
 * The value of each of the product's options: the one in `chosen` when it
 * names one of that option's values, else its default (or its first). In the
 * product's option order; options with no values are skipped.
 */
export function chosenOptionValueIds(product: Pick<PublicProduct, "options">, chosen?: readonly string[] | null): string[] {
  const picked = new Set(chosen ?? []);
  const out: string[] = [];
  for (const option of product.options) {
    const value = option.values.find((v) => picked.has(v.id)) ?? option.values.find((v) => v.isDefault) ?? option.values[0];
    if (value) out.push(value.id);
  }
  return out;
}

/** Each option's default value (or its first), in order: what the flow starts with. */
export function defaultOptionValueIds(product: Pick<PublicProduct, "options">): string[] {
  return chosenOptionValueIds(product, null);
}

/**
 * The `POST v1/calculate` body the widget sends for these answers: the
 * product, the answers it asks (in range), the quantity when it asks "how
 * many" (1 to its maximum), and every option's value. No photo reading: the
 * flow adds `takeoffId` itself when a photo was read.
 */
export function calculateBodyFor(product: PublicProduct, answers: Omit<EstimateAnswers, "productId"> = { inputs: {} }): CalculateBody {
  const quantity = product.quantity ? Math.max(1, Math.min(product.quantity.max, answers.quantity ?? 1)) : undefined;
  return {
    productId: product.id,
    inputs: cleanInputs(product.fields, answers.inputs ?? {}),
    ...(quantity !== undefined ? { quantity } : {}),
    optionValueIds: chosenOptionValueIds(product, answers.optionValueIds),
  };
}

/** One string per request, whatever the order of its answers or options: two bodies ask the same when their keys are equal. */
export function calculateKey(body: CalculateBody): string {
  const inputs = body.inputs ?? {};
  return JSON.stringify([
    body.productId,
    Object.keys(inputs)
      .filter((key) => typeof inputs[key] === "number")
      .sort()
      .map((key) => [key, inputs[key]]),
    body.quantity ?? null,
    [...(body.optionValueIds ?? [])].sort(),
    body.takeoffId ?? null,
    body.measurement ?? null,
  ]);
}

/** The price a calculate answer puts on the card, or null when it puts none (needs answers, a quote, an error). */
export function priceOf(answer: CalculateResponse | null | undefined): PublicPrice | null {
  return answer && answer.status === "priced" && answer.price ? answer.price : null;
}
