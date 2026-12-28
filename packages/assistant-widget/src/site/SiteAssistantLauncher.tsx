import { useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ICON_CHAT, ICON_CLOSE, ICON_EXPAND, ICON_MINIMIZE, ICON_SHRINK, Icon } from "../icons.js";
import { injectStyles } from "../styles.js";
import { useHostTheme, useStyles } from "../theme.js";
import { siteCopy } from "./copy.js";
import { SiteAssistantPanel, type SiteAssistantPanelProps } from "./SiteAssistantPanel.js";
import { useVisualViewport } from "./viewport.js";

/**
 * THE PUBLIC CHAT ON EVERY PAGE: a floating button that opens
 * `SiteAssistantPanel` as a corner card. The card has three sizes, the way a
 * visitor expects from a site chat: the CORNER (400 × 680 at most), EXPANDED
 * (640 wide, 90% of the window's height) and MINIMIZED to a pill at the
 * corner that keeps the chat and brings it back on a tap. Full screen on a
 * phone, sized to the visible viewport while the keyboard is up.
 *
 * NOT MODAL, on purpose: a visitor reading a marketing page keeps the page.
 * The card is a labelled dialog; opening it puts focus in the question box
 * (the visitor just asked for it), or on Start a new chat when the chat has
 * ended and the box is off; Escape closes it and focus goes back to the
 * button, minimizing moves focus to the pill. The conversation is kept while
 * the card is minimized or closed.
 *
 * NAMES: the pill's name is its visible words (the title), so a voice user
 * can say what they see; the expand button's label says what it will do next
 * (bigger, smaller), with no pressed state on top of a changing label.
 */

export interface SiteAssistantLauncherProps extends Omit<SiteAssistantPanelProps, "onClose" | "actions" | "titleId" | "frame" | "autoFocus"> {
  /** The button's words. Default "Ask a question". */
  label?: string;
  /** Open on first render (a page that links straight to the chat). */
  defaultOpen?: boolean;
  defaultSize?: "corner" | "expanded";
}

type State = "closed" | "open" | "minimized";

export function SiteAssistantLauncher({ label = "Ask a question", defaultOpen = false, defaultSize = "corner", ...panel }: SiteAssistantLauncherProps) {
  useStyles(injectStyles);
  const rootRef = useRef<HTMLDivElement>(null);
  const theme = useHostTheme(rootRef, panel.theme ?? "auto");
  const copy = useMemo(() => siteCopy(panel.copy), [panel.copy]);
  const [state, setState] = useState<State>(defaultOpen ? "open" : "closed");
  const [size, setSize] = useState<"corner" | "expanded">(defaultSize);
  // Mounted once opened, then kept: closing or minimizing hides the card, it doesn't end the conversation.
  const [started, setStarted] = useState(defaultOpen);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useVisualViewport(frameRef);

  const open = () => {
    setStarted(true);
    setState("open");
    later(() => {
      const frame = frameRef.current;
      if (!frame) return;
      const box = frame.querySelector<HTMLTextAreaElement>("textarea");
      // The box, unless the chat has ended (or the switch is off): then the one thing to do, else the first button.
      const target = box && !box.disabled ? box : (frame.querySelector<HTMLElement>("[data-aia-restart]") ?? frame.querySelector<HTMLElement>("button:not([disabled])"));
      target?.focus({ preventScroll: true });
    });
  };
  const close = () => {
    setState("closed");
    later(() => buttonRef.current?.focus());
  };
  const minimize = () => {
    setState("minimized");
    later(() => pillRef.current?.focus());
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  };

  return (
    <div ref={rootRef} className="aia-root" data-theme={theme} data-aia-site-launcher="">
      {state === "closed" ? (
        <button ref={buttonRef} type="button" className="aia-launcher" aria-haspopup="dialog" aria-expanded={false} onClick={open}>
          <Icon path={ICON_CHAT} />
          {label}
        </button>
      ) : null}
      {state === "minimized" ? (
        <div className="aia-pub-pill" data-aia-pill="">
          <button ref={pillRef} type="button" className="aia-pub-pill-open" aria-haspopup="dialog" aria-expanded={false} onClick={open}>
            <Icon path={ICON_CHAT} />
            {copy.title}
          </button>
          <button type="button" className="aia-btn aia-btn-quiet aia-icon-btn" aria-label={copy.close} onClick={close}>
            <Icon path={ICON_CLOSE} />
          </button>
        </div>
      ) : null}
      {started ? (
        <div hidden={state !== "open"}>
          <div ref={frameRef} className="aia-pub-frame" role="dialog" aria-labelledby={titleId} data-size={size} onKeyDown={onKeyDown}>
            <SiteAssistantPanel
              {...panel}
              frame="sheet"
              titleId={titleId}
              onClose={close}
              actions={
                <>
                  <button
                    type="button"
                    className="aia-btn aia-btn-quiet aia-icon-btn aia-pub-expand"
                    aria-label={size === "corner" ? copy.expand : copy.shrink}
                    onClick={() => setSize((s) => (s === "corner" ? "expanded" : "corner"))}
                    data-aia-expand=""
                  >
                    <Icon path={size === "corner" ? ICON_EXPAND : ICON_SHRINK} />
                  </button>
                  <button type="button" className="aia-btn aia-btn-quiet aia-icon-btn" aria-label={copy.minimize} onClick={minimize} data-aia-minimize="">
                    <Icon path={ICON_MINIMIZE} />
                  </button>
                </>
              }
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function later(run: () => void): void {
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(run);
  else setTimeout(run, 0);
}
