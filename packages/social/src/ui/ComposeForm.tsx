"use client";

import { useState } from "react";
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
}) {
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
          result = await onCompose({ facts, link, hashtags: tags });
        } catch {
          result = { error: "That didn't work. Try again." };
        }
        if (result && "error" in result) setMessage({ ok: false, text: result.error });
        else {
          setFacts("");
          setLink("");
          setTags("");
          setMessage({ ok: true, text: "Written. The drafts are in today's queue.", ...(result && "key" in result ? { key: result.key } : {}) });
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
      <div className="social-actions">
        <button type="submit" className="social-button social-button-primary" disabled={busy || !facts.trim()}>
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
