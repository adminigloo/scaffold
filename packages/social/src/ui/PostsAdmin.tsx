"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { calendarRange, dayRefusal, type DayRule } from "../days.js";
import { composeHint, hashtagHint, type Workflow } from "../hints.js";
import { firstLook } from "../look-choices.js";
import { PLATFORMS, resolvePlatformRules, type PlatformRules } from "../platforms.js";
import { shownPlatforms, socialPreferencesOf } from "../preferences.js";
import { PLATFORM_IDS, type Platform } from "../types.js";
import { dayText, type QueuePostView } from "../view.js";
import type { CalendarWire, CardFormatSet, QueueWire, ResultsWire, SocialPreferences } from "../wire.js";
import type { MetricField, MetricTime } from "../results.js";
import { WhatWorked } from "./WhatWorked.js";
import { CardFormats } from "./CardFormats.js";
import { createSocialClient } from "./client.js";
import { ComposeForm } from "./ComposeForm.js";
import { InstagramGrid } from "./InstagramGrid.js";
import { jumpToPost } from "./jump.js";
import { PlatformFilter } from "./PlatformFilter.js";
import { PostCalendar } from "./PostCalendar.js";
import { PostQueue } from "./PostQueue.js";
import { SocialStyles } from "./styles.js";
import type { MediaUploader } from "./upload.js";

export interface PostsAdminProps {
  /** Where the app mounted @adminigloo/social/server's handler: "/api/app/{company id}/posts", "/api/admin/posts". */
  readonly baseUrl: string;
  /** May this person write, edit, mark ready, skip and mark posted (social.manage)? Without it the queue is read-only. */
  readonly canManage: boolean;
  /** The business's name, for the hint under the compose form. */
  readonly businessName?: string;
  /** A fetch to use (tests). */
  readonly fetcher?: typeof fetch;
  /**
   * The app's uploader (social 0.8): it stores a person's own photo or video
   * where the app keeps files and answers where it is. With it, each open
   * platform with pictures offers "Use your own photo or video", and the post's
   * media becomes that file; since 0.9 a video made here can be kept on the
   * post the same way. None: no upload control (as before 0.8).
   */
  readonly uploadMedia?: MediaUploader;
  /**
   * The words for a post's steps (social 0.9): "solo", the default, for a
   * person who writes and posts alone (Draft → Ready → Posted, "Mark ready"),
   * or "review" for a team with a sign-off (0.8's "Approve"). Only the words
   * change: the statuses and the routes are the same.
   */
  readonly workflow?: Workflow;
  /**
   * The app's own panel between the plan and today's posts (social 0.10): a
   * library of ready-made posts, say, so planning, picking and posting are
   * one screen. Rendered outside the package's styles, so it keeps the app's.
   */
  readonly between?: ReactNode;
  /** Change it to have the screen read the queue again: after the app drafts posts itself (from `between`), say. */
  readonly refresh?: number;
  /**
   * "Plan a post" on a day, the app's way (social 0.10): it may start the post
   * from its own panel (`between`) on that day. The write-a-post form's day is
   * set either way. None: the screen goes to the write-a-post form.
   */
  readonly onPlanDay?: (day: string) => void;
  /**
   * The app emails each person a reminder on a day there's something to post
   * or numbers to add (social 0.12, `postingReminder`): the screen offers the
   * person a checkbox for it, saved with their choices. `defaultOn` is what a
   * person who hasn't chosen gets; `when` says when it goes ("at 8 AM
   * Mountain"). Shown only where choices are kept to the account.
   */
  readonly reminders?: { readonly defaultOn: boolean; readonly when?: string };
  /**
   * The app's own rule for the days a post can move to (social 0.13): the
   * same one it gives the handler (`createSocialAdminHandlers({ dayRule })`).
   * Change day leaves a day it refuses off and says why, and a drop on the
   * calendar there moves nothing and says why, before anything is sent. A
   * seasonal post kept to its season, say. None: the server's answer is the
   * first word on it.
   */
  readonly dayRule?: DayRule;
}

function dayWords(day: string): string {
  const at = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(at.getTime()) ? day : at.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}

/** The app's rules for the screen: a slip in them never takes the page down. */
function screenRules(queue: QueueWire | null): PlatformRules {
  try {
    return resolvePlatformRules(queue?.platformRules);
  } catch {
    return PLATFORMS;
  }
}

/** Every row the queue shows, once (a ready post is in "ready" and in its day's section too). */
function rowsOf(queue: QueueWire | null): readonly QueuePostView[] {
  if (!queue) return [];
  const s = queue.sections;
  return [...s.today, ...(s.upcoming ?? []), ...s.earlier, ...s.history, ...s.expired];
}

/** The platforms the app posts to: the handler's list, else the ones its posts have, else every one. */
function platformsOf(queue: QueueWire | null): readonly Platform[] {
  if (queue?.platforms?.length) return queue.platforms;
  const seen = new Set<Platform>();
  for (const rows of Object.values(queue?.sections ?? {})) for (const row of rows ?? []) seen.add(row.platform);
  return seen.size ? PLATFORM_IDS.filter((p) => seen.has(p)) : PLATFORM_IDS;
}

/** Where the checkmarks live when the app keeps none for the person (social 0.10): this browser, per screen. */
const storageKey = (baseUrl: string) => `adminigloo-social:preferences:${baseUrl}`;

/** This browser's copy of the person's choices; nothing when storage is off or blocked (a private window). */
function readLocal(baseUrl: string): SocialPreferences | null {
  try {
    const raw = globalThis.localStorage?.getItem(storageKey(baseUrl));
    return raw ? socialPreferencesOf(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeLocal(baseUrl: string, preferences: SocialPreferences): boolean {
  try {
    globalThis.localStorage?.setItem(storageKey(baseUrl), JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}

/**
 * THE POSTS SCREEN, WHOLE (social 0.1): today's posts with "Mark all ready",
 * drafts still waiting from earlier days, what's ready to post (with the
 * posting session's list as JSON, for developers), a post from your own
 * facts, the history, and "See every card format". Every button goes to the
 * handler at `baseUrl`, which checks the person's permission on every call;
 * the queue reloads after each. Since 0.9 each platform's draft has a phone
 * preview and a caption checklist, the steps read Draft → Ready → Posted, and
 * a post just written can be jumped to.
 *
 * NOTHING ON THIS SCREEN POSTS ANYTHING. Posts marked ready are posted by
 * hand (Copy text, Open X, the images) and marked posted with their link.
 */
export function PostsAdmin({ baseUrl, canManage, businessName, fetcher, uploadMedia, workflow = "solo", between, refresh, onPlanDay, reminders, dayRule }: PostsAdminProps) {
  const client = useMemo(() => createSocialClient(baseUrl, fetcher), [baseUrl, fetcher]);
  const uid = useId();
  const [queue, setQueue] = useState<QueueWire | null>(null);
  const [error, setError] = useState<string | null>(null);
  /* The person's choices (social 0.10): the platforms they hide and the calendar's view, read once from their account or this browser. */
  const [preferences, setPreferences] = useState<SocialPreferences | null>(null);
  const [filterStatus, setFilterStatus] = useState<string | null>(null);
  /* The calendar (social 0.10): its view, a day in the week or month it shows, and the posts on those days. */
  const [anchor, setAnchor] = useState<string | null>(null);
  const [calendar, setCalendar] = useState<CalendarWire | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [calendarStatus, setCalendarStatus] = useState<string | null>(null);
  /* A move from the calendar that didn't happen, and why (social 0.13): shown, not only read out. */
  const [calendarNotice, setCalendarNotice] = useState<string | null>(null);
  /* The day on the write-a-post form, which the calendar's "Plan a post" fills in. */
  const [composeDay, setComposeDay] = useState<string | null>(null);
  const calendarAsk = useRef(0);
  /* What worked (social 0.11): the posts that went out lately, with their numbers. */
  const [worked, setWorked] = useState<ResultsWire | null>(null);
  const [workedError, setWorkedError] = useState<string | null>(null);
  const [formats, setFormats] = useState<readonly CardFormatSet[] | null>(null);
  const [formatsError, setFormatsError] = useState<string | null>(null);
  /* The look the card formats show in (social 0.7), and whether another's are loading. */
  const [formatsLook, setFormatsLook] = useState<string | null>(null);
  const [formatsLoading, setFormatsLoading] = useState(false);
  /* The post just written here (social 0.9): marked New, for "Jump to it". */
  const [fresh, setFresh] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const next = await client.queue();
      setQueue(next);
      setError(null);
      // The first read sets the person's choices: their account's, else this browser's.
      setPreferences((had) => had ?? (next.canSavePreferences ? (next.preferences ?? {}) : (readLocal(baseUrl) ?? {})));
      setAnchor((had) => had ?? next.today);
      setComposeDay((had) => had ?? next.today);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The posts couldn't be read. Try again.");
    }
  }, [client, baseUrl]);

  useEffect(() => {
    void reload();
  }, [reload, refresh]);

  const view = preferences?.calendar ?? "week";
  /* The calendar's posts, read again whenever the queue is (so a change shows on both) or the days shown change. */
  useEffect(() => {
    if (!queue || !anchor) return;
    const ask = ++calendarAsk.current;
    const { from, to } = calendarRange(view, anchor);
    client.calendar(from, to).then(
      (wire) => {
        if (ask !== calendarAsk.current) return;
        setCalendar(wire);
        setCalendarError(null);
      },
      (e: unknown) => {
        if (ask !== calendarAsk.current) return;
        setCalendarError(e instanceof Error ? e.message : "The calendar couldn't be read. Try again.");
      },
    );
  }, [client, queue, anchor, view]);

  /** Saves the person's choices and says so where they made them: the filter, or the calendar. */
  /* What worked, read again whenever the queue is (a post just marked posted, numbers just saved). */
  useEffect(() => {
    if (!queue) return;
    let live = true;
    client.results(90).then(
      (wire) => {
        if (!live) return;
        setWorked(wire);
        setWorkedError(null);
      },
      (e: unknown) => {
        if (live) setWorkedError(e instanceof Error ? e.message : "What worked couldn't be read. Try again.");
      },
    );
    return () => {
      live = false;
    };
  }, [client, queue]);

  const savePreferences = async (next: SocialPreferences, said: string, where: "filter" | "calendar") => {
    setPreferences(next);
    const say = where === "filter" ? setFilterStatus : setCalendarStatus;
    if (queue?.canSavePreferences) {
      const result = await client.savePreferences(next);
      say(result && "error" in result ? `Not saved: ${result.error}` : said);
    } else {
      say(writeLocal(baseUrl, next) ? said : `${said} This browser won't keep it after you leave.`);
    }
  };

  const actions = useMemo(
    () => ({
      save: async (id: string, edit: Parameters<typeof client.actions.save>[1]) => {
        const result = await client.actions.save(id, edit);
        await reload();
        return result;
      },
      approve: async (ids: string[]) => {
        const result = await client.actions.approve(ids);
        await reload();
        return result;
      },
      markPosted: async (id: string, url: string) => {
        const result = await client.actions.markPosted(id, url);
        await reload();
        return result;
      },
      skip: async (id: string) => {
        const result = await client.actions.skip(id);
        await reload();
        return result;
      },
      restyle: async (id: string, look: string) => {
        const result = await client.actions.restyle(id, look);
        await reload();
        return result;
      },
      setMedia: async (id: string, media: Parameters<typeof client.actions.setMedia>[1]) => {
        const result = await client.actions.setMedia(id, media);
        await reload();
        return result;
      },
      restoreCards: async (id: string) => {
        const result = await client.actions.restoreCards(id);
        await reload();
        return result;
      },
      saveMetrics: async (id: string, at: MetricTime, numbers: Readonly<Partial<Record<MetricField, number>>>) => {
        const result = await client.actions.saveMetrics(id, at, numbers);
        await reload();
        return result;
      },
      reschedule: async (id: string, day: string) => {
        const key = rowsOf(queue).find((r) => r.id === id)?.key ?? null;
        const result = await client.actions.reschedule(id, day);
        await reload();
        if (!result && key) {
          setCalendarNotice(null);
          setCalendarStatus(`Moved to ${dayText(day)}.`);
          // The card moved to another section: bring it back into view where it landed.
          requestAnimationFrame(() => jumpToPost(key));
        }
        return result;
      },
    }),
    [client, reload, queue],
  );

  const loadFormats = async (look?: string | null) => {
    if (formats && look === undefined) return;
    // First open: the app's first look (its first background, its switch on), when it has looks.
    const wanted = look === undefined ? (queue?.looks ? firstLook(queue.looks) : null) : look;
    setFormatsLoading(true);
    try {
      setFormats(await client.cardFormats(wanted));
      setFormatsLook(wanted);
      setFormatsError(null);
    } catch (e) {
      setFormatsError(e instanceof Error ? e.message : "The card formats couldn't be read.");
    } finally {
      setFormatsLoading(false);
    }
  };

  const readOnly = !canManage;
  const rules = useMemo(() => screenRules(queue), [queue]);
  const appPlatforms = useMemo(() => platformsOf(queue), [queue]);
  const shown = useMemo(() => shownPlatforms(preferences, appPlatforms), [preferences, appPlatforms]);
  const tagsHint = useMemo(() => hashtagHint(appPlatforms, rules), [appPlatforms, rules]);
  const review = workflow === "review";
  const shared = queue
    ? { looks: queue.looks, hookOnImages: queue.hookOnImages === true, uploadMedia, platformRules: queue.platformRules ?? null, workflow, freshKey: fresh, actions, readOnly, shown, today: queue.today, results: queue.results ?? null, ...(dayRule ? { dayRule } : {}) }
    : null;
  const onPage = useMemo(() => new Set(rowsOf(queue).map((r) => r.key)), [queue]);
  const ready = queue ? queue.sections.ready.filter((r) => shown.includes(r.platform)) : [];
  const composeId = `${uid}-compose`;
  const planOn = (day: string) => {
    setComposeDay(day);
    if (onPlanDay) {
      onPlanDay(day);
      return;
    }
    const form = document.getElementById(composeId);
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    form?.scrollIntoView?.({ block: "start", behavior: still ? "auto" : "smooth" });
    form?.querySelector("textarea")?.focus({ preventScroll: true });
  };
  const moveOnCalendar = (key: string, day: string) => {
    const row = calendar?.entries.find((e) => e.key === key && (e.status === "draft" || e.status === "approved"));
    if (!row || row.day === day) return;
    // The calendar asked the app's rule already; asked again here, so nothing it refuses is ever sent (social 0.13).
    const refused = queue ? dayRefusal({ key: row.key, kind: row.kind, day: row.day }, day, queue.today, dayRule) : null;
    if (refused) {
      setCalendarNotice(`Not moved: ${refused}`);
      return;
    }
    void actions.reschedule(row.id, day).then((result) => {
      if (result && "error" in result) setCalendarNotice(`Not moved: ${result.error}`);
    });
  };
  return (
    <>
    <div className="social social-admin">
      <SocialStyles />
      {error ? (
        <p className="social-error" role="alert">
          {error}{" "}
          <button type="button" className="social-button" onClick={() => void reload()}>
            Try again
          </button>
        </p>
      ) : null}
      {!queue && !error ? <p className="social-empty">Loading the posts…</p> : null}
      {queue && shared ? (
        <>
          <PlatformFilter
            platforms={appPlatforms}
            shown={shown}
            rules={rules}
            savedTo={queue.canSavePreferences ? "account" : "browser"}
            status={filterStatus}
            extra={
              reminders && queue.canSavePreferences ? (
                <label className="social-check social-check-wide" data-on={(preferences?.reminders ?? reminders.defaultOn) || undefined}>
                  <input
                    type="checkbox"
                    checked={preferences?.reminders ?? reminders.defaultOn}
                    onChange={() => {
                      const on = !(preferences?.reminders ?? reminders.defaultOn);
                      void savePreferences({ ...preferences, reminders: on }, on ? "You'll get the reminder email. Saved." : "No reminder emails. Saved.", "filter");
                    }}
                  />
                  <span>Email me on days there&rsquo;s something to post or numbers to add{reminders.when ? `, ${reminders.when}` : ""}</span>
                </label>
              ) : null
            }
            onChange={(next) => {
              const hidden = appPlatforms.filter((p) => !next.includes(p));
              void savePreferences({ ...preferences, hidden }, hidden.length ? `Showing ${next.map((p) => rules[p].name).join(", ")}. Saved.` : "Showing every platform. Saved.", "filter");
            }}
          />

          <section className="social-section" aria-labelledby="social-plan">
            <div className="social-section-head">
              <h2 id="social-plan" className="social-section-title">
                Plan your posts
              </h2>
              <p className="social-section-hint">Every post by the day it's planned for. Open one to edit it, change its day or mark it ready{canManage ? ", or drag one to another day" : ""}.</p>
            </div>
            {anchor ? (
              <PostCalendar
                today={queue.today}
                view={view}
                onView={(next) => void savePreferences({ ...preferences, calendar: next }, next === "week" ? "Showing a week. Saved." : "Showing a month. Saved.", "calendar")}
                anchor={anchor}
                onAnchor={setAnchor}
                data={calendar}
                error={calendarError}
                shown={shown}
                rules={rules}
                workflow={workflow}
                canOpen={(key) => onPage.has(key)}
                onOpen={(key) => void jumpToPost(key)}
                {...(canManage ? { onMove: moveOnCalendar, onPlan: planOn } : {})}
                status={calendarStatus}
                notice={calendarNotice}
                {...(dayRule ? { dayRule } : {})}
              />
            ) : null}
            {shown.includes("instagram") ? (
              <InstagramGrid rows={[...queue.sections.today, ...queue.sections.upcoming, ...queue.sections.history]} today={queue.today} onOpen={(key) => void jumpToPost(key)} />
            ) : null}
          </section>
        </>
      ) : null}
    </div>

    {between}

    <div className="social social-admin">
      <SocialStyles />
      {queue && shared ? (
        <>
          <section className="social-section" aria-labelledby="social-today">
            <div className="social-section-head">
              <h2 id="social-today" className="social-section-title">
                Today, {dayWords(queue.today)}
              </h2>
            </div>
            <PostQueue
              {...shared}
              posts={queue.sections.today}
              empty={canManage ? "Nothing for today yet. Write a post from your own facts below, and a draft for each platform lands here." : "Nothing for today yet."}
            />
          </section>

          {queue.sections.upcoming.length ? (
            <section className="social-section" aria-labelledby="social-upcoming">
              <h2 id="social-upcoming" className="social-section-title">
                Upcoming
              </h2>
              <p className="social-section-hint">Planned for a later day, soonest first.</p>
              <PostQueue {...shared} posts={queue.sections.upcoming} />
            </section>
          ) : null}

          {queue.sections.earlier.length ? (
            <section className="social-section" aria-labelledby="social-earlier">
              <h2 id="social-earlier" className="social-section-title">
                Still waiting from earlier days
              </h2>
              <PostQueue {...shared} posts={queue.sections.earlier} />
            </section>
          ) : null}

          <section className="social-section" aria-labelledby="social-ready">
            <div className="social-section-head">
              <h2 id="social-ready" className="social-section-title">
                Ready to post
              </h2>
              <p className="social-section-hint">
                {ready.length
                  ? review
                    ? `${ready.length} approved, not posted yet (marked Approved on their cards above). Post each by hand, then paste its link.`
                    : `${ready.length} ready, not posted yet (marked Ready on their cards above). Post each by hand, then paste its link.`
                  : review
                    ? "Nothing approved and waiting."
                    : "Nothing marked ready and waiting."}
              </p>
            </div>
            {/* The posting session's list, for whoever (or whatever) posts from a browser: tucked away from a person who only posts (social 0.9). */}
            <details className="social-dev">
              <summary>For developers</summary>
              <p className="social-section-hint">
                The same list as JSON, for a posting session in a browser:{" "}
                <a href={client.approvedUrl} target="_blank" rel="noopener noreferrer">
                  {review ? "the approved posts" : "the posts marked ready"}
                </a>
                .
              </p>
            </details>
          </section>

          {canManage ? (
            <section className="social-section" aria-label="A post from your own facts" id={composeId}>
              <ComposeForm
                today={queue.today}
                day={composeDay ?? queue.today}
                onDay={setComposeDay}
                heading="A launch or announcement, from your own facts"
                hint={composeHint({ businessName: businessName ?? null, aiWrites: queue.aiWrites ?? null, workflow })}
                hashtags={tagsHint !== null}
                {...(tagsHint ? { hashtagsLabel: tagsHint } : {})}
                onCompose={async (input) => {
                  const result = await client.compose(input);
                  await reload();
                  if (result && "error" in result) return { error: result.error };
                  if (result && "written" in result) {
                    setFresh(result.written.key);
                    return { key: result.written.key };
                  }
                  return undefined;
                }}
              />
            </section>
          ) : null}

          <section className="social-section" aria-labelledby="social-history">
            <h2 id="social-history" className="social-section-title">
              History
            </h2>
            <PostQueue {...shared} posts={queue.sections.history} empty="Nothing posted yet." />
          </section>

          <section className="social-section" aria-labelledby="social-worked">
            <div className="social-section-head">
              <h2 id="social-worked" className="social-section-title">
                What worked
              </h2>
              <p className="social-section-hint">The posts that went out in the last 90 days: what the site measured from each one&rsquo;s link, and each platform&rsquo;s numbers as typed on its card.</p>
            </div>
            <WhatWorked data={worked} error={workedError} shown={shown} rules={rules} onOpen={(key) => (onPage.has(key) ? void jumpToPost(key) : undefined)} />
          </section>

          {queue.sections.expired.length ? (
            <section className="social-section" aria-labelledby="social-expired">
              <h2 id="social-expired" className="social-section-title">
                Expired
              </h2>
              <p className="social-section-hint">Too old to be worth posting, and nothing went out. One that did go out after all can still be marked posted.</p>
              <PostQueue {...shared} posts={queue.sections.expired} />
            </section>
          ) : null}
        </>
      ) : null}

      <details
        className="social-section social-formats"
        onToggle={(e) => {
          if ((e.currentTarget as HTMLDetailsElement).open) void loadFormats();
        }}
      >
        <summary>See every card format</summary>
        {formatsError ? (
          <p className="social-error" role="alert">
            {formatsError}
          </p>
        ) : formats ? (
          <CardFormats sets={formats} {...(queue?.looks ? { looks: queue.looks, look: formatsLook, onLook: (look: string) => void loadFormats(look), loading: formatsLoading } : {})} />
        ) : (
          <p className="social-empty">Loading the card formats…</p>
        )}
      </details>
    </div>
    </>
  );
}
