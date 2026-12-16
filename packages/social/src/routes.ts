import type { SocialPermission } from "./permissions.js";

/**
 * Every route of the posts screen's handler, as data (social 0.1). The
 * package tests read it back, and a companies project's isolation proof
 * (create-app) drives every row as another company.
 */
export interface SocialRoute<K extends string = string> {
  readonly kind: K;
  readonly method: "GET" | "POST";
  /** Relative to the handler's mount, e.g. "v1/admin/posts/{post}/skip". */
  readonly path: string;
  readonly permission: SocialPermission;
  readonly query?: Readonly<Record<string, string>>;
  /** The smallest body the route accepts. Placeholders allowed in string values. */
  readonly body?: unknown;
}

export type SocialAdminRouteKind =
  | "list"
  | "compose"
  | "approve"
  | "edit"
  | "posted"
  | "skip"
  | "look"
  | "media"
  | "cards"
  | "day"
  | "approved"
  | "card-formats"
  | "calendar"
  | "preferences"
  | "metrics"
  | "results";

export const SOCIAL_ADMIN_ROUTE_PERMISSIONS: Readonly<Record<SocialAdminRouteKind, SocialPermission>> = {
  list: "social.view",
  compose: "social.manage",
  approve: "social.manage",
  edit: "social.manage",
  posted: "social.manage",
  skip: "social.manage",
  look: "social.manage",
  media: "social.manage",
  cards: "social.manage",
  day: "social.manage",
  approved: "social.view",
  "card-formats": "social.view",
  calendar: "social.view",
  // A person's own choices for the screen (the platforms they see): anyone who may look keeps their own.
  preferences: "social.view",
  metrics: "social.manage",
  results: "social.view",
};

function freeze<T extends readonly SocialRoute[]>(routes: T): T {
  for (const route of routes) Object.freeze(route);
  return Object.freeze(routes) as T;
}

/**
 * Entities: `{post}` (one of the company's drafts, on one platform). A
 * placeholder in the PATH means the route reads that row: another company's
 * is "not found". One in the BODY (approve's ids) is only ever matched inside
 * the company in the path, so another company's id changes nothing.
 */
export const SOCIAL_ADMIN_ROUTES: readonly SocialRoute<SocialAdminRouteKind>[] = freeze([
  // The queue as the page shows it: today, earlier drafts, ready to post, history.
  { kind: "list", method: "GET", path: "v1/admin/posts", permission: "social.view" },
  // A post from the person's own facts: one draft per platform.
  { kind: "compose", method: "POST", path: "v1/admin/compose", permission: "social.manage", body: { facts: "Isolation probe: open on Saturdays.", link: "" } },
  { kind: "approve", method: "POST", path: "v1/admin/approve", permission: "social.manage", body: { ids: ["{post}"] } },
  { kind: "edit", method: "POST", path: "v1/admin/posts/{post}", permission: "social.manage", body: { text: "Isolation probe", hook: "Isolation probe", firstComment: null } },
  { kind: "posted", method: "POST", path: "v1/admin/posts/{post}/posted", permission: "social.manage", body: { url: "https://example.com/isolation-probe" } },
  { kind: "skip", method: "POST", path: "v1/admin/posts/{post}/skip", permission: "social.manage", body: {} },
  // A post's pictures in another of the app's looks: every platform of it not yet posted or skipped (social 0.6).
  { kind: "look", method: "POST", path: "v1/admin/posts/{post}/look", permission: "social.manage", body: { look: "isolation-probe" } },
  // A person's own photo or video as the draft's media, the app having stored it (social 0.8); the drawn cards are kept.
  {
    kind: "media",
    method: "POST",
    path: "v1/admin/posts/{post}/media",
    permission: "social.manage",
    body: { media: { url: "https://example.com/isolation-probe.mp4", width: 1080, height: 1920, isVideo: true, durationSeconds: 12 } },
  },
  // The drawn cards back in place of the person's own photo or video (social 0.8): nothing to do on a draft showing its cards.
  { kind: "cards", method: "POST", path: "v1/admin/posts/{post}/cards", permission: "social.manage", body: {} },
  // A post planned for another day (social 0.10): every platform of it not yet posted or skipped moves together.
  { kind: "day", method: "POST", path: "v1/admin/posts/{post}/day", permission: "social.manage", body: { day: "{day}" } },
  // The posting session's list: every approved post with what to paste and attach.
  { kind: "approved", method: "GET", path: "v1/admin/approved", permission: "social.view" },
  // Every card format, as samples, in the company's own brand.
  { kind: "card-formats", method: "GET", path: "v1/admin/card-formats", permission: "social.view" },
  // Every post on a run of days, for the calendar (social 0.10): this week when no days are given.
  { kind: "calendar", method: "GET", path: "v1/admin/calendar", permission: "social.view" },
  // What this person chose for the screen (social 0.10): the platforms they see, the calendar's view.
  { kind: "preferences", method: "POST", path: "v1/admin/preferences", permission: "social.view", body: { hidden: ["x"] } },
  // The platform's own numbers for a posted platform, read at 24 hours or 7 days (social 0.11).
  { kind: "metrics", method: "POST", path: "v1/admin/posts/{post}/metrics", permission: "social.manage", body: { at: "24h", reach: 120, likes: 9 } },
  // What worked: the posts that went out lately, with their numbers and the app's own (social 0.11).
  { kind: "results", method: "GET", path: "v1/admin/results", permission: "social.view" },
] as const);
