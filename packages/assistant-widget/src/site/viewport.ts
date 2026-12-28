import { useEffect, type RefObject } from "react";

/**
 * THE PHONE'S KEYBOARD. When it opens, the window's layout viewport stays
 * the same height; only the visual viewport shrinks, so a panel sized to
 * 100vh keeps its question box under the keys. This writes the visible
 * height and top (as `--aia-vvh` and `--aia-vvt`) on the element, where the
 * styles read them for a full-screen frame, and calls `onChange` so the
 * thread can keep its end in view. Nothing happens where there is no
 * `visualViewport` (a server render, an old browser): the styles fall back
 * to the viewport units.
 */
export function useVisualViewport(ref: RefObject<HTMLElement | null>, onChange?: () => void): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const element = ref.current;
      if (!element) return;
      element.style.setProperty("--aia-vvh", `${Math.round(viewport.height)}px`);
      element.style.setProperty("--aia-vvt", `${Math.round(viewport.offsetTop)}px`);
      onChange?.();
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [ref, onChange]);
}
