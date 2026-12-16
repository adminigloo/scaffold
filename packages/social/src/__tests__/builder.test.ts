import { describe, expect, it } from "vitest";
import { createSocialAdminHandlers } from "../handlers.js";
import { callToActionIn, captionChecks, foldCaption, hashtagsIn, linksIn, moveLinksToComment, openingLine, type CaptionCheck } from "../caption.js";
import { composeHint, hashtagHint, listOf } from "../hints.js";
import { FOLD_AT, measure, mergePlatformRuleOverrides, PLATFORMS, resolvePlatformRules } from "../platforms.js";
import { launchSource } from "../sources.js";
import { aiWritesOf, composeText, firstCommentFor, writePost } from "../writer.js";

/**
 * THE POST BUILDER'S PURE PARTS (social 0.9): where each feed folds a
 * caption, the soft caption checklist, an app's own platform rules (and the
 * writer honoring them: Facebook's link in the first comment, as LinkedIn's
 * is), and the screen's words that depend on the app (no sign-off promised
 * where the writer writes none, the hashtag hint for the app's platforms).
 */

const byId = (checks: readonly CaptionCheck[]) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe("where each feed folds a post (PlatformRule.foldAt)", () => {
  it("holds the fold for the four feeds that cut a post, as data, and none for the rest", () => {
    expect(FOLD_AT).toEqual({ instagram: 125, tiktok: 90, linkedin: 210, facebook: 477 });
    expect(Object.fromEntries(Object.values(PLATFORMS).map((p) => [p.id, p.foldAt ?? null]))).toEqual({
      x: null,
      threads: null,
      bluesky: null,
      telegram: null,
      discord: null,
      linkedin: 210,
      facebook: 477,
      instagram: 125,
      tiktok: 90,
      reddit: null,
    });
  });

  it("cuts after the last whole word before the fold, and shows a text that fits whole", () => {
    expect(foldCaption("Short and sweet.", 125)).toEqual({ visible: "Short and sweet.", folded: false, hidden: 0 });
    expect(foldCaption("Anything at all", undefined)).toEqual({ visible: "Anything at all", folded: false, hidden: 0 });
    const text = "We now open on Saturdays from nine to one, with the new menu and the patio heaters on.";
    const fold = foldCaption(text, 40);
    expect(fold.folded).toBe(true);
    expect(fold.visible).toBe("We now open on Saturdays from nine to");
    expect(fold.hidden).toBe([...text].length - [...fold.visible].length);
    // A word longer than the room is cut at the fold itself.
    expect(foldCaption(`${"x".repeat(60)} end`, 30).visible).toBe("x".repeat(30));
    // Counted in characters a person sees, not code units.
    expect(foldCaption("🥧🥧🥧 pie", 3)).toEqual({ visible: "🥧🥧🥧", folded: true, hidden: 4 });
  });
});

describe("reading a caption", () => {
  it("finds its links, its hashtags (each once, never a link's #fragment), and its opening line", () => {
    expect(linksIn("Menu: https://example.com/menu#fall and www.example.com")).toEqual(["https://example.com/menu#fall", "www.example.com"]);
    expect(hashtagsIn("Fresh bread #Bakery #bakery #SaturdayHours https://x.com/a#frag #2026")).toEqual(["#Bakery", "#SaturdayHours"]);
    expect(openingLine("\n\nOpen Saturdays. Nine to one.\nMore here.")).toBe("Open Saturdays.");
    expect(openingLine("No full stop on this line\nNext")).toBe("No full stop on this line");
  });

  it("hears a call to action in a phrase, an asking verb or a question, but not in the link alone", () => {
    expect(callToActionIn("New hours. Book your table for Saturday.")).toBe("Book your table for Saturday.");
    expect(callToActionIn("Something new. Let us know what you think")).toBe("let us know");
    expect(callToActionIn("Which pie wins this fall?")).toBe("Which pie wins this fall?");
    expect(callToActionIn("Open Saturdays.\n\nLink in bio.")).toBeNull();
    expect(callToActionIn("Open Saturdays: https://example.com/hours")).toBeNull();
  });
});

describe("moving a draft's link to the first comment (social 0.9.1)", () => {
  it("takes every link out of the text, closes up the blank lines it leaves, and puts each in the comment once", () => {
    const text = "Open Saturdays.\n\nNine to one.\n\nhttps://example.com/hours?utm_source=facebook\n\n#bakery";
    expect(moveLinksToComment(text, "")).toEqual({ text: "Open Saturdays.\n\nNine to one.\n\n#bakery", comment: "https://example.com/hours?utm_source=facebook" });
    // A comment already there stays first; a link already in it isn't added twice.
    expect(moveLinksToComment("See www.example.com and https://example.com/a", "Details: https://example.com/a")).toEqual({
      text: "See  and",
      comment: "Details: https://example.com/a\nwww.example.com",
    });
  });

  it("changes nothing where the text has no link", () => {
    expect(moveLinksToComment("No link here.", "c")).toEqual({ text: "No link here.", comment: "c" });
  });
});

describe("the caption checklist (soft: ok, tip or warn, never a block)", () => {
  it("passes a good Instagram caption: the hook before the fold, an ask, hashtags within 5, Link in bio, a usual length", () => {
    const checks = captionChecks("instagram", { text: "Saturdays are back, 9 to 1.\n\nCome by for the new menu.\n\nLink in bio.\n\n#bakery #saturday", linkUrl: "https://example.com/hours" });
    expect(checks.map((c) => [c.id, c.level])).toEqual([
      ["hook", "ok"],
      ["cta", "ok"],
      ["hashtags", "ok"],
      ["link", "ok"],
      ["length", "ok"],
    ]);
    expect(byId(checks).hook!.detail).toBe('The opening line shows before "…more" (27 of about 125 characters).');
  });

  it("warns when the opening runs past the fold, a link sits in a caption that can't take one, or there are too many hashtags", () => {
    const long = `${"Our long story about the bakery and everything that happened this year ".repeat(2)}and more.`;
    const checks = byId(captionChecks("instagram", { text: `${long}\n\nhttps://example.com/hours\n\n#a #b #c #d #e #f`, linkUrl: "https://example.com/hours" }));
    expect(checks.hook!.level).toBe("warn");
    expect(checks.hook!.detail).toContain("Instagram shows about 125 characters before");
    expect(checks.link).toMatchObject({ level: "warn", label: "Link can't be tapped" });
    expect(checks.hashtags).toMatchObject({ level: "warn", label: "6 hashtags", detail: "More than Instagram's 5: keep the 5 that fit best." });
    // Only the link asks: a tip, not a warning.
    expect(checks.cta).toMatchObject({ level: "tip", label: "Only the link asks" });
  });

  it("reads the link's place from the app's rules: Facebook in the text by default, in the first comment when the app moves it", () => {
    const input = { text: "Saturdays are back.\n\nThe menu: https://example.com/menu", firstComment: null, linkUrl: "https://example.com/menu" };
    expect(byId(captionChecks("facebook", input)).link).toMatchObject({ level: "ok", label: "Link in the text" });
    const moved = resolvePlatformRules({ facebook: { linkIn: "comment" } });
    expect(byId(captionChecks("facebook", input, moved)).link).toMatchObject({ level: "warn", label: "Link in the text" });
    expect(byId(captionChecks("facebook", { text: "Saturdays are back.", firstComment: "The menu: https://example.com/menu", linkUrl: input.linkUrl }, moved)).link).toMatchObject({ level: "ok", label: "Link in the first comment" });
    expect(byId(captionChecks("facebook", { text: "Saturdays are back.", firstComment: "", linkUrl: input.linkUrl }, moved)).link).toMatchObject({ level: "warn", label: "No link in the first comment" });
    expect(byId(captionChecks("threads", { text: "Saturdays are back.", linkUrl: input.linkUrl })).link).toMatchObject({ level: "warn", label: "No link in the text" });
  });

  it("gives tips for no hashtags and a long post, says Reddit takes none, has no fold check where a feed shows it whole, and asks for words first", () => {
    const tiktok = byId(captionChecks("tiktok", { text: `Saturdays are back. ${"We bake every morning before the sun is up. ".repeat(4)}` }));
    expect(tiktok.hashtags).toMatchObject({ level: "tip", label: "No hashtags" });
    expect(tiktok.length!.level).toBe("tip");
    expect(tiktok.length!.label).toBe("Long for TikTok");
    expect(tiktok.link).toBeUndefined();
    const reddit = byId(captionChecks("reddit", { text: "A title\n\nA body #tag" }));
    expect(reddit.hashtags).toMatchObject({ level: "warn", label: "1 hashtag on Reddit" });
    expect(reddit.hook).toBeUndefined();
    expect(byId(captionChecks("x", { text: "Short." })).hook).toBeUndefined();
    expect(captionChecks("x", { text: "   " })).toEqual([{ id: "length", level: "warn", label: "No text yet", detail: "Write the post first." }]);
    expect(byId(captionChecks("x", { text: "x".repeat(300) })).length).toMatchObject({ level: "warn", label: "Over X's limit" });
  });
});

describe("an app's own platform rules (social 0.9)", () => {
  it("lays its changes over PLATFORMS field by field, and hands PLATFORMS back when there are none", () => {
    expect(resolvePlatformRules()).toBe(PLATFORMS);
    expect(resolvePlatformRules(null)).toBe(PLATFORMS);
    const rules = resolvePlatformRules({ facebook: { linkIn: "comment", foldAt: 140 }, linkedin: { foldAt: 140 } });
    expect(rules.facebook).toEqual({ ...PLATFORMS.facebook, linkIn: "comment", foldAt: 140 });
    expect(rules.linkedin.foldAt).toBe(140);
    expect(rules.x).toBe(PLATFORMS.x);
    // PLATFORMS itself is never changed.
    expect(PLATFORMS.facebook.linkIn).toBe("text");
    expect(measure("x", "x".repeat(250), resolvePlatformRules({ x: { max: 200 } })).fits).toBe(false);
  });

  it("refuses an override that isn't a rule, naming the platform and the field", () => {
    expect(() => resolvePlatformRules({ facebook: { linkIn: "elsewhere" as never } })).toThrow("platformRules.facebook.linkIn: expected one of text, comment, card, bio");
    expect(() => resolvePlatformRules({ myspace: { max: 10 } } as never)).toThrow('platformRules: "myspace" isn\'t a platform');
    expect(() => resolvePlatformRules({ x: { id: "threads" } as never })).toThrow("platformRules.x.id: not a field an app can change");
    expect(() => resolvePlatformRules({ x: { foldAt: 0 } })).toThrow("platformRules.x.foldAt: expected a whole number above 0");
    expect(() => resolvePlatformRules({ x: { image: { aspect: "16:9", carousel: false } as never } })).toThrow("platformRules.x.image");
    expect(resolvePlatformRules({ reddit: { image: { aspect: "1:1", carousel: false } } }).reddit.image).toEqual({ aspect: "1:1", carousel: false });
  });

  it("merges layers, a later layer's field over an earlier's", () => {
    expect(mergePlatformRuleOverrides(null, undefined)).toBeNull();
    expect(mergePlatformRuleOverrides({ facebook: { linkIn: "comment", hashtags: 3 } }, { facebook: { hashtags: 1 }, x: { foldAt: 100 } })).toEqual({ facebook: { linkIn: "comment", hashtags: 1 }, x: { foldAt: 100 } });
  });

  it("moves Facebook's link to the first comment in every draft, as LinkedIn's is, when the app says so", async () => {
    const around = { hook: "Saturdays", linkUrl: "https://example.com/hours", linkLabel: "Hours", hashtags: [], speaker: null };
    const moved = resolvePlatformRules({ facebook: { linkIn: "comment" } });
    expect(composeText("facebook", "Open 9 to 1.", around)).toContain("Hours: https://example.com/hours");
    expect(composeText("facebook", "Open 9 to 1.", around, null, null, moved)).not.toContain("https://");
    expect(firstCommentFor("facebook", around.linkUrl, around.linkLabel)).toBeNull();
    expect(firstCommentFor("facebook", around.linkUrl, around.linkLabel, moved)).toBe("Hours: https://example.com/hours");

    const source = launchSource({ key: "launch:1", facts: "We now open on Saturdays. Nine to one.", author: "Maple & Rye", voice: null, day: "2026-12-15", link: "https://example.com/hours", platforms: ["facebook", "linkedin", "instagram"], images: () => [] });
    const before = Object.fromEntries((await writePost(source, { complete: null, mode: "aside" })).map((d) => [d.platform, d]));
    expect(before.facebook!.text).toContain("https://example.com/hours");
    expect(before.facebook!.firstComment).toBeNull();
    const after = Object.fromEntries((await writePost(source, { complete: null, mode: "aside", platformRules: { facebook: { linkIn: "comment" } } })).map((d) => [d.platform, d]));
    expect(after.facebook!.text).not.toContain("https://");
    expect(after.facebook!.templateText).not.toContain("https://");
    expect(after.facebook!.firstComment).toBe("https://example.com/hours");
    // Exactly as LinkedIn's always is; Instagram's stays "Link in bio."
    expect(after.linkedin!.firstComment).toBe("https://example.com/hours");
    expect(after.instagram!.text).toContain("Link in bio.");
    await expect(writePost(source, { complete: null, platformRules: { facebook: { hashtags: -1 } } })).rejects.toThrow("platformRules.facebook.hashtags");
  });

  it("refuses, where the handler is made, rules that aren't rules and a platform that isn't one", () => {
    const base = { db: {} as never, tenantId: "*", authorize: () => true, compose: (): never => { throw new Error("never"); }, writer: () => ({ complete: null }) };
    expect(() => createSocialAdminHandlers({ ...base, platformRules: { facebook: { linkIn: "wall" as never } } })).toThrow("createSocialAdminHandlers: platformRules.facebook.linkIn: expected one of text, comment, card, bio");
    expect(() => createSocialAdminHandlers({ ...base, platforms: ["facebook", "myspace" as never] })).toThrow("createSocialAdminHandlers: platforms has myspace");
    expect(() => createSocialAdminHandlers({ ...base, platformRules: { facebook: { linkIn: "comment" } }, platforms: ["facebook"] })).not.toThrow();
  });

  it("lays a typed post out to match a hookFirst the app changed", () => {
    const facts = "We now open on Saturdays. Nine to one.";
    const base = { key: "launch:2", facts, author: "Maple & Rye", voice: null, day: "2026-12-15", link: null, images: () => [] } as const;
    expect(launchSource(base).template("facebook")).toEqual(["Nine to one."]);
    expect(launchSource({ ...base, platformRules: { facebook: { hookFirst: false } } }).template("facebook")).toEqual([facts]);
  });
});

describe("the screen's words that depend on the app", () => {
  it("says what the app's AI writes, never a sign-off it doesn't", () => {
    const complete = async () => "{}";
    expect(aiWritesOf({ complete: null })).toBe("nothing");
    expect(aiWritesOf({ complete })).toBe("words");
    expect(aiWritesOf({ complete, mode: "aside" })).toBe("hook-and-sign-off");
    expect(aiWritesOf({ complete, mode: "aside", candidates: 0 })).toBe("hook");
    const hook = composeHint({ businessName: "Riddler Go", aiWrites: "hook" });
    expect(hook).toContain("the AI writes only the line on the images");
    expect(hook).not.toContain("sign-off");
    expect(hook).toContain("Every draft waits here until you mark it ready.");
    expect(composeHint({ aiWrites: "hook-and-sign-off" })).toContain("a short sign-off");
    expect(composeHint({ aiWrites: "nothing" })).toContain("Your posts go out in your own words");
    expect(composeHint({ aiWrites: "words", businessName: "Maple & Rye" })).toContain("The AI writes Maple & Rye's posts for each platform");
    // Unknown (a handler from before 0.9): only what's always true.
    expect(composeHint({})).toBe("Type what's true in a sentence or two, numbers and all. Your posts keep your words for every fact. Every draft waits here until you mark it ready.");
    expect(composeHint({ workflow: "review" })).toContain("for you to approve");
  });

  it("names only the app's platforms in the hashtag hint, by their rules", () => {
    expect(hashtagHint(["facebook", "instagram", "tiktok"])).toBe("Hashtags (optional, up to five; Instagram and TikTok take all 5, Facebook the first 2)");
    expect(hashtagHint(["x", "bluesky", "linkedin"])).toBe("Hashtags (optional, up to five; LinkedIn takes all 5, Bluesky the first 3, X the first 2)");
    expect(hashtagHint(["x", "reddit", "discord"])).toBe("Hashtags (optional, up to five; X takes the first 2, Reddit and Discord none)");
    expect(hashtagHint(["reddit", "telegram"])).toBeNull();
    expect(hashtagHint(["facebook"], resolvePlatformRules({ facebook: { hashtags: 3 } }))).toBe("Hashtags (optional, up to five; Facebook takes the first 3)");
    expect(listOf(["A", "B", "C"])).toBe("A, B and C");
  });
});
