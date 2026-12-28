import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildWalkthrough, NotAnsweredYet, PLATFORM_KEYS, promptHash, RecordedProvider } from "./build.js";
import { buildFromDisk, paths, versions, WALKTHROUGH_DIR } from "./files.js";
import { generateExports } from "./generate.js";

/**
 * THE WALKTHROUGH, PINNED (spec 10.6 step 5). The committed walkthrough is
 * rebuilt from the committed fixtures and the recorded answers, through the
 * real readers, checks, prompts and re-checks, and must come out the same,
 * byte for byte. A changed engine, reader or fixture without a rebuilt
 * walkthrough fails here, so the page can never show a stale count or a
 * stale verdict.
 *
 * The committed files live in adminigloo-studio (checked out beside this
 * repo, or at WALKTHROUGH_DIR). Without them only the first block runs.
 */

describe("the generator and the recorded provider", () => {
  it("the same seed writes the same three exports", () => {
    expect(generateExports().map((e) => e.text)).toEqual(generateExports().map((e) => e.text));
  });

  it("the recorded provider replays an answer by its exact prompt and answers nothing else", async () => {
    const prompt = { system: "s", user: '{"problem":1}' };
    const provider = new RecordedProvider([{ signature: "x", promptHash: await promptHash(prompt), reply: '{"kind":"cannot_fix"}' }]);
    await expect(provider.complete(prompt)).resolves.toEqual({ text: '{"kind":"cannot_fix"}', usage: { inputTokens: 0, outputTokens: 0 } });
    await expect(provider.complete({ ...prompt, user: '{"problem":2}' })).rejects.toBeInstanceOf(NotAnsweredYet);
    expect(provider.asked).toHaveLength(2);
  });

  it("every break each export raises is a planted one, and the first pass only asks", async () => {
    for (const ex of generateExports()) {
      // An unplanned break throws here (the builder names it).
      const out = await buildWalkthrough({ platform: ex.platform, fixtureText: ex.text, answers: null, versions: versions() });
      expect(out.walkthrough).toBeNull();
      expect(out.requests.length).toBeGreaterThan(0);
      expect(new Set(out.requests.map((r) => r.signature)).size).toBe(out.requests.length);
    }
  });
});

describe.skipIf(!existsSync(WALKTHROUGH_DIR))("the committed walkthrough", () => {
  const read = (file: string) => readFileSync(file, "utf8");

  it.each(PLATFORM_KEYS)("%s: the fixture is the generator's output", (platform) => {
    expect(read(paths(WALKTHROUGH_DIR, platform).fixture)).toBe(generateExports().find((e) => e.platform === platform)!.text);
  });

  it.each(PLATFORM_KEYS)("%s: rebuilt from the fixture and the recorded answers, nothing drifts", async (platform) => {
    const p = paths(WALKTHROUGH_DIR, platform);
    const out = await buildFromDisk(WALKTHROUGH_DIR, platform);
    // Every question has its answer, and the questions are the ones on file.
    expect(out.walkthrough, "a question has no recorded answer").not.toBeNull();
    expect(out.requests).toEqual(JSON.parse(read(p.requests)).requests);
    // The walkthrough (every count, prompt and verdict) and every download.
    expect(out.walkthrough).toEqual(JSON.parse(read(p.walkthrough)));
    for (const [file, text] of Object.entries(out.downloads)) expect(read(join(WALKTHROUGH_DIR, file)), file).toBe(text);
    // Recorded, never called.
    const ai = (out.walkthrough!["stages"] as { kind: string; totals?: { apiCalls: number } }[]).find((s) => s.kind === "ai")!;
    expect(ai.totals!.apiCalls).toBe(0);
  });
});
