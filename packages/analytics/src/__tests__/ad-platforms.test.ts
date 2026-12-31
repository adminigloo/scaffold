import { describe, expect, it } from "vitest";
import { AD_LINK_TAGS, AD_PLATFORMS, isAdPlatform, platformFromUtmSource } from "../ad-platforms.js";

describe("platformFromUtmSource", () => {
  it("reads Meta's several utm_source spellings", () => {
    for (const source of ["facebook", "fb", "instagram", "ig", "meta", "an", "messenger", "msg", "Facebook", " FB "]) {
      expect(platformFromUtmSource(source)).toBe("meta");
    }
  });

  it("reads the other platforms", () => {
    expect(platformFromUtmSource("tiktok")).toBe("tiktok");
    expect(platformFromUtmSource("google")).toBe("google");
    expect(platformFromUtmSource("adwords")).toBe("google");
    expect(platformFromUtmSource("youtube")).toBe("google");
    expect(platformFromUtmSource("pinterest")).toBe("pinterest");
  });

  it("strips an _ads/-ads/ads ending before matching", () => {
    expect(platformFromUtmSource("facebook_ads")).toBe("meta");
    expect(platformFromUtmSource("facebook-ads")).toBe("meta");
    expect(platformFromUtmSource("googleads")).toBe("google");
  });

  it("is other for anything else, blank or missing", () => {
    expect(platformFromUtmSource("newsletter")).toBe("other");
    expect(platformFromUtmSource("")).toBe("other");
    expect(platformFromUtmSource(null)).toBe("other");
    expect(platformFromUtmSource(undefined)).toBe("other");
  });
});

describe("isAdPlatform", () => {
  it("is true only for the four platforms the spend table carries", () => {
    for (const platform of AD_PLATFORMS) expect(isAdPlatform(platform)).toBe(true);
    expect(isAdPlatform("other")).toBe(false);
    expect(isAdPlatform("snapchat")).toBe(false);
  });
});

describe("AD_LINK_TAGS", () => {
  it("lists only platforms with a verified macro syntax — Meta and TikTok, never a guessed Google/Pinterest one", () => {
    expect(AD_LINK_TAGS.map((tag) => tag.platform).sort()).toEqual(["meta", "tiktok"]);
    for (const tag of AD_LINK_TAGS) {
      expect(tag.params).toContain("utm_source=");
      expect(tag.params).toContain("utm_campaign=");
      expect(tag.where.length).toBeGreaterThan(10);
    }
  });
});
