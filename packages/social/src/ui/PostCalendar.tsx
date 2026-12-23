"use client";

import { useState, type DragEvent } from "react";
import { addDays, addMonths, calendarRange, dayRefusal, daysFrom, monthStart, type DayRule, type DayRulePost } from "../days.js";
import type { Workflow } from "../hints.js";
import type { PlatformRules } from "../platforms.js";
import type { Platform, PostStatus } from "../types.js";
import { dayText } from "../view.js";
import type { CalendarEntry, CalendarWire } from "../wire.js";
import { WORKFLOW_WORDS } from "./PostCard.js";

/**
 * THE CALENDAR (social 0.10): every post by the day it's planned for, a week
 * or a month at a time, each post once with its platforms and where they
 * stand. A post opens its card below (Change day is there, the way to move
 * one that works everywhere); on a computer a post still to do can also be
 * dragged to another day. An empty day from today on offers "Plan a post",
 * which fills the day in on the write-a-post form.
 *
 * MOBILE FIRST: a week is a list of days on a phone and seven columns on a
 * wide screen; a month is a grid of dates (with each day's count on a phone)
 * and the day picked is listed under it. Every button is 44 px tall, and a
 * month's date is at least 40 px wide on a 390 px phone (0.13: the cells
 * give up their border and padding below 480 px).
 *
 * THE APP'S DAY RULE (social 0.13, `dayRule`): a day it refuses for the post
 * being dragged is marked while the post is over it, and a drop there moves
 * nothing and says why, in the rule's own words.
 */

/** Short marks for the platforms, for a chip's small row (the full name is read out and in the title). */
const MARK: Readonly<Record<Platform, string>> = {
  x: "X",
  threads: "Th",
  bluesky: "Bs",
  telegram: "Tg",
  discord: "Dc",
  linkedin: "in",
  facebook: "Fb",
  instagram: "Ig",
  tiktok: "Tt",
  reddit: "Rd",
};

/** One post on one day: its platforms (the shown ones) and what to show of it. */
interface DayPost {
  readonly key: string;
  readonly kind: string;
  readonly hook: string;
  readonly title: string;
  readonly thumb: CalendarEntry["thumb"];
  readonly platforms: readonly { readonly platform: Platform; readonly status: PostStatus; readonly id: string; readonly postedUrl: string | null }[];
  /** Something still to do: a draft, or ready and not posted. */
  readonly open: boolean;
}

/** The entries as posts per day, platforms in the app's order. */
export function postsByDay(entries: readonly CalendarEntry[], shown: readonly Platform[] | null): ReadonlyMap<string, readonly DayPost[]> {
  const byDay = new Map<string, Map<string, CalendarEntry[]>>();
  for (const e of entries) {
    if (shown && !shown.includes(e.platform)) continue;
    const day = byDay.get(e.day) ?? new Map<string, CalendarEntry[]>();
    byDay.set(e.day, day);
    const list = day.get(e.key) ?? [];
    day.set(e.key, list);
    list.push(e);
  }
  const order = (p: Platform) => (shown ? shown.indexOf(p) : 0);
  const out = new Map<string, DayPost[]>();
  for (const [day, posts] of byDay) {
    out.set(
      day,
      [...posts.values()].map((list) => {
        const sorted = [...list].sort((a, b) => order(a.platform) - order(b.platform));
        const first = sorted[0]!;
        return {
          key: first.key,
          kind: first.kind,
          hook: first.hook,
          title: first.title,
          thumb: sorted.find((e) => e.thumb)?.thumb ?? null,
          platforms: sorted.map((e) => ({ platform: e.platform, status: e.status, id: e.id, postedUrl: e.postedUrl })),
          open: sorted.some((e) => e.status === "draft" || e.status === "approved"),
        };
      }),
    );
  }
  return out;
}

/** "Dec 13 – 19, 2026", "Dec 27, 2026 – Jan 2, 2027", "December 2026". */
export function rangeTitle(view: "week" | "month", anchor: string): string {
  const at = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
  if (view === "month") return at(monthStart(anchor), { month: "long", year: "numeric" });
  const { from, to } = calendarRange("week", anchor);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const sameMonth = sameYear && from.slice(5, 7) === to.slice(5, 7);
  if (sameMonth) return `${at(from, { month: "short", day: "numeric" })} – ${at(to, { day: "numeric" })}, ${to.slice(0, 4)}`;
  if (sameYear) return `${at(from, { month: "short", day: "numeric" })} – ${at(to, { month: "short", day: "numeric" })}, ${to.slice(0, 4)}`;
  return `${at(from, { month: "short", day: "numeric", year: "numeric" })} – ${at(to, { month: "short", day: "numeric", year: "numeric" })}`;
}

export interface PostCalendarProps {
  readonly today: string;
  readonly view: "week" | "month";
  readonly onView: (view: "week" | "month") => void;
  /** Any day in the week or month shown. */
  readonly anchor: string;
  readonly onAnchor: (day: string) => void;
  /** The posts on the days shown; null while they're read. */
  readonly data: CalendarWire | null;
  readonly error?: string | null;
  /** The platforms this person sees (the screen's filter); null: every one. */
  readonly shown: readonly Platform[] | null;
  readonly rules: PlatformRules;
  readonly workflow?: Workflow;
  /** Is the post's card on the page, to open? */
  readonly canOpen: (key: string) => boolean;
  readonly onOpen: (key: string) => void;
  /** Move a post to another day (a drag); none: no dragging (someone who may only look). */
  readonly onMove?: (key: string, day: string) => void;
  /** "Plan a post" on a day; none: not offered. */
  readonly onPlan?: (day: string) => void;
  /** What just happened ("Moved to Tue Dec 22."), read out once. */
  readonly status?: string | null;
  /** A move that didn't happen and why (social 0.13: "Not moved: …"), shown under the bar until the next move. */
  readonly notice?: string | null;
  /** The app's own rule for a post's days (social 0.13, the handler's `dayRule`): a drop on a day it refuses moves nothing and says why. */
  readonly dayRule?: DayRule;
}

export function PostCalendar({ today, view, onView, anchor, onAnchor, data, error = null, shown, rules, workflow = "solo", canOpen, onOpen, onMove, onPlan, status = null, notice = null, dayRule }: PostCalendarProps) {
  const words = WORKFLOW_WORDS[workflow] ?? WORKFLOW_WORDS.solo;
  const { from, to } = calendarRange(view, anchor);
  const days = daysFrom(from, to);
  const posts = data && data.from <= from && data.to >= to ? postsByDay(data.entries, shown) : null;
  const [picked, setPicked] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /* The post being dragged (social 0.13), for the app's day rule while it's over a day, and why the last drop moved nothing. */
  const [dragging, setDragging] = useState<DayRulePost | null>(null);
  const [refusedDrop, setRefusedDrop] = useState<string | null>(null);
  /** The post a dragged key names: the one being dragged, else the calendar's own row still to do. */
  const draggedPost = (key: string): DayRulePost | null => {
    if (dragging?.key === key) return dragging;
    const row = data?.entries.find((e) => e.key === key && (e.status === "draft" || e.status === "approved"));
    return row ? { key: row.key, kind: row.kind, day: row.day } : null;
  };
  const inMonth = (day: string) => view === "week" || day.slice(0, 7) === anchor.slice(0, 7);
  const selected = view === "month" ? (picked && days.includes(picked) && inMonth(picked) ? picked : inMonth(today) ? today : monthStart(anchor)) : null;
  const step = (n: number) => onAnchor(view === "week" ? addDays(anchor, 7 * n) : addMonths(anchor, n));

  const drop = (day: string) =>
    onMove && day >= today
      ? {
          onDragOver: (e: DragEvent) => {
            if (!e.dataTransfer.types.includes("text/plain")) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (over !== day) setOver(day);
          },
          onDragLeave: () => setOver((d) => (d === day ? null : d)),
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            setOver(null);
            setDragging(null);
            const key = e.dataTransfer.getData("text/plain");
            if (!key) return;
            const post = draggedPost(key);
            const refused = post ? dayRefusal(post, day, today, dayRule) : null;
            setRefusedDrop(refused ? `Not moved: ${refused}` : null);
            if (!refused) onMove(key, day);
          },
        }
      : {};

  const chip = (post: DayPost, day: string, compact = false) => {
    const label = `${post.hook}. ${post.platforms.map((p) => `${rules[p.platform]?.name ?? p.platform}: ${words.status[p.status].toLowerCase()}`).join(", ")}`;
    const body = (
      <>
        {!compact && post.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="social-cal-thumb" src={post.thumb.url} alt="" width={post.thumb.width} height={post.thumb.height} loading="lazy" />
        ) : null}
        <span className="social-cal-text">
          <span className="social-cal-hook">{post.hook}</span>
          <span className="social-cal-marks" aria-hidden="true">
            {post.platforms.map((p) => (
              <span key={p.platform} className="social-cal-mark" data-status={p.status} title={`${rules[p.platform]?.name ?? p.platform}: ${words.status[p.status]}`}>
                {MARK[p.platform]}
              </span>
            ))}
          </span>
        </span>
      </>
    );
    const draggable = Boolean(onMove) && post.open && day >= today;
    if (canOpen(post.key)) {
      return (
        <button
          type="button"
          className="social-cal-post"
          data-open={post.open || undefined}
          draggable={draggable || undefined}
          onDragStart={
            draggable
              ? (e) => {
                  e.dataTransfer.setData("text/plain", post.key);
                  setDragging({ key: post.key, kind: post.kind, day });
                  setRefusedDrop(null);
                }
              : undefined
          }
          onDragEnd={draggable ? () => setDragging(null) : undefined}
          onClick={() => onOpen(post.key)}
          aria-label={`${label}. Open its card.`}
        >
          {body}
        </button>
      );
    }
    const posted = post.platforms.find((p) => p.postedUrl);
    return (
      <div className="social-cal-post" data-open={post.open || undefined}>
        <span className="social-sr">{label}</span>
        <span aria-hidden="true" className="social-cal-body">
          {body}
        </span>
        {posted ? (
          <a className="social-cal-link" href={posted.postedUrl!} target="_blank" rel="noreferrer">
            See the post
          </a>
        ) : null}
      </div>
    );
  };

  /** Does the app's rule refuse `day` for the post being dragged? */
  const refusedHere = (day: string) => dragging !== null && dayRefusal(dragging, day, today, dayRule) !== null;

  const plan = (day: string) =>
    onPlan && day >= today ? (
      <button type="button" className="social-cal-plan" onClick={() => onPlan(day)} aria-label={`Plan a post on ${dayText(day)}`}>
        + Plan a post
      </button>
    ) : null;

  const dayList = (day: string) => {
    const list = posts?.get(day) ?? [];
    return (
      <>
        {list.length ? (
          <ul className="social-cal-posts">
            {list.map((post) => (
              <li key={post.key}>{chip(post, day)}</li>
            ))}
          </ul>
        ) : null}
        {plan(day)}
      </>
    );
  };

  return (
    <div className="social social-cal" aria-busy={posts === null && !error ? true : undefined}>
      <div className="social-cal-bar">
        <div className="social-cal-nav">
          <button type="button" className="social-button" onClick={() => step(-1)} aria-label={view === "week" ? "Previous week" : "Previous month"}>
            ‹
          </button>
          <button type="button" className="social-button" onClick={() => onAnchor(today)}>
            Today
          </button>
          <button type="button" className="social-button" onClick={() => step(1)} aria-label={view === "week" ? "Next week" : "Next month"}>
            ›
          </button>
          <p className="social-cal-title" aria-live="polite">
            {rangeTitle(view, anchor)}
          </p>
        </div>
        <div className="social-cal-views" role="group" aria-label="Calendar view">
          {(["week", "month"] as const).map((v) => (
            <button key={v} type="button" className={view === v ? "social-button social-button-primary" : "social-button"} aria-pressed={view === v} onClick={() => onView(v)}>
              {v === "week" ? "Week" : "Month"}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <p className="social-error" role="alert">
          {error}
        </p>
      ) : null}
      {(refusedDrop ?? notice) ? (
        <p className="social-error social-cal-notice" role="alert">
          {refusedDrop ?? notice}
        </p>
      ) : null}
      <p className="social-sr" role="status" aria-live="polite">
        {status ?? ""}
      </p>

      {view === "week" ? (
        <ol className="social-cal-week" aria-label={`The week of ${rangeTitle("week", anchor)}`}>
          {days.map((day) => (
            <li
              key={day}
              className="social-cal-day"
              data-today={day === today || undefined}
              data-past={day < today || undefined}
              data-over={over === day || undefined}
              data-refused={(over === day && refusedHere(day)) || undefined}
              {...drop(day)}
            >
              <h3 className="social-cal-date-head">
                {dayText(day)}
                {day === today ? <span className="social-chip social-chip-new">Today</span> : null}
              </h3>
              {posts ? dayList(day) : <p className="social-empty">…</p>}
            </li>
          ))}
        </ol>
      ) : (
        <>
          <table className="social-cal-month">
            <caption className="social-sr">{rangeTitle("month", anchor)}: pick a day to list its posts</caption>
            <thead>
              <tr>
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <th key={d} scope="col">
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: days.length / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7)).map((week) => (
                <tr key={week[0]}>
                  {week.map((day) => {
                    const list = posts?.get(day) ?? [];
                    return (
                      <td
                        key={day}
                        className="social-cal-cell"
                        data-today={day === today || undefined}
                        data-past={day < today || undefined}
                        data-other={!inMonth(day) || undefined}
                        data-over={over === day || undefined}
                        data-refused={(over === day && refusedHere(day)) || undefined}
                        {...drop(day)}
                      >
                        <button
                          type="button"
                          className="social-cal-date"
                          aria-pressed={selected === day}
                          onClick={() => setPicked(day)}
                          aria-label={`${dayText(day)}${day === today ? ", today" : ""}: ${list.length === 0 ? "no posts" : list.length === 1 ? "1 post" : `${list.length} posts`}`}
                        >
                          {Number(day.slice(8, 10))}
                          {list.length ? (
                            <span className="social-cal-count" aria-hidden="true">
                              {list.length}
                            </span>
                          ) : null}
                        </button>
                        {list.length ? (
                          <ul className="social-cal-posts social-cal-wide">
                            {list.slice(0, 2).map((post) => (
                              <li key={post.key}>{chip(post, day, true)}</li>
                            ))}
                            {list.length > 2 ? <li className="social-note">+{list.length - 2} more</li> : null}
                          </ul>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {selected ? (
            <section className="social-cal-picked" aria-label={`Posts on ${dayText(selected)}`}>
              <h3 className="social-cal-date-head">{dayText(selected)}</h3>
              {posts && !(posts.get(selected)?.length) ? <p className="social-empty">Nothing planned.</p> : null}
              {posts ? dayList(selected) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
