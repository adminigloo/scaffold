/**
 * `@adminigloo/comms/layout` (0.7): the designed email frame on its own, with
 * nothing else from comms. No database, no drizzle-orm, no zod: a package
 * that sends its own emails (booking, invoicing, the email package) can build
 * its HTML part with it without taking comms' database layer.
 */

export * from "./layout.js";
export { escapeHtml } from "./html.js";
