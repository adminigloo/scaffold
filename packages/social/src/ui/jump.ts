import { postAnchor } from "../view.js";

/**
 * "JUMP TO IT" (social 0.9): bring a post's card into view and put focus on
 * it, so a person who just wrote a post (or a screen reader's user) lands on
 * its drafts. A smooth scroll unless the person asked for less motion. False
 * when the card isn't on the page.
 */
export function jumpToPost(key: string, doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
  const card = doc?.getElementById(postAnchor(key));
  if (!card) return false;
  // Focusable by script only, and only until focus moves on: never a stop on the Tab key's way.
  if (!card.hasAttribute("tabindex")) {
    card.setAttribute("tabindex", "-1");
    card.addEventListener("blur", () => card.removeAttribute("tabindex"), { once: true });
  }
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  card.scrollIntoView?.({ block: "start", behavior: still ? "auto" : "smooth" });
  card.focus({ preventScroll: true });
  return true;
}
