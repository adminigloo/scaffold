import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";

/**
 * The fixture behind e2e/tests/site-assistant-booking.spec.ts (create-app
 * 0.51): IN-CHAT BOOKING AS A GENERATED PROJECT HAS IT, in a real browser.
 *
 * WHAT IS REAL:
 *   - the launcher: create-app's own src/components/SiteAssistantLauncher.tsx
 *     and src/assistant/launcher.ts, taken from `planEmit` for a
 *     `--tenant-noun none --ai --site-assistant --booking` project (so the
 *     `renderBooking` and the <QuickBook> props are the generated ones), and
 *     bundled with @adminigloo/assistant-widget's and @adminigloo/booking-widget's
 *     SOURCE, development React;
 *   - the chat route: @adminigloo/site-assistant's `createSiteAssistantRoute`
 *     from source, with the generated project's demo profile (a made-up
 *     business), its honesty check, its signed cookie and replies.
 *
 * WHAT IS FAKED: the model (@adminigloo/provider's `fakeProvider`, never a real
 * call: every answer offers open times with the card marker), the limiter and
 * the ledger (every question let through, nothing kept), and the card's times
 * (three, on the next days, built the way the generated
 * `siteAssistantCallTimes` builds a bookable card). The booking API is not
 * here at all: the spec answers /api/calls/** with page.route, so it sees
 * every booking request the browser makes.
 *
 * Served on 127.0.0.1 at a port the system picks, and closed by the spec.
 */

const here = dirname(fileURLToPath(import.meta.url));
const e2eRoot = join(here, "..");
const repo = join(e2eRoot, "..");
const pkg = (...path: string[]) => join(repo, "packages", ...path);
/**
 * Where the generated files and the bundles are written (test-results is
 * gitignored): a folder per worker process, since workers running the spec
 * side by side (`--repeat-each`) would otherwise import a bundle another one
 * is still writing ("planEmit is not a function").
 */
const work = join(e2eRoot, "test-results", ".site-assistant-booking", `worker-${process.pid}`);

/* eslint-disable @typescript-eslint/no-explicit-any -- the bundles are imported at runtime */
type Any = any;

export const TYPE_KEY = "first-call";

export interface ChatRecord {
  readonly url: string;
  readonly body: string;
}

export interface SiteAssistantBookingScenario {
  readonly origin: string;
  /** The open times the next card offers (three, a day apart, from tomorrow at 16:00 UTC). */
  readonly times: ReadonlyArray<{ start: string; end: string }>;
  /** Every chat request's raw body, as it reached the route. */
  readonly chats: ChatRecord[];
  /** Model calls since the last reset. */
  readonly modelCalls: () => number;
  /** A fresh route: a new fake model, an empty chat log. */
  reset(): void;
  close(): Promise<void>;
}

const RATES = {
  "claude-sonnet-5": { inputMicrosPerMTok: 3_000_000, outputMicrosPerMTok: 15_000_000, cachedInputMicrosPerMTok: 300_000, cachedWriteMicrosPerMTok: 3_750_000 },
};

/** The project create-app writes for this answer set, as a plan (in memory). */
async function generatedPlan(): Promise<Map<string, string>> {
  const entry = `export { planEmit } from ${JSON.stringify(pkg("create-app", "src", "emit.ts").replace(/\\/g, "/"))};
export { DEFAULT_ANSWERS } from ${JSON.stringify(pkg("create-app", "src", "answers.ts").replace(/\\/g, "/"))};`;
  const out = join(work, "create-app.mjs");
  await build({
    stdin: { contents: entry, resolveDir: repo, sourcefile: "create-app-entry.ts", loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    outfile: out,
    logLevel: "silent",
  });
  const generator: Any = await import(pathToFileURL(out).href);
  const answers = { ...generator.DEFAULT_ANSWERS, projectName: "e2e-chat-booking", tenantNoun: "none", adminShell: "minimal", includeAi: true, includeSiteAssistant: true, includeBooking: true };
  const plan = await generator.planEmit(pkg("create-app", "template"), "/out", answers);
  return new Map([...(plan.files as Map<string, string>)].map(([path, text]) => [path.replace(/\\/g, "/"), text] as const));
}

/** The generated files the browser bundle and the route need, written under `work/app`. */
function writeGenerated(plan: Map<string, string>): string {
  const app = join(work, "app");
  for (const path of [
    "src/components/SiteAssistantLauncher.tsx",
    "src/assistant/launcher.ts",
    "src/assistant/profile.ts",
    "src/assistant/facts.ts",
    "src/assistant/persona.ts",
    "src/assistant/capabilities.ts",
    "src/assistant/lines.ts",
  ]) {
    const text = plan.get(path);
    if (text === undefined) throw new Error(`the generated project has no ${path}`);
    mkdirSync(dirname(join(app, path)), { recursive: true });
    writeFileSync(join(app, path), text);
  }
  // The one Next import the launcher makes: the page it's on.
  mkdirSync(join(app, "stubs"), { recursive: true });
  writeFileSync(join(app, "stubs", "next-navigation.ts"), 'export function usePathname(): string { return "/"; }\n');
  return app;
}

/** `@adminigloo/*` and `@/` as a generated project resolves them, onto the workspace's source and the generated files. */
function projectResolver(app: string): Plugin {
  const sources: Record<string, string> = {
    "@adminigloo/assistant-widget/site": pkg("assistant-widget", "src", "site", "index.ts"),
    "@adminigloo/booking-widget": pkg("booking-widget", "src", "index.ts"),
    "@adminigloo/site-assistant": pkg("site-assistant", "src", "index.ts"),
    "next/navigation": join(app, "stubs", "next-navigation.ts"),
  };
  return {
    name: "generated-project",
    setup(b) {
      // The generated files' own imports go to source; a package's imports of
      // its own dependencies (site-assistant's @adminigloo/ai) resolve as usual.
      b.onResolve({ filter: /^(@adminigloo\/|next\/navigation$)/ }, (args) => {
        const found = sources[args.path];
        return found ? { path: found } : undefined;
      });
      b.onResolve({ filter: /^@\// }, (args) => {
        const base = join(app, "src", args.path.slice(2));
        const found = [".ts", ".tsx"].map((ext) => base + ext).find((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
        return found ? { path: found } : { errors: [{ text: `no generated file for ${args.path}` }] };
      });
    },
  };
}

const HOST = (app: string) => `import { createRoot } from "react-dom/client";
import { StrictMode } from "react";
import { SiteAssistantLauncher } from ${JSON.stringify(join(app, "src", "components", "SiteAssistantLauncher.tsx").replace(/\\/g, "/"))};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SiteAssistantLauncher answersPerChat={6} maxChars={500} />
  </StrictMode>,
);
`;

async function bundleBrowser(app: string): Promise<string> {
  const result = await build({
    stdin: { contents: HOST(app), resolveDir: e2eRoot, sourcefile: "site-assistant-booking-host.tsx", loader: "tsx" },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2020",
    jsx: "automatic",
    alias: {
      react: join(e2eRoot, "node_modules", "react"),
      "react-dom": join(e2eRoot, "node_modules", "react-dom"),
    },
    plugins: [projectResolver(app)],
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    logLevel: "silent",
  });
  return result.outputFiles[0]!.text;
}

/** The route's package, the fake model and the generated demo profile, for node. */
async function serverModules(app: string): Promise<Any> {
  const src = (...path: string[]) => JSON.stringify(pkg(...path).replace(/\\/g, "/"));
  const entry = `export { createSiteAssistantRoute } from ${src("site-assistant", "src", "server.ts")};
export { deriveKey } from ${src("site-assistant", "src", "visitor.ts")};
export { CALL_TIMES_MARKER } from ${src("site-assistant", "src", "check.ts")};
export { fakeProvider, says } from ${src("provider", "src", "testing.ts")};
export { PROFILE } from ${JSON.stringify(join(app, "src", "assistant", "profile.ts").replace(/\\/g, "/"))};`;
  const out = join(work, "server.mjs");
  await build({
    stdin: { contents: entry, resolveDir: repo, sourcefile: "site-assistant-server-entry.ts", loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    outfile: out,
    plugins: [projectResolver(app)],
    logLevel: "silent",
  });
  return import(pathToFileURL(out).href);
}

async function toRequest(req: IncomingMessage, origin: string): Promise<{ request: Request; body: string }> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else if (value !== undefined) headers.set(name, value);
  }
  // The nearest proxy's address, as Vercel's edge would append it.
  headers.set("x-forwarded-for", "203.0.113.10");
  const body = Buffer.concat(chunks);
  const method = req.method ?? "GET";
  return {
    request: new Request(new URL(req.url ?? "/", origin), { method, headers, ...(method === "GET" || method === "HEAD" ? {} : { body }) }),
    body: body.toString("utf8"),
  };
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((value, name) => {
    if (name === "set-cookie") return;
    headers[name] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Garden design (demo)</title>
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;font-family:system-ui;background:#ffffff;color:#0e161c">
<main style="padding:24px 16px;max-width:720px;margin:0 auto"><h1>A made-up garden design studio</h1>
<p>Plans for small gardens. Ask the assistant in the corner about a first call.</p></main>
<div id="root"></div><script src="/app.js"></script></body></html>`;

const BOOK_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Book a call (demo)</title></head>
<body><main><h1>Book a call</h1><p>The booking page.</p></main></body></html>`;

export async function startSiteAssistantBooking(): Promise<SiteAssistantBookingScenario> {
  mkdirSync(work, { recursive: true });
  const app = writeGenerated(await generatedPlan());
  const [script, mod] = await Promise.all([bundleBrowser(app), serverModules(app)]);

  const day = 24 * 60 * 60_000;
  const first = new Date();
  first.setUTCHours(16, 0, 0, 0);
  const times = [1, 2, 3].map((n) => {
    const start = new Date(first.getTime() + n * day);
    return { start: start.toISOString(), end: new Date(start.getTime() + 30 * 60_000).toISOString() };
  });

  const chats: ChatRecord[] = [];
  const secret = mod.deriveKey("an e2e-only secret for the visitor cookie, never a key", "e2e:site-assistant");
  let provider: Any;
  let route: Any;
  const reset = () => {
    chats.length = 0;
    // Every answer offers open times; the honesty check decides whether the card goes out.
    provider = mod.fakeProvider(
      Array.from({ length: 20 }, () => mod.says(`Happy to set that up. I can show you open first-call times.\n${mod.CALL_TIMES_MARKER}`)),
      "claude-sonnet-5",
    );
    route = mod.createSiteAssistantRoute({
      profile: mod.PROFILE,
      secret,
      switchedOn: () => true,
      provider,
      rates: RATES,
      limiter: { distributed: true, limit: async ({ policy }: Any) => ({ allowed: true, remaining: policy.limit - 1, resetAt: new Date(Date.now() + policy.windowMs) }) },
      networkKey: (req: Request) => req.headers.get("x-forwarded-for") ?? "unknown",
      reserve: async () => ({ ok: true, reservationId: "e2e" }),
      settle: async () => {},
      // The bookable card as the generated siteAssistantCallTimes builds it: the booking page's type, its times, its key.
      cards: { call_times: async () => ({ kind: "call_times", typeName: "First call", durationMinutes: 30, times, bookHref: "/book", booking: { typeKey: TYPE_KEY } }) },
      deployed: false,
      cookie: { path: "/api/assistant" },
    });
  };
  reset();

  let origin = "";
  const server: Server = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? "/", origin).pathname;
      try {
        if (path === "/api/assistant" && req.method === "POST") {
          const { request, body } = await toRequest(req, origin);
          chats.push({ url: req.url ?? "", body });
          return await send(res, await route.POST(request));
        }
        if (path === "/app.js") {
          res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
          return res.end(script);
        }
        if (path === "/" || path === "/book") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
          return res.end(path === "/" ? PAGE : BOOK_PAGE);
        }
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("not found");
      } catch (error) {
        console.error(error);
        if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
        res.end("fixture error");
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    get origin() {
      return origin;
    },
    times,
    chats,
    modelCalls: () => provider.calls(),
    reset,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
