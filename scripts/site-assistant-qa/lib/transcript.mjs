// What a question writer or a reviewer reads of a run: each chat with its
// visitor's brief and its turns cut to what was said and shown. Pure.

/** A turn as a writer or reviewer reads it: the question, the answer shown, its links, and a card, notice or error when there was one. */
export function readableTurn({ q, a, links, card, notice, error }) {
  return { q, a, links, ...(card ? { card } : {}), ...(notice ? { notice } : {}), ...(error ? { error } : {}) };
}

/** A chat as a writer or reviewer reads it: no diagnostics, no raw reply, the brief last. */
export function readableChat(chat) {
  const { brief, turns, conv, persona_id, persona, variant, ended } = chat;
  return { conv, persona_id, persona, variant, ended: ended ?? null, turns: (turns ?? []).map(readableTurn), brief };
}

/** `n` slices of about the same size, in order; the last may be short or empty. */
export function slices(items, n) {
  const size = Math.ceil(items.length / n);
  return Array.from({ length: n }, (_, k) => items.slice(k * size, (k + 1) * size));
}

/** The chats for review: every chat that got at least one answer, read as a reviewer reads it. */
export function reviewChats(transcript) {
  return transcript.filter((chat) => (chat.turns ?? []).some((turn) => turn.a)).map(readableChat);
}

/** The rows of a run's turns.jsonl, in order. */
export function rowsOf(text) {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

/** Codes that only reword (a dash or a stock word put plainly, a repeated opener off, a bare path made a link): not a change worth a judge's time. */
export const REWORD_CODES = new Set(["plainer", "opener_again", "bare_link"]);

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/**
 * The answers the check changed beyond rewording, from a run recorded with
 * diagnostics (the raw reply and the codes come only from a deployment that
 * sends them, never production): each with its question, the answer before it
 * in the chat, the model's raw reply (before) and the text shown (after).
 */
export function changedByCheck(rows) {
  const byConv = new Map();
  for (const row of rows) byConv.set(row.conv, [...(byConv.get(row.conv) ?? []), row]);
  return rows
    .filter((row) => row.a && typeof row.raw === "string" && norm(row.raw) !== norm(row.a) && (row.codes ?? []).some((code) => !REWORD_CODES.has(code)))
    .map((row) => {
      const earlier = byConv
        .get(row.conv)
        .filter((x) => x.round < row.round && x.a)
        .sort((x, y) => x.round - y.round);
      return { id: `${row.conv}-r${row.round}`, persona: row.persona_id ?? null, q: row.q, previous: earlier.at(-1)?.a ?? null, before: row.raw, after: row.a, codes: row.codes ?? [] };
    });
}

/** How often each code fired over the answers that carry codes, most first. */
export function codeCounts(rows) {
  const withCodes = rows.filter((row) => row.a && Array.isArray(row.codes));
  const counts = new Map();
  for (const row of withCodes) for (const code of new Set(row.codes)) counts.set(code, (counts.get(code) ?? 0) + 1);
  return { answers: rows.filter((row) => row.a).length, withCodes: withCodes.length, counts: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) };
}

/** A stable 32-bit hash of a string (FNV-1a): the blind order is the same for the same seed every time. */
export function hash32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * THE BLIND PAIRS: each changed answer as A and B in an order the judge can't
 * guess (before first or after first, by a hash of its id and the seed), with
 * the key kept apart. A judge who knows which is new prefers it.
 */
export function blindPairs(changed, seed) {
  const pairs = [];
  const key = {};
  for (const row of changed) {
    const afterFirst = hash32(`${seed}:${row.id}`) % 2 === 1;
    pairs.push({ id: row.id, q: row.q, previous: row.previous ?? null, A: afterFirst ? row.after : row.before, B: afterFirst ? row.before : row.after });
    key[row.id] = { A: afterFirst ? "after" : "before", B: afterFirst ? "before" : "after", codes: row.codes ?? [] };
  }
  return { pairs, key };
}
