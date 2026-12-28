import { afterEach, describe, expect, it } from "vitest";
import { IntakeError, parseIntakeError } from "../errors.js";
import { createIntakeHandlers, matchIntakeRoute, type IntakeAuthorizeResult } from "../handlers.js";
import { intakePermissions, type IntakePermission } from "../permissions.js";
import { INTAKE_ADMIN_ROUTE_PERMISSIONS, INTAKE_ADMIN_ROUTES } from "../routes.js";
import { closeAll, csv, fakeProvider, freshDb, hostStore, optionsTarget, STOCK_HEADERS, stockTarget, tenant } from "./fixtures.js";

afterEach(closeAll);

const BASE = "https://app.test/api/app/imports/";

function request(method: "GET" | "POST", path: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(BASE + path, {
    method,
    headers: { "sec-fetch-site": "same-origin", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

interface Setup {
  handle: (req: Request) => Promise<Response>;
  asked: IntakePermission[];
  grant: Set<IntakePermission>;
  tenantRef: { id: string };
  allowAi: { value: boolean | "throw" };
}

async function setup(options: { ai?: ReturnType<typeof fakeProvider> } = {}): Promise<Setup & { intake: ReturnType<typeof createIntakeHandlers>["intake"] }> {
  const db = await freshDb();
  const asked: IntakePermission[] = [];
  const grant = new Set<IntakePermission>(Object.keys(intakePermissions) as IntakePermission[]);
  const tenantRef = { id: tenant() };
  const allowAi: { value: boolean | "throw" } = { value: true };
  const handlers = createIntakeHandlers({
    db,
    targets: [stockTarget(hostStore()), optionsTarget(hostStore())],
    resolveTenant: () => tenantRef.id,
    authorize: (_req, permission): IntakeAuthorizeResult => {
      asked.push(permission);
      return grant.has(permission) ? { userId: "u-1" } : false;
    },
    ...(options.ai
      ? {
          ai: {
            provider: options.ai,
            mayUseAi: () => {
              if (allowAi.value === "throw") throw new Error("switch unreadable");
              return allowAi.value;
            },
          },
        }
      : {}),
    onError: () => undefined,
  });
  return { handle: handlers.handle, intake: handlers.intake, asked, grant, tenantRef, allowAi };
}

describe("the route table drives the handler", () => {
  it("every row routes to its kind and asks exactly its permission", () => {
    expect(INTAKE_ADMIN_ROUTES.map((r) => r.kind).sort()).toEqual(Object.keys(INTAKE_ADMIN_ROUTE_PERMISSIONS).sort());
    for (const route of INTAKE_ADMIN_ROUTES) {
      const path = `/api/app/imports/${route.path.replace(/\{[a-z-]+\}/g, "x1")}`;
      expect(matchIntakeRoute(route.method, path), route.kind).toEqual({ kind: route.kind, id: route.path.includes("{") && !route.path.endsWith("uploads") ? "x1" : null });
      expect(route.permission).toBe(INTAKE_ADMIN_ROUTE_PERMISSIONS[route.kind]);
      expect(Object.keys(intakePermissions)).toContain(route.permission);
    }
    expect(matchIntakeRoute("DELETE", "/api/v1/admin/uploads")).toBeNull();
    expect(matchIntakeRoute("POST", "/api/v1/admin/uploads/x/explode")).toBeNull();
  });

  it("each row's example reaches its row lookup: another company's ids are not found", async () => {
    const s = await setup();
    const owner = s.tenantRef.id;
    const created = await s.handle(request("POST", "v1/admin/uploads", { targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]) }));
    expect(created.status).toBe(201);
    const uploadId = ((await created.json()) as { upload: { id: string } }).upload.id;
    const [issue] = await s.intake.listIssues({ tenantId: owner, uploadId });
    s.tenantRef.id = tenant();
    for (const route of INTAKE_ADMIN_ROUTES.filter((r) => /\{(upload|issue|rule)\}/.test(r.path))) {
      const path = route.path.replace("{upload}", uploadId).replace("{issue}", issue!.id).replace("{rule}", "rule_x");
      const query = route.query ? `?${new URLSearchParams(route.query as Record<string, string>).toString()}` : "";
      const res = await s.handle(request(route.method, path + query, route.method === "POST" ? route.body : undefined));
      expect(res.status, `${route.kind} as another company`).toBe(404);
    }
  });
});

describe("authorize, cross-site and errors", () => {
  it("false is 403, a Response passes through, a cross-site POST is refused before anything", async () => {
    const s = await setup();
    s.grant.delete("intake.commit");
    expect((await s.handle(request("POST", "v1/admin/uploads/abc/commit", {}))).status).toBe(403);
    expect(s.asked.at(-1)).toBe("intake.commit");

    const handlers = createIntakeHandlers({
      db: await freshDb(),
      targets: [stockTarget(hostStore())],
      tenantId: "solo",
      authorize: () => new Response("sign in", { status: 401 }),
    });
    expect((await handlers.handle(request("GET", "v1/admin/uploads"))).status).toBe(401);

    s.asked.length = 0;
    const cross = await s.handle(request("POST", "v1/admin/uploads", { targetKey: "product_stock", csv: "a\n1\n" }, { "sec-fetch-site": "cross-site" }));
    expect(cross.status).toBe(403);
    expect(s.asked).toEqual([]);
  });

  it("an IntakeError goes out as { error: { code, type, message, …details } } with its status", async () => {
    const s = await setup();
    const file = csv(["Product", "Position", "Option", "Value"], ["P1", "1", "Color", "Sage"], ["P1", "2", "Size", "M"], ["P1", "3", "Material", "Canvas"], ["P1", "4", "Style", "Crew"]);
    const created = await s.handle(request("POST", "v1/admin/uploads", { targetKey: "product_options", fileName: "options.csv", csv: file }));
    const { upload } = (await created.json()) as { upload: { id: string; status: string } };
    expect(upload.status).toBe("needs_review");
    const blocked = await s.handle(request("POST", `v1/admin/uploads/${upload.id}/commit`, {}));
    expect(blocked.status).toBe(409);
    const body = (await blocked.json()) as { error: { code: string } };
    expect(body.error.code).toBe("BATCH_BLOCKED");
    expect(parseIntakeError(body)).toMatchObject({ type: "BATCH_BLOCKED", uploadId: upload.id, blocking: [expect.objectContaining({ kind: "invariant_violation" })] });

    const unknown = await s.handle(request("POST", "v1/admin/uploads", { targetKey: "nope", csv: "a\n1\n" }));
    expect(unknown.status).toBe(400);
    expect(parseIntakeError(await unknown.json())).toMatchObject({ type: "TARGET_UNKNOWN" });

    const csvRes = await s.handle(request("GET", `v1/admin/uploads/${upload.id}/deferred.csv`));
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    expect(await csvRes.text()).toContain("_how_to_fix");
  });

  it("parseIntakeError reads every shape, and nothing else", () => {
    const error = new IntakeError("STATUS_CONFLICT", "busy", { uploadId: "u", status: "committing" });
    const payload = { type: "STATUS_CONFLICT", message: "busy", uploadId: "u", status: "committing" };
    expect(parseIntakeError(error)).toEqual(payload);
    expect(parseIntakeError(JSON.stringify(error))).toEqual(payload);
    expect(parseIntakeError(new Error(JSON.stringify(error)))).toEqual(payload);
    expect(parseIntakeError({ error: { code: "STATUS_CONFLICT", ...payload } })).toMatchObject(payload);
    expect(parseIntakeError(new Error("plain"))).toBeNull();
    expect(parseIntakeError({ type: "SOMETHING_ELSE", message: "x" })).toBeNull();
    expect(parseIntakeError("not json")).toBeNull();
    expect(error.status).toBe(409);
  });
});

describe("the AI from the handler: only when the host's switch says yes", () => {
  it("mayUseAi false or throwing sends nothing; true sends; remember needs the rules key", async () => {
    const fake = fakeProvider((p) => JSON.stringify({ kind: "map_value", field: "grade", raw: p.problem.value, value: "premium" }));
    const s = await setup({ ai: fake });
    const created = await s.handle(request("POST", "v1/admin/uploads", { targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "Deluxe", ""]) }));
    const uploadId = ((await created.json()) as { upload: { id: string } }).upload.id;

    for (const value of [false, "throw"] as const) {
      s.allowAi.value = value;
      const res = await s.handle(request("POST", `v1/admin/uploads/${uploadId}/escalate`, {}));
      expect(await res.json()).toMatchObject({ mayUseAi: false, calls: 0 });
    }
    expect(fake.calls()).toBe(0);

    s.allowAi.value = true;
    const sent = await s.handle(request("POST", `v1/admin/uploads/${uploadId}/escalate`, {}));
    expect(await sent.json()).toMatchObject({ mayUseAi: true, calls: 1, outcomes: { applyable: 1 } });
    expect(fake.calls()).toBe(1);

    const [issue] = await s.intake.listIssues({ tenantId: s.tenantRef.id, uploadId });
    s.grant.delete("intake.rules.manage");
    const refused = await s.handle(request("POST", `v1/admin/issues/${issue!.id}/accept`, { remember: true }));
    expect(refused.status).toBe(403);
    s.grant.add("intake.rules.manage");
    const accepted = await s.handle(request("POST", `v1/admin/issues/${issue!.id}/accept`, { remember: true }));
    expect(await accepted.json()).toMatchObject({ remembered: true, issue: { status: "resolved", decidedBy: "u-1" } });
    const rules = await s.handle(request("GET", "v1/admin/rules"));
    expect(((await rules.json()) as { rules: unknown[] }).rules).toHaveLength(1);
  });

  it("corrections import the newly-ready rows only for a caller who may commit", async () => {
    const s = await setup();
    const created = await s.handle(
      request("POST", "v1/admin/uploads", { targetKey: "product_stock", csv: csv(STOCK_HEADERS, ["A", "Basin Textiles", "1", "", "", ""], ["B", "Basin Textiles", "x", "", "", ""]) }),
    );
    const uploadId = ((await created.json()) as { upload: { id: string } }).upload.id;
    s.grant.delete("intake.commit");
    const res = await s.handle(request("POST", `v1/admin/uploads/${uploadId}/corrections`, { csv: csv(STOCK_HEADERS, ["B", "Basin Textiles", "2", "", "", ""]) }));
    expect(await res.json()).toMatchObject({ replaced: 1, commit: null, upload: { status: "ready", counts: { ok: 2 } } });
  });
});
