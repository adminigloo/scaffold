"use client";

import { useId } from "react";
import type { CaptionCheck, CheckLevel } from "../caption.js";

/** How each level is read out (the mark beside it is drawn, not read). */
const LEVEL_WORD: Readonly<Record<CheckLevel, string>> = { ok: "Fine", tip: "Tip", warn: "Worth a look" };
const LEVEL_MARK: Readonly<Record<CheckLevel, string>> = { ok: "✓", tip: "i", warn: "!" };

/**
 * THE CAPTION CHECKLIST BESIDE THE EDITOR (social 0.9): `captionChecks` for
 * the text as typed, a line each, marked fine, a tip or worth a look. Advice
 * only: nothing here stops a post, and it isn't a live region (it would talk
 * over every keystroke); a person reads it when they look.
 */
export function CaptionChecklist({ checks, title = "Checklist" }: { readonly checks: readonly CaptionCheck[]; readonly title?: string }) {
  const id = useId();
  if (!checks.length) return null;
  return (
    <section className="social-checklist" aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`} className="social-checklist-title">
        {title} <span className="social-checklist-sub">(tips, never required)</span>
      </h4>
      <ul>
        {checks.map((check) => (
          <li key={check.id} data-check={check.id} data-level={check.level}>
            <span className="social-check-mark" aria-hidden="true">
              {LEVEL_MARK[check.level]}
            </span>
            <span>
              <span className="social-sr">{`${LEVEL_WORD[check.level]}: `}</span>
              <strong>{check.label}.</strong> {check.detail}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
