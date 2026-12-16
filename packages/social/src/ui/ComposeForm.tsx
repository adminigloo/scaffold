"use client";

import { useState } from "react";
import { addDays, PLAN_AHEAD_DAYS, plannable } from "../days.js";
import { dayText } from "../view.js";
import { jumpToPost } from "./jump.js";
import type { ActionResult } from "./PostCard.js";
import { SocialStyles } from "./styles.js";

export interface ComposeInput {
  /** The facts, in a sentence or two, numbers and all: the only numbers the AI may use. */
  readonly facts: string;
  /** The page it points to; empty for the app's default. */
  readonly link: string;
  /** Hashtags as typed ("#bakery new-menu"); empty for none. */
  readonly hashtags: string;
  /** The day it's planned for (social 0.10), YYYY-MM-DD: present when the form offers a day. */
  readonly day?: string;
}

/**
 * What writing a post answers: nothing (it worked), a message for the person,
 * or (social 0.9) the new post's key, so the form can offer "Jump to it".
 */
export type ComposeResult = ActionResult | { readonly key: string };

/** The hashtag field's words for a form given no platforms' hint. */
const HASHTAGS_HINT = "Hashtags (optional, up to five)";

/**
 * A post from a person's own facts (a launch, an announcement, new hours):
 * they type what's true, the app's writer turns it into every platform's
 * draft, and the drafts land in the queue like any other. Since 0.9, once
 * they're written, "Jump to it" brings the new post into view and puts focus
 * on it.
 */
export function ComposeForm({
  onCompose,
  heading = "Write a post from your own facts",
  hint,
  hashtags = true,
  hashtagsLabel = HASHTAGS_HINT,
  onJump = (key) => void jumpToPost(key),
  today,
  day: dayProp,
  onDay,
}: {
  readonly onCompose: (input: ComposeInput) => Promise<ComposeResult>;
  readonly heading?: string;
  readonly hint?: string;
  /** Offer the hashtags field (the platforms that take them end with them). */
  readonly hashtags?: boolean;
  /** The hashtags field's label (social 0.9: `hashtagHint` for the app's platforms). */
  readonly hashtagsLabel?: string;
  /** "Jump to it" (social 0.9): `jumpToPost` by default, to the card the queue shows for the key. */
  readonly onJump?: (key: string) => void;
  /** The business's today (social 0.10): with it, the form offers "Post it on", today up to a year ahead. */
  readonly today?: string;
  /** The day picked, when the screen holds it (the calendar's "Plan a post" sets it); with `onDay`. */
  readonly day?: string;
  readonly onDay?: (day: string) => void;
}) {
  const [ownDay, setOwnDay] = useState(today ?? "");
  const day = dayProp ?? ownDay;
  const setDay = (next: string) => (onDay ? onDay(next) : setOwnDay(next));
  const dayOk = !today || plannable(day, today);
  const [facts, setFacts] = useState("");
  const [link, setLink] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ readonly ok: boolean; readonly text: string; readonly key?: string } | null>(null);
  return (
    <form
      className="social social-compose"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMessage(null);
        let result: ComposeResult;
        try {
          result = await onCompose({ facts, link, hashtags: tags, ...(today ? { day } : {}) });
        } catch {
          result = { error: "That didn't work. Try again." };
        }
        if (result && "error" in result) setMessage({ ok: false, text: result.error });
        else {
          setFacts("");
          setLink("");
          setTags("");
          const later = today !== undefined && day > today;
          setMessage({
            ok: true,
            text: later ? `Written for ${dayText(day)}. The drafts are under Upcoming.` : "Written. The drafts are in today's queue.",
            ...(result && "key" in result ? { key: result.key } : {}),
          });
          if (today) setDay(today);
        }
        setBusy(false);
      }}
    >
      <SocialStyles />
      <h3 className="social-group-title">{heading}</h3>
      {hint ? <p className="social-note">{hint}</p> : null}
      <label className="social-field">
        <span>The facts, in a sentence or two</span>
        <textarea className="social-text" required rows={3} maxLength={1200} value={facts} onChange={(e) => setFacts(e.target.value)} />
      </label>
      <label className="social-field">
        <span>The page it links to (optional)</span>
        <input type="url" value={link} placeholder="https://…" onChange={(e) => setLink(e.target.value)} />
      </label>
      {hashtags ? (
        <label className="social-field">
          <span>{hashtagsLabel}</span>
          <input value={tags} placeholder="#yourtown #yourtrade" onChange={(e) => setTags(e.target.value)} />
        </label>
      ) : null}
      {today ? (
        <label className="social-field">
          <span>Post it on</span>
          <input type="date" required min={today} max={addDays(today, PLAN_AHEAD_DAYS)} value={day} onChange={(e) => setDay(e.target.value)} aria-invalid={!dayOk || undefined} />
          {!dayOk ? <span className="social-error">Pick a day from today to a year ahead.</span> : null}
        </label>
      ) : null}
      <div className="social-actions">
        <button type="submit" className="social-button social-button-primary" disabled={busy || !facts.trim() || !dayOk}>
          {busy ? "Writing…" : "Write the posts"}
        </button>
      </div>
      {message ? (
        <div className="social-compose-done">
          <p className={message.ok ? "social-note" : "social-error"} role={message.ok ? "status" : "alert"}>
            {message.text}
          </p>
          {message.key ? (
            <button type="button" className="social-button" onClick={() => onJump(message.key!)}>
              Jump to it
            </button>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
