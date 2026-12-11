import type { FeedbackPermission } from "./permissions.js";

/**
 * The feedback handlers' routes, as data (Tenancy 2a, 3.1). The package's own
 * tests call `handle` once per row and assert it routed to that kind and that
 * each example reaches its row lookup; the emitted isolation proof
 * (create-app, feature-isolation.test.ts) drives every row as another company
 * and expects not-found, or nothing of the first company, from each.
 *
 * Declared here, never imported from a shared package (2a D4): every feature
 * package carries the same structural shape.
 */
export interface FeedbackRoute<K extends string = string> {
  readonly kind: K;
  readonly method: "GET" | "POST";
  /** Relative to the handler's mount, e.g. "v1/admin/tickets/{ticket}/move". */
  readonly path: string;
  /** The permission `authorize` is asked for (private routes); null on public routes. */
  readonly permission: string | null;
  /** Query parameters to send: literal values, or a placeholder like "{ticket}". */
  readonly query?: Readonly<Record<string, string>>;
  /**
   * A minimal valid body for a POST: enough to get past the body's zod schema
   * to the row lookup. Placeholders allowed in string values. `{ multipart:
   * "file" }` is a file upload (the proof sends a one-pixel image).
   */
  readonly body?: unknown;
}

export type FeedbackAdminRouteKind =
  | "board"
  | "ticket-get"
  | "ticket-server-errors"
  | "ticket-create"
  | "ticket-update"
  | "events"
  | "people"
  | "messages"
  | "reply"
  | "assign"
  | "move"
  | "move-many"
  | "archive"
  | "unarchive"
  | "archive-done"
  | "read"
  | "columns"
  | "column-create"
  | "column-update"
  | "column-delete"
  | "columns-order"
  | "categories"
  | "category-create"
  | "category-update"
  | "category-delete"
  | "categories-order"
  | "epics"
  | "epic-create"
  | "epic-get"
  | "epic-update"
  | "epic-status"
  | "epic-tickets"
  | "epic-delete"
  | "keys"
  | "key-issue"
  | "key-revoke";

export type FeedbackPublicRouteKind = "config" | "upload" | "submit" | "thread" | "reply" | "capture-failure";

/** The permission each staff route asks for, as data (the tests read it back against the table). */
export const FEEDBACK_ADMIN_ROUTE_PERMISSIONS: Readonly<Record<FeedbackAdminRouteKind, FeedbackPermission>> = Object.freeze({
  board: "feedback.view",
  "ticket-get": "feedback.view",
  // The server errors behind a report (0.14.0) are part of the ticket: what
  // the host's findServerErrors returns, everyone who opens it sees.
  "ticket-server-errors": "feedback.view",
  // Filing a ticket and editing one are working the board, like moving one.
  "ticket-create": "feedback.manage",
  "ticket-update": "feedback.manage",
  // The trail is part of the ticket; the people are who the board can be
  // filtered by, so anyone who sees the board sees both.
  events: "feedback.view",
  people: "feedback.view",
  messages: "feedback.view",
  reply: "feedback.manage",
  assign: "feedback.manage",
  move: "feedback.manage",
  "move-many": "feedback.manage",
  archive: "feedback.manage",
  unarchive: "feedback.manage",
  "archive-done": "feedback.manage",
  // Opening a ticket IS reading it: the unread mark clears for whoever may
  // see the board, the way an inbox clears by looking.
  read: "feedback.view",
  // The columns as the board shows them: anyone who sees the board.
  columns: "feedback.view",
  "column-create": "feedback.settings.manage",
  "column-update": "feedback.settings.manage",
  "column-delete": "feedback.settings.manage",
  "columns-order": "feedback.settings.manage",
  categories: "feedback.view",
  "category-create": "feedback.settings.manage",
  "category-update": "feedback.settings.manage",
  "category-delete": "feedback.settings.manage",
  "categories-order": "feedback.settings.manage",
  // Epics (0.12.0) are working the board, on the board's own keys: anyone who
  // sees the board sees its epics; whoever works tickets changes them. (A
  // company whose plan has ended keeps reading them, and can't change them —
  // the plan gate refuses feedback.manage, never feedback.view.)
  epics: "feedback.view",
  "epic-get": "feedback.view",
  "epic-create": "feedback.manage",
  "epic-update": "feedback.manage",
  "epic-status": "feedback.manage",
  "epic-tickets": "feedback.manage",
  "epic-delete": "feedback.manage",
  // Even the list: a key's label and when it was made say which websites
  // carry the company's button, which is the settings holder's business.
  keys: "feedback.settings.manage",
  "key-issue": "feedback.settings.manage",
  "key-revoke": "feedback.settings.manage",
});

function freeze<T extends readonly FeedbackRoute[]>(routes: T): T {
  for (const route of routes) Object.freeze(route);
  return Object.freeze(routes) as T;
}

/**
 * Entities: `{ticket}` (a ticket on the company's board), `{column}` (one of
 * its columns), `{category}` (one of its categories), `{feedback-key}` (one
 * of its website keys); 0.11.0 adds the values the board's filters and the
 * ticket editor take: `{column-key}` and `{category-key}` (a column's and a
 * category's short name), `{assignee}` (the id of a person a ticket is
 * assigned to) and `{ticket-number}` (a number to search for); 0.12.0 adds
 * `{epic}` (one of its epics). A placeholder in the PATH means the route reads that
 * row (another company's → 404); one only in the body is a reference (any
 * answer below 500 that says nothing of the other company).
 */
export const FEEDBACK_ADMIN_ROUTES: readonly FeedbackRoute<FeedbackAdminRouteKind>[] = freeze([
  // The board WITH filters and a search (0.11.0): another company's category,
  // assignee and number must narrow this company's board to nothing of theirs.
  {
    kind: "board",
    method: "GET",
    path: "v1/admin/board",
    permission: "feedback.view",
    query: { archived: "1", q: "{ticket-number}", category: "{category-key}", assignee: "{assignee}", epic: "{epic}" },
  },
  { kind: "ticket-get", method: "GET", path: "v1/admin/tickets/{ticket}", permission: "feedback.view" },
  { kind: "ticket-server-errors", method: "GET", path: "v1/admin/tickets/{ticket}/server-errors", permission: "feedback.view" },
  {
    kind: "ticket-create",
    method: "POST",
    path: "v1/admin/tickets",
    permission: "feedback.manage",
    body: { title: "Isolation probe ticket", status: "{column-key}", category: "{category-key}", assigneeId: "{assignee}", epicId: "{epic}" },
  },
  {
    kind: "ticket-update",
    method: "POST",
    path: "v1/admin/tickets/{ticket}",
    permission: "feedback.manage",
    body: { title: "Isolation probe title", priority: "low", category: "{category-key}", assigneeId: "{assignee}", epicId: "{epic}" },
  },
  { kind: "events", method: "GET", path: "v1/admin/tickets/{ticket}/events", permission: "feedback.view" },
  { kind: "people", method: "GET", path: "v1/admin/people", permission: "feedback.view" },
  { kind: "messages", method: "GET", path: "v1/admin/tickets/{ticket}/messages", permission: "feedback.view" },
  { kind: "reply", method: "POST", path: "v1/admin/tickets/{ticket}/messages", permission: "feedback.manage", body: { body: "Isolation probe reply" } },
  { kind: "assign", method: "POST", path: "v1/admin/tickets/{ticket}/assign", permission: "feedback.manage", body: { assignee: "Probe" } },
  { kind: "move", method: "POST", path: "v1/admin/tickets/{ticket}/move", permission: "feedback.manage", body: { status: "in_progress" } },
  {
    kind: "move-many",
    method: "POST",
    path: "v1/admin/tickets/move",
    permission: "feedback.manage",
    body: { ticketIds: ["{ticket}"], status: "in_progress" },
  },
  { kind: "archive", method: "POST", path: "v1/admin/tickets/{ticket}/archive", permission: "feedback.manage", body: {} },
  { kind: "unarchive", method: "POST", path: "v1/admin/tickets/{ticket}/unarchive", permission: "feedback.manage", body: {} },
  { kind: "archive-done", method: "POST", path: "v1/admin/archive-done", permission: "feedback.manage", body: {} },
  { kind: "read", method: "POST", path: "v1/admin/tickets/{ticket}/read", permission: "feedback.view", body: {} },
  { kind: "columns", method: "GET", path: "v1/admin/columns", permission: "feedback.view" },
  {
    kind: "column-create",
    method: "POST",
    path: "v1/admin/columns",
    permission: "feedback.settings.manage",
    body: { key: "probe_column", label: "Probe column" },
  },
  { kind: "column-update", method: "POST", path: "v1/admin/columns/{column}", permission: "feedback.settings.manage", body: { label: "Renamed" } },
  // Its tickets (if any) go to the default "open" column every board starts with (0.11.0).
  {
    kind: "column-delete",
    method: "POST",
    path: "v1/admin/columns/{column}/delete",
    permission: "feedback.settings.manage",
    body: { moveTo: "open" },
  },
  { kind: "columns-order", method: "POST", path: "v1/admin/columns-order", permission: "feedback.settings.manage", body: { ids: ["{column}"] } },
  { kind: "categories", method: "GET", path: "v1/admin/categories", permission: "feedback.view" },
  {
    kind: "category-create",
    method: "POST",
    path: "v1/admin/categories",
    permission: "feedback.settings.manage",
    body: { key: "probe_category", label: "Probe category" },
  },
  {
    kind: "category-update",
    method: "POST",
    path: "v1/admin/categories/{category}",
    permission: "feedback.settings.manage",
    body: { label: "Renamed" },
  },
  {
    kind: "category-delete",
    method: "POST",
    path: "v1/admin/categories/{category}/delete",
    permission: "feedback.settings.manage",
    body: {},
  },
  {
    kind: "categories-order",
    method: "POST",
    path: "v1/admin/categories-order",
    permission: "feedback.settings.manage",
    body: { ids: ["{category}"] },
  },
  // Epics (0.12.0). Another company's epic in the path is "not found"; one of
  // its tickets put into this company's epic, or one of its people made the
  // owner, is refused before anything is written.
  { kind: "epics", method: "GET", path: "v1/admin/epics", permission: "feedback.view" },
  {
    kind: "epic-create",
    method: "POST",
    path: "v1/admin/epics",
    permission: "feedback.manage",
    body: { name: "Isolation probe epic", ownerId: "{assignee}" },
  },
  { kind: "epic-get", method: "GET", path: "v1/admin/epics/{epic}", permission: "feedback.view" },
  {
    kind: "epic-update",
    method: "POST",
    path: "v1/admin/epics/{epic}",
    permission: "feedback.manage",
    body: { name: "Isolation probe epic name", ownerId: "{assignee}" },
  },
  { kind: "epic-status", method: "POST", path: "v1/admin/epics/{epic}/status", permission: "feedback.manage", body: { status: "in_progress" } },
  {
    kind: "epic-tickets",
    method: "POST",
    path: "v1/admin/epics/{epic}/tickets",
    permission: "feedback.manage",
    body: { add: ["{ticket}"] },
  },
  { kind: "epic-delete", method: "POST", path: "v1/admin/epics/{epic}/delete", permission: "feedback.manage", body: {} },
  { kind: "keys", method: "GET", path: "v1/admin/keys", permission: "feedback.settings.manage" },
  { kind: "key-issue", method: "POST", path: "v1/admin/keys", permission: "feedback.settings.manage", body: { label: "Probe website" } },
  { kind: "key-revoke", method: "POST", path: "v1/admin/keys/{feedback-key}/revoke", permission: "feedback.settings.manage", body: {} },
] as const);

/**
 * The intake (what a reporter's widget calls). Entities: `{ticket-number}`
 * and `{ticket-token}` (a reporter's follow-up pair), body references only —
 * a reporter's thread is looked up by the pair INSIDE the company the request
 * names, so another company's pair is "not found".
 */
export const FEEDBACK_PUBLIC_ROUTES: readonly FeedbackRoute<FeedbackPublicRouteKind>[] = freeze([
  { kind: "config", method: "GET", path: "v1/config", permission: null },
  { kind: "upload", method: "POST", path: "v1/upload", permission: null, body: { multipart: "file" } },
  {
    kind: "submit",
    method: "POST",
    path: "v1/submit",
    permission: null,
    body: {
      description: "Isolation probe: a report from the proof.",
      priority: "low",
      clientMetadata: {
        browser: "Probe",
        os: "Probe",
        viewport: { width: 1, height: 1 },
        url: "http://localhost/probe",
        pathname: "/probe",
        clickTrail: [],
        sessionId: "probe",
        capturedAt: 0,
      },
    },
  },
  {
    kind: "thread",
    method: "POST",
    path: "v1/thread",
    permission: null,
    body: { ticketNumber: "{ticket-number}", ticketToken: "{ticket-token}" },
  },
  {
    kind: "reply",
    method: "POST",
    path: "v1/reply",
    permission: null,
    body: { ticketNumber: "{ticket-number}", ticketToken: "{ticket-token}", body: "Isolation probe reply" },
  },
  // A screenshot the widget couldn't take (0.15.0): reads no row, answers
  // 204 and hands a summary to the host's error log.
  {
    kind: "capture-failure",
    method: "POST",
    path: "v1/capture-failure",
    permission: null,
    body: { picture: "screen", reason: "error", pathname: "/probe", durationMs: 1 },
  },
] as const);
