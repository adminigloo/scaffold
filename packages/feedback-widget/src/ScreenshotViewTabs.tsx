import { useRef, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";
import type { WholePageState } from "./FeedbackContext.js";
import type { ScreenshotView } from "./types.js";

/**
 * Visible screen (the default) or Whole page (0.7.0), above the picture on
 * the "annotate" step: for a report about things too far apart for one
 * screen, a number off to the side of a wide table, the top and the bottom of
 * a long list. The whole page is taken once the window is open, so its tab
 * waits until it's ready. Each picture keeps its own marks; only the one
 * showing when the person presses Continue (or Skip) is sent. Ported from Ask
 * Lou's ScreenshotViewTabs (dallin-humphrey, 2b61bf77).
 */

/** The ids of the two tabs and of the picture they control, from one `useId()`. */
export function viewTabIds(idBase: string): { screen: string; page: string; panel: string } {
  return { screen: `${idBase}-screen`, page: `${idBase}-page`, panel: `${idBase}-panel` };
}

/** The Whole page tab's words: what it's doing until it can be picked. */
export function wholePageTabLabel(wholePage: WholePageState): string {
  return wholePage.status === "capturing" ? "Taking the whole page…" : "Whole page";
}

/** The line under the tabs: what the picture showing is, and why the whole page can't be picked yet. */
export function screenshotViewHint(view: ScreenshotView, wholePage: WholePageState): string {
  if (view === "page" && wholePage.status === "ready") {
    const { label } = wholePage.screenshot;
    return label
      ? `All of ${label}, including what's scrolled out of view. Only the picture you pick is sent.`
      : "The whole page, including what's scrolled out of view. Only the picture you pick is sent.";
  }
  const screen = "Exactly what was on your screen.";
  switch (wholePage.status) {
    case "ready":
      return `${screen} Only the picture you pick is sent.`;
    case "unavailable":
      return `${screen} This page fits on the screen, so there's no bigger picture.`;
    case "failed":
      return wholePage.reason === "slow"
        ? `${screen} The whole page took too long to capture.`
        : `${screen} The whole page couldn't be captured.`;
    case "capturing":
    case "idle":
      return screen;
  }
}

export function ScreenshotViewTabs({
  view,
  onViewChange,
  wholePage,
  idBase,
}: {
  view: ScreenshotView;
  onViewChange: (view: ScreenshotView) => void;
  wholePage: WholePageState;
  /** From `useId()`: the tabs and the picture they control are named by `viewTabIds(idBase)`. */
  idBase: string;
}): ReactElement {
  const ids = viewTabIds(idBase);
  const screenRef = useRef<HTMLButtonElement>(null);
  const pageRef = useRef<HTMLButtonElement>(null);
  const pageReady = wholePage.status === "ready";

  // The tabs pattern: the arrow keys move between the two, Tab leaves them.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next: ScreenshotView =
      event.key === "Home" ? "screen" : event.key === "End" ? "page" : view === "screen" ? "page" : "screen";
    if (next === "page" && !pageReady) return;
    onViewChange(next);
    (next === "page" ? pageRef : screenRef).current?.focus();
  };

  return (
    <div className="aif-views">
      <div role="tablist" aria-label="Picture to send" className="aif-tabs" onKeyDown={onKeyDown}>
        <ViewTab
          id={ids.screen}
          panelId={ids.panel}
          buttonRef={screenRef}
          selected={view === "screen"}
          onSelect={() => onViewChange("screen")}
        >
          Visible screen
        </ViewTab>
        <ViewTab
          id={ids.page}
          panelId={ids.panel}
          buttonRef={pageRef}
          selected={view === "page"}
          disabled={!pageReady}
          onSelect={() => onViewChange("page")}
        >
          {wholePage.status === "capturing" ? <span className="aif-spinner aif-spinner-sm" aria-hidden /> : null}
          {wholePageTabLabel(wholePage)}
        </ViewTab>
      </div>
      <p className="aif-tab-hint" aria-live="polite">
        {screenshotViewHint(view, wholePage)}
      </p>
    </div>
  );
}

function ViewTab({
  id,
  panelId,
  buttonRef,
  selected,
  disabled = false,
  onSelect,
  children,
}: {
  id: string;
  panelId: string;
  buttonRef: Ref<HTMLButtonElement>;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <button
      ref={buttonRef}
      id={id}
      type="button"
      role="tab"
      className="aif-tab"
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      disabled={disabled}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}
