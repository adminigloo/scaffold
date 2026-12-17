import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CAPTURE_TIME_LIMIT_MS,
  CaptureAbortedError,
  captureOverlays,
  captureScreenshot,
  isUsableScreenshot,
  stitchOverlays,
  type OverlayShot,
} from "./screenshot.js";
import { parseBrowserInfo, parseOSInfo } from "./recorder.js";
import { useSessionRecorder } from "./useSessionRecorder.js";
import { newestErrors, recordedFailedRequests } from "./failedRequests.js";
import {
  FeedbackTransport,
  type ThreadMessage,
  type ThreadTicket,
} from "./transport.js";
import { loadReports, removeReport, reportsInstallId, saveReport, type StoredReport } from "./reports.js";
import { injectStyles } from "./styles.js";
import type {
  ClientMetadata,
  FeedbackCategoryOption,
  FeedbackConfig,
  FeedbackPriority,
  ScreenshotData,
} from "./types.js";

export type FeedbackStep =
  | "capture"
  | "annotate"
  | "describe"
  | "success"
  | "reports"
  | "thread";

/** The loaded conversation the thread view renders. */
export interface ThreadData {
  ticket: ThreadTicket;
  messages: ThreadMessage[];
}

/** Shown until (and in case) the platform's /v1/config is unreachable. */
const FALLBACK_CATEGORIES: FeedbackCategoryOption[] = [
  { key: "bug", label: "Bug report" },
  { key: "feature_request", label: "Feature request" },
  { key: "question", label: "Question" },
  { key: "other", label: "Other" },
];

export interface FeedbackContextValue {
  isOpen: boolean;
  step: FeedbackStep;
  screenshot: ScreenshotData | null;
  annotatedDataUrl: string | null;
  description: string;
  priority: FeedbackPriority;
  category: string;
  categories: FeedbackCategoryOption[];
  isSubmitting: boolean;
  /**
   * The screenshot is being taken. The open layers are captured BEFORE the
   * modal opens (so the reporter's modal is still there), which can take a
   * moment; the button shows this so the click never looks dead.
   */
  isCapturing: boolean;
  /**
   * Why there is no screenshot on the "describe" step, when it is not that
   * the reporter never had one: the time limit, or a capture that genuinely
   * failed. Distinct messages — "took too long" never reads as "broken" — and
   * null once there is nothing to say (no capture ran, or it succeeded).
   */
  captureIssue: "timeout" | "failed" | null;
  /**
   * 0.7 (QA 2026-12-16): the screenshot, or the marked-up one, couldn't be
   * uploaded, so the report went without it. The sent screen says so instead
   * of "your report and its context are on their way".
   */
  uploadIssue: boolean;
  /** Escape, or the × / backdrop, while a capture is still running. */
  cancelCapture: () => void;
  /** "Discard this feedback?" is up, because closing now would lose it. */
  isDiscardPromptOpen: boolean;
  /** Closes the form anyway, discarding the draft. */
  confirmDiscard: () => void;
  /** Backs out of the discard prompt; the draft stays. */
  keepEditing: () => void;
  /**
   * `AnnotationStage` calls this on every change to the marks drawn on the
   * screenshot, so closing mid-annotation (before "Done"/"Skip") still gets
   * a "Discard this feedback?" prompt instead of silently losing them.
   */
  reportAnnotationMarks: (hasMarks: boolean) => void;
  submitError: string | null;
  ticketNumber: string | null;
  /** Reports this browser has sent, newest first — the "My reports" list. */
  reports: StoredReport[];
  /** The report whose thread is open, when step is "thread". */
  activeReport: StoredReport | null;
  thread: ThreadData | null;
  threadLoading: boolean;
  threadError: string | null;
  isReplying: boolean;
  /**
   * The platform's sentence when this form takes no new reports (a closed
   * company, 0.4.0), once its settings have loaded; null when it does. Reading
   * and replying under "My reports" still work.
   */
  closedMessage: string | null;
  /** The form asks for the reporter's name and email (config.askContact, and no config.reporter). */
  askContact: boolean;
  reporterName: string;
  reporterEmail: string;
  setReporterName: (value: string) => void;
  setReporterEmail: (value: string) => void;
  /** The honeypot field's value (0.4.0): rendered off screen, so only a script fills it. */
  website: string;
  setWebsite: (value: string) => void;
  /** Load the form's settings (categories, open or closed) ahead of opening it. Once per mount. */
  prepare: () => Promise<void>;
  openFeedback: () => Promise<void>;
  /** Open the modal straight onto the report list — no screenshot capture. */
  openReports: () => void;
  openThread: (report: StoredReport) => Promise<void>;
  backToReports: () => void;
  /** True when the reply landed; the thread is re-fetched before it returns. */
  sendReply: (body: string) => Promise<boolean>;
  closeFeedback: () => void;
  finishAnnotating: (annotatedDataUrl: string | null) => void;
  setDescription: (value: string) => void;
  setPriority: (value: FeedbackPriority) => void;
  setCategory: (value: string) => void;
  submit: () => Promise<void>;
}

/**
 * The keyboard-shortcut combo that opens feedback: Ctrl/Cmd+Shift+B, or
 * Print Screen alone. Pulled out as a pure predicate (no window, no React)
 * so it is unit-testable without a DOM.
 *
 * macOS intercepts Cmd+Shift+3/4 before the browser ever sees the keydown
 * (the OS's own screenshot shortcuts), so Cmd+Shift+B needs the Cmd modifier
 * specifically — Ctrl+Shift+B alone would leave Mac reporters with no
 * keyboard trigger at all. Print Screen fires on Windows Chromium/Firefox
 * and is left in as a second, modifier-free path.
 */
export function isFeedbackShortcut(event: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "key">): boolean {
  const isCtrlShiftB = (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "b";
  const isPrintScreen = event.key === "PrintScreen";
  return isCtrlShiftB || isPrintScreen;
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function useFeedback(): FeedbackContextValue {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error("useFeedback must be used inside <FeedbackProvider>");
  return value;
}

export function FeedbackProvider({
  config,
  children,
}: {
  config: FeedbackConfig;
  children?: ReactNode;
}) {
  const transport = useMemo(
    () => new FeedbackTransport(config.baseUrl, config.clientKey),
    [config.baseUrl, config.clientKey],
  );
  // Which "My reports" list is this install's: the website key's, or (no key,
  // a company's own feedback page) the form address's (0.4.0).
  const installId = useMemo(() => reportsInstallId(config), [config.baseUrl, config.clientKey]);
  const askContact = Boolean(config.askContact) && !config.reporter;
  const takeScreenshot = config.screenshot !== false;
  const recorder = useSessionRecorder({ ignoreUrlPrefix: config.baseUrl });

  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<FeedbackStep>("capture");
  const [screenshot, setScreenshot] = useState<ScreenshotData | null>(null);
  const [annotatedDataUrl, setAnnotatedDataUrl] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<FeedbackPriority>("medium");
  const [category, setCategory] = useState("bug");
  const [categories, setCategories] = useState<FeedbackCategoryOption[]>(FALLBACK_CATEGORIES);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureIssue, setCaptureIssue] = useState<"timeout" | "failed" | null>(null);
  const [uploadIssue, setUploadIssue] = useState(false);
  const [isDiscardPromptOpen, setIsDiscardPromptOpen] = useState(false);
  /**
   * Marks drawn on the screenshot DURING the "annotate" step, before "Done"
   * (or "Skip") commits them to `annotatedDataUrl`. Without this, closing
   * mid-annotation found nothing to protect — `annotatedDataUrl` is still
   * null and `description` is still empty at that point — so a reporter who
   * drew several marks and then hit Escape lost them with no "Discard this
   * feedback?" prompt at all. Reported by `AnnotationStage` on every change.
   */
  const [hasAnnotationMarks, setHasAnnotationMarks] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [ticketNumber, setTicketNumber] = useState<string | null>(null);
  const [reports, setReports] = useState<StoredReport[]>([]);
  const [activeReport, setActiveReport] = useState<StoredReport | null>(null);
  const [thread, setThread] = useState<ThreadData | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [isReplying, setIsReplying] = useState(false);
  const [closedMessage, setClosedMessage] = useState<string | null>(null);
  const [reporterName, setReporterName] = useState("");
  const [reporterEmail, setReporterEmail] = useState("");
  const [website, setWebsite] = useState("");
  const capturingRef = useRef(false);
  /** The in-flight capture's controller, so a close or a time limit can abort it. */
  const captureControllerRef = useRef<AbortController | null>(null);
  /**
   * True once the REPORTER cancelled (Escape, or closing the window) — as
   * opposed to the time limit firing `controller.abort()` on its own. Both
   * surface as the same `CaptureAbortedError`; this is how `openFeedback`'s
   * catch tells "say nothing, it's already closed" from "say 'timed out'".
   */
  const captureCancelledRef = useRef(false);

  useEffect(() => {
    injectStyles();
    // In an effect, not at render: localStorage does not exist during SSR,
    // and the first client render must match the server's HTML anyway.
    setReports(loadReports(installId));
  }, [installId]);

  // One config fetch per mount, deferred so it never competes with page load.
  const categoriesLoadedRef = useRef(false);
  const loadCategories = useCallback(async () => {
    if (categoriesLoadedRef.current) return;
    categoriesLoadedRef.current = true;
    const fetched = await transport.fetchConfig();
    if (fetched.categories && fetched.categories.length > 0) {
      setCategories(fetched.categories);
      // The first of the platform's own list, not "bug": a company's
      // categories may not have one (0.4.0).
      setCategory((current) => (fetched.categories?.some((c) => c.key === current) ? current : (fetched.categories?.[0]?.key ?? current)));
    }
    setClosedMessage(fetched.closed);
  }, [transport]);

  /**
   * The one place that actually resets and hides the form — called whether
   * the reporter finished, cancelled a capture, or discarded a draft. A
   * capture still running is aborted HERE (not left for `openFeedback`'s own
   * cleanup to get around to): skipping that step was the ask-lou bug where
   * closing mid-capture and reopening immediately did nothing, because
   * `capturingRef` was still true when the new `openFeedback` checked it.
   */
  const performClose = useCallback(() => {
    if (capturingRef.current) {
      captureCancelledRef.current = true;
      captureControllerRef.current?.abort();
    }
    capturingRef.current = false;
    setIsCapturing(false);
    setIsOpen(false);
    setDescription("");
    setPriority("medium");
    setSubmitError(null);
    setActiveReport(null);
    setThread(null);
    setThreadError(null);
    setIsDiscardPromptOpen(false);
    setCaptureIssue(null);
    setUploadIssue(false);
    setHasAnnotationMarks(false);
  }, []);

  /** Stable across renders: `AnnotationStage` depends on this in a `useEffect`. */
  const reportAnnotationMarks = useCallback((hasMarks: boolean) => {
    setHasAnnotationMarks(hasMarks);
  }, []);

  const openFeedback = useCallback(async () => {
    if (capturingRef.current || isOpen) return;
    capturingRef.current = true;
    setIsCapturing(true);
    setCaptureIssue(null);
    setUploadIssue(false);
    void loadCategories();

    setStep("capture");
    setScreenshot(null);
    setAnnotatedDataUrl(null);
    setSubmitError(null);
    setTicketNumber(null);

    // A form-only page (config.screenshot false, 0.4.0): nothing on screen
    // is what the report is about, so it opens straight onto the words.
    if (!takeScreenshot) {
      setIsOpen(true);
      setStep("describe");
      capturingRef.current = false;
      setIsCapturing(false);
      return;
    }

    const controller = new AbortController();
    captureControllerRef.current = controller;
    captureCancelledRef.current = false;
    // The reporter's own time limit, not theirs: a heavy page must not leave
    // them looking at a spinner forever. `performClose` (Escape, the × button)
    // sets `captureCancelledRef` itself, so this timer firing is always the
    // OTHER case — the catch below tells them apart by that flag alone.
    const timer = setTimeout(() => controller.abort(), CAPTURE_TIME_LIMIT_MS);

    try {
      // STEP 1 — capture the reporter's open overlays BEFORE our own UI opens.
      // A `position: fixed` modal, AI panel or toast does not survive a full-page
      // capture (domToCanvas drops fixed positioning), and once our modal is up
      // theirs is covered — so if we waited, the one thing they were looking at
      // would be gone from the shot. We capture them individually now, while
      // they are still on screen, and stitch them back on in step 3.
      let overlays: OverlayShot[] = [];
      try {
        overlays = await captureOverlays(config.overlaySelectors, { signal: controller.signal });
      } catch (error) {
        if (error instanceof CaptureAbortedError) throw error;
        /* an overlay we could not capture is not a reason to fail the report */
      }

      // Cancelled between step 1 finishing and here: `performClose` already
      // reset everything (and there is nothing on screen yet to show).
      if (captureCancelledRef.current) return;

      // STEP 2 — photograph the page, STILL BEFORE our window opens (0.6.0;
      // Ask Lou's cb11e5b6). Opening it first moved focus into the dialog,
      // and a page reacts to losing focus: a field shows its "required"
      // message, an autocomplete or a menu that closes on blur is gone — the
      // shot showed a page the reporter never saw. The "Capturing your
      // screen… Esc to cancel" badge is up meanwhile (it carries
      // `data-aif-modal`, so the filter leaves it out of the shot, as it
      // leaves out the layers step 1 captured, so none is drawn twice).
      const page = await captureScreenshot({
        excludeElements: new Set(overlays.map((overlay) => overlay.element)),
        signal: controller.signal,
      });
      // STEP 3 — composite the overlays back on at their viewport rects.
      const shot = await stitchOverlays(page, overlays);
      if (captureCancelledRef.current) return;
      setIsOpen(true);
      if (isUsableScreenshot(shot.dataUrl)) {
        setScreenshot(shot);
        setStep("annotate");
      } else {
        setStep("describe");
        setCaptureIssue("failed");
      }
    } catch (error) {
      if (error instanceof CaptureAbortedError) {
        if (captureCancelledRef.current) {
          // The reporter cancelled (Escape) — `performClose` already closed
          // and reset the form; there is nothing left to do here.
          return;
        }
        // The time limit, not the reporter: open straight to the words, and
        // say "took too long" rather than "failed" — a slow page is not a bug.
        setIsOpen(true);
        setStep("describe");
        setCaptureIssue("timeout");
      } else {
        // No screenshot is a degraded report, not a failed one.
        setIsOpen(true);
        setStep("describe");
        setCaptureIssue("failed");
      }
    } finally {
      clearTimeout(timer);
      captureControllerRef.current = null;
      capturingRef.current = false;
      setIsCapturing(false);
    }
  }, [isOpen, loadCategories, config.overlaySelectors, takeScreenshot]);

  /** Escape while a capture is running, or the caller's own cancel button. */
  const cancelCapture = useCallback(() => {
    performClose();
  }, [performClose]);

  const closeFeedback = useCallback(() => {
    // Nothing has been written yet; closing during a capture just cancels it.
    if (isCapturing) {
      performClose();
      return;
    }
    // "Discard this feedback?" only when there is something TO discard: a
    // description, or marks on the screenshot, mid-flow. Reports/thread/
    // success have nothing of the reporter's own to lose.
    //
    // Marks drawn DURING "annotate" are not yet in `annotatedDataUrl` — that
    // is only set once "Done"/"Skip" commits them — so that step is judged by
    // `hasAnnotationMarks` (live, from `AnnotationStage`) instead, or closing
    // mid-annotation would silently throw drawn marks away with no prompt.
    const hasUnsavedWork =
      (step === "annotate" && hasAnnotationMarks) ||
      (step === "describe" && (description.trim().length > 0 || annotatedDataUrl !== null));
    if (hasUnsavedWork) {
      setIsDiscardPromptOpen(true);
      return;
    }
    performClose();
  }, [isCapturing, description, annotatedDataUrl, step, hasAnnotationMarks, performClose]);

  const confirmDiscard = useCallback(() => {
    performClose();
  }, [performClose]);

  const keepEditing = useCallback(() => {
    setIsDiscardPromptOpen(false);
  }, []);

  // Escape while a capture is in flight. The feedback dialog is not mounted
  // yet during step 1 (it opens only once the overlay capture finishes), so
  // this listens on `window` directly rather than relying on the modal's own
  // Escape handling — and claims the key itself (stopPropagation) so a
  // dialog that *is* already open (step 2) does not also run its own close.
  useEffect(() => {
    if (!isCapturing) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancelCapture();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isCapturing, cancelCapture]);

  const openReports = useCallback(() => {
    // No screenshot, no capture guard: this path photographs nothing. A fresh
    // read from storage on every open, so a report sent in another tab is
    // already in the list.
    setReports(loadReports(installId));
    setActiveReport(null);
    setThread(null);
    setThreadError(null);
    setStep("reports");
    setIsOpen(true);
  }, [installId]);

  const openThread = useCallback(
    async (report: StoredReport) => {
      setActiveReport(report);
      setThread(null);
      setThreadError(null);
      setStep("thread");
      setIsOpen(true);
      setThreadLoading(true);
      try {
        const result = await transport.fetchThread(report.ticketNumber, report.token);
        if (result.ok) {
          setThread({ ticket: result.ticket, messages: result.messages });
        } else if (result.gone) {
          // The platform no longer recognises the pair — the ticket was
          // deleted, or this entry belongs to a different install. Keeping a
          // dead row that errors on every tap teaches people the list lies.
          setReports(removeReport(installId, report.ticketNumber));
          setThreadError(
            `Ticket ${report.ticketNumber} is no longer available, so it has been removed from this list.`,
          );
        } else {
          setThreadError(result.error);
        }
      } finally {
        setThreadLoading(false);
      }
    },
    [transport, installId],
  );

  const backToReports = useCallback(() => {
    setActiveReport(null);
    setThread(null);
    setThreadError(null);
    setStep("reports");
  }, []);

  const sendReply = useCallback(
    async (body: string): Promise<boolean> => {
      if (!activeReport || isReplying) return false;
      setIsReplying(true);
      try {
        const result = await transport.sendReply(
          activeReport.ticketNumber,
          activeReport.token,
          body,
        );
        if (!result.ok) {
          setThreadError(result.error);
          return false;
        }
        // Re-fetch rather than append: the server's copy is the conversation,
        // and this also picks up any staff reply that landed meanwhile.
        const refreshed = await transport.fetchThread(
          activeReport.ticketNumber,
          activeReport.token,
        );
        if (refreshed.ok) {
          setThread({ ticket: refreshed.ticket, messages: refreshed.messages });
          setThreadError(null);
        }
        return true;
      } finally {
        setIsReplying(false);
      }
    },
    [activeReport, isReplying, transport],
  );

  const finishAnnotating = useCallback((annotated: string | null) => {
    setAnnotatedDataUrl(annotated);
    setStep("describe");
    // The marks are now in `annotatedDataUrl` (or deliberately skipped); the
    // "describe" step judges unsaved work from that, not this flag.
    setHasAnnotationMarks(false);
  }, []);

  const buildClientMetadata = useCallback((): ClientMetadata => {
    return {
      browser: parseBrowserInfo(navigator.userAgent),
      os: parseOSInfo(navigator.userAgent),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      url: window.location.href.slice(0, 2000),
      pathname: window.location.pathname.slice(0, 500),
      clickTrail: recorder.getEvents(),
      sessionId: recorder.getSessionId(),
      capturedAt: Date.now(),
    };
  }, [recorder]);

  const submit = useCallback(async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      // Upload failures degrade to a report without images — never a blocked submit.
      const screenshotUrl = screenshot
        ? ((await transport.uploadScreenshot(screenshot.dataUrl, "screenshot")) ?? undefined)
        : undefined;
      const annotatedUrl = annotatedDataUrl
        ? ((await transport.uploadScreenshot(annotatedDataUrl, "annotated")) ?? undefined)
        : undefined;
      // A picture that didn't make it is said on the sent screen (0.7), not passed off as sent.
      setUploadIssue((screenshot !== null && screenshotUrl === undefined) || (annotatedDataUrl !== null && annotatedUrl === undefined));

      const result = await transport.submit({
        description,
        priority,
        category,
        screenshotUrl,
        annotatedScreenshotUrl: annotatedUrl,
        reporter:
          config.reporter ??
          (askContact && (reporterName.trim() || reporterEmail.trim())
            ? {
                ...(reporterName.trim() ? { name: reporterName.trim().slice(0, 120) } : {}),
                ...(reporterEmail.trim() ? { email: reporterEmail.trim().slice(0, 255) } : {}),
              }
            : undefined),
        clientMetadata: buildClientMetadata(),
        // The recorder's own and what the app reported (recordFailedRequest),
        // the 20 newest.
        recentErrors: newestErrors(recorder.getErrors(), recordedFailedRequests()),
        website,
      });

      if (result.ok) {
        setTicketNumber(result.ticketNumber);
        // The follow-up capability, kept where the reporter is: their own
        // browser. Null from a pre-0.4 platform means the report landed and
        // there is simply no thread on offer — the list stays as it was.
        if (result.ticketToken) {
          const title = (description.split("\n", 1)[0] ?? "").slice(0, 100);
          setReports(
            saveReport(installId, {
              ticketNumber: result.ticketNumber,
              title,
              token: result.ticketToken,
              createdAt: Date.now(),
            }),
          );
        }
        setStep("success");
      } else {
        setSubmitError(result.error);
      }
    } finally {
      setIsSubmitting(false);
    }
  }, [
    isSubmitting,
    screenshot,
    annotatedDataUrl,
    description,
    priority,
    category,
    config.reporter,
    installId,
    askContact,
    reporterName,
    reporterEmail,
    website,
    transport,
    recorder,
    buildClientMetadata,
  ]);

  const enableShortcut = config.enableShortcut ?? true;
  useEffect(() => {
    if (!enableShortcut) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isFeedbackShortcut(event)) {
        event.preventDefault();
        void openFeedback();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enableShortcut, openFeedback]);

  const value: FeedbackContextValue = {
    isOpen,
    step,
    screenshot,
    annotatedDataUrl,
    description,
    priority,
    category,
    categories,
    isSubmitting,
    isCapturing,
    captureIssue,
    uploadIssue,
    cancelCapture,
    isDiscardPromptOpen,
    confirmDiscard,
    keepEditing,
    reportAnnotationMarks,
    submitError,
    ticketNumber,
    reports,
    activeReport,
    thread,
    threadLoading,
    threadError,
    isReplying,
    closedMessage,
    askContact,
    reporterName,
    reporterEmail,
    setReporterName,
    setReporterEmail,
    website,
    setWebsite,
    prepare: loadCategories,
    openFeedback,
    openReports,
    openThread,
    backToReports,
    sendReply,
    closeFeedback,
    finishAnnotating,
    setDescription,
    setPriority,
    setCategory,
    submit,
  };

  return <FeedbackContext.Provider value={value}>{children}</FeedbackContext.Provider>;
}
