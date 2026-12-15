// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLATFORMS, resolvePlatformRules } from "../../platforms.js";
import type { DraftImage, UploadedMedia } from "../../types.js";
import { postAnchor, type QueuePostView } from "../../view.js";
import type { QueueWire } from "../../wire.js";

/**
 * THE POST BUILDER ON THE POSTS SCREEN (social 0.9): each platform's phone
 * preview (cut at its feed's fold, with its "…more"), the caption checklist
 * beside the editor and how it follows what's typed, Draft → Ready → Posted,
 * the app's platform rules on the screen, "Keep this video on the post" after
 * Make a video, and the whole screen over the real handler: the compose hint
 * that promises no sign-off the writer doesn't write, the hashtag hint for the
 * app's platforms, "Jump to it", and Facebook's link in the first comment.
 * The browser's video encoder is faked; no AI is called (the writer's
 * `complete` is a stub).
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const made = vi.fn(async () => ({ blob: new Blob([new Uint8Array([0, 0, 0, 24])], { type: "video/mp4" }), seconds: 7.5 }));
vi.mock("../../video/render.js", () => ({ canMakeVideo: async () => true, makeCardVideo: () => made() }));
const { PostQueue } = await import("../PostQueue.js");
const { PhonePreview, handleOf } = await import("../preview.js");

afterEach(() => {
  document.body.innerHTML = "";
});

const SLIDES: DraftImage[] = [1, 2, 3].map((n) => ({ url: `https://example.com/api/social/card?kind=slide&n=${n}&sig=s`, alt: `Slide ${n}`, width: 1080, height: 1350 }));
const TALL: DraftImage[] = SLIDES.map((s) => ({ ...s, height: 1920 }));
const LONG = "Saturdays are back at Maple & Rye, nine to one, with the fall menu, the patio heaters and a new pie every single week through the end of the year.";

const view = (over: Partial<QueuePostView> = {}): QueuePostView => ({
  id: "p1",
  key: "launch:1",
  kind: "launch",
  platform: "instagram",
  author: "Maple & Rye",
  day: "2026-12-15",
  title: "Open on Saturdays",
  text: "Saturdays are back, 9 to 1.\n\nCome by for the new menu.\n\nLink in bio.\n\n#bakery",
  hook: "Saturdays, 9 to 1.",
  images: SLIDES,
  firstComment: null,
  templateText: "Saturdays are back, 9 to 1.",
  writtenBy: "template",
  note: null,
  linkUrl: "https://example.com/hours",
  status: "draft",
  postedUrl: null,
  postedAt: null,
  expiresAt: null,
  expiresLabel: null,
  updatedAt: "2026-12-15T15:00:00.000Z",
  ...over,
});

const noop = async () => undefined;
const ACTIONS = { save: noop, approve: noop, markPosted: noop, skip: noop, setMedia: noop, restoreCards: noop };

async function mount(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
  return { container, unmount: () => act(async () => root.unmount()) };
}

async function settle(until: () => boolean, label: string) {
  for (let i = 0; i < 200 && !until(); i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  expect(until(), label).toBe(true);
}

function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

const buttonNamed = (container: HTMLElement, name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(name)) as HTMLButtonElement | undefined;
const check = (container: HTMLElement, id: string) => container.querySelector(`.social-checklist li[data-check="${id}"]`);

describe("the phone preview", () => {
  it("shows Instagram's caption under the picture, cut at its fold with '… more', the carousel's count and the account's handle", () => {
    const html = renderToStaticMarkup(<PhonePreview platform="instagram" rule={PLATFORMS.instagram} author="Maple & Rye" text={LONG} images={SLIDES} />);
    expect(html).toContain('data-layout="photo"');
    expect(html).toContain(">maplerye </b>");
    expect(html).toContain('<span class="social-phone-more">… more</span>');
    expect(html).toContain(">1/3<");
    expect(html).toContain("with the fall menu, the patio heaters and a new pie every");
    expect(html).not.toContain("through the end of the year");
    expect(html).toContain("Instagram shows about 125 characters before &quot;more&quot;, and");
    // The chrome is drawn for the eye only; the words are what a screen reader hears.
    expect(html).toMatch(/<div class="social-phone-media" style="aspect-ratio:1080 \/ 1350" aria-hidden="true">/);
    expect(html).toContain('aria-label="How it looks on Instagram, as a preview"');
  });

  it("lays TikTok's caption over a 9:16 video, cut at its 90", () => {
    const html = renderToStaticMarkup(<PhonePreview platform="tiktok" rule={PLATFORMS.tiktok} author="Maple & Rye" text={LONG} images={TALL} />);
    expect(html).toContain('data-layout="full"');
    expect(html).toContain("aspect-ratio:9 / 16");
    expect(html).toContain(">@maplerye</b>");
    expect(html).toContain("the patio heaters and<span class=\"social-phone-more\">… more</span>");
    expect(html).not.toContain("a new pie");
    // A person's own video plays there in place of the slides.
    const own = renderToStaticMarkup(<PhonePreview platform="tiktok" rule={PLATFORMS.tiktok} author="Maple & Rye" text="Short." images={[{ url: "https://files.example.com/clip.mp4", alt: "", width: 1080, height: 1920, source: "upload", isVideo: true }]} />);
    expect(own).toContain('<video src="https://files.example.com/clip.mp4"');
    expect(own).not.toContain("… more");
  });

  it("puts Facebook's and LinkedIn's text over the picture with their own 'see more', and the first comment under it where the link goes there", () => {
    const long = `${LONG} ${LONG} ${LONG} ${LONG}`;
    const facebook = renderToStaticMarkup(<PhonePreview platform="facebook" rule={PLATFORMS.facebook} author="Maple & Rye" text={long} images={SLIDES} firstComment="https://example.com/hours" />);
    expect(facebook).toContain('data-layout="card"');
    expect(facebook).toContain("… See more");
    // Facebook's link is in the text by default: no comment shown.
    expect(facebook).not.toContain("social-phone-comment");
    const moved = resolvePlatformRules({ facebook: { linkIn: "comment" } });
    const withComment = renderToStaticMarkup(<PhonePreview platform="facebook" rule={moved.facebook} author="Maple & Rye" text="Saturdays." images={SLIDES} firstComment="https://example.com/hours" />);
    expect(withComment).toContain('<p class="social-phone-comment"><b class="social-phone-name">Maple &amp; Rye</b> <span class="social-phone-tag">https://example.com/hours</span></p>');
    const linkedin = renderToStaticMarkup(<PhonePreview platform="linkedin" rule={PLATFORMS.linkedin} author="Maple & Rye" text={long} images={[SLIDES[0]!]} />);
    expect(linkedin).toContain("…see more");
    expect(linkedin).toContain("<span>Repost</span>");
  });

  it("shows a feed that doesn't fold a post whole, and Reddit as a title and a body", () => {
    const x = renderToStaticMarkup(<PhonePreview platform="x" rule={PLATFORMS.x} author="Maple & Rye" text={LONG} images={[]} />);
    expect(x).toContain("through the end of the year");
    expect(x).not.toContain("more</span>");
    expect(x).toContain("X shows the whole post.");
    const reddit = renderToStaticMarkup(<PhonePreview platform="reddit" rule={PLATFORMS.reddit} author="Maple & Rye" text={"Open Saturdays\n\nNine to one."} images={[]} />);
    expect(reddit).toContain('<p class="social-phone-title">Open Saturdays</p>');
    expect(handleOf("Café Olé & Co.")).toBe("cafeoleco.");
  });
});

describe("each platform's panel", () => {
  it("has the checklist and the preview beside the editor, and the steps Draft → Ready → Posted", () => {
    const html = renderToStaticMarkup(<PostQueue posts={[view()]} actions={ACTIONS} />);
    expect(html).toContain('<div class="social-builder"><div class="social-builder-edit">');
    expect(html).toContain("Checklist <span class=\"social-checklist-sub\">(tips, never required)</span>");
    expect(html).toMatch(/<li data-check="hook" data-level="ok">/);
    expect(html).toContain('class="social-phone"');
    expect(html).toMatch(/<ol class="social-steps" aria-label="Where it stands"><li data-status="draft" aria-current="step">/);
    // Marked ready: Draft is done, Ready is the step it's at.
    expect(renderToStaticMarkup(<PostQueue posts={[view({ status: "approved" })]} actions={ACTIONS} />)).toMatch(/<li data-status="draft" data-done="true">.*?<li data-status="approved" aria-current="step">/);
    // Gone out: no checklist (nothing left to change), the preview of how it went.
    const posted = renderToStaticMarkup(<PostQueue posts={[view({ status: "posted", postedUrl: "https://instagram.com/p/1" })]} actions={ACTIONS} />);
    expect(posted).not.toContain('class="social-checklist"');
    expect(posted).toContain('class="social-phone"');
    expect(renderToStaticMarkup(<PostQueue posts={[view({ status: "skipped" })]} actions={ACTIONS} />)).toContain('<span class="social-chip" data-status="skipped">Skipped</span>');
  });

  it("follows the text as it's typed: the preview and the checklist change with it", async () => {
    const m = await mount(<PostQueue posts={[view()]} actions={ACTIONS} />);
    expect(check(m.container, "hook")?.getAttribute("data-level")).toBe("ok");
    expect(m.container.querySelector(".social-phone-more")).toBeNull();
    await act(async () => setValue(m.container.querySelector("textarea.social-text") as HTMLTextAreaElement, `${LONG}\n\n#a #b #c #d #e #f`));
    expect(check(m.container, "hook")?.getAttribute("data-level")).toBe("warn");
    expect(check(m.container, "hashtags")?.textContent).toContain("6 hashtags.");
    expect(m.container.querySelector(".social-phone-more")?.textContent).toBe("… more");
    // Advice only: the post can still be marked ready.
    expect(buttonNamed(m.container, "Mark ready")!.disabled).toBe(false);
    await m.unmount();
  });

  it("reads the app's platform rules: Facebook's link in the first comment, and a slip in them never takes the queue down", () => {
    const facebook = view({ platform: "facebook", text: "Saturdays are back.", firstComment: "https://example.com/hours", images: SLIDES });
    const html = renderToStaticMarkup(<PostQueue posts={[facebook]} actions={ACTIONS} platformRules={{ facebook: { linkIn: "comment" } }} />);
    expect(html).toContain(", in the first comment");
    expect(html).toMatch(/<li data-check="link" data-level="ok">.*?Link in the first comment/);
    expect(html).toContain('class="social-phone-comment"');
    const plain = renderToStaticMarkup(<PostQueue posts={[facebook]} actions={ACTIONS} />);
    expect(plain).not.toContain(", in the first comment");
    expect(renderToStaticMarkup(<PostQueue posts={[facebook]} actions={ACTIONS} platformRules={{ facebook: { linkIn: "nowhere" as never } }} />)).toContain("Facebook");
  });
});

describe("keeping a made video on the post", () => {
  it("says the video lives only in this tab, then uploads it through the app's uploader and records it with its size, length and the hook", async () => {
    const uploads: { postId: string; platform: string; name: string; type: string }[] = [];
    const uploadMedia = vi.fn(async (input: { file: File; postId: string; platform: string; onProgress?: (fraction: number) => void }) => {
      uploads.push({ postId: input.postId, platform: input.platform, name: input.file.name, type: input.file.type });
      input.onProgress?.(0.5);
      return { url: "https://files.example.com/social/launch-1-instagram.mp4", width: 0, height: 0, isVideo: true };
    });
    const setMedia = vi.fn(async (_id: string, _media: UploadedMedia) => undefined);
    const m = await mount(<PostQueue posts={[view()]} actions={{ ...ACTIONS, setMedia }} uploadMedia={uploadMedia} />);
    await act(async () => buttonNamed(m.container, "Make a video")!.click());
    await settle(() => buttonNamed(m.container, "Keep this video on the post") !== undefined, "the video made");
    expect(m.container.textContent).toContain("This video lives only in this tab: reload or close the page and it's gone. Keep it on the post to send it from your phone later.");

    await act(async () => buttonNamed(m.container, "Keep this video on the post")!.click());
    await settle(() => setMedia.mock.calls.length === 1, "recorded on the post");
    expect(uploads).toEqual([{ postId: "p1", platform: "instagram", name: "launch-1-instagram.mp4", type: "video/mp4" }]);
    expect(setMedia.mock.calls[0]).toEqual(["p1", { url: "https://files.example.com/social/launch-1-instagram.mp4", width: 1080, height: 1350, isVideo: true, durationSeconds: 7.5, alt: "Saturdays, 9 to 1." }]);
    await settle(() => m.container.textContent?.includes("Kept on the post") ?? false, "kept");
    expect(m.container.textContent).not.toContain("lives only in this tab");
    await m.unmount();
  });

  it("says what went wrong with Try again, and without the app's uploader says to download it", async () => {
    let tries = 0;
    const uploadMedia = vi.fn(async () => {
      tries += 1;
      if (tries === 1) throw new Error("network down");
      return { url: "https://files.example.com/social/a.mp4", width: 1080, height: 1350, isVideo: true };
    });
    const setMedia = vi.fn(async () => undefined);
    const m = await mount(<PostQueue posts={[view()]} actions={{ ...ACTIONS, setMedia }} uploadMedia={uploadMedia} />);
    await act(async () => buttonNamed(m.container, "Make a video")!.click());
    await settle(() => buttonNamed(m.container, "Keep this video on the post") !== undefined, "the video made");
    await act(async () => buttonNamed(m.container, "Keep this video on the post")!.click());
    await settle(() => m.container.querySelector('.social-keep [role="alert"]') !== null, "the upload failed");
    expect(m.container.querySelector('.social-keep [role="alert"]')?.textContent).toContain("The upload didn't finish (network down). Check your connection and try again.");
    await act(async () => buttonNamed(m.container, "Try again")!.click());
    await settle(() => setMedia.mock.calls.length === 1, "kept the second time");
    await m.unmount();

    const alone = await mount(<PostQueue posts={[view()]} actions={ACTIONS} />);
    await act(async () => buttonNamed(alone.container, "Make a video")!.click());
    await settle(() => alone.container.textContent?.includes("Download it to keep it.") ?? false, "the note without an uploader");
    expect(buttonNamed(alone.container, "Keep this video on the post")).toBeUndefined();
    await alone.unmount();
  });
});

describe("the posts screen with the app's rules, over the real handler", () => {
  it("promises no sign-off, hints the app's own platforms' hashtags, jumps to the new post, and puts Facebook's link in the first comment", async () => {
    const { createTestDb } = await import("../../__tests__/pglite.js");
    const { createSocialAdminHandlers } = await import("../../handlers.js");
    const { launchSource } = await import("../../sources.js");
    const { PostsAdmin } = await import("../PostsAdmin.js");
    const db = await createTestDb();
    try {
      // A stub for the app's metered call: the hook alone, as candidates 0 asks. No AI is reached.
      const complete = vi.fn(async () => JSON.stringify({ hook: "Saturday mowing is here" }));
      const { handle } = createSocialAdminHandlers({
        db: db.db,
        tenantId: "alpha",
        authorize: () => ({ userId: "u1" }),
        compose: (input) => launchSource({ key: input.key, facts: input.facts, author: "Alpha Lawn Care", voice: "Plain and warm.", day: input.day, link: "https://example.com/alpha", hashtags: input.hashtags, platforms: ["facebook", "instagram", "tiktok"], images: () => [] }),
        writer: () => ({ complete, mode: "aside", candidates: 0 }),
        platformRules: { facebook: { linkIn: "comment" } },
        platforms: ["facebook", "instagram", "tiktok"],
        today: () => "2026-12-15",
      });
      const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => handle(new Request(new URL(String(input), "http://localhost"), init))) as typeof fetch;

      // What the screen is handed: the app's rules, what its AI writes, its platforms. Listing calls no AI.
      const wire = (await (await fetcher("/api/admin/posts/v1/admin/posts")).json()) as QueueWire;
      expect([wire.platformRules, wire.aiWrites, wire.platforms]).toEqual([{ facebook: { linkIn: "comment" } }, "hook", ["facebook", "instagram", "tiktok"]]);
      expect(complete).not.toHaveBeenCalled();

      const m = await mount(<PostsAdmin baseUrl="/api/admin/posts" canManage businessName="Alpha Lawn Care" fetcher={fetcher} />);
      await settle(() => m.container.querySelector("form.social-compose") !== null, "the screen loaded");
      const form = m.container.querySelector("form.social-compose") as HTMLFormElement;
      expect(form.textContent).toContain("Alpha Lawn Care's posts keep your words for every fact; the AI writes only the line on the images, using only your numbers. Every draft waits here until you mark it ready.");
      expect(form.textContent).not.toContain("sign-off");
      expect(form.textContent).toContain("Hashtags (optional, up to five; Instagram and TikTok take all 5, Facebook the first 2)");

      setValue(form.querySelector("textarea")!, "We now mow on Saturdays, 8 to noon. Book a slot today.");
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle(() => buttonNamed(m.container, "Jump to it") !== undefined, "written, with Jump to it");
      expect(complete).toHaveBeenCalledTimes(1);
      const card = m.container.querySelector("article.social-post") as HTMLElement;
      expect(card.getAttribute("data-fresh")).toBe("true");
      expect(card.querySelector(".social-chip-new")?.textContent).toBe("New");
      await act(async () => buttonNamed(m.container, "Jump to it")!.click());
      expect(document.activeElement).toBe(card);
      expect(card.id.startsWith(postAnchor("launch:"))).toBe(true);

      // Facebook's tab: the link in the first comment, as the app's rules have it, and not in the text.
      const tab = [...m.container.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.startsWith("Facebook")) as HTMLButtonElement;
      await act(async () => tab.click());
      const panel = m.container.querySelector('[role="tabpanel"]') as HTMLElement;
      expect((panel.querySelector("textarea.social-text") as HTMLTextAreaElement).value).not.toContain("https://");
      expect((panel.querySelector(".social-comment input") as HTMLInputElement).value).toBe("https://example.com/alpha");
      expect(panel.textContent).toContain(", in the first comment");
      expect(panel.querySelector('.social-checklist li[data-check="link"]')?.textContent).toContain("Link in the first comment");
      expect(panel.querySelector('.social-checklist li[data-check="cta"]')?.getAttribute("data-level")).toBe("ok");
      await m.unmount();
    } finally {
      await db.close();
    }
  });
});
