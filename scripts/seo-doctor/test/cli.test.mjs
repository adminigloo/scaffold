// @ts-check
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { runDoctor } from "../lib/doctor.mjs";
import { anchorFor, MANUAL_STEPS } from "../lib/steps.mjs";
import { main, parseArgs, PLAYBOOK_PATH } from "../seo-doctor.mjs";
import { fakeDns, fakeFetch, HEALTHY_DNS, healthyProject, healthySite, makeProject, NOW, removeProjects, SITE } from "./fixtures.mjs";

afterEach(removeProjects);

/**
 * Run the command line with fakes, capturing what it prints.
 * @param {string[]} argv
 * @param {import("./fixtures.mjs").Routes} [routes]
 */
async function run(argv, routes = healthySite()) {
  let out = "";
  let err = "";
  const code = await main(argv, {
    write: (text) => {
      out += text;
    },
    writeError: (text) => {
      err += text;
    },
    fetchImpl: fakeFetch(routes).fetchImpl,
    resolveTxt: fakeDns(HEALTHY_DNS).resolveTxt,
    now: () => NOW,
  });
  return { code, out, err };
}

describe("arguments", () => {
  it("reads every flag, in both spellings", () => {
    expect(parseArgs(["--url", "example.com", "--project=.", "--preview", "https://p.vercel.app", "--sample", "3", "--json"])).toEqual({
      url: "example.com",
      project: ".",
      preview: "https://p.vercel.app",
      pages: [],
      sample: 3,
      speed: false,
      allTitles: false,
      timeoutMs: 15_000,
      json: true,
      help: false,
    });
  });

  it("caps the sample at 10 and refuses nonsense", () => {
    expect(parseArgs(["--url", "x.com", "--sample", "50"])).toMatchObject({ sample: 10 });
    expect(parseArgs(["--url", "x.com", "--sample", "0"])).toHaveProperty("error");
    expect(parseArgs(["--url"])).toHaveProperty("error");
    expect(parseArgs(["--bogus"])).toHaveProperty("error");
    expect(parseArgs([])).toHaveProperty("error");
    expect(parseArgs(["--project", ".", "--preview", "https://p.vercel.app"])).toHaveProperty("error");
  });

  it("reads --page up to three times and --speed, both only with --url", () => {
    expect(parseArgs(["--url", "x.com", "--page", "/a", "--page=/b", "--speed"])).toMatchObject({ pages: ["/a", "/b"], speed: true });
    expect(parseArgs(["--url", "x.com", "--page", "/a", "--page", "/b", "--page", "/c", "--page", "/d"])).toHaveProperty("error");
    expect(parseArgs(["--project", ".", "--speed"])).toHaveProperty("error");
    expect(parseArgs(["--project", ".", "--page", "/a"])).toHaveProperty("error");
    expect(parseArgs(["--url", "x.com", "--page"])).toHaveProperty("error");
  });

  it("reads --all-titles, only with --url", () => {
    expect(parseArgs(["--url", "x.com", "--all-titles"])).toMatchObject({ allTitles: true });
    expect(parseArgs(["--project", ".", "--all-titles"])).toMatchObject({ error: expect.stringContaining("--all-titles needs --url") });
  });

  it("explains a --page that Git Bash turned into a Windows path, and takes a path without its first slash", () => {
    expect(parseArgs(["--url", "x.com", "--page", "C:/Program Files/Git/pricing"])).toMatchObject({ error: expect.stringContaining("MSYS_NO_PATHCONV=1") });
    expect(parseArgs(["--url", "x.com", "--page", "decks/utah-trail-cards"])).toMatchObject({ pages: ["/decks/utah-trail-cards"] });
    expect(parseArgs(["--url", "x.com", "--page", "https://x.com/a", "--page", "/b"])).toMatchObject({ pages: ["https://x.com/a", "/b"] });
  });
});

describe("exit codes and output", () => {
  it("exits 2 with the usage on a bad command line, 0 on --help", async () => {
    const bad = await run([]);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("Usage:");
    expect((await run(["--help"])).code).toBe(0);
  });

  it("exits 0 for a healthy site and project, printing phases in order", async () => {
    const root = makeProject(healthyProject());
    const { code, out } = await run(["--url", SITE, "--project", root]);
    expect(code).toBe(0);
    expect(out).toContain("No FAIL lines.");
    const phases = ["0. Baseline", "1. Access", "2. Install", "3. Technical", "4. Content", "5. Google", "6. Local", "7. Measurement", "8. Launch", "9. Ongoing"];
    const positions = phases.map((phase) => out.indexOf(`\n${phase}`));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(out).toContain("[Business owner only] Business Profile verified by live video at the business");
  });

  it("exits 1 on a FAIL, with the next step and the playbook anchor under it", async () => {
    const routes = healthySite();
    routes["https://example.com/"] = { status: 307, headers: { location: `${SITE}/` } };
    const { code, out } = await run(["--url", SITE], routes);
    expect(code).toBe(1);
    expect(out).toMatch(/FAIL {4}3\.1 {3}example\.com redirects permanently to www\.example\.com\n.*307 \(temporary\).*\n\s+Next: .*308.*\n\s+Playbook: #step-3-1/);
  });

  it("--speed still asks PageSpeed Insights about the home page when it never settles (a Clerk handshake loop)", async () => {
    const handshake = `https://happy-mink-1.clerk.accounts.dev/v1/client/handshake?redirect_url=${encodeURIComponent(`${SITE}/`)}`;
    const back = `${SITE}/?__clerk_handshake=xyz`;
    const psi = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(`${SITE}/`)}&strategy=mobile&category=performance`;
    /** @type {import("./fixtures.mjs").Routes} */
    const routes = {
      [`${SITE}/`]: { status: 307, headers: { location: handshake } },
      [handshake]: { status: 307, headers: { location: back } },
      [back]: { status: 307, headers: { location: `${SITE}/` } },
      [psi]: {
        body: JSON.stringify({ loadingExperience: { metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1900 } } }, lighthouseResult: { audits: {}, categories: {} } }),
        headers: { "content-type": "application/json" },
      },
    };
    const { out } = await run(["--url", SITE, "--speed", "--json"], routes);
    const report = JSON.parse(out);
    const speedLine = report.results.find((/** @type {{ step: string }} */ r) => r.step === "10.1");
    expect(speedLine).toBeDefined();
    expect(speedLine.status).toBe("PASS");
    expect(speedLine.detail).not.toContain("Run again with --speed");
    expect(report.speedRequests).toBe(1);
  });

  it("prints JSON that carries the results and the playbook's path", async () => {
    const { code, out } = await run(["--url", SITE, "--json"]);
    expect(code).toBe(0);
    const report = JSON.parse(out);
    expect(report.finalUrl).toBe(`${SITE}/`);
    expect(report.playbook).toBe(PLAYBOOK_PATH);
    expect(report.counts.FAIL).toBe(0);
  });
});

describe("the playbook and the doctor agree", () => {
  const playbook = readFileSync(PLAYBOOK_PATH, "utf8");
  const anchors = [...playbook.matchAll(/<a id="(step-[\d-]+)"><\/a>/g)].map((match) => match[1]);

  it("every anchor in the playbook is unique", () => {
    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it("every step the doctor names has an anchor in the playbook", async () => {
    const root = makeProject(healthyProject());
    const { fetchImpl } = fakeFetch(healthySite());
    const report = await runDoctor({ url: SITE, project: root, fetchImpl, resolveTxt: fakeDns(HEALTHY_DNS).resolveTxt, now: () => NOW });
    const steps = new Set([...report.results.map((result) => result.step), ...MANUAL_STEPS.map((step) => step.step)]);
    for (const step of steps) expect(anchors, step).toContain(anchorFor(step));
  });

  it("every step the playbook marks owner-only is marked so in the doctor", () => {
    const ownerOnly = [...playbook.matchAll(/\*\*(\d+\.\d+) \[(Owner only|Business owner only)\]/g)].map((match) => ({
      step: match[1],
      who: match[2] === "Owner only" ? "owner" : "business-owner",
    }));
    expect(ownerOnly.length).toBeGreaterThan(10);
    for (const { step, who } of ownerOnly) {
      const manual = MANUAL_STEPS.filter((item) => item.step === step);
      if (manual.length > 0) expect(manual.map((item) => item.who), step).toContain(who);
    }
  });
});
