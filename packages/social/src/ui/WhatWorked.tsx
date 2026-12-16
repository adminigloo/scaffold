"use client";

import { useState } from "react";
import type { PlatformRules } from "../platforms.js";
import { latestReading, type MetricField } from "../results.js";
import type { Platform } from "../types.js";
import { dayText } from "../view.js";
import type { ResultRow, ResultsWire } from "../wire.js";
import { numbersLine } from "./PostNumbers.js";

type Order = "site" | "reach" | "newest";

const ORDER_WORDS: Readonly<Record<Order, string>> = { site: "Most visits", reach: "Most reach", newest: "Newest" };

/** A post's first measure from the app (its visits, by convention), or 0. */
function siteScore(row: ResultRow): number {
  return row.results?.measures[0]?.value ?? 0;
}

/** A post's reach across the platforms shown, from each one's latest reading. */
function reachOf(row: ResultRow, shown: readonly Platform[] | null): number {
  return row.platforms.filter((p) => !shown || shown.includes(p.platform)).reduce((sum, p) => sum + (latestReading(p.metrics)?.numbers.reach ?? 0), 0);
}

/** The rows in the order asked for; ties keep newest first. */
export function orderResults(rows: readonly ResultRow[], order: Order, shown: readonly Platform[] | null = null): ResultRow[] {
  const list = [...rows];
  if (order === "site") list.sort((a, b) => siteScore(b) - siteScore(a));
  else if (order === "reach") list.sort((a, b) => reachOf(b, shown) - reachOf(a, shown));
  return list;
}

/**
 * WHAT WORKED (social 0.11): the posts that went out lately, each with the
 * app's own numbers (visits through its link, and what those visitors did)
 * and each platform's latest reading as typed, so a run of posts can be
 * compared at a glance and the next ones planned on what drew people in.
 * Sorted by visits, reach or date. A list of cards at every width: nothing
 * scrolls sideways.
 */
export function WhatWorked({ data, error = null, shown, rules, onOpen }: { readonly data: ResultsWire | null; readonly error?: string | null; readonly shown: readonly Platform[] | null; readonly rules: PlatformRules; readonly onOpen?: (key: string) => void }) {
  const [order, setOrder] = useState<Order>("site");
  if (error) {
    return (
      <p className="social-error" role="alert">
        {error}
      </p>
    );
  }
  if (!data) return <p className="social-empty">Loading what worked…</p>;
  const rows = orderResults(
    data.rows.filter((r) => r.platforms.some((p) => !shown || shown.includes(p.platform))),
    order,
    shown,
  );
  if (!rows.length) return <p className="social-empty">Nothing went out in the last {data.days} days yet. Once a post is marked posted, its numbers gather here.</p>;
  return (
    <div className="social social-worked">
      <div className="social-worked-orders" role="group" aria-label="Order the posts by">
        {(Object.keys(ORDER_WORDS) as Order[]).map((o) => (
          <button key={o} type="button" className={order === o ? "social-button social-button-primary" : "social-button"} aria-pressed={order === o} onClick={() => setOrder(o)}>
            {ORDER_WORDS[o]}
          </button>
        ))}
      </div>
      <ol className="social-worked-list">
        {rows.map((row) => {
          const platforms = row.platforms.filter((p) => !shown || shown.includes(p.platform));
          return (
            <li key={row.key} className="social-worked-row">
              <p className="social-post-meta">{dayText(row.day)}</p>
              {onOpen ? (
                <button type="button" className="social-worked-hook" onClick={() => onOpen(row.key)}>
                  {row.hook}
                </button>
              ) : (
                <p className="social-worked-hook">{row.hook}</p>
              )}
              {row.results?.measures.length ? (
                <p className="social-worked-site">
                  {row.results.measures.map((m) => `${m.label}: ${m.value.toLocaleString("en-US")}`).join(" · ")}
                </p>
              ) : null}
              <ul className="social-worked-platforms">
                {platforms.map((p) => {
                  const latest = latestReading(p.metrics);
                  const line = latest ? numbersLine(latest.numbers as Readonly<Partial<Record<MetricField, number>>>) : "";
                  return (
                    <li key={p.id}>
                      <span className="social-worked-platform">{rules[p.platform]?.name ?? p.platform}</span>{" "}
                      {latest ? (
                        <span>
                          {line || "saved"} <span className="social-note">({latest.at === "7d" ? "7 days" : "24 hours"})</span>
                        </span>
                      ) : (
                        <span className="social-note">no numbers yet</span>
                      )}
                      {p.postedUrl ? (
                        <>
                          {" · "}
                          <a href={p.postedUrl} target="_blank" rel="noreferrer">
                            See the post
                          </a>
                        </>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
