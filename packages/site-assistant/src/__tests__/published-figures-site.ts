import type { SiteProfile } from "../profile.js";
import { PROFILE } from "./synthetic-site.js";

/**
 * THE MADE-UP PLUMBING SHOP WITH TWO PUBLISHED STARTING PRICES (0.4): a repipe's ("Repipes start at $2,500 for a
 * starter") and upkeep's ("upkeep from $150 a month"), which its chat may say where their price starts, and a price
 * line that says them. Both figures are made up.
 */
export const PRICE_LINE = "Repipes start at $2,500 for a starter, plus upkeep from $150 a month; the shop agrees the fixed price for yours on a first call at /book.";

export const FIGURES_PROFILE: SiteProfile<boolean> = {
  ...PROFILE,
  check: {
    ...PROFILE.check,
    publishedFigures: [
      { figure: "$2,500", of: ["repipes?", "repiping", "starters?"] },
      { figure: "$150 a month", of: ["upkeep"] },
    ],
    startingPriceNames: ["the upkeep floor"],
  },
  lines: { ...PROFILE.lines, texts: { ...PROFILE.lines.texts, price: PRICE_LINE } },
};
