"use client";

import { useState } from "react";
import { addDays, PLAN_AHEAD_DAYS, PLAN_AHEAD_WORDS, plannable } from "../days.js";
import { dayText } from "../view.js";

/**
 * "CHANGE DAY" ON A POST'S CARD (social 0.10): the post planned for another
 * day, every platform of it still to do together. The way to move a post
 * that works everywhere: by keyboard, on a phone, with a screen reader (the
 * calendar's drag is the shortcut, not the only way). Folded away until
 * asked for, so a card stays about the post.
 *
 * Since 0.13 the app's own rule for the post's days (`DayRule`, asked
 * through `refusal`) is read here too: a day it refuses leaves the button
 * off, with the rule's own sentence under it, the one the server would answer.
 */
export function MoveDay({
  id,
  day,
  today,
  disabled = false,
  moving = false,
  refusal,
  onMove,
}: {
  readonly id: string;
  /** The day it's planned for now. */
  readonly day: string;
  /** The business's today: the earliest day it can move to. */
  readonly today: string;
  readonly disabled?: boolean;
  /** The move is on its way. */
  readonly moving?: boolean;
  /** Why the post can't move to a day that's plannable (the app's day rule, social 0.13), or null. None: every such day will do. */
  readonly refusal?: (day: string) => string | null;
  readonly onMove: (day: string) => void;
}) {
  const [chosen, setChosen] = useState(day >= today ? day : today);
  const inRange = plannable(chosen, today);
  const refused = inRange && refusal ? refusal(chosen) : null;
  const ok = inRange && !refused && chosen !== day;
  const note = chosen && !inRange ? PLAN_AHEAD_WORDS : refused;
  const noteId = `${id}-note`;
  return (
    <details className="social-move">
      <summary>Change day</summary>
      <div className="social-move-row">
        <label className="social-field" htmlFor={id}>
          <span>Post it on</span>
          <input
            id={id}
            type="date"
            min={today}
            max={addDays(today, PLAN_AHEAD_DAYS)}
            value={chosen}
            onChange={(e) => setChosen(e.target.value)}
            aria-invalid={note ? true : undefined}
            aria-describedby={note ? noteId : undefined}
          />
        </label>
        <button type="button" className="social-button" disabled={disabled || !ok} onClick={() => onMove(chosen)}>
          {moving ? "Moving…" : ok ? `Move to ${dayText(chosen)}` : "Move"}
        </button>
      </div>
      {note ? (
        <p className="social-note" id={noteId}>
          {note}
        </p>
      ) : null}
    </details>
  );
}
