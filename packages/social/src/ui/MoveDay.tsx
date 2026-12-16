"use client";

import { useState } from "react";
import { addDays, PLAN_AHEAD_DAYS, plannable } from "../days.js";
import { dayText } from "../view.js";

/**
 * "CHANGE DAY" ON A POST'S CARD (social 0.10): the post planned for another
 * day, every platform of it still to do together. The way to move a post
 * that works everywhere: by keyboard, on a phone, with a screen reader (the
 * calendar's drag is the shortcut, not the only way). Folded away until
 * asked for, so a card stays about the post.
 */
export function MoveDay({
  id,
  day,
  today,
  disabled = false,
  moving = false,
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
  readonly onMove: (day: string) => void;
}) {
  const [chosen, setChosen] = useState(day >= today ? day : today);
  const ok = plannable(chosen, today) && chosen !== day;
  return (
    <details className="social-move">
      <summary>Change day</summary>
      <div className="social-move-row">
        <label className="social-field" htmlFor={id}>
          <span>Post it on</span>
          <input id={id} type="date" min={today} max={addDays(today, PLAN_AHEAD_DAYS)} value={chosen} onChange={(e) => setChosen(e.target.value)} />
        </label>
        <button type="button" className="social-button" disabled={disabled || !ok} onClick={() => onMove(chosen)}>
          {moving ? "Moving…" : ok ? `Move to ${dayText(chosen)}` : "Move"}
        </button>
      </div>
      {chosen && !plannable(chosen, today) ? <p className="social-note">Pick a day from today to a year ahead.</p> : null}
    </details>
  );
}
