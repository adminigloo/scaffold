import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFeedback } from "./FeedbackContext.js";
import { AnnotationStage } from "./AnnotationStage.js";
import { ScreenshotViewTabs, viewTabIds } from "./ScreenshotViewTabs.js";
import { useWidgetContainer } from "./hostLayers.js";
import { IconCheck, IconSend, IconX } from "./icons.js";
import type { Annotation, FeedbackPriority, ScreenshotView } from "./types.js";

const PRIORITIES: Array<{ value: FeedbackPriority; label: string }> = [
  { value: "low", label: "Low — cosmetic or minor" },
  { value: "medium", label: "Medium — annoying but has a workaround" },
  { value: "high", label: "High — blocks part of my work" },
  { value: "critical", label: "Critical — I cannot work at all" },
];

const MIN_DESCRIPTION = 10;

/** "3m ago" / "2h ago" / "5d ago" — short enough for a list row. */
function ageOf(value: number | string): string {
  const then = typeof value === "number" ? value : new Date(value).getTime();
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * The whole flow in one dialog: capture spinner → annotate → describe →
 * ticket number — and, since 0.2.0, the other direction: "My reports" lists
 * what this browser sent and each ticket's thread shows the team's replies,
 * because feedback someone answered and the reporter never saw is feedback
 * they stop sending. Renders nothing while closed; `data-aif-modal` is what
 * the screenshot filter excludes, so the modal never photographs itself.
 */
export function FeedbackModal() {
  const feedback = useFeedback();
  if (!feedback.isOpen) {
    // Step 1 (capturing the reporter's own open overlays) runs BEFORE the
    // dialog opens, by design — opening first would close the very hover
    // menus and tooltips the report is about. The reporter still needs to
    // know the click landed and how to back out, so this tiny badge stands
    // in for the dialog during that window. `data-aif-modal` keeps it out of
    // the screenshot itself, and `pointer-events: none` keeps it from ever
    // taking a click of its own.
    return feedback.isCapturing ? <CapturingBadge /> : null;
  }

  const stepTitle =
    feedback.step === "annotate"
      ? "Mark up the screenshot"
      : feedback.step === "describe"
        ? "Describe what happened"
        : feedback.step === "success"
          ? "Feedback sent"
          : feedback.step === "reports"
            ? "Everything you've sent from this browser"
            : feedback.step === "thread"
              ? (feedback.activeReport?.title ?? "Your report")
              : "Capturing your screen…";

  const modalTitle =
    feedback.step === "reports"
      ? "My reports"
      : feedback.step === "thread"
        ? `Ticket ${feedback.activeReport?.ticketNumber ?? ""}`
        : "Send feedback";

  // The report flow advertises the list only once there is something in it;
  // the thread view offers the way back instead.
  const showMyReports =
    feedback.step !== "reports" &&
    feedback.step !== "thread" &&
    feedback.reports.length > 0;

  return (
    <ModalSurface label={modalTitle} onClose={feedback.closeFeedback} focusKey={feedback.step}>
      <div className="aif-modal">
        <div className="aif-modal-header">
          <div>
            <div className="aif-modal-title">{modalTitle}</div>
            <div className="aif-modal-sub">{stepTitle}</div>
          </div>
          <div className="aif-header-actions">
            {showMyReports ? (
              <button type="button" className="aif-btn aif-btn-ghost" onClick={feedback.openReports}>
                My reports ({feedback.reports.length})
              </button>
            ) : null}
            {feedback.step === "thread" ? (
              <button type="button" className="aif-btn aif-btn-ghost" onClick={feedback.backToReports}>
                ← My reports
              </button>
            ) : null}
            <button
              type="button"
              className="aif-icon-btn"
              aria-label="Close"
              onClick={feedback.closeFeedback}
            >
              <IconX />
            </button>
          </div>
        </div>

        <div className="aif-modal-body">
          {feedback.isDiscardPromptOpen ? <DiscardPrompt /> : null}

          {!feedback.isDiscardPromptOpen && feedback.step === "capture" ? (
            <div className="aif-capture">
              <div className="aif-spinner" aria-hidden />
              <div>Taking a screenshot of what you see…</div>
              <div className="aif-context-note">Esc to cancel</div>
            </div>
          ) : null}

          {feedback.step === "annotate" && feedback.screenshot ? (
            // Stays MOUNTED behind the discard prompt rather than unmounting
            // (hidden with CSS instead): the marks drawn so far live only in
            // this component's own canvas state — nowhere that survives an
            // unmount — so "Keep editing" would otherwise reopen to a blank
            // canvas even though it promised to keep the draft.
            <div style={feedback.isDiscardPromptOpen ? { display: "none" } : undefined}>
              <AnnotateStep />
            </div>
          ) : null}

          {!feedback.isDiscardPromptOpen && feedback.step === "describe" ? <DescribeStep /> : null}

          {!feedback.isDiscardPromptOpen && feedback.step === "success" ? <SuccessStep /> : null}

          {!feedback.isDiscardPromptOpen && feedback.step === "reports" ? <ReportsStep /> : null}

          {!feedback.isDiscardPromptOpen && feedback.step === "thread" ? <ThreadStep /> : null}
        </div>
      </div>
    </ModalSurface>
  );
}

/** Stands in for the dialog while step 1's overlay capture is still running. */
function CapturingBadge() {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div data-aif-modal aria-live="polite" className="aif-root aif-capturing-badge">
      Capturing your screen… Esc to cancel
    </div>,
    document.body,
  );
}

/**
 * Events that never leave the feedback modal. Host UI libraries listen for
 * these on `document` to decide a press or focus happened "outside" their open
 * layer (and dismiss it), or to cancel scrolling outside it (scroll locks). They
 * stop at the modal's own container — the widget's handlers still run, because
 * React listens on that same container (see `useWidgetContainer`).
 *
 * Stopping them there, rather than cancelling the host's dismiss event, matters:
 * Radix defers an outside press to the `click`, and by then a press that changed
 * the step has already removed the pressed button from the DOM — a dismiss event
 * dispatched on a detached node never passes through the modal to be cancelled.
 * `click`/`touchend` (and the up events) are here for click-away listeners — MUI's
 * ClickAwayListener dismisses on a document `click` by default.
 */
const CONTAINED_EVENTS = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
  "touchstart",
  "touchend",
  "focusin",
  "wheel",
  "touchmove",
] as const;

/** An Escape that belongs to an IME (closing a candidate list), not the page. */
function isComposingEscape(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

/**
 * The modal shell: a native `<dialog>` opened with `showModal()`, in a
 * widget-owned container at the top of `<body>`. Built to be used WHILE a host
 * modal is open, because that is when a report about a modal gets written:
 *
 * - Top layer: above every z-index, and above a host `<dialog>` opened before it
 *   — the feedback form can never sit behind the thing being reported.
 * - Everything outside it goes inert, so a host modal's focus trap cannot pull
 *   focus back out of the form mid-sentence.
 * - A fresh `<body>` child, so a host modal's `aria-hidden` on the app root
 *   (applied when IT opened) never hides this one from screen readers.
 * - Presses, focus and scrolling inside it stay inside it (CONTAINED_EVENTS), so
 *   they never dismiss the host's layer or hit its scroll lock.
 * - Escape is the reporter's: it closes the feedback modal — from inside it, or
 *   when focus has fallen to `<body>` (a step change unmounts the focused
 *   button). It is marked handled on the way in (window, capture phase) so
 *   libraries that skip a defaultPrevented Escape — Radix, Headless UI, Zag —
 *   leave their modal open, and it stops at the container on the way out so
 *   bubble-phase listeners (focus-trap) never see it. Anything inside that
 *   handles Escape itself (the annotation text box) stops it, and the modal
 *   stays. An IME's Escape is left alone.
 * - Showing it hides any host `popover="auto"` (the platform does that for every
 *   modal dialog); the popover was already captured, and is gone when the
 *   reporter returns — a documented cost of the top layer.
 */
function ModalSurface({
  label,
  onClose,
  focusKey,
  children,
}: {
  label: string;
  onClose: () => void;
  /** Changes when the step changes — focus is pulled back into the dialog. */
  focusKey: string;
  children: ReactNode;
}) {
  const container = useWidgetContainer(CONTAINED_EVENTS);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!container) return undefined;
    const claimEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isComposingEscape(event)) return;
      event.preventDefault();
      // Focus outside the dialog (usually <body>, after a step change): nothing
      // inside will see this Escape, so close from here.
      if (!(event.target instanceof Node) || !container.contains(event.target)) onCloseRef.current();
    };
    const keepEscapeHere = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.stopPropagation();
    };
    window.addEventListener("keydown", claimEscape, true);
    container.addEventListener("keydown", keepEscapeHere);
    return () => {
      window.removeEventListener("keydown", claimEscape, true);
      container.removeEventListener("keydown", keepEscapeHere);
    };
  }, [container]);

  if (!container) return null;
  return createPortal(
    <TopLayerDialog label={label} onClose={onClose} focusKey={focusKey}>
      {children}
    </TopLayerDialog>,
    container,
  );
}

/** The `<dialog>` itself; mounted only once its container is in the document. */
function TopLayerDialog({
  label,
  onClose,
  focusKey,
  children,
}: {
  label: string;
  onClose: () => void;
  focusKey: string;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    // Where the reporter was — inside the host modal, usually. Handed back
    // explicitly on close: by the time this cleanup runs the container may
    // already be detached, and a detached dialog's close() restores nothing.
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute("open", "");
      }
    }
    return () => {
      if (dialog.open) {
        try {
          dialog.close();
        } catch {
          /* already detached */
        }
      }
      if (previous?.isConnected && previous !== document.body) {
        try {
          previous.focus({ preventScroll: true });
        } catch {
          /* not focusable any more */
        }
      }
    };
  }, []);

  // A step change unmounts whatever had focus; pull it back into the dialog so
  // keyboard users keep their place and Escape keeps working.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const active = document.activeElement;
    if (!active || active === document.body || !dialog.contains(active)) {
      dialog.focus({ preventScroll: true });
    }
  }, [focusKey]);

  return (
    <dialog
      ref={dialogRef}
      className="aif-root aif-overlay"
      data-aif-modal
      aria-label={label}
      tabIndex={-1}
      // The platform may close the dialog itself — a mobile back gesture is a
      // close request, and after one refused request the next cannot be
      // refused. Treat it as the reporter closing the form; otherwise React
      // still believes it is open, the button does nothing, and the Escape
      // claim stays installed for the rest of the session.
      onCancel={(event) => {
        event.preventDefault();
        onCloseRef.current();
      }}
      // Only a dialog that is actually closed closes the form. `close` is
      // dispatched as a queued task, so a close() that was immediately
      // followed by a showModal() — React StrictMode's mount → cleanup →
      // mount in development does exactly that to the effect above — delivers
      // its event to a dialog that is open again. Acting on it shut the widget
      // the instant it opened, in every StrictMode app's dev server.
      onClose={() => {
        if (dialogRef.current?.open) return;
        onCloseRef.current();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !isComposingEscape(event.nativeEvent)) onClose();
      }}
    >
      {children}
    </dialog>
  );
}


/**
 * The picture to mark up (0.6.0): the screen picture, or the whole page once
 * it's ready. One stage at a time (a stage per picture, by `key`); each
 * picture's marks are kept here while the other shows, and its stage starts
 * from them when it comes back. Continue or Skip sends the picture showing.
 */
function AnnotateStep() {
  const feedback = useFeedback();
  const idBase = useId();
  const ids = viewTabIds(idBase);
  const { screenshot, wholePage, screenshotView, reportAnnotationMarks, finishAnnotating } = feedback;
  const pageShot = wholePage.status === "ready" ? wholePage.screenshot : null;
  const view: ScreenshotView = screenshotView === "page" && pageShot ? "page" : "screen";
  const showTabs = wholePage.status !== "idle";
  const [marks, setMarks] = useState<Record<ScreenshotView, Annotation[]>>({ screen: [], page: [] });

  // Stable per picture, so the stage's report effects run only when its marks change.
  const onMarksChange = useCallback((hasMarks: boolean) => reportAnnotationMarks(hasMarks, view), [reportAnnotationMarks, view]);
  const onAnnotationsChange = useCallback(
    (next: Annotation[]) => setMarks((current) => (current[view] === next ? current : { ...current, [view]: next })),
    [view],
  );

  if (!screenshot) return null;
  return (
    <>
      {showTabs ? (
        <ScreenshotViewTabs view={view} onViewChange={feedback.setScreenshotView} wholePage={wholePage} idBase={idBase} />
      ) : null}
      <div
        id={ids.panel}
        role={showTabs ? "tabpanel" : undefined}
        aria-labelledby={showTabs ? (view === "page" ? ids.page : ids.screen) : undefined}
      >
        <AnnotationStage
          key={view}
          screenshot={view === "page" && pageShot ? pageShot : screenshot}
          label={view === "page" ? "Whole page to annotate" : "Screenshot to annotate"}
          initialMarks={marks[view]}
          onAnnotationsChange={onAnnotationsChange}
          onDone={(annotated) => finishAnnotating(annotated, view)}
          onSkip={() => finishAnnotating(null, view)}
          onMarksChange={onMarksChange}
        />
      </div>
    </>
  );
}

/**
 * Closing with a description, or marks on the screenshot, still unsent asks
 * first — a stray Escape or an accidental backdrop click must not throw away
 * writing someone cared enough to start.
 */
function DiscardPrompt() {
  const feedback = useFeedback();
  return (
    <div className="aif-form">
      <div>Discard this feedback?</div>
      <div className="aif-context-note">What you've written and marked up will be lost.</div>
      <div className="aif-modal-footer" style={{ padding: "4px 0 0", borderTop: "none" }}>
        <button type="button" className="aif-btn aif-btn-ghost" onClick={feedback.keepEditing}>
          Keep editing
        </button>
        <button type="button" className="aif-btn aif-btn-primary" onClick={feedback.confirmDiscard}>
          Discard
        </button>
      </div>
    </div>
  );
}

function DescribeStep() {
  const feedback = useFeedback();
  // The picture the report sends (0.6.0: the screen's, or the whole page).
  const preview = feedback.annotatedDataUrl ?? feedback.sentScreenshot?.dataUrl ?? null;
  const tooShort = feedback.description.trim().length < MIN_DESCRIPTION;

  return (
    <div className="aif-form">
      {feedback.submitError ? <div className="aif-error">{feedback.submitError}</div> : null}
      {feedback.closedMessage && !feedback.submitError ? <div className="aif-error">{feedback.closedMessage}</div> : null}
      {!feedback.submitError && !feedback.closedMessage && feedback.captureIssue === "timeout" ? (
        <div className="aif-context-note">
          Taking a screenshot took too long, so this report has none — the words below still send.
        </div>
      ) : null}
      {!feedback.submitError && !feedback.closedMessage && feedback.captureIssue === "failed" ? (
        <div className="aif-context-note">
          Taking a screenshot didn't work this time, so this report has none — the words below still send.
        </div>
      ) : null}

      <div className="aif-field">
        <label className="aif-label" htmlFor="aif-description">
          What happened?
        </label>
        <textarea
          id="aif-description"
          className="aif-textarea"
          placeholder="What did you expect, and what happened instead? The more specific, the faster the fix."
          value={feedback.description}
          onChange={(event) => feedback.setDescription(event.target.value)}
        />
      </div>

      <div className="aif-row">
        <div className="aif-field">
          <label className="aif-label" htmlFor="aif-priority">
            Priority
          </label>
          <select
            id="aif-priority"
            className="aif-select"
            value={feedback.priority}
            onChange={(event) => feedback.setPriority(event.target.value as FeedbackPriority)}
          >
            {PRIORITIES.map((priority) => (
              <option key={priority.value} value={priority.value}>
                {priority.label}
              </option>
            ))}
          </select>
        </div>
        <div className="aif-field">
          <label className="aif-label" htmlFor="aif-category">
            Category
          </label>
          <select
            id="aif-category"
            className="aif-select"
            value={feedback.category}
            onChange={(event) => feedback.setCategory(event.target.value)}
          >
            {feedback.categories.map((category) => (
              <option key={category.key} value={category.key}>
                {category.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* The honeypot (0.4.0): off screen and out of the tab order, so a
          person never fills it; something filling in every field does, and
          the platform refuses that report. */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
        <label>
          Website
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={feedback.website}
            onChange={(event) => feedback.setWebsite(event.target.value)}
          />
        </label>
      </div>

      {feedback.askContact ? (
        // Optional, and said so: someone who leaves no address still gets
        // the answer under "My reports" on this device (0.4.0).
        <div className="aif-row">
          <div className="aif-field">
            <label className="aif-label" htmlFor="aif-reporter-name">
              Your name (optional)
            </label>
            <input
              id="aif-reporter-name"
              className="aif-select"
              autoComplete="name"
              maxLength={120}
              value={feedback.reporterName}
              onChange={(event) => feedback.setReporterName(event.target.value)}
            />
          </div>
          <div className="aif-field">
            <label className="aif-label" htmlFor="aif-reporter-email">
              Email, to hear back (optional)
            </label>
            <input
              id="aif-reporter-email"
              className="aif-select"
              type="email"
              autoComplete="email"
              maxLength={255}
              value={feedback.reporterEmail}
              onChange={(event) => feedback.setReporterEmail(event.target.value)}
            />
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="aif-field">
          <span className="aif-label">{feedback.sentView === "page" ? "Whole page" : "Screenshot"}</span>
          <div className="aif-thumb">
            <img src={preview} alt="Screenshot preview" />
          </div>
        </div>
      ) : null}

      <div className="aif-context-note">
        Your report includes your recent clicks and any browser errors from this session, so the
        team can reproduce the problem without asking you for steps.
      </div>

      <div className="aif-modal-footer" style={{ padding: "4px 0 0", borderTop: "none" }}>
        <span className="aif-context-note">
          {tooShort ? `At least ${MIN_DESCRIPTION} characters` : ""}
        </span>
        <button
          type="button"
          className="aif-btn aif-btn-primary"
          disabled={tooShort || feedback.isSubmitting}
          onClick={() => void feedback.submit()}
        >
          <IconSend />
          {feedback.isSubmitting ? "Sending…" : "Send feedback"}
        </button>
      </div>
    </div>
  );
}

function SuccessStep() {
  const feedback = useFeedback();
  // Saved only when the platform issued a follow-up token, so this offer is
  // never made against a platform that cannot honour it.
  const followable = feedback.reports.some(
    (report) => report.ticketNumber === feedback.ticketNumber,
  );

  return (
    <div className="aif-success">
      <div className="aif-success-badge">
        <IconCheck />
      </div>
      <div className="aif-ticket-number">Ticket {feedback.ticketNumber}</div>
      <div>Thanks — your report and its context are on their way.</div>
      {feedback.uploadIssue ? (
        <div className="aif-context-note">The screenshot didn't make it, so the team has your words and the page details, not the picture.</div>
      ) : null}
      {followable ? (
        <div className="aif-context-note">
          When the team answers, their reply appears under My reports — right here, no email
          needed.
        </div>
      ) : null}
      <div className="aif-success-actions">
        {followable ? (
          <button type="button" className="aif-btn aif-btn-ghost" onClick={feedback.openReports}>
            My reports
          </button>
        ) : null}
        <button type="button" className="aif-btn aif-btn-primary" onClick={feedback.closeFeedback}>
          Done
        </button>
      </div>
    </div>
  );
}

function ReportsStep() {
  const feedback = useFeedback();

  if (feedback.reports.length === 0) {
    return (
      <div className="aif-capture">
        <div>Reports you send from this browser appear here, with the team's replies.</div>
      </div>
    );
  }

  return (
    <div className="aif-reports">
      {feedback.reports.map((report) => (
        <button
          type="button"
          key={report.ticketNumber}
          className="aif-report-row"
          onClick={() => void feedback.openThread(report)}
        >
          <span className="aif-report-number">{report.ticketNumber}</span>
          <span className="aif-report-title">{report.title}</span>
          <span className="aif-report-age">{ageOf(report.createdAt)}</span>
        </button>
      ))}
      <div className="aif-context-note">
        This list lives in your browser. Clearing site data forgets it; the reports themselves
        are safe with the team either way.
      </div>
    </div>
  );
}

function ThreadStep() {
  const feedback = useFeedback();
  const [reply, setReply] = useState("");

  if (feedback.threadLoading) {
    return (
      <div className="aif-capture">
        <div className="aif-spinner" aria-hidden />
        <div>Loading the conversation…</div>
      </div>
    );
  }

  if (feedback.threadError && !feedback.thread) {
    return (
      <div className="aif-form">
        <div className="aif-error">{feedback.threadError}</div>
        <button type="button" className="aif-btn aif-btn-ghost" onClick={feedback.backToReports}>
          Back to my reports
        </button>
      </div>
    );
  }

  const thread = feedback.thread;
  if (!thread) return null;

  const canSend = reply.trim().length > 0 && !feedback.isReplying;

  return (
    <div className="aif-thread">
      <div className="aif-thread-head">
        <span className="aif-status-chip">{thread.ticket.statusLabel}</span>
        <span className="aif-context-note">reported {ageOf(thread.ticket.createdAt)}</span>
      </div>

      {feedback.threadError ? <div className="aif-error">{feedback.threadError}</div> : null}

      <div className="aif-thread-msgs">
        {thread.messages.length === 0 ? (
          <div className="aif-context-note">
            No replies yet — when the team answers, it shows up right here.
          </div>
        ) : (
          thread.messages.map((message) => (
            <div
              key={message.id}
              className={`aif-msg ${message.senderType === "reporter" ? "aif-msg-mine" : "aif-msg-team"}`}
            >
              <div className="aif-msg-meta">
                <span>{message.senderType === "reporter" ? "You" : message.senderName}</span>
                <span>{ageOf(message.createdAt)}</span>
              </div>
              <div className="aif-msg-body">{message.body}</div>
            </div>
          ))
        )}
      </div>

      <div className="aif-reply-row">
        <textarea
          className="aif-textarea aif-reply-input"
          placeholder="Write a reply…"
          value={reply}
          onChange={(event) => setReply(event.target.value)}
        />
        <button
          type="button"
          className="aif-btn aif-btn-primary"
          disabled={!canSend}
          onClick={() => {
            void feedback.sendReply(reply.trim()).then((sent) => {
              if (sent) setReply("");
            });
          }}
        >
          <IconSend />
          {feedback.isReplying ? "Sending…" : "Reply"}
        </button>
      </div>
    </div>
  );
}
