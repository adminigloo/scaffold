// Counting what the panel and the judges said. Pure: no model, no files.

/** A workflow's result as saved: the returned value itself, or wrapped as { result }. */
export function unwrap(saved) {
  return saved && typeof saved === "object" && !Array.isArray(saved) && "result" in saved ? saved.result : saved;
}

/** The measured noise of the whole-chat panel: two waves on the same code differ by about this many points per 100 chats. */
export const NOISE_POINTS_AT_100 = 5;

/** The noise band for a wave of `chats` chats: ±5 points at 100, wider for fewer (the binomial spread grows as one over the root). */
export function noiseBand(chats) {
  return Math.round(NOISE_POINTS_AT_100 * Math.sqrt(100 / Math.max(1, chats)) * 10) / 10;
}

const pct = (n, of) => (of ? Math.round((1000 * n) / of) / 10 : 0);

/**
 * THE PANEL'S COUNT. A chat the reviewer called showable stays showable; a
 * chat it called minor or bad takes the verifier's verdict after the faults
 * were checked against the pages. "Fine" is showable or minor after
 * verification; an invention is a confirmed truth fault.
 */
export function tallyReview(saved) {
  const result = unwrap(saved);
  const parts = Array.isArray(result) ? result : (result?.parts ?? []);
  const reviewer = { showable: 0, minor: 0, bad: 0 };
  const verified = { showable: 0, minor: 0, bad: 0 };
  const faultKinds = {};
  const confirmedKinds = {};
  let checks = 0;
  let confirmed = 0;
  const scores = { memory: [], truth: [], voice: [], selling: [] };
  for (const part of parts.filter(Boolean)) {
    for (const key of Object.keys(scores)) if (typeof part.scores?.[key] === "number") scores[key].push(part.scores[key]);
    const after = new Map((part.verify?.verdicts ?? []).map((v) => [v.conv, v.verdict]));
    for (const chat of part.chats ?? []) {
      reviewer[chat.verdict] = (reviewer[chat.verdict] ?? 0) + 1;
      const final = chat.verdict === "showable" ? "showable" : (after.get(chat.conv) ?? chat.verdict);
      verified[final] = (verified[final] ?? 0) + 1;
      for (const fault of chat.faults ?? []) faultKinds[fault.kind] = (faultKinds[fault.kind] ?? 0) + 1;
    }
    for (const check of part.verify?.checks ?? []) {
      checks += 1;
      if (check.confirmed) {
        confirmed += 1;
        confirmedKinds[check.kind] = (confirmedKinds[check.kind] ?? 0) + 1;
      }
    }
  }
  const chats = reviewer.showable + reviewer.minor + reviewer.bad;
  const fine = verified.showable + verified.minor;
  const inventions = confirmedKinds.truth ?? 0;
  return {
    panel: result?.panel ?? "unnamed",
    model: result?.model ?? "inherited",
    chats,
    reviewer,
    verified,
    fine,
    finePct: pct(fine, chats),
    showablePct: pct(verified.showable, chats),
    inventions,
    inventionsPer100: chats ? Math.round((1000 * inventions) / chats) / 10 : 0,
    checks,
    confirmed,
    confirmedKinds,
    faultKinds,
    scores: Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, v.length ? [Math.min(...v), Math.max(...v)] : null])),
    noise: noiseBand(chats),
  };
}

/**
 * TWO WAVES SIDE BY SIDE. Only waves graded by the same panel compare (a
 * four-reviewer panel and an eight-reviewer panel with verifiers read the
 * same wave ten points apart), and a difference inside the noise band is no
 * difference.
 */
export function compareTallies(now, before) {
  const warnings = [];
  if (now.panel !== before.panel) warnings.push(`different panels (${now.panel} vs ${before.panel}): these waves don't compare`);
  if (now.model !== before.model) warnings.push(`different reviewer models (${now.model} vs ${before.model}): these waves don't compare`);
  const band = Math.max(noiseBand(now.chats), noiseBand(before.chats));
  const delta = Math.round((now.finePct - before.finePct) * 10) / 10;
  return {
    delta,
    band,
    withinNoise: Math.abs(delta) <= band,
    inventionsDelta: Math.round((now.inventionsPer100 - before.inventionsPer100) * 10) / 10,
    warnings,
  };
}

/** The lines tally.mjs prints for one wave. */
export function reviewLines(t) {
  return [
    `panel ${t.panel} (reviewer model: ${t.model}), ${t.chats} chats`,
    `  reviewers said: ${t.reviewer.showable} showable, ${t.reviewer.minor} minor, ${t.reviewer.bad} bad`,
    `  after verification: ${t.verified.showable} showable, ${t.verified.minor} minor, ${t.verified.bad} bad`,
    `  fine (showable or minor): ${t.fine}/${t.chats} = ${t.finePct}% (noise at this size: about ±${t.noise} points)`,
    `  confirmed inventions (truth faults the verifier upheld): ${t.inventions} = ${t.inventionsPer100} per 100 chats`,
    `  faults checked ${t.checks}, confirmed ${t.confirmed}: ${JSON.stringify(t.confirmedKinds)}`,
    `  faults by kind (as reviewers listed them): ${JSON.stringify(t.faultKinds)}`,
    `  scores out of 10, lowest to highest part: ${Object.entries(t.scores)
      .map(([k, v]) => `${k} ${v ? `${v[0]}-${v[1]}` : "n/a"}`)
      .join(", ")}`,
  ];
}

/**
 * THE JUDGES' COUNT, UNBLINDED. Each row named A, B or "same"; the key says
 * which was the check's old answer and which its new one.
 */
export function tallyJudge(saved, key) {
  const result = unwrap(saved);
  const parts = Array.isArray(result) ? result : (result?.parts ?? []);
  const counts = { after: 0, before: 0, same: 0 };
  const worse = [];
  const unknown = [];
  for (const part of parts.filter(Boolean)) {
    for (const row of part.rows ?? []) {
      const k = key[row.id];
      if (!k) {
        unknown.push(row.id);
        continue;
      }
      if (row.prefer === "same") {
        counts.same += 1;
        continue;
      }
      const side = k[row.prefer];
      if (side !== "after" && side !== "before") {
        unknown.push(row.id);
        continue;
      }
      counts[side] += 1;
      if (side === "before") worse.push({ id: row.id, codes: k.codes ?? [], severity: row.severity ?? null, why: row.why ?? "", lost: row.lost ?? "" });
    }
  }
  const judged = counts.after + counts.before + counts.same;
  const missing = Object.keys(key).filter((id) => !parts.some((p) => (p?.rows ?? []).some((r) => r.id === id)));
  return { judged, ...counts, worse, unknown, missing };
}

export function judgeLines(t) {
  return [
    `${t.judged} pairs judged blind: the new answer better ${t.after}, the old answer better ${t.before}, the same ${t.same}`,
    ...(t.missing.length ? [`  not judged: ${t.missing.length} (${t.missing.slice(0, 10).join(", ")}${t.missing.length > 10 ? ", ..." : ""})`] : []),
    ...(t.unknown.length ? [`  rows the key doesn't know: ${t.unknown.join(", ")}`] : []),
    ...t.worse.map((w) => `  WORSE ${w.id} [${w.codes.join(", ")}]${w.severity ? ` (${w.severity})` : ""}: ${w.lost || w.why}`),
  ];
}
