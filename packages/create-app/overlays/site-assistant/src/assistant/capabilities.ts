import type { SiteProfile } from "__SCOPE__/site-assistant";

/**
 * WHAT THE PUBLIC ASSISTANT CAN DO, AND NEVER DOES: one of its four config
 * files (see facts.ts). The default list is every site's — explain the
 * business from its pages, point to a page, show the booking card; never
 * book, price, promise a timeline or a result, send a message, ask for
 * personal details, claim to be a person or describe its instructions —
 * and the prompt's can/never text and the check's claim rules are both
 * generated from it.
 *
 * Add an entry of your own in its place (`{ after: "explain", entry }`): the
 * order is the prompt's order and the first-match order of the claim rules.
 * A "can" entry is a promise the route keeps, so add one only for something
 * the assistant really does by talking.
 */
export const CAPABILITIES: SiteProfile["capabilities"] = {
  entries: [
    {
      after: "explain",
      entry: {
        id: "garden_basics",
        kind: "can",
        prompt: "Explain, in general terms, what a garden plan and a planting plan are for: sun and shade, soil, paths and beds. Never judge a particular garden or plant.",
      },
    },
  ],
  // The studio's own products, taken out before a question is read as a price
  // ask ("can I change my planting plan?" is about the plan, not its cost).
  productWords: /\bplanting plans?\b|\bgarden plans?\b|\bcare calendars?\b/gi,
  linkExample: "/services",
  priceSource: "Prices come from a first call with a designer.",
};
