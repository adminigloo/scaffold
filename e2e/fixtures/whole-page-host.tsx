/**
 * A buyer-shaped app whose page stays still and ONE panel scrolls (a ledger,
 * a statement, a long table): the shape "Whole page" (feedback-widget 0.7) is
 * for. The panel is labelled ("Ledger"), holds coloured markers at its top,
 * in its middle and far below the fold, and a fixed toast sits over it. The
 * widget is mounted the way a buyer mounts it; the specs drive it like a
 * person and read the real pictures through `window.__wp`.
 *
 * Bundled by bundle.mjs from the widget's SOURCE (production React, as
 * host-app.bundle.js). The platform is a fake origin the specs intercept.
 */
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { FeedbackButton, FeedbackModal, FeedbackProvider, useFeedback } from "../../packages/feedback-widget/src/index";

export const PLATFORM = "https://feedback.test/api";

/** The panel's content height: several screens. */
export const CONTENT_HEIGHT = 3000;

declare global {
  interface Window {
    __wp: {
      step: string;
      isOpen: boolean;
      view: string;
      sentView: string;
      statuses: string[];
      screen: { dataUrl: string; width: number; height: number } | null;
      page: { dataUrl: string; width: number; height: number; label: string | null } | null;
    };
  }
}

function Spy() {
  const f = useFeedback();
  useEffect(() => {
    const previous = window.__wp?.statuses ?? [];
    const statuses = previous.at(-1) === f.wholePage.status ? previous : [...previous, f.wholePage.status];
    window.__wp = {
      step: f.step,
      isOpen: f.isOpen,
      view: f.screenshotView,
      sentView: f.sentView,
      statuses,
      screen: f.screenshot,
      page: f.wholePage.status === "ready" ? f.wholePage.screenshot : null,
    };
  });
  return null;
}

const block = (name: string, top: number, color: string) => (
  <div data-marker={name} style={{ position: "absolute", left: 40, top, width: 240, height: 120, background: color }} />
);

function Host() {
  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column", font: "16px sans-serif", background: "#ffffff" }}>
      <header style={{ height: 60, flex: "none", background: "rgb(220,220,220)" }}>Header</header>
      <section role="region" aria-label="Ledger" style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div data-panel style={{ flex: 1, overflow: "auto", position: "relative", background: "#ffffff" }}>
          <div style={{ position: "relative", height: CONTENT_HEIGHT }}>
            {block("top", 20, "rgb(255,0,0)")}
            {block("middle", 1400, "rgb(0,160,0)")}
            {block("bottom", CONTENT_HEIGHT - 160, "rgb(0,0,255)")}
          </div>
        </div>
      </section>
      {/* A toast over the page: in the screen picture, never in the whole page. */}
      <div data-toast style={{ position: "fixed", right: 24, top: 80, width: 200, height: 60, background: "rgb(255,0,255)", zIndex: 30 }} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <FeedbackProvider config={{ baseUrl: PLATFORM, clientKey: "fbk_e2e" }}>
    <Host />
    <FeedbackButton />
    <FeedbackModal />
    <Spy />
  </FeedbackProvider>,
);
