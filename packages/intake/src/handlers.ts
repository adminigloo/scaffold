import type { IntakeAiOptions } from "./ai.js";
import { createIntake, type Intake, type IntakeWords } from "./engine.js";
import { IntakeError } from "./errors.js";
import type { IntakePermission } from "./permissions.js";
import { INTAKE_ADMIN_ROUTE_PERMISSIONS, type IntakeAdminRouteKind } from "./routes.js";
import type { IntakeTarget } from "./target.js";
import { ROW_STATUSES, type IntakeDb, type IntakeRowStatus } from "./types.js";

/**
 * THE INTAKE SCREEN'S HANDLER, mounted by the app at any base path with a
 * catch-all route:
 *
 *   // app/api/app/[company]/imports/[...path]/route.ts
 *   const { handle } = createIntakeHandlers({ db, targets, resolveTenant, authorize, ai });
 *   export { handle as GET, handle as POST };
 *
 * Every route asks `authorize(req, permission, tenantId)` for its one key
 * (INTAKE_ADMIN_ROUTE_PERMISSIONS): `false` is 403, a `Response` (a host's
 * 401) is returned as it is, `true` or `{ userId }` passes. An upload, issue
 * or rule named in the path is read INSIDE the company the request resolved
 * to: another company's is "not found". POSTs from another site are refused.
 * No CORS. No tRPC: the routes are data (routes.ts), the handler is plain
 * Request → Response.
 *
 * THE AI IS ASKED ONLY WHEN THE HOST SAYS SO, per request: `ai.mayUseAi`
 * (the company's own switch) must answer a literal true; a throw is a no.
 */

export type IntakeAuthorizeResult = boolean | { userId?: string | number | null } | Response;

export interface IntakeHandlerAiOptions extends IntakeAiOptions {
  /** May this company's files be sent to the model right now? Fail closed: a throw or anything but `true` sends nothing. */
  readonly mayUseAi: (tenantId: string, req: Request) => boolean | Promise<boolean>;
}

export interface CreateIntakeHandlersOptions {
  readonly db: IntakeDb;
  readonly targets: readonly IntakeTarget[];
  /** A fixed business (one business). Pass this or `resolveTenant`. */
  readonly tenantId?: string;
  readonly resolveTenant?: (req: Request) => string | null | Promise<string | null>;
  readonly authorize: (req: Request, permission: IntakePermission, tenantId: string) => IntakeAuthorizeResult | Promise<IntakeAuthorizeResult>;
  readonly ai?: IntakeHandlerAiOptions;
  /** The most a request body may be, in bytes. Default 12 MB (a 10-million-character CSV in JSON). */
  readonly maxBodyBytes?: number;
  readonly maxRows?: number;
  readonly onError?: (error: unknown, context: { tenantId: string | null; route: string }) => void;
  readonly now?: () => Date;
  /** Your own words for what the package says to a person (see `createIntake`). */
  readonly words?: IntakeWords;
}

/** COPIED FROM @adminigloo/customers' admin-handlers.ts (isCrossSiteRequest); change both or neither. */
export function isCrossSiteRequest(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null) {
    const verdict = site.trim().toLowerCase();
    return !(verdict === "same-origin" || verdict === "none");
  }
  const origin = req.headers.get("origin");
  if (origin !== null && origin.trim().toLowerCase() === "null") return true;
  const claimedFrom = origin ?? req.headers.get("referer");
  if (claimedFrom) {
    const host = (value: string) => {
      try {
        return new URL(value).host.toLowerCase();
      } catch {
        return null;
      }
    };
    const from = host(claimedFrom);
    if (!from) return true;
    const forwarded = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    return !(from === host(req.url) || (forwarded !== undefined && forwarded !== "" && from === forwarded));
  }
  for (const name of req.headers.keys()) {
    if (name.toLowerCase().startsWith("sec-fetch-")) return true;
  }
  return false;
}

class HttpRefusal extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const NOT_HERE = "That isn't here.";
const INTERNAL = "Something went wrong. Please try again.";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" } });
}

function failure(error: unknown): Response {
  if (error instanceof HttpRefusal) return json({ error: { code: error.code, message: error.message } }, error.status);
  if (error instanceof IntakeError) return json({ error: { code: error.type, ...error.toJSON() } }, error.status);
  return json({ error: { code: "internal", message: INTERNAL } }, 500);
}

function expected(error: unknown): boolean {
  return error instanceof HttpRefusal || (error instanceof IntakeError && error.type !== "COMMIT_FAILED");
}

/** COPIED FROM @adminigloo/customers' admin-handlers.ts (readBodyCapped); change both or neither. */
async function readBodyCapped(req: Request, cap: number): Promise<Uint8Array> {
  const tooLarge = () => new HttpRefusal("FILE_TOO_LARGE", 413, "That's too much to send at once. Split the file and upload the parts.");
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\s*\d+\s*$/.test(declared) && Number(declared) > cap) throw tooLarge();
  const body = req.body;
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > cap) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      parts.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

async function readJson(req: Request, cap: number): Promise<Record<string, unknown>> {
  const text = new TextDecoder().decode(await readBodyCapped(req, cap));
  if (text.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpRefusal("INVALID_INPUT", 400, "Expected a JSON body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpRefusal("INVALID_INPUT", 400, "Expected a JSON object.");
  return parsed as Record<string, unknown>;
}

function segmentsAfter(pathname: string, marker: string): string[] | null {
  const path = pathname.replace(/\/+$/, "");
  const at = path.lastIndexOf(marker);
  if (at < 0) return null;
  const parts = path
    .slice(at + marker.length)
    .split("/")
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return "";
      }
    });
  return parts.some((part) => part === "") ? null : parts;
}

/** A table's own entry only: "constructor", "toString" or "__proto__" in a path is not a route. */
function ownEntry<T>(table: Readonly<Record<string, T>>, name: string): T | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

/** Which route a request is, and the id in its path. */
export function matchIntakeRoute(method: string, pathname: string): { kind: IntakeAdminRouteKind; id: string | null } | null {
  const parts = segmentsAfter(pathname, "/v1/admin/");
  if (!parts) return null;
  const [a, b, c] = parts;
  const n = parts.length;
  if (method === "GET") {
    if (n === 1 && a === "targets") return { kind: "targets", id: null };
    if (n === 1 && a === "uploads") return { kind: "uploads-list", id: null };
    if (n === 2 && a === "uploads") return { kind: "upload-get", id: b! };
    if (n === 3 && a === "uploads" && c === "issues") return { kind: "upload-issues", id: b! };
    if (n === 3 && a === "uploads" && c === "rows") return { kind: "upload-rows", id: b! };
    if (n === 3 && a === "uploads" && c === "deferred.csv") return { kind: "upload-deferred-csv", id: b! };
    if (n === 1 && a === "rules") return { kind: "rules-list", id: null };
    return null;
  }
  if (method !== "POST") return null;
  if (n === 1 && a === "uploads") return { kind: "upload-create", id: null };
  if (n === 3 && a === "uploads") {
    const kinds: Record<string, IntakeAdminRouteKind> = {
      escalate: "upload-escalate",
      commit: "upload-commit",
      corrections: "upload-corrections",
      exclude: "upload-exclude",
      recheck: "upload-recheck",
    };
    const kind = ownEntry(kinds, c!);
    return kind ? { kind, id: b! } : null;
  }
  if (n === 3 && a === "issues") {
    const kinds: Record<string, IntakeAdminRouteKind> = { accept: "issue-accept", reject: "issue-reject", "source-fix": "issue-source-fix" };
    const kind = ownEntry(kinds, c!);
    return kind ? { kind, id: b! } : null;
  }
  if (n === 3 && a === "rules" && c === "remove") return { kind: "rule-remove", id: b! };
  return null;
}

function tableOf(body: Record<string, unknown>): { csv?: string; table?: { headers: unknown[]; rows: unknown[][] } } {
  if (typeof body["csv"] === "string") return { csv: body["csv"] };
  const table = body["table"];
  if (table && typeof table === "object" && Array.isArray((table as { headers?: unknown }).headers) && Array.isArray((table as { rows?: unknown }).rows)) {
    const rows = (table as { rows: unknown[] }).rows;
    if (rows.every((r) => Array.isArray(r))) return { table: { headers: (table as { headers: unknown[] }).headers, rows: rows as unknown[][] } };
  }
  throw new HttpRefusal("INVALID_INPUT", 400, "Choose a file to upload.");
}

export interface IntakeHandlers {
  handle: (req: Request) => Promise<Response>;
  /** The engine the handler runs, for the host's own server code (same db, same targets). */
  readonly intake: Intake;
}

export function createIntakeHandlers(options: CreateIntakeHandlersOptions): IntakeHandlers {
  if (!options.tenantId && !options.resolveTenant) throw new Error("createIntakeHandlers: pass tenantId or resolveTenant");
  if (typeof options.authorize !== "function") throw new Error("createIntakeHandlers: pass authorize (your permission check)");
  const intake = createIntake({
    db: options.db,
    targets: options.targets,
    ...(options.ai ? { ai: options.ai } : {}),
    ...(options.maxRows !== undefined ? { maxRows: options.maxRows } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.words ? { words: options.words } : {}),
  });
  const cap = options.maxBodyBytes ?? 12 * 1024 * 1024;
  const report = (error: unknown, tenantId: string | null, route: string) => {
    try {
      if (options.onError) options.onError(error, { tenantId, route });
      else console.error("[@adminigloo/intake] unexpected error", { tenantId, route }, error);
    } catch {
      /* never let a reporter break an answer */
    }
  };
  const notFound = () => new HttpRefusal("NOT_FOUND", 404, NOT_HERE);

  async function tenantMayUseAi(tenantId: string, req: Request): Promise<boolean> {
    if (!options.ai || typeof options.ai.mayUseAi !== "function") return false;
    try {
      return (await options.ai.mayUseAi(tenantId, req)) === true;
    } catch {
      return false;
    }
  }

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const route = matchIntakeRoute(req.method, url.pathname);
    if (!route) return failure(notFound());
    if (req.method === "POST" && isCrossSiteRequest(req)) return failure(new HttpRefusal("cross_site", 403, "This request came from another site, so it was refused."));
    let tenantId: string | null = null;
    try {
      tenantId = options.resolveTenant ? await options.resolveTenant(req) : (options.tenantId ?? null);
      if (!tenantId) return failure(notFound());
      const scoped: string = tenantId;
      const verdict = await options.authorize(req, INTAKE_ADMIN_ROUTE_PERMISSIONS[route.kind], scoped);
      if (verdict instanceof Response) return verdict;
      if (!verdict) return failure(new HttpRefusal("forbidden", 403, "You don't have permission to do that."));
      const userId = typeof verdict === "object" && verdict.userId !== undefined && verdict.userId !== null ? String(verdict.userId) : null;
      /** A second key, asked only when the body wants more than the route's own. Never answers with a Response. */
      const also = async (permission: IntakePermission): Promise<boolean> => {
        try {
          const second = await options.authorize(req, permission, scoped);
          return second === true || (typeof second === "object" && second !== null && !(second instanceof Response));
        } catch {
          return false;
        }
      };
      const id = route.id ?? "";
      switch (route.kind) {
        case "targets":
          return json({
            targets: intake.targets.map((t) => ({
              key: t.key,
              label: t.label,
              commitMode: t.commitMode,
              extras: t.extras,
              rowKey: t.rowKey,
              fields: t.fields.map((f) => ({
                key: f.key,
                label: f.label,
                type: f.type,
                required: Boolean(f.required),
                aliases: f.aliases ?? [],
                ...(f.enumValues ? { enumValues: f.enumValues.map((c) => ({ value: c.value, label: c.label })) } : {}),
              })),
            })),
          });
        case "uploads-list": {
          const targetKey = url.searchParams.get("targetKey");
          const limit = Number(url.searchParams.get("limit") ?? "50");
          return json({ uploads: await intake.listUploads({ tenantId: scoped, ...(targetKey ? { targetKey } : {}), limit: Number.isFinite(limit) ? limit : 50 }) });
        }
        case "upload-create": {
          const body = await readJson(req, cap);
          if (typeof body["targetKey"] !== "string") throw new HttpRefusal("INVALID_INPUT", 400, "Choose what you're importing.");
          const summary = await intake.upload({
            tenantId: scoped,
            targetKey: body["targetKey"],
            fileName: typeof body["fileName"] === "string" ? body["fileName"] : "",
            ...tableOf(body),
            userId,
          });
          return json({ upload: summary }, 201);
        }
        case "upload-get": {
          const upload = await intake.getUpload({ tenantId: scoped, uploadId: id });
          if (!upload) throw notFound();
          return json({ upload });
        }
        case "upload-issues":
          return json({ issues: await intake.listIssues({ tenantId: scoped, uploadId: id, includeResolved: url.searchParams.get("includeResolved") === "1" }) });
        case "upload-rows": {
          const status = url.searchParams.get("status");
          if (status !== null && !(ROW_STATUSES as readonly string[]).includes(status)) throw new HttpRefusal("INVALID_INPUT", 400, "That isn't a row status.");
          const offset = Number(url.searchParams.get("offset") ?? "0");
          const limit = Number(url.searchParams.get("limit") ?? "100");
          return json({
            rows: await intake.listRows({
              tenantId: scoped,
              uploadId: id,
              ...(status ? { status: status as IntakeRowStatus } : {}),
              offset: Number.isFinite(offset) ? offset : 0,
              limit: Number.isFinite(limit) ? limit : 100,
            }),
          });
        }
        case "upload-escalate":
          await readJson(req, cap);
          return json(await intake.escalateIssues({ tenantId: scoped, uploadId: id, mayUseAi: await tenantMayUseAi(scoped, req), userId }));
        case "upload-commit":
          await readJson(req, cap);
          return json(await intake.commitUpload({ tenantId: scoped, uploadId: id, userId }));
        case "upload-corrections": {
          const body = await readJson(req, cap);
          const input = tableOf(body);
          // Importing the rows that now pass is a commit, and asking the AI is a review: each needs its own key too.
          const mayCommit = await also("intake.commit");
          const mayAsk = (await also("intake.review")) && (await tenantMayUseAi(scoped, req));
          return json(
            await intake.reuploadCorrections({
              tenantId: scoped,
              uploadId: id,
              ...input,
              fileName: typeof body["fileName"] === "string" ? body["fileName"] : "",
              mayUseAi: mayAsk,
              commit: mayCommit,
              userId,
            }),
          );
        }
        case "upload-exclude": {
          const body = await readJson(req, cap);
          const rows = body["rowIndexes"];
          if (!Array.isArray(rows) || rows.length === 0 || rows.length > 50_000 || !rows.every((n) => Number.isInteger(n) && (n as number) >= 0)) {
            throw new HttpRefusal("INVALID_INPUT", 400, "Choose the rows to leave out.");
          }
          return json({ upload: await intake.excludeRows({ tenantId: scoped, uploadId: id, rowIndexes: rows as number[], userId }) });
        }
        case "upload-recheck":
          await readJson(req, cap);
          return json({ upload: await intake.recheck({ tenantId: scoped, uploadId: id, userId }) });
        case "upload-deferred-csv": {
          const csv = await intake.exportDeferredCsv({ tenantId: scoped, uploadId: id });
          return new Response(csv, {
            status: 200,
            headers: {
              "cache-control": "no-store",
              "content-type": "text/csv; charset=utf-8",
              "content-disposition": `attachment; filename="rows-to-fix-${id.slice(0, 12)}.csv"`,
            },
          });
        }
        case "issue-accept": {
          const body = await readJson(req, cap);
          const remember = body["remember"] === true;
          if (remember && !(await also("intake.rules.manage"))) {
            throw new HttpRefusal("forbidden", 403, "Remembering a fix for every later file needs permission to manage import rules.");
          }
          return json(
            await intake.acceptProposal({
              tenantId: scoped,
              issueId: id,
              remember,
              ...(body["proposal"] !== undefined ? { proposal: body["proposal"] } : {}),
              userId,
            }),
          );
        }
        case "issue-reject": {
          const body = await readJson(req, cap);
          return json(await intake.rejectProposal({ tenantId: scoped, issueId: id, ...(typeof body["note"] === "string" ? { note: body["note"] } : {}), userId }));
        }
        case "issue-source-fix": {
          const body = await readJson(req, cap);
          return json(
            await intake.markNeedsSourceFix({
              tenantId: scoped,
              issueId: id,
              ...(typeof body["instructions"] === "string" ? { instructions: body["instructions"] } : {}),
              userId,
            }),
          );
        }
        case "rules-list": {
          const targetKey = url.searchParams.get("targetKey");
          return json({ rules: await intake.listRules({ tenantId: scoped, ...(targetKey ? { targetKey } : {}) }) });
        }
        case "rule-remove":
          await readJson(req, cap);
          if (!(await intake.removeRule({ tenantId: scoped, ruleId: id }))) throw notFound();
          return json({ removed: true });
        default:
          // Every kind is handled above; a kind this switch doesn't know is not a route.
          throw notFound();
      }
    } catch (error) {
      if (!expected(error)) report(error, tenantId, route.kind);
      return failure(error);
    }
  }

  return { handle, intake };
}
