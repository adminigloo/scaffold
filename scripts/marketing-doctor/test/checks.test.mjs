import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkVerificationTags,
  checkPrivacyClause,
  checkPrivacyContradiction,
  checkTestEventCodeInProd,
  checkAdSpendCron,
  runMarketingDoctor,
} from "../marketing-doctor.mjs";

describe("checkVerificationTags", () => {
  it("passes when no pixel is wired", () => {
    expect(checkVerificationTags(["export const x = 1;"]).status).toBe("PASS");
  });

  it("passes when a wired Meta pixel has a matching verification env name", () => {
    const sources = ["env.NEXT_PUBLIC_META_PIXEL_ID", "env.NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION"];
    expect(checkVerificationTags(sources).status).toBe("PASS");
  });

  it("fails when Meta is wired with no verification tag", () => {
    const result = checkVerificationTags(["env.NEXT_PUBLIC_META_PIXEL_ID"]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("Meta");
    expect(result.detail).toContain("NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION");
  });

  it("fails when Pinterest is wired with no verification tag, independently of Meta", () => {
    const result = checkVerificationTags(["env.NEXT_PUBLIC_PINTEREST_TAG_ID", "env.NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION"]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("Pinterest");
    expect(result.detail).not.toContain("Meta pixel");
  });

  it("flags both platforms when both are missing their verification tag", () => {
    const result = checkVerificationTags(["env.NEXT_PUBLIC_META_PIXEL_ID", "env.NEXT_PUBLIC_PINTEREST_TAG_ID"]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("Meta");
    expect(result.detail).toContain("Pinterest");
  });

  it("never flags Google, TikTok or LinkedIn, which have no domain-verification tag in this bundle", () => {
    const result = checkVerificationTags(["env.NEXT_PUBLIC_GOOGLE_TAG_ID", "env.NEXT_PUBLIC_TIKTOK_PIXEL_ID", "env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID"]);
    expect(result.status).toBe("PASS");
  });
});

describe("checkPrivacyClause", () => {
  it("skips when no privacy content is given", () => {
    expect(checkPrivacyClause(["env.NEXT_PUBLIC_META_PIXEL_ID"], []).status).toBe("SKIP");
  });

  it("passes when no ad tag is wired, regardless of privacy content", () => {
    expect(checkPrivacyClause(["export const x = 1;"], ["Nothing about ads here."]).status).toBe("PASS");
  });

  it("fails when a wired platform is never named in the privacy content", () => {
    const result = checkPrivacyClause(["env.NEXT_PUBLIC_META_PIXEL_ID"], ["We do not share it with advertisers."]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("Meta");
  });

  it("passes when the wired platform is named in the privacy content", () => {
    const result = checkPrivacyClause(["env.NEXT_PUBLIC_META_PIXEL_ID"], ['{ name: "Meta", purpose: "Ad tags" }']);
    expect(result.status).toBe("PASS");
  });

  it("matches case-insensitively and across multiple wired platforms", () => {
    const sources = ["env.NEXT_PUBLIC_META_PIXEL_ID", "env.NEXT_PUBLIC_TIKTOK_PIXEL_ID"];
    const okPrivacy = ['{ name: "meta" }', '{ name: "TikTok" }'];
    expect(checkPrivacyClause(sources, okPrivacy).status).toBe("PASS");

    const missingTiktok = ['{ name: "meta" }'];
    const result = checkPrivacyClause(sources, missingTiktok);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("TikTok");
    expect(result.detail).not.toContain("Meta,");
  });

  it("fails when LinkedIn's Partner ID env name is wired but LinkedIn is never named", () => {
    const result = checkPrivacyClause(["env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID"], ["We do not share it with advertisers."]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("LinkedIn");
  });

  it("passes when LinkedIn is named in the privacy content", () => {
    const result = checkPrivacyClause(["env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID"], ['{ name: "LinkedIn", purpose: "Ad tags" }']);
    expect(result.status).toBe("PASS");
  });
});

describe("checkPrivacyContradiction", () => {
  it("skips when no privacy content is given", () => {
    expect(checkPrivacyContradiction(["env.NEXT_PUBLIC_META_PIXEL_ID"], []).status).toBe("SKIP");
  });

  it("passes when nothing is wired and nothing is available, regardless of the privacy text", () => {
    const result = checkPrivacyContradiction(["export const x = 1;"], ["We do not share it with advertisers."]);
    expect(result.status).toBe("PASS");
  });

  it("passes when an ad tag is wired but the privacy text carries none of the denial phrases", () => {
    const result = checkPrivacyContradiction(["env.NEXT_PUBLIC_META_PIXEL_ID"], ['{ name: "Meta", purpose: "Ad tags" }']);
    expect(result.status).toBe("PASS");
  });

  it("fails when an ad tag is wired and the privacy text denies sharing with advertisers", () => {
    const result = checkPrivacyContradiction(["env.NEXT_PUBLIC_META_PIXEL_ID"], ["We do not share it with advertisers."]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("An ad tag is");
    expect(result.detail).toContain("do not share it with advertisers");
  });

  it("fails when an ad tag is wired and the privacy text denies advertising cookies", () => {
    const result = checkPrivacyContradiction(["env.NEXT_PUBLIC_GOOGLE_TAG_ID"], ["We do not use advertising cookies."]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("do not use advertising cookies");
  });

  it("fails when an ad tag is wired and the privacy text says the data is not used for advertising", () => {
    const result = checkPrivacyContradiction(["env.NEXT_PUBLIC_TIKTOK_PIXEL_ID"], ["Your data is not used for advertising."]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("not used for advertising");
  });

  it("fails when NO ad tag is wired but marketing-pro's hashed-email-matching switch is present and the privacy text denies it", () => {
    const result = checkPrivacyContradiction(["sendHashedEmail: boolean"], ["We do not share it with advertisers."]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("Marketing-pro's hashed-email-matching switch is");
    expect(result.detail).not.toContain("An ad tag is wired, and");
  });

  it("also recognizes the schema's own snake_case column name as the switch being present", () => {
    const result = checkPrivacyContradiction(["send_hashed_email boolean not null default false"], ["We do not share it with advertisers."]);
    expect(result.status).toBe("FAIL");
  });

  it("names both, and reports every matched phrase, when an ad tag and the switch are both present", () => {
    const result = checkPrivacyContradiction(["env.NEXT_PUBLIC_META_PIXEL_ID", "sendHashedEmail"], ["We do not share it with advertisers. We do not use advertising cookies."]);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("An ad tag is wired, and marketing-pro's hashed-email-matching switch is");
    expect(result.detail).toContain("do not share it with advertisers");
    expect(result.detail).toContain("do not use advertising cookies");
  });

  it("matches case-insensitively", () => {
    const result = checkPrivacyContradiction(["env.NEXT_PUBLIC_META_PIXEL_ID"], ["WE DO NOT SHARE IT WITH ADVERTISERS."]);
    expect(result.status).toBe("FAIL");
  });
});

describe("checkTestEventCodeInProd", () => {
  it("passes when no shipped config file is given", () => {
    expect(checkTestEventCodeInProd({}).status).toBe("PASS");
  });

  it("passes when the name is declared but never assigned a value", () => {
    const files = { "vercel.json": '{ "env": { "META_CAPI_TEST_EVENT_CODE": "" } }' };
    expect(checkTestEventCodeInProd(files).status).toBe("PASS");
  });

  it("passes when the name only appears as an optional schema field, with no value", () => {
    // src/env.ts style declaration — this function only sees what it's given,
    // so the caller deciding not to pass src/env.ts as a "shipped config
    // file" is the real guard; this case covers the same text with no `=`.
    const files = { "vercel.json": "// META_CAPI_TEST_EVENT_CODE is optional" };
    expect(checkTestEventCodeInProd(files).status).toBe("PASS");
  });

  it("fails when Meta's test event code has a real value in vercel.json", () => {
    const files = { "vercel.json": '{ "env": { "META_CAPI_TEST_EVENT_CODE": "TEST12345" } }' };
    const result = checkTestEventCodeInProd(files);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("META_CAPI_TEST_EVENT_CODE in vercel.json");
  });

  it("fails when TikTok's test event code has a real value in a committed .env file", () => {
    const files = { ".env": "TIKTOK_EVENTS_TEST_EVENT_CODE=abc123" };
    const result = checkTestEventCodeInProd(files);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("TIKTOK_EVENTS_TEST_EVENT_CODE in .env");
  });

  it("reports both names and both files when both are set", () => {
    const files = {
      "vercel.json": '{ "env": { "META_CAPI_TEST_EVENT_CODE": "x" } }',
      ".env": "TIKTOK_EVENTS_TEST_EVENT_CODE=y",
    };
    const result = checkTestEventCodeInProd(files);
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("vercel.json");
    expect(result.detail).toContain(".env");
  });
});

describe("checkAdSpendCron", () => {
  it("skips when marketing-pro's ad-spend route isn't in the project", () => {
    expect(checkAdSpendCron(false, undefined).status).toBe("SKIP");
  });

  it("fails when the route exists but there is no vercel.json at all", () => {
    expect(checkAdSpendCron(true, undefined).status).toBe("FAIL");
  });

  it("fails when vercel.json can't be parsed", () => {
    const result = checkAdSpendCron(true, "{ not json");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("parsed");
  });

  it("fails when vercel.json has crons but not this one", () => {
    const result = checkAdSpendCron(true, JSON.stringify({ crons: [{ path: "/api/cron/analytics", schedule: "0 0 * * *" }] }));
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain("never schedules");
  });

  it("passes when vercel.json schedules /api/cron/ad-spend", () => {
    const result = checkAdSpendCron(true, JSON.stringify({ crons: [{ path: "/api/cron/ad-spend", schedule: "0 5 * * *" }] }));
    expect(result.status).toBe("PASS");
  });
});

describe("runMarketingDoctor (integration, real files on disk)", () => {
  const withProject = (build, run) => {
    const dir = mkdtempSync(join(tmpdir(), "marketing-doctor-test-"));
    try {
      build(dir);
      return run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("is all PASS/SKIP on a bare project with none of the bundle's files", () => {
    const results = withProject(
      () => {},
      (dir) => runMarketingDoctor(dir),
    );
    expect(results.every((r) => r.status !== "FAIL")).toBe(true);
    expect(results.find((r) => r.id === "ad-spend-cron").status).toBe("SKIP");
  });

  it("catches a real project wired for Meta with no verification tag, no privacy mention, and no cron", () => {
    const results = withProject(
      (dir) => {
        mkdirSync(join(dir, "src/server"), { recursive: true });
        mkdirSync(join(dir, "app/api/cron/ad-spend"), { recursive: true });
        writeFileSync(join(dir, "src/site.ts"), "export const site = { pixelEnv: process.env.NEXT_PUBLIC_META_PIXEL_ID };");
        writeFileSync(join(dir, "src/legal.ts"), 'export const rows = [{ name: "Sentry" }];');
        writeFileSync(join(dir, "src/server/marketing-pro.ts"), "export const MARKETING_PRO_TENANT = 'site';");
        writeFileSync(join(dir, "app/api/cron/ad-spend/route.ts"), "export async function GET() { return new Response('ok'); }");
        writeFileSync(join(dir, "vercel.json"), JSON.stringify({ crons: [] }));
      },
      (dir) => runMarketingDoctor(dir),
    );
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    expect(byId["verification-tags"].status).toBe("FAIL");
    expect(byId["privacy-clause"].status).toBe("FAIL");
    expect(byId["ad-spend-cron"].status).toBe("FAIL");
  });

  it("is clean on a project wired the way create-app actually generates it", () => {
    const results = withProject(
      (dir) => {
        mkdirSync(join(dir, "src/server"), { recursive: true });
        mkdirSync(join(dir, "app/api/cron/ad-spend"), { recursive: true });
        writeFileSync(
          join(dir, "src/site.ts"),
          "process.env.NEXT_PUBLIC_META_PIXEL_ID; process.env.NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION; process.env.NEXT_PUBLIC_PINTEREST_TAG_ID; process.env.NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION;",
        );
        writeFileSync(
          join(dir, "src/legal.ts"),
          'export const subprocessors = [{ name: "Meta" }, { name: "Pinterest" }, { name: "Meta (ad spend import)" }];',
        );
        writeFileSync(join(dir, "src/server/marketing-pro.ts"), "export const MARKETING_PRO_TENANT = 'site';");
        writeFileSync(join(dir, "app/api/cron/ad-spend/route.ts"), "export async function GET() { return new Response('ok'); }");
        writeFileSync(join(dir, "vercel.json"), JSON.stringify({ crons: [{ path: "/api/cron/ad-spend", schedule: "0 5 * * *" }] }));
      },
      (dir) => runMarketingDoctor(dir),
    );
    expect(results.every((r) => r.status !== "FAIL")).toBe(true);
  });

  it("catches the real event-app contradiction: an ad tag wired and marketing-pro installed, against a policy that denies both", () => {
    const results = withProject(
      (dir) => {
        mkdirSync(join(dir, "src/server"), { recursive: true });
        writeFileSync(join(dir, "src/site.ts"), "export const site = { pixelEnv: process.env.NEXT_PUBLIC_META_PIXEL_ID, verify: process.env.NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION };");
        writeFileSync(join(dir, "src/legal.ts"), 'export const rows = [{ name: "Meta" }]; // policy text: "We do not share it with advertisers."');
        writeFileSync(join(dir, "src/server/marketing-pro.ts"), "export const MARKETING_PRO_TENANT = 'site'; export async function getRawAdTagValues() { return { sendHashedEmail: false }; }");
      },
      (dir) => runMarketingDoctor(dir),
    );
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    expect(byId["privacy-contradiction"].status).toBe("FAIL");
    expect(byId["verification-tags"].status).toBe("PASS"); // the fixture above intentionally gets this one right
    expect(byId["privacy-clause"].status).toBe("PASS"); // "Meta" IS named — the contradiction is a different mistake entirely
  });

  it("REGRESSION: catches the contradiction when it lives in the rendered privacy PAGE, not in src/legal.ts (the generated record can say the right thing while the hand-written prose on app/(site)/privacy/page.tsx still denies it)", () => {
    const results = withProject(
      (dir) => {
        mkdirSync(join(dir, "src/server"), { recursive: true });
        mkdirSync(join(dir, "app/(site)/privacy"), { recursive: true });
        writeFileSync(join(dir, "src/site.ts"), "export const site = { pixelEnv: process.env.NEXT_PUBLIC_META_PIXEL_ID, verify: process.env.NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION };");
        // The DATA record is clean — names Meta, no denial phrase here at all.
        writeFileSync(join(dir, "src/legal.ts"), 'export const rows = [{ name: "Meta" }];');
        writeFileSync(join(dir, "src/server/marketing-pro.ts"), "export const MARKETING_PRO_TENANT = 'site'; export async function getRawAdTagValues() { return { sendHashedEmail: false }; }");
        // The hand-edited PAGE still denies it — the real, already-shipped mistake.
        writeFileSync(join(dir, "app/(site)/privacy/page.tsx"), 'export default function PrivacyPage() { return <p>We do not share it with advertisers.</p>; }');
      },
      (dir) => runMarketingDoctor(dir),
    );
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    expect(byId["privacy-contradiction"].status).toBe("FAIL");
    expect(byId["privacy-clause"].status).toBe("PASS"); // "Meta" IS named, in src/legal.ts
  });

  it("never reaches into node_modules, and caps how many entries it will walk under app/", () => {
    const results = withProject(
      (dir) => {
        mkdirSync(join(dir, "app/node_modules/some-package/privacy"), { recursive: true });
        writeFileSync(join(dir, "app/node_modules/some-package/privacy/page.tsx"), "We do not share it with advertisers.");
      },
      (dir) => runMarketingDoctor(dir),
    );
    // Nothing wired at all in this fixture, so there's nothing to contradict — the point is that this doesn't throw or hang.
    expect(results.every((r) => r.status !== "FAIL")).toBe(true);
  });

  it("fails when a committed .env.production leaves a real test-event-code set", () => {
    const results = withProject(
      (dir) => {
        writeFileSync(join(dir, ".env.production"), "META_CAPI_TEST_EVENT_CODE=TEST98765\n");
      },
      (dir) => runMarketingDoctor(dir),
    );
    const result = results.find((r) => r.id === "test-event-code-in-prod");
    expect(result.status).toBe("FAIL");
    expect(result.detail).toContain(".env.production");
  });
});
