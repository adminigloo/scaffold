"use client";

import type { ReactNode } from "react";
import type { PlatformRules } from "../platforms.js";
import type { Platform } from "../types.js";

/**
 * "SHOW POSTS FOR" (social 0.10): a checkbox per platform the app posts to.
 * Unchecked, a platform's drafts are kept out of sight everywhere on the
 * screen (its tabs, its counts, Mark all ready, the calendar, the grid) but
 * still written, so checking it again shows them, ready to post. The last
 * one checked stays checked: an empty screen helps nobody.
 */
export function PlatformFilter({
  platforms,
  shown,
  rules,
  onChange,
  savedTo,
  status = null,
  extra = null,
}: {
  /** Every platform the app posts to, in its order. */
  readonly platforms: readonly Platform[];
  /** The ones this person sees. */
  readonly shown: readonly Platform[];
  readonly rules: PlatformRules;
  readonly onChange: (shown: readonly Platform[]) => void;
  /** Where the checkmarks are kept: "account" (every device they sign in on) or "browser" (this one). */
  readonly savedTo: "account" | "browser";
  /** What just happened to them ("Saved.", or why not), read out once. */
  readonly status?: string | null;
  /** More of the person's choices, under the checkboxes (social 0.12: the reminder email). */
  readonly extra?: ReactNode;
}) {
  if (platforms.length < 2 && !extra) return null;
  return (
    <fieldset className="social social-filter">
      <legend>Show posts for</legend>
      <div className="social-filter-options">
        {platforms.map((p) => {
          const on = shown.includes(p);
          const last = on && shown.length === 1;
          return (
            <label key={p} className="social-check" data-on={on || undefined}>
              <input
                type="checkbox"
                checked={on}
                disabled={last}
                onChange={() => onChange(on ? shown.filter((s) => s !== p) : platforms.filter((s) => s === p || shown.includes(s)))}
              />
              <span>{rules[p]?.name ?? p}</span>
              {last ? <span className="social-sr"> (the last one shown stays checked)</span> : null}
            </label>
          );
        })}
      </div>
      {extra}
      <p className="social-note">
        Unchecked platforms still get their drafts, so checking one again shows them.{" "}
        {savedTo === "account" ? "Your checkmarks are saved to your account, on every device you sign in on." : "Your checkmarks are saved in this browser."}
      </p>
      <p className="social-sr" role="status" aria-live="polite">
        {status ?? ""}
      </p>
    </fieldset>
  );
}
