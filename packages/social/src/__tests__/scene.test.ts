import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SCENE, sceneFrames, takeClocks, type ClockHost } from "../video/scene.js";

/**
 * SCENES (../video/scene.ts, social 0.8): the frame count of a looping clip, and the clock
 * takeover a frame-by-frame render stands on. The takeover is checked against a pretend page
 * here; the real one (a live character on requestAnimationFrame and CSS animations, encoded to
 * an MP4 and played back) is checked in a real browser.
 */

describe("a scene's frames", () => {
  it("is a whole number of loops at the frame rate, the last frame stopping short of the end", () => {
    expect(sceneFrames(12, { fps: 30, loops: 2 })).toBe(720);
    expect(sceneFrames((24 * 60) / 122, DEFAULT_SCENE)).toBe(708);
    expect(sceneFrames(5, { fps: 24, loops: 1 })).toBe(120);
  });

  it("refuses a loop of no length, and plays at least once", () => {
    expect(() => sceneFrames(0)).toThrow();
    expect(sceneFrames(2, { fps: 30, loops: 0 })).toBe(60);
  });
});

/** A page with a clock, a frame queue and some animations, standing in for the browser's. */
function pretendPage() {
  const realFrames: FrameRequestCallback[] = [];
  const animations: { currentTime: number | null; paused: boolean; pause(): void; play(): void }[] = [];
  const animation = () => {
    const a = {
      currentTime: 0 as number | null,
      paused: false,
      pause() {
        a.paused = true;
      },
      play() {
        a.paused = false;
      },
    };
    animations.push(a);
    return a;
  };
  const now = vi.fn(() => 5000);
  const host: ClockHost = {
    performance: { now },
    requestAnimationFrame: (cb) => realFrames.push(cb),
    cancelAnimationFrame: () => undefined,
    document: { getAnimations: () => animations as unknown as Animation[] },
  };
  return { host, realFrames, animations, animation, now };
}

describe("taking over the page's clocks", () => {
  it("runs each waiting frame callback once a tick, at the frame's own time, and performance.now() agrees", () => {
    const page = pretendPage();
    const clock = takeClocks(page.host);
    const seen: number[] = [];
    // A character's motion loop: asks for the next frame every frame.
    const step = (ts: number) => {
      seen.push(ts);
      page.host.requestAnimationFrame(step);
    };
    page.host.requestAnimationFrame(step);
    clock.tick(0);
    clock.tick(1 / 30);
    clock.tick(2);
    expect(seen).toEqual([5000, 5000 + 1000 / 30, 7000]);
    expect(page.host.performance.now()).toBe(7000);
    expect(page.realFrames).toHaveLength(0);
    clock.release();
  });

  it("drops a callback cancelled before its tick", () => {
    const page = pretendPage();
    const clock = takeClocks(page.host);
    const ran = vi.fn();
    const id = page.host.requestAnimationFrame(ran);
    page.host.cancelAnimationFrame(id);
    clock.tick(1);
    expect(ran).not.toHaveBeenCalled();
    clock.release();
  });

  it("pauses every animation at its own age: a loop from the start, a new one from the frame it appeared in", () => {
    const page = pretendPage();
    const clock = takeClocks(page.host);
    const blink = page.animation();
    clock.settle(0);
    clock.settle(1.5);
    expect(blink.paused).toBe(true);
    expect(blink.currentTime).toBe(1500);
    // A face changes at 2 seconds and sets off a hop: it plays from its own start.
    const hop = page.animation();
    clock.settle(2);
    expect(hop.currentTime).toBe(0);
    clock.settle(2.25);
    expect(hop.currentTime).toBe(250);
    expect(blink.currentTime).toBe(2250);
    clock.release();
  });

  it("gives everything back: the page's own clock, its frames, the animations playing, the waiting callbacks", () => {
    const page = pretendPage();
    const clock = takeClocks(page.host);
    const anim = page.animation();
    clock.settle(1);
    const waiting = vi.fn();
    page.host.requestAnimationFrame(waiting);
    clock.release();
    expect(page.host.performance.now()).toBe(5000);
    expect(anim.paused).toBe(false);
    expect(page.realFrames).toHaveLength(1);
    page.host.requestAnimationFrame(() => undefined);
    expect(page.realFrames).toHaveLength(2);
    // Twice is harmless.
    clock.release();
  });
});
