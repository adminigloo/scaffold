/**
 * `@adminigloo/estimator-widget/styles`: the stylesheets as plain strings, for
 * a SERVER component to render in the page head before the widget mounts.
 *
 * Its own entry because the package's main entries are client bundles: tsup's
 * banner puts "use client" at the head of each, so importing
 * `estimatorWidgetCss` from "." in a server component hands the server a
 * client reference instead of a function, and the page fails to render. This
 * entry is built WITHOUT the banner (tsup.config.ts), and imports nothing
 * that touches the DOM until a function is called.
 */
export { estimatorWidgetCss } from "./styles.js";
export { estimatorAdminCss } from "./admin/styles.js";
