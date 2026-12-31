/**
 * `@adminigloo/estimator-widget/answers` (0.9): the request the widget sends
 * for a set of answers, for SERVER code. A server component, or a build
 * script, that prices a sample job ahead of time (`initialPrice`) builds its
 * request here, so it asks exactly what the widget will.
 *
 * Its own entry for the same reason as `./styles`: "." is a client bundle
 * (tsup's banner puts "use client" at its head), so a function imported from
 * it in a server component is a client reference, not a function. This entry
 * is built WITHOUT the banner and imports no React.
 */
export { calculateBodyFor, calculateKey, chosenOptionValueIds, defaultOptionValueIds, priceOf, type EstimateAnswers } from "./answers.js";
export { cleanInputs, inRange, NOT_SURE } from "./inputs.js";
