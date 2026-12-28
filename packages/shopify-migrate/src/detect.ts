import { bigcommerceReader } from "./readers/bigcommerce.js";
import { magento2Reader } from "./readers/magento2.js";
import type { DetectResult, SourceReader } from "./readers/types.js";
import { woocommerceReader } from "./readers/woocommerce.js";

/** The v1 readers, in the order a tie is listed. */
export const READERS: readonly SourceReader[] = [magento2Reader, woocommerceReader, bigcommerceReader];

/** A reader needs this share of its signature headings to be taken without asking. */
export const DETECT_THRESHOLD = 0.8;
/** Two readers this close are a question for the person, never a guess. */
export const DETECT_MARGIN = 0.1;

export interface RankedReader extends DetectResult {
  readonly reader: SourceReader;
}

export type DetectOutcome =
  | { readonly kind: "sure"; readonly reader: SourceReader; readonly score: number }
  | { readonly kind: "ask"; readonly best: SourceReader | null; readonly ranked: readonly RankedReader[] };

/**
 * Which platform an export came from: the best reader when it scores at
 * least 0.8 and leads the next by more than 0.1. Otherwise the person is
 * asked ("This looks like a WooCommerce export. Not WooCommerce? Choose
 * another."), with the readers ranked.
 */
export function detectPlatform(headers: readonly string[], readers: readonly SourceReader[] = READERS): DetectOutcome {
  const ranked: RankedReader[] = readers.map((reader) => ({ reader, ...reader.detect(headers) })).sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  if (first && first.score >= DETECT_THRESHOLD && (!second || first.score - second.score > DETECT_MARGIN)) {
    return { kind: "sure", reader: first.reader, score: first.score };
  }
  return { kind: "ask", best: first && first.score > 0 ? first.reader : null, ranked };
}
