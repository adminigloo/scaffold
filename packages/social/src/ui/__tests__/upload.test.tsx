// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DraftImage, UploadedMedia } from "../../types.js";
import type { QueuePostView } from "../../view.js";
import type { LookChoices } from "../../wire.js";

/**
 * "USE YOUR OWN PHOTO OR VIDEO" ON THE POSTS SCREEN (social 0.8): the control
 * only where the app passed an uploader and the draft can change; reading,
 * uploading and recording the file with its progress, warnings and plain
 * errors; a person's own video shown as a preview with Send and Download and
 * no Make a video or Look controls; and the whole round trip over the real
 * handler. The browser's video encoder is faked, so "Make a video" shows
 * wherever the drawn cards would offer it.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const able = vi.fn(async () => true);
vi.mock("../../video/render.js", () => ({ canMakeVideo: () => able(), makeCardVideo: vi.fn() }));
const { PostQueue } = await import("../PostQueue.js");
const { OwnMedia, completeMedia } = await import("../upload.js");

const restore: (() => void)[] = [];
function stub(target: object, key: string, value: unknown) {
  const had = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { value, configurable: true, writable: true });
  restore.push(() => (had ? Object.defineProperty(target, key, had) : delete (target as Record<string, unknown>)[key]));
}
afterEach(() => {
  while (restore.length) restore.pop()!();
  document.body.innerHTML = "";
});

const CARDS: DraftImage[] = [1, 2].map((n) => ({ url: `https://example.com/api/social/card?kind=slide&n=${n}&sig=s`, alt: `Slide ${n}`, width: 1080, height: 1920 }));
const VIDEO: DraftImage = { url: "https://files.example.com/uploads/clip.mp4", alt: "", width: 1080, height: 1920, source: "upload", isVideo: true, durationSeconds: 9.4, drawn: CARDS };
const PHOTO: DraftImage = { url: "https://files.example.com/uploads/patio.jpg", alt: "The patio", width: 1080, height: 1350, source: "upload", isVideo: false, drawn: [CARDS[0]!] };

const view = (over: Partial<QueuePostView> = {}): QueuePostView => ({
  id: "p1",
  key: "launch:1",
  kind: "launch",
  platform: "tiktok",
  author: "Maple & Rye",
  day: "2026-10-27",
  title: "Open on Saturdays",
  text: "Saturdays, 9 to 1. #bakery",
  hook: "Saturdays, 9 to 1.",
  images: CARDS,
  firstComment: null,
  templateText: "Saturdays, 9 to 1.",
  writtenBy: "template",
  note: null,
  linkUrl: null,
  status: "draft",
  postedUrl: null,
  postedAt: null,
  expiresAt: null,
  expiresLabel: null,
  updatedAt: "2026-10-27T15:00:00.000Z",
  ...over,
});

const noop = async () => undefined;
const ACTIONS = { save: noop, approve: noop, markPosted: noop, skip: noop, restyle: noop, setMedia: noop, restoreCards: noop };
const UPLOADER = async () => ({ url: "https://files.example.com/uploads/x.mp4", width: 1080, height: 1920, isVideo: true });
const LOOKS: LookChoices = { label: "Background", options: [{ key: "spray", name: "Spray paint" }] };
const CONTROL = ">Use your own photo or video<";

async function mount(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
  return { container, unmount: () => act(async () => root.unmount()) };
}

/** Let fetches and renders finish, up to a couple of seconds. */
async function settle(until: () => boolean, label: string) {
  for (let i = 0; i < 200 && !until(); i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  expect(until(), label).toBe(true);
}

const buttonNamed = (container: HTMLElement, name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(name)) as HTMLButtonElement | undefined;

/** A file chosen in the picker. */
async function choose(container: HTMLElement, file: File) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const clipFile = () => new File([new Uint8Array([0, 0, 0, 24])], "clip.mp4", { type: "video/mp4" });

describe("the upload control", () => {
  it("isn't there without the app's uploader, and is with it", () => {
    expect(renderToStaticMarkup(<PostQueue posts={[view()]} actions={ACTIONS} />)).not.toContain(CONTROL);
    expect(renderToStaticMarkup(<PostQueue posts={[view()]} actions={ACTIONS} uploadMedia={UPLOADER} />)).toContain(CONTROL);
  });

  it("isn't there for someone who may only look, on a post that's gone out, on a platform with no pictures, or without the action that records it", () => {
    const { setMedia: _unused, ...withoutSetMedia } = ACTIONS;
    for (const [label, element] of [
      ["read-only", <PostQueue posts={[view()]} actions={ACTIONS} uploadMedia={UPLOADER} readOnly />],
      ["no actions", <PostQueue posts={[view()]} uploadMedia={UPLOADER} />],
      ["posted", <PostQueue posts={[view({ status: "posted", postedUrl: "https://tiktok.com/@a/video/1" })]} actions={ACTIONS} uploadMedia={UPLOADER} />],
      ["expired", <PostQueue posts={[view({ status: "expired" })]} actions={ACTIONS} uploadMedia={UPLOADER} />],
      ["reddit", <PostQueue posts={[view({ platform: "reddit", images: [] })]} actions={ACTIONS} uploadMedia={UPLOADER} />],
      ["no setMedia", <PostQueue posts={[view()]} actions={withoutSetMedia} uploadMedia={UPLOADER} />],
    ] as const) {
      expect(renderToStaticMarkup(element), label).not.toContain(CONTROL);
    }
    // On an approved post (not yet posted) it's there.
    expect(renderToStaticMarkup(<PostQueue posts={[view({ status: "approved" })]} actions={ACTIONS} uploadMedia={UPLOADER} />)).toContain(CONTROL);
  });

  it("opens the picker for photos and videos from a 44px button, reads the file, uploads it with progress, and records it with the size filled in", async () => {
    let finish: (media: UploadedMedia) => void = () => undefined;
    const uploads: { postId: string; platform: string; name: string }[] = [];
    const uploadMedia = vi.fn(
      (input: { file: File; postId: string; platform: string; onProgress?: (fraction: number) => void }) =>
        new Promise<UploadedMedia>((resolve) => {
          uploads.push({ postId: input.postId, platform: input.platform, name: input.file.name });
          input.onProgress?.(0.42);
          finish = resolve;
        }),
    );
    const setMedia = vi.fn(async (_id: string, _media: UploadedMedia) => undefined);
    const m = await mount(<OwnMedia postId="p1" platform="tiktok" uploadMedia={uploadMedia} setMedia={setMedia} measure={async () => ({ width: 1920, height: 1080, isVideo: true, durationSeconds: 12 })} />);
    const input = m.container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("accept")).toBe("image/*,video/*");
    expect(input.tabIndex).toBe(-1);
    const opened = vi.spyOn(input, "click").mockImplementation(() => undefined);
    const button = buttonNamed(m.container, "Use your own photo or video")!;
    expect(button.className).toContain("social-button");
    await act(async () => button.click());
    expect(opened).toHaveBeenCalledTimes(1);

    await choose(m.container, clipFile());
    expect(uploads).toEqual([{ postId: "p1", platform: "tiktok", name: "clip.mp4" }]);
    expect(m.container.querySelector('[role="status"]')?.textContent).toBe("Uploading… 42%");
    expect(button.disabled).toBe(true);
    // A plain warning, never a block: the upload goes on.
    expect(m.container.querySelector(".social-warning")?.textContent).toBe("TikTok shows 9:16 (tall). This one is 16:9, so it may be cropped or shown with bars.");

    // The uploader only stored the bytes: the size and length the browser read go in.
    await act(async () => finish({ url: "https://files.example.com/uploads/clip.mp4", width: 0, height: 0, isVideo: true }));
    await settle(() => setMedia.mock.calls.length === 1, "recorded");
    expect(setMedia.mock.calls[0]).toEqual(["p1", { url: "https://files.example.com/uploads/clip.mp4", width: 1920, height: 1080, isVideo: true, durationSeconds: 12 }]);
    // The live region stays, empty, so the next upload's progress is heard too.
    await settle(() => m.container.querySelector('[role="status"]')?.textContent === "", "done");
    expect(button.disabled).toBe(false);
    await m.unmount();
  });

  it("says in plain words what went wrong, and Try again picks up where it stopped", async () => {
    let tries = 0;
    const uploadMedia = vi.fn(async () => {
      tries += 1;
      if (tries === 1) throw new Error("network down");
      return { url: "https://files.example.com/uploads/clip.mp4", width: 1080, height: 1920, isVideo: true };
    });
    const answers = [{ error: "That post can't change now: it's been posted or skipped, or it expired." }, undefined];
    const setMedia = vi.fn(async () => answers.shift());
    const m = await mount(<OwnMedia postId="p1" platform="tiktok" uploadMedia={uploadMedia} setMedia={setMedia} measure={async () => null} />);
    await choose(m.container, clipFile());
    await settle(() => m.container.querySelector('[role="alert"]') !== null, "the upload failed");
    expect(m.container.querySelector('[role="alert"]')?.textContent).toContain("The upload didn't finish (network down). Check your connection and try again.");
    await act(async () => buttonNamed(m.container, "Try again")!.click());
    await settle(() => setMedia.mock.calls.length === 1, "uploaded the second time");
    await settle(() => m.container.querySelector('[role="alert"]')?.textContent?.includes("can't change now") ?? false, "the record was refused");
    // Trying again records the stored file again; it isn't uploaded a third time.
    await act(async () => buttonNamed(m.container, "Try again")!.click());
    await settle(() => setMedia.mock.calls.length === 2, "recorded");
    expect(uploadMedia).toHaveBeenCalledTimes(2);
    await settle(() => m.container.querySelector('[role="alert"]') === null, "no error left");

    await choose(m.container, new File(["hello"], "notes.txt", { type: "text/plain" }));
    expect(m.container.querySelector('[role="alert"]')?.textContent).toContain("That file isn't a photo or a video.");
    expect(uploadMedia).toHaveBeenCalledTimes(2);

    // Nobody knows its size (the uploader said 0 and this browser couldn't read it): it isn't sent half-known.
    const blind = await mount(<OwnMedia postId="p2" platform="x" uploadMedia={async () => ({ url: "https://files.example.com/u/a.heic", width: 0, height: 0, isVideo: false })} setMedia={setMedia} measure={async () => null} />);
    await choose(blind.container, new File(["x"], "a.heic", { type: "image/heic" }));
    await settle(() => blind.container.querySelector('[role="alert"]') !== null, "refused");
    expect(blind.container.querySelector('[role="alert"]')?.textContent).toContain("couldn't read the file's size");
    expect(setMedia).toHaveBeenCalledTimes(2);
    await m.unmount();
    await blind.unmount();
  });

  it("fills only what the uploader left out", () => {
    const read = { width: 1920, height: 1080, isVideo: true, durationSeconds: 12 };
    expect(completeMedia({ url: "https://f/a.mp4", width: 720, height: 1280, isVideo: true, durationSeconds: 8, alt: "A" }, read)).toEqual({ url: "https://f/a.mp4", width: 720, height: 1280, isVideo: true, durationSeconds: 8, alt: "A" });
    expect(completeMedia({ url: "https://f/a.mp4", width: 0, height: 0, isVideo: true }, read)).toEqual({ url: "https://f/a.mp4", width: 1920, height: 1080, isVideo: true, durationSeconds: 12 });
    expect(completeMedia({ url: "https://f/a.jpg", width: 0, height: 0, isVideo: false }, { width: 800, height: 600, isVideo: false })).toEqual({ url: "https://f/a.jpg", width: 800, height: 600, isVideo: false });
    expect(completeMedia({ url: "https://f/a.jpg", width: 0, height: 0, isVideo: false }, null)).toBeNull();
  });
});

describe("a post carrying a person's own file", () => {
  it("shows her video as a muted, looping, inline preview with Download video, and no Make a video or Look controls", async () => {
    const restoreCards = vi.fn(async (_id: string) => undefined);
    // The drawn cards first: Make a video and the Look controls are there, so their absence below means something.
    const drawn = await mount(<PostQueue posts={[view()]} actions={ACTIONS} looks={LOOKS} uploadMedia={UPLOADER} />);
    expect(buttonNamed(drawn.container, "Make a video")).toBeTruthy();
    expect(drawn.container.querySelector(".social-look")).not.toBeNull();
    await drawn.unmount();

    const m = await mount(<PostQueue posts={[view({ images: [VIDEO] })]} actions={{ ...ACTIONS, restoreCards }} looks={LOOKS} uploadMedia={UPLOADER} />);
    const preview = m.container.querySelector(".social-panel video") as HTMLVideoElement;
    expect(preview.getAttribute("src")).toBe(VIDEO.url);
    expect([preview.muted, preview.hasAttribute("playsinline"), preview.hasAttribute("loop"), preview.hasAttribute("controls")]).toEqual([true, true, true, true]);
    expect(preview.getAttribute("aria-label")).toBe("Your video for TikTok, 9 seconds");
    expect(m.container.querySelector(".social-panel img")).toBeNull();
    expect(buttonNamed(m.container, "Make a video")).toBeUndefined();
    expect(m.container.querySelector(".social-look")).toBeNull();
    expect(buttonNamed(m.container, "Download video")).toBeTruthy();
    expect(buttonNamed(m.container, "Download image")).toBeUndefined();
    // Its first frame in the post's strip, named as hers.
    expect(m.container.querySelector(".social-sets video")?.getAttribute("src")).toBe(VIDEO.url);
    expect(m.container.querySelector(".social-sets")?.textContent).toContain("TikTok · your video");
    expect(m.container.textContent).toContain("The hook (not on your video)");
    expect(m.container.textContent).toContain("In TikTok: your video goes up as it is.");
    expect(m.container.textContent).not.toContain("make them a video");
    expect(buttonNamed(m.container, "Use another photo or video")).toBeTruthy();

    await act(async () => buttonNamed(m.container, "Use the drawn cards again")!.click());
    expect(restoreCards).toHaveBeenCalledWith("p1");
    await m.unmount();
  });

  it("keeps the Look controls while another platform still shows its cards", async () => {
    const m = await mount(<PostQueue posts={[view({ images: [VIDEO] }), view({ id: "p2", platform: "instagram", images: [{ ...CARDS[0]!, height: 1350 }] })]} actions={ACTIONS} looks={LOOKS} uploadMedia={UPLOADER} />);
    expect(m.container.querySelector(".social-look")).not.toBeNull();
    await m.unmount();
  });

  it("lets her photo sit as the picture, with Download image, and says plainly what it is on each platform", () => {
    const x = renderToStaticMarkup(<PostQueue posts={[view({ platform: "x", images: [PHOTO] })]} actions={ACTIONS} uploadMedia={UPLOADER} />);
    expect(x).toContain(`src="${PHOTO.url}"`);
    expect(x).toContain("Download image");
    expect(x).toContain("Your own photo is the picture for X, and it stays still: for a post that moves, use your own video instead.");
    expect(x).not.toContain("For a post that moves: Make a video");
    // A 4:5 photo on X's 1:1: a warning, the photo still on the post.
    expect(x).toContain("X shows 1:1 (square). This one is 4:5, so it may be cropped or shown with bars.");
    // Its one kept card can come back.
    expect(x).toContain(">Use the drawn cards again<");
    const ownOnly = renderToStaticMarkup(<PostQueue posts={[view({ platform: "x", images: [{ ...PHOTO, drawn: [] }] })]} actions={ACTIONS} uploadMedia={UPLOADER} />);
    expect(ownOnly).toContain(">Remove your photo<");
    // The drawn cards' own note stays as it was.
    expect(renderToStaticMarkup(<PostQueue posts={[view({ platform: "x", images: [CARDS[0]!] })]} actions={ACTIONS} />)).toContain("Make a video, then upload the video in X in place of the picture.");
  });
});

describe("the posts screen with an uploader, over the real handler", () => {
  it("puts her video on a platform, shows it, and puts the drawn cards back", async () => {
    const { createTestDb } = await import("../../__tests__/pglite.js");
    const { createSocialAdminHandlers } = await import("../../handlers.js");
    const { launchSource } = await import("../../sources.js");
    const { PostsAdmin } = await import("../PostsAdmin.js");
    const db = await createTestDb();
    try {
      const { handle } = createSocialAdminHandlers({
        db: db.db,
        tenantId: "alpha",
        authorize: () => ({ userId: "u1" }),
        compose: (input) =>
          launchSource({ key: input.key, facts: input.facts, author: "Alpha Lawn Care", voice: null, day: input.day, link: "https://example.com/alpha", hashtags: input.hashtags, platforms: ["tiktok"], images: () => CARDS }),
        writer: () => ({ complete: null }),
        allowMediaUrl: (url) => url.startsWith("https://files.example.com/uploads/"),
        today: () => "2026-10-27",
      });
      const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => handle(new Request(new URL(String(input), "http://localhost"), init))) as typeof fetch;
      // No object URLs here, so the screen can't read the file and the uploader's size stands.
      stub(URL, "createObjectURL", undefined);
      const uploadMedia = vi.fn(async (input: { file: File; postId: string; platform: string; onProgress?: (fraction: number) => void }) => {
        input.onProgress?.(1);
        return { url: "https://files.example.com/uploads/clip.mp4", width: 1080, height: 1920, isVideo: true, durationSeconds: 9 };
      });
      const m = await mount(<PostsAdmin baseUrl="/api/admin/posts" canManage fetcher={fetcher} uploadMedia={uploadMedia} />);
      await settle(() => m.container.querySelector("form.social-compose") !== null, "the screen loaded");
      const form = m.container.querySelector("form.social-compose") as HTMLFormElement;
      const facts = form.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(facts), "value")!.set!.call(facts, "We now mow on Saturdays, 8 to noon.");
      facts.dispatchEvent(new Event("input", { bubbles: true }));
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle(() => buttonNamed(m.container, "Use your own photo or video") !== undefined, "the TikTok draft, with the control");

      await choose(m.container, clipFile());
      await settle(() => m.container.querySelector(".social-panel video") !== null, "her video on the post");
      expect(uploadMedia.mock.calls[0]![0]).toMatchObject({ platform: "tiktok" });
      expect(m.container.querySelector(".social-panel video")?.getAttribute("src")).toBe("https://files.example.com/uploads/clip.mp4");

      await act(async () => buttonNamed(m.container, "Use the drawn cards again")!.click());
      await settle(() => m.container.querySelector(".social-panel video") === null && m.container.querySelectorAll(".social-panel .social-images img").length === 2, "the cards back");
      await m.unmount();
    } finally {
      await db.close();
    }
  });
});
