// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Scene } from "../video/scene.js";

/**
 * <ScenePlayer> (../ui/scene.tsx, social 0.8): the app's stage shown live with a time bar,
 * and made into a video: the scene handed to the encoder at the player's frame rate and loop
 * count, then Download video. The encoder is faked here (the real one is checked in a real
 * browser), as in video-ui.test.tsx. And bakeSvg (../video/scene.ts): a drawing styled by the
 * page's CSS, written out with its styles on it.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const make = vi.fn();
vi.mock("../video/render.js", () => ({ canMakeVideo: async () => true, makeSceneVideo: (...args: unknown[]) => make(...args) }));
const { ScenePlayer } = await import("../ui/scene.js");
const { bakeSvg } = await import("../video/scene.js");

// The player's live clock runs on animation frames for ever; here it's held still (the clock's
// own behaviour is ./scene.test.ts's), so React has something to settle on.
window.requestAnimationFrame = () => 1;
window.cancelAnimationFrame = () => undefined;

const mounted: { root: ReturnType<typeof createRoot>; host: HTMLElement }[] = [];
afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
  make.mockReset();
});

async function mount(scene: Scene) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => {
    root.render(
      <ScenePlayer scene={scene} width={1200} height={1200} name="two-bars" loops={2} fps={30} label="Two bars">
        <div data-stage="">the stage</div>
      </ScenePlayer>,
    );
  });
  // Let the "can this browser make it" check land.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return host;
}

const sceneOf = (): Scene & { seek: Mock<(t: number) => void> } => ({
  width: 1200,
  height: 1200,
  loop: 12,
  seek: vi.fn<(t: number) => void>(),
  snapshot: vi.fn(async () => document.createElement("canvas")),
});

const button = (host: HTMLElement, text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

describe("the scene player", () => {
  it("shows the app's stage and puts the scene at the time on the bar", async () => {
    const scene = sceneOf();
    const host = await mount(scene);
    expect(host.querySelector("[data-stage]")?.textContent).toBe("the stage");
    expect(scene.seek).toHaveBeenCalled();
    const bar = host.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(bar.max).toBe("12");
  });

  it("pauses and plays", async () => {
    const host = await mount(sceneOf());
    await act(async () => button(host, "Pause")!.click());
    expect(button(host, "Play")).toBeDefined();
  });

  it("makes the video from the scene at its frame rate and loops, then offers it to download", async () => {
    const scene = sceneOf();
    URL.createObjectURL = vi.fn(() => "blob:the-video");
    URL.revokeObjectURL = vi.fn();
    make.mockResolvedValue({ blob: new Blob(["mp4"], { type: "video/mp4" }), seconds: 24, width: 1200, height: 1200 });
    const host = await mount(scene);
    await act(async () => button(host, "Make a video")!.click());
    expect(make).toHaveBeenCalledWith(scene, expect.objectContaining({ fps: 30, loops: 2 }));
    const download = [...host.querySelectorAll("a")].find((a) => a.textContent?.includes("Download video"));
    expect(download?.getAttribute("download")).toBe("two-bars.mp4");
    expect(download?.getAttribute("href")).toBe("blob:the-video");
  });

  it("says so when the video can't be made, and keeps Copy picture", async () => {
    make.mockRejectedValue(new Error("no encoder"));
    const host = await mount(sceneOf());
    await act(async () => button(host, "Make a video")!.click());
    expect(host.textContent).toContain("couldn’t be made in this browser (no encoder)");
    expect(button(host, "Copy picture")).toBeDefined();
  });
});

describe("baking a drawing", () => {
  it("writes the page's styles onto it, drops what isn't showing, and keeps its definitions", () => {
    const style = document.createElement("style");
    style.textContent = ".skin { fill: rgb(201, 184, 242); } .hood { display: none; }";
    document.head.append(style);
    const holder = document.createElement("div");
    holder.innerHTML = '<svg viewBox="0 0 10 10"><defs><clipPath id="c"><rect width="5" height="5"/></clipPath></defs><circle class="skin" r="4"/><path class="hood" d="M0 0"/></svg>';
    document.body.append(holder);
    const markup = bakeSvg(holder.querySelector("svg")!, 100, 100);
    expect(markup).toContain('width="100"');
    expect(markup).not.toContain('class="');
    expect(markup).not.toContain("<path");
    expect(markup).toContain("clipPath");
    expect(markup).toMatch(/<circle[^>]*style="[^"]*fill:\s*rgb\(201, 184, 242\)/);
    holder.remove();
    style.remove();
  });
});
