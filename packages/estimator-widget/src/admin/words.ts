import { FILTER_EMPTY } from "./helpers.js";
import type { EstimateFilter } from "./types.js";

/**
 * WHAT THE OFFICE CALLS THEM (igloo upstream #16, from a client). A back
 * office that makes every price itself calls these "quotes", not "estimates",
 * and the staff screens said "estimate" everywhere: the list's heading and its
 * New button, "Back to estimates", the search field, the empty lists, the
 * settings title, the tax hints, the notices that name "Estimate settings",
 * and attributes a word swap can't reach (the list's `aria-label`, "Accepted
 * estimates").
 *
 * `noun` picks a whole set: "estimate" (the default, every word exactly as
 * before) or "quote". `words` then replaces any single one of them, for an
 * office whose words are its own. Both are plain data, so a server page can
 * pass them to these client components.
 *
 * The PUBLIC page keeps its name in both: "your estimate page" is the instant
 * estimate customers use, which a quote office may still have.
 */

export type EstimatorNoun = "estimate" | "quote";

export interface EstimatorAdminWords {
  /** The list's heading and <EstimatorAdmin>'s tab: "Estimates". */
  listTitle: string;
  /** The button that starts one, and the heading of one with no customer name yet: "New estimate". */
  newItem: string;
  /** The editor's way back to the list: "Back to estimates". */
  backToList: string;
  /** The list's search field, as a screen reader names it: "Search estimates". */
  search: string;
  /** "Loading estimates…". */
  loadingList: string;
  /** "Loading the estimate…". */
  loadingOne: string;
  /** For someone who may look but not change: "You can see this estimate. Your role can't change it." */
  readOnly: string;
  /** The list's `aria-label`. `{filter}` is the filter's name: "{filter} estimates" reads "Accepted estimates". */
  listLabel: string;
  /** A new business's empty list: its title. */
  emptyTitle: string;
  /** A new business's empty list: its sentence. */
  emptyText: string;
  /** Each filter's empty list ("No drafts. Start one with New estimate."). */
  empty: Readonly<Record<EstimateFilter, string>>;
  /** The settings screen's heading, and the name the server's notices give it: "Estimate settings". */
  settingsTitle: string;
  /** The sales tax field's hint once settings are saved. */
  taxHint: string;
  /** The sales tax field's hint on the first-run form. */
  taxHintFirstRun: string;
  /** The sales tax field's note while the rate was never saved. */
  taxNotSet: string;
  /** A product's "Show on your website" switch, when off. */
  staffOnlyProduct: string;
  /**
   * The first-run form's hint, its button, and what someone who can't save
   * reads instead. Unset (the default): chosen by whether saving opens the
   * public estimate page (`instantEstimatesEnabled`), which since estimator
   * 0.9 it doesn't until the owner switches it on.
   */
  getStartedHint?: string;
  getStartedSave?: string;
  notSavedReadOnly?: string;
  /**
   * The notices, by code, in place of the server's sentence (for example
   * `{ settings_not_saved: "Quotes can't be sent until you save your sales tax once." }`).
   * A code not named keeps the server's sentence, with "Estimate settings" in
   * it read as `settingsTitle`.
   */
  notices: Readonly<Partial<Record<string, string>>>;
}

/** Any of the words, for `words`: what isn't named keeps the noun's word. */
export type EstimatorAdminWordsInput = Partial<Omit<EstimatorAdminWords, "empty" | "notices">> & {
  empty?: Partial<Record<EstimateFilter, string>>;
  notices?: Partial<Record<string, string>>;
};

const ESTIMATE_WORDS: EstimatorAdminWords = Object.freeze({
  listTitle: "Estimates",
  newItem: "New estimate",
  backToList: "Back to estimates",
  search: "Search estimates",
  loadingList: "Loading estimates…",
  loadingOne: "Loading the estimate…",
  readOnly: "You can see this estimate. Your role can't change it.",
  listLabel: "{filter} estimates",
  emptyTitle: "No estimate requests yet",
  emptyText:
    "Once your estimate page is out there, customers price their own job in about a minute. Every request lands here with their answers and photos, ready to turn into a quote you send with one click.",
  empty: FILTER_EMPTY,
  settingsTitle: "Estimate settings",
  taxHint: "Added on top of every estimate and quote.",
  taxHintFirstRun: "Added on top of every estimate and quote. 0 if you don't charge tax.",
  taxNotSet: "Not set yet: enter the rate you charge. It's added on top of every estimate and quote.",
  staffOnlyProduct: "Off: only staff can put it on an estimate.",
  notices: Object.freeze({}),
});

const QUOTE_WORDS: EstimatorAdminWords = Object.freeze({
  listTitle: "Quotes",
  newItem: "New quote",
  backToList: "Back to quotes",
  search: "Search quotes",
  loadingList: "Loading quotes…",
  loadingOne: "Loading the quote…",
  readOnly: "You can see this quote. Your role can't change it.",
  listLabel: "{filter} quotes",
  emptyTitle: "No quote requests yet",
  emptyText: ESTIMATE_WORDS.emptyText,
  empty: Object.freeze({
    ...FILTER_EMPTY,
    drafts: "No drafts. Start one with New quote.",
    all: "No quotes yet. Share your estimate page, or start one with New quote.",
  }),
  settingsTitle: "Quote settings",
  taxHint: "Added on top of every quote.",
  taxHintFirstRun: "Added on top of every quote. 0 if you don't charge tax.",
  taxNotSet: "Not set yet: enter the rate you charge. It's added on top of every quote.",
  staffOnlyProduct: "Off: only staff can put it on a quote.",
  notices: Object.freeze({}),
});

/** The words for a noun (default "estimate", the screens as they always were), with any `words` over them. */
export function estimatorAdminWords(noun?: EstimatorNoun | null, words?: EstimatorAdminWordsInput | null): EstimatorAdminWords {
  const base = noun === "quote" ? QUOTE_WORDS : ESTIMATE_WORDS;
  if (!words) return base;
  const { empty, notices, ...rest } = words;
  const defined = Object.fromEntries(Object.entries(rest).filter(([, value]) => typeof value === "string")) as Partial<EstimatorAdminWords>;
  return {
    ...base,
    ...defined,
    empty: empty ? { ...base.empty, ...definedStrings(empty) } : base.empty,
    notices: notices ? { ...base.notices, ...definedStrings(notices) } : base.notices,
  };
}

function definedStrings<T extends Record<string, string | undefined>>(record: T): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => typeof value === "string")) as Record<string, string>;
}

/** The list's `aria-label` for a filter ("Accepted" → "Accepted quotes"). */
export function listLabelFor(words: Pick<EstimatorAdminWords, "listLabel">, filterLabel: string): string {
  return words.listLabel.split("{filter}").join(filterLabel);
}

const SERVER_SETTINGS_NAME = "Estimate settings";

/** A notice as the office reads it: the host's sentence for its code, else the server's, naming the settings as the office does. */
export function noticeText(notice: { code: string; message: string }, words: Pick<EstimatorAdminWords, "notices" | "settingsTitle">): string {
  const own = words.notices[notice.code];
  if (typeof own === "string") return own;
  return words.settingsTitle === SERVER_SETTINGS_NAME ? notice.message : notice.message.split(SERVER_SETTINGS_NAME).join(words.settingsTitle);
}

/** Props every staff screen takes for its words. */
export interface EstimatorWordsProps {
  /**
   * What the office calls these: "estimate" (default) or "quote". Changes the
   * staff screens' words, their `aria-label`s and the notices' name for the
   * settings page; nothing in the data or the addresses.
   */
  noun?: EstimatorNoun;
  /** Any single word, over the noun's (see `EstimatorAdminWords`). */
  words?: EstimatorAdminWordsInput;
}
