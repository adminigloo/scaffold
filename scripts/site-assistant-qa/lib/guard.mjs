// THE RELAY DRIVER'S GUARD: what a run may be, what it should cost, and why it
// won't start. Pure: no browser, no network, no clock. relay.mjs prints the
// estimate first, every time, and opens nothing unless every refusal below is
// cleared by flags the person running it typed on purpose.

/** Hard ceilings no flag can pass. Two halves of 100, never 200 at once: 200 headless browsers on one machine got the driver killed. */
export const CEILINGS = Object.freeze({
  chatsPerRun: 100,
  /** Chats in a plan: two runs of 100 (`--half 1`, then `--half 2`). */
  chatsPerPlan: 200,
  rounds: 12,
  answersPerRun: 600,
  concurrency: 16,
  rpm: 120,
  openPerMinute: 60,
  parts: 16,
});

/** What a run is when a flag is left out. No default reaches 30 chats. */
export const DEFAULTS = Object.freeze({
  chats: 20,
  rounds: 6,
  /** About what one answer of a six-turn chat cost on a production-sized prompt with claude-sonnet-5, thinking off. Read the provider's console after a run; this is only an estimate. */
  centsPerAnswer: 0.6,
  /** What the route books per answer before the model is asked: the most one answer can cost (pin yours with `worstCaseCents`). */
  worstCentsPerAnswer: 15,
  page: "/",
  route: "/api/agent/chat",
  parts: 4,
  concurrency: 8,
  rpm: 30,
  openPerMinute: 30,
  waitMinutes: 30,
});

/** The least an answer may be estimated at on a deployed site: a run can't be priced at nothing to slip under its cap. */
export const MIN_CENTS_PER_ANSWER = 0.1;

const BOOLEAN = new Set(["--owner-approved", "--dry-run", "--headed", "--help"]);
const VALUE = new Set([
  "--wave",
  "--base",
  "--page",
  "--route",
  "--chats",
  "--rounds",
  "--max-answers",
  "--cents-per-answer",
  "--worst-cents-per-answer",
  "--max-cents",
  "--half",
  "--parts",
  "--concurrency",
  "--rpm",
  "--open-per-minute",
  "--wait-minutes",
  "--selectors",
  "--playwright",
  "--timezone",
]);

/** The flags as given: `--name value` and bare `--name`, unknown ones reported. */
export function parseFlags(argv) {
  const values = new Map();
  const errors = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (BOOLEAN.has(arg)) values.set(arg, true);
    else if (VALUE.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) errors.push(`${arg} needs a value`);
      else values.set(arg, value);
      i += 1;
    } else errors.push(`unknown flag ${arg}`);
  }
  return { values, errors };
}

/** A host that is this machine: a run against it reaches a local server, which can run the fake provider for nothing. */
export function isLocalBase(base) {
  try {
    const host = new URL(base).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

/**
 * A number flag, read and held to its range. Out of range is refused (in
 * `report.errors`, naming what was given) AND clamped to the nearest value
 * allowed (in `report.clamped`): the cost printed before the refusal is
 * never priced on a value no run could have, like 99999 chats.
 */
function number(values, report, name, fallback, { min = 0, max = Infinity, integer = true } = {}) {
  const raw = values.get(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) {
    report.errors.push(`${name} must be ${integer ? "a whole number" : "a number"}, not "${raw}"`);
    return fallback;
  }
  if (n >= min && n <= max) return n;
  const used = n < min ? min : max;
  if (n < min) report.errors.push(`${name} is at least ${min}, not ${raw}`);
  else report.errors.push(`${name} is at most ${max}${name === "--chats" ? ` a run (two halves of ${max}: --half 1, then --half 2, never at once)` : ""}, not ${raw}`);
  report.clamped.push({ flag: name, given: raw, used });
  return used;
}

/** How many answers, and what they should cost: expected at the estimate, and at the most the route books. */
export function estimate({ chats, rounds, maxAnswers, centsPerAnswer, worstCentsPerAnswer }) {
  const answers = Math.min(maxAnswers, chats * rounds);
  return {
    answers,
    expectedCents: Math.round(answers * centsPerAnswer * 100) / 100,
    worstCents: Math.round(answers * worstCentsPerAnswer * 100) / 100,
  };
}

/**
 * THE RUN THESE FLAGS ASK FOR: its settings, its cost, what's wrong with the
 * flags (`errors`, never runnable) and why a real run won't start (`refusals`:
 * no owner's yes, no cap, a cost over the cap, no site, no wave).
 */
export function relaySettings(argv) {
  const { values, errors } = parseFlags(argv);
  const report = { errors, clamped: [] };
  const chats = number(values, report, "--chats", DEFAULTS.chats, { min: 1, max: CEILINGS.chatsPerRun });
  const rounds = number(values, report, "--rounds", DEFAULTS.rounds, { min: 1, max: CEILINGS.rounds });
  const maxAnswers = number(values, report, "--max-answers", Math.min(chats * rounds, CEILINGS.answersPerRun), { min: 1, max: CEILINGS.answersPerRun });
  const centsPerAnswer = number(values, report, "--cents-per-answer", DEFAULTS.centsPerAnswer, { min: 0, integer: false });
  const worstCentsPerAnswer = number(values, report, "--worst-cents-per-answer", DEFAULTS.worstCentsPerAnswer, { min: 0, integer: false });
  const maxCents = values.has("--max-cents") ? number(values, report, "--max-cents", null, { min: 0, integer: false }) : null;
  const half = values.has("--half") ? number(values, report, "--half", null, { min: 1, max: 2 }) : null;
  const settings = {
    wave: values.get("--wave") ?? null,
    base: values.get("--base") ?? null,
    page: values.get("--page") ?? DEFAULTS.page,
    route: values.get("--route") ?? DEFAULTS.route,
    chats,
    rounds,
    maxAnswers,
    centsPerAnswer,
    worstCentsPerAnswer,
    maxCents,
    half,
    parts: number(values, report, "--parts", DEFAULTS.parts, { min: 1, max: CEILINGS.parts }),
    concurrency: number(values, report, "--concurrency", DEFAULTS.concurrency, { min: 1, max: CEILINGS.concurrency }),
    rpm: number(values, report, "--rpm", DEFAULTS.rpm, { min: 1, max: CEILINGS.rpm }),
    openPerMinute: number(values, report, "--open-per-minute", DEFAULTS.openPerMinute, { min: 1, max: CEILINGS.openPerMinute }),
    waitMinutes: number(values, report, "--wait-minutes", DEFAULTS.waitMinutes, { min: 1, max: 120 }),
    selectors: values.get("--selectors") ?? null,
    playwright: values.get("--playwright") ?? null,
    timezone: values.get("--timezone") ?? null,
    ownerApproved: values.get("--owner-approved") === true,
    dryRun: values.get("--dry-run") === true,
    headed: values.get("--headed") === true,
    help: values.get("--help") === true,
  };
  if (settings.base !== null) {
    let url = null;
    try {
      url = new URL(settings.base);
    } catch {
      errors.push(`--base must be a site's address (https://staging.example.com), not "${settings.base}"`);
    }
    if (url && url.protocol !== "https:" && !isLocalBase(settings.base)) errors.push("--base must be https, unless it is this machine");
    if (url && centsPerAnswer < MIN_CENTS_PER_ANSWER && !isLocalBase(settings.base)) {
      errors.push(`--cents-per-answer is at least ${MIN_CENTS_PER_ANSWER} against a deployed site: a run there spends real money`);
    }
  }
  for (const [flag, value] of [["--page", settings.page], ["--route", settings.route]]) if (!value.startsWith("/")) errors.push(`${flag} is a path that starts with "/"`);

  const cost = estimate(settings);
  const refusals = [];
  if (!settings.ownerApproved) refusals.push("no --owner-approved: the owner has to say yes to this run, at this cap, before it starts (an agent never decides that)");
  if (settings.maxCents === null) refusals.push("no --max-cents: a run needs a hard cap in cents");
  else if (cost.expectedCents > settings.maxCents) refusals.push(`the expected cost (${cost.expectedCents}¢) is over --max-cents ${settings.maxCents}: fewer chats, fewer rounds or a lower --max-answers`);
  if (settings.base === null) refusals.push("no --base: the deployed site to ask (staging, never a guess)");
  if (settings.wave === null) refusals.push("no --wave: the folder holding plan.json (node plan.mjs writes it)");
  return { settings, cost, errors, refusals, clamped: report.clamped };
}

/** The lines printed before anything else. */
export function estimateLines({ settings, cost, clamped = [] }) {
  const cents = (n) => (n >= 100 ? `$${(n / 100).toFixed(2)}` : `${n}¢`);
  return [
    "Site assistant relay: every answer is asked through the site's own chat, and the site's own route pays for it.",
    ...(clamped.length > 0
      ? [`  Out of range, so refused below and priced here at the nearest allowed value: ${clamped.map((c) => `${c.flag} ${c.used}`).join(", ")}.`]
      : []),
    `  ${settings.chats} chats x ${settings.rounds} rounds, at most ${settings.maxAnswers} answers: ${cost.answers} answers.`,
    `  Expected cost: about ${cents(cost.expectedCents)} (at ${settings.centsPerAnswer}¢ an answer, --cents-per-answer).`,
    `  Worst case: ${cents(cost.worstCents)} (every answer at the ${settings.worstCentsPerAnswer}¢ the route books before asking).`,
    `  Cap: ${settings.maxCents === null ? "none given (--max-cents)" : `${cents(settings.maxCents)}; the driver stops before the estimate would pass it`}.`,
    "  The real bill is the provider's console, not this estimate: read it before and after.",
  ];
}

export const USAGE = `Usage: node relay.mjs --wave <dir> --base <https://staging.example.com> --owner-approved --max-cents <n> [options]

Costs money: every answer is the site's own model, called by the site's own route.
Run it only after the owner said yes to this many chats at this cap.

  --wave <dir>             the folder with plan.json (node plan.mjs writes it)
  --base <url>             the deployed site (https), or this machine (http://localhost:3000)
  --page <path>            the page that shows the chat (default ${DEFAULTS.page})
  --route <path>           the assistant's POST route (default ${DEFAULTS.route})
  --chats <n>              chats this run (default ${DEFAULTS.chats}, at most ${CEILINGS.chatsPerRun})
  --half <1|2>             of a plan of up to ${CEILINGS.chatsPerPlan}: chats 1-100 or 101-200, written to <wave>/half-<k>
  --rounds <n>             questions a chat (default ${DEFAULTS.rounds}, at most ${CEILINGS.rounds})
  --max-answers <n>        answers this run, at most (default chats x rounds, at most ${CEILINGS.answersPerRun})
  --cents-per-answer <x>   the estimate (default ${DEFAULTS.centsPerAnswer})
  --max-cents <n>          REQUIRED: the hard cap in cents
  --owner-approved         REQUIRED: the owner said yes to this run at this cap
  --dry-run                print the run and its cost, open nothing
  --parts <n>              question-writer slices (default ${DEFAULTS.parts})
  --concurrency <n>        questions in flight (default ${DEFAULTS.concurrency}, at most ${CEILINGS.concurrency})
  --rpm <n>                questions a minute (default ${DEFAULTS.rpm}, at most ${CEILINGS.rpm})
  --open-per-minute <n>    chats opened a minute (default ${DEFAULTS.openPerMinute})
  --wait-minutes <n>       how long to wait for a round's questions (default ${DEFAULTS.waitMinutes})
  --selectors <file.json>  the chat's selectors, over the AdminIgloo panel's
  --playwright <dir>       a folder whose node_modules has playwright (default: the kit's e2e folder)
  --timezone <tz>          the browsers' time zone
  --headed                 show the browsers`;
